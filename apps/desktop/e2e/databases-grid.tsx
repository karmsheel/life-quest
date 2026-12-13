/**
 * E2E harness for the Data page's card board (`pages/DataPage`), driven by
 * `databases-grid.electron.mjs`.
 *
 * WHY A HARNESS AND NOT THE OPERATOR'S VAULT
 *
 * The page under test is a *reading* surface: grouping, filtering, sorting,
 * pinning, glyphs and the three header dialogs. All of it is decided from one
 * `dbList` answer plus the operator's own `localStorage` preferences, so the
 * harness supplies that answer — six databases across two areas, with row counts
 * and source modes — and the real component, the real CSS and the real router
 * are what the rig measures. Nothing here re-implements the page.
 *
 * Ways this harness could lie, written down before the assertions:
 *
 *  1. The stub answers a shape the main process never returns (`rowCount`
 *     missing, `icon` as something other than a catalog id), so the page throws
 *     and React unmounts the tree. The rig records console errors for exactly
 *     this, and every wait is on a predicate the DOM can actually reach.
 *  2. The stub does not model the vault write, so "the glyph is remembered" is
 *     asserted against the harness's own lie. `dbSetIcon` therefore writes the
 *     icon map to `localStorage` — standing in for `registry.json` — and
 *     `dbList` merges it back, which is what makes the reload claim a read of
 *     stored state rather than of React state.
 *  3. Preferences are asserted across a reload, but `localStorage` is keyed per
 *     vault: the fixture vault id is fixed (`fixture-vault`) so the reload sees
 *     the same key the page wrote.
 *  4. `?kit=1` is a second mode, because the finance kit changes what the
 *     settings dialog draws: without it there is an install panel, with it there
 *     is the capture account and the FX panel. One mode cannot prove both.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import DataPage from "@/pages/DataPage";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = (value: unknown) => ({ ok: true as const, value });

const KIT_MODE = new URLSearchParams(window.location.search).get("kit") === "1";
const ICON_STORE = "lq.e2e.dbIcons";

function readIcons(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(ICON_STORE);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeIcons(map: Record<string, string>) {
  try {
    window.localStorage.setItem(ICON_STORE, JSON.stringify(map));
  } catch {
    // A storage that refuses costs the memory, not the run.
  }
}

const DOMAINS = [
  {
    slug: "life",
    meta: { slug: "life", name: "Life", archivedAt: null, sortOrder: 0 },
    documents: {},
  },
  {
    slug: "financial",
    meta: { slug: "financial", name: "Financial", archivedAt: null, sortOrder: 1 },
    documents: {},
  },
  {
    slug: "health",
    meta: { slug: "health", name: "Health", archivedAt: null, sortOrder: 2 },
    documents: {},
  },
];

const SNAPSHOT = {
  rootPath: "C:/fixture-vault",
  lifequest: { id: "fixture-vault" },
  settings: {},
  domains: DOMAINS,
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

type FixtureDb = {
  domainSlug: string;
  database: {
    id: string;
    name: string;
    columns: Array<{ id: string; name: string }>;
    sotMode: string;
    icon?: string | null;
    updatedAt: string;
  };
  rowCount: number;
};

/** `cols` is read from `columns.length`, so each fixture's count is deliberate. */
const cols = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Column ${i + 1}` }));

let DATABASES: FixtureDb[] = [
  {
    domainSlug: "financial",
    database: {
      id: "finance:accounts",
      name: "Accounts",
      columns: cols(6),
      sotMode: "local",
      updatedAt: "2026-12-02T09:00:00.000Z",
    },
    rowCount: 0,
  },
  {
    domainSlug: "financial",
    database: {
      id: "finance:transactions",
      name: "Transactions",
      columns: cols(8),
      sotMode: "local",
      updatedAt: "2026-12-11T18:30:00.000Z",
    },
    rowCount: 12,
  },
  {
    domainSlug: "financial",
    database: {
      id: "db-budget",
      name: "Budget review",
      columns: cols(4),
      sotMode: "local-canonical-mirror",
      updatedAt: "2026-11-04T07:15:00.000Z",
    },
    rowCount: 3,
  },
  {
    domainSlug: "financial",
    database: {
      id: "db-holdings",
      name: "USD holdings",
      columns: cols(5),
      sotMode: "linked-canonical",
      updatedAt: "2026-10-21T12:00:00.000Z",
    },
    rowCount: 1,
  },
  {
    domainSlug: "health",
    database: {
      id: "db-sleep",
      name: "Sleep log",
      columns: cols(3),
      sotMode: "local",
      updatedAt: "2026-12-09T06:45:00.000Z",
    },
    rowCount: 30,
  },
  {
    domainSlug: "health",
    database: {
      id: "db-workouts",
      name: "Workouts",
      columns: cols(2),
      sotMode: "local",
      updatedAt: "2026-12-05T17:20:00.000Z",
    },
    rowCount: 7,
  },
];

const calls: string[] = [];

const bridge = {
  vaultGetSnapshot: async () => ok(SNAPSHOT),
  vaultListRecent: async () => ok([]),
  domainGetActive: async () => ok(null),
  onVaultFileChanged: () => () => {},

  dbList: async (slug: string | null) => {
    calls.push(`dbList:${slug ?? "all"}`);
    const icons = readIcons();
    const entries = DATABASES.filter((entry) => !slug || entry.domainSlug === slug).map(
      (entry) => ({
        ...entry,
        database: {
          ...entry.database,
          icon: icons[`${entry.domainSlug}:${entry.database.id}`] ?? null,
        },
      }),
    );
    return ok(entries);
  },

  dbCreate: async (slug: string, input: { name: string }) => {
    calls.push(`dbCreate:${slug}:${input.name}`);
    const created = {
      domainSlug: slug,
      database: {
        id: `db-new-${DATABASES.length + 1}`,
        name: input.name,
        columns: [],
        sotMode: "local",
        updatedAt: "2026-12-13T08:00:00.000Z",
      },
      rowCount: 0,
    };
    DATABASES = [...DATABASES, created];
    return ok(created.database);
  },

  dbSetIcon: async (slug: string, dbId: string, icon: string | null) => {
    calls.push(`dbSetIcon:${slug}:${dbId}:${icon ?? "auto"}`);
    const icons = readIcons();
    const key = `${slug}:${dbId}`;
    if (icon === null) delete icons[key];
    else icons[key] = icon;
    writeIcons(icons);
    const entry = DATABASES.find(
      (item) => item.domainSlug === slug && item.database.id === dbId,
    );
    if (!entry) return { ok: false as const, error: `Database not found: ${dbId}` };
    return ok({ ...entry.database, icon });
  },

  kitList: async () => ok(KIT_MODE ? ["finance"] : []),

  kitFinanceSettings: async () =>
    ok({
      homeCurrency: "ZAR",
      usdZarRate: 17.5,
      usdZarAsOf: "2026-12-01",
      defaultCaptureAccountId: "acc-cheque",
      fxSource: {
        url: "https://open.er-api.com/v6/latest/USD",
        path: "rates.ZAR",
        asOfPath: null,
        lastFetchedAt: "2026-12-11T06:00:00.000Z",
        lastError: null,
      },
    }),

  dbListRows: async (slug: string) => {
    calls.push(`dbListRows:${slug}`);
    return ok([
      { id: "acc-cheque", cells: { name: "Cheque", type: "checking" } },
      { id: "acc-card", cells: { name: "Credit card", type: "credit" } },
      { id: "acc-savings", cells: { name: "Savings", type: "savings" } },
    ]);
  },

  dbSync: async () => ok(null),
  kitInstallFinance: async () => {
    calls.push("kitInstallFinance");
    return ok([]);
  },
  kitSetCaptureAccount: async (id: string | null) => {
    calls.push(`kitSetCaptureAccount:${id ?? "ask"}`);
    return ok({ defaultCaptureAccountId: id });
  },
  fxRefresh: async () =>
    ok({
      refreshed: true,
      rate: 17.5,
      asOf: "2026-12-01",
      settings: {
        fxSource: {
          url: "https://open.er-api.com/v6/latest/USD",
          path: "rates.ZAR",
          lastFetchedAt: "2026-12-11T06:00:00.000Z",
          lastError: null,
        },
      },
    }),
  fxSetSource: async () => ok(null),
};

// An unlisted call must not throw: naming only the expected calls hides a
// bridge gap behind a crashed render instead of reporting it.
const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = (target as Record<string | symbol, unknown>)[prop];
    if (found !== undefined) return found;
    return () => ok(null);
  },
  has: () => true,
});

const harness = window as unknown as {
  lifequest: unknown;
  databasesGridReady?: boolean;
  databasesGridCalls?: string[];
  databasesGridErrors?: string[];
};

harness.lifequest = stubbed;
harness.databasesGridCalls = calls;

// What the page itself threw, with the file and line, so a rig failure names the
// cause instead of only "a console error happened".
const pageErrors: string[] = [];
harness.databasesGridErrors = pageErrors;
window.addEventListener("error", (event) => {
  pageErrors.push(`${event.message} @ ${event.filename}:${event.lineno}`);
});
window.addEventListener("unhandledrejection", (event) => {
  pageErrors.push(`unhandled rejection: ${String(event.reason)}`);
});

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from databases-grid.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter>
      <VaultProvider>
        <div className="shell__content" style={{ overflow: "visible", flex: "none" }}>
          <DataPage />
        </div>
      </VaultProvider>
    </MemoryRouter>
  </StrictMode>,
);

harness.databasesGridReady = true;
