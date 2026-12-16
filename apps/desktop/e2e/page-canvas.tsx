/**
 * E2E harness for the redesigned Page Canvas (`PageCanvasPage`) and Dashboard
 * HTML Artifact embed (`HomePage`), driven by `page-canvas.electron.mjs`.
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import PageCanvasPage from "@/pages/PageCanvasPage";
import HomePage from "@/pages/HomePage";
import { VaultProvider } from "@/state/VaultProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import "@/styles/global.css";

type Harness = {
  pageCanvasReady?: boolean;
  pageCanvasCalls?: string[];
  pageCanvasGo?: (route: string) => void;
};

const h = window as unknown as Harness;
const ok = (value: unknown) => ({ ok: true, value });

const SNAPSHOT = {
  rootPath: "C:/fixture-vault",
  lifequest: { id: "fixture-vault-canvas" },
  settings: {},
  domains: [
    {
      slug: "financial",
      meta: { slug: "financial", name: "Financial", archivedAt: null },
      documents: {},
    },
  ],
  agents: [],
  decisions: [],
  log: [],
  map: null,
  mapError: null,
  goals: [
    {
      id: "g1",
      name: "Emergency fund",
      domainSlug: "financial",
      status: "open",
      metric: "ZAR",
      current: 45000,
      target: 60000,
      deadline: "2027-01-15",
    },
  ],
  goalsError: null,
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
};

let storedPage = {
  id: "p-spend-overview",
  domainSlug: "financial",
  title: "Spend Overview",
  icon: "chart",
  blocks: [
    {
      id: "blk-md",
      kind: "markdown",
      markdown: "## Monthly check-in\n\nLive view of spending, top categories, and our interactive savings simulator.",
    },
    {
      id: "blk-html",
      kind: "html",
      title: "Live Spend Summary Artifact",
      height: 210,
      querySource: "SELECT category, total FROM spend_summary",
      html: `<div id="artifact-root" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;"></div>
<script>
  const root = document.getElementById("artifact-root");
  const rows = (window.LIFEQUEST_DATA && window.LIFEQUEST_DATA.queries && window.LIFEQUEST_DATA.queries[0] && window.LIFEQUEST_DATA.queries[0].rows) || [];
  for (const [cat, total] of rows) {
    const card = document.createElement("div");
    card.style.cssText = "padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--background);";
    card.innerHTML = '<div style="font-size:0.72rem;text-transform:uppercase;letter-spacing:0.06em;color:var(--muted-foreground);">' + cat + '</div>'
      + '<div style="margin-top:4px;font-size:1.25rem;font-weight:700;color:var(--primary);font-family:var(--font-mono);">ZAR ' + Number(total).toLocaleString() + '</div>';
    root.appendChild(card);
  }
</script>`,
    },
    {
      id: "blk-chart",
      kind: "chart",
      chartType: "bar",
      databaseId: "db-spend",
      xColumnId: "month",
      yColumnId: "amount",
    },
    {
      id: "blk-table",
      kind: "bound-table",
      databaseId: "db-spend",
    },
  ],
  createdAt: "2026-10-01T09:00:00.000Z",
  updatedAt: "2026-10-28T11:30:00.000Z",
};

let storedPins: Array<Record<string, unknown>> = [
  { id: "page:financial:p-spend-overview", kind: "page", domainSlug: "financial", pageId: "p-spend-overview" },
];

const DBS = [
  {
    domainSlug: "financial",
    rowCount: 3,
    database: {
      id: "db-spend",
      name: "Monthly Spend",
      columns: [
        { id: "month", name: "Month", type: "text" },
        { id: "amount", name: "Amount", type: "number" },
        { id: "category", name: "Category", type: "text" },
      ],
      sotMode: "local",
      updatedAt: "2026-10-28T10:00:00.000Z",
    },
  },
];

const ROWS = [
  { id: "r1", cells: { month: "Aug", amount: 14200, category: "Housing" }, createdAt: "2026-08-15T00:00:00.000Z" },
  { id: "r2", cells: { month: "Sep", amount: 11850, category: "Groceries" }, createdAt: "2026-09-15T00:00:00.000Z" },
  { id: "r3", cells: { month: "Oct", amount: 9600, category: "Travel" }, createdAt: "2026-10-15T00:00:00.000Z" },
];

const SAVED_VIEWS = [
  {
    id: "view-top-spend",
    domainSlug: "financial",
    title: "Top Spend Categories",
    spec: {
      databaseId: "db-spend",
      title: "Top Spend Categories",
      presentation: "table",
      columns: ["month", "amount"],
    },
  },
];

const calls: string[] = [];
h.pageCanvasCalls = calls;

const bridge = {
  vaultGetSnapshot: async () => ok(SNAPSHOT),
  vaultListRecent: async () => ok([]),
  domainGetActive: async () => ok("financial"),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  pageGet: async (_slug: string, pageId: string) => {
    calls.push(`pageGet:${pageId}`);
    return ok(storedPage);
  },
  pageList: async () => ok([{ domainSlug: "financial", page: storedPage }]),
  pageUpdate: async (
    _slug: string,
    pageId: string,
    input: { title?: string; icon?: string | null; blocks?: typeof storedPage.blocks },
  ) => {
    calls.push(`pageUpdate:${pageId}:${input.blocks ? input.blocks.length : "meta"}`);
    storedPage = {
      ...storedPage,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.icon !== undefined ? { icon: input.icon ?? "" } : {}),
      ...(input.blocks !== undefined ? { blocks: input.blocks } : {}),
      updatedAt: "2026-12-14T14:20:00.000Z",
    };
    return ok({ applied: true, page: storedPage });
  },
  pageDelete: async (_slug: string, pageId: string) => {
    calls.push(`pageDelete:${pageId}`);
    return ok({ id: pageId });
  },
  dbList: async () => ok(DBS),
  dbListRows: async () => ok(ROWS),
  kitList: async () => ok(["finance"]),
  kitFinanceSettings: async () => ok({ homeCurrency: "ZAR", usdZarRate: 18.5 }),
  viewList: async () => ok(SAVED_VIEWS),
  viewRunSavedWithMeta: async () =>
    ok({
      view: SAVED_VIEWS[0],
      db: DBS[0]!.database,
      run: ok({
        title: "Top Spend Categories",
        warnings: [],
        blocks: [
          {
            id: "vb1",
            title: "Top Spend Categories",
            presentation: "metric",
            result: {
              columns: ["Category", "Total"],
              rows: [
                ["Housing", 14200],
                ["Groceries", 11850],
                ["Travel", 9600],
              ],
              summary: { label: "Total Spend", value: 35650 },
              warnings: [],
            },
          },
        ],
      }),
    }),
  scriptRun: async (input: { domainSlug: string; source: string }) => {
    calls.push(`scriptRun:${input.domainSlug}`);
    return ok({
      queries: [
        {
          sql: input.source,
          columns: ["category", "total"],
          rows: [
            ["Housing", 14200],
            ["Groceries", 11850],
            ["Travel", 9600],
          ],
        },
      ],
      fetches: [],
      warnings: [],
    });
  },
  pinsList: async () => ok({ pins: storedPins, locked: false }),
  pinsSet: async (_slug: string | null, nextPins: Array<Record<string, unknown>>) => {
    calls.push(`pinsSet:${nextPins.length}`);
    storedPins = nextPins;
    return ok({ applied: true, pins: storedPins });
  },
  decisionList: async () => ok([]),
  logList: async () => ok([]),
  briefGet: async () => ok({ items: [], dismissals: [] }),
  recurringList: async () => ok([]),
  taskList: async () => ok([]),
  mapGet: async () => ok({ events: [] }),
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = (target as Record<string | symbol, unknown>)[prop];
    if (found !== undefined) return found;
    if (typeof prop === "string" && /^on[A-Z]/.test(prop)) return () => () => {};
    return () => ok(null);
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

function RouterShell() {
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  h.pageCanvasGo = (route: string) => {
    navigate(route);
    setTick((t) => t + 1);
  };
  return (
    <div
      className="shell__content"
      data-tick={tick}
      style={{ padding: "1.5rem 2rem", overflow: "visible" }}
    >
      <Routes>
        <Route path="/pages/:slug/:pageId" element={<PageCanvasPage />} />
        <Route path="/home" element={<HomePage />} />
        <Route path="/pages" element={<div data-testid="pages-index-landed">Pages index</div>} />
      </Routes>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/pages/financial/p-spend-overview"]}>
      <VaultProvider>
        <LiveDataProvider>
          <ChatDockProvider>
            <RouterShell />
          </ChatDockProvider>
        </LiveDataProvider>
      </VaultProvider>
    </MemoryRouter>
  </StrictMode>,
);

h.pageCanvasReady = true;
