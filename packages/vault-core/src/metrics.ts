import fs from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWriteFile } from "./atomic-write.ts";
import { appendLog } from "./log.ts";
import { vaultPaths } from "./paths.ts";
import {
  addDatabaseColumn,
  createDatabase,
  getDatabase,
  insertRows,
  listDatabases,
  openDomainSqliteReadOnly,
  readRegistry,
} from "./domain-databases.ts";
import { isDomainLive, openLiveDomain } from "./area-fence.ts";
import { todayLocalIso } from "./map/dates.ts";
import { isValidLocalIsoDate, periodBounds, previousPeriod } from "./period.ts";
import { applyViewDefaults, buildReadWhere, runView, validateViewSpecForVault } from "./views.ts";
import { createDecision, listDecisions } from "./decisions.ts";
import {
  countSignalsForMetric,
  readSignalMetricFilter,
  readSignalSource,
  type SignalSource,
} from "./signal-metrics.ts";
import {
  FINANCE_DB_IDS,
  FINANCE_DOMAIN_SLUG,
  USER_ACTOR,
  type Actor,
  type DatabaseMeta,
  type DefineMetricInput,
  type DocumentTarget,
  type DomainDatabaseRegistry,
  type MetricDefinition,
  type MetricDefinitionDraft,
  type MetricDefinitionProblem,
  type MetricFormatting,
  type MetricMagnitude,
  type MetricSummary,
  type Result,
  type ReviewCadence,
  type SignalMetricScope,
  type ViewSpec,
  type WeekStartDay,
} from "./types.ts";
import type { SqlBindable } from "./sql-bind.ts";

export type { DefineMetricInput } from "./types.ts";

/**
 * Metric definitions (2026-11-26 metrics design, §10).
 *
 * A definition is the operator's named measurement — label, unit, source,
 * aggregation, target, formatting — stored as ONE JSON per metric under
 * `domains/<slug>/metrics/<id>.json`, exactly like a saved view. That shape is
 * deliberate: a per-area `metrics.json` would be rewritten wholesale and could
 * drop a concurrent edit, and rows in the SQLite book would put config in data
 * (the book is exported, not git-committed). One file per metric is the pattern
 * the tree already trusts for views, and it keeps definition history in git.
 *
 * The rows a metric reads are ordinary rows: an `events` metric logs dated rows
 * into the area's `metrics` database, and a `derived` metric runs the view spec
 * the definition carries. Both are folded by the same view engine, so a figure,
 * the Analytics matrix and a dashboard card can never disagree about a number.
 */

/** A metric id is a filename segment: one leading alphanumeric, then safe chars. */
export const METRIC_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/** The id and name of the per-area table that carries manually logged events. */
export const METRICS_DATABASE_ID = "metrics";
export const METRICS_DATABASE_NAME = "Metrics";

const MAX_LABEL_CHARS = 120;
const MAX_UNIT_CHARS = 40;
const MAX_FORMAT_CHARS = 12;

/**
 * A refused metric operation, in the vocabulary the tool door can hand back.
 *
 * `EXISTS` is its own code rather than a string a caller has to match: creating
 * a definition applies immediately (spec §10.6), but CHANGING one goes through a
 * Decision (spec §17.1). The store refuses to overwrite; the tool door turns an
 * `EXISTS` into the update Decision rather than inventing a second write path.
 */
export type MetricErrorCode = "MALFORMED" | "EXISTS" | "NOT_FOUND" | "FAILED";

export type MetricResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: MetricErrorCode; error: string };

/**
 * The one-number ViewSpec the engine builds for a bridge draft's derived form.
 *
 * The Analytics form and an edit draft can name what to measure but cannot build
 * a ViewSpec, so the engine assembles exactly the shape a valid `metric` spec
 * has: one database, no grouping/series/blocks, an empty filter list, the `all`
 * window (rewritten to the review period at read time), the definition's
 * aggregation as the measure, and `convertToZar: false`. The `limit` is the
 * engine's own default for an ungrouped aggregate, not a ranked-list limit.
 * `validateDerivedSpec` then validates it exactly as a hand-written spec.
 */
export function synthesizeDerivedMetricSpec(input: {
  databaseId: string;
  measureColumnId?: string | null;
  timeColumnId: string;
  measure: DefineMetricInput["aggregation"];
  title: string;
}): Omit<ViewSpec, "schemaVersion"> {
  const measureColumnId =
    input.measure === "count"
      ? null
      : typeof input.measureColumnId === "string" && input.measureColumnId.trim()
        ? input.measureColumnId.trim()
        : null;
  return {
    databaseId: input.databaseId.trim(),
    title: input.title.trim(),
    presentation: "metric",
    groupBy: null,
    timeBucket: null,
    timeColumnId: input.timeColumnId.trim(),
    timeWindow: "all",
    filters: [],
    measure: input.measure,
    measureColumnId,
    per: null,
    sort: { by: "value", dir: "desc" },
    limit: 12,
    convertToZar: false,
    columns: [],
  };
}

/**
 * Turn the bridge's draft into the engine's write payload.
 *
 * A derived draft's `spec` is synthesized here, before validation, so the create
 * path and the update-Decision path see one shape. An events draft carries its
 * `eventKey`; a `direction: null` from a form means "no direction", so it is
 * dropped rather than stored as an invalid value.
 */
export function draftToDefineMetricInput(draft: MetricDefinitionDraft): DefineMetricInput {
  const common: DefineMetricInput = {
    id: draft.id,
    label: draft.label,
    unit: draft.unit,
    source: draft.source,
    aggregation: draft.aggregation,
    ...(draft.target !== undefined ? { target: draft.target } : {}),
    ...(draft.direction !== undefined && draft.direction !== null
      ? { direction: draft.direction }
      : {}),
    ...(draft.formatting !== undefined && draft.formatting !== null
      ? { formatting: draft.formatting }
      : {}),
  };
  if (draft.source === "events") {
    return { ...common, eventKey: draft.eventKey };
  }
  if (draft.source === "signals") {
    return {
      ...common,
      signalScope: draft.signalScope,
      ...(draft.signalKinds && draft.signalKinds.length > 0
        ? { signalKinds: draft.signalKinds }
        : {}),
      ...(draft.signalTypes && draft.signalTypes.length > 0
        ? { signalTypes: draft.signalTypes }
        : {}),
      ...(draft.signalStatuses && draft.signalStatuses.length > 0
        ? { signalStatuses: draft.signalStatuses }
        : {}),
    };
  }
  return {
    ...common,
    databaseId: draft.databaseId,
    ...(draft.measureColumnId !== undefined
      ? { measureColumnId: draft.measureColumnId }
      : {}),
    timeColumnId: draft.timeColumnId,
  };
}

/** The engine payload for a stored definition, for a Decision target. */
function definitionInputFrom(definition: MetricDefinition): DefineMetricInput {
  const {
    schemaVersion: _schemaVersion,
    domainSlug: _domainSlug,
    createdBy: _createdBy,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...input
  } = definition;
  void _schemaVersion;
  void _domainSlug;
  void _createdBy;
  void _createdAt;
  void _updatedAt;
  return input;
}

/** The display sign rule a metric's number is printed with; never affects a query. */
export function metricMagnitude(
  formatting: MetricFormatting | null | undefined,
): MetricMagnitude | null {
  return formatting?.magnitude ?? null;
}

/**
 * `value` as the operator sees it: the magnitude rule applied, nothing else.
 * Formatting (decimals, prefix, suffix, grouping) is the renderer's business;
 * this is the one transformation that changes the sign of the number shown, and
 * it is kept here so a figure and the Analytics matrix cannot apply it twice.
 */
export function metricDisplayValue(
  value: number | null,
  formatting: MetricFormatting | null | undefined,
): number | null {
  if (value === null) return null;
  const magnitude = metricMagnitude(formatting);
  if (magnitude === "abs") return Math.abs(value);
  if (magnitude === "negate") return -value;
  return value;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function validFormatting(raw: unknown): MetricFormatting | null {
  if (raw == null) return null;
  if (!isPlainObject(raw)) return null;
  const out: MetricFormatting = {};
  if (raw.decimals !== undefined && raw.decimals !== null) {
    if (typeof raw.decimals !== "number" || !Number.isInteger(raw.decimals)) return null;
    if (raw.decimals < 0 || raw.decimals > 6) return null;
    out.decimals = raw.decimals;
  }
  for (const key of ["prefix", "suffix"] as const) {
    const v = raw[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string" || v.length > MAX_FORMAT_CHARS) return null;
    out[key] = v;
  }
  if (raw.magnitude !== undefined && raw.magnitude !== null) {
    if (raw.magnitude !== "abs" && raw.magnitude !== "negate") return null;
    out.magnitude = raw.magnitude;
  }
  return out;
}

/**
 * One definition read out of a file, checked tolerantly.
 *
 * A malformed definition is REPORTED — `getMetric`/`listMetricDefinitions` say
 * which file and why — never thrown: one bad file must not take a list, a
 * review Start or the Analytics page down with it. Only the fields the design
 * names are kept, so an unknown key someone typed does not travel onwards.
 */
function coerceDefinition(
  raw: unknown,
  slug: string,
  fileId: string,
): { definition: MetricDefinition } | { reason: string } {
  if (!isPlainObject(raw)) return { reason: "the file does not hold a JSON object" };
  if (raw.schemaVersion !== 1) {
    return { reason: `unsupported schemaVersion: ${String(raw.schemaVersion)}` };
  }
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!METRIC_ID_PATTERN.test(id)) return { reason: `invalid id: ${JSON.stringify(raw.id)}` };
  if (id !== fileId) return { reason: `the id "${id}" does not match its file name "${fileId}"` };
  const domainSlug = typeof raw.domainSlug === "string" ? raw.domainSlug : "";
  if (!domainSlug) return { reason: "domainSlug is required" };
  if (domainSlug !== slug) {
    return { reason: `domainSlug "${domainSlug}" does not match its area "${slug}"` };
  }
  const label = typeof raw.label === "string" ? raw.label.trim() : "";
  if (!label) return { reason: "label is required" };
  const unit = typeof raw.unit === "string" ? raw.unit.trim() : "";
  if (!unit) return { reason: "unit is required" };
  const source = raw.source;
  if (source !== "derived" && source !== "events" && source !== "signals") {
    return { reason: `source must be "derived", "events" or "signals"` };
  }
  const aggregation = raw.aggregation;
  if (
    aggregation !== "sum" &&
    aggregation !== "count" &&
    aggregation !== "last" &&
    aggregation !== "avg"
  ) {
    return { reason: `aggregation must be sum, count, last or avg` };
  }
  if (source === "signals" && aggregation !== "count") {
    return { reason: "a signals metric folds with count only — a capture has no amount to sum" };
  }
  let direction: MetricDefinition["direction"];
  if (raw.direction !== undefined && raw.direction !== null) {
    if (
      raw.direction !== "higher-is-better" &&
      raw.direction !== "lower-is-better" &&
      raw.direction !== "neutral"
    ) {
      return { reason: "direction is not one of higher-is-better, lower-is-better, neutral" };
    }
    direction = raw.direction;
  }
  let target: number | null | undefined;
  if (raw.target !== undefined) {
    if (raw.target === null) target = null;
    else if (typeof raw.target === "number" && Number.isFinite(raw.target)) target = raw.target;
    else return { reason: "target must be a finite number or null" };
  }
  const formatting =
    raw.formatting === undefined ? null : validFormatting(raw.formatting);
  if (raw.formatting !== undefined && formatting === null) {
    return { reason: "formatting has an unknown shape" };
  }
  let spec: Omit<ViewSpec, "schemaVersion"> | undefined;
  let signalFilter: ReturnType<typeof readSignalMetricFilter> | null = null;
  if (source === "derived") {
    if (!isPlainObject(raw.spec)) return { reason: "a derived metric needs a spec object" };
    spec = raw.spec as unknown as Omit<ViewSpec, "schemaVersion">;
  } else if (source === "signals") {
    if (raw.spec !== undefined) return { reason: "a signals metric takes no spec" };
    if (raw.eventKey !== undefined) return { reason: "a signals metric takes no eventKey" };
    signalFilter = readSignalMetricFilter(raw);
    if (!signalFilter.ok) return { reason: signalFilter.error };
  } else {
    if (raw.spec !== undefined) return { reason: "an events metric takes no spec" };
    if (typeof raw.eventKey !== "string" || !raw.eventKey.trim()) {
      return { reason: "an events metric needs a non-empty eventKey" };
    }
  }
  const createdBy = raw.createdBy;
  if (createdBy !== "user" && createdBy !== "agent") {
    return { reason: `createdBy must be "user" or "agent"` };
  }
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : "";
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  if (!createdAt || !updatedAt) return { reason: "createdAt and updatedAt are required" };

  return {
    definition: {
      schemaVersion: 1,
      id,
      domainSlug,
      label,
      unit,
      source,
      ...(spec ? { spec } : {}),
      ...(source === "events"
        ? { eventKey: (raw.eventKey as string).trim() }
        : {}),
      ...(signalFilter
        ? {
            signalScope: signalFilter.value.signalScope,
            ...(signalFilter.value.signalKinds
              ? { signalKinds: signalFilter.value.signalKinds }
              : {}),
            ...(signalFilter.value.signalTypes
              ? { signalTypes: signalFilter.value.signalTypes }
              : {}),
            ...(signalFilter.value.signalStatuses
              ? { signalStatuses: signalFilter.value.signalStatuses }
              : {}),
          }
        : {}),
      aggregation,
      ...(direction ? { direction } : {}),
      ...(target !== undefined ? { target } : {}),
      ...(formatting ? { formatting } : {}),
      createdBy,
      createdAt,
      updatedAt,
    },
  };
}

/** The vault-relative file name for a read failure the operator has to open. */
function relMetricsFile(slug: string, id: string): string {
  return `domains/${slug}/metrics/${id}.json`;
}

function parseMetricFile(
  raw: string,
  slug: string,
  id: string,
): MetricResult<MetricDefinition> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return {
      ok: false,
      code: "FAILED",
      error: `Metric definition ${relMetricsFile(slug, id)} is malformed: not valid JSON (${e instanceof Error ? e.message : String(e)})`,
    };
  }
  const coerced = coerceDefinition(parsed, slug, id);
  if ("reason" in coerced) {
    return {
      ok: false,
      code: "FAILED",
      error: `Metric definition ${relMetricsFile(slug, id)} is malformed: ${coerced.reason}`,
    };
  }
  return { ok: true, value: coerced.definition };
}

/**
 * Read one definition. `NOT_FOUND` covers both "no such file" and "this id is
 * not a legal file name", because neither names a metric the operator can fix;
 * an unreadable file is reported with its own reason rather than thrown.
 */
export async function getMetric(
  root: string,
  slug: string,
  id: string,
): Promise<MetricResult<MetricDefinition>> {
  if (!METRIC_ID_PATTERN.test(id)) {
    return { ok: false, code: "NOT_FOUND", error: `Metric not found: ${id}` };
  }
  const area = await openLiveDomain(root, slug);
  if (!area.ok) {
    return { ok: false, code: "NOT_FOUND", error: area.error };
  }
  try {
    const file = area.value.paths.metric(id);
    const raw = await fs.readFile(file, "utf8");
    return parseMetricFile(raw, slug, id);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, code: "NOT_FOUND", error: `Metric not found: ${id}` };
    }
    return { ok: false, code: "FAILED", error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Every definition in one area, plus the files that could not be read.
 *
 * A bad file is skipped and named in `problems`; the list itself still answers,
 * because the alternative — one malformed definition hiding every good one — is
 * exactly the failure a tolerant read exists to prevent.
 */
export async function listMetricDefinitions(
  root: string,
  slug: string,
): Promise<MetricResult<{ metrics: MetricDefinition[]; problems: MetricDefinitionProblem[] }>> {
  const area = await openLiveDomain(root, slug);
  if (!area.ok) {
    return { ok: false, code: "NOT_FOUND", error: area.error };
  }
  let names: string[];
  try {
    names = (await fs.readdir(area.value.paths.metricsDir))
      .filter((n) => n.endsWith(".json"))
      .sort();
  } catch {
    // No metrics directory yet is an empty list: a fresh area has no metrics.
    return { ok: true, value: { metrics: [], problems: [] } };
  }
  const metrics: MetricDefinition[] = [];
  const problems: MetricDefinitionProblem[] = [];
  const reads = await Promise.all(
    names.map(async (name) => {
      const id = name.slice(0, -".json".length);
      if (!METRIC_ID_PATTERN.test(id)) {
        return {
          ok: false as const,
          code: "NOT_FOUND" as const,
          error: `Metric not found: ${id}`,
        };
      }
      try {
        const file = area.value.paths.metric(id);
        const raw = await fs.readFile(file, "utf8");
        return parseMetricFile(raw, slug, id);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
          return {
            ok: false as const,
            code: "NOT_FOUND" as const,
            error: `Metric not found: ${id}`,
          };
        }
        return {
          ok: false as const,
          code: "FAILED" as const,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }),
  );
  for (let i = 0; i < reads.length; i += 1) {
    const read = reads[i]!;
    const id = names[i]!.slice(0, -".json".length);
    if (read.ok) {
      metrics.push(read.value);
    } else {
      problems.push({ file: relMetricsFile(slug, id), reason: read.error });
    }
  }
  return { ok: true, value: { metrics, problems } };
}

/**
 * Whether a spec answers ONE value.
 *
 * A metric is a single number, so a composed card, a grouped table, a series
 * split, a row listing or a top-N limit are all refused with the shape that
 * would pass named in the message. The field checks run before the full view
 * validation so the operator hears the metric-shaped reason rather than a
 * generic view error; `validateViewSpecForVault` then checks the query itself
 * (the database, its columns, the filters, the window).
 */
async function validateDerivedSpec(
  root: string,
  slug: string,
  rawSpec: unknown,
): Promise<MetricResult<Omit<ViewSpec, "schemaVersion">>> {
  if (!isPlainObject(rawSpec)) {
    return { ok: false, code: "MALFORMED", error: "A derived metric needs a spec object" };
  }
  const written = rawSpec;
  if (Array.isArray(written.blocks) && written.blocks.length > 0) {
    return {
      ok: false,
      code: "MALFORMED",
      error:
        "A metric spec is ONE query, so it cannot be a composed view. Drop `blocks` and give the " +
        "definition the single query that answers its one number.",
    };
  }
  if (written.groupBy !== undefined && written.groupBy !== null) {
    return {
      ok: false,
      code: "MALFORMED",
      error:
        "A metric answers one value, so its spec cannot group: drop groupBy (a table of groups " +
        "is a dashboard card, not a metric).",
    };
  }
  if (written.seriesBy !== undefined && written.seriesBy !== null) {
    return {
      ok: false,
      code: "MALFORMED",
      error: "A metric answers one value, so its spec cannot split into series: drop seriesBy.",
    };
  }
  if (written.presentation !== "metric") {
    return {
      ok: false,
      code: "MALFORMED",
      error: 'A metric spec must draw as one number: set presentation to "metric".',
    };
  }
  if (written.measure === "avg-per") {
    // `avg-per` is a view-only measure: it divides a WINDOW's total by the
    // periods it spans, and an empty window answers 0 per period rather than
    // "no data". A metric must be able to answer "not tracked", so it folds
    // with sum/count/last/avg only — the same set as `MetricAggregation`.
    return {
      ok: false,
      code: "MALFORMED",
      error:
        "A metric's measure cannot be 'avg-per': that divides a view window by its periods and " +
        "answers 0 over an empty window, which would be a fabricated value. Use sum, count, last " +
        "or avg — the definition's aggregation is the metric's fold.",
    };
  }
  if (
    written.limit !== undefined &&
    written.limit !== null &&
    written.limit !== 12
  ) {
    return {
      ok: false,
      code: "MALFORMED",
      error: "A metric answers one value, not a ranked list: drop the spec's limit.",
    };
  }
  // A metric is always read over a review period (and the one before it), so
  // its window is rewritten at read time; a date column is what that rewrite
  // needs. Refusing here means a spec cannot be saved that will fail at the
  // first figure instead. It is required even when the spec says `all`,
  // because a metric summary without a period is not a metric summary.
  if (written.timeColumnId === undefined || written.timeColumnId === null) {
    return {
      ok: false,
      code: "MALFORMED",
      error:
        "A metric is read over a period, so its spec needs a timeColumnId (the date column the " +
        "period window acts on).",
    };
  }
  let spec: Omit<ViewSpec, "schemaVersion">;
  try {
    spec = applyViewDefaults(rawSpec as Omit<ViewSpec, "schemaVersion">);
  } catch (e) {
    return {
      ok: false,
      code: "MALFORMED",
      error: `The metric spec could not be read: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  if (!(await isDomainLive(root, slug))) {
    return { ok: false, code: "NOT_FOUND", error: `Domain not found or archived: ${slug}` };
  }
  if (typeof spec.databaseId !== "string" || !spec.databaseId) {
    return { ok: false, code: "MALFORMED", error: "The metric spec needs a databaseId" };
  }
  const dbRes = await getDatabase(root, slug, spec.databaseId);
  if (!dbRes.ok) {
    return { ok: false, code: "MALFORMED", error: `Database not found: ${spec.databaseId}` };
  }
  const checked = await validateViewSpecForVault(root, slug, {
    ...(spec as Omit<ViewSpec, "schemaVersion">),
    schemaVersion: 1,
  } as ViewSpec, dbRes.value);
  if (!checked.ok) return { ok: false, code: "MALFORMED", error: checked.error };
  return { ok: true, value: spec };
}

/**
 * A malformed write input is refused before anything touches disk. The checks
 * are the §10.1 field contract: an id that is a safe filename segment, a live
 * area, a label and unit, the source's required half (spec or eventKey, never
 * both), the allowed aggregations, and typed target/formatting.
 */
async function validateDefinitionInput(
  root: string,
  slug: string,
  input: DefineMetricInput,
): Promise<MetricResult<MetricDefinition>> {
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!METRIC_ID_PATTERN.test(id)) {
    return {
      ok: false,
      code: "MALFORMED",
      error:
        `Invalid metric id: ${JSON.stringify(input.id)}. Use letters, digits, dots, dashes and ` +
        "underscores, starting with a letter or digit — it is also the definition's file name.",
    };
  }
  if (!(await isDomainLive(root, slug))) {
    return { ok: false, code: "NOT_FOUND", error: `Domain not found or archived: ${slug}` };
  }
  const label = typeof input.label === "string" ? input.label.trim() : "";
  if (!label) return { ok: false, code: "MALFORMED", error: "A metric needs a label" };
  if (label.length > MAX_LABEL_CHARS) {
    return { ok: false, code: "MALFORMED", error: `The metric label is longer than ${MAX_LABEL_CHARS} characters` };
  }
  const unit = typeof input.unit === "string" ? input.unit.trim() : "";
  if (!unit) {
    return {
      ok: false,
      code: "MALFORMED",
      error: 'A metric needs a unit ("minutes", "sessions", "ZAR", …): a number with no unit is decoration.',
    };
  }
  if (unit.length > MAX_UNIT_CHARS) {
    return { ok: false, code: "MALFORMED", error: `The metric unit is longer than ${MAX_UNIT_CHARS} characters` };
  }
  const source = input.source;
  if (source !== "derived" && source !== "events" && source !== "signals") {
    return {
      ok: false,
      code: "MALFORMED",
      error: 'source must be "derived", "events" or "signals"',
    };
  }
  const aggregation = input.aggregation;
  if (
    aggregation !== "sum" &&
    aggregation !== "count" &&
    aggregation !== "last" &&
    aggregation !== "avg"
  ) {
    return {
      ok: false,
      code: "MALFORMED",
      error: "aggregation must be one of sum, count, last, avg",
    };
  }
  if (source === "signals" && aggregation !== "count") {
    return {
      ok: false,
      code: "MALFORMED",
      error:
        "A signals metric folds with count only: a capture is one note, and there is no amount " +
        "on it to sum, average or take the last of.",
    };
  }
  if (input.direction !== undefined && input.direction !== null) {
    if (
      input.direction !== "higher-is-better" &&
      input.direction !== "lower-is-better" &&
      input.direction !== "neutral"
    ) {
      return {
        ok: false,
        code: "MALFORMED",
        error: "direction must be higher-is-better, lower-is-better or neutral",
      };
    }
  }
  if (input.target !== undefined && input.target !== null) {
    if (typeof input.target !== "number" || !Number.isFinite(input.target)) {
      return { ok: false, code: "MALFORMED", error: "target must be a finite number or null" };
    }
  }
  let formatting: MetricFormatting | null = null;
  if (input.formatting !== undefined) {
    formatting = validFormatting(input.formatting);
    if (input.formatting !== null && formatting === null) {
      return {
        ok: false,
        code: "MALFORMED",
        error:
          "formatting must be {decimals?: 0..6, prefix?: string, suffix?: string, " +
          'magnitude?: "abs" | "negate" | null}',
      };
    }
  }

  let spec: Omit<ViewSpec, "schemaVersion"> | undefined;
  if (source === "derived") {
    if (input.eventKey !== undefined) {
      return { ok: false, code: "MALFORMED", error: "A derived metric takes no eventKey" };
    }
    const hasSpec = input.spec !== undefined && input.spec !== null;
    const hasConvenienceFields =
      input.databaseId !== undefined ||
      input.measureColumnId !== undefined ||
      input.timeColumnId !== undefined;
    if (hasSpec && hasConvenienceFields) {
      return {
        ok: false,
        code: "MALFORMED",
        error:
          "A derived metric takes a spec OR the database/measure/time columns the form collects, not both.",
      };
    }
    let rawSpec: unknown;
    if (hasSpec) {
      rawSpec = input.spec;
    } else if (
      typeof input.databaseId === "string" &&
      input.databaseId.trim() &&
      typeof input.timeColumnId === "string" &&
      input.timeColumnId.trim()
    ) {
      // The bridge form cannot build a ViewSpec: synthesize the one-number query
      // and validate it through the same path as a hand-written spec below.
      rawSpec = synthesizeDerivedMetricSpec({
        databaseId: input.databaseId,
        measureColumnId: input.measureColumnId,
        timeColumnId: input.timeColumnId,
        measure: aggregation,
        title: label,
      });
    } else {
      return {
        ok: false,
        code: "MALFORMED",
        error:
          "A derived metric needs a spec (the query that answers it), or the source database, " +
          "measure column and date column the form collects.",
      };
    }
    const checked = await validateDerivedSpec(root, slug, rawSpec);
    if (!checked.ok) return checked;
    spec = checked.value;
  } else if (source === "signals") {
    if (input.spec !== undefined) {
      return { ok: false, code: "MALFORMED", error: "A signals metric takes no spec" };
    }
    if (input.eventKey !== undefined) {
      return { ok: false, code: "MALFORMED", error: "A signals metric takes no eventKey" };
    }
    if (
      input.databaseId !== undefined ||
      input.measureColumnId !== undefined ||
      input.timeColumnId !== undefined
    ) {
      return {
        ok: false,
        code: "MALFORMED",
        error: "A signals metric reads the Notebox, so it takes no database or column names.",
      };
    }
    const filter = readSignalMetricFilter(input);
    if (!filter.ok) return { ok: false, code: "MALFORMED", error: filter.error };
    return {
      ok: true,
      value: {
        schemaVersion: 1,
        id,
        domainSlug: slug,
        label,
        unit,
        source,
        aggregation,
        signalScope: filter.value.signalScope,
        ...(filter.value.signalKinds ? { signalKinds: filter.value.signalKinds } : {}),
        ...(filter.value.signalTypes ? { signalTypes: filter.value.signalTypes } : {}),
        ...(filter.value.signalStatuses
          ? { signalStatuses: filter.value.signalStatuses }
          : {}),
        ...(input.direction ? { direction: input.direction } : {}),
        ...(input.target !== undefined ? { target: input.target } : {}),
        ...(formatting ? { formatting } : {}),
        createdBy: "user",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };
  } else {
    if (input.spec !== undefined) {
      return { ok: false, code: "MALFORMED", error: "An events metric takes no spec" };
    }
    if (typeof input.eventKey !== "string" || !input.eventKey.trim()) {
      return {
        ok: false,
        code: "MALFORMED",
        error:
          "An events metric needs an eventKey — the `metric` cell value its logged rows carry, " +
          'e.g. "training".',
      };
    }
  }

  return {
    ok: true,
    value: {
      schemaVersion: 1,
      id,
      domainSlug: slug,
      label,
      unit,
      source,
      ...(spec ? { spec } : {}),
      ...(source === "events" ? { eventKey: (input.eventKey as string).trim() } : {}),
      aggregation,
      ...(input.direction ? { direction: input.direction } : {}),
      ...(input.target !== undefined ? { target: input.target } : {}),
      ...(formatting ? { formatting } : {}),
      // Attribution is the caller's, never the payload's: a tool that let a
      // request field set createdBy could have an agent's write read as the
      // operator's.
      createdBy: "user",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * In-process serialisation per definition file.
 *
 * `defineMetric` is a check-then-write on one path: two concurrent creates of
 * the same id must not both pass the existence check. The engine runs in one
 * Electron main process, so a promise chain keyed by the target file is enough
 * — the same reasoning (and shape) as the registry lock in domain-databases.ts.
 */
function withMetricLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(key), fn);
}

/**
 * Create one definition. Applies immediately — creating is the "define it now"
 * act (spec §10.6) — but an existing id is REFUSED with `EXISTS`: editing or
 * deleting a definition changes what a review measures, so it goes through a
 * Decision (`proposeMetricDefinitionChange` below). The tool door turns this
 * refusal into that pending Decision; the store itself never overwrites.
 */
export async function defineMetric(
  root: string,
  slug: string,
  input: DefineMetricInput,
  actor: Actor = USER_ACTOR,
): Promise<MetricResult<MetricDefinition>> {
  const area = await openLiveDomain(root, slug);
  if (!area.ok) {
    return { ok: false, code: "NOT_FOUND", error: area.error };
  }
  let file: string;
  try {
    file = area.value.paths.metric(typeof input.id === "string" ? input.id.trim() : "");
  } catch (e) {
    return { ok: false, code: "MALFORMED", error: e instanceof Error ? e.message : String(e) };
  }
  return withMetricLock(file, async () => {
    try {
      const validated = await validateDefinitionInput(root, slug, input);
      if (!validated.ok) return validated;
      try {
        await fs.access(file);
        return {
          ok: false,
          code: "EXISTS",
          error: `A metric with id "${validated.value.id}" already exists in ${slug}. Editing or deleting a definition goes through Decisions, so this create wrote nothing — propose the change instead.`,
        };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      // An events definition needs somewhere for its rows to go, so the area's
      // `metrics` database is created with the first definition (spec §10.2).
      // It is idempotent and only ever touches a live area.
      if (validated.value.source === "events") {
        const ensured = await ensureMetricsDatabase(root, slug);
        if (!ensured.ok) return ensured;
      }
      const now = new Date().toISOString();
      const definition: MetricDefinition = {
        ...validated.value,
        createdBy: actor.type === "user" ? "user" : "agent",
        createdAt: now,
        updatedAt: now,
      };
      await fs.mkdir(path.dirname(file), { recursive: true });
      await atomicWriteFile(file, `${JSON.stringify(definition, null, 2)}\n`);
      await appendLog(root, {
        domainSlug: slug,
        type: "metric.created",
        summary: `Defined metric "${definition.label}" in ${slug}`,
        payload: {
          metricId: definition.id,
          source: definition.source,
          aggregation: definition.aggregation,
        },
        actor,
      });
      return { ok: true, value: definition };
    } catch (e) {
      return { ok: false, code: "FAILED", error: e instanceof Error ? e.message : String(e) };
    }
  });
}

// ---------------------------------------------------------------------------
// Editing / deleting a definition: a Decision, applied only on approval
// ---------------------------------------------------------------------------

export type ProposeMetricDefinitionChangeInput = {
  /** The live area the definition belongs to. */
  area: string;
  metricId: string;
  action: "update" | "delete";
  /** The proposed definition; required for `update`, ignored for `delete`. */
  definition?: DefineMetricInput;
};

/**
 * File a Decision proposing an edit or a delete of one existing definition.
 *
 * Creating a definition applies immediately, but changing one changes what a
 * review measures (spec §10.6), so this writes nothing to the definition: it
 * reads the current file, validates the proposed payload, and files a Decision
 * carrying both the proposal and the `updatedAt` it was filed against. The apply
 * path re-reads the file and refuses STALE if it moved in between.
 *
 * An identical pending proposal is returned instead of filed twice — the same
 * card already asks the operator the same question. The returned id names the
 * Decision in both cases.
 */
export async function proposeMetricDefinitionChange(
  root: string,
  input: ProposeMetricDefinitionChangeInput,
  actor: Actor = USER_ACTOR,
): Promise<Result<{ decisionId: string }>> {
  try {
    const slug = input.area;
    const id = input.metricId;
    if (!METRIC_ID_PATTERN.test(id)) {
      return { ok: false, error: `Metric not found: ${id}` };
    }
    if (!(await isDomainLive(root, slug))) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const current = await getMetric(root, slug, id);
    if (!current.ok) return { ok: false, error: current.error };

    let proposed: DefineMetricInput | undefined;
    if (input.action === "update") {
      if (!input.definition) {
        return { ok: false, error: "A metric update needs the proposed definition" };
      }
      const validated = await validateDefinitionInput(root, slug, input.definition);
      if (!validated.ok) return { ok: false, error: validated.error };
      if (validated.value.id !== id) {
        return {
          ok: false,
          error: `The proposed definition names "${validated.value.id}", not "${id}"`,
        };
      }
      proposed = definitionInputFrom(validated.value);
    } else if (input.action !== "delete") {
      return { ok: false, error: `Unknown metric action: ${String(input.action)}` };
    }

    const baseUpdatedAt = current.value.updatedAt;
    // One pending card per identical question: an agent that retries the same
    // edit must not fill the inbox with duplicates.
    const listed = await listDecisions(root);
    if (listed.ok) {
      for (const decision of listed.value) {
        if (decision.status !== "pending") continue;
        const target = decision.target;
        if (target.type !== "metric-definition") continue;
        if (target.domainSlug !== slug || target.metricId !== id) continue;
        if (target.action !== input.action) continue;
        if (target.baseUpdatedAt !== baseUpdatedAt) continue;
        if (
          input.action === "update" &&
          JSON.stringify(target.definition ?? null) !== JSON.stringify(proposed ?? null)
        ) {
          continue;
        }
        return { ok: true, value: { decisionId: decision.id } };
      }
    }

    const title = `${input.action === "update" ? "Edit" : "Delete"} the ${current.value.label} metric`;
    const decision = await createDecision(root, {
      target: {
        type: "metric-definition",
        domainSlug: slug,
        metricId: id,
        action: input.action,
        ...(proposed ? { definition: proposed } : {}),
        baseUpdatedAt,
      },
      proposedTitle: title,
      // The proposed payload is the body so the inbox can show (and "approve
      // with changes" can right) the exact definition that will be written.
      proposedBodyMarkdown: proposed ? `${JSON.stringify(proposed, null, 2)}\n` : "{}\n",
      actor,
    });
    if (!decision.ok) return { ok: false, error: decision.error };
    return { ok: true, value: { decisionId: decision.value.id } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** One approved metric-definition Decision, as the apply path reads it. */
export type MetricDefinitionApplyTarget = Extract<
  DocumentTarget,
  { type: "metric-definition" }
>;

/**
 * The apply outcome. `stale` means the definition moved (or vanished) between
 * the proposal and the approval, which the Decision surface reports as STALE and
 * leaves the card pending — never a silent overwrite.
 */
export type ApplyMetricDefinitionChangeResult =
  | { ok: true; value: { action: "update" | "delete"; metricId: string } }
  | { ok: false; error: string; stale: boolean };

/** The definition the approval should write: an amended body first, then the target. */
function proposedDefinitionFromDecision(
  target: MetricDefinitionApplyTarget,
  proposedBodyMarkdown?: string,
): DefineMetricInput | null {
  if (proposedBodyMarkdown) {
    try {
      const parsed: unknown = JSON.parse(proposedBodyMarkdown);
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        typeof (parsed as Record<string, unknown>).id === "string" &&
        (parsed as Record<string, unknown>).source !== undefined
      ) {
        // The body is what the operator approved (and may have amended); the
        // target's copy is the fallback for a record whose body is empty.
        return parsed as DefineMetricInput;
      }
    } catch {
      // Fall through to the target's copy.
    }
  }
  return target.definition ?? null;
}

/**
 * Apply an approved metric-definition Decision: revalidate against the vault as
 * it is now, check the definition has not moved since the proposal, then write
 * the file (update) or remove it (delete). Creation is NOT here — it applies
 * immediately through `defineMetric`.
 *
 * The update preserves the definition's `createdBy`/`createdAt` (the store owns
 * attribution) and moves `updatedAt`; the delete does not sweep review figures,
 * because the next unlocked Start removes the stale block by marker.
 */
export async function applyMetricDefinitionChange(
  root: string,
  target: MetricDefinitionApplyTarget,
  actor: Actor = USER_ACTOR,
  proposedBodyMarkdown?: string,
): Promise<ApplyMetricDefinitionChangeResult> {
  try {
    const slug = target.domainSlug;
    const id = target.metricId;
    if (!METRIC_ID_PATTERN.test(id)) {
      return { ok: false, stale: false, error: `Invalid metric id: ${id}` };
    }
    const current = await getMetric(root, slug, id);
    if (!current.ok) {
      // Missing (or unreadable) at apply time is exactly "the definition is not
      // the one this proposal was filed against".
      return { ok: false, stale: true, error: current.error };
    }
    if (!(await isDomainLive(root, slug))) {
      return { ok: false, stale: false, error: `Domain not found or archived: ${slug}` };
    }
    if (
      target.baseUpdatedAt !== null &&
      current.value.updatedAt !== target.baseUpdatedAt
    ) {
      return {
        ok: false,
        stale: true,
        error:
          `The definition changed since this proposal was filed ` +
          `(was ${target.baseUpdatedAt}, now ${current.value.updatedAt}).`,
      };
    }

    const applyArea = await openLiveDomain(root, slug);
    if (!applyArea.ok) {
      return { ok: false, stale: false, error: applyArea.error };
    }
    const file = applyArea.value.paths.metric(id);
    if (target.action === "delete") {
      try {
        await fs.rm(file);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      await appendLog(root, {
        domainSlug: slug,
        type: "metric.deleted",
        summary: `Deleted metric "${current.value.label}" from ${slug}`,
        payload: {
          metricId: id,
          source: current.value.source,
          aggregation: current.value.aggregation,
        },
        actor,
      });
      return { ok: true, value: { action: "delete", metricId: id } };
    }

    const proposed = proposedDefinitionFromDecision(target, proposedBodyMarkdown);
    if (!proposed) {
      return {
        ok: false,
        stale: false,
        error: "The proposed metric definition is missing; nothing was written.",
      };
    }
    const validated = await validateDefinitionInput(root, slug, proposed);
    if (!validated.ok) {
      // A revalidation the operator can still amend or reject: the Decision
      // stays pending with the sentence rather than rejecting a wanted change.
      return { ok: false, stale: false, error: validated.error };
    }
    if (validated.value.id !== id) {
      return {
        ok: false,
        stale: false,
        error: `The proposed definition names "${validated.value.id}", not "${id}"`,
      };
    }
    // Switching (or editing) an events definition needs its table to exist; the
    // same idempotent ensure a create does.
    if (validated.value.source === "events") {
      const ensured = await ensureMetricsDatabase(root, slug);
      if (!ensured.ok) {
        return { ok: false, stale: false, error: ensured.error };
      }
    }
    const now = new Date().toISOString();
    const definition: MetricDefinition = {
      ...validated.value,
      // Attribution is the definition's, not the approving actor's: an edit
      // moves updatedAt, never who created it or when.
      createdBy: current.value.createdBy,
      createdAt: current.value.createdAt,
      updatedAt: now,
    };
    await fs.mkdir(path.dirname(file), { recursive: true });
    await atomicWriteFile(file, `${JSON.stringify(definition, null, 2)}\n`);
    await appendLog(root, {
      domainSlug: slug,
      type: "metric.updated",
      summary: `Edited metric "${definition.label}" in ${slug}`,
      payload: {
        metricId: id,
        source: definition.source,
        aggregation: definition.aggregation,
        label: definition.label,
      },
      actor,
    });
    return { ok: true, value: { action: "update", metricId: id } };
  } catch (e) {
    return { ok: false, stale: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// The events source: one dated row per logged event
// ---------------------------------------------------------------------------

/**
 * The event table's columns, in the order §10.2 names them.
 *
 * `metric` is TEXT rather than a relation on purpose: it is the definition's
 * `eventKey`, so two definitions ("Training sessions", "Training minutes") read
 * the same rows and the table stays readable and exportable without the
 * definition files beside it.
 */
const METRIC_EVENT_COLUMNS: Array<{ name: string; type: "date" | "text" | "number" }> = [
  { name: "date", type: "date" },
  { name: "metric", type: "text" },
  { name: "value", type: "number" },
  { name: "note", type: "text" },
];

/**
 * In-process serialisation per area's events database.
 *
 * Two first `log_metric` calls in one process would otherwise both see no
 * `metrics` database and both create one — a duplicate registry entry, or a
 * failed second create. A promise chain keyed by area (the same shape as the
 * registry lock) makes the second call re-read and reuse the first call's
 * database instead.
 */
function withMetricsDbLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(key, fn);
}

/**
 * The area's `metrics` database, created on first use and reused afterwards.
 *
 * Idempotent in the strongest sense available here: an existing database is
 * reused by id, its columns are only ADDED when a name is missing, and an
 * operator's own column edits are never rewritten. Creating it happens only in
 * a live area — an archived area must not grow a table.
 */
export async function ensureMetricsDatabase(
  root: string,
  slug: string,
): Promise<MetricResult<DatabaseMeta>> {
  return withMetricsDbLock(`${root}::${slug}`, async () => {
    try {
      if (!(await isDomainLive(root, slug))) {
        return { ok: false, code: "NOT_FOUND", error: `Domain not found or archived: ${slug}` };
      }
      const listed = await listDatabases(root, slug);
      const existing = listed.ok
        ? listed.value.find((entry) => entry.database.id === METRICS_DATABASE_ID)?.database
        : undefined;
      let db: DatabaseMeta;
      if (existing) {
        db = existing;
      } else {
        const created = await createDatabase(root, slug, {
          id: METRICS_DATABASE_ID,
          name: METRICS_DATABASE_NAME,
        });
        if (!created.ok) {
          return { ok: false, code: "FAILED", error: created.error };
        }
        db = created.value;
      }
      for (const column of METRIC_EVENT_COLUMNS) {
        if (db.columns.some((c) => c.name === column.name)) continue;
        const added = await addDatabaseColumn(root, slug, METRICS_DATABASE_ID, {
          name: column.name,
          type: column.type,
        });
        if (!added.ok) return { ok: false, code: "FAILED", error: added.error };
        db = added.value;
      }
      return { ok: true, value: db };
    } catch (e) {
      return { ok: false, code: "FAILED", error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/** The four event-table column ids, resolved by NAME: their ids are minted. */
export type MetricEventColumns = { date: string; metric: string; value: string; note: string };

/**
 * The four event-table column ids, resolved by NAME from a database's meta.
 *
 * Exported for the Analytics surface (Phase 6), which reads the events table
 * without creating it: the matrix and the per-period events list both need the
 * minted ids, and they must resolve them the same way the summary does.
 */
export function eventColumnIds(db: DatabaseMeta): MetricEventColumns | null {
  const byName = new Map(db.columns.map((c) => [c.name, c.id]));
  const date = byName.get("date");
  const metric = byName.get("metric");
  const value = byName.get("value");
  const note = byName.get("note");
  if (!date || !metric || !value || !note) return null;
  return { date, metric, value, note };
}

export type LogMetricInput = {
  /** Local calendar date; defaults to today. */
  date?: string;
  /** The row's value; defaults to 1, so a pure count logs one row per event. */
  value?: number;
  note?: string;
};

export type LoggedMetricEvent = {
  definition: MetricDefinition;
  rowId: string;
  date: string;
  value: number;
  note: string | null;
  databaseId: string;
};

/**
 * Log one dated event. Applies immediately (adding a row is the companion's
 * own rule for database data) and names the actor in the log.
 *
 * `metric` cell = the definition's `eventKey`, so "training sessions" (count)
 * and "training minutes" (sum) are two definitions over the same rows, with no
 * roll-up vocabulary and no attribution rule: the event's date is the truth.
 */
export async function logMetric(
  root: string,
  slug: string,
  metricId: string,
  input: LogMetricInput,
  actor: Actor = USER_ACTOR,
): Promise<MetricResult<LoggedMetricEvent>> {
  try {
    const read = await getMetric(root, slug, metricId);
    if (!read.ok) return read;
    const definition = read.value;
    if (definition.source !== "events") {
      return {
        ok: false,
        code: "MALFORMED",
        error:
          `"${definition.label}" ${definition.source === "signals" ? "counts the Notebox" : "is a derived metric"}: ` +
          "it reads its own source and cannot be logged. Log an event on an events metric.",
      };
    }
    const date = input.date ?? todayLocalIso();
    if (typeof date !== "string" || !isValidLocalIsoDate(date)) {
      return {
        ok: false,
        code: "MALFORMED",
        error: `Invalid event date: ${String(input.date)} — use YYYY-MM-DD`,
      };
    }
    const value = input.value ?? 1;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, code: "MALFORMED", error: "An event value must be a finite number" };
    }
    let note: string | null = null;
    if (input.note !== undefined && input.note !== null) {
      if (typeof input.note !== "string") {
        return { ok: false, code: "MALFORMED", error: "An event note must be a string" };
      }
      const trimmed = input.note.trim();
      note = trimmed ? trimmed : null;
    }
    if (definition.eventKey === undefined) {
      return { ok: false, code: "FAILED", error: "The events metric has no eventKey" };
    }

    const ensured = await ensureMetricsDatabase(root, slug);
    if (!ensured.ok) return ensured;
    const columns = eventColumnIds(ensured.value);
    if (!columns) {
      return {
        ok: false,
        code: "FAILED",
        error:
          "The metrics database is missing one of its columns (date, metric, value, note); " +
          "restore the database before logging.",
      };
    }
    const rowId = randomUUID();
    const inserted = await insertRows(root, slug, METRICS_DATABASE_ID, [
      {
        id: rowId,
        cells: {
          [columns.date!]: date,
          [columns.metric!]: definition.eventKey,
          [columns.value!]: value,
          ...(note !== null ? { [columns.note!]: note } : {}),
        },
      },
    ]);
    if (!inserted.ok) return { ok: false, code: "FAILED", error: inserted.error };

    await appendLog(root, {
      domainSlug: slug,
      type: "metric.logged",
      summary: `Logged ${value} ${definition.unit} on "${definition.label}" in ${slug}`,
      payload: { metricId: definition.id, eventKey: definition.eventKey, date, value },
      actor,
    });
    return {
      ok: true,
      value: { definition, rowId, date, value, note, databaseId: METRICS_DATABASE_ID },
    };
  } catch (e) {
    return { ok: false, code: "FAILED", error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// Reading a metric over a period
// ---------------------------------------------------------------------------

/** `{ start, end }` bounds one metric run reads. */
export type MetricBounds = { start: string; end: string };

/**
 * A definition as the ONE view spec that answers it over `bounds`.
 *
 * An events definition compiles its query here (spec §10.2): the `metrics`
 * database, the `date` time column, a filter on the `metric` cell, the
 * definition's aggregation, and the period rewritten as a custom window —
 * exactly the rewrite `prepopulateReview` already does to a directive's window,
 * so there is no second window vocabulary. A derived definition's spec is its
 * query; only the window is rewritten, so the same saved spec answers the review
 * period, the previous one, or an Analytics column.
 *
 * The events table's column ids are minted when the database is created (the
 * engine addresses columns by id, never by name), so `eventColumns` is required
 * for an events definition and must come from the area's own `metrics` database.
 * `compileMetricSpecForVault` below is the async form that resolves them.
 *
 * The presentation is `table`, not `metric`, for one reason: the engine's
 * `metric` presentation answers 0 for an empty sum/count window (a card must
 * read R0 for a quiet day), and a metric summary must be able to tell "no
 * events" from "a real zero". The table shape draws the same engine-computed
 * fold and leaves `rows` empty when nothing matched, which is how the summary
 * answers null.
 */
export function compileMetricSpec(
  definition: MetricDefinition,
  bounds: MetricBounds,
  eventColumns?: MetricEventColumns,
): ViewSpec {
  const window = { kind: "custom", start: bounds.start, end: bounds.end } as const;
  if (definition.source === "events") {
    if (!eventColumns) {
      throw new Error(
        `Metric ${definition.id} reads the events table, whose column ids must be resolved first`,
      );
    }
    return {
      schemaVersion: 1,
      databaseId: METRICS_DATABASE_ID,
      title: definition.label,
      presentation: "table",
      groupBy: null,
      timeBucket: null,
      timeColumnId: eventColumns.date,
      timeWindow: window,
      filters: [
        { columnId: eventColumns.metric, op: "eq", value: definition.eventKey ?? "" },
      ],
      measure: definition.aggregation,
      measureColumnId:
        definition.aggregation === "count" ? null : eventColumns.value,
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      convertToZar: false,
      columns: [],
    };
  }
  if (definition.source === "signals") {
    // A signals metric has no ViewSpec: it counts capture records. Callers that
    // answer one read `countSignalsForMetric`; asking the view engine for a
    // spec here would be a second, disagreeing aggregation path.
    throw new Error(
      `Metric ${definition.id} counts the Notebox and has no view spec; read it with countSignalsForMetric`,
    );
  }
  if (!definition.spec) {
    throw new Error(`Metric ${definition.id} is derived but carries no spec`);
  }
  if (definition.spec.measure === "avg-per") {
    // A hand-edited file could still carry it; refusing here keeps the empty
    // window from answering the fabricated 0 the definition validation bans.
    throw new Error(
      `Metric ${definition.id} uses the view-only 'avg-per' measure; a metric must fold with sum, count, last or avg`,
    );
  }
  return {
    ...(definition.spec as Omit<ViewSpec, "schemaVersion">),
    schemaVersion: 1,
    title: definition.label,
    timeWindow: window,
  } as ViewSpec;
}

/**
 * `compileMetricSpec` for a caller that only knows the vault and area: an
 * events definition's column ids are read (and, for a first write path, the
 * database ensured) before compiling. A READ path should not create tables, so
 * `getMetricsSummary` uses the non-creating read below instead.
 */
export async function compileMetricSpecForVault(
  root: string,
  slug: string,
  definition: MetricDefinition,
  bounds: MetricBounds,
): Promise<MetricResult<ViewSpec>> {
  if (definition.source !== "events") {
    return { ok: true, value: compileMetricSpec(definition, bounds) };
  }
  const ensured = await ensureMetricsDatabase(root, slug);
  if (!ensured.ok) return ensured;
  const columns = eventColumnIds(ensured.value);
  if (!columns) {
    return {
      ok: false,
      code: "FAILED",
      error:
        "The metrics database is missing one of its columns (date, metric, value, note); " +
        "restore the database before reading a metric.",
    };
  }
  return { ok: true, value: compileMetricSpec(definition, bounds, columns) };
}

/**
 * The week start the review windows are measured from.
 *
 * Read tolerantly, like the period pack: a settings file mid-repair still
 * answers the shipped default rather than failing a summary.
 */
export async function readWeekStartDay(root: string): Promise<WeekStartDay> {
  try {
    const raw = await fs.readFile(vaultPaths(root).settingsJson, "utf8");
    const parsed = JSON.parse(raw) as { weekStartDay?: unknown };
    return parsed.weekStartDay === "sunday" ? "sunday" : "monday";
  } catch {
    return "monday";
  }
}

/**
 * One spec's value over one window, as the view engine computes it.
 *
 * `presentation: "table"` keeps an empty window distinguishable from a real
 * zero; every number here is the engine's own aggregate, never a fold computed
 * in this file. An `avg-per` spec keeps its required `metric` presentation — a
 * period average of nothing is 0 per period by the engine's own rule — so it is
 * the one measure whose empty answer is 0 rather than null.
 */
export async function runSpecOverWindow(
  root: string,
  slug: string,
  spec: ViewSpec,
  now: Date,
): Promise<MetricResult<number | null>> {
  // Table presentation so an empty sum/count window leaves `rows` empty instead
  // of the engine's card-shaped 0; the value itself is still the engine's own
  // aggregate. `avg-per` cannot reach here — definition validation and
  // `compileMetricSpec` both refuse it.
  const runSpec = { ...spec, presentation: "table" } as ViewSpec;
  const run = await runView(root, slug, runSpec, now);
  if (!run.ok) return { ok: false, code: "FAILED", error: run.error };
  const summary = run.value.summary;
  if (summary && typeof summary.value === "number") return { ok: true, value: summary.value };
  const only = run.value.rows[0];
  if (only && typeof only[1] === "number") return { ok: true, value: only[1] };
  // No rows in the window: the honest answer is "not tracked", not 0.
  return { ok: true, value: null };
}

export type GetMetricsSummaryInput = {
  cadence: ReviewCadence;
  period: string;
  /** Null or absent reads every definition in the area. */
  metricIds?: string[] | null;
  /**
   * Narrow a signals metric's own `signalScope` for this read.
   *
   * A connected agent's grant is its areas, but a signals definition defaults
   * to `vault` and the shipped Notebox set uses it, so the definition's own
   * scope can count captures filed to areas the caller was never granted. The
   * connected door sets `"area"` here; it is a caller-only option, never a tool
   * argument the model can set, and it changes nothing for the operator or the
   * companion. Provenance reports the scope actually measured.
   */
  signalScope?: SignalMetricScope;
};

export type MetricsSummaryResult = {
  metrics: MetricSummary[];
  /**
   * Definitions that could not be used, reported and never thrown: an unreadable
   * file, or a definition that could not ANSWER (a derived metric whose source
   * database was deleted, a hand-edited spec that is no longer runnable). A failed
   * definition still appears in `metrics` with value/previousValue/delta null —
   * it is never given a fabricated number. Healthy definitions beside it answer
   * normally, and the problem names its `metricId`.
   */
  problems: MetricDefinitionProblem[];
  window: MetricBounds;
  previousWindow: MetricBounds;
  asOf: string;
};

/**
 * The period comparison Phase 5 figures and Phase 6 Analytics call.
 *
 * One run per definition over the review period and one over the previous
 * period of the same cadence, on the same view path the review snapshots use.
 * A window with no rows answers `value: null` (and `delta: null`) — a metric
 * that was not tracked and one that was genuinely zero are different
 * statements, and the matrix shows "no data" for the first. `delta` is the
 * change between the two DISPLAYED values (the magnitude rule applied), so
 * Cash out reads "3,000, up 1,000" rather than flipping sign.
 */
export async function getMetricsSummary(
  root: string,
  slug: string,
  input: GetMetricsSummaryInput,
): Promise<MetricResult<MetricsSummaryResult>> {
  try {
    if (!(await isDomainLive(root, slug))) {
      return { ok: false, code: "NOT_FOUND", error: `Domain not found or archived: ${slug}` };
    }
    const weekStartDay = await readWeekStartDay(root);
    const bounds = periodBounds(input.cadence, input.period, weekStartDay);
    if (!bounds.ok) return { ok: false, code: "MALFORMED", error: bounds.error };
    const previousPeriodValue = previousPeriod(input.cadence, input.period, weekStartDay);
    if (!previousPeriodValue.ok) {
      return { ok: false, code: "MALFORMED", error: previousPeriodValue.error };
    }
    const previousBounds = periodBounds(
      input.cadence,
      previousPeriodValue.value,
      weekStartDay,
    );
    if (!previousBounds.ok) {
      return { ok: false, code: "MALFORMED", error: previousBounds.error };
    }

    const listed = await listMetricDefinitions(root, slug);
    if (!listed.ok) return listed;
    const wanted = input.metricIds && input.metricIds.length > 0
      ? new Set(input.metricIds)
      : null;
    const defs = wanted
      ? listed.value.metrics.filter((metric) => wanted.has(metric.id))
      : listed.value.metrics;

    // A read must not create the events table: if there is none, every events
    // metric in this area simply has no rows yet.
    const metricsDb = await getDatabase(root, slug, METRICS_DATABASE_ID);
    const eventColumns = metricsDb.ok ? eventColumnIds(metricsDb.value) : null;

    const now = new Date();
    const asOf = now.toISOString();
    const summaries: MetricSummary[] = [];
    /**
     * A definition that cannot answer (its source database was deleted, its
     * hand-edited spec is not runnable, …) is REPORTED and answered with nulls,
     * never allowed to take the area down: one broken definition must not hide
     * every healthy metric beside it. `value` stays null so no consumer prints a
     * fabricated number for it.
     */
    const problems: MetricDefinitionProblem[] = [...listed.value.problems];
    /** Where a figure says the number came from; one rule for every source. */
    const provenanceFor = (definition: MetricDefinition): MetricSummary["provenance"] => {
      if (definition.source === "events") {
        return { databaseId: METRICS_DATABASE_ID, eventKey: definition.eventKey };
      }
      if (definition.source === "signals") {
        return {
          databaseId: "signal-chain",
          // The scope actually counted, not the definition's wider default: a
          // connected read narrows it to the area it was granted.
          signalScope: input.signalScope ?? definition.signalScope ?? "vault",
        };
      }
      return { databaseId: (definition.spec?.databaseId as string) ?? "" };
    };
    /** The definition as this read counts it, after any caller-imposed scope. */
    const measuredDefinition = (definition: MetricDefinition): MetricDefinition =>
      input.signalScope !== undefined && definition.source === "signals"
        ? { ...definition, signalScope: input.signalScope }
        : definition;
    const failedSummary = (definition: MetricDefinition): MetricSummary => ({
      id: definition.id,
      label: definition.label,
      unit: definition.unit,
      source: definition.source,
      value: null,
      previousValue: null,
      delta: null,
      direction: definition.direction ?? null,
      target: definition.target ?? null,
      formatting: definition.formatting ?? null,
      window: bounds.value,
      previousWindow: previousBounds.value,
      asOf,
      provenance: provenanceFor(definition),
    });
    const fail = (definition: MetricDefinition, reason: string): void => {
      problems.push({
        file: relMetricsFile(slug, definition.id),
        metricId: definition.id,
        reason,
      });
      summaries.push(failedSummary(definition));
    };

    /**
     * The chain is read once for every signals metric in this summary — six
     * Notebox metrics must not scan the same directory twelve times. A chain
     * that cannot be listed fails only the signals definitions, and the number
     * of malformed files it dropped is reported once so a short count is not
     * read as "that is all there was".
     */
    let signalSource: Result<SignalSource> | null = null;
    let signalSkipReported = false;
    const loadSignals = async (): Promise<Result<SignalSource>> => {
      if (signalSource === null) signalSource = await readSignalSource(root);
      if (!signalSource.ok) return signalSource;
      if (!signalSkipReported && signalSource.value.skipped > 0) {
        signalSkipReported = true;
        problems.push({
          file: ".lifequest/signal-chain",
          reason: `${signalSource.value.skipped} capture file(s) could not be read, so the Notebox count is short by them.`,
        });
      }
      return signalSource;
    };

    for (const definition of defs) {
      const formatting = definition.formatting ?? null;
      let current: MetricResult<number | null>;
      let previous: MetricResult<number | null>;
      try {
        if (definition.source === "signals") {
          const loaded = await loadSignals();
          if (!loaded.ok) {
            fail(definition, loaded.error);
            continue;
          }
          // Zero is a genuine answer here: the chain is complete, so a window
          // with no captures held none (unlike a logged metric, where no rows
          // means "not tracked").
          const measured = measuredDefinition(definition);
          current = {
            ok: true,
            value: countSignalsForMetric(loaded.value, measured, slug, bounds.value),
          };
          previous = {
            ok: true,
            value: countSignalsForMetric(
              loaded.value,
              measured,
              slug,
              previousBounds.value,
            ),
          };
        } else if (definition.source === "events" && !eventColumns) {
          current = { ok: true, value: null };
          previous = { ok: true, value: null };
        } else {
          const spec = compileMetricSpec(definition, bounds.value, eventColumns ?? undefined);
          const previousSpec = compileMetricSpec(
            definition,
            previousBounds.value,
            eventColumns ?? undefined,
          );
          current = await runSpecOverWindow(root, slug, spec, now);
          if (!current.ok) {
            fail(definition, current.error);
            continue;
          }
          previous = await runSpecOverWindow(root, slug, previousSpec, now);
          if (!previous.ok) {
            fail(definition, previous.error);
            continue;
          }
        }
      } catch (e) {
        fail(definition, e instanceof Error ? e.message : String(e));
        continue;
      }
      const shownCurrent = metricDisplayValue(current.value, formatting);
      const shownPrevious = metricDisplayValue(previous.value, formatting);
      summaries.push({
        id: definition.id,
        label: definition.label,
        unit: definition.unit,
        source: definition.source,
        value: current.value,
        previousValue: previous.value,
        delta:
          shownCurrent !== null && shownPrevious !== null
            ? shownCurrent - shownPrevious
            : null,
        direction: definition.direction ?? null,
        target: definition.target ?? null,
        formatting,
        window: bounds.value,
        previousWindow: previousBounds.value,
        asOf,
        provenance: provenanceFor(definition),
      });
    }
    return {
      ok: true,
      value: {
        metrics: summaries,
        problems,
        window: bounds.value,
        previousWindow: previousBounds.value,
        asOf,
      },
    };
  } catch (e) {
    return { ok: false, code: "FAILED", error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// Single-pass multi-window metric reads (Analytics matrix)
// ---------------------------------------------------------------------------

export type MetricWindowBounds = { start: string; end: string };

export type MetricWindowsContext = {
  registry: DomainDatabaseRegistry;
  sqlite: DatabaseSync | null;
  accountCurrencies: Map<string, Map<string, string>>;
};

/** All account row currencies for one accounts table, in one read. */
function allAccountCurrencies(
  sqlite: DatabaseSync,
  registry: DomainDatabaseRegistry,
  accountsDbId: string,
): Map<string, string> {
  const out = new Map<string, string>();
  const accountsDb = registry.databases.find((d) => d.id === accountsDbId);
  if (!accountsDb) return out;
  const currencyColId = accountsDb.columns.find((c) => c.name === "currency")?.id;
  if (!currencyColId) return out;
  let rows: Array<{ id: string; cells: string }>;
  try {
    rows = sqlite
      .prepare("SELECT id, cells FROM rows WHERE database_id = ?")
      .all(accountsDbId) as Array<{ id: string; cells: string }>;
  } catch {
    return out;
  }
  for (const r of rows) {
    let cells: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(r.cells);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        cells = parsed as Record<string, unknown>;
      }
    } catch {
      cells = null;
    }
    const cur = cells ? cells[currencyColId] : undefined;
    if (typeof cur === "string" && cur) out.set(r.id, cur);
  }
  return out;
}

/** Batched account row id -> currency cell lookup for metric conversion. */
function metricAccountCurrencies(
  sqlite: DatabaseSync,
  registry: DomainDatabaseRegistry,
  accountsDbId: string | undefined,
  ids: Set<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!accountsDbId || ids.size === 0) return out;
  const accountsDb = registry.databases.find((d) => d.id === accountsDbId);
  if (!accountsDb) return out;
  const currencyColId = accountsDb.columns.find((c) => c.name === "currency")?.id;
  if (!currencyColId) return out;
  const CHUNK = 500;
  const idList = [...ids];
  for (let offset = 0; offset < idList.length; offset += CHUNK) {
    const chunk = idList.slice(offset, offset + CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    let rows: Array<{ id: string; cells: string }>;
    try {
      rows = sqlite
        .prepare(`SELECT id, cells FROM rows WHERE database_id = ? AND id IN (${placeholders})`)
        .all(accountsDbId, ...chunk) as Array<{ id: string; cells: string }>;
    } catch {
      continue;
    }
    for (const r of rows) {
      let cells: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(r.cells);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          cells = parsed as Record<string, unknown>;
        }
      } catch {
        cells = null;
      }
      const cur = cells ? cells[currencyColId] : undefined;
      if (typeof cur === "string" && cur) out.set(r.id, cur);
    }
  }
  return out;
}

/**
 * Answer one metric definition over EVERY period window in a single SQL pass.
 *
 * The Analytics matrix used to run one view query per definition per window
 * (`count + 1` full scans). This reads `[windows[0].start, windows.at(-1).end]`
 * once, grouping in SQL by (date, account) so date assignment and aggregation
 * happen over a handful of buckets instead of thousands of JSON blobs, and
 * folds them into the exact values `runSpecOverWindow` would produce (null for
 * a window with no rows, never a fabricated zero).
 *
 * Returns `null` when the spec is one the pushdown cannot express safely (or
 * any setup/query fault); the caller then falls back to the per-window view
 * engine and keeps its error reporting.
 */
export async function runMetricOverWindows(
  root: string,
  slug: string,
  definition: MetricDefinition,
  windows: ReadonlyArray<MetricWindowBounds>,
  eventColumns: MetricEventColumns | null | undefined,
  context?: MetricWindowsContext,
): Promise<Array<number | null> | null> {
  try {
    if (definition.source !== "derived" && definition.source !== "events") return null;
    if (definition.source === "events" && !eventColumns) return null;
    if (windows.length === 0) return [];
    const fullStart = windows[0]!.start;
    const fullEnd = windows[windows.length - 1]!.end;
    let spec: ViewSpec;
    try {
      spec = compileMetricSpec(
        definition,
        { start: fullStart, end: fullEnd },
        eventColumns ?? undefined,
      );
    } catch {
      return null;
    }
    if (spec.groupBy != null || spec.seriesBy != null) return null;
    if (Array.isArray(spec.columns) && spec.columns.length > 0) return null;
    if (spec.presentation === "list") return null;
    const measure = spec.measure;
    if (measure !== "sum" && measure !== "count" && measure !== "avg" && measure !== "last") {
      return null;
    }
    const timeColId = spec.timeColumnId;
    if (typeof timeColId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(timeColId)) return null;

    let registry: DomainDatabaseRegistry;
    let sqlite: DatabaseSync | null;
    if (context) {
      registry = context.registry;
      sqlite = context.sqlite;
    } else {
      const area = await openLiveDomain(root, slug);
      if (!area.ok) return null;
      registry = await readRegistry(area.value.paths.registry);
      sqlite = await openDomainSqliteReadOnly(root, slug);
    }
    const db = registry.databases.find((d) => d.id === spec.databaseId);
    if (!db) return null;
    const countsRows = measure === "count";
    const measureCol = spec.measureColumnId
      ? db.columns.find((c) => c.id === spec.measureColumnId)
      : undefined;
    if (!countsRows && (!measureCol || !/^[A-Za-z0-9_-]{1,64}$/.test(measureCol.id))) {
      return null;
    }
    const isFinanceAmount =
      slug === FINANCE_DOMAIN_SLUG &&
      spec.databaseId === FINANCE_DB_IDS.transactions &&
      measureCol?.name === "amount";
    const accountColId = isFinanceAmount
      ? (db.columns.find((c) => c.name === "account")?.id ?? "")
      : "";
    if (accountColId && !/^[A-Za-z0-9_-]{1,64}$/.test(accountColId)) return null;
    const accountsDbId = isFinanceAmount
      ? (db.columns.find((c) => c.id === accountColId)?.relationDatabaseId as string | undefined)
      : undefined;
    const usdZarRate = registry.finance?.usdZarRate ?? null;

    if (!sqlite) return windows.map(() => null);

    const accountCurrenciesFor = (ids: Set<string>): Map<string, string> => {
      if (!isFinanceAmount || !accountsDbId) return new Map();
      if (context) {
        let cached = context.accountCurrencies.get(accountsDbId);
        if (!cached) {
          cached = allAccountCurrencies(sqlite, registry, accountsDbId);
          context.accountCurrencies.set(accountsDbId, cached);
        }
        return cached;
      }
      if (ids.size > 0) return metricAccountCurrencies(sqlite, registry, accountsDbId, ids);
      return allAccountCurrencies(sqlite, registry, accountsDbId);
    };

    const { where, params } = buildReadWhere(spec, timeColId, fullStart, fullEnd);
    const timePath = `'$.${timeColId}'`;
    const conds = [where];
    if (!countsRows) {
      const measurePath = `'$.${measureCol!.id}'`;
      conds.push(
        `(typeof(json_extract(cells, ${measurePath})) IN ('integer','real') ` +
          `AND ABS(CAST(json_extract(cells, ${measurePath}) AS REAL)) <= 1.7976931348623157e308)`,
      );
    }
    const windowIndexForDate = (date: string): number => {
      for (let index = 0; index < windows.length; index += 1) {
        const window = windows[index]!;
        if (date >= window.start && date <= window.end) return index;
      }
      return -1;
    };

    if (measure === "last") {
      const measurePath = `'$.${measureCol!.id}'`;
      const select = [
        `json_extract(cells, ${timePath}) AS d`,
        "MAX(created_at || char(31) || id) AS ord",
        "cells AS cells",
      ];
      const sql = `SELECT ${select.join(", ")} FROM rows WHERE ${conds.join(" AND ")} GROUP BY d`;
      let rows: Array<{ d?: unknown; ord?: unknown; cells?: unknown }>;
      try {
        rows = sqlite.prepare(sql).all(...params) as typeof rows;
      } catch {
        return null;
      }
      const bestOrd: Array<string | null> = windows.map(() => null);
      const best: Array<{ value: number; acctId: string | null } | null> = windows.map(() => null);
      for (const row of rows) {
        if (typeof row.d !== "string" || !row.d) continue;
        const index = windowIndexForDate(row.d);
        if (index < 0) continue;
        const ord = typeof row.ord === "string" ? row.ord : String(row.ord ?? "");
        if (bestOrd[index] !== null && ord <= bestOrd[index]!) continue;
        if (typeof row.cells !== "string") continue;
        let cells: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(row.cells);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            cells = parsed as Record<string, unknown>;
          }
        } catch {
          cells = null;
        }
        if (!cells) continue;
        const mv = cells[measureCol!.id];
        if (typeof mv !== "number" || !Number.isFinite(mv)) continue;
        const acctRaw = isFinanceAmount && accountColId ? cells[accountColId] : undefined;
        const acctId = typeof acctRaw === "string" ? acctRaw : null;
        bestOrd[index] = ord;
        best[index] = { value: mv, acctId };
      }
      const accountIds = new Set<string>();
      for (const picked of best) {
        if (picked?.acctId) accountIds.add(picked.acctId);
      }
      const accountCurrency = isFinanceAmount
        ? accountCurrenciesFor(accountIds)
        : new Map<string, string>();
      return best.map((picked) => {
        if (!picked) return null;
        if (isFinanceAmount && accountColId && picked.acctId !== null) {
          const currency = accountCurrency.get(picked.acctId) ?? null;
          if (currency === "USD" && usdZarRate != null) return picked.value * usdZarRate;
        }
        return picked.value;
      });
    }

    const select = [`json_extract(cells, ${timePath}) AS d`];
    let selectParams: SqlBindable[] = [];
    const maybeCounts = countsRows;
    if (maybeCounts) {
      select.push("COUNT(*) AS n");
    } else {
      const measurePath = `'$.${measureCol!.id}'`;
      const measureExpr = `CAST(json_extract(cells, ${measurePath}) AS REAL)`;
      let conversionSelect: string | null = null;
      if (isFinanceAmount && accountColId && usdZarRate != null) {
        const currencyMap = accountCurrenciesFor(new Set());
        const usdIds = [...currencyMap.entries()]
          .filter(([, currency]) => currency === "USD")
          .map(([id]) => id);
        if (usdIds.length > 0) {
          const acctPath = `'$.${accountColId}'`;
          const placeholders = usdIds.map(() => "?").join(",");
          conversionSelect =
            `SUM(CASE WHEN json_extract(cells, ${acctPath}) IN (${placeholders}) ` +
            `THEN ${measureExpr} * ? ELSE ${measureExpr} END) AS s`;
          selectParams = [...usdIds, usdZarRate!];
        }
      }
      select.push(conversionSelect ?? `SUM(${measureExpr}) AS s`, "COUNT(*) AS n");
    }
    const sql = `SELECT ${select.join(", ")} FROM rows WHERE ${conds.join(" AND ")} GROUP BY d`;
    let rows: Array<{ d?: unknown; s?: number | null; n?: number | null }>;
    try {
      rows = sqlite.prepare(sql).all(...selectParams, ...params) as typeof rows;
    } catch {
      return null;
    }
    const sums = new Array<number>(windows.length).fill(0);
    const rowCounts = new Array<number>(windows.length).fill(0);
    for (const row of rows) {
      if (typeof row.d !== "string" || !row.d) continue;
      const index = windowIndexForDate(row.d);
      if (index < 0) continue;
      const n = Number(row.n ?? 0);
      if (!(n > 0)) continue;
      sums[index]! += maybeCounts ? n : Number(row.s ?? 0);
      rowCounts[index]! += n;
    }
    return windows.map((_, index) => {
      if (rowCounts[index]! <= 0) return null;
      if (measure === "avg") return sums[index]! / rowCounts[index]!;
      return sums[index]!;
    });
  } catch {
    return null;
  }
}
