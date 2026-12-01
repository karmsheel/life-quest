/**
 * E2E harness for the vault's "Files changed on disk" notice (driven by
 * `vault-notice.electron.mjs`).
 *
 * The notice exists to warn that the snapshot on screen is older than the files
 * on disk. It was a full-width strip rendered above `.app-root`: it pushed the
 * whole shell down, sat under the window's caption buttons, and could not be
 * dismissed — it left a reload prompt over a vault that was already current.
 *
 * The ways this rig can fail are written down before the assertions:
 *
 *  1. Still a strip above the shell — the notice takes layout height, so the
 *     titlebar leaves the window's top edge or the page moves down when the
 *     notice appears.
 *  2. Under the caption cluster — the notice's box overlaps the titlebar's
 *     trailing controls, which is what made it unreadable in a wide window.
 *  3. Spans the window — a full-bleed bar instead of a compact notice.
 *  4. Reflows the page — the sheet's box moves when the notice arrives or
 *     leaves (the operator loses their place for a benign warning).
 *  5. Not dismissible — no control clears it, so a benign change costs a reload.
 *  6. Dismiss does not dismiss — the control is there and the notice stays.
 *  7. Reload does nothing — pressing it does not re-read the vault, or the
 *     notice survives the re-read.
 *  8. Wrong surface — the notice does not wear the elevated surface token, or
 *     floats over the window's own edge.
 *  9. Wording drift — the sentence the wiki names is no longer on screen.
 * 10. Two notices — the old strip and the new notice both render.
 * 11. Overflow — the notice pushes the window into a horizontal scrollbar.
 * 12. Narrow window — at the smallest usable width the notice leaves the
 *     window or covers the caption cluster.
 *
 * The IPC bridge is stubbed (there is no Electron preload on the dev-server
 * page) and the page body is a plain filler pane: this is a rig of the notice's
 * frame over the real titlebar and the real shell root, not of a page's content.
 * Everything that draws the notice — `VaultProvider`, the real CSS, the real
 * layout engine — is shipping code. The change signal is the real one too:
 * `onVaultFileChanged` is the listener main's focus check feeds, and the harness
 * keeps the callback so the driver can fire it exactly as main does.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

const VAULT_NAME = "Vault Notice Vault";

const SNAPSHOT = {
  rootPath: "C:/vault-notice-vault",
  lifequest: {
    schemaVersion: 1 as const,
    id: "vault-notice-vault",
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

/** How many times the notice's Reload asked main for a fresh snapshot. */
let snapshotCalls = 0;
/** The callback `VaultProvider` handed `onVaultFileChanged` — main's own feed. */
let fileChangedListener: ((payload: { path: string }) => void) | null = null;

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => {
    snapshotCalls += 1;
    return ok(SNAPSHOT);
  },
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: (cb: (payload: { path: string }) => void) => {
    fileChangedListener = cb;
    return () => {
      fileChangedListener = null;
    };
  },
  domainGetActive: () => ok(null),
  domainSetActive: () => ok(null),
  // The titlebar's theme menus read these on mount.
  themesList: () => ok([]),
  themeGetState: () => ok(null),
  // Mirrors the shipped window: overlay caption buttons, so the titlebar shows
  // its trailing cluster and the notice has something real to clear.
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

/**
 * Everything this surface reaches that is not named above.
 *
 * Two shapes, because the surface uses both: an `on…` call registers a listener
 * and must hand back an unsubscribe (React calls it as an effect's cleanup), and
 * every other call is a read with nothing behind it. Anything the notice leans on
 * is named in the bridge, so a missing stub surfaces as a renderer error the
 * driver reports by name, not as a silent wrong measurement.
 */
const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    const name = String(prop);
    if (name.startsWith("on")) return () => () => {};
    console.error(`unmodelled bridge call: ${name}`);
    return () => ok(null);
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from vault-notice.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/page"]}>
      <ThemeProvider>
        <VaultProvider>
          <ChatDockProvider>
            <NavDockProvider>
              <div className="app-root">
                <WindowTitleBar />
                <div className="app-root__body">
                  <Routes>
                    <Route
                      path="/page"
                      element={
                        <div className="stub-page" data-rig-page="">
                          <h1 className="stub-page__title">Vault notice harness</h1>
                          {Array.from({ length: 40 }, (_, i) => (
                            <p key={i} className="muted">
                              Sheet filler line {i + 1}
                            </p>
                          ))}
                        </div>
                      }
                    />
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

/**
 * The driver's handle on the signal. `fireFileChanged` is the focus check's own
 * event, so the notice is raised by the shipping path and not by a test-only
 * prop; `snapshotCalls` counts the re-reads Reload asked for.
 */
(window as unknown as { vaultNoticeHarness: unknown }).vaultNoticeHarness = {
  fireFileChanged: () => {
    fileChangedListener?.({ path: "C:/vault-notice-vault/.lifequest/map.json" });
  },
  hasListener: () => fileChangedListener !== null,
  snapshotCalls: () => snapshotCalls,
  vaultName: VAULT_NAME,
};

// The driver polls this flag rather than a promise that might never settle: a
// render that throws would otherwise hang the driver into its watchdog instead
// of failing with the renderer's own error (see `__harnessErrors` in the html).
let settled = false;
const settle = () => {
  settled = true;
  (window as unknown as { vaultNoticeHarnessReady: boolean }).vaultNoticeHarnessReady =
    true;
};

let attempts = 0;
const waitForShell = () => {
  const titlebar = document.querySelector(".window-titlebar");
  const body = document.querySelector(".app-root__body");
  const page = document.querySelector("[data-rig-page]");
  const listener = fileChangedListener !== null;
  // The bound is the frame budget of a cold Vite transform, not a poll: after
  // it the driver samples an empty shell and fails with a named geometry, which
  // is more useful than a hang.
  if ((!titlebar || !body || !page || !listener) && attempts++ < 600) {
    requestAnimationFrame(waitForShell);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForShell);

(window as unknown as { vaultNoticeHarnessState: unknown }).vaultNoticeHarnessState = () => ({
  settled,
  shell: Boolean(document.querySelector(".app-root__body")),
  titlebar: Boolean(document.querySelector(".window-titlebar")),
  page: Boolean(document.querySelector("[data-rig-page]")),
  listener: fileChangedListener !== null,
});
