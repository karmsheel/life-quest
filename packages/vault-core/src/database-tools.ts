import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import type { MapToolDef } from "./map/tools.ts";
import type {
  Actor,
  DatabaseColumnSpec,
  DatabaseColumnType,
  DatabaseDecisionBody,
  DatabaseMergeSource,
  DatabaseMeta,
} from "./types.ts";
import {
  DATABASE_COLUMN_TYPES,
} from "./types.ts";
import {
  addDatabaseColumn,
  checkDatabaseCells,
  countRows,
  createDatabase,
  getDatabase,
  getRow,
  insertRows,
  rowDisplayLabel,
  isDomainLive,
  listDatabases,
  describePayeeIssues,
  listRows,
  normaliseFinancePayeeCells,
  stampAgentProvenance,
  upsertRow,
  validateRowCells,
} from "./domain-databases.ts";
import {
  MERGE_SOURCES_MAX,
  databaseRowFingerprint,
  describeDatabaseLifecycleRefusal,
  isFinanceDatabase as isFinanceDb,
  planDatabaseMerge,
  readDatabaseColumnSignature,
} from "./database-lifecycle.ts";
import { listSyncConflicts } from "./adapters.ts";
import { listInstalledKits } from "./finance-kit.ts";
import { createDecision, listDecisions } from "./decisions.ts";
import { appendLog } from "./log.ts";
import { lookupExternalId } from "./ingest.ts";
import { vaultPaths } from "./paths.ts";

const INSERT_ROWS_MAX = 200;

/**
 * What the model may write into one cell, one name, one option.
 *
 * Nothing else bounds these: the connected door caps one request at 1 MiB, but
 * a cell is unbounded and a database can be written again and again, so one
 * oversized cell rides in every `list_rows` reply (500 rows a page), in every
 * `list_databases` schema, and in every Decision card the operator has to read.
 * 32 KiB of text is several pages of prose, far past any note the vault holds;
 * names and options are labels. The operator's own Data page is untouched —
 * this is the tool path only.
 */
const TOOL_TEXT_CELL_MAX_CHARS = 32 * 1024;
const TOOL_LABEL_MAX_CHARS = 200;

/** The first text cell past the cap, named as the model knows it. */
function oversizedCell(
  db: DatabaseMeta,
  cells: Record<string, unknown>,
): string | null {
  for (const col of db.columns) {
    if (col.type !== "text") continue;
    const value = cells[col.id];
    if (typeof value === "string" && value.length > TOOL_TEXT_CELL_MAX_CHARS) {
      return (
        `Column ${col.name} holds ${value.length} characters; one cell may hold ` +
        `${TOOL_TEXT_CELL_MAX_CHARS}. Shorten it, or keep the long text in a page.`
      );
    }
  }
  return null;
}

/** The same cap for a name or a select option. */
function oversizedLabel(what: string, value: string): string | null {
  return value.length > TOOL_LABEL_MAX_CHARS
    ? `${what} is ${value.length} characters; the limit is ${TOOL_LABEL_MAX_CHARS}`
    : null;
}

/**
 * A table that arrives with more columns than this was almost certainly built
 * from a copy-paste of another schema; fifty is comfortably past any table the
 * app's own kits define. The cap also keeps one Decision's proposed body small
 * enough for the operator to actually read before approving it.
 */
const CREATE_DATABASE_COLUMNS_MAX = 50;

/**
 * A select column's options ride in every `list_databases` schema and in every
 * Decision card, like a name does, so the tool path bounds them: 50 new choices
 * in one call, 200 on a column. Past that the "list" is a taxonomy, not a table.
 */
const COLUMN_OPTIONS_MAX = 200;
const COLUMN_OPTIONS_PER_CALL_MAX = 50;

/**
 * KAR-63: one generic tool set keyed on (domainSlug, databaseId), covering every
 * database in every live domain. Deliberately not one tool per finance database:
 * each kit install or hand-made database would need new MCP code, and the agent
 * would have to memorise a closed enum of ids.
 *
 * `required` is advisory documentation for the model only — mcp-server's buildShape
 * marks every property optional and never reads it, and the planner path passes raw
 * model JSON with no schema validation at all. All real validation happens in
 * executeDatabaseTool.
 *
 * No tool declares an `actor` parameter. The actor comes solely from executeTool's
 * actor argument; a model-controlled parameter is not an identity source.
 */
export const DATABASE_TOOL_DEFS: MapToolDef[] = [
  {
    name: "list_databases",
    description:
      "List every database in every live domain, plus the kits installed in each domain. Kits are " +
      "recorded per domain, so the kit field is always keyed by domain. Use this to discover " +
      "databases (e.g. finance:accounts) and to check whether the finance kit is installed. Returns " +
      "{ kits: [{ domainSlug, kits }], databases: [{ domainSlug, database }] }.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: {
          type: "string",
          description: "Optional domain slug to limit results, e.g. 'financial'.",
        },
      },
    },
  },
  {
    name: "get_database",
    description:
      "Return the schema (column ids, names, types, options, relation targets) for one database. " +
      "Use this to learn the exact column ids before building a cells map.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
      },
      required: ["domainSlug", "databaseId"],
    },
  },
  {
    name: "list_rows",
    description:
      "List rows in a database with optional pagination. Results are ordered by createdAt then id. " +
      "No filtering is applied. Returns row ids and cell values keyed by column id.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        limit: { type: "number", description: "Max rows to return (default 100, max 500)." },
        offset: { type: "number", description: "Row offset for pagination (default 0)." },
      },
      required: ["domainSlug", "databaseId"],
    },
  },
  {
    name: "get_row",
    description: "Return one row by id, including its full cells map and updatedAt.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        id: { type: "string" },
      },
      required: ["domainSlug", "databaseId", "id"],
    },
  },
  {
    name: "list_decisions",
    description:
      "List Decisions filed by the agent, newest first. Read-only: this tool cannot approve or " +
      "reject. Use it to check whether a proposed write was approved or rejected before proposing " +
      "a replacement.",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", description: "Optional filter: 'pending' | 'approved' | 'rejected'." },
        limit: { type: "number", description: "Max rows (default 20, max 100)." },
      },
    },
  },
  {
    name: "upsert_row",
    description:
      "Create a new row or fully replace an existing row in a database. Cells is a map of column id to " +
      "value and MUST contain the complete set of cells for an existing row (read the row with " +
      "get_row first); this is a replace, not a patch. " +
      "Without an id this CREATES a row and writes it immediately: call it only after the operator " +
      "has agreed in the chat to that row, and claim it landed only when the result says posted: true. " +
      "With an id this is an UPDATE of data that already exists: it files one pending Decision, writes " +
      "nothing until the operator approves it in Decisions, and a rejected Decision must not be retried " +
      "as a silent write.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        id: {
          type: "string",
          description:
            "Row id for an update. Omit entirely to create a new row (a UUID is generated and the row is written at once).",
        },
        cells: {
          type: "object",
          additionalProperties: true,
          description: "Map of column id to typed value. Free-form; must be a JSON object.",
        },
      },
      required: ["domainSlug", "databaseId", "cells"],
    },
  },
  {
    name: "insert_rows",
    description:
      "Insert many new rows into one database. rows is an array of cell objects, at most 200, and this " +
      "call does not take row ids. The rows are written immediately: call it only after the operator has " +
      "agreed in the chat to those rows. Use upsert_row with an id to change an existing row (that files " +
      "a pending Decision). The result includes posted: true and rowCount; name the database and the row " +
      "count. A row that fails validation is named in the error and nothing is written.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        rows: {
          type: "array",
          items: { type: "object", additionalProperties: true },
          description: "Cell objects keyed by column id. At most 200. This call does not take row ids.",
        },
      },
      required: ["domainSlug", "databaseId", "rows"],
    },
  },
  {
    name: "delete_row",
    description:
      "Propose deleting a row by id. Deleting existing data files a pending Decision; the row is still " +
      "there until the operator approves it in Decisions, and a rejected Decision must not be retried silently.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        id: { type: "string" },
      },
      required: ["domainSlug", "databaseId", "id"],
    },
  },
  {
    name: "create_database",
    description:
      "Create a database in a live domain, optionally with its columns in the same call. This writes " +
      "immediately: call it only after the operator has agreed in the chat to the database and its " +
      "columns. Columns are validated first (unique names, known types, options for select, an existing " +
      "database for relation), so a bad schema writes nothing. Returns " +
      "{ applied: true, databaseId, name, columns } where columns is how many were created; claim the " +
      "database exists only when applied is true. Use add_column to add a column to a database that " +
      "already exists (that files a pending Decision). Call list_databases first and reuse an existing " +
      "database with the same name; a duplicate name is refused.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        name: { type: "string" },
        columns: {
          type: "array",
          description:
            "Optional columns the new database is born with, 1 to 50. Omit for an empty database.",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: {
                type: "string",
                description: "One of: text, number, date, select, checkbox, relation, file.",
              },
              options: { type: "array", description: "Required for type 'select'." },
              relationDatabaseId: {
                type: "string",
                description: "Required for type 'relation'; an existing database in this domain.",
              },
            },
            required: ["name", "type"],
          },
        },
      },
      required: ["domainSlug", "name"],
    },
  },
  {
    name: "add_column",
    description:
      "Propose adding one column to an existing database. Changing an existing database's schema files a " +
      "Decision; the column exists only after the operator approves it. The relation target is an " +
      "existing databaseId, so a self-referential or newly created column cannot be added in the same call.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        name: { type: "string" },
        type: {
          type: "string",
          description: "One of: text, number, date, select, checkbox, relation, file.",
        },
        options: { type: "array", description: "Required for type 'select'." },
        relationDatabaseId: { type: "string", description: "Required for type 'relation'." },
      },
      required: ["domainSlug", "databaseId", "name", "type"],
    },
  },
  {
    name: "add_column_option",
    description:
      "Propose adding one or more choices to an EXISTING select column, e.g. adding \"meditation\" " +
      "to a Daily practices kind column. A select column's options are part of the schema, so this " +
      "changes a database that already exists: it files ONE pending Decision and writes nothing until " +
      "the operator approves it. The options are appended — existing options and existing cell values " +
      "are never removed or rewritten — and an option the column already offers (case-insensitive) is " +
      "not added twice. Name the column by columnId (from get_database) or, when you know it, by " +
      "columnName; it must be a column whose type is 'select'. Returns { decisionId, status: " +
      "'pending', posted: false, columnId, columnName, added: [options], options } where options is " +
      "the complete list the approval would store; describe it as a decision waiting for the " +
      "operator, never as done.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
        columnId: {
          type: "string",
          description:
            "The id of the select column whose options grow (from get_database). Pass this or columnName.",
        },
        columnName: {
          type: "string",
          description:
            "The select column's name, e.g. \"kind\". Used only when columnId is omitted.",
        },
        options: {
          type: "array",
          items: { type: "string" },
          description: "1 to 50 new options to append. Each is a label, at most 200 characters.",
        },
      },
      required: ["domainSlug", "databaseId", "options"],
    },
  },
  {
    name: "delete_database",
    description:
      "Propose deleting a whole database and every row in it. This removes data that already exists, so " +
      "it files ONE pending Decision and writes nothing: the database and its rows are still there until " +
      "the operator approves it in Decisions, and a rejected Decision must not be retried as a silent " +
      "write. Refused, with nothing filed, when the database is linked to an outside adapter, belongs to " +
      "the Finance kit, is the target of another database's relation column, or is read by a saved " +
      "dashboard view; the error names what has to be removed first. Returns " +
      "{ decisionId, status: 'pending', posted: false, databaseId, name, rowCount }.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        databaseId: { type: "string" },
      },
      required: ["domainSlug", "databaseId"],
    },
  },
  {
    name: "merge_databases",
    description:
      "Propose collapsing one or more duplicate databases into a target database and then deleting the " +
      "sources. This changes data that already exists, so it files ONE pending Decision and writes " +
      "nothing: rows move into the target only when the operator approves it in Decisions. Columns are " +
      "matched by name; a source column with no match is added to the target; select options are " +
      "unioned; a relation column must point at the same database in both. Each moved row keeps its own " +
      "created and updated timestamps, and rows whose mapped cells exactly duplicate a row already in " +
      "the target are skipped unless dedupe is false. sourceDatabaseIds must be 1 to 20 distinct " +
      "databases in the same area as the target, and must not include it. Refused, with nothing filed, " +
      "when any database is adapter-linked or owned by the Finance kit, or when a SOURCE is referenced " +
      "by another database's relation column or read by a saved view. Returns " +
      "{ decisionId, status: 'pending', posted: false, targetDatabaseId, targetName, " +
      "sources: [{ databaseId, name, rowCount }], rowsToMove, newColumns, dedupe }.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        targetDatabaseId: {
          type: "string",
          description: "The database that survives and receives the moved rows.",
        },
        sourceDatabaseIds: {
          type: "array",
          items: { type: "string" },
          description: "1 to 20 databases to move into the target and delete.",
        },
        dedupe: {
          type: "boolean",
          description:
            "Skip rows whose mapped cells exactly duplicate an existing target row (default true).",
        },
      },
      required: ["domainSlug", "targetDatabaseId", "sourceDatabaseIds"],
    },
  },
];

export type DatabaseErrorCode = "NOT_FOUND" | "VALIDATION" | "CONFLICT" | "FAILED";

export type DatabaseToolResult =
  | Record<string, unknown>
  | { error: { code: DatabaseErrorCode; message: string } };

function fail(code: DatabaseErrorCode, message: string): DatabaseToolResult {
  return { error: { code, message } };
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Map an engine `Result` failure to a tool error code. Result failures carry a
 * bare string, so the classification is by prefix.
 */
function engineError(error: string): DatabaseToolResult {
  if (
    error.startsWith("Database not found: ") ||
    error.startsWith("Domain not found or archived: ") ||
    error.startsWith("Row not found")
  ) {
    return fail("NOT_FOUND", error);
  }
  if (
    error.startsWith("Unknown column id in cells: ") ||
    error.startsWith("Column ") ||
    error.includes("value not in options") ||
    error.includes("relation target missing") ||
    error.includes("invalid file path") ||
    error === "Database name is required" ||
    // The engine's own argument checks.
    error === "select requires at least one option" ||
    error === "relation requires relationDatabaseId" ||
    // The extra proposed-write rules: a relation naming a row that does not
    // exist, and the posted-transaction invariants. All are permanent.
    error.includes("references a row that does not exist") ||
    error.startsWith("A posted transaction") ||
    error === "provenance expects a string" ||
    // The dedup rule.
    error.startsWith("An external_id of ")
  ) {
    return fail("VALIDATION", error);
  }
  return fail("FAILED", error);
}

function prefixRowError(rowNumber: number, error: string): DatabaseToolResult {
  const mapped = engineError(error);
  if (!("error" in mapped)) return mapped;
  // `engineError` also returns the Record arm, so `in` alone leaves the property
  // as `unknown`. The failure arm is the only one that carries `error`.
  const failure = mapped.error as { code: DatabaseErrorCode; message: string };
  return fail(failure.code, `Row ${rowNumber}: ${failure.message}`);
}

function pageInt(
  value: unknown,
  opts: { min: number; max: number; fallback: number; label: string },
): { ok: true; value: number } | { ok: false; result: DatabaseToolResult } {
  if (value === undefined || value === null) return { ok: true, value: opts.fallback };
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return {
      ok: false,
      result: fail("VALIDATION", `${opts.label} must be an integer between ${opts.min} and ${opts.max}`),
    };
  }
  if (value < opts.min || value > opts.max) {
    return {
      ok: false,
      result: fail("VALIDATION", `${opts.label} must be between ${opts.min} and ${opts.max}`),
    };
  }
  return { ok: true, value };
}

/**
 * The live-domain filter lives in the tool layer, not the engine. listDatabases
 * does not filter archived domains on the explicit-slug path, and fixing that in
 * the engine would change what dbList returns to the operator's Data rail — a
 * side effect of an agent-facing fix. Archived and absent domains are
 * indistinguishable to the agent by design; the message names the slug.
 *
 * This also closes the silent-empty-result trap: listRows returns ok:true, []
 * when the SQLite file is missing, so a read against a missing domain would
 * otherwise read as "no accounts".
 */
async function requireLiveDomain(
  root: string,
  domainSlug: unknown,
): Promise<{ ok: true; slug: string } | { ok: false; result: DatabaseToolResult }> {
  if (!isNonEmptyString(domainSlug)) {
    return { ok: false, result: fail("VALIDATION", "domainSlug is required") };
  }
  if (!(await isDomainLive(root, domainSlug))) {
    return {
      ok: false,
      result: fail(
        "NOT_FOUND",
        `Domain not found or archived: ${domainSlug}. It may not exist, or it may be archived.`,
      ),
    };
  }
  return { ok: true, slug: domainSlug };
}

/**
 * KAR-63 §8: the domain set comes from paths.domainsDir, not from listDatabases.
 * listDatabases builds its entries from each registry's databases list, so a live
 * domain with no databases yet contributes no entry and would never be scanned —
 * and "this domain exists but the finance kit is not installed" is exactly the
 * question the kits field exists to answer.
 */
async function liveDomainSlugs(root: string): Promise<string[]> {
  const paths = vaultPaths(root);
  const slugs: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
  } catch {
    return slugs;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (await isDomainLive(root, entry.name)) slugs.push(entry.name);
  }
  return slugs;
}

/**
 * Validate a create_database `columns` argument up front and return the exact
 * specs the Decision will carry.
 *
 * ALL schema validation happens here rather than being split between propose and
 * apply: the operator approves one body, so a column that only fails at apply
 * time would turn one approval into a half-created database. The apply path
 * still has to cope with the vault moving underneath it (a relation target
 * deleted while the Decision sat pending), which is why it can still fail — it
 * just cannot fail on a spec this function accepted.
 *
 * The rules match add_column's own engine checks, so a spec that is legal here
 * stays legal when addDatabaseColumn runs it for real.
 */
async function validateNewDatabaseColumns(
  root: string,
  domainSlug: string,
  raw: unknown,
): Promise<
  | { ok: true; columns: DatabaseColumnSpec[] }
  | { ok: false; result: DatabaseToolResult }
> {
  // Absent is the pre-existing call shape: a database with no columns yet.
  if (raw === undefined || raw === null) return { ok: true, columns: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, result: fail("VALIDATION", "columns must be an array of column objects") };
  }
  if (raw.length < 1 || raw.length > CREATE_DATABASE_COLUMNS_MAX) {
    return {
      ok: false,
      result: fail(
        "VALIDATION",
        `columns must contain 1 to ${CREATE_DATABASE_COLUMNS_MAX} column objects`,
      ),
    };
  }

  const columns: DatabaseColumnSpec[] = [];
  // Case-insensitive because the operator reads the schema as a table header row,
  // and two headers differing only in case read as one column repeated.
  const seenNames = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const columnNumber = i + 1;
    const entry = raw[i];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      return {
        ok: false,
        result: fail("VALIDATION", `Column ${columnNumber}: must be a JSON object`),
      };
    }
    const spec = entry as Record<string, unknown>;

    if (!isNonEmptyString(spec.name)) {
      return { ok: false, result: fail("VALIDATION", `Column ${columnNumber}: name is required`) };
    }
    const name = spec.name.trim();
    const longName = oversizedLabel(`Column ${columnNumber}: the name`, name);
    if (longName) return { ok: false, result: fail("VALIDATION", longName) };
    if (seenNames.has(name.toLowerCase())) {
      return {
        ok: false,
        result: fail("VALIDATION", `Column ${columnNumber}: duplicate column name "${name}"`),
      };
    }
    seenNames.add(name.toLowerCase());

    if (!isNonEmptyString(spec.type)) {
      return { ok: false, result: fail("VALIDATION", `Column ${columnNumber}: type is required`) };
    }
    const type = spec.type as DatabaseColumnType;
    if (!(DATABASE_COLUMN_TYPES as readonly string[]).includes(type)) {
      return {
        ok: false,
        result: fail(
          "VALIDATION",
          `Column ${columnNumber}: Unknown column type: ${type}. One of: ${DATABASE_COLUMN_TYPES.join(", ")}`,
        ),
      };
    }

    // Same coercion add_column applies, so a spec filed here is the spec the
    // engine will store. A non-array options value is rejected rather than
    // ignored: silently dropping it would propose a select with no choices.
    let options: string[] | undefined;
    if (spec.options !== undefined && spec.options !== null) {
      if (!Array.isArray(spec.options)) {
        return {
          ok: false,
          result: fail("VALIDATION", `Column ${columnNumber}: options must be an array`),
        };
      }
      options = spec.options.map(String);
    }
    const longOption = options?.find((option) => option.length > TOOL_LABEL_MAX_CHARS);
    if (longOption !== undefined) {
      return {
        ok: false,
        result: fail(
          "VALIDATION",
          `Column ${columnNumber}: an option is ${longOption.length} characters; the limit is ${TOOL_LABEL_MAX_CHARS}`,
        ),
      };
    }
    if (type === "select" && (!options || options.length < 1)) {
      return {
        ok: false,
        result: fail("VALIDATION", `Column ${columnNumber}: select requires at least one option`),
      };
    }

    let relationDatabaseId: string | undefined;
    if (spec.relationDatabaseId !== undefined && spec.relationDatabaseId !== null) {
      if (!isNonEmptyString(spec.relationDatabaseId)) {
        return {
          ok: false,
          result: fail(
            "VALIDATION",
            `Column ${columnNumber}: relationDatabaseId must be a non-empty string`,
          ),
        };
      }
      relationDatabaseId = spec.relationDatabaseId.trim();
    }
    if (type === "relation" && !relationDatabaseId) {
      return {
        ok: false,
        result: fail("VALIDATION", `Column ${columnNumber}: relation requires relationDatabaseId`),
      };
    }
    if (type !== "relation" && relationDatabaseId !== undefined) {
      return {
        ok: false,
        result: fail(
          "VALIDATION",
          `Column ${columnNumber}: relationDatabaseId is only valid for type 'relation'`,
        ),
      };
    }
    // The new database cannot be a relation target for itself (it does not exist
    // until approval), so only a database already in this live domain qualifies.
    if (relationDatabaseId) {
      const target = await getDatabase(root, domainSlug, relationDatabaseId);
      if (!target.ok) {
        return {
          ok: false,
          result: fail(
            "VALIDATION",
            `Column ${columnNumber}: relation target not found in this domain: ${relationDatabaseId}`,
          ),
        };
      }
    }

    const column: DatabaseColumnSpec = { name, type };
    if (options) column.options = options;
    if (relationDatabaseId) column.relationDatabaseId = relationDatabaseId;
    columns.push(column);
  }

  return { ok: true, columns };
}

/**
 * KAR-65 §3.2: used only to title a Decision and enable the extra finance checks.
 * It is deliberately NOT used to decide whether to gate: the gate is
 * unconditional, for every database in every live domain under any sotMode.
 *
 * The predicate itself lives in `database-lifecycle.ts`, beside the refusal it
 * feeds: a finance database is one of the two lifecycles' untouchable tables, and
 * the propose and apply paths must agree about which ones those are.
 */

function decisionTitle(
  op: DatabaseDecisionBody["op"],
  db: DatabaseMeta | null,
  domainSlug: string,
  label: string | null,
  name?: string,
): string {
  if (op === "create-database") return `New database "${name}" in ${domainSlug}`;
  if (op === "add-column") return `Add column "${name}" to ${db?.name ?? "database"}`;
  if (isFinanceDb(domainSlug, db?.id ?? "")) {
    return `${label ? `${label} in ` : "Row in "}${db?.name ?? "finance"}`;
  }
  if (op === "delete") return `Delete row from ${db?.name ?? "database"}`;
  return `${label ? `${label} in ` : "New row in "}${db?.name ?? "database"}`;
}

/**
 * KAR-65 §4: a sync conflict on the target row blocks the proposal. The match is
 * row-scoped, because conflicts are per row / external id — one unrelated conflict
 * must not block every write to a database. rowId is matched first: it is the
 * direct local row identifier and the tool already has it in hand. Matching on
 * externalId alone never fires for a chat-posted row, which carries
 * external_id: null.
 *
 * Conflict *resolution* stays operator-only: resolveSyncConflict is a write, and
 * exposing it would be an ungated mutation path.
 */
async function checkConflicts(
  root: string,
  domainSlug: string,
  db: DatabaseMeta,
  rowId: string | null,
  cells: Record<string, unknown> | null,
): Promise<DatabaseToolResult | null> {
  if (db.adapter === null) return null;
  const listed = await listSyncConflicts(root, domainSlug, db.id);
  const conflicts = listed.ok ? listed.value : [];
  if (conflicts.length === 0) return null;

  const names = conflicts.map((c) => c.rowId ?? c.externalId).join(", ");

  if (rowId == null) {
    // A create is unmatchable by construction: there is no external_id cell to
    // compare and no row to match. This is the one case where the block is
    // database-scoped, because a create genuinely cannot be attributed to a
    // specific conflicting row.
    return {
      error: {
        code: "CONFLICT",
        message:
          "Resolve the outstanding sync conflicts on this database before proposing a new row. " +
          `Conflicting rows: ${names}`,
      },
    };
  }

  const externalIdColId = db.columns.find(
    (c) => c.name.toLowerCase() === "external_id" || c.id === "external_id",
  )?.id;
  const proposedExternalId =
    externalIdColId && cells ? (cells[externalIdColId] as string | undefined) : undefined;

  const match = conflicts.find(
    (c) =>
      (c.rowId != null && c.rowId === rowId) ||
      (proposedExternalId != null && c.externalId != null && c.externalId === proposedExternalId),
  );
  if (!match) return null;
  return {
    error: {
      code: "CONFLICT",
      message:
        "This row has an unresolved sync conflict. Resolve it in the studio, then propose again. " +
        `Conflicting rows: ${names}`,
    },
  };
}

/**
 * The write policy for the database tools (operator decision, 2026-10-28).
 *
 * Adding data is not a change to data that already exists, so it does not wait
 * in the approval queue: the chat confirmation is the operator's yes, and the
 * tool then writes. That covers a NEW DATABASE (`create_database`), a NEW ROW
 * (`upsert_row` with no id) and a BATCH OF NEW ROWS (`insert_rows`).
 *
 * Changing what the vault already holds still goes through Decisions:
 * `upsert_row` with an id (an update), `delete_row`, `add_column`,
 * `add_column_option`, `delete_database` and `merge_databases` all file one
 * pending Decision and write nothing until the operator approves it. That
 * is the operator's own line — "the update or delete of existing data should
 * definitely go through the decision gate" — and it is why the direct path
 * below is limited to creates. Deleting a whole database and moving its rows
 * into another one (2026-11-15) are changes to data that exists, so they are on
 * the gated side for the same reason; LAWS/DATABASES.md says so in as many
 * words.
 *
 * Ingest mappings and batches keep their own gate (LAWS/DATABASES.md): they are
 * not the companion adding a row it was asked for, they are a file import whose
 * mapping the operator has not seen.
 *
 * A write applied directly is logged here, because the Life log is how the
 * operator sees what the companion added when no Decision card exists to show
 * it. `createDatabase` writes its own `database.created` line; rows have no
 * engine-level log, so this is where they get one.
 */
async function logAppliedRows(
  root: string,
  actor: Actor,
  input: {
    domainSlug: string;
    databaseId: string;
    databaseName: string;
    rowIds: string[];
    /** The first row's display label, for a single-row write's summary. */
    label?: string | null;
  },
): Promise<void> {
  const rowCount = input.rowIds.length;
  const result = await appendLog(root, {
    domainSlug: input.domainSlug,
    type: rowCount === 1 ? "database.row.created" : "database.rows.created",
    summary:
      rowCount === 1
        ? `Added ${input.label ?? "a row"} to ${input.databaseName}`
        : `Added ${rowCount} rows to ${input.databaseName}`,
    payload: {
      databaseId: input.databaseId,
      databaseName: input.databaseName,
      rowIds: input.rowIds,
      rowCount,
    },
    actor,
  });
  // The rows are already written: a log line that could not be appended is not a
  // reason to answer the write as failed and invite the agent to write it again.
  void result;
}

/** File the Decision and return the tool's success shape. Nothing is written here. */
async function fileDecision(
  root: string,
  actor: Actor,
  input: {
    target:
      | { type: "database-row"; domainSlug: string; databaseId: string; rowId: string | null }
      | { type: "database"; domainSlug: string; databaseId: string }
      | { type: "database-batch"; domainSlug: string; databaseId: string };
    proposedTitle: string;
    body: DatabaseDecisionBody;
    previousBodyMarkdown: string | null;
  },
): Promise<DatabaseToolResult> {
  const created = await createDecision(root, {
    target: input.target,
    proposedTitle: input.proposedTitle,
    proposedBodyMarkdown: JSON.stringify(input.body, null, 2),
    previousBodyMarkdown: input.previousBodyMarkdown,
    // The actor is the one executeTool received, never one from args: a
    // model-controlled parameter is not an identity source.
    actor,
  });
  if (!created.ok) return engineError(created.error);
  return { decisionId: created.value.id, status: created.value.status };
}

export async function executeDatabaseTool(
  root: string,
  actor: Actor,
  name: string,
  args: Record<string, unknown>,
): Promise<DatabaseToolResult> {
  switch (name) {
    // Reads are direct. They never create Decisions: they are idempotent, leave
    // no trace, and the agent needs them to discover the schemas it must write.
    case "list_databases": {
      const requested = args.domainSlug;
      let slugs: string[];
      let scope: string | null;
      if (requested !== undefined && requested !== null) {
        const live = await requireLiveDomain(root, requested);
        if (!live.ok) return live.result;
        slugs = [live.slug];
        scope = live.slug;
      } else {
        slugs = await liveDomainSlugs(root);
        scope = null;
      }

      // Kits come from the existing listInstalledKits, keyed per domain. A domain
      // with no registry.json yields [] — the accessor already catches.
      const kits: Array<{ domainSlug: string; kits: string[] }> = [];
      for (const slug of slugs) {
        const installed = await listInstalledKits(root, slug);
        kits.push({ domainSlug: slug, kits: installed.ok ? installed.value : [] });
      }

      const listed = await listDatabases(root, scope);
      if (!listed.ok) return engineError(listed.error);
      const databases = listed.value.filter((entry) => slugs.includes(entry.domainSlug));
      return { kits, databases };
    }

    case "get_database": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      const db = await getDatabase(root, live.slug, String(args.databaseId));
      if (!db.ok) return engineError(db.error);
      return { database: db.value };
    }

    case "list_rows": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      const limit = pageInt(args.limit, { min: 1, max: 500, fallback: 100, label: "limit" });
      if (!limit.ok) return limit.result;
      const offset = pageInt(args.offset, {
        min: 0,
        max: Number.MAX_SAFE_INTEGER,
        fallback: 0,
        label: "offset",
      });
      if (!offset.ok) return offset.result;

      const databaseId = String(args.databaseId);
      // Presence is checked before the engine so a missing arg is VALIDATION
      // rather than a NOT_FOUND from a malformed lookup.
      const db = await getDatabase(root, live.slug, databaseId);
      if (!db.ok) return engineError(db.error);

      const listed = await listRows(root, live.slug, databaseId, {
        limit: limit.value,
        offset: offset.value,
      });
      if (!listed.ok) return engineError(listed.error);
      const total = await countRows(root, live.slug, databaseId);
      return {
        rows: listed.value,
        // Without the total, a truncated page is indistinguishable from a
        // complete answer.
        total: total.ok ? total.value : listed.value.length,
        limit: limit.value,
        offset: offset.value,
      };
    }

    case "get_row": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      if (!isNonEmptyString(args.id)) {
        return fail("VALIDATION", "id is required");
      }
      const row = await getRow(
        root,
        live.slug,
        String(args.databaseId),
        String(args.id),
      );
      if (!row.ok) return engineError(row.error);
      return { row: row.value };
    }

    case "list_decisions": {
      // Read-only. The agent can see the outcome of its proposals but cannot
      // resolve one: resolveDecision takes a resolution, so wiring it to MCP
      // would hand the agent the approve button. This is what makes "do not
      // retry a rejected write" enforceable.
      const limit = pageInt(args.limit, { min: 1, max: 100, fallback: 20, label: "limit" });
      if (!limit.ok) return limit.result;
      if (args.status !== undefined && args.status !== null) {
        if (args.status !== "pending" && args.status !== "approved" && args.status !== "rejected") {
          return fail("VALIDATION", "status must be one of: pending, approved, rejected");
        }
      }
      const listed = await listDecisions(root);
      if (!listed.ok) return engineError(listed.error);
      let items = listed.value;
      if (args.status) items = items.filter((d) => d.status === args.status);
      const ordered = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return {
        decisions: ordered.slice(0, limit.value).map((d) => ({
          id: d.id,
          status: d.status,
          proposedTitle: d.proposedTitle,
          createdAt: d.createdAt,
          // A terminal apply failure records why, so the agent can tell a
          // proposal to re-read and start over from one to leave alone.
          reason: d.reason,
        })),
      };
    }

    // ─── Writes. A create writes now; a change to existing data files a Decision. ──
    case "upsert_row": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      if (args.id !== undefined && args.id !== null && !isNonEmptyString(args.id)) {
        return fail("VALIDATION", "id must be a non-empty string when provided");
      }
      const cells = args.cells;
      if (cells === null || typeof cells !== "object" || Array.isArray(cells)) {
        return fail("VALIDATION", "cells must be a JSON object keyed by column id");
      }
      const rawCellMap = cells as Record<string, unknown>;
      // validateCells passes vacuously on {}, so an empty map is rejected here.
      if (Object.keys(rawCellMap).length === 0) {
        return fail("VALIDATION", "cells must not be empty");
      }

      const { slug: domainSlug } = live;
      // Normalise before the write is labelled or filed, so a pending Decision
      // shows the cells that will actually land — not the polluted payee.
      const normalisedPayee = await normaliseFinancePayeeCells(
        root,
        domainSlug,
        String(args.databaseId),
        rawCellMap,
      );
      const payeeWarnings = describePayeeIssues(normalisedPayee.issues);
      const databaseId = String(args.databaseId);
      const rowId = isNonEmptyString(args.id) ? String(args.id) : null;

      const db = await getDatabase(root, domainSlug, databaseId);
      if (!db.ok) return engineError(db.error);
      const dbMeta = db.value;

      // A ledger row says who wrote it, and this door writes as the agent.
      const cellMap = stampAgentProvenance(
        domainSlug,
        databaseId,
        dbMeta,
        normalisedPayee.cells,
      );
      const oversized = oversizedCell(dbMeta, cellMap);
      if (oversized) return fail("VALIDATION", oversized);

      const conflict = await checkConflicts(root, domainSlug, dbMeta, rowId, cellMap);
      if (conflict) return conflict;

      // Dedup reuses the ingest predicate, keyed on external_id alone, so the
      // agent's rule cannot drift from the path it mirrors. A chat-posted row
      // carries external_id: null and is correctly not rejected by this. The
      // row being updated is excluded: an update carries the row's whole cell
      // set, so its own external_id comes back with it and would otherwise
      // make every synced row uneditable.
      const externalIdColId = dbMeta.columns.find(
        (c) => c.name.toLowerCase() === "external_id" || c.id === "external_id",
      )?.id;
      const externalId = externalIdColId ? cellMap[externalIdColId] : undefined;
      if (typeof externalId === "string" && externalId) {
        if (await lookupExternalId(root, domainSlug, databaseId, externalId, rowId ?? undefined)) {
          return fail("VALIDATION", `An external_id of ${externalId} already exists in this database`);
        }
      }

      // The relation-row-exists and posted-transaction rules are checked here
      // for both shapes: a direct create must not write a row the engine will
      // reject, and a pending update must not be filed against one either.
      const referential = await checkDatabaseCells(root, domainSlug, databaseId, cellMap);
      if (!referential.ok) return engineError(referential.error);

      const label = rowDisplayLabel(dbMeta, cellMap) || null;

      // No id means a NEW row: data the operator asked to add, not a change to
      // data the vault holds. It is written now and logged, with no Decision —
      // the chat confirmation is the answer. An update (the branch below) is a
      // change to existing data and always goes through the approval queue.
      if (rowId === null) {
        const written = await upsertRow(root, domainSlug, databaseId, { cells: cellMap });
        if (!written.ok) return engineError(written.error);
        await logAppliedRows(root, actor, {
          domainSlug,
          databaseId,
          databaseName: dbMeta.name,
          rowIds: [written.value.id],
          label,
        });
        return {
          posted: true,
          applied: true,
          databaseId,
          rowId: written.value.id,
          rowCount: 1,
          ...(payeeWarnings.length > 0 ? { warnings: payeeWarnings } : {}),
        };
      }

      // Capture the current state so the inbox shows a real before/after, and so
      // the apply can refuse a proposal made against a row that has moved on.
      const existing = await getRow(root, domainSlug, databaseId, rowId);
      if (!existing.ok) return engineError(existing.error);
      const previousCells = existing.value.cells as Record<string, unknown>;
      const expectedUpdatedAt = existing.value.updatedAt;

      const body: DatabaseDecisionBody = {
        op: "upsert",
        databaseName: dbMeta.name,
        rowLabel: label,
        previousCells,
        cells: cellMap,
        expectedUpdatedAt,
      };
      const filed = await fileDecision(root, actor, {
        target: { type: "database-row", domainSlug, databaseId, rowId },
        proposedTitle: decisionTitle("upsert", dbMeta, domainSlug, label),
        body,
        previousBodyMarkdown: previousCells ? JSON.stringify(previousCells, null, 2) : null,
      });
      if ("error" in filed) return filed;
      const decisionId = String((filed as { decisionId: string }).decisionId);
      return {
        decisionId,
        status: "pending",
        posted: false,
        rowCount: 1,
        ...(payeeWarnings.length > 0 ? { warnings: payeeWarnings } : {}),
      };
    }

    case "delete_row": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      if (!isNonEmptyString(args.id)) {
        return fail("VALIDATION", "id is required");
      }
      const { slug: domainSlug } = live;
      const databaseId = String(args.databaseId);
      const rowId = String(args.id);

      const db = await getDatabase(root, domainSlug, databaseId);
      if (!db.ok) return engineError(db.error);
      const dbMeta = db.value;

      const existing = await getRow(root, domainSlug, databaseId, rowId);
      if (!existing.ok) return engineError(existing.error);
      const previousCells = existing.value.cells as Record<string, unknown>;

      const conflict = await checkConflicts(root, domainSlug, dbMeta, rowId, previousCells);
      if (conflict) return conflict;

      const label = rowDisplayLabel(dbMeta, previousCells) || null;
      const body: DatabaseDecisionBody = {
        op: "delete",
        databaseName: dbMeta.name,
        rowLabel: label,
        previousCells,
        cells: null,
        expectedUpdatedAt: existing.value.updatedAt,
      };
      return fileDecision(root, actor, {
        target: { type: "database-row", domainSlug, databaseId, rowId },
        proposedTitle: decisionTitle("delete", dbMeta, domainSlug, label),
        body,
        previousBodyMarkdown: JSON.stringify(previousCells, null, 2),
      });
    }

    case "create_database": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.name)) {
        return fail("VALIDATION", "name is required");
      }
      const { slug: domainSlug } = live;
      const name = String(args.name).trim();
      const longName = oversizedLabel("The database name", name);
      if (longName) return fail("VALIDATION", longName);

      // Prevention belongs with the tool, not only with the prompt. The
      // companion minted four "Supplement log" tables because "call
      // list_databases first" is advice a model forgets; a second database whose
      // name (trimmed, case-insensitive) already exists in this area is refused,
      // and the message tells it which id to reuse. The Data page can still make
      // a same-named database by hand — this rule is about the tool path.
      const existingDatabases = await listDatabases(root, domainSlug);
      if (existingDatabases.ok) {
        const key = name.toLowerCase();
        const collision = existingDatabases.value.find(
          (entry) => entry.database.name.trim().toLowerCase() === key,
        );
        if (collision) {
          return fail(
            "VALIDATION",
            `A database named "${collision.database.name.trim()}" already exists in ${domainSlug} ` +
              `(id ${collision.database.id}). Use it instead of creating another; rename the new ` +
              "one if it is genuinely different.",
          );
        }
      }

      const validatedColumns = await validateNewDatabaseColumns(
        root,
        domainSlug,
        args.columns,
      );
      if (!validatedColumns.ok) return validatedColumns.result;

      // A new database is data the operator asked to add, so it is written now
      // rather than parked in the approval queue: the chat confirmation is the
      // answer. `createDatabase` mints the id and logs `database.created`; the
      // columns are added one by one, exactly as the old approve path did, so a
      // database and its schema are still one call.
      const created = await createDatabase(root, domainSlug, { name });
      if (!created.ok) return engineError(created.error);
      const databaseId = created.value.id;

      for (let i = 0; i < validatedColumns.columns.length; i++) {
        const spec = validatedColumns.columns[i]!;
        const added = await addDatabaseColumn(root, domainSlug, databaseId, spec);
        if (!added.ok) {
          // The database itself is already written. Saying which column failed
          // and leaving the rest to add_column is honest; reporting the whole
          // call as "nothing happened" would not be.
          return fail(
            "FAILED",
            `Database "${name}" was created, but column ${i + 1} "${spec.name}" failed: ` +
              `${added.error}. Add the remaining columns with add_column.`,
          );
        }
      }

      return {
        applied: true,
        databaseId,
        name,
        columns: validatedColumns.columns.length,
      };
    }

    case "add_column": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      if (!isNonEmptyString(args.name)) {
        return fail("VALIDATION", "name is required");
      }
      if (!isNonEmptyString(args.type)) {
        return fail("VALIDATION", "type is required");
      }
      const type = String(args.type) as DatabaseColumnType;
      if (!(DATABASE_COLUMN_TYPES as readonly string[]).includes(type)) {
        return fail(
          "VALIDATION",
          `Unknown column type: ${type}. One of: ${DATABASE_COLUMN_TYPES.join(", ")}`,
        );
      }
      const options = Array.isArray(args.options) ? args.options.map(String) : undefined;
      if (type === "select" && (!options || options.length < 1)) {
        return fail("VALIDATION", "select requires at least one option");
      }
      const relationDatabaseId = isNonEmptyString(args.relationDatabaseId)
        ? String(args.relationDatabaseId)
        : undefined;
      if (type === "relation" && !relationDatabaseId) {
        return fail("VALIDATION", "relation requires relationDatabaseId");
      }
      if (type !== "relation" && relationDatabaseId !== undefined) {
        return fail("VALIDATION", "relationDatabaseId is only valid for type 'relation'");
      }

      const { slug: domainSlug } = live;
      const databaseId = String(args.databaseId);
      const db = await getDatabase(root, domainSlug, databaseId);
      if (!db.ok) return engineError(db.error);
      const dbMeta = db.value;

      if (relationDatabaseId) {
        const target = await getDatabase(root, domainSlug, relationDatabaseId);
        if (!target.ok) return engineError(target.error);
      }

      // The target deliberately identifies only the database: addDatabaseColumn
      // mints the column id itself, so the Decision cannot name a column. The
      // column spec lives in the body, which is what the operator approves.
      const name = String(args.name).trim();
      const longName = oversizedLabel("The column name", name);
      if (longName) return fail("VALIDATION", longName);

      // The rule the engine enforces, asked before the card is filed: a second
      // header with this name cannot land, so handing the operator a Decision
      // that can only fail on approval wastes their click. Case-insensitive for
      // the same reason `create_database` is.
      const clash = dbMeta.columns.find(
        (column) => column.name.trim().toLowerCase() === name.toLowerCase(),
      );
      if (clash) {
        return fail(
          "VALIDATION",
          `A column named "${clash.name}" already exists in "${dbMeta.name}". ` +
            "Use it, or give this one a genuinely different name.",
        );
      }

      const longOption = options?.find((option) => option.length > TOOL_LABEL_MAX_CHARS);
      if (longOption !== undefined) {
        return fail(
          "VALIDATION",
          `An option is ${longOption.length} characters; the limit is ${TOOL_LABEL_MAX_CHARS}`,
        );
      }
      const body: DatabaseDecisionBody = {
        op: "add-column",
        name,
        type,
        options,
        relationDatabaseId,
        databaseName: dbMeta.name,
        rowLabel: null,
        previousCells: null,
        cells: null,
        expectedUpdatedAt: null,
      };
      return fileDecision(root, actor, {
        target: { type: "database", domainSlug, databaseId },
        proposedTitle: decisionTitle("add-column", dbMeta, domainSlug, null, name),
        body,
        previousBodyMarkdown: null,
      });
    }

    case "add_column_option": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      if (!isNonEmptyString(args.columnId) && !isNonEmptyString(args.columnName)) {
        return fail("VALIDATION", "columnId or columnName is required");
      }
      const { slug: domainSlug } = live;
      const databaseId = String(args.databaseId);
      const db = await getDatabase(root, domainSlug, databaseId);
      if (!db.ok) return engineError(db.error);
      const dbMeta = db.value;

      // An id is exact; a name is what the operator said out loud ("the kind
      // column"), and the registry refuses two columns with one name, so either
      // identifies exactly one column here.
      const columnId = isNonEmptyString(args.columnId) ? String(args.columnId).trim() : null;
      const wantedName = isNonEmptyString(args.columnName)
        ? String(args.columnName).trim().toLowerCase()
        : null;
      const column = columnId
        ? dbMeta.columns.find((c) => c.id === columnId)
        : dbMeta.columns.find((c) => c.name.trim().toLowerCase() === wantedName);
      if (!column) {
        // The ids and names are returned because the caller's next move is to
        // re-read the schema; naming the select columns turns one retry into
        // one answer.
        const selects = dbMeta.columns.filter((c) => c.type === "select");
        return fail(
          "VALIDATION",
          `Column not found in "${dbMeta.name}": ${columnId ?? wantedName ?? ""}. ` +
            (selects.length > 0
              ? `Select columns: ${selects.map((c) => `${c.name} (${c.id})`).join(", ")}.`
              : "That database has no select columns."),
        );
      }
      if (column.type !== "select") {
        return fail(
          "VALIDATION",
          `Column "${column.name}" is a ${column.type} column; only a select column has options.`,
        );
      }

      const rawOptions = args.options;
      if (
        !Array.isArray(rawOptions) ||
        rawOptions.length < 1 ||
        rawOptions.length > COLUMN_OPTIONS_PER_CALL_MAX
      ) {
        return fail(
          "VALIDATION",
          `options must be an array of 1 to ${COLUMN_OPTIONS_PER_CALL_MAX} option labels`,
        );
      }

      // Appended, never replaced: the engine stores a list, and a caller that
      // sent only the new choice must not silently drop the operator's other
      // choices (which would strand every row still holding one of them).
      const existing = column.options ?? [];
      const taken = new Set(existing.map((option) => option.trim().toLowerCase()));
      const added: string[] = [];
      for (let i = 0; i < rawOptions.length; i++) {
        if (!isNonEmptyString(rawOptions[i])) {
          return fail("VALIDATION", `options[${i}] must be a non-empty string`);
        }
        const option = String(rawOptions[i]).trim();
        const longOption = oversizedLabel(`Option "${option}"`, option);
        if (longOption) return fail("VALIDATION", `options[${i}]: ${longOption}`);
        const key = option.toLowerCase();
        if (taken.has(key)) continue;
        taken.add(key);
        added.push(option);
      }
      if (added.length === 0) {
        return fail(
          "VALIDATION",
          `Column "${column.name}" already offers ` +
            (rawOptions.length === 1
              ? `"${String(rawOptions[0]).trim()}"`
              : "every option in this call"),
        );
      }

      const options = [...existing, ...added];
      if (options.length > COLUMN_OPTIONS_MAX) {
        return fail(
          "VALIDATION",
          `Column "${column.name}" would hold ${options.length} options; a select may hold ${COLUMN_OPTIONS_MAX}.`,
        );
      }

      const body: DatabaseDecisionBody = {
        op: "add-column-option",
        databaseName: dbMeta.name,
        rowLabel: null,
        previousCells: null,
        cells: null,
        expectedUpdatedAt: null,
        columnId: column.id,
        columnName: column.name,
        options,
        previousOptions: existing,
      };
      const filed = await fileDecision(root, actor, {
        target: { type: "database", domainSlug, databaseId },
        proposedTitle:
          added.length === 1
            ? `Add option "${added[0]}" to column "${column.name}" in "${dbMeta.name}"`
            : `Add ${added.length} options to column "${column.name}" in "${dbMeta.name}"`,
        body,
        previousBodyMarkdown: null,
      });
      if ("error" in filed) return filed;
      const decisionId = String((filed as { decisionId: string }).decisionId);
      return {
        decisionId,
        status: "pending",
        posted: false,
        columnId: column.id,
        columnName: column.name,
        added,
        options,
      };
    }

    // ─── Database lifecycle: one pending Decision each, nothing written. ──────
    case "delete_database": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      const { slug: domainSlug } = live;
      const databaseId = String(args.databaseId);

      const db = await getDatabase(root, domainSlug, databaseId);
      if (!db.ok) return engineError(db.error);
      const dbMeta = db.value;

      // The guards are refusals, not errors: nothing is filed, and the message
      // says what has to be removed first. They are re-checked on approve.
      const refusal = await describeDatabaseLifecycleRefusal(root, domainSlug, databaseId);
      if (refusal) return fail("VALIDATION", refusal);

      // The row count the operator is shown and the digest the apply re-checks
      // are read together, from the same table snapshot.
      const rows = await databaseRowFingerprint(root, domainSlug, databaseId);
      if (!rows.ok) return engineError(rows.error);

      const body: DatabaseDecisionBody = {
        op: "delete-database",
        databaseName: dbMeta.name,
        rowLabel: null,
        previousCells: null,
        cells: null,
        expectedUpdatedAt: null,
        rowCount: rows.value.rowCount,
        fingerprint: rows.value.fingerprint,
      };
      const filed = await fileDecision(root, actor, {
        target: { type: "database", domainSlug, databaseId },
        proposedTitle: `Delete database "${dbMeta.name}"`,
        body,
        previousBodyMarkdown: null,
      });
      if ("error" in filed) return filed;
      const decisionId = String((filed as { decisionId: string }).decisionId);
      return {
        decisionId,
        status: "pending",
        posted: false,
        databaseId,
        name: dbMeta.name,
        rowCount: rows.value.rowCount,
      };
    }

    case "merge_databases": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.targetDatabaseId)) {
        return fail("VALIDATION", "targetDatabaseId is required");
      }
      const { slug: domainSlug } = live;
      const targetDatabaseId = String(args.targetDatabaseId).trim();

      const rawSources = args.sourceDatabaseIds;
      if (!Array.isArray(rawSources)) {
        return fail("VALIDATION", "sourceDatabaseIds must be an array of database ids");
      }
      if (rawSources.length < 1 || rawSources.length > MERGE_SOURCES_MAX) {
        return fail(
          "VALIDATION",
          `sourceDatabaseIds must contain 1 to ${MERGE_SOURCES_MAX} database ids`,
        );
      }
      const sourceIds: string[] = [];
      const seenSourceIds = new Set<string>();
      for (let i = 0; i < rawSources.length; i++) {
        if (!isNonEmptyString(rawSources[i])) {
          return fail("VALIDATION", `sourceDatabaseIds[${i}] must be a non-empty database id`);
        }
        const id = String(rawSources[i]).trim();
        if (seenSourceIds.has(id)) {
          return fail("VALIDATION", `sourceDatabaseIds names the same database twice: ${id}`);
        }
        seenSourceIds.add(id);
        sourceIds.push(id);
      }
      if (sourceIds.includes(targetDatabaseId)) {
        return fail("VALIDATION", "A database cannot be merged into itself");
      }
      const dedupe = args.dedupe === undefined || args.dedupe === null ? true : args.dedupe;
      if (typeof dedupe !== "boolean") {
        return fail("VALIDATION", "dedupe must be a boolean");
      }

      const target = await getDatabase(root, domainSlug, targetDatabaseId);
      if (!target.ok) return engineError(target.error);
      const targetMeta = target.value;

      // Adapter/kit guards apply to the target as well: it survives, but the
      // merge writes its schema and rows. Relation/view references only block the
      // SOURCES — a card or a relation onto the surviving table stays valid, and
      // refusing it would block collapsing duplicates into the table the operator
      // already reads.
      const targetRefusal = await describeDatabaseLifecycleRefusal(
        root,
        domainSlug,
        targetDatabaseId,
        { references: false },
      );
      if (targetRefusal) return fail("VALIDATION", targetRefusal);

      const sourceMetas: DatabaseMeta[] = [];
      for (const sourceId of sourceIds) {
        const meta = await getDatabase(root, domainSlug, sourceId);
        if (!meta.ok) return engineError(meta.error);
        const refusal = await describeDatabaseLifecycleRefusal(root, domainSlug, sourceId);
        if (refusal) return fail("VALIDATION", refusal);
        sourceMetas.push(meta.value);
      }

      // The column plan is what the operator approves, so a conflict in it is a
      // refusal now rather than a half-applied merge later.
      const plan = await planDatabaseMerge(root, domainSlug, targetMeta, sourceMetas);
      if (!plan.ok) return engineError(plan.error);

      const sources: DatabaseMergeSource[] = [];
      let rowsToMove = 0;
      for (const meta of sourceMetas) {
        const rows = await databaseRowFingerprint(root, domainSlug, meta.id);
        if (!rows.ok) return engineError(rows.error);
        rowsToMove += rows.value.rowCount;
        sources.push({
          databaseId: meta.id,
          name: meta.name,
          rowCount: rows.value.rowCount,
          fingerprint: rows.value.fingerprint,
          columns: readDatabaseColumnSignature(meta),
        });
      }

      // The merge's own digest is a summary of the source fingerprints. The
      // per-source fields are what the apply re-checks; this one lets the card
      // and the log carry one value for the whole move.
      const fingerprint = createHash("sha256")
        .update(
          [...sources]
            .sort((a, b) => a.databaseId.localeCompare(b.databaseId))
            .map((source) => `${source.databaseId}:${source.fingerprint}`)
            .join("\n"),
        )
        .digest("hex");

      const body: DatabaseDecisionBody = {
        op: "merge-databases",
        databaseName: targetMeta.name,
        rowLabel: null,
        previousCells: null,
        cells: null,
        expectedUpdatedAt: null,
        sources,
        newColumns: plan.value.newColumns,
        widenedColumns: plan.value.widenedColumns,
        expectedColumns: readDatabaseColumnSignature(targetMeta),
        dedupe,
        fingerprint,
      };
      const filed = await fileDecision(root, actor, {
        target: { type: "database", domainSlug, databaseId: targetDatabaseId },
        proposedTitle:
          `Merge ${sourceMetas.length} ` +
          `${sourceMetas.length === 1 ? "database" : "databases"} into "${targetMeta.name}"`,
        body,
        previousBodyMarkdown: null,
      });
      if ("error" in filed) return filed;
      const decisionId = String((filed as { decisionId: string }).decisionId);
      return {
        decisionId,
        status: "pending",
        posted: false,
        targetDatabaseId,
        targetName: targetMeta.name,
        sources: sources.map((source) => ({
          databaseId: source.databaseId,
          name: source.name,
          rowCount: source.rowCount,
        })),
        rowsToMove,
        newColumns: plan.value.newColumns.map((spec) => spec.name),
        dedupe,
      };
    }

    case "insert_rows": {
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      if (!isNonEmptyString(args.databaseId)) {
        return fail("VALIDATION", "databaseId is required");
      }
      const { slug: domainSlug } = live;
      const databaseId = String(args.databaseId);
      const db = await getDatabase(root, domainSlug, databaseId);
      if (!db.ok) return engineError(db.error);
      const dbMeta = db.value;

      const rowsArg = args.rows;
      if (!Array.isArray(rowsArg) || rowsArg.length < 1 || rowsArg.length > INSERT_ROWS_MAX) {
        return fail("VALIDATION", "rows must be an array of 1 to 200 cell objects");
      }

      const conflict = await checkConflicts(root, domainSlug, dbMeta, null, null);
      if (conflict) return conflict;

      const externalIdColId = dbMeta.columns.find(
        (c) => c.name.toLowerCase() === "external_id" || c.id === "external_id",
      )?.id;
      const seenExternal = new Set<string>();
      const batchPayeeWarnings = new Set<string>();
      const ids: string[] = [];
      const rows: Array<{ id: string; cells: Record<string, unknown> }> = [];
      const labels: string[] = [];
      for (let i = 0; i < rowsArg.length; i++) {
        const rowNumber = i + 1;
        const cells = rowsArg[i];
        if (cells === null || typeof cells !== "object" || Array.isArray(cells)) {
          return fail("VALIDATION", `Row ${rowNumber}: cells must be a JSON object keyed by column id`);
        }
        const draftCellMap = cells as Record<string, unknown>;
        if (Object.keys(draftCellMap).length === 0) {
          return fail("VALIDATION", `Row ${rowNumber}: cells must not be empty`);
        }
        const normalisedPayee = await normaliseFinancePayeeCells(
          root,
          domainSlug,
          databaseId,
          draftCellMap,
        );
        const cellMap = stampAgentProvenance(
          domainSlug,
          databaseId,
          dbMeta,
          normalisedPayee.cells,
        );
        for (const warning of describePayeeIssues(normalisedPayee.issues)) {
          batchPayeeWarnings.add(warning);
        }

        const oversized = oversizedCell(dbMeta, cellMap);
        if (oversized) return prefixRowError(rowNumber, oversized);

        const typed = await validateRowCells(root, domainSlug, databaseId, cellMap);
        if (!typed.ok) return prefixRowError(rowNumber, typed.error);
        const referential = await checkDatabaseCells(root, domainSlug, databaseId, cellMap);
        if (!referential.ok) return prefixRowError(rowNumber, referential.error);

        const externalId = externalIdColId ? cellMap[externalIdColId] : undefined;
        if (typeof externalId === "string" && externalId) {
          if (
            seenExternal.has(externalId) ||
            (await lookupExternalId(root, domainSlug, databaseId, externalId))
          ) {
            return fail(
              "VALIDATION",
              `Row ${rowNumber}: An external_id of ${externalId} already exists in this database`,
            );
          }
          seenExternal.add(externalId);
        }

        const id = randomUUID();
        ids.push(id);
        rows.push({ id, cells: cellMap });
        labels.push(rowDisplayLabel(dbMeta, cellMap) || "");
      }

      // New rows are data the operator asked to add, so they are written now —
      // one transaction, nothing written if any row fails. This is not a change
      // to existing data, so there is no Decision to approve; the chat is where
      // the operator already said yes and the Life log is where the write is
      // recorded.
      const written = await insertRows(root, domainSlug, databaseId, rows);
      if (!written.ok) return engineError(written.error);
      await logAppliedRows(root, actor, {
        domainSlug,
        databaseId,
        databaseName: dbMeta.name,
        rowIds: ids,
        label: rows.length === 1 ? labels[0] || null : null,
      });
      return {
        posted: true,
        applied: true,
        databaseId,
        rowCount: rows.length,
        rowIds: ids,
        ...(batchPayeeWarnings.size > 0 ? { warnings: [...batchPayeeWarnings] } : {}),
      };
    }

    default:
      return fail("VALIDATION", `Unknown database tool: ${name}`);
  }
}
