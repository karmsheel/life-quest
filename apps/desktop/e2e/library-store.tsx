/**
 * E2E harness for Home → Library over a REAL migrated vault — driven by
 * `library-store.electron.mjs`.
 *
 * The difference from the other library harness: the assets this page draws are
 * not a fixture. The driver seeds a vault on disk, runs the real consolidation
 * (`consolidateLibrary`) over it, reads the resulting `assets/index.json` and the
 * bytes beside it, and hands both to this page through `window.libraryStoreSeed`.
 * So what renders here is the store the migration actually produced, including
 * the files it merged and the one index row whose bytes the driver deliberately
 * removed to prove a missing file is DRAWN, not dropped.
 *
 * The bridge is still a recording stub — anything unmodelled answers a refusal
 * and is NAMED — but every read it answers comes from that seeded store, and
 * every write mutates it, so a caption edit or a removal is real to the page.
 */
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Asset, AssetKind } from "@lifequest/vault-core";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import LibraryPage from "@/pages/LibraryPage";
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

type SeedRecord = {
  asset: Asset;
  /** The file's bytes as base64, or null when the driver deleted them. */
  base64: string | null;
  /** Optional simulated reference label that refuses deletion until `unlink: true`. */
  referencedBy?: string | null;
};

type HarnessWindow = Window & {
  libraryStoreReady?: boolean;
  libraryStoreSkin?: string;
  libraryStoreRoute?: string;
  libraryStoreCalls?: string[];
  libraryStoreUnexpectedCalls?: string[];
  libraryStoreWrites?: Array<Record<string, unknown>>;
  libraryStoreSeed?: (records: SeedRecord[]) => void;
  libraryStoreSnapshot?: () => { assets: Asset[]; missing: string[]; reads: string[] };
  libraryStoreSeeded?: number;
};

const harness = window as HarnessWindow;
harness.libraryStoreCalls = [];
harness.libraryStoreUnexpectedCalls = [];
harness.libraryStoreWrites = [];
harness.libraryStoreSeeded = 0;

const assets = new Map<string, Asset>();
const bytesById = new Map<string, Uint8Array>();
/** Index rows whose file the driver removed: the page must draw them as missing. */
const missing = new Set<string>();
const referencedBy = new Map<string, string>();
const reads: string[] = [];

harness.libraryStoreSnapshot = () => ({
  assets: [...assets.values()],
  missing: [...missing],
  reads: [...reads],
});

function decode(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

let pendingSeed: SeedRecord[] | null = null;
let mounted = false;
const setSeedListener = { current: (_records: SeedRecord[]) => {} };

harness.libraryStoreSeed = (records) => {
  assets.clear();
  bytesById.clear();
  missing.clear();
  referencedBy.clear();
  reads.length = 0;
  for (const record of records) {
    assets.set(record.asset.id, { ...record.asset });
    if (record.base64 === null) missing.add(record.asset.id);
    else bytesById.set(record.asset.id, decode(record.base64));
    if (record.referencedBy) referencedBy.set(record.asset.id, record.referencedBy);
  }
  harness.libraryStoreSeeded = records.length;
  if (!mounted) {
    // Seeded before the tree mounted: mount it now, and its first read finds the
    // store. `pendingSeed` carries the records into the component's initial state.
    mounted = true;
    pendingSeed = records;
    mount();
    return;
  }
  setSeedListener.current(records);
};

const SESSION = {
  id: "harness-session",
  title: "Harness",
  preview: "Library store rig",
  lastActive: 1_700_000_000,
};

const SNAPSHOT = {
  rootPath: "C:\\harness\\vault",
  lifequest: {
    schemaVersion: 1,
    id: "library-store-vault",
    name: "Library Store Rig",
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
  map: {
    dayTypes: [],
    defaultWeek: { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
    years: [],
    tasks: [],
    recurring: [],
    liveDays: [],
    aboutMe: "Prefer calm mornings and deep focus blocks.",
  },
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
  /**
   * The shell's own doors. The real `AppShell` mounts the theme provider and the
   * chat dock, and both subscribe on mount; a stub that answers a Promise where
   * an unsubscribe function is expected crashes the tree, which is exactly what
   * "unsubscribe is not a function" was.
   */
  themesList: () => Promise.resolve(ok([])),
  themeGetState: () => Promise.resolve(ok({ keptFile: null })),
  themeSyncLive: () => Promise.resolve(ok(true)),
  onThemesChanged: () => () => {},
  sessionPendingDecisions: () =>
    Promise.resolve(ok({ bySession: {}, pendingIds: [], counts: {} })),
  receiptReady: () => Promise.resolve(ok(false)),
  sessionJournalRead: () => Promise.resolve(fail("no journal in this harness")),
  sessionJournalStatus: () => Promise.resolve(ok({ status: "ok" })),

  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => {},
    toggleMaximize: () => {},
    close: () => {},
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => {},
  },

  assetsList: (filter?: { kind?: AssetKind; areaSlug?: string }) => {
    harness.libraryStoreCalls?.push(`assetsList${filter?.kind ? `:${filter.kind}` : ""}`);
    const all = [...assets.values()].filter((asset) => {
      if (filter?.kind && asset.kind !== filter.kind) return false;
      if (filter?.areaSlug && !asset.areaSlugs.includes(filter.areaSlug)) return false;
      return true;
    });
    return Promise.resolve(ok(all.map((asset) => ({ ...asset }))));
  },

  assetsGet: (id: string) => {
    harness.libraryStoreCalls?.push(`assetsGet:${id}`);
    const found = assets.get(id);
    return Promise.resolve(found ? ok({ ...found }) : fail("Asset not found"));
  },

  assetsRead: (id: string) => {
    harness.libraryStoreCalls?.push(`assetsRead:${id}`);
    reads.push(id);
    const asset = assets.get(id);
    const bytes = bytesById.get(id);
    if (!asset || !bytes) return Promise.resolve(fail("That asset is missing from the vault."));
    return Promise.resolve(ok({ bytes, mime: asset.mime, name: asset.name }));
  },

  assetsSave: (input: {
    bytes?: Uint8Array;
    url?: string;
    name?: string;
    mime?: string;
    caption?: string;
  }) => {
    harness.libraryStoreCalls?.push(`assetsSave:${input.name ?? input.url ?? "?"}`);
    const id =
      input.url !== undefined && input.bytes === undefined
        ? "00000000-0000-4000-8000-00000000aaaa"
        : "00000000-0000-4000-8000-00000000bbbb";
    const link = input.url !== undefined && input.bytes === undefined;
    const asset: Asset = {
      id,
      relPath: link ? null : `assets/files/${id}/${input.name ?? "file"}`,
      name: input.name ?? (link ? (input.url as string) : "file"),
      mime: link ? "text/uri-list" : (input.mime ?? "application/octet-stream"),
      kind: link ? "link" : "other",
      bytes: input.bytes?.byteLength ?? 0,
      sha256: null,
      width: null,
      height: null,
      caption: input.caption ?? "",
      url: link ? (input.url as string) : null,
      areaSlugs: [],
      projectIds: [],
      tags: [],
      source: { kind: "upload" },
      createdAt: new Date().toISOString(),
    };
    assets.set(id, asset);
    if (input.bytes) bytesById.set(id, input.bytes);
    harness.libraryStoreWrites?.push({ op: "save", id, name: asset.name });
    return Promise.resolve(ok({ ...asset }));
  },

  assetsUpdate: (id: string, patch: { name?: string; caption?: string; tags?: string[] }) => {
    harness.libraryStoreCalls?.push(`assetsUpdate:${id}`);
    const existing = assets.get(id);
    if (!existing) return Promise.resolve(fail("Asset not found"));
    const next: Asset = {
      ...existing,
      name: patch.name ?? existing.name,
      caption: patch.caption ?? existing.caption,
      tags: patch.tags ?? existing.tags,
    };
    assets.set(id, next);
    harness.libraryStoreWrites?.push({ op: "update", id, caption: patch.caption ?? null });
    return Promise.resolve(ok({ ...next }));
  },

  assetsLinkArea: (id: string, areaSlug: string) => {
    harness.libraryStoreCalls?.push(`assetsLinkArea:${id}:${areaSlug}`);
    const existing = assets.get(id);
    if (!existing) return Promise.resolve(fail("Asset not found"));
    const next: Asset = {
      ...existing,
      areaSlugs: existing.areaSlugs.includes(areaSlug)
        ? existing.areaSlugs
        : [...existing.areaSlugs, areaSlug],
    };
    assets.set(id, next);
    harness.libraryStoreWrites?.push({ op: "linkArea", id, areaSlug });
    return Promise.resolve(ok({ ...next }));
  },

  assetsDelete: (id: string, options?: { unlink?: boolean }) => {
    harness.libraryStoreCalls?.push(
      `assetsDelete:${id}${options?.unlink ? ":unlink" : ""}`,
    );
    if (!assets.has(id)) return Promise.resolve(fail("Asset not found"));
    const ref = referencedBy.get(id);
    if (ref && !options?.unlink) {
      return Promise.resolve(fail(`That asset is still used by ${ref}.`));
    }
    referencedBy.delete(id);
    assets.delete(id);
    bytesById.delete(id);
    missing.delete(id);
    harness.libraryStoreWrites?.push({
      op: "delete",
      id,
      unlink: Boolean(options?.unlink),
    });
    return Promise.resolve(ok(options?.unlink ? { id, unlinked: ref ? 1 : 0 } : { id }));
  },

  libraryList: () =>
    Promise.resolve(
      ok({
        records: [
          {
            id: "note-1",
            title: "Training Plan Notes",
            bodyMarkdown: "Focus on progressive overload.",
            domainSlugs: ["health"],
            locked: false,
            createdAt: "2026-10-01T10:00:00.000Z",
            updatedAt: "2026-10-02T10:00:00.000Z",
            deletedAt: null,
          },
        ],
        skipped: 0,
      }),
    ),

  idealStateList: () =>
    Promise.resolve(
      ok([
        {
          id: "ideal-1",
          title: "Ideal Day",
          bodyMarkdown: "Quiet morning walk.",
          updatedAt: "2026-10-03T10:00:00.000Z",
        },
      ]),
    ),

  projectsList: () =>
    Promise.resolve(
      ok([
        {
          id: "proj-1",
          title: "Half Marathon Prep",
          domainSlug: "health",
          updatedAt: "2026-10-04T10:00:00.000Z",
        },
      ]),
    ),

  dailyNoteList: () =>
    Promise.resolve(
      ok([
        {
          date: "2026-10-05",
          excerpt: "Ran 8 km at sunrise and felt strong.",
        },
      ]),
    ),

  libraryConsolidateDryRun: () =>
    Promise.resolve(
      ok({
        dryRun: true,
        blocked: false,
        startedAt: "2026-10-06T00:00:00.000Z",
        finishedAt: "2026-10-06T00:00:00.000Z",
        journalPath: ".lifequest/migrations/assets-v1.json",
        stores: [],
        totals: {
          files: 0,
          bytes: 0,
          moved: 0,
          deduped: 0,
          resumed: 0,
          referencesRewritten: 0,
          warnings: 0,
          missing: 0,
          unparseable: 0,
        },
        duplicates: [],
        brokenReferences: [],
        refusals: [],
        verified: { checked: 0, verified: 0, failed: [] },
        warnings: [],
        missing: [],
        unparseable: [],
      }),
    ),

  libraryConsolidate: () =>
    Promise.resolve(fail("Nothing left to consolidate in harness")),
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    const found = target[prop as string];
    if (found !== undefined) return found;
    return () => {
      const name = String(prop);
      harness.libraryStoreUnexpectedCalls?.push(name);
      return Promise.resolve(fail(`unmodelled bridge call: ${name}`));
    };
  },
  has: () => true,
});

(window as unknown as { lifequest: unknown }).lifequest = stubbed;

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from library-store.html");

function RouteProbe() {
  const { pathname } = useLocation();
  useEffect(() => {
    harness.libraryStoreRoute = pathname;
  }, [pathname]);
  return null;
}

function Harness() {
  // A seed lands from the driver AFTER the page mounted, so the page is remounted
  // (a new key) once the store it is meant to draw exists.
  const [version, setVersion] = useState(() => (pendingSeed ? 1 : 0));
  const onSeed = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);
  setSeedListener.current = onSeed;
  return (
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
                      <Route path="/library" element={<LibraryPage key={`lib-${version}`} />} />
                    </Route>
                  </Routes>
                </div>
              </div>
            </NavDockProvider>
          </ChatDockProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

/**
 * The tree mounts on the FIRST seed, not on load.
 *
 * The page's opening read answers an empty store, so a tree that mounted before
 * the driver handed the migrated store in would draw zero cards and then have to
 * be told to re-read — and a rig that measures the re-read measures the harness's
 * own plumbing, not the page. Mounting after the seed means the page's first read
 * IS the migrated store.
 */
function mount() {
  createRoot(root).render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  );
}

let settle: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

/**
 * Readiness is "the shell, the Library page, AND a store the driver seeded".
 *
 * The last part matters: the page's first read answers an empty store, so a rig
 * that waited only for the grid would measure the harness's own emptiness.
 */
const waitForPage = () => {
  const rail = document.querySelector(".nav-rail");
  const page = document.querySelector(".images-studio");
  const seeded = (harness.libraryStoreSeeded ?? 0) > 0;
  const settled =
    seeded &&
    (document.querySelector('[data-testid="library-grid"]') ||
      document.querySelector('[data-testid="library-empty"]'));
  if (!rail || !page || !seeded || !settled) {
    requestAnimationFrame(waitForPage);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForPage);

harness.libraryStoreReady = false;
void ready.then(() => {
  harness.libraryStoreReady = true;
});
harness.libraryStoreSkin = skinName;
