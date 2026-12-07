/**
 * E2E harness for `?doc=` on the Ideal State page (driven by
 * `ideal-state-deeplink.electron.mjs`).
 *
 * The real IdealStatePage, the real editor, the real CSS and the real layout
 * engine run in a window with the IPC bridge stubbed. The page is opened at the
 * address a palette result hands over — `/ideal-state?doc=doc-calm` — and the
 * claim is that the named document is the one in the editor, not the newest one.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { VaultSnapshot } from "@lifequest/vault-core";
import IdealStatePage from "@/pages/IdealStatePage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const NOW = "2026-12-07T10:00:00.000Z";

const DOC = {
  id: "doc-calm",
  title: "A calm workspace",
  bodyMarkdown: "A desk with nothing on it but the work in front of me.\n",
  createdAt: NOW,
  updatedAt: NOW,
};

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
  goals: [],
  goalsError: null,
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
} as unknown as VaultSnapshot;

type HarnessWindow = Window & {
  idealStateDeepLinkReady?: Promise<void>;
  idealStateDeepLinkCalls?: string[];
};
const harness = window as unknown as HarnessWindow;
const calls: string[] = [];
harness.idealStateDeepLinkCalls = calls;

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
  // A newer document is listed first: the deep link must beat "open the newest".
  idealStateList: () =>
    ok([
      { id: "doc-newer", title: "Newer thought", updatedAt: NOW, error: undefined },
      { id: DOC.id, title: DOC.title, updatedAt: NOW, error: undefined },
    ]),
  idealStateGet: (id: string) => {
    calls.push(id);
    return id === DOC.id
      ? ok(DOC)
      : ok({ ...DOC, id, title: "Newer thought", bodyMarkdown: "Not this one.\n" });
  },
  idealStateUpdate: () => ok(DOC),
};

(window as unknown as { lifequest: unknown }).lifequest = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    return found !== undefined ? found : () => ok(null);
  },
  has: () => true,
});

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from ideal-state-deeplink.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/ideal-state?doc=doc-calm"]}>
      <ThemeProvider>
        <VaultProvider>
          <IdealStatePage />
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});
const waitForDocument = () => {
  const title = document.querySelector<HTMLInputElement>('input[aria-label="Document title"]');
  if (!title || title.value !== DOC.title) {
    requestAnimationFrame(waitForDocument);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForDocument);

harness.idealStateDeepLinkReady = ready;
