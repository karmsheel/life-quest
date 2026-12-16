/**
 * E2E harness for the opened database's sheet (`/data/:slug/:dbId`), driven by
 * `database-detail.electron.mjs`.
 *
 * The real shell, the real `DatabasePage` and the real stylesheet render here, so
 * what the driver reads and photographs is what the operator gets. Only the IPC
 * bridge is stubbed, and it is a *recording* stub: every method the page may call
 * is modelled, anything else answers `{ ok: false }` and is named in
 * `databaseDetailUnexpectedCalls`, so a page that grows a dependency this rig does
 * not model fails the run loudly rather than passing on a silent stub.
 *
 * `?case=` picks the database the page opens:
 *
 *   - default (no case) — a linked database (`adapter` set, `linked-canonical`):
 *     the `Linked` badge, `Sync`, and `Link & sync` opening on the linked summary.
 *   - `?case=local` — a local database: no badge, no `Sync`, and `Link & sync`
 *     opening on the adapter form, which is the form that used to sit on the page.
 *   - `?case=kit` — a `finance:` database, whose badge is `Kit`.
 *   - `?case=empty` — zero columns, which is the sheet's own empty state.
 *   - `?case=many` — 60 rows, enough to run past the pane so the sheet has to
 *     reach the page's bottom edge and scroll its rows inside the card.
 *
 * ── How this can fail (written before the assertions) ─────────────────────────
 *
 *  1. The page is still an admin screen: the adapter or column form is on it at
 *     rest, or Row 1 sits under a wall of panels.
 *  2. The header loses continuity: no breadcrumb, no glyph, no badge, no
 *     `rows · cols`, or the actions are not the four the design names.
 *  3. `Local` is worn as a badge, or `Linked`/`Kit` never appears.
 *  4. Typing in a cell writes on every keystroke (the old behaviour) instead of
 *     once, on Enter or blur, and only when the value changed — or Escape saves.
 *  5. A `select` cell cannot be changed where it is read: no pill, no dropdown,
 *     or a change that never reaches the vault.
 *  6. A checkbox takes two clicks, or a number is left-aligned in proportional
 *     type, or a date is not monospace.
 *  7. The delete key is a permanent red column instead of a hover, or it does not
 *     delete.
 *  8. Search or sort is missing, or sort does not cycle asc/desc/none.
 *  9. `+ New row` does not append, or does not put the caret in the new row.
 * 10. `+ Column` adds a column from the page instead of a dialog, or the dialog
 *     adds nothing.
 * 11. The ingest section draws when nothing is staged.
 * 12. A bridge call this rig does not model, or a console error, passes unnoticed.
 *
 * ── How to read this file ────────────────────────────────────────────────────
 *
 * `COLUMNS`/`FIXTURE_ROWS` are the data; `state` is what the stub serves and what
 * a modelled write replaces, so the page after a write reads what main would have
 * stored. The rest is the bridge, and then the very small harness surface the
 * driver reads.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type {
  DatabaseColumn,
  DatabaseListEntry,
  DatabaseMeta,
  DatabaseRow,
} from "@lifequest/vault-core";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import DatabasePage from "@/pages/DatabasePage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import "@/styles/global.css";

const skinName = applyAppSkin("dark");

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

/* ── the fixture database ──────────────────────────────────────────────────── */

const SLUG = "financial";
const DB_ID = "db:transactions";

const CASE = new URLSearchParams(window.location.search).get("case") ?? "linked";

const COLUMNS: DatabaseColumn[] = [
  { id: "date", name: "Date", type: "date" },
  { id: "payee", name: "Payee", type: "text" },
  { id: "amount", name: "Amount", type: "number" },
  { id: "status", name: "Status", type: "select", options: ["done", "pending", "blocked"] },
  { id: "billable", name: "Billable", type: "checkbox" },
  { id: "receipt", name: "Receipt", type: "file" },
  { id: "project", name: "Project", type: "relation", relationDatabaseId: "db:projects" },
];

const RECEIPT = "domains/financial/data/files/2026/12/receipt.png";

function row(
  id: string,
  cells: Record<string, unknown>,
): DatabaseRow {
  return {
    id,
    databaseId: DB_ID,
    domainSlug: SLUG,
    cells,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

/**
 * Five rows: a filled one, one whose receipt is empty, one whose status is
 * blocked, one with a payee long enough to need the ellipsis, and one with no
 * cells at all (the empty row an operator adds and fills).
 */
const FIXTURE_ROWS: DatabaseRow[] = [
  row("r1", {
    date: "2026-12-01",
    payee: "Notion",
    amount: -144,
    status: "done",
    billable: true,
    receipt: RECEIPT,
    project: "Rig",
  }),
  row("r2", {
    date: "2026-12-03",
    payee: "Figma",
    amount: -180,
    status: "pending",
    billable: false,
    project: "Rig",
  }),
  row("r3", {
    date: "2026-12-07",
    payee: "Grocer",
    amount: -42.5,
    status: "blocked",
    billable: true,
  }),
  row("r4", {
    date: "2026-12-09",
    payee: "A payee name long enough that the cell has to truncate it with an ellipsis",
    amount: 1200,
    status: "done",
    billable: false,
  }),
  row("r5", {}),
];

/**
 * The tall case: sixty rows cycling through the five fixtures, so the sheet is
 * taller than any window and has to stop at the page's bottom edge with a
 * scroll box for the rest.
 */
const NEXT_FIXTURE_ROWS: DatabaseRow[] =
  CASE === "many"
    ? Array.from({ length: 60 }, (_, index) => {
        const source = FIXTURE_ROWS[index % FIXTURE_ROWS.length]!;
        return row(`many-${index + 1}`, { ...source.cells });
      })
    : FIXTURE_ROWS;

function baseMeta(): DatabaseMeta {
  const local = CASE === "local";
  const empty = CASE === "empty";
  return {
    id: CASE === "kit" ? "finance:transactions" : DB_ID,
    name: "Transactions",
    icon: null,
    sotMode: local ? "local-only" : "linked-canonical",
    adapter: local
      ? null
      : {
          kind: "google-sheet",
          bindingId: "sheet-rig-1",
          mappingId: null,
          lastSyncedAt: "2026-12-10T09:00:00.000Z",
        },
    columns: empty ? [] : COLUMNS.map((column) => ({ ...column })),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

/** What the stub serves: a modelled write replaces these, as main would. */
const state = {
  meta: baseMeta(),
  rows: (CASE === "empty" ? [] : NEXT_FIXTURE_ROWS).map((entry) => ({
    ...entry,
    cells: { ...entry.cells },
  })),
  nextColumn: 1,
  nextRow: 6,
};

function copyMeta(): DatabaseMeta {
  return { ...state.meta, columns: state.meta.columns.map((column) => ({ ...column })) };
}

function copyRows(): DatabaseRow[] {
  return state.rows.map((entry) => ({ ...entry, cells: { ...entry.cells } }));
}

/* ── the vault snapshot the shell draws ────────────────────────────────────── */

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "database-detail-rig-vault",
    name: "Database Detail Rig",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
  },
  domains: [
    {
      slug: SLUG,
      meta: {
        name: "Finance",
        description: null,
        color: null,
        sortOrder: 1,
        archivedAt: null,
        unlockedAt: "2026-02-01T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      documents: {},
    },
  ],
  agents: [],
  decisions: [],
  log: [],
  map: null,
  mapError: null,
  goals: [],
  goalsError: null,
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
};

const SESSION = {
  id: "database-detail-rig-session",
  title: "Harness",
  preview: null,
  lastActive: 1_700_000_000,
  pinned: false,
  archived: false,
  model: null,
  source: "desktop",
};

/* ── the harness surface the driver reads ──────────────────────────────────── */

type WriteCall = {
  kind: "upsert" | "delete" | "addColumn" | "setIcon" | "link" | "unlink" | "sync";
  id: string | null;
  cells?: Record<string, unknown>;
  name?: string;
  icon?: string | null;
};

type HarnessWindow = Window & {
  databaseDetailReady?: Promise<void>;
  databaseDetailCase?: string;
  databaseDetailSkin?: string;
  databaseDetailLocation?: string;
  databaseDetailCalls?: string[];
  databaseDetailUnexpectedCalls?: string[];
  databaseDetailLoads?: number;
  databaseDetailWrites?: WriteCall[];
  databaseDetailRowsServed?: number;
};

const harness = window as HarnessWindow;
harness.databaseDetailCase = CASE;
harness.databaseDetailSkin = skinName;
harness.databaseDetailCalls = [];
harness.databaseDetailUnexpectedCalls = [];
harness.databaseDetailLoads = 0;
harness.databaseDetailRowsServed = 0;
harness.databaseDetailWrites = [];

function record(call: string) {
  harness.databaseDetailCalls?.push(call);
}

const dataChangeListeners = new Set<(revision: number) => void>();

function announceDataChanged(): void {
  for (const listener of [...dataChangeListeners]) {
    try {
      listener(Date.now());
    } catch {
      // A listener's failure is its own; the change it heard about still landed.
    }
  }
}

/* ── the bridge: every method the page is allowed to reach ──────────────────── */

/** A 1×1 PNG: what main's `db:fileThumb` hands back, small enough to inline. */
const TINY_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

const bridge: Record<string, unknown> = {
  sessionJournalRead: () => fail("Session journal not found"),
  sessionJournalAppend: () => ok({ headerWritten: true }),
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: (cb: (revision: number) => void) => {
    dataChangeListeners.add(cb);
    return () => {
      dataChangeListeners.delete(cb);
    };
  },
  domainGetActive: () => ok(null),
  domainSetActive: () => ok(null),
  receiptReady: () => Promise.resolve({ ok: true as const, value: false }),
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  onThemesChanged: () => () => {},
  companionSessionsList: () => ok([SESSION]),
  companionSessionCreate: () => ok(SESSION),
  companionSessionMessages: () => ok([]),
  companionModelOptions: () =>
    ok({ providers: [], current: { model: "harness", provider: "harness" } }),
  pinsList: () => ok({ pins: [], locked: false }),
  decisionList: () => ok([]),
  onCompanionStream: () => () => {},
  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },

  /* ── the DatabasePage's own reads and writes ─────────────────────────────── */

  dbGet: () => {
    record("dbGet");
    harness.databaseDetailLoads = (harness.databaseDetailLoads ?? 0) + 1;
    return Promise.resolve(ok(copyMeta()));
  },
  dbListRows: () => {
    record("dbListRows");
    harness.databaseDetailRowsServed = state.rows.length;
    return Promise.resolve(ok(copyRows()));
  },
  dbList: () => {
    record("dbList");
    const entry: DatabaseListEntry = { domainSlug: SLUG, database: copyMeta() };
    return Promise.resolve(ok([entry]));
  },
  ingestListBatches: () => {
    record("ingestListBatches");
    // Nothing staged: the section must not be drawn at all.
    return Promise.resolve(ok([]));
  },
  dbListConflicts: () => {
    record("dbListConflicts");
    return Promise.resolve(ok([]));
  },
  dbFileThumb: (_slug: string, relPath: string) => {
    record(`dbFileThumb:${relPath}`);
    return Promise.resolve(ok({ bytes: TINY_PNG, mime: "image/png" }));
  },
  dbFileSave: (_slug: string, input: { name: string }) => {
    record(`dbFileSave:${input.name}`);
    return Promise.resolve(ok({ relPath: `domains/${SLUG}/data/files/${input.name}`, fileId: "f1" }));
  },
  dbUpsertRow: (slug: string, dbId: string, input: { id?: string; cells: Record<string, unknown> }) => {
    record(`dbUpsertRow:${slug}:${dbId}:${input.id ?? "new"}`);
    harness.databaseDetailWrites?.push({
      kind: "upsert",
      id: input.id ?? null,
      cells: { ...input.cells },
    });
    const existing = input.id ? state.rows.find((entry) => entry.id === input.id) : undefined;
    if (existing) {
      existing.cells = { ...existing.cells, ...input.cells };
      existing.updatedAt = "2026-12-12T00:00:00.000Z";
      announceDataChanged();
      return Promise.resolve(ok({ ...existing, cells: { ...existing.cells } }));
    }
    const created: DatabaseRow = {
      id: input.id ?? `r${state.nextRow}`,
      databaseId: state.meta.id,
      domainSlug: SLUG,
      cells: { ...input.cells },
      createdAt: "2026-12-12T00:00:00.000Z",
      updatedAt: "2026-12-12T00:00:00.000Z",
    };
    state.nextRow += 1;
    state.rows = [...state.rows, created];
    announceDataChanged();
    return Promise.resolve(ok({ ...created }));
  },
  dbDeleteRow: (_slug: string, _dbId: string, rowId: string) => {
    record(`dbDeleteRow:${rowId}`);
    harness.databaseDetailWrites?.push({ kind: "delete", id: rowId });
    state.rows = state.rows.filter((entry) => entry.id !== rowId);
    announceDataChanged();
    return Promise.resolve(ok({ id: rowId }));
  },
  dbAddColumn: (_slug: string, _dbId: string, input: { name: string; type: string; options?: string[] }) => {
    record(`dbAddColumn:${input.name}:${input.type}`);
    harness.databaseDetailWrites?.push({ kind: "addColumn", id: null, name: input.name });
    state.meta.columns = [
      ...state.meta.columns,
      {
        id: `col-${state.nextColumn}`,
        name: input.name,
        type: input.type as DatabaseColumn["type"],
        ...(input.options ? { options: input.options } : {}),
      },
    ];
    state.nextColumn += 1;
    announceDataChanged();
    return Promise.resolve(ok(copyMeta()));
  },
  dbSetIcon: (_slug: string, _dbId: string, icon: string | null) => {
    record(`dbSetIcon:${icon ?? "auto"}`);
    harness.databaseDetailWrites?.push({ kind: "setIcon", id: null, icon });
    state.meta.icon = icon;
    announceDataChanged();
    return Promise.resolve(ok(copyMeta()));
  },
  dbLinkAdapter: (_slug: string, _dbId: string, input: { kind: string; bindingId?: string; sotMode: string }) => {
    record(`dbLinkAdapter:${input.kind}`);
    harness.databaseDetailWrites?.push({ kind: "link", id: null, name: input.kind });
    state.meta.adapter = {
      kind: input.kind as "google-sheet" | "notion" | "url",
      bindingId: input.bindingId ?? "",
      mappingId: null,
      lastSyncedAt: null,
    };
    state.meta.sotMode = input.sotMode as DatabaseMeta["sotMode"];
    announceDataChanged();
    return Promise.resolve(ok(copyMeta()));
  },
  dbUnlinkAdapter: () => {
    record("dbUnlinkAdapter");
    harness.databaseDetailWrites?.push({ kind: "unlink", id: null });
    state.meta.adapter = null;
    state.meta.sotMode = "local-only";
    announceDataChanged();
    return Promise.resolve(ok(copyMeta()));
  },
  dbSync: () => {
    record("dbSync");
    harness.databaseDetailWrites?.push({ kind: "sync", id: null });
    if (state.meta.adapter) state.meta.adapter.lastSyncedAt = "2026-12-13T00:00:00.000Z";
    announceDataChanged();
    return Promise.resolve(ok({ conflicts: [] }));
  },
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return (...args: unknown[]) => {
      const name = String(prop);
      harness.databaseDetailUnexpectedCalls?.push(name);
      void args;
      return Promise.resolve(fail(`unmodelled bridge call: ${name}`));
    };
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

/* ── routing: the real page, entered at its own address ────────────────────── */

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from database-detail.html");

function RouterControl() {
  const location = useLocation();
  useEffect(() => {
    harness.databaseDetailLocation = `${location.pathname}${location.search}`;
  }, [location.pathname, location.search]);
  return null;
}

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={[`/data/${SLUG}/${state.meta.id}`]}>
      <RouterControl />
      <ThemeProvider>
        <VaultProvider>
          <LiveDataProvider>
            <ChatDockProvider>
              <NavDockProvider>
                <div className="app-root">
                  <WindowTitleBar />
                  <div className="app-root__body">
                    <Routes>
                      <Route element={<AppShell />}>
                        <Route
                          path="/home"
                          element={
                            <div className="stub-page">
                              <h1 className="stub-page__title">Dashboard</h1>
                            </div>
                          }
                        />
                        <Route path="/data/:slug/:dbId" element={<DatabasePage />} />
                        <Route
                          path="/data"
                          element={
                            <div className="stub-page">
                              <h1 className="stub-page__title">Data</h1>
                            </div>
                          }
                        />
                      </Route>
                    </Routes>
                  </div>
                </div>
              </NavDockProvider>
            </ChatDockProvider>
          </LiveDataProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

/**
 * Ready means the shell AND the opened database committed, and it either drew the
 * sheet with rows (the fixture's five) or its own empty state (the `empty` case):
 * a page that has drawn its header but not yet filled the sheet would let the
 * first sample read zero rows as a search result.
 */
const waitForPage = () => {
  const rail = document.querySelector(".nav-rail");
  const page = document.querySelector(".database-page");
  const table = document.querySelector(".database-page table.db-sheet");
  const drawn = table
    ? table.querySelectorAll("tbody tr[data-row-id]").length > 0
    : Boolean(document.querySelector(".database-page .db-sheet__empty"));
  if (!rail || !page || !drawn) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);
harness.databaseDetailReady = ready;
