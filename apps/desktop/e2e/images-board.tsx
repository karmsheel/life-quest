/**
 * E2E harness for Home → Library and the Vision board — driven by
 * `images-board.electron.mjs`.
 *
 * The real shell, the real rail, the real Library page, the real Vision page and
 * the real stylesheet render here; only the IPC bridge is stubbed, and it is a
 * *recording* stub: every method the page calls is listed, and anything else
 * answers a refusal and is NAMED in `imagesBoardUnexpectedCalls`, so a page that
 * grows a dependency this rig does not model fails the run loudly instead of
 * rendering an empty sheet.
 *
 * The stub speaks the ASSET contract (`assetsList` / `assetsRead` / `assetsSave`
 * / `assetsUpdate` / `assetsLinkArea` / `assetsDelete`), because that is what the
 * Library page and the vision board call after the cutover. The vision document
 * still travels through `imagesBoardGet` / `imagesBoardSave`, which is the same
 * pair main answers from `assets/board.json`.
 *
 * ── How this can fail (written before the assertions) ────────────────────────
 *
 *  1. The Home rail entry is missing, misnamed, or points somewhere other than
 *     `/library`, so the operator cannot find the page; or the vision board is
 *     still on the Library page instead of under Vision.
 *  2. The bridge stub stores the bytes it was handed but the page never draws
 *     them: a blob URL that is never made, or an `<img>` that never decodes.
 *  3. The stub does not model a write. An upload would report success and the
 *     library would stay empty; a board save would return the blocks it was
 *     given but never keep them, and "autosave works" would be asserted against
 *     the harness's own lie. Every write mutates the store the reads answer from.
 *  4. A wait resolves against a state that was already true. Every wait is a
 *     predicate chosen to become true only after the action.
 *  5. A hidden Electron window suspends rAF and throttles timers: the driver
 *     appends `disable-backgrounding-occluded-windows` and the window runs with
 *     `backgroundThrottling: false`, so a debounce really is 700 ms.
 *  6. React 19 unmounts the tree when a component throws; readiness would still
 *     resolve and every measurement read null. The driver records console
 *     errors for exactly this.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Asset, AssetKind, VisionBoardBlock } from "@lifequest/vault-core";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import LibraryPage from "@/pages/LibraryPage";
import VisionPage from "@/pages/VisionPage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import "@/styles/global.css";

const skinName = applyAppSkin("dark");

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

type WriteCall =
  | { op: "save"; id: string; name: string; mime: string; bytes: number }
  | { op: "link"; id: string; url: string }
  | { op: "update"; id: string; caption: string | null; name: string | null }
  | { op: "linkArea"; id: string; areaSlug: string }
  | { op: "delete"; id: string }
  | { op: "board"; blocks: number; kinds: string[] };

type HarnessWindow = Window & {
  imagesBoardReady?: boolean;
  imagesBoardSkin?: string;
  imagesBoardRoute?: string;
  imagesBoardCalls?: string[];
  imagesBoardUnexpectedCalls?: string[];
  imagesBoardWrites?: WriteCall[];
  imagesBoardFailNextWrite?: boolean;
  imagesBoardSnapshot?: () => {
    images: Asset[];
    blocks: VisionBoardBlock[];
    bytes: Record<string, number>;
  };
};

const harness = window as HarnessWindow;
harness.imagesBoardCalls = [];
harness.imagesBoardUnexpectedCalls = [];
harness.imagesBoardWrites = [];
harness.imagesBoardFailNextWrite = false;

/** The ids the stub mints. Shaped like the vault's uuids, so the board's own
 *  validation of an image block's id accepts them. */
const UUID = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
let nextAsset = 1;

const assets = new Map<string, Asset>();
const bytesById = new Map<string, Uint8Array>();
let board: VisionBoardBlock[] = [];

function snapshot() {
  return {
    images: [...assets.values()],
    blocks: board.map((block) => ({ ...block })),
    bytes: Object.fromEntries(bytesById),
  };
}
harness.imagesBoardSnapshot = snapshot;

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

/** The kind the store would sniff, approximated for a stub: PNG bytes announce
 *  themselves, anything else is decided by its declared mime. */
function kindOf(name: string, mime: string, bytes: Uint8Array): AssetKind {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50) return "image";
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (/\.(md|txt|csv|json|docx?|xlsx?|pptx?)$/i.test(name)) return "document";
  return "other";
}

const SESSION = {
  id: "harness-session",
  title: "Harness",
  preview: "Library rig",
  lastActive: 1_700_000_000,
};

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "library-vault",
    name: "Library Rig",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
  },
  domains: [
    {
      slug: "health",
      meta: {
        name: "Health",
        description: null,
        color: null,
        sortOrder: 0,
        archivedAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      documents: {
        what: {
          kind: "what",
          title: "Vision & Desire",
          bodyMarkdown: "A body that carries me through the years.",
          locked: false,
          updatedAt: "2026-09-30T09:00:00.000Z",
        },
      },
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
};

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  domainGetActive: () => ok(null),
  domainSetActive: () => ok(null),
  companionSessionsList: () => ok([SESSION]),
  companionSessionCreate: () => ok(SESSION),
  companionSessionMessages: () => ok([]),
  companionModelOptions: () =>
    ok({ providers: [], current: { model: "harness", provider: "harness" } }),
  pinsList: () => ok({ pins: [], locked: false }),
  decisionList: () => ok([]),
  onCompanionStream: () => () => {},
  // The shell's theme provider subscribes on mount and expects the unsubscribe
  // back; a stub that answers a Promise here unmounts the whole tree.
  themesList: () => Promise.resolve(ok([])),
  themeGetState: () => Promise.resolve(ok({ keptFile: null })),
  themeSyncLive: () => Promise.resolve(ok(null)),
  onThemesChanged: () => () => {},
  receiptReady: () => Promise.resolve(ok(false)),
  sessionJournalRead: () => Promise.resolve(fail("no journal in this harness")),
  sessionJournalStatus: () => Promise.resolve(ok({ status: "ok" })),
  sessionPendingDecisions: () => Promise.resolve(ok([])),

  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },

  assetsList: (filter?: { kind?: AssetKind }) => {
    harness.imagesBoardCalls?.push(`assetsList${filter?.kind ? `:${filter.kind}` : ""}`);
    const all = [...assets.values()].filter((asset) => !filter?.kind || asset.kind === filter.kind);
    return Promise.resolve(ok(all.map((asset) => ({ ...asset }))));
  },

  assetsGet: (id: string) => {
    harness.imagesBoardCalls?.push(`assetsGet:${id}`);
    const found = assets.get(id);
    return Promise.resolve(found ? ok({ ...found }) : fail("Asset not found"));
  },

  assetsSave: (input: {
    bytes?: Uint8Array;
    url?: string;
    name?: string;
    mime?: string;
    caption?: string;
    areaSlugs?: string[];
    tags?: string[];
    width?: number | null;
    height?: number | null;
  }) => {
    harness.imagesBoardCalls?.push(`assetsSave:${input.name ?? input.url ?? "?"}`);
    if (input.url !== undefined && input.bytes === undefined) {
      const id = UUID(nextAsset++);
      const asset: Asset = {
        id,
        relPath: null,
        name: input.name?.trim() || input.url,
        mime: "text/uri-list",
        kind: "link",
        bytes: 0,
        sha256: null,
        width: null,
        height: null,
        caption: input.caption ?? "",
        url: input.url,
        areaSlugs: input.areaSlugs ?? [],
        projectIds: [],
        tags: input.tags ?? [],
        source: { kind: "upload" },
        createdAt: new Date().toISOString(),
      };
      assets.set(id, asset);
      harness.imagesBoardWrites?.push({ op: "link", id, url: input.url });
      return Promise.resolve(ok({ ...asset }));
    }
    const bytes = input.bytes;
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      return Promise.resolve(fail("That file is empty."));
    }
    const name = input.name?.trim() || "file.png";
    const mime = input.mime ?? "image/png";
    const kind = kindOf(name, mime, bytes);
    const ext = EXT[mime] ?? "bin";
    const id = UUID(nextAsset++);
    const asset: Asset = {
      id,
      relPath: `assets/files/${id}/${name.endsWith(`.${ext}`) ? name : `${name}.${ext}`}`,
      name,
      mime,
      kind,
      bytes: bytes.byteLength,
      sha256: `sha-${id}`,
      width: input.width ?? null,
      height: input.height ?? null,
      caption: input.caption ?? "",
      url: null,
      areaSlugs: input.areaSlugs ?? [],
      projectIds: [],
      tags: input.tags ?? [],
      source: { kind: "upload" },
      createdAt: new Date().toISOString(),
    };
    assets.set(id, asset);
    bytesById.set(id, bytes);
    harness.imagesBoardWrites?.push({
      op: "save",
      id,
      name: asset.name,
      mime,
      bytes: asset.bytes,
    });
    return Promise.resolve(ok({ ...asset }));
  },

  assetsRead: (id: string) => {
    harness.imagesBoardCalls?.push(`assetsRead:${id}`);
    const asset = assets.get(id);
    const bytes = bytesById.get(id);
    if (!asset || !bytes) return Promise.resolve(fail("That file is missing from the vault."));
    return Promise.resolve(ok({ bytes, mime: asset.mime, name: asset.name }));
  },

  assetsUpdate: (id: string, patch: { name?: string; caption?: string; tags?: string[] }) => {
    harness.imagesBoardCalls?.push(`assetsUpdate:${id}`);
    const existing = assets.get(id);
    if (!existing) return Promise.resolve(fail("Asset not found"));
    const next: Asset = {
      ...existing,
      name: patch.name === undefined ? existing.name : patch.name,
      caption: patch.caption === undefined ? existing.caption : patch.caption,
      tags: patch.tags === undefined ? existing.tags : patch.tags,
    };
    assets.set(id, next);
    harness.imagesBoardWrites?.push({
      op: "update",
      id,
      caption: patch.caption ?? null,
      name: patch.name ?? null,
    });
    return Promise.resolve(ok({ ...next }));
  },

  assetsLinkArea: (id: string, areaSlug: string) => {
    harness.imagesBoardCalls?.push(`assetsLinkArea:${id}:${areaSlug}`);
    const existing = assets.get(id);
    if (!existing) return Promise.resolve(fail("Asset not found"));
    const next: Asset = {
      ...existing,
      areaSlugs: existing.areaSlugs.includes(areaSlug)
        ? existing.areaSlugs
        : [...existing.areaSlugs, areaSlug],
    };
    assets.set(id, next);
    harness.imagesBoardWrites?.push({ op: "linkArea", id, areaSlug });
    return Promise.resolve(ok({ ...next }));
  },

  assetsDelete: (id: string) => {
    harness.imagesBoardCalls?.push(`assetsDelete:${id}`);
    if (!assets.has(id)) return Promise.resolve(fail("Asset not found"));
    assets.delete(id);
    bytesById.delete(id);
    harness.imagesBoardWrites?.push({ op: "delete", id });
    return Promise.resolve(ok({ id }));
  },

  imagesBoardGet: () => {
    harness.imagesBoardCalls?.push("imagesBoardGet");
    return Promise.resolve(
      ok({ blocks: board.map((block) => ({ ...block })), updatedAt: new Date().toISOString() }),
    );
  },

  imagesBoardSave: (input: { blocks: VisionBoardBlock[] }) => {
    harness.imagesBoardCalls?.push(`imagesBoardSave:${input.blocks.length}`);
    if (harness.imagesBoardFailNextWrite) {
      harness.imagesBoardFailNextWrite = false;
      return Promise.resolve(fail("The vault refused the write"));
    }
    board = input.blocks.map((block) => ({ ...block }));
    harness.imagesBoardWrites?.push({
      op: "board",
      blocks: board.length,
      kinds: board.map((block) => block.kind),
    });
    return Promise.resolve(
      ok({ blocks: board.map((block) => ({ ...block })), updatedAt: new Date().toISOString() }),
    );
  },
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return (...args: unknown[]) => {
      const name = String(prop);
      harness.imagesBoardUnexpectedCalls?.push(name);
      void args;
      return Promise.resolve(fail(`unmodelled bridge call: ${name}`));
    };
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from images-board.html");

function RouteProbe() {
  const { pathname } = useLocation();
  // Written from an effect, not from render: `navigate` runs in a transition, and
  // a render-phase write would publish the new path before the page commits.
  useEffect(() => {
    harness.imagesBoardRoute = pathname;
  }, [pathname]);
  return null;
}

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/library"]}>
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
                      <Route
                        path="/home"
                        element={
                          <div className="stub-page">
                            <h1 className="stub-page__title">Dashboard</h1>
                          </div>
                        }
                      />
                      <Route path="/library" element={<LibraryPage />} />
                      <Route path="/vision" element={<VisionPage />} />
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

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

const waitForPage = () => {
  const rail = document.querySelector(".nav-rail");
  const page = document.querySelector(".images-studio");
  const library = document.querySelector('[data-testid="library"]');
  // The library's own first read has landed: the Library page is the store and
  // nothing else now, so its settled state is the empty card or the grid — not a
  // vision board (that lives on the Vision page).
  const settled =
    document.querySelector('[data-testid="library-empty"]') ||
    document.querySelector('[data-testid="library-grid"]');
  if (!rail || !page || !library || !settled) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);

harness.imagesBoardReady = false;
void ready.then(() => {
  harness.imagesBoardReady = true;
});
harness.imagesBoardSkin = skinName;
