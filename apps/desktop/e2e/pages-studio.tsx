/**
 * E2E harness page for the redesigned Pages card board (`pages/PagesPage`)
 * mounted beside the Databases card board (`pages/DataPage`) to verify strict
 * visual parity and full catalog interactivity.
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import PagesPage from "@/pages/PagesPage";
import DataPage from "@/pages/DataPage";
import { VaultProvider } from "@/state/VaultProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import "@/styles/global.css";

type Harness = {
  pagesStudioReady?: boolean;
  pagesStudioCalls?: string[];
  pagesHarness?: {
    setPages: (next: unknown[]) => boolean;
    bumpMount: () => void;
  };
};

const h = window as unknown as Harness;
const ok = (value: unknown) => ({ ok: true, value });

const DOMAINS = [
  {
    slug: "financial",
    meta: { slug: "financial", name: "Financial", archivedAt: null },
    documents: {},
  },
  {
    slug: "health",
    meta: { slug: "health", name: "Health", archivedAt: null },
    documents: {},
  },
];

const SNAPSHOT = {
  rootPath: "C:/fixture-vault",
  lifequest: { id: "fixture-vault-pages-studio" },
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

const makePage = (
  id: string,
  domainSlug: string,
  title: string,
  blocks: Array<Record<string, unknown>>,
  updatedAt: string,
  icon?: string | null,
) => ({
  domainSlug,
  page: {
    id,
    domainSlug,
    title,
    ...(icon !== undefined ? { icon } : {}),
    blocks,
    createdAt: "2026-08-01T09:00:00.000Z",
    updatedAt,
  },
});

const INITIAL_PAGES = [
  makePage(
    "finance-budget",
    "financial",
    "Budget",
    [
      { id: "b1", kind: "budget-vs-actual" },
      { id: "b2", kind: "markdown", markdown: "Monthly budget review." },
    ],
    "2026-10-23T09:00:00.000Z",
  ),
  makePage(
    "finance-ledger",
    "financial",
    "Ledger",
    [
      { id: "b1", kind: "markdown", markdown: "All transactions." },
      { id: "b2", kind: "bound-table", databaseId: "db-ledger" },
    ],
    "2026-09-27T09:00:00.000Z",
  ),
  makePage(
    "p-cashflow-artifact",
    "financial",
    "Cashflow simulator",
    [
      {
        id: "b1",
        kind: "html",
        title: "Cashflow simulator",
        html: "<div>Live cashflow simulator</div>",
      },
    ],
    "2026-10-28T09:00:00.000Z",
  ),
  makePage(
    "p-training",
    "health",
    "Training plan",
    [
      { id: "b1", kind: "markdown", markdown: "Weekly splits." },
      { id: "b2", kind: "chart", chartType: "line", databaseId: "db-metrics", xColumnId: "c1", yColumnId: "c2" },
    ],
    "2026-09-28T09:00:00.000Z",
  ),
];

const DATABASES = [
  {
    domainSlug: "financial",
    rowCount: 42,
    database: {
      id: "db-ledger",
      name: "Ledger",
      columns: [{ id: "c1", name: "Date" }],
      sotMode: "local",
      updatedAt: "2026-09-29T00:00:00.000Z",
    },
  },
  {
    domainSlug: "health",
    rowCount: 18,
    database: {
      id: "db-metrics",
      name: "Metrics",
      columns: [{ id: "c1", name: "Date" }, { id: "c2", name: "Value" }],
      sotMode: "local",
      updatedAt: "2026-09-25T00:00:00.000Z",
    },
  },
];

let pages = [...INITIAL_PAGES];
const calls: string[] = [];
h.pagesStudioCalls = calls;

// Start clean so localStorage pins/collapsed don't leak across runs.
try {
  window.localStorage.removeItem("lifequest.pages.page.fixture-vault-pages-studio");
  window.localStorage.removeItem("lifequest.data.page.fixture-vault-pages-studio");
} catch {}

const bridge = {
  vaultGetSnapshot: async () => ok(SNAPSHOT),
  vaultListRecent: async () => ok([]),
  domainGetActive: async () => ok(null),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  pageList: async (slug: string | null) => {
    calls.push(`pageList:${slug ?? "all"}`);
    return ok(slug ? pages.filter((p) => p.domainSlug === slug) : pages);
  },
  pageCreate: async (
    slug: string,
    input: { title: string; blocks?: Array<Record<string, unknown>> },
  ) => {
    calls.push(`pageCreate:${slug}:${input.title}`);
    const created = makePage(
      `p-new-${pages.length + 1}`,
      slug,
      input.title,
      input.blocks ?? [],
      "2026-11-01T09:00:00.000Z",
    );
    pages = [...pages, created];
    return ok(created.page);
  },
  pageUpdate: async (
    slug: string,
    pageId: string,
    input: { title?: string; icon?: string | null; blocks?: Array<Record<string, unknown>> },
  ) => {
    calls.push(`pageUpdate:${slug}:${pageId}:${input.icon ?? ""}`);
    let updatedPage: unknown = null;
    pages = pages.map((entry) => {
      if (entry.domainSlug !== slug || entry.page.id !== pageId) return entry;
      const next = {
        ...entry.page,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        ...(input.blocks !== undefined ? { blocks: input.blocks } : {}),
      };
      updatedPage = next;
      return { ...entry, page: next };
    });
    return ok({ applied: true, page: updatedPage });
  },
  pageDelete: async (slug: string, pageId: string) => {
    calls.push(`pageDelete:${slug}:${pageId}`);
    pages = pages.filter((entry) => !(entry.domainSlug === slug && entry.page.id === pageId));
    return ok({ id: pageId });
  },
  dbList: async () => ok(DATABASES),
  kitList: async () => ok([]),
  kitFinanceSettings: async () => ok(null),
  dbListRows: async () => ok([]),
  dbSync: async () => ok(null),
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

function Surface() {
  const [mountKey, setMountKey] = useState(0);
  h.pagesHarness = {
    setPages: (next) => {
      pages = next as typeof INITIAL_PAGES;
      setMountKey((k) => k + 1);
      return true;
    },
    bumpMount: () => setMountKey((k) => k + 1),
  };

  const host = { overflow: "visible", flex: "none", padding: "1.5rem 2rem" } as const;

  return (
    <>
      <div className="shell__content" id="pages-sample" style={host}>
        <PagesPage key={mountKey} />
      </div>
      <div className="shell__content" id="data-sample" style={host}>
        <DataPage />
      </div>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from pages-studio.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter>
      <VaultProvider>
        <LiveDataProvider>
          <Surface />
        </LiveDataProvider>
      </VaultProvider>
    </MemoryRouter>
  </StrictMode>,
);

h.pagesStudioReady = true;
