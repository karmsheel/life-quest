/**
 * The same panel over the real shell, for the screenshot and for the one claim
 * the isolated page cannot make: `WhatsNewGate` — not the rig — opens it.
 *
 * The page seeds an older "last version" before the app module loads. The real
 * gate compares it with the build's own version, finds a newer build, and opens
 * the curated release. Everything on screen except the stubbed bridge is
 * shipping code: `AppShell`, the rail, the dock, the theme provider, the update
 * provider, the gate and the panel.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { version as appVersion } from "../package.json";
import { AppShell } from "@/components/shell/AppShell";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { UpdateProvider } from "@/state/UpdateProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const VAULT_NAME = "Harness Vault";

const SNAPSHOT = {
  rootPath: "C:/harness-vault",
  lifequest: {
    schemaVersion: 1 as const,
    id: "harness-vault",
    name: VAULT_NAME,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark" as const,
    weekStartDay: "monday" as const,
  },
  domains: [],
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
  id: "harness-session",
  title: "Harness",
  preview: "What's new harness",
  lastActive: 1_700_000_000,
};

/**
 * The feed says this build is the newest — the same answer the real feed gives
 * after an update. The notes are empty because the panel prefers the curated
 * copy for the running release; the gate is what opens it.
 */
const CURRENT = {
  state: "current" as const,
  current: appVersion,
  latest: appVersion,
  // The curated entry for the running build is what the panel prefers; this body
  // is the fallback that keeps the harness honest after a version bump, so the
  // gate still has something to open and the rig still sees the real panel.
  notes: `What's new in ${appVersion}

${appVersion} is the build this harness is drawing.

- **The gate opens the release, not a mock.** The page seeded an older last-run version.
- **The panel is the product's own sheet.** The same component the app ships.`,
  title: `LifeQuest ${appVersion}`,
  publishedAt: "2026-11-30T10:18:59Z",
  releaseUrl: "https://github.com/karmsheel/life-quest/releases",
};

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  onThemesChanged: () => () => {},
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  companionSessionsList: () => ok([SESSION]),
  companionSessionCreate: () => ok(SESSION),
  companionSessionMessages: () => ok([]),
  onCompanionStream: () => () => {},
  updateCheck: () =>
    Promise.resolve({ ok: true as const, decision: CURRENT }),
  updateOpenReleasePage: () => ok(true),
  onUpdateProgress: () => () => {},
  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return () => ok(null);
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from whats-new-app.html");

function Harness() {
  return (
    <ThemeProvider>
      <UpdateProvider>
        <VaultProvider>
          <ChatDockProvider>
            <NavDockProvider>
              <div className="app-root">
                <div className="app-root__body">
                  <Routes>
                    <Route element={<AppShell />}>
                      <Route
                        path="/home"
                        element={<div className="stub-page">What's new harness</div>}
                      />
                    </Route>
                  </Routes>
                </div>
              </div>
            </NavDockProvider>
          </ChatDockProvider>
        </VaultProvider>
      </UpdateProvider>
    </ThemeProvider>
  );
}

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/home"]}>
      <Harness />
    </MemoryRouter>
  </StrictMode>,
);

// The rig waits on the panel, not on a timer: a slow first Vite transform must
// not be mistaken for a gate that never opened.
let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});
requestAnimationFrame(function waitForPanel() {
  const found =
    document.querySelector(".nav-rail") &&
    document.querySelector("[data-whats-new]");
  if (!found) {
    requestAnimationFrame(waitForPanel);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
});

(Object.assign(window, {
  whatsNewAppReady: ready,
  whatsNewApp: { appVersion },
}) as unknown as Record<string, unknown>);
