/**
 * E2E harness page for the Dashboard's Today's practices card's SHIPPED UI.
 *
 * One real page is mounted here — `pages/HomePage` at `/home` — with exactly one
 * pin on the board: `sys:today-practices`. The board carries no area payload,
 * because the real pin carries none: the card finds its two databases from the
 * board's own area, and this harness proves that by answering `dbList` for the
 * area it is asked about.
 *
 * The bridge below is a recording stub in the style of `recurring-tasks.tsx`:
 * every method these pages can reach is listed; anything unmodelled is NAMED in
 * `todayPracticesUnexpectedCalls` and answered `{ ok: false }`. The four
 * database methods are a real in-memory store with the engine's own validation
 * rules (a select cell must be one of the column's options, a date cell must be
 * `YYYY-MM-DD`), so "the tick wrote a valid row" is a claim about the shipped
 * write path, not about a stub's bookkeeping.
 *
 * FIXTURE DATES ARE THE RUN'S OWN TODAY:
 *   - one practice row is dated TODAY, for the habit whose box must start
 *     checked (`Walk the dog`);
 *   - one is dated YESTERDAY, for a habit that must start unchecked
 *     (`Meditate`) — yesterday's row is history, not today's tick;
 *   - one is dated TOMORROW, for the same `Meditate` — the "counts on its date,
 *     not before" control: a row written ahead must not tick today's box and
 *     must survive today's untick.
 *   - one active habit is WEEKLY (`Write`), so the card's daily-then-weekly order
 *     is falsifiable from the DOM;
 *   - one habit is PAUSED (`Cold plunge`), so "active only" is falsifiable too.
 *
 * The two databases are in the `health` area, as they are in the operator's
 * vault, and carry column ids that are NOT the vault's — the card must recognise
 * them by column names and types, never by an id.
 *
 * Mounts, all on the same page:
 *   - no query            the Overview board (`areaSlug` null), unlocked
 *   - `?lens=health`      the Health board, so `dbList` is asked for "health"
 *   - `?locked=1`         a locked board: no checkbox at all
 *   - `?db=none`          no databases in the area: one soft line
 *   - `?habits=inactive`  no ACTIVE habit: one soft line
 *   - `?write=refuse`     the write answers a refusal: an error line on the card
 *   - `?write=slow`       the write is held 600ms, for the double-press claim
 *
 * Everything the driver compares against is published on
 * `window.todayPracticesExpectations`, computed from the same today — the driver
 * never hardcodes a date.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom";
import { todayLocalIso } from "@lifequest/vault-core/pure";
import type {
  DatabaseColumn,
  DatabaseListEntry,
  DatabaseMeta,
  DatabaseRow,
  Pin,
  VaultSnapshot,
} from "@lifequest/vault-core";
import HomePage from "@/pages/HomePage";
import { VaultProvider } from "@/state/VaultProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { applyAppSkin } from "./apply-app-skin";
import "@/styles/global.css";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Result<T> => ({ ok: true, value });

/** The refusal every failed write answers with under `?write=refuse`. */
const WRITE_ERROR = "The vault refused this write (harness).";

const params = new URLSearchParams(window.location.search);
const lens = params.get("lens") === "health" ? "health" : null;
const lockedBoard = params.get("locked") === "1";
const noDatabases = params.get("db") === "none";
const allInactive = params.get("habits") === "inactive";
const refuseWrites = params.get("write") === "refuse";
const slowWrites = params.get("write") === "slow";

const skinName = applyAppSkin("dark");

/** The run's local day: every fixture date is derived from this, never fixed. */
const TODAY = todayLocalIso();
const addDays = (iso: string, days: number): string => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const YESTERDAY = addDays(TODAY, -1);
const TOMORROW = addDays(TODAY, 1);

/** The Habits database's own columns — ids deliberately unlike the vault's. */
const HC = {
  habit: "c-h-name",
  frequency: "c-h-freq",
  target: "c-h-target",
  unit: "c-h-unit",
  active: "c-h-active",
  lastDone: "c-h-last",
  notes: "c-h-notes",
} as const;

/** The Daily practices database's own columns. */
const LC = {
  date: "c-l-date",
  practice: "c-l-practice",
  kind: "c-l-kind",
  minutes: "c-l-minutes",
  effect: "c-l-effect",
  notes: "c-l-notes",
} as const;

const HABITS_DB_ID = "db-habits-fixture";
const LOG_DB_ID = "db-practices-fixture";

const HABITS_DB: DatabaseMeta = {
  id: HABITS_DB_ID,
  name: "Habits",
  sotMode: "local-only",
  adapter: null,
  columns: [
    { id: HC.habit, name: "habit", type: "text" },
    {
      id: HC.frequency,
      name: "frequency",
      type: "select",
      options: ["daily", "weekly", "monthly"],
    },
    { id: HC.target, name: "target", type: "number" },
    { id: HC.unit, name: "unit", type: "text" },
    { id: HC.active, name: "active", type: "checkbox" },
    { id: HC.lastDone, name: "last_done", type: "date" },
    { id: HC.notes, name: "notes", type: "text" },
  ],
  createdAt: "2020-06-15T12:00:00.000Z",
  updatedAt: "2020-06-15T12:00:00.000Z",
};

const LOG_DB: DatabaseMeta = {
  id: LOG_DB_ID,
  name: "Daily practices",
  sotMode: "local-only",
  adapter: null,
  columns: [
    { id: LC.date, name: "date", type: "date" },
    { id: LC.practice, name: "practice", type: "text" },
    {
      id: LC.kind,
      name: "kind",
      type: "select",
      options: ["chore", "garden", "walk", "stretching", "movement", "sunlight", "other"],
    },
    { id: LC.minutes, name: "minutes", type: "number" },
    { id: LC.effect, name: "effect_on_back", type: "text" },
    { id: LC.notes, name: "notes", type: "text" },
  ],
  createdAt: "2020-06-15T12:00:00.000Z",
  updatedAt: "2020-06-15T12:00:00.000Z",
};

type Row = { id: string; cells: Record<string, unknown> };

const habitRows: Row[] = [
  {
    id: "h-walk",
    cells: {
      [HC.habit]: "Walk the dog",
      [HC.frequency]: "daily",
      [HC.target]: 20,
      [HC.unit]: "min",
      [HC.active]: true,
    },
  },
  {
    id: "h-meditate",
    cells: {
      [HC.habit]: "Meditate",
      [HC.frequency]: "daily",
      [HC.target]: 10,
      [HC.unit]: "min",
      [HC.active]: true,
    },
  },
  {
    id: "h-write",
    cells: {
      [HC.habit]: "Write",
      [HC.frequency]: "weekly",
      [HC.target]: 5,
      [HC.unit]: "days",
      [HC.active]: true,
    },
  },
  {
    id: "h-plunge",
    cells: {
      [HC.habit]: "Cold plunge",
      [HC.frequency]: "daily",
      [HC.target]: 1,
      [HC.unit]: "session",
      [HC.active]: false,
    },
  },
];

const practiceRows: Row[] = [
  {
    id: "p-walk-today",
    cells: {
      [LC.date]: TODAY,
      [LC.practice]: "Walk the dog",
      [LC.kind]: "walk",
      [LC.minutes]: 25,
    },
  },
  {
    id: "p-meditate-yesterday",
    cells: {
      [LC.date]: YESTERDAY,
      [LC.practice]: "Meditate",
      [LC.kind]: "other",
      [LC.minutes]: 10,
    },
  },
  {
    id: "p-meditate-tomorrow",
    cells: {
      [LC.date]: TOMORROW,
      [LC.practice]: "Meditate",
      [LC.kind]: "other",
      [LC.minutes]: 10,
    },
  },
];

/** `?habits=inactive` pauses every definition: the card must say so, not blank. */
if (allInactive) {
  for (const row of habitRows) row.cells[HC.active] = false;
}

const databases: DatabaseMeta[] = noDatabases ? [] : [HABITS_DB, LOG_DB];

const dbRows = new Map<string, Row[]>([
  [HABITS_DB_ID, habitRows],
  [LOG_DB_ID, practiceRows],
]);

let nextId = 1;

/** The expected shipped screen, computed once from the fixture and today. */
const EXPECTATIONS = (() => {
  const active = habitRows.filter((row) => row.cells[HC.active] === true);
  const key = (value: unknown): string =>
    typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en") : "";
  const doneToday = new Map<string, string>();
  for (const row of practiceRows) {
    if (row.cells[LC.date] !== TODAY) continue;
    const practice = key(row.cells[LC.practice]);
    if (!doneToday.has(practice) || row.id < doneToday.get(practice)!) {
      doneToday.set(practice, row.id);
    }
  }
  const rank = (frequency: string): number =>
    frequency === "daily" ? 0 : frequency === "weekly" ? 1 : 2;
  const rows = active
    .map((row) => {
      const habit = String(row.cells[HC.habit] ?? "").trim();
      const frequency = String(row.cells[HC.frequency] ?? "").trim();
      const target = [row.cells[HC.target], row.cells[HC.unit]]
        .filter((part) => part !== undefined && part !== null && String(part).trim() !== "")
        .map((part) => String(part).trim())
        .join(" ");
      return {
        habitId: row.id,
        habit,
        frequency,
        target,
        doneToday: doneToday.has(key(habit)),
        practiceRowId: doneToday.get(key(habit)) ?? null,
      };
    })
    .sort(
      (a, b) =>
        rank(a.frequency) - rank(b.frequency) ||
        a.habit.localeCompare(b.habit, "en", { sensitivity: "base" }) ||
        a.habitId.localeCompare(b.habitId),
    );

  return {
    today: TODAY,
    yesterday: YESTERDAY,
    tomorrow: TOMORROW,
    lens,
    locked: lockedBoard,
    noDatabases,
    allInactive,
    refuseWrites,
    slowWrites,
    writeError: WRITE_ERROR,
    databases: {
      habitsId: HABITS_DB_ID,
      habitsName: HABITS_DB.name,
      logId: LOG_DB_ID,
      logName: LOG_DB.name,
      areaSlug: "health",
    },
    // The column ids the fixture stores cells under, so the driver can read the
    // in-memory store without hardcoding another copy of them.
    habitsColumns: HC,
    logColumns: LC,
    card: {
      title: "Today’s practices",
      count: rows.length,
      rows,
      // The hidden definition, published so the driver can query its absence by
      // id instead of trusting a scan of the drawn rows.
      paused: { habitId: "h-plunge", habit: "Cold plunge" },
      // The two habits the driver presses, and what a tick must write.
      checkable: {
        habitId: "h-walk",
        habit: "Walk the dog",
        kind: "walk",
        target: "20 min",
      },
      otherKind: { habitId: "h-meditate", habit: "Meditate", kind: "other" },
    },
    // The pre-mount log, so the driver can compare before/after by identity.
    log: practiceRows.map((row) => ({
      id: row.id,
      date: String(row.cells[LC.date] ?? ""),
      practice: String(row.cells[LC.practice] ?? ""),
      kind: String(row.cells[LC.kind] ?? ""),
    })),
  };
})();

/** The immutable shell of the snapshot; the board is the fixture. */
function snapshot(): VaultSnapshot {
  return {
    rootPath: "/harness/lifequest",
    lifequest: {
      schemaVersion: 1,
      id: "harness-practices",
      name: "Harness",
      createdAt: "2020-06-15T12:00:00.000Z",
    },
    settings: {
      hermesBaseUrl: "http://localhost:8642",
      theme: "dark",
      weekStartDay: "monday",
      autoApproveInserts: [],
      chatQuestions: [],
      decisionInbox: { autoOpen: false, autoClose: false },
      reviewAvailability: {
        day: "open",
        week: "open",
        month: "open",
        quarter: "open",
        year: "open",
      },
      agentScopes: [],
    },
    domains: [
      {
        slug: "health",
        meta: {
          name: "Health",
          sortOrder: 1,
          unlockedAt: "2020-06-15T12:00:00.000Z",
          archivedAt: null,
        },
        documents: {},
      },
    ] as VaultSnapshot["domains"],
    agents: [],
    decisions: [],
    log: [],
    map: {
      dayTypes: [],
      defaultWeek: { dayTypeByWeekday: [null, null, null, null, null, null, null], weeklyItems: [] },
      years: [],
      tasks: [],
      recurring: [],
      dismissedRecurring: {},
      liveDays: {},
      aboutMe: "",
    },
    mapError: null,
    goals: [],
    goalsError: null,
    reviews: [],
    planning: [],
    weeklyFileCount: 0,
    onboarding: {
      status: "completed",
      startedAt: "2020-06-15T12:00:00.000Z",
      completedAt: "2020-06-15T12:00:00.000Z",
      unlockedAreas: ["health"],
    },
    onboardingProposal: null,
  } as unknown as VaultSnapshot;
}

/** One database as `dbList` returns it: the meta plus its area. */
function databaseEntry(database: DatabaseMeta): DatabaseListEntry {
  return { domainSlug: "health", database };
}

/** The same validation the write funnel applies, so a bad cell fails the rig. */
function validate(db: DatabaseMeta, cells: Record<string, unknown>): string | null {
  const byId = new Map(db.columns.map((column) => [column.id, column]));
  for (const [id, value] of Object.entries(cells)) {
    const column: DatabaseColumn | undefined = byId.get(id);
    if (!column) return `Unknown column id in cells: ${id}`;
    if (value === undefined || value === null) continue;
    if (column.type === "text" && typeof value !== "string") {
      return `Column ${column.name} expects string`;
    }
    if (column.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
      return `Column ${column.name} expects finite number`;
    }
    if (column.type === "date" && (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))) {
      return `Column ${column.name} expects YYYY-MM-DD`;
    }
    if (column.type === "select" && (typeof value !== "string" || !column.options?.includes(value))) {
      return `Column ${column.name} value not in options`;
    }
    if (column.type === "checkbox" && typeof value !== "boolean") {
      return `Column ${column.name} expects a boolean`;
    }
  }
  return null;
}

type Write = {
  method: "dbUpsertRow" | "dbDeleteRow";
  domainSlug: string;
  dbId: string;
  input?: { id?: string; cells: Record<string, unknown> };
  rowId?: string;
};

const writes: Write[] = [];
const dbListCalls: Array<string | null> = [];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type HarnessWindow = Window & {
  todayPracticesReady?: boolean;
  /** Changes on every document load: the driver proves "no reload" with it. */
  todayPracticesMountStamp?: string;
  todayPracticesSkin?: string;
  todayPracticesCalls?: string[];
  todayPracticesUnexpectedCalls?: string[];
  todayPracticesExpectations?: typeof EXPECTATIONS;
  todayPracticesWrites?: Write[];
  todayPracticesDbListCalls?: Array<string | null>;
  todayPracticesState?: () => {
    habits: Row[];
    log: Row[];
    writes: Write[];
    dbListCalls: Array<string | null>;
  };
};

const harness = window as HarnessWindow;
harness.todayPracticesCalls = [];
harness.todayPracticesUnexpectedCalls = [];
harness.todayPracticesExpectations = EXPECTATIONS;
harness.todayPracticesWrites = writes;
harness.todayPracticesDbListCalls = dbListCalls;
harness.todayPracticesState = () => ({
  habits: structuredClone(habitRows),
  log: structuredClone(practiceRows),
  writes: structuredClone(writes),
  dbListCalls: [...dbListCalls],
});

const stubs: Record<string, (...args: unknown[]) => unknown> = {
  // Every read answer below is a FRESH object, like the real IPC bridge: the
  // page compares snapshots by identity, so a stable object would make a refresh
  // that changed the store look like a no-op.
  vaultGetSnapshot: async () => ok(snapshot()),
  vaultListRecent: async () => [],
  domainGetActive: async () => lens,
  domainSetActive: async () => ok(lens),
  onVaultFileChanged: () => () => undefined,
  onVaultDataChanged: () => () => undefined,
  decisionList: async () => ok([]),
  logList: async () => ok([]),
  // The one pinned card this rig judges.
  pinsList: async () =>
    ok({
      pins: [{ id: "sys:today-practices", kind: "system", system: "today-practices" }] as Pin[],
      locked: lockedBoard,
    }),
  pageList: async () => ok([]),
  viewList: async () => ok([]),
  kitList: async () => ok([]),
  goalsApply: async () => ok({}),
  briefGet: async () => ({ ok: false, error: "no companion brief in this harness" }),
  briefDismiss: async () => ok(true),
  deadlineGetDismissed: async () => ok(false),
  deadlineMaybeNotify: async () => ok(null),
  deadlineDismiss: async () => ok(true),
  projectsList: async () => ok({ records: [] }),
  companionSessionCreate: async () => ({ ok: false, error: "no chats in this harness" }),
  hermesChatTools: async () => ok({ content: "", toolCalls: [] }),
  dbList: async (domainSlug: unknown) => {
    dbListCalls.push(typeof domainSlug === "string" ? domainSlug : null);
    return ok(databases.map(databaseEntry));
  },
  dbListRows: async (_domainSlug: unknown, dbId: unknown) => {
    const rows = dbRows.get(String(dbId));
    if (!rows) return { ok: false, error: `Database not found: ${String(dbId)}` };
    return ok(
      rows.map(
        (row): DatabaseRow => ({
          id: row.id,
          databaseId: String(dbId),
          domainSlug: "health",
          createdAt: "2020-06-15T12:00:00.000Z",
          updatedAt: "2020-06-15T12:00:00.000Z",
          cells: structuredClone(row.cells),
        }),
      ),
    );
  },
  dbGetRow: async (_domainSlug: unknown, dbId: unknown, rowId: unknown) => {
    const rows = dbRows.get(String(dbId));
    const row = rows?.find((entry) => entry.id === String(rowId));
    if (!row) return { ok: false, error: `Row not found: ${String(rowId)}` };
    return ok({
      id: row.id,
      databaseId: String(dbId),
      domainSlug: "health",
      createdAt: "2020-06-15T12:00:00.000Z",
      updatedAt: "2020-06-15T12:00:00.000Z",
      cells: structuredClone(row.cells),
    } satisfies DatabaseRow);
  },
  dbUpsertRow: async (
    domainSlug: unknown,
    dbId: unknown,
    input: unknown,
  ) => {
    const typed = input as { id?: string; cells: Record<string, unknown> };
    writes.push({
      method: "dbUpsertRow",
      domainSlug: String(domainSlug),
      dbId: String(dbId),
      input: typed,
    });
    if (slowWrites) await sleep(600);
    if (refuseWrites) return { ok: false, error: WRITE_ERROR };
    const db = databases.find((entry) => entry.id === String(dbId));
    if (!db) return { ok: false, error: `Database not found: ${String(dbId)}` };
    const invalid = validate(db, typed.cells);
    if (invalid) return { ok: false, error: invalid };
    const rows = dbRows.get(db.id);
    if (!rows) return { ok: false, error: `Database not found: ${db.id}` };
    const id = typed.id ?? `new-row-${nextId++}`;
    const existing = rows.find((row) => row.id === id);
    if (existing) {
      existing.cells = structuredClone(typed.cells);
    } else {
      rows.push({ id, cells: structuredClone(typed.cells) });
    }
    return ok({
      id,
      databaseId: db.id,
      domainSlug: "health",
      createdAt: "2020-06-15T12:00:00.000Z",
      updatedAt: new Date().toISOString(),
      cells: structuredClone(typed.cells),
    } satisfies DatabaseRow);
  },
  dbDeleteRow: async (domainSlug: unknown, dbId: unknown, rowId: unknown) => {
    writes.push({
      method: "dbDeleteRow",
      domainSlug: String(domainSlug),
      dbId: String(dbId),
      rowId: String(rowId),
    });
    if (slowWrites) await sleep(600);
    if (refuseWrites) return { ok: false, error: WRITE_ERROR };
    const rows = dbRows.get(String(dbId));
    if (!rows) return { ok: false, error: `Database not found: ${String(dbId)}` };
    const index = rows.findIndex((row) => row.id === String(rowId));
    if (index < 0) return { ok: false, error: `Row not found: ${String(rowId)}` };
    rows.splice(index, 1);
    return ok({ id: String(rowId) });
  },
};

(window as unknown as { lifequest: object }).lifequest = new Proxy(stubs, {
  get(target, prop) {
    if (typeof prop !== "string") return undefined;
    const found = target[prop];
    if (found) {
      return (...args: unknown[]) => {
        harness.todayPracticesCalls!.push(prop);
        return found(...args);
      };
    }
    return (..._args: unknown[]) => {
      harness.todayPracticesUnexpectedCalls!.push(prop);
      return Promise.resolve({ ok: false, error: `unexpected bridge call: ${prop}` });
    };
  },
});

function Harness() {
  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      {/* The shell's own page scroller and padding, so the card is measured in
          the scrollport the operator's sheet gives it. */}
      <div className="shell__content">
        <MemoryRouter initialEntries={["/home"]}>
          <VaultProvider>
            <ChatDockProvider>
              <Routes>
                <Route path="/home" element={<HomePage />} />
                <Route path="*" element={<Navigate to="/home" replace />} />
              </Routes>
            </ChatDockProvider>
          </VaultProvider>
        </MemoryRouter>
      </div>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);

harness.todayPracticesReady = true;
harness.todayPracticesSkin = skinName;
harness.todayPracticesMountStamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
