import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile } from "./atomic-write.ts";
import { appendLog } from "./log.ts";
import { assertPhysicalContainment, vaultPaths } from "./paths.ts";
import { ensureVaultDatabaseGitignore, listRows, openDomainSqlite, readRegistry, withRegistryLock } from "./domain-databases.ts";
import { isDomainLive, openLiveDomain, type LiveDomainHandle } from "./area-fence.ts";
import { defineMetric, type DefineMetricInput } from "./metrics.ts";
import {
  FINANCE_KIT_ID,
  FINANCE_DOMAIN_SLUG,
  FINANCE_DB_IDS,
  FINANCE_PAGE_IDS,
  type Actor,
  type DatabaseColumn,
  type DatabaseMeta,
  type DomainDatabaseRegistry,
  type FinanceKitSettings,
  type KitInstallResult,
  type Pin,
  type PinWriteResult,
  type Result,
  type PageRecord,
} from "./types.ts";
import { USER_ACTOR } from "./types.ts";

// Re-export constants
export const FINANCE_KIT_ID_CONST = FINANCE_KIT_ID;
export const FINANCE_DOMAIN_SLUG_CONST = FINANCE_DOMAIN_SLUG;
export { FINANCE_DB_IDS, FINANCE_PAGE_IDS };

const FINANCE_DB_DEFS: Array<{
  id: string;
  name: string;
  columns: Array<{ id: string; name: string; type: string; options?: string[]; relationDatabaseId?: string }>;
}> = [
  {
    id: FINANCE_DB_IDS.accounts,
    name: "Accounts",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "type", name: "type", type: "select", options: ["checking", "credit", "cash", "brokerage", "property", "other"] },
      { id: "currency", name: "currency", type: "select", options: ["ZAR", "USD"] },
      { id: "opening_balance", name: "opening_balance", type: "number" },
      { id: "opening_as_of", name: "opening_as_of", type: "date" },
      { id: "apr", name: "apr", type: "number" },
    ],
  },
  {
    id: FINANCE_DB_IDS.categories,
    name: "Categories",
    columns: [
      { id: "name", name: "name", type: "text" },
    ],
  },
  {
    id: FINANCE_DB_IDS.transactions,
    name: "Transactions",
    columns: [
      { id: "date", name: "date", type: "date" },
      { id: "amount", name: "amount", type: "number" },
      { id: "account", name: "account", type: "relation", relationDatabaseId: FINANCE_DB_IDS.accounts },
      { id: "category", name: "category", type: "relation", relationDatabaseId: FINANCE_DB_IDS.categories },
      { id: "payee", name: "payee", type: "text" },
      { id: "notes", name: "notes", type: "text" },
      { id: "source_file", name: "source_file", type: "file" },
      { id: "provenance", name: "provenance", type: "text" },
      { id: "external_id", name: "external_id", type: "text" },
      { id: "transfer_id", name: "transfer_id", type: "text" },
    ],
  },
  {
    id: FINANCE_DB_IDS.manualCaptures,
    name: "Manual captures",
    columns: [
      { id: "date", name: "date", type: "date" },
      { id: "amount", name: "amount", type: "number" },
      { id: "payee", name: "payee", type: "text" },
      { id: "description", name: "description", type: "text" },
      { id: "category", name: "category", type: "relation", relationDatabaseId: FINANCE_DB_IDS.categories },
      { id: "source", name: "source", type: "select", options: ["phone", "chat", "manual"] },
      { id: "logged_on", name: "logged_on", type: "date" },
      { id: "recon_status", name: "recon_status", type: "select", options: ["unreconciled", "matched", "unmatched", "dismissed"] },
      { id: "matched_transaction", name: "matched_transaction", type: "relation", relationDatabaseId: FINANCE_DB_IDS.transactions },
      { id: "matched_amount", name: "matched_amount", type: "number" },
      { id: "recon_note", name: "recon_note", type: "text" },
      { id: "reconciled_on", name: "reconciled_on", type: "date" },
      { id: "source_file", name: "source_file", type: "file" },
    ],
  },
  {
    id: FINANCE_DB_IDS.budgets,
    name: "Budgets",
    columns: [
      { id: "period", name: "period", type: "text" },
      { id: "category", name: "category", type: "relation", relationDatabaseId: FINANCE_DB_IDS.categories },
      { id: "amount", name: "amount", type: "number" },
      { id: "currency", name: "currency", type: "select", options: ["ZAR", "USD"] },
    ],
  },
  {
    id: FINANCE_DB_IDS.recurring,
    name: "Recurring",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "amount", name: "amount", type: "number" },
      { id: "currency", name: "currency", type: "select", options: ["ZAR", "USD"] },
      { id: "cadence", name: "cadence", type: "select", options: ["weekly", "monthly", "yearly"] },
      { id: "next_date", name: "next_date", type: "date" },
      { id: "account", name: "account", type: "relation", relationDatabaseId: FINANCE_DB_IDS.accounts },
      { id: "category", name: "category", type: "relation", relationDatabaseId: FINANCE_DB_IDS.categories },
      { id: "kind", name: "kind", type: "select", options: ["inflow", "outflow"] },
    ],
  },
  {
    id: FINANCE_DB_IDS.holdings,
    name: "Holdings",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "account", name: "account", type: "relation", relationDatabaseId: FINANCE_DB_IDS.accounts },
      { id: "quantity", name: "quantity", type: "number" },
      { id: "price", name: "price", type: "number" },
      { id: "market_value", name: "market_value", type: "number" },
      { id: "price_currency", name: "price_currency", type: "select", options: ["ZAR", "USD"] },
      { id: "as_of", name: "as_of", type: "date" },
      { id: "expected_return", name: "expected_return", type: "number" },
    ],
  },
  {
    id: FINANCE_DB_IDS.assumptionSets,
    name: "Assumption sets",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "horizon_months", name: "horizon_months", type: "number" },
      { id: "deltas", name: "deltas", type: "text" },
    ],
  },
];

function columnIds(columns: Array<{ id: string }>): Set<string> {
  return new Set(columns.map((c) => c.id));
}

function mergeColumns(
  existing: DatabaseColumn[],
  defColumns: Array<{ id: string; name: string; type: string; options?: string[]; relationDatabaseId?: string }>,
): DatabaseColumn[] {
  const result = [...existing];
  const existingIds = columnIds(existing);
  for (const dc of defColumns) {
    if (!existingIds.has(dc.id)) {
      result.push({
        id: dc.id,
        name: dc.name,
        type: dc.type as DatabaseColumn["type"],
        ...(dc.options ? { options: dc.options } : {}),
        ...(dc.relationDatabaseId ? { relationDatabaseId: dc.relationDatabaseId } : {}),
      });
    }
  }
  return result;
}

async function mergeRegistry(area: LiveDomainHandle): Promise<DomainDatabaseRegistry> {
  const registry = await readRegistry(area.paths.registry);
  const existingIds = new Set(registry.databases.map((d) => d.id));
  const now = new Date().toISOString();

  for (const def of FINANCE_DB_DEFS) {
    const existing = registry.databases.find((d) => d.id === def.id);
    if (existing) {
      existing.columns = mergeColumns(existing.columns, def.columns);
      existing.updatedAt = now;
    } else {
      registry.databases.push({
        id: def.id,
        name: def.name,
        sotMode: def.id === FINANCE_DB_IDS.manualCaptures ? "local-only" : "local-canonical-mirror",
        adapter: null,
        columns: mergeColumns([], def.columns),
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  return registry;
}

function buildRegistryForWrite(registry: DomainDatabaseRegistry): DomainDatabaseRegistry {
  return { ...registry };
}

async function writeRegistry(area: LiveDomainHandle, registry: DomainDatabaseRegistry): Promise<void> {
  const registryPath = area.paths.registry;
  // A kit install is a read-modify-write, but the caller's copy can be older
  // than a concurrent database, settings or FX write. Re-read inside the lock
  // and merge by id so the install adds its own rows without dropping theirs.
  await withRegistryLock(registryPath, async () => {
    const existing = await readRegistry(registryPath);
    const databases = new Map(existing.databases.map((db) => [db.id, db]));
    for (const db of registry.databases) databases.set(db.id, db);
    const merged: DomainDatabaseRegistry = {
      schemaVersion: 1,
      databases: Array.from(databases.values()),
      installedKits: Array.from(new Set([...existing.installedKits, ...registry.installedKits])),
      // Existing settings are newer than the snapshot the install started from.
      finance: existing.finance ?? registry.finance,
    };
    await assertPhysicalContainment(area.root, registryPath, "write");
    await atomicWriteFile(registryPath, JSON.stringify(merged, null, 2) + "\n");
  });
}

async function writeStarterPages(area: LiveDomainHandle): Promise<void> {
  const pagesDir = area.paths.pagesDir;
  await fs.mkdir(pagesDir, { recursive: true });

  const now = new Date().toISOString();

  const pages: Array<{ id: string; title: string; blocks: unknown[] }> = [
    {
      id: FINANCE_PAGE_IDS.ledger,
      title: "Ledger",
      blocks: [
        { id: "ledger-intro", kind: "markdown", markdown: "Transaction history across all accounts." },
        { id: "ledger-table", kind: "bound-table", databaseId: FINANCE_DB_IDS.transactions },
      ],
    },
    {
      id: FINANCE_PAGE_IDS.spend,
      title: "Spend",
      blocks: [
        { id: "spend-intro", kind: "markdown", markdown: "Where money goes." },
        { id: "spend-metric", kind: "metric", databaseId: FINANCE_DB_IDS.transactions, columnId: "amount", agg: "sum" },
        { id: "spend-chart", kind: "chart", chartType: "bar", databaseId: FINANCE_DB_IDS.transactions, xColumnId: "date", yColumnId: "amount" },
      ],
    },
    {
      id: FINANCE_PAGE_IDS.budget,
      title: "Budget",
      blocks: [
        { id: "budget-block", kind: "budget-vs-actual" },
      ],
    },
    {
      id: FINANCE_PAGE_IDS.netWorth,
      title: "Net worth",
      blocks: [
        { id: "net-worth-block", kind: "net-worth" },
      ],
    },
    {
      id: FINANCE_PAGE_IDS.scenario1,
      title: "Scenario 1",
      blocks: [
        { id: "scenario1-intro", kind: "markdown", markdown: "First planning scenario." },
        { id: "scenario1-compare", kind: "scenario-compare", assumptionSetId: "finance-assumption-scenario-1" },
      ],
    },
    {
      id: FINANCE_PAGE_IDS.scenario2,
      title: "Scenario 2",
      blocks: [
        { id: "scenario2-intro", kind: "markdown", markdown: "Second planning scenario." },
        { id: "scenario2-compare", kind: "scenario-compare", assumptionSetId: "finance-assumption-scenario-2" },
      ],
    },
  ];

  for (const p of pages) {
    const filePath = area.paths.page(p.id);
    const page: PageRecord = {
      id: p.id,
      domainSlug: FINANCE_DOMAIN_SLUG,
      title: p.title,
      blocks: p.blocks as PageRecord["blocks"],
      createdAt: now,
      updatedAt: now,
    };
    await atomicWriteFile(filePath, `${JSON.stringify(page, null, 2)}\n`);
  }
}

async function insertAssumptionSets(root: string): Promise<void> {
  const { upsertRow } = await import("./domain-databases.ts");
  const id1 = "finance-assumption-scenario-1";
  const id2 = "finance-assumption-scenario-2";

  const existing1 = await listRows(root, FINANCE_DOMAIN_SLUG, FINANCE_DB_IDS.assumptionSets);
  const has1 = existing1.ok && existing1.value.some((r) => r.id === id1);
  const has2 = existing1.ok && existing1.value.some((r) => r.id === id2);

  if (!has1) {
    await upsertRow(root, FINANCE_DOMAIN_SLUG, FINANCE_DB_IDS.assumptionSets, {
      id: id1,
      cells: { name: "Scenario 1", horizon_months: 12, deltas: "" },
    });
  }
  if (!has2) {
    await upsertRow(root, FINANCE_DOMAIN_SLUG, FINANCE_DB_IDS.assumptionSets, {
      id: id2,
      cells: { name: "Scenario 2", horizon_months: 12, deltas: "" },
    });
  }
}

async function writeFinancialPins(area: LiveDomainHandle): Promise<void> {
  const pinsPath = area.paths.pins;
  await fs.mkdir(path.dirname(pinsPath), { recursive: true });

  const pins: Pin[] = [
    { id: "sys:goal-progress", kind: "system", system: "goal-progress" },
    { id: "sys:deadline", kind: "system", system: "deadline" },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.ledger}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.ledger },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.spend}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.spend },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.budget}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.budget },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.netWorth}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.netWorth },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.scenario1}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.scenario1 },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.scenario2}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.scenario2 },
  ];

  const board = { schemaVersion: 1, pins };
  await atomicWriteFile(pinsPath, `${JSON.stringify(board, null, 2)}\n`);
}

async function mergeOverviewPins(root: string): Promise<void> {
  const paths = vaultPaths(root);
  const overviewPath = paths.overviewPins;
  await fs.mkdir(path.dirname(overviewPath), { recursive: true });

  let board: { schemaVersion?: number; pins: Pin[]; locked?: boolean } | null = null;
  try {
    const raw = await fs.readFile(overviewPath, "utf8");
    board = JSON.parse(raw);
  } catch {
    board = null;
  }

  let pins: Pin[];
  if (!board || !Array.isArray(board.pins)) {
    // Missing: start from defaultPins()
    const { defaultPins } = await import("./pins.ts");
    pins = defaultPins();
  } else {
    pins = board.pins;
  }

  const presentIds = new Set(pins.map((p) => p.id));

  // Ensure goal-progress and deadline are at front if missing
  const frontPins: Pin[] = [];
  if (!presentIds.has("sys:goal-progress")) {
    frontPins.push({ id: "sys:goal-progress", kind: "system", system: "goal-progress" });
  }
  if (!presentIds.has("sys:deadline")) {
    frontPins.push({ id: "sys:deadline", kind: "system", system: "deadline" });
  }
  if (frontPins.length > 0) {
    pins = [...frontPins, ...pins];
  }

  // Append the six starter page pins if not present
  type PagePin = Extract<Pin, { kind: "page" }>;
  const pagePins: PagePin[] = [
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.ledger}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.ledger },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.spend}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.spend },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.budget}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.budget },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.netWorth}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.netWorth },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.scenario1}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.scenario1 },
    { id: `page:${FINANCE_DOMAIN_SLUG}:${FINANCE_PAGE_IDS.scenario2}`, kind: "page", domainSlug: FINANCE_DOMAIN_SLUG, pageId: FINANCE_PAGE_IDS.scenario2 },
  ];
  const presentPageIds = new Set(
    pins
      .filter((p): p is PagePin => p.kind === "page")
      .map((p) => `${p.domainSlug}:${p.pageId}`),
  );
  const merged: Pin[] = pins;
  for (const pp of pagePins) {
    const key = `${pp.domainSlug}:${pp.pageId}`;
    if (!presentPageIds.has(key)) {
      merged.push(pp);
    }
  }

  // The page lock travels with the board it governs: a kit install that rebuilt
  // this object without it would silently unlock the operator's dashboard.
  const newBoard = { schemaVersion: 1, pins: merged, ...(board?.locked === true ? { locked: true } : {}) };
  await atomicWriteFile(overviewPath, `${JSON.stringify(newBoard, null, 2)}\n`);
}

/**
 * The three shipped finance metric definitions (spec §10.3, decision D3).
 *
 * The ledger convention is documented and already implemented by budget spend:
 * expenses are NEGATIVE amounts, income is POSITIVE, and a transfer is two rows
 * sharing a `transfer_id` that must not count as either. So:
 *
 *  - Cash in  = sum of positive amounts, transfer legs excluded;
 *  - Cash out = sum of negative amounts, transfer legs excluded, printed as its
 *    size (the definition's `magnitude: "abs"` — display only);
 *  - Net cash flow = sum of every amount, transfers included, and labelled so.
 *
 * A `transfer_id is-not-set` filter is the gross rule, and it is why the
 * `is-not-set` filter op exists: SQL NULL comparison is false, so `neq ""`
 * would drop exactly the rows whose cell was never filled.
 *
 * These are plain `metric` specs (one number each), not the review snapshot's
 * composed `blocks` shape: a definition is the object Phase 5 figures and the
 * Phase 6 matrix read, and its window is rewritten to the period at read time.
 */
const SHIPPED_FINANCE_METRICS: DefineMetricInput[] = [
  {
    id: "cash-in",
    label: "Cash in",
    unit: "ZAR",
    source: "derived",
    aggregation: "sum",
    direction: "neutral",
    target: null,
    formatting: { decimals: 2 },
    spec: {
      databaseId: FINANCE_DB_IDS.transactions,
      title: "Cash in",
      presentation: "metric",
      groupBy: null,
      timeBucket: null,
      timeColumnId: "date",
      timeWindow: "all",
      filters: [
        { columnId: "amount", op: "gt", value: 0 },
        { columnId: "transfer_id", op: "is-not-set" },
      ],
      measure: "sum",
      measureColumnId: "amount",
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      convertToZar: true,
      columns: [],
    },
  },
  {
    id: "cash-out",
    label: "Cash out",
    unit: "ZAR",
    source: "derived",
    aggregation: "sum",
    direction: "neutral",
    target: null,
    // Display only: the query sums the negative side of the ledger and this
    // prints its size. The stored number keeps its sign.
    formatting: { decimals: 2, magnitude: "abs" },
    spec: {
      databaseId: FINANCE_DB_IDS.transactions,
      title: "Cash out",
      presentation: "metric",
      groupBy: null,
      timeBucket: null,
      timeColumnId: "date",
      timeWindow: "all",
      filters: [
        { columnId: "amount", op: "lt", value: 0 },
        { columnId: "transfer_id", op: "is-not-set" },
      ],
      measure: "sum",
      measureColumnId: "amount",
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      convertToZar: true,
      columns: [],
    },
  },
  {
    id: "net-cash-flow",
    // The label is what a summary/tool surfaces (the spec title is only the
    // query's), so the transfers caveat belongs on the label the operator and
    // the agent read — otherwise Net reads as an unqualified figure beside the
    // two gross ones.
    label: "Net cash flow (transfers included)",
    unit: "ZAR",
    source: "derived",
    aggregation: "sum",
    direction: "neutral",
    target: null,
    formatting: { decimals: 2 },
    spec: {
      databaseId: FINANCE_DB_IDS.transactions,
      title: "Net cash flow (transfers included)",
      presentation: "metric",
      groupBy: null,
      timeBucket: null,
      timeColumnId: "date",
      timeWindow: "all",
      filters: [],
      measure: "sum",
      measureColumnId: "amount",
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      convertToZar: true,
      columns: [],
    },
  },
];

export type FinanceMetricsInstallResult = {
  /** Ids of definitions this call created. */
  created: string[];
  /** Ids that already had a file; never rewritten. */
  existing: string[];
  /** Definitions that could not be written, named with the reason. */
  problems: string[];
};

/**
 * Install the shipped finance metric definitions, idempotently.
 *
 * Only ABSENT files are created: an operator may have edited a definition or
 * removed one, and re-installing the kit must not undo that. Called from the
 * kit install (a fresh install) and from the review Start path (a vault that
 * installed the kit before metrics existed), so both routes converge on the
 * same three definitions.
 *
 * Failures are collected rather than thrown: a vault whose ledger is intact
 * must still be able to install the kit, and a definition that could not be
 * written is reported to the caller instead of disappearing.
 */
export async function ensureFinanceMetrics(
  root: string,
  actor: Actor = USER_ACTOR,
): Promise<Result<FinanceMetricsInstallResult>> {
  if (!(await isDomainLive(root, FINANCE_DOMAIN_SLUG))) {
    return { ok: false, error: `Domain not found or archived: ${FINANCE_DOMAIN_SLUG}` };
  }
  const created: string[] = [];
  const existing: string[] = [];
  const problems: string[] = [];
  for (const definition of SHIPPED_FINANCE_METRICS) {
    const written = await defineMetric(root, FINANCE_DOMAIN_SLUG, definition, actor);
    if (written.ok) created.push(written.value.id);
    else if (written.code === "EXISTS") existing.push(definition.id);
    else problems.push(`${definition.id}: ${written.error}`);
  }
  return { ok: true, value: { created, existing, problems } };
}

/**
 * Ensure the `Manual captures` inbox database exists on any vault that already
 * installed the Finance kit before this table shipped.
 *
 * Idempotent: returns `{ ensured: false, created: false }` when the Financial
 * area is absent/archived or the Finance kit is not installed; adds the table
 * (or merges any missing columns) inside the registry lock without touching
 * other databases or filing a Decision.
 */
export async function ensureManualCapturesDatabase(
  root: string,
): Promise<Result<{ ensured: boolean; created: boolean }>> {
  try {
    const areaRes = await openLiveDomain(root, FINANCE_DOMAIN_SLUG);
    if (!areaRes.ok) {
      return { ok: true, value: { ensured: false, created: false } };
    }
    const area = areaRes.value;
    const def = FINANCE_DB_DEFS.find((d) => d.id === FINANCE_DB_IDS.manualCaptures);
    if (!def) {
      return { ok: false, error: "Manual captures definition missing" };
    }
    const registryPath = area.paths.registry;
    let ensured = false;
    let created = false;
    await withRegistryLock(registryPath, async () => {
      const registry = await readRegistry(registryPath);
      if (!registry.installedKits.includes(FINANCE_KIT_ID)) return;
      ensured = true;
      const existing = registry.databases.find((d) => d.id === def.id);
      const now = new Date().toISOString();
      if (!existing) {
        registry.databases.push({
          id: def.id,
          name: def.name,
          sotMode: "local-only",
          adapter: null,
          columns: mergeColumns([], def.columns),
          createdAt: now,
          updatedAt: now,
        });
        created = true;
        await assertPhysicalContainment(root, registryPath, "write");
        await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
      } else {
        const beforeCount = existing.columns.length;
        const mergedCols = mergeColumns(existing.columns, def.columns);
        if (mergedCols.length !== beforeCount) {
          existing.columns = mergedCols;
          existing.updatedAt = now;
          await assertPhysicalContainment(root, registryPath, "write");
          await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
        }
      }
    });
    return { ok: true, value: { ensured, created } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The actual install write path — used by both user install and approved Decision.
 * Does NOT create Decisions.
 */
export async function applyFinanceKitInstall(
  root: string,
  actor: Actor = USER_ACTOR,
): Promise<Result<KitInstallResult>> {
  // 1. Refuse if financial is missing or archived
  const slug = FINANCE_DOMAIN_SLUG;
  const areaRes = await openLiveDomain(root, slug);
  if (!areaRes.ok) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }
  const area = areaRes.value;

  // 2. Ensure financial exists; check already installed
  const registryPath = area.paths.registry;
  const registry = await readRegistry(registryPath);
  if (registry.installedKits.includes(FINANCE_KIT_ID)) {
    return { ok: true, value: { applied: true, alreadyInstalled: true } };
  }

  // 3. Create data/ + pages/ if needed
  await fs.mkdir(area.paths.dataDir, { recursive: true });
  await fs.mkdir(area.paths.pagesDir, { recursive: true });

  // 4. Merge kit databases into registry
  const merged = await mergeRegistry(area);

  // 5. Set installedKits to include "finance"
  merged.installedKits = Array.from(new Set([...merged.installedKits, FINANCE_KIT_ID]));

  // 6. Set finance settings if missing
  const financeSettings: FinanceKitSettings = merged.finance ?? { homeCurrency: "ZAR", usdZarRate: null, usdZarAsOf: null, defaultCaptureAccountId: null };
  // Ensure defaultCaptureAccountId is present even if settings existed before
  financeSettings.defaultCaptureAccountId = financeSettings.defaultCaptureAccountId ?? null;
  merged.finance = financeSettings;

  // Write registry (merge with existing to preserve operator-created generic DBs)
  await writeRegistry(area, merged);

  // Open/create the book so the rows table exists, through the pool: the install
  // and the first ledger write then share one connection instead of racing two.
  await openDomainSqlite(root, slug);

  // Gitignore
  await ensureVaultDatabaseGitignore(root);

  // 7. Write starter pages
  await writeStarterPages(area);

  // 8. Insert assumption sets
  await insertAssumptionSets(root);

  // 9. Write pins
  await writeFinancialPins(area);
  await mergeOverviewPins(root);

  // 10. The shipped metric definitions (Cash in / Cash out / Net cash flow).
  // Only absent files are created, so a re-install can never overwrite an
  // operator's edit of a definition. A definition that cannot be written does
  // not fail the install — the ledger is intact either way — but it is reported
  // in the result instead of being silently dropped.
  const metrics = await ensureFinanceMetrics(root, actor);
  const metricProblems = metrics.ok ? metrics.value.problems : [metrics.error];

  // 11. Log kit.installed
  await appendLog(root, {
    domainSlug: slug,
    type: "kit.installed",
    summary: `Installed finance kit into ${slug}`,
    payload: { kit: FINANCE_KIT_ID, domainSlug: slug },
    actor,
  });

  return {
    ok: true,
    value: {
      applied: true,
      alreadyInstalled: false,
      ...(metricProblems.length > 0 ? { metricProblems } : {}),
    },
  };
}

/**
 * Public API: install Finance kit.
 * - missing/archived financial → error
 * - already installed → { applied: true, alreadyInstalled: true } (no writes, no log)
 * - actor.agent → create Decision, do NOT write
 * - actor.user → perform install
 */
export async function installFinanceKit(root: string, actor: Actor): Promise<Result<KitInstallResult>> {
  // Check if already installed first (fast path — no writes for already-installed)
  const slug = FINANCE_DOMAIN_SLUG;

  // Validate financial exists and is live
  const areaRes = await openLiveDomain(root, slug);
  if (!areaRes.ok) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }

  // Check already installed
  const registry = await readRegistry(areaRes.value.paths.registry);
  if (registry.installedKits.includes(FINANCE_KIT_ID)) {
    return { ok: true, value: { applied: true, alreadyInstalled: true } };
  }

  // Agent actor → create Decision, do NOT write
  if (actor.type === "agent") {
    const { createDecision } = await import("./decisions.ts");
    const decisionRes = await createDecision(root, {
      target: { type: "kit-install", kit: "finance" },
      proposedBodyMarkdown: JSON.stringify({ kit: FINANCE_KIT_ID }),
      actor,
    });
    if (!decisionRes.ok) return decisionRes;
    return { ok: true, value: { applied: false, decision: decisionRes.value } };
  }

  // User actor → perform install
  return applyFinanceKitInstall(root);
}

export async function listInstalledKits(root: string, slug: string): Promise<Result<string[]>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) return { ok: true, value: [] };
    const registry = await readRegistry(area.value.paths.registry);
    return { ok: true, value: registry.installedKits };
  } catch {
    return { ok: true, value: [] };
  }
}

export async function getFinanceKitSettings(root: string): Promise<Result<FinanceKitSettings | null>> {
  try {
    const area = await openLiveDomain(root, FINANCE_DOMAIN_SLUG);
    if (!area.ok) return { ok: true, value: null };
    const registry = await readRegistry(area.value.paths.registry);
    return { ok: true, value: registry.finance ?? null };
  } catch {
    return { ok: true, value: null };
  }
}

export async function setFinanceCaptureAccount(
  root: string,
  accountRowId: string | null,
): Promise<Result<FinanceKitSettings>> {
  // 1. Refuse if kit is missing or financial is archived
  const slug = FINANCE_DOMAIN_SLUG;
  const areaRes = await openLiveDomain(root, slug);
  if (!areaRes.ok) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }
  const area = areaRes.value;

  const registry = await readRegistry(area.paths.registry);
  if (!registry.installedKits.includes(FINANCE_KIT_ID)) {
    return { ok: false, error: "Install the Finance kit first" };
  }

  // 2. null clears the setting
  if (accountRowId === null) {
    const registryPath = area.paths.registry;
    let applied: FinanceKitSettings = registry.finance ?? {
      homeCurrency: "ZAR",
      usdZarRate: null,
      usdZarAsOf: null,
      defaultCaptureAccountId: null,
    };
    await withRegistryLock(registryPath, async () => {
      const fresh = await readRegistry(registryPath);
      fresh.finance = {
        ...(fresh.finance ?? {
          homeCurrency: "ZAR",
          usdZarRate: null,
          usdZarAsOf: null,
          defaultCaptureAccountId: null,
        }),
        defaultCaptureAccountId: null,
      };
      await assertPhysicalContainment(area.root, registryPath, "write");
      await atomicWriteFile(registryPath, JSON.stringify(fresh, null, 2) + "\n");
      applied = fresh.finance;
    });
    return { ok: true, value: applied };
  }

  // 3. Validate: row must exist, be in accounts DB, be transactional
  const accounts = await listRows(root, slug, FINANCE_DB_IDS.accounts);
  if (!accounts.ok) return accounts;

  const account = accounts.value.find((r) => r.id === accountRowId);
  if (!account) {
    return { ok: false, error: `Unknown account row: ${accountRowId}` };
  }

  const type = account.cells.type as string;
  if (!["checking", "credit", "cash", "other"].includes(type)) {
    return { ok: false, error: `Account ${account.cells.name} is not a transactional account` };
  }

  // 4. Write
  const registryPath = area.paths.registry;
  let applied: FinanceKitSettings = registry.finance ?? {
    homeCurrency: "ZAR",
    usdZarRate: null,
    usdZarAsOf: null,
    defaultCaptureAccountId: accountRowId,
  };
  await withRegistryLock(registryPath, async () => {
    const fresh = await readRegistry(registryPath);
    fresh.finance = {
      ...(fresh.finance ?? {
        homeCurrency: "ZAR",
        usdZarRate: null,
        usdZarAsOf: null,
        defaultCaptureAccountId: accountRowId,
      }),
      defaultCaptureAccountId: accountRowId,
    };
    await assertPhysicalContainment(area.root, registryPath, "write");
    await atomicWriteFile(registryPath, JSON.stringify(fresh, null, 2) + "\n");
    applied = fresh.finance;
  });
  return { ok: true, value: applied };
}
