/**
 * E2E harness for `?goal=` on the Goals page (driven by
 * `goals-deeplink.electron.mjs`).
 *
 * The real GoalsPage, the real composer, the real CSS and the real layout
 * engine run in a window with the IPC bridge stubbed. The page is opened at the
 * address a palette result hands over — `/goals?goal=goal-atlas` — and the
 * claim is that the named goal opens in the composer, not the first row.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { VaultSnapshot } from "@lifequest/vault-core";
import GoalsPage from "@/pages/GoalsPage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const NOW = "2026-12-07T10:00:00.000Z";

const goal = (id: string, name: string) => ({
  id,
  name,
  notes: "",
  status: "open" as const,
  domainSlug: null,
  deadline: null,
  metric: null,
  target: null,
  definitionOfDone: null,
  current: null,
});

const NAMED = goal("goal-atlas", "Ship Atlas this quarter");
const OTHER = goal("goal-books", "Read four books");

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: { schemaVersion: 1, id: "harness-vault", name: "Harness", createdAt: NOW },
  settings: {
    hermesBaseUrl: "http://localhost:8642",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
  },
  domains: [],
  agents: [],
  decisions: [],
  log: [],
  map: null,
  mapError: null,
  // The other goal is listed first: the deep link must beat "open the first".
  goals: [OTHER, NAMED],
  goalsError: null,
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
} as unknown as VaultSnapshot;

type HarnessWindow = Window & {
  goalsDeepLinkReady?: Promise<void>;
};
const harness = window as unknown as HarnessWindow;

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  onThemesChanged: () => () => {},
  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },
  domainGetActive: () => ok(null),
  domainSetActive: () => ok(null),
  goalsApply: () => ok({ goals: [OTHER, NAMED] }),
};

(window as unknown as { lifequest: unknown }).lifequest = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    return found !== undefined ? found : () => ok(null);
  },
  has: () => true,
});

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from goals-deeplink.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/goals?goal=goal-atlas"]}>
      <ThemeProvider>
        <VaultProvider>
          <ChatDockProvider>
            <GoalsPage />
          </ChatDockProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});
const waitForGoal = () => {
  const name = document.querySelector<HTMLInputElement>(".goals-page__composer input");
  if (!name || name.value !== NAMED.name) {
    requestAnimationFrame(waitForGoal);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForGoal);

harness.goalsDeepLinkReady = ready;
