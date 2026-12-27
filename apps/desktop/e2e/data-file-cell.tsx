/**
 * E2E harness for a `file` database cell drawing its picture, driven by
 * `data-file-cell.electron.mjs`.
 *
 * The real shell, the real `DatabasePage` and the real stylesheet render here,
 * so what the driver reads is what the operator gets. Only the IPC bridge is
 * stubbed, and it is a recording stub: every method the page calls is modelled,
 * anything else answers `{ ok: false }` and is NAMED in
 * `dataFileCellUnexpectedCalls`.
 *
 * The database is a 24-row Photos table. Eighteen rows carry pictures, three
 * carry something a thumbnail must not draw, one cell is empty, and two sit far
 * enough down the table that they can only be read by scrolling. That mix is the
 * whole claim: thumbnails on the picture rows, the plain path on the rest, and
 * nothing read that the operator cannot see.
 *
 * ── How this can fail (written before the assertions) ─────────────────────────
 *
 *  1. The cell still draws only the path: no `<img>` on any row.
 *  2. The page reads every picture as it opens, so a 314-row table would read
 *     all 314 files: `dataFileCellThumbCalls` holds every picture path at once.
 *  3. The page never reads a picture below the fold: scrolling to the bottom
 *     requests nothing new, or a thumbnail never appears there.
 *  4. A path is read more than once: the same path appears twice in
 *     `dataFileCellThumbCalls`.
 *  5. The reads are unbounded: `dataFileCellMaxInflight` exceeds four.
 *  6. A missing file, a PDF or a throwing read paints a broken image, an empty
 *     box or an error banner instead of the plain path.
 *  7. An empty cell grows a path line or a picture it does not have.
 *  8. The thumbnail is not the 64px square the stylesheet promises.
 *  9. A bridge call this rig does not model, or a console error, passes
 *     unnoticed.
 *
 * ── How to read this file ────────────────────────────────────────────────────
 *
 * `ROWS` is the fixture. `bridge.dbFileThumb` is the door: it only knows three
 * answers (a small PNG, "missing", "not a picture") and it takes ~40 ms to give
 * one, which is what lets the driver observe reads overlapping.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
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

const SLUG = "health";
const DB_ID = "photos";

const COLUMNS: DatabaseColumn[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "shot", name: "Shot", type: "file" },
];

const META: DatabaseMeta = {
  id: DB_ID,
  name: "Photos",
  sotMode: "local-only",
  adapter: null,
  columns: COLUMNS,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const FOLDER = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A stored attachment path, exactly the shape `saveDatabaseFile` returns. */
const relPath = (n: number, name: string) => `domains/${SLUG}/data/files/${FOLDER(n)}/${name}`;

/** The fourteen rows a fresh open should draw a picture on. */
const PICTURE_ROWS = Array.from({ length: 18 }, (_, i) => i + 1);

/** The rows whose picture is not there, is not a picture, or cannot be read. */
const MISSING_PATH = relPath(40, "deleted.png");
const PDF_PATH = relPath(41, "statement.pdf");
const THROWS_PATH = relPath(42, "truncated.png");

/** Below the fold: only a scroll can bring these into view. */
const BELOW_FOLD = [23, 24];

type FixtureRow = { id: string; title: string; shot: unknown };

const ROWS: FixtureRow[] = [
  ...PICTURE_ROWS.map((n) => ({
    id: `photo-${n}`,
    title: `Shot ${n}`,
    shot: relPath(n, `shot-${n}.png`),
  })),
  { id: "photo-19", title: "Missing file", shot: MISSING_PATH },
  { id: "photo-20", title: "Statement", shot: PDF_PATH },
  { id: "photo-21", title: "No file yet", shot: null },
  { id: "photo-22", title: "Unreadable", shot: THROWS_PATH },
  ...BELOW_FOLD.map((n) => ({
    id: `photo-${n}`,
    title: `Shot ${n}`,
    shot: relPath(n, `shot-${n}.png`),
  })),
];

/** Every row that holds a picture the bridge can answer. */
const PICTURE_PATHS = ROWS.flatMap((row) =>
  typeof row.shot === "string" &&
  row.shot !== MISSING_PATH &&
  row.shot !== PDF_PATH &&
  row.shot !== THROWS_PATH
    ? [row.shot]
    : [],
);

const DB_ROWS: DatabaseRow[] = ROWS.map((row) => ({
  id: row.id,
  databaseId: DB_ID,
  domainSlug: SLUG,
  cells: { title: row.title, ...(row.shot ? { shot: row.shot } : {}) },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}));

/** The rows the page reads, mutated by `dbUpsertRow` so a cleared cell stays cleared. */
let currentRows: DatabaseRow[] = DB_ROWS.map((row) => ({
  ...row,
  cells: { ...row.cells },
}));

/* ── the bytes the bridge answers with ─────────────────────────────────────── */

/**
 * A real PNG per picture, drawn here rather than checked in: a blob URL is only
 * a thumbnail if the bytes decode, so the driver asserts `naturalWidth`, and the
 * picture has a number on it so the artifact shows which row is which.
 */
const THUMBS = new Map<string, Uint8Array>();

function thumbPng(index: number): Uint8Array {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("a 2d canvas is required to build the fixture pictures");
  const palette = ["#c2542f", "#2f6ac2", "#3f8f4a", "#a8601f", "#6b3fa0", "#b02f52"];
  ctx.fillStyle = palette[index % palette.length]!;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = "bold 44px sans-serif";
  ctx.fillText(String(index), 30, 52);
  const base64 = canvas.toDataURL("image/png").split(",")[1] ?? "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

PICTURE_PATHS.forEach((stored, index) => THUMBS.set(stored, thumbPng(index + 1)));

/* ── the vault snapshot the shell draws ────────────────────────────────────── */

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "data-file-cell-rig-vault",
    name: "Data File Cell Rig",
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
        name: "Health",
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
  id: "data-file-cell-rig-session",
  title: "Harness",
  preview: null,
  lastActive: 1_700_000_000,
  pinned: false,
  archived: false,
  model: null,
  source: "desktop",
};

/* ── the harness surface the driver reads ──────────────────────────────────── */

type HarnessWindow = Window & {
  dataFileCellReady?: Promise<void>;
  dataFileCellSkin?: string;
  /** Every `dbFileThumb` the page asked for, in order. */
  dataFileCellThumbCalls?: string[];
  /** The most reads that were open at one moment. */
  dataFileCellMaxInflight?: number;
  /** Every `dbUpsertRow` the page sent, so the clear claim can read the cells. */
  dataFileCellUpserts?: Array<{ id?: string; cells: Record<string, unknown> }>;
  dataFileCellUnexpectedCalls?: string[];
  dataFileCellExpected?: {
    rows: number;
    pictureRows: string[];
    belowFoldRows: string[];
    missingPath: string;
    pdfPath: string;
    throwsPath: string;
  };
};

const harness = window as HarnessWindow;
harness.dataFileCellThumbCalls = [];
harness.dataFileCellMaxInflight = 0;
harness.dataFileCellUpserts = [];
harness.dataFileCellUnexpectedCalls = [];
harness.dataFileCellExpected = {
  rows: ROWS.length,
  pictureRows: ROWS.filter((row) => PICTURE_PATHS.includes(String(row.shot))).map(
    (row) => row.id,
  ),
  belowFoldRows: BELOW_FOLD.map((n) => `photo-${n}`),
  missingPath: MISSING_PATH,
  pdfPath: PDF_PATH,
  throwsPath: THROWS_PATH,
};
harness.dataFileCellSkin = skinName;

function record(stored: string) {
  harness.dataFileCellThumbCalls?.push(stored);
}

/** The vault's change signal: the page reloads when a write it did not make lands. */
const dataChangeListeners = new Set<(revision: number) => void>();

function announceDataChanged(): void {
  for (const listener of [...dataChangeListeners]) {
    try {
      listener(Date.now());
    } catch {
      // A listener's failure is its own.
    }
  }
}

/* ── the bridge: every method the page is allowed to reach ──────────────────── */

/** How long one thumbnail takes to answer, so overlapping reads are visible. */
const THUMB_DELAY_MS = 40;
let inflight = 0;

function copyMeta(): DatabaseMeta {
  return { ...META, columns: META.columns.map((column) => ({ ...column })) };
}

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
  receiptReady: () => Promise.resolve(ok(false)),
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  themeSyncLive: () => Promise.resolve(ok(true)),
  onThemesChanged: () => () => {},
  sessionPendingDecisions: () =>
    Promise.resolve(ok({ bySession: {}, pendingIds: [], counts: {} })),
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

  dbGet: (slug: string, dbId: string) => {
    if (slug !== SLUG || dbId !== DB_ID) {
      return Promise.resolve(fail(`Unknown database: ${slug}/${dbId}`));
    }
    return Promise.resolve(ok(copyMeta()));
  },
  dbListRows: (slug: string, dbId: string) => {
    if (slug !== SLUG || dbId !== DB_ID) {
      return Promise.resolve(fail(`Unknown database: ${slug}/${dbId}`));
    }
    return Promise.resolve(
      ok(currentRows.map((row) => ({ ...row, cells: { ...row.cells } }))),
    );
  },
  dbList: (slug: string | null) => {
    const entry: DatabaseListEntry = { domainSlug: SLUG, database: copyMeta() };
    return Promise.resolve(ok([entry]));
  },
  ingestListBatches: () => Promise.resolve(ok([])),
  dbListConflicts: () => Promise.resolve(ok([])),
  dbUpsertRow: (
    slug: string,
    dbId: string,
    input: { id?: string; cells: Record<string, unknown> },
  ) => {
    if (slug !== SLUG || dbId !== DB_ID) {
      return Promise.resolve(fail(`Unknown database: ${slug}/${dbId}`));
    }
    harness.dataFileCellUpserts?.push({
      ...(input.id ? { id: input.id } : {}),
      cells: { ...input.cells },
    });
    const id = input.id ?? "photo-new";
    const prior = currentRows.find((row) => row.id === id);
    const saved: DatabaseRow = {
      id,
      databaseId: DB_ID,
      domainSlug: SLUG,
      cells: { ...input.cells },
      createdAt: prior?.createdAt ?? "2026-01-01T00:00:00.000Z",
      updatedAt: new Date().toISOString(),
    };
    currentRows = prior
      ? currentRows.map((row) => (row.id === id ? saved : row))
      : [...currentRows, saved];
    announceDataChanged();
    return Promise.resolve(ok({ ...saved, cells: { ...saved.cells } }));
  },

  /**
   * The door. It knows exactly three answers, and takes long enough that a page
   * reading all twenty pictures at once would be visible as `maxInflight`.
   */
  dbFileThumb: async (
    slug: string,
    stored: string,
    maxEdge?: number,
  ): Promise<Result<{ bytes: Uint8Array; mime: string }>> => {
    record(stored);
    void maxEdge;
    inflight += 1;
    harness.dataFileCellMaxInflight = Math.max(
      harness.dataFileCellMaxInflight ?? 0,
      inflight,
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, THUMB_DELAY_MS));
      if (slug !== SLUG) return fail(`Unknown area: ${slug}`);
      if (stored === MISSING_PATH) return fail("That file is missing from the vault.");
      if (stored === PDF_PATH) return fail("Unsupported file type: pdf");
      if (stored === THROWS_PATH) throw new Error("the read failed");
      const bytes = THUMBS.get(stored);
      if (!bytes) return fail(`No fixture picture for ${stored}`);
      return ok({ bytes, mime: "image/png" });
    } finally {
      inflight -= 1;
    }
  },
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return () => {
      const name = String(prop);
      harness.dataFileCellUnexpectedCalls?.push(name);
      return Promise.resolve(fail(`unmodelled bridge call: ${name}`));
    };
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

/* ── routing: the real page, opened on the Photos database ─────────────────── */

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from data-file-cell.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={[`/data/${SLUG}/${DB_ID}`]}>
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
 * Ready means the shell AND the opened database committed AND its rows are
 * drawn — NOT that the pictures arrived. A page whose thumbnails never load must
 * fail the driver's own claim ("no img on a picture row"), not stall on a ready
 * promise that waits for them.
 */
const waitForPage = () => {
  const rail = document.querySelector(".nav-rail");
  const page = document.querySelector(".database-page");
  const table = page ? page.querySelector("table.db-sheet") : null;
  const drawn = table ? table.querySelectorAll("tbody tr").length === ROWS.length : false;
  if (!rail || !page || !table || !drawn) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);
harness.dataFileCellReady = ready;
