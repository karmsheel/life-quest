/**
 * E2E harness for the Define wing — driven by `define-wing.electron.mjs`.
 *
 * The claim under test is a *shape of the app*, so the rig mounts the shipping
 * shell and the shipping pages rather than a description of them: the real
 * `AppShell` (real nav rail with its wing switcher, real `wingForPath`), the real
 * `DreamPage`, `VisionPage`, `DocumentsPage` and `DoctrineEditorPage`.
 *
 * This is a system-in-isolation rig, so the ways it can lie are written down
 * before the assertions:
 *
 *  1. The IPC stub answers a shape the real main process never returns, so a
 *     page throws, React 19 unmounts the tree, and every read comes back `null`.
 *     A driver that only compares lists would then read two absences as equal.
 *     So every stub is a real shape, and the driver asserts each surface's own
 *     marker (a heading, a card title) before it compares anything.
 *  2. React Router navigates inside a transition, so a route read at render time
 *     runs ahead of the DOM: `window.defineWingRoute` is written from an effect,
 *     and still every wait here names the route it is waiting for and polls for
 *     a *change*, never a fixed settle.
 *  3. A click on the already-active wing tab navigates nowhere, so no step
 *     depends on clicking the tab a step already left.
 *  4. The rail has three groups (top-pinned, this wing, bottom-pinned). Reading
 *     "the rail" without scoping to the wing's own section would pass with
 *     Documents sitting in the pinned list, which is not the same claim.
 *  5. Two `h1`s can be on screen (page title and, on the editor route, the
 *     editor's own). Every read is scoped to `[data-page-context-root]` — the
 *     one column the shell declares to be the page.
 *  6. The lens is read from `domainGetActive`, which the stub answers `null`:
 *     Overview lists every live domain, so a page that accidentally showed only
 *     one domain would still look right. The fixture is two live domains and the
 *     driver counts the groups.
 *  7. The bridge has no Electron preload, so anything the shell or the pages
 *     reach for that is not named here must not throw.
 *  8. `MemoryRouter` never touches the window URL, so a deep link cannot be
 *     exercised by typing a hash. The harness takes its entry from `?route=`, and
 *     the driver reloads the page to run the cold-load cases.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { version } from "../package.json";
import {
  LAST_VERSION_KEY,
  WHATS_NEW_SEEN_KEY,
  normalizeVersion,
} from "@/lib/whats-new";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import { DoctrineEditorPage } from "@/components/doctrine/DoctrineEditorPage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import DreamPage from "@/pages/DreamPage";
import VisionPage from "@/pages/VisionPage";
import DocumentsPage from "@/pages/DocumentsPage";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

const KINDS = ["premise", "principles", "what", "why", "how"] as const;
type Kind = (typeof KINDS)[number];

/**
 * A doctrine image saved through the unified asset store.
 *
 * `saveDocumentMedia` returns `asset:<uuid>` for a pasted/dropped picture, and
 * the health `what` document below carries one so the rig can prove the card
 * and the editor both draw it — the markdown renderer used to strip every
 * `asset:` destination. The bytes are a real 1×1 PNG, so the renderer's `<img>`
 * decodes rather than only holding a blob URL.
 */
const ASSET_IMAGE_ID = "3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1b";
const ASSET_IMAGE_REF = `asset:${ASSET_IMAGE_ID}`;
const ASSET_IMAGE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const assetImagePng = () =>
  Uint8Array.from(atob(ASSET_IMAGE_PNG_BASE64), (char) => char.charCodeAt(0));

/**
 * The asset the stubbed `visionGenerateImage` answers with.
 *
 * A real 1×1 PNG bytes-wise and a complete `Asset` record, so the Vision
 * board's new image block can resolve it through `assetsRead` into a `blob:`
 * URL and the rig can prove the picture decodes (`naturalWidth === 1`).
 */
const GENERATED_ASSET_ID = "b7c1e2d3-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const GENERATED_CAPTION = "A calm morning by the sea.";
const generatedAsset = () => ({
  id: GENERATED_ASSET_ID,
  relPath: `assets/files/${GENERATED_ASSET_ID}/vision-generated.png`,
  name: "vision-generated.png",
  mime: "image/png",
  kind: "image" as const,
  bytes: assetImagePng().byteLength,
  sha256: "0".repeat(64),
  width: 1,
  height: 1,
  caption: GENERATED_CAPTION,
  url: null,
  areaSlugs: [],
  projectIds: [],
  tags: ["vision", "ai-generated"],
  source: { kind: "upload" as const },
  createdAt: "2026-01-01T00:00:00.000Z",
});

/** The bodies the fixture hangs on each document, one per kind and domain. */
const BODIES: Record<Kind, string> = {
  premise: "I believe health compounds.",
  principles: "Never trade sleep for a workout; show up on the bad days.",
  what: "A calm, strong body at 60.",
  why: "So the work I do outlives me.",
  how: "Three sessions a week, no exceptions.",
};

function documentFor(slug: string, kind: Kind, index: number) {
  // Health's Vision & Desire carries a saved-image reference: the fixture that
  // proves a doctrine document with `![](asset:<uuid>)` renders the picture on
  // the Vision card and in the editor, with the surrounding text unchanged.
  const assetImage =
    slug === "health" && kind === "what" ? `\n\n![Doctrine asset](${ASSET_IMAGE_REF})` : "";
  return {
    kind,
    title: `${slug} — ${kind}`,
    locked: false,
    updatedAt: `2026-01-0${index + 1}T00:00:00.000Z`,
    bodyMarkdown: `${BODIES[kind]} (${slug})${assetImage}`,
    mtimeMs: 1_700_000_000_000 + index,
  };
}

type Docs = Record<string, ReturnType<typeof documentFor>>;

/**
 * The evolution timeline for `health/what`, newest first: one Decision approval
 * by the companion and one earlier save by the operator, each with a changed
 * line so the collapsible panel's diff has something real to draw.
 */
const DOCTRINE_REVISIONS = [
  {
    id: "rev-what-2",
    kind: "what" as const,
    savedAt: "2026-02-14T09:30:00.000Z",
    title: "health — what",
    previousTitle: "health — what",
    bodyMarkdown: "A calm, strong body at 60.\n\nSwim twice a week.",
    previousBodyMarkdown: "A calm, strong body at 60.",
    note: "Added swimming after it kept me consistent.",
    source: "decision" as const,
    actor: { type: "agent" as const, id: "companion", name: "Hermes" },
  },
  {
    id: "rev-what-1",
    kind: "what" as const,
    savedAt: "2026-01-20T18:05:00.000Z",
    title: "health — what",
    previousTitle: "Vision & Desire",
    bodyMarkdown: "A calm, strong body at 60.",
    previousBodyMarkdown: "Be fit.",
    note: "First principles draft.",
    source: "save" as const,
    actor: { type: "user" as const },
  },
];

const healthDocs: Docs = Object.fromEntries(
  KINDS.map((kind, index) => [kind, documentFor("health", kind, index)]),
);
/** Financial carries no doctrine at all: the pages' own empty state. */
const financialDocs: Docs = {};

/** Two live domains, so a page that dropped one from its list would fail. */
const DOMAINS = [
  {
    slug: "health",
    meta: {
      slug: "health",
      name: "Health",
      description: null,
      color: null,
      sortOrder: 0,
      archivedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    documents: healthDocs,
  },
  {
    slug: "financial",
    meta: {
      slug: "financial",
      name: "Financial",
      description: null,
      color: null,
      sortOrder: 1,
      archivedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    documents: financialDocs,
  },
];

const SNAPSHOT = {
  rootPath: "C:/define-wing-vault",
  lifequest: {
    schemaVersion: 1 as const,
    id: "define-wing-vault",
    name: "Define Wing Vault",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  settings: {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark" as const,
    weekStartDay: "monday" as const,
  },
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

const SESSION = {
  id: "define-wing-session",
  title: "Define wing",
  preview: "Define wing harness",
  lastActive: 1_700_000_000,
};

/** Every `documentGet` the pages ask for, in order — the editor's own read. */
const calls: string[] = [];
/** Every `documentMediaRead` the pages ask for — the Vision card and the editor. */
const mediaReads: string[] = [];
/** Anything the page logged as an error: a stub that lied, or a thrown render. */
const errors: string[] = [];

// A harness that throws before its ready promise settles would otherwise fail
// as "harness never became ready" with no call site on stderr.
window.addEventListener("error", (event) => {
  console.error("define-wing harness error", (event.error && event.error.stack) || event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason as { stack?: string } | undefined;
  console.error("define-wing harness rejection", reason?.stack ?? String(event.reason));
});

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(SNAPSHOT),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  companionSessionsList: () => ok([SESSION]),
  companionSessionCreate: () => ok(SESSION),
  companionSessionMessages: () =>
    ok([{ role: "user" as const, content: "Define wing harness" }]),
  onCompanionStream: () => () => {},
  // The theme provider subscribes to the theme folder and reads it on mount; a
  // missing subscription stub makes the cleanup "unsubscribe is not a function".
  onThemesChanged: () => () => {},
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  // The dock reads the vault's session journal before the gateway. This page has
  // no journal, so it answers `missing` and the 40-message gateway fallback above
  // is what a transcript would draw — only `ok(null)` must never reach the store.
  sessionJournalRead: () =>
    ok({ status: "missing" as const, header: null, turns: [], queue: [], droppedTail: 0 }),
  sessionJournalStatus: () => ok({ status: "missing" as const }),
  documentGet: (slug: string, kind: Kind) => {
    calls.push(`${slug}:${kind}`);
    const domain = DOMAINS.find((d) => d.slug === slug);
    const doc = domain?.documents[kind];
    return doc
      ? ok(doc)
      : Promise.resolve({ ok: false as const, error: "NOT_FOUND" });
  },
  documentMediaRead: (slug: string, rel: string) => {
    mediaReads.push(`documentMediaRead:${slug}:${rel}`);
    if (rel === ASSET_IMAGE_REF) {
      return ok({ bytes: assetImagePng(), mime: "image/png" });
    }
    return Promise.resolve({ ok: false as const, error: `Media not found: ${rel}` });
  },
  documentHistory: (slug: string, kind: Kind) => {
    if (slug === "health" && kind === "what") return ok(DOCTRINE_REVISIONS);
    return ok([]);
  },
  libraryList: () => ok({ records: [], skipped: 0 }),
  assetsList: () => ok([]),
  assetsRead: (id: string) =>
    id === GENERATED_ASSET_ID
      ? ok({ bytes: assetImagePng(), mime: "image/png", name: "vision-generated.png" })
      : Promise.resolve({ ok: false as const, error: "Asset not found" }),
  imagesBoardGet: () => ok({ blocks: [], updatedAt: "2026-01-01T00:00:00.000Z" }),
  imagesBoardSave: (input: {
    blocks?: unknown[];
    layout?: "canvas" | "document";
    domainSlug?: string | null;
  }) => {
    const blocks = Array.isArray(input?.blocks) ? input.blocks : [];
    const layout = input?.layout ?? "canvas";
    calls.push(`imagesBoardSave:${layout}:${blocks.length}`);
    return ok({
      blocks,
      layout,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  },
  visionGenerateImage: (input: {
    prompt: string;
    size?: string;
    model?: string;
    domainSlug?: string | null;
  }) => {
    calls.push(
      `visionGenerateImage:${input?.size ?? ""}:${input?.model ?? ""}:${input?.prompt ?? ""}`,
    );
    return ok({ asset: generatedAsset(), revisedPrompt: GENERATED_CAPTION });
  },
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

const harness = window as unknown as {
  lifequest: unknown;
  defineWingRoute?: string;
  defineWingCalls?: string[];
  defineWingMediaReads?: string[];
  defineWingErrors?: string[];
  defineWingReady?: Promise<void>;
};
harness.lifequest = stubbed;
harness.defineWingCalls = calls;
harness.defineWingMediaReads = mediaReads;
harness.defineWingErrors = errors;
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
  useEffect(() => {
    harness.defineWingRoute = pathname;
  }, [pathname]);
  return null;
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from define-wing.html");

// Keep the post-update What's New sheet closed so the rig's screenshots show
// the Define and Home pages rather than a version-bump modal over them.
try {
  const currentVersion = normalizeVersion(version);
  window.localStorage.setItem(LAST_VERSION_KEY, currentVersion);
  window.localStorage.setItem(WHATS_NEW_SEEN_KEY, currentVersion);
} catch {
  // Storage may be unavailable in a locked-down context.
}

// A cold-load case (a deep link) is how the driver exercises `wingForPath`: the
// entry rides the query string because `MemoryRouter` owns the URL in here.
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
                      <Route
                        path="/home"
                        element={
                          <div className="stub-page">
                            <h1 className="stub-page__title">Dashboard</h1>
                          </div>
                        }
                      />
                      <Route path="/dream" element={<DreamPage />} />
                      <Route
                        path="/dream/:slug/:kind"
                        element={<DoctrineEditorPage backTo="/dream" />}
                      />
                      <Route path="/vision" element={<VisionPage />} />
                      <Route
                        path="/vision/:slug/:kind"
                        element={<DoctrineEditorPage backTo="/vision" />}
                      />
                      <Route path="/documents" element={<DocumentsPage />} />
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

harness.defineWingReady = ready;
