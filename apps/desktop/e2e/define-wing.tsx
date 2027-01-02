/**
 * E2E harness for the redesigned Define wing — driven by `define-wing.electron.mjs`.
 *
 * Mounts the real `AppShell` (real nav rail, wing switcher, `wingForPath`) and
 * the five dedicated Define pages (`BeliefsPage`, `PrinciplesPage`, `PurposePage`,
 * `VisionPage`, `StrategyPage`) plus legacy redirects (`/dream`, `/ideal-state`).
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  MemoryRouter,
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
  type DoctrineRevision,
  type DoctrineSourceRef,
  type IdealStateDocument,
} from "@lifequest/vault-core/pure";
import { version } from "../package.json";
import {
  LAST_VERSION_KEY,
  WHATS_NEW_SEEN_KEY,
  normalizeVersion,
} from "@/lib/whats-new";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import BeliefsPage from "@/pages/BeliefsPage";
import PrinciplesPage from "@/pages/PrinciplesPage";
import PurposePage from "@/pages/PurposePage";
import VisionPage from "@/pages/VisionPage";
import StrategyPage from "@/pages/StrategyPage";
import DocumentsPage from "@/pages/DocumentsPage";
import "@/styles/global.css";

const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

const KINDS = ["premise", "principles", "what", "why", "how"] as const;
type Kind = (typeof KINDS)[number];

const ASSET_IMAGE_ID = "3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a1b";
const ASSET_IMAGE_REF = `asset:${ASSET_IMAGE_ID}`;
const ASSET_IMAGE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const assetImagePng = () =>
  Uint8Array.from(atob(ASSET_IMAGE_PNG_BASE64), (char) => char.charCodeAt(0));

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

const BODIES: Record<Kind, string> = {
  premise:
    "Physical energy compounds faster than willpower.\n\nSleep under 6.5 hours always costs more the next day than the extra hour saved at night.",
  principles:
    "1. Protect the first 90 minutes before checking messages.\n\n2. Never miss twice — return on the very next session without guilt.\n\n3. Sleep is the non-negotiable multiplier.",
  what: "A calm, strong body at 60.\n\nSwim twice a week in the ocean.",
  why: "So the energy I bring to my family and craft outlives every busy season.",
  how: "Three strength sessions and two Zone 2 mornings every week.",
};

function documentFor(slug: string, kind: Kind, index: number) {
  const assetImage =
    slug === "health" && kind === "what"
      ? `\n\n![Doctrine asset](${ASSET_IMAGE_REF})`
      : "";
  return {
    kind,
    title:
      kind === "premise"
        ? `${slug === "health" ? "Health" : "Financial"} Beliefs & Premise`
        : kind === "principles"
          ? `${slug === "health" ? "Health" : "Financial"} Operating Principles`
          : `${slug} — ${kind}`,
    locked: false,
    updatedAt: `2026-12-2${index + 1}T09:00:00.000Z`,
    bodyMarkdown: `${BODIES[kind]}${assetImage}`,
    mtimeMs: 1_700_000_000_000 + index,
  };
}

type DocRecord = ReturnType<typeof documentFor>;
type Docs = Record<string, DocRecord>;

const historyStore: Record<string, DoctrineRevision[]> = {
  "health:premise": [
    {
      id: "rev-premise-2",
      kind: "premise",
      savedAt: "2026-12-28T09:30:00.000Z",
      title: "Health Beliefs & Premise",
      previousTitle: "Health Beliefs & Premise",
      bodyMarkdown: BODIES.premise,
      previousBodyMarkdown:
        "Physical energy compounds faster than willpower.\n\nPush through tired days to stay disciplined.",
      note: "Two Thursdays in a row I trained hard on 5h sleep and wrecked Friday. Sleep beats grit.",
      source: "decision",
      actor: { type: "agent", id: "companion", name: "Hermes" },
      sourceRef: {
        type: "review",
        cadence: "weekly",
        period: "2026-W52",
        label: "Weekly Review · 2026-W52",
      },
    },
    {
      id: "rev-premise-1",
      kind: "premise",
      savedAt: "2026-11-14T18:05:00.000Z",
      title: "Health Beliefs & Premise",
      previousTitle: "Beliefs & Premise",
      bodyMarkdown:
        "Physical energy compounds faster than willpower.\n\nPush through tired days to stay disciplined.",
      previousBodyMarkdown: "Be fit.",
      note: "Post-travel reflection on energy as the base asset.",
      source: "save",
      actor: { type: "user" },
      sourceRef: {
        type: "daily-note",
        date: "2026-11-14",
        label: "Daily Journal · Nov 14",
      },
    },
  ],
  "health:what": [
    {
      id: "rev-what-2",
      kind: "what",
      savedAt: "2026-12-19T09:30:00.000Z",
      title: "health — what",
      previousTitle: "health — what",
      bodyMarkdown: `${BODIES.what}\n\n![Doctrine asset](${ASSET_IMAGE_REF})`,
      previousBodyMarkdown: `A calm, strong body at 60.\n\n![Doctrine asset](${ASSET_IMAGE_REF})`,
      note: "Added ocean swimming after my Dec 18 morning walk.",
      source: "decision",
      actor: { type: "agent", id: "companion", name: "Hermes" },
      sourceRef: {
        type: "daily-note",
        date: "2026-12-18",
        label: "Daily Journal · Dec 18",
      },
    },
    {
      id: "rev-what-1",
      kind: "what",
      savedAt: "2026-01-20T18:05:00.000Z",
      title: "health — what",
      previousTitle: "Vision & Desire",
      bodyMarkdown: `A calm, strong body at 60.\n\n![Doctrine asset](${ASSET_IMAGE_REF})`,
      previousBodyMarkdown: "Be fit.",
      note: "First principles draft.",
      source: "save",
      actor: { type: "user" },
    },
  ],
};

const healthDocs: Docs = Object.fromEntries(
  KINDS.map((kind, index) => [kind, documentFor("health", kind, index)]),
);
const financialDocs: Docs = {};

const idealStateStore: IdealStateDocument[] = [
  {
    id: "scene-tuesday-2029",
    title: "A Tuesday in 2029",
    bodyMarkdown: "Wake at 6:30 without an alarm, walk along the coast, and spend four quiet hours building.",
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-19T08:00:00.000Z",
  },
];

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
  reviews: [
    {
      cadence: "weekly" as const,
      period: "2026-W52",
      completed: true,
      locked: true,
      updatedAt: "2026-12-28T09:00:00.000Z",
      scopes: {},
    },
  ],
  planning: [],
  weeklyFileCount: 0,
};

const SESSION = {
  id: "define-wing-session",
  title: "Define wing",
  preview: "Define wing harness",
  lastActive: 1_700_000_000,
};

const calls: string[] = [];
const mediaReads: string[] = [];
const errors: string[] = [];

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
  onThemesChanged: () => () => {},
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  sessionJournalRead: () =>
    ok({ status: "missing" as const, header: null, turns: [], queue: [], droppedTail: 0 }),
  sessionJournalStatus: () => ok({ status: "missing" as const }),
  dailyNoteList: () =>
    ok([
      {
        date: "2026-12-29",
        updatedAt: "2026-12-29T08:00:00.000Z",
        excerpt: "Morning reflection on sustainable pace.",
      },
    ]),
  documentGet: (slug: string, kind: Kind) => {
    calls.push(`${slug}:${kind}`);
    const domain = DOMAINS.find((d) => d.slug === slug);
    const doc = domain?.documents[kind];
    if (doc) return ok(doc);
    const blank = {
      kind,
      title: `${slug} — ${kind}`,
      locked: false,
      updatedAt: "2026-01-01T00:00:00.000Z",
      bodyMarkdown: "",
      mtimeMs: 1_700_000_000_000,
    };
    if (domain) domain.documents[kind] = blank;
    return ok(blank);
  },
  documentSave: (
    slug: string,
    kind: Kind,
    bodyMarkdown: string,
    title?: string,
    changeNote?: string,
    sourceRef?: DoctrineSourceRef | null,
  ) => {
    calls.push(`documentSave:${slug}:${kind}`);
    const domain = DOMAINS.find((d) => d.slug === slug);
    const existing = domain?.documents[kind];
    const now = "2026-12-30T10:00:00.000Z";
    const nextTitle = title ?? existing?.title ?? kind;
    const prevBody = existing?.bodyMarkdown ?? "";
    const prevTitle = existing?.title ?? kind;
    const updated = {
      kind,
      title: nextTitle,
      locked: existing?.locked ?? false,
      updatedAt: now,
      bodyMarkdown,
      mtimeMs: Date.now(),
    };
    if (domain) domain.documents[kind] = updated;
    const key = `${slug}:${kind}`;
    const list = historyStore[key] ?? [];
    historyStore[key] = [
      {
        id: `rev-${Date.now()}`,
        kind,
        savedAt: now,
        title: nextTitle,
        previousTitle: prevTitle,
        bodyMarkdown,
        previousBodyMarkdown: prevBody,
        note: changeNote ?? null,
        source: "save",
        actor: { type: "user" },
        ...(sourceRef ? { sourceRef } : {}),
      },
      ...list,
    ];
    return ok(updated);
  },
  documentSetLocked: (slug: string, kind: Kind, locked: boolean) => {
    const domain = DOMAINS.find((d) => d.slug === slug);
    const existing = domain?.documents[kind];
    if (!existing) return Promise.resolve({ ok: false as const, error: "NOT_FOUND" });
    const next = { ...existing, locked };
    domain.documents[kind] = next;
    return ok(next);
  },
  documentMediaRead: (slug: string, rel: string) => {
    mediaReads.push(`documentMediaRead:${slug}:${rel}`);
    if (rel === ASSET_IMAGE_REF) {
      return ok({ bytes: assetImagePng(), mime: "image/png" });
    }
    return Promise.resolve({ ok: false as const, error: `Media not found: ${rel}` });
  },
  documentHistory: (slug: string, kind: Kind) => {
    return ok(historyStore[`${slug}:${kind}`] ?? []);
  },
  idealStateList: () =>
    ok(
      idealStateStore.map((d) => ({
        id: d.id,
        title: d.title,
        updatedAt: d.updatedAt,
      })),
    ),
  idealStateGet: (id: string) => {
    const found = idealStateStore.find((d) => d.id === id);
    return found
      ? ok(found)
      : Promise.resolve({ ok: false as const, error: "NOT_FOUND" });
  },
  idealStateCreate: (input: { title: string; bodyMarkdown: string }) => {
    const created: IdealStateDocument = {
      id: `scene-${idealStateStore.length + 1}`,
      title: input.title,
      bodyMarkdown: input.bodyMarkdown,
      createdAt: "2026-12-30T10:00:00.000Z",
      updatedAt: "2026-12-30T10:00:00.000Z",
    };
    idealStateStore.unshift(created);
    return ok(created);
  },
  idealStateUpdate: (id: string, patch: { title?: string; bodyMarkdown?: string }) => {
    const found = idealStateStore.find((d) => d.id === id);
    if (!found) return Promise.resolve({ ok: false as const, error: "NOT_FOUND" });
    if (patch.title !== undefined) found.title = patch.title;
    if (patch.bodyMarkdown !== undefined) found.bodyMarkdown = patch.bodyMarkdown;
    found.updatedAt = "2026-12-30T10:01:00.000Z";
    return ok(found);
  },
  idealStateDelete: (id: string) => {
    const idx = idealStateStore.findIndex((d) => d.id === id);
    if (idx >= 0) idealStateStore.splice(idx, 1);
    return ok({ deleted: true });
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
  defineWingSearch?: string;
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

function RouteProbe() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    harness.defineWingRoute = pathname;
    harness.defineWingSearch = search;
  }, [pathname, search]);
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

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from define-wing.html");

try {
  const currentVersion = normalizeVersion(version);
  window.localStorage.setItem(LAST_VERSION_KEY, currentVersion);
  window.localStorage.setItem(WHATS_NEW_SEEN_KEY, currentVersion);
} catch {
  // Storage may be unavailable
}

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
                      <Route path="/beliefs" element={<BeliefsPage />} />
                      <Route path="/principles" element={<PrinciplesPage />} />
                      <Route path="/purpose" element={<PurposePage />} />
                      <Route path="/vision" element={<VisionPage />} />
                      <Route path="/strategy" element={<StrategyPage />} />
                      <Route path="/dream" element={<Navigate to="/beliefs" replace />} />
                      <Route path="/dream/:slug/:kind" element={<LegacyDoctrineRedirect />} />
                      <Route path="/vision/:slug/:kind" element={<LegacyDoctrineRedirect />} />
                      <Route path="/ideal-state" element={<LegacyIdealStateRedirect />} />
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

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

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
