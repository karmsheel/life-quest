/**
 * E2E harness for `?date=` on the Daily Journal page (driven by
 * `journal-deeplink.electron.mjs`).
 *
 * The real DailyNotePage, the real editor, the real CSS and the real layout
 * engine run in a window with the IPC bridge stubbed. The page is opened at the
 * address a palette result hands over —
 * `/documents/daily-journal?date=2026-12-03` — and the claim is that the named
 * day is the one loaded, not today.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { VaultSnapshot } from "@lifequest/vault-core";
import DailyNotePage from "@/pages/DailyNotePage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const NOW = "2026-12-07T10:00:00.000Z";
const LINKED = "2026-12-03";
const BODY = "Walked at lunch and wrote the first paragraph.\n";

const note = (date: string, body: string) => ({
  date,
  createdAt: NOW,
  updatedAt: NOW,
  bodyMarkdown: body,
});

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
  journalDeepLinkReady?: Promise<void>;
  journalDeepLinkReads?: string[];
};
const harness = window as unknown as HarnessWindow;
const reads: string[] = [];
harness.journalDeepLinkReads = reads;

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
  automationList: () => ok([]),
  dailyNoteList: () =>
    ok([
      { date: "2026-12-05", updatedAt: NOW },
      { date: LINKED, updatedAt: NOW },
    ]),
  dailyNoteGet: (date: string) => {
    reads.push(date);
    return Promise.resolve(
      ok(note(date, date === LINKED ? BODY : "Another day.\n")),
    );
  },
  dailyNoteWrite: (date: string, body: string) =>
    Promise.resolve(ok(note(date, body))),
};

(window as unknown as { lifequest: unknown }).lifequest = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    return found !== undefined ? found : () => ok(null);
  },
  has: () => true,
});

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from journal-deeplink.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/documents/daily-journal?date=2026-12-03"]}>
      <ThemeProvider>
        <VaultProvider>
          <ChatDockProvider>
            <DailyNotePage />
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
const waitForDay = () => {
  const day = document.querySelector<HTMLElement>('[data-testid="daily-note-day"]');
  const editor = document.querySelector('[data-testid="daily-note-editor"]');
  if (!day || day.getAttribute("data-date") !== LINKED || !editor) {
    requestAnimationFrame(waitForDay);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForDay);

harness.journalDeepLinkReady = ready;
