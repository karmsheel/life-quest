/**
 * E2E harness for the wing eyebrow — driven by `wing-eyebrow.electron.mjs`.
 *
 * The claim under test is the chrome every wing page opens with: a small
 * uppercase eyebrow carrying the page's own name — "Dashboard", "Dream",
 * "Task Manager" — and, under Review, the wing's name in front of it:
 * "Review / Daily", "Review / Weekly".
 *
 * This rig mounts the SHIPPING shell and the SHIPPING pages, because the
 * eyebrow is a property of the real page, not of a description of it. The
 * claim has three parts and each can lie, so they are written down first:
 *
 *  1. A page that throws leaves an empty column, and "no eyebrow found" would
 *     then read the same as "the eyebrow says the wrong thing". So every page
 *     must ALSO show its own `<h1>` — the eyebrow is read only where the page
 *     proved it rendered.
 *  2. The eyebrow's text is CSS-uppercased, so `textContent` reads "Review /
 *     Daily" while the operator sees "REVIEW / DAILY". The rig asserts the DOM
 *     text AND the computed `text-transform`, so the capitals are checked
 *     where they actually happen.
 *  3. Two `h1`s can be on screen (the page's own and the shell's). Every read
 *     is scoped to `[data-page-context-root]`, the one column the shell
 *     declares to be the page.
 *  4. React Router navigates inside a transition, so a route read at render
 *     time runs ahead of the DOM. The harness publishes the route from an
 *     effect, and the driver polls for the route it is waiting for.
 *  5. The bridge has no Electron preload, so anything a page reaches for that
 *     is not named here must not throw — the proxy answers `ok(null)` for the
 *     rest.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import HomePage from "@/pages/HomePage";
import DataPage from "@/pages/DataPage";
import PagesPage from "@/pages/PagesPage";
import DocumentsPage from "@/pages/DocumentsPage";
import PersonnelPage from "@/pages/PersonnelPage";
import LibraryPage from "@/pages/LibraryPage";
import DreamPage from "@/pages/DreamPage";
import VisionPage from "@/pages/VisionPage";
import IdealStatePage from "@/pages/IdealStatePage";
import GoalsPage from "@/pages/GoalsPage";
import SkillsPage from "@/pages/SkillsPage";
import ChartPage from "@/pages/ChartPage";
import BlueprintsPage from "@/pages/BlueprintsPage";
import ProjectsPage from "@/pages/ProjectsPage";
import DailySchedulePage from "@/pages/DailySchedulePage";
import ActPage from "@/pages/ActPage";
import ReviewPage from "@/pages/ReviewPage";
import AnalyticsPage from "@/pages/AnalyticsPage";
import {
  fail,
  installMockBridge,
  mockDomainRecord,
  mockHermesSession,
  mockMapState,
  mockVaultSnapshot,
  ok,
} from "./mock-bridge";
import "@/styles/global.css";

/** Two live domains, so a page that showed only one would still look right. */
const DOMAINS = [
  mockDomainRecord("health", { name: "Health", meta: { sortOrder: 0 } }),
  mockDomainRecord("financial", { name: "Financial", meta: { sortOrder: 1 } }),
];

/**
 * The map's own state — the Life Map and Blueprints pages read their years
 * from it, and the map year provider reaches for `map.years` on every render.
 * One live year is enough for both pages to draw their chrome.
 */
const MAP_STATE = mockMapState({
  years: [
    {
      year: 2026,
      status: "live",
      events: [],
      months: [],
      detachedWeeks: {},
    },
  ],
});

const SNAPSHOT = mockVaultSnapshot({
  rootPath: "C:/wing-eyebrow-vault",
  lifequest: {
    schemaVersion: 1,
    id: "wing-eyebrow-vault",
    name: "Wing Eyebrow Vault",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  domains: DOMAINS,
  map: MAP_STATE,
});

const SESSION = mockHermesSession({
  id: "wing-eyebrow-session",
  title: "Wing eyebrow harness",
  preview: "Wing eyebrow harness",
});

/** Any page that threw: the stub lied, or a render failed. */
const errors: string[] = [];

installMockBridge({
  vaultGetSnapshot: () => ok(SNAPSHOT),
  companionSessionsList: () => ok([SESSION]),
  companionSessionCreate: () => ok(SESSION),
  companionSessionMessages: () =>
    ok([{ role: "user" as const, content: "Wing eyebrow harness" }]),
  documentGet: () => fail("NOT_FOUND"),
  libraryList: () => ok({ records: [], skipped: 0 }),
  assetsList: () => ok([]),
  assetsRead: () => fail("NOT_FOUND"),
  imagesBoardGet: () =>
    ok({ schemaVersion: 1 as const, updatedAt: "2026-01-01T00:00:00.000Z", blocks: [] }),
  idealStateList: () => ok([]),
  viewList: () => ok([]),
  pageList: () => ok([]),
  dbList: () => ok([]),
  projectsList: () => ok({ records: [], skipped: 0 }),
  logList: () => ok([]),
  kitList: () => ok([]),
  agentsList: () => ok([]),
  connectedAgentsList: () => ok([]),
  connectedAgentsListInvites: () => ok([]),
  hermesScanAgents: () => ok([]),
  kitFinanceSettings: () => ok(null),
  goalsApply: () => ok(SNAPSHOT),
  planningStartOrResume: () =>
    ok({ sessionId: SESSION.id, created: false, kickoff: "", session: SESSION }),
  mapApply: () => ok(SNAPSHOT),
  reviewNotebookGet: () => fail("Review not found"),
  reviewPageGet: () => fail("Review page not found"),
  reviewPageEnsure: () => fail("Review not found"),
  reviewSkillGet: () =>
    ok({ cadence: "weekly", markdown: "", snapshots: [], problems: [], exists: false }),
  analyticsMatrix: (input) =>
    ok({
      cadence: (input.cadence as "weekly") ?? "weekly",
      lens: null,
      periods: [],
      rows: [],
      problems: [],
      asOf: new Date().toISOString(),
    }),
});

const harness = window as unknown as {
  wingEyebrowRoute?: string;
  wingEyebrowNavigate?: (path: string) => void;
  wingEyebrowErrors?: string[];
  wingEyebrowReady?: Promise<void>;
};
harness.wingEyebrowErrors = errors;
window.addEventListener("error", (event) => {
  errors.push(String(event.message));
});
window.addEventListener("unhandledrejection", (event) => {
  errors.push(`unhandled rejection: ${String(event.reason)}`);
});

/**
 * The page the router is on, published for the driver.
 *
 * Written from an effect, not from render: `navigate` runs inside a React
 * transition, so a render-phase write publishes the new pathname *before* the
 * commit that draws it — and a driver that waits on the route would then sample
 * the page it just left.
 */
function RouteProbe() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    harness.wingEyebrowRoute = pathname;
  }, [pathname]);
  // The driver moves between wings, and the rail only carries the ACTIVE
  // wing's rows — so a page outside it has no link to click. The router's own
  // navigate is published for the driver, and it goes through the same code
  // path a click does (React Router's own handler), so the wing table is
  // exercised exactly as it is in the app.
  useEffect(() => {
    harness.wingEyebrowNavigate = (path: string) => navigate(path);
  }, [navigate]);
  return null;
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from wing-eyebrow.html");

const entry =
  new URLSearchParams(window.location.search).get("route") ?? "/home";

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={[entry]}>
      <RouteProbe />
      <ThemeProvider>
        <VaultProvider>
          <ChatDockProvider>
            <NavDockProvider>
              <div className="app-root">
                <WindowTitleBar />
                <div className="app-root__body">
                  <Routes>
                    <Route element={<AppShell />}>
                      <Route path="/home" element={<HomePage />} />
                      <Route path="/data" element={<DataPage />} />
                      <Route path="/pages" element={<PagesPage />} />
                      <Route path="/documents" element={<DocumentsPage />} />
                      <Route path="/personnel" element={<PersonnelPage />} />
                      <Route path="/library" element={<LibraryPage />} />
                      <Route path="/dream" element={<DreamPage />} />
                      <Route path="/vision" element={<VisionPage />} />
                      <Route path="/ideal-state" element={<IdealStatePage />} />
                      <Route path="/goals" element={<GoalsPage />} />
                      <Route path="/skills" element={<SkillsPage />} />
                      <Route path="/chart" element={<ChartPage />} />
                      <Route path="/blueprints" element={<BlueprintsPage />} />
                      <Route path="/projects" element={<ProjectsPage />} />
                      <Route path="/daily" element={<DailySchedulePage />} />
                      <Route path="/act" element={<ActPage />} />
                      <Route path="/review/analytics" element={<AnalyticsPage />} />
                      <Route path="/review/:cadence" element={<ReviewPage />} />
                    </Route>
                  </Routes>
                </div>
              </div>
            </NavDockProvider>
          </ChatDockProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

// The runner waits on this rather than on a timer, so a slow first Vite
// transform cannot be mistaken for "the shell never rendered".
let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

/**
 * Ready means the shell AND the entry page committed: a rail that rendered
 * before the router had a page would let the first sample read an empty sheet.
 */
const waitForShell = () => {
  const rail = document.querySelector(".nav-rail");
  const tabs = document.querySelector(".nav-rail__wings");
  const page = document.querySelector("[data-page-context-root] > *");
  if (!rail || !tabs || !page) {
    requestAnimationFrame(waitForShell);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForShell);

harness.wingEyebrowReady = ready;
