import { lazy, Suspense, useEffect, type ReactNode } from "react";
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
} from "react-router-dom";
import {
  DEFINE_KIND_ROUTES,
  DOCUMENT_KINDS,
  type DocumentKind,
} from "@lifequest/vault-core/pure";
import { AppShell } from "@/components/shell/AppShell";
import { SplashGate } from "@/components/shell/SplashGate";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import { DoctrineEditorPage } from "@/components/doctrine/DoctrineEditorPage";
import HomePage from "@/pages/HomePage";
import WelcomePage from "@/pages/WelcomePage";
/**
 * The first paint's own pages, and everything else.
 *
 * `HomePage`, `WelcomePage` and the shell are imported eagerly because they are
 * what the operator sees before they do anything: a chunk fetch between the
 * splash and the board would be the one delay this change must not add.
 *
 * Every other route is one click away and never on the first screen, so each is
 * a chunk of its own. The initial bundle used to carry all ~30 pages, including
 * the review notebook, the Data Studio and Settings — code the launch does not
 * run. `Suspense fallback={null}` rather than a spinner: the sheet and the page
 * behind it paint empty for one frame instead of flashing a placeholder, and the
 * routes that mattered at launch were never lazy.
 */
const ActPage = lazy(() => import("@/pages/ActPage"));
const AboutMePage = lazy(() => import("@/pages/AboutMePage"));
const AnalyticsPage = lazy(() => import("@/pages/AnalyticsPage"));
const AutomationsPage = lazy(() => import("@/pages/AutomationsPage"));
const CustomizationsPage = lazy(() => import("@/pages/CustomizationsPage"));
const DailyNotePage = lazy(() => import("@/pages/DailyNotePage"));
const DailySchedulePage = lazy(() => import("@/pages/DailySchedulePage"));
const BlueprintsPage = lazy(() => import("@/pages/BlueprintsPage"));
const ChainPage = lazy(() => import("@/pages/ChainPage"));
const ChartPage = lazy(() => import("@/pages/ChartPage"));
const DataPage = lazy(() => import("@/pages/DataPage"));
const DatabasePage = lazy(() => import("@/pages/DatabasePage"));
const PagesPage = lazy(() => import("@/pages/PagesPage"));
const PageCanvasPage = lazy(() => import("@/pages/PageCanvasPage"));
const DecisionsPage = lazy(() => import("@/pages/DecisionsPage"));
const DocumentsPage = lazy(() => import("@/pages/DocumentsPage"));
const BeliefsPage = lazy(() => import("@/pages/BeliefsPage"));
const PrinciplesPage = lazy(() => import("@/pages/PrinciplesPage"));
const PurposePage = lazy(() => import("@/pages/PurposePage"));
const VisionPage = lazy(() => import("@/pages/VisionPage"));
const StrategyPage = lazy(() => import("@/pages/StrategyPage"));
const LibraryPage = lazy(() => import("@/pages/LibraryPage"));
const GoalsPage = lazy(() => import("@/pages/GoalsPage"));
const SkillsPage = lazy(() => import("@/pages/SkillsPage"));
const ProjectPage = lazy(() => import("@/pages/ProjectPage"));
const ProjectsPage = lazy(() => import("@/pages/ProjectsPage"));
const LogPage = lazy(() => import("@/pages/LogPage"));
const PersonnelPage = lazy(() => import("@/pages/PersonnelPage"));
const SettingsPage = lazy(() => import("@/pages/SettingsPage"));
const ReviewPage = lazy(() => import("@/pages/ReviewPage"));
import { ThemeProvider, useTheme } from "@/components/theme/ThemeProvider";
import { DecisionInboxAutoOpen } from "@/components/decisions/DecisionInboxAutoOpen";
import { QuickJournalSheet } from "@/components/notes/QuickJournalSheet";
import { useSheetBackground } from "@/components/shell/useSheetBackground";
import { PageCoverProvider } from "@/components/shell/PageCoverHold";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { AgentsProvider } from "@/state/AgentsProvider";
import { AutomationScheduler } from "@/state/AutomationScheduler";
import { NavDockProvider } from "@/state/NavDockProvider";
import { ShortcutsProvider } from "@/state/ShortcutsProvider";
import { ChatDisplayProvider } from "@/state/ChatDisplayProvider";
import { PageZoomProvider } from "@/state/PageZoomProvider";
import { CompanionProvider } from "@/state/CompanionProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { UpdateProvider } from "@/state/UpdateProvider";
import { VaultProvider, useVault } from "@/state/VaultProvider";

/**
 * Bridges VaultProvider's open vault and active area lens into ThemeProvider
 * (which sits above VaultProvider so WelcomePage can paint before any vault opens).
 */
function DomainThemeBridge() {
  const { snapshot, activeSlug } = useVault();
  const { setActiveAreaContext } = useTheme();
  const vaultId = snapshot?.lifequest.id ?? null;

  useEffect(() => {
    setActiveAreaContext(vaultId, activeSlug);
  }, [activeSlug, setActiveAreaContext, vaultId]);

  return null;
}

function LegacyDoctrineRedirect() {
  const { slug, kind } = useParams();
  const validKind = DOCUMENT_KINDS.includes(kind as DocumentKind)
    ? (kind as DocumentKind)
    : "premise";
  const base = DEFINE_KIND_ROUTES[validKind];
  const target = slug ? `${base}?area=${encodeURIComponent(slug)}` : base;
  return <Navigate to={target} replace />;
}

function LegacyIdealStateRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const doc = params.get("doc");
  const next = new URLSearchParams({ tab: "scenes" });
  if (doc) next.set("doc", doc);
  return <Navigate to={`/vision?${next.toString()}`} replace />;
}

function RequireVault({ children }: { children: ReactNode }) {
  const { snapshot, booting } = useVault();
  const location = useLocation();

  if (booting) {
    return null;
  }

  if (!snapshot && location.pathname !== "/welcome") {
    return <Navigate to="/welcome" replace />;
  }

  return <>{children}</>;
}

function AppRoutes() {
  const { snapshot, booting } = useVault();
  /*
   * Settings and Decisions are sheets over the app, not pages of it (see
   * `SheetOverlay`), so the routes keep rendering the page the operator was on
   * while a sheet path is in the address bar, and the sheet is painted above it.
   */
  const { background, sheet, sheetOverBackground } = useSheetBackground();

  /*
   * The app does not wait for a companion.
   *
   * It used to hold the studio behind the connect screen until one answered
   * `ready`, which meant a missing or broken external agent was a wall between
   * the operator and their own data. The companion is a service the app hosts
   * in the background now: the studio (or the welcome screen, when no vault is
   * open) opens on the vault's schedule, and an agent that cannot answer is a
   * sentence in the chat rail with a way to fix it — never a page the operator
   * cannot leave. An unavailable Hermes falls back to the built-in Pi in the
   * main process (see `harness/registry.ts`), so the common failure never
   * reaches the screen at all. See LAWS/COMPANION.md.
   */
  if (booting) {
    return null;
  }

  return (
    <PageCoverProvider covered={sheetOverBackground}>
      {/* Every route below the launch screen is a lazy chunk, so the tree needs
          one boundary. `fallback={null}` keeps the pane empty for the frame or
          two a chunk takes instead of flashing a placeholder over a page the
          operator can already see. */}
      <Suspense fallback={null}>
        <Routes location={background}>
          <Route path="/welcome" element={<WelcomePage />} />
          <Route
            element={
              <RequireVault>
                <AppShell />
              </RequireVault>
            }
          >
            <Route path="/home" element={<HomePage />} />
            <Route path="/data" element={<DataPage />} />
            <Route path="/data/:slug/:dbId" element={<DatabasePage />} />
            <Route path="/pages" element={<PagesPage />} />
            <Route path="/pages/:slug/:pageId" element={<PageCanvasPage />} />
            <Route
              path="/domains"
              element={<Navigate to="/settings?tab=domains" replace />}
            />
            <Route path="/chain" element={<ChainPage />} />
            <Route path="/beliefs" element={<BeliefsPage />} />
            <Route path="/principles" element={<PrinciplesPage />} />
            <Route path="/purpose" element={<PurposePage />} />
            <Route path="/vision" element={<VisionPage />} />
            <Route path="/strategy" element={<StrategyPage />} />
            {/* Legacy Define addresses kept alive as redirects for saved pins and links. */}
            <Route path="/dream" element={<Navigate to="/beliefs" replace />} />
            <Route path="/dream/:slug/:kind" element={<LegacyDoctrineRedirect />} />
            <Route path="/vision/:slug/:kind" element={<LegacyDoctrineRedirect />} />
            <Route path="/ideal-state" element={<LegacyIdealStateRedirect />} />
            <Route path="/library" element={<LibraryPage />} />
            {/* The page's old address. Saved rail pins and stored links kept it
                alive; the redirect keeps them working without the old route. */}
            <Route path="/images" element={<Navigate to="/library" replace />} />
            <Route path="/goals" element={<GoalsPage />} />
            <Route path="/skills" element={<SkillsPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:id" element={<ProjectPage />} />
            <Route path="/chart" element={<ChartPage />} />
            <Route path="/blueprints" element={<BlueprintsPage />} />
            <Route
              path="/blueprints/:slug/:kind"
              element={<DoctrineEditorPage backTo="/blueprints" />}
            />
            {/* The Plan page's old address. Pins and stored page links kept it
                alive; the redirect keeps them working without the old route. */}
            <Route path="/track" element={<Navigate to="/blueprints" replace />} />
            <Route
              path="/track/:slug/:kind"
              element={<Navigate to="/blueprints" replace />}
            />
            <Route path="/act" element={<ActPage />} />
            {/* The journal's full page — the editor, the pager and the earlier
                notes — is a page inside Documents now, and its address says so.
                The shelf's Daily Journal row is quick access to the day: its
                `/notes/focus` address is a sheet path, so the page the operator
                was on stays behind the paper and closing returns to it. This
                route is the cold-start fallback for that address — nothing is
                remembered behind it, so the day's own focus mode opens over the
                journal instead of a blank pane. */}
            <Route path="/documents/daily-journal" element={<DailyNotePage />} />
            {/* The note about the operator, where documents live: it used to be
                a Settings tab, and a page inside Documents is both easier to find
                and the shape every other piece of writing in the vault has. */}
            <Route path="/documents/about-me" element={<AboutMePage />} />
            <Route path="/notes/focus" element={<DailyNotePage initialFocus />} />
            {/* The journal's old address. Pins, chat context and stored page links
                kept /notes alive; the redirect keeps them working. */}
            <Route
              path="/notes"
              element={<Navigate to="/documents/daily-journal" replace />}
            />
            <Route path="/automations" element={<AutomationsPage />} />
            <Route path="/customizations" element={<CustomizationsPage />} />
            {/* The old address. Pins and bookmarks kept /extensions alive; the
                redirect keeps them working without keeping the old name in the UI. */}
            <Route path="/extensions" element={<Navigate to="/customizations" replace />} />
            <Route path="/daily" element={<DailySchedulePage />} />
            {/* The literal route sits beside the cadence parameter; React Router
                ranks the static segment higher, so /review/analytics is the
                matrix and never the "analytics" cadence. */}
            <Route path="/review/analytics" element={<AnalyticsPage />} />
            <Route path="/review/:cadence" element={<ReviewPage />} />
            <Route path="/documents" element={<DocumentsPage />} />
            <Route path="/decisions" element={<DecisionsPage />} />
            <Route path="/log" element={<LogPage />} />
            <Route path="/personnel" element={<PersonnelPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
          <Route
            path="/"
            element={<Navigate to={snapshot ? "/home" : "/welcome"} replace />}
          />
          <Route
            path="*"
            element={<Navigate to={snapshot ? "/home" : "/welcome"} replace />}
          />
        </Routes>
        {sheetOverBackground && sheet === "settings" ? <SettingsPage /> : null}
        {sheetOverBackground && sheet === "decisions" ? <DecisionsPage /> : null}
        {/* The shelf's Daily Journal: today's note as a page of paper over the
            page the operator was on. It is drawn here, above the routes, so
            opening it is quick access rather than a navigation — the background
            stays exactly where it was, and closing hands it back. */}
        {sheetOverBackground && sheet === "focus" ? <QuickJournalSheet /> : null}
        {/* Inside the router and the vault, outside every page: a filing has to be
            able to open the inbox from wherever the operator happens to be, and
            the sheet it opens must sit over the page they were already reading. */}
        <DecisionInboxAutoOpen />
      </Suspense>
    </PageCoverProvider>
  );
}

export default function App() {
  // HashRouter works with file:// production loads (no server history API).
  return (
    <HashRouter>
      <ThemeProvider>
        {/* Above the companion gate on purpose: the launch's one update check
            runs whether or not a gateway is up, because a newer LifeQuest is
            news the operator wants before they go looking for why chat is
            quiet. */}
        <UpdateProvider>
          <CompanionProvider>
            <VaultProvider>
              <DomainThemeBridge />
              {/* Inside the vault, outside every page: a card's numbers are a
                  function of the vault and the clock, and this is the one place
                  both are watched for the whole app. */}
              <LiveDataProvider>
                <AgentsProvider>
                <AutomationScheduler />
                <SplashGate />
                <ChatDockProvider>
                  <NavDockProvider>
                    <ShortcutsProvider>
                      <ChatDisplayProvider>
                        <PageZoomProvider>
                          <div className="app-root">
                            <WindowTitleBar />
                            <div className="app-root__body">
                              <AppRoutes />
                            </div>
                          </div>
                        </PageZoomProvider>
                      </ChatDisplayProvider>
                    </ShortcutsProvider>
                  </NavDockProvider>
                </ChatDockProvider>
                </AgentsProvider>
              </LiveDataProvider>
            </VaultProvider>
          </CompanionProvider>
        </UpdateProvider>
      </ThemeProvider>
    </HashRouter>
  );
}
