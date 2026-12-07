/**
 * E2E harness for `?note=` on the Documents page (driven by
 * `documents-deeplink.electron.mjs`).
 *
 * The real DocumentsPage, the real editor, the real CSS and the real layout
 * engine run in a window with the IPC bridge stubbed. The page is opened at the
 * address a palette result hands over — `/documents?note=note-atlas` — and the
 * claim is that the named note is the one the operator lands in, not the first
 * note in the tree.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { VaultSnapshot } from "@lifequest/vault-core";
import DocumentsPage from "@/pages/DocumentsPage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });
const NOW = "2026-12-07T10:00:00.000Z";

const NOTE = {
  id: "note-atlas",
  title: "Atlas migration notes",
  bodyMarkdown: "In the migration, keep the schema signed off.\n",
  domainSlugs: ["business"],
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  locked: false,
};

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "harness-vault",
    name: "Harness",
    createdAt: NOW,
  },
  settings: {
    hermesBaseUrl: "http://localhost:8642",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
  },
  domains: [
    {
      slug: "business",
      meta: {
        name: "Business",
        description: null,
        color: null,
        sortOrder: 3,
        archivedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      documents: {},
    },
  ],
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
  documentsDeepLinkReady?: Promise<void>;
  documentsDeepLinkCalls?: string[];
};

const harness = window as unknown as HarnessWindow;
const calls: string[] = [];
harness.documentsDeepLinkCalls = calls;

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
  libraryList: () => ok({ records: [NOTE], skipped: 0 }),
  idealStateList: () => ok([]),
  projectsList: () => ok({ records: [] }),
  libraryGet: (id: string) => {
    calls.push(id);
    return ok(NOTE);
  },
  libraryUpdate: () => ok(NOTE),
  documentGet: () => ok({ title: "", bodyMarkdown: "", locked: false }),
  documentSave: () => ok({ savedAt: NOW }),
  libraryCreate: () => ok(NOTE),
  libraryDelete: () => ok({ deleted: true }),
  librarySetLocked: () => ok(NOTE),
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
if (!root) throw new Error("#root missing from documents-deeplink.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/documents?note=note-atlas"]}>
      <ThemeProvider>
        <VaultProvider>
          <DocumentsPage />
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});
const waitForNote = () => {
  const title = document.querySelector<HTMLInputElement>('input[aria-label="Title"]');
  if (!title || title.value !== NOTE.title) {
    requestAnimationFrame(waitForNote);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForNote);

harness.documentsDeepLinkReady = ready;
