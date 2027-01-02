/**
 * Typed E2E mock bridge factory (P4).
 *
 * Replaces hand-rolled `Record<string, unknown>` + `as unknown as LifequestApi`
 * boilerplate across `apps/desktop/e2e/*.tsx` harnesses with ONE factory typed
 * strictly against `LifequestApi`:
 *
 *  - Every override method name, parameter list, and return shape is checked
 *    at compile time by `tsconfig.e2e.json` (run in `npm run typecheck`).
 *  - Synchronous return values on async IPC overrides (e.g. `() => ok(snap)`)
 *    are automatically wrapped in `Promise.resolve(...)` so `.then()` callers
 *    never fail at runtime.
 *  - Shell-level defaults (`windowChrome`, `on*` subscribers, theme/vault/dock
 *    reads) live in one place, so adding a boot-time provider call never forces
 *    manual edits across dozens of rigs.
 *  - Strict recording mode (`defaults: false`) records every unmodelled call
 *    in `unexpectedCalls` / `onUnexpectedCall` while returning a safe no-op
 *    unsubscribe for `on*` subscribers and `{ ok: false }` for IPC calls.
 */
import {
  DEFAULT_DECISION_INBOX_SETTINGS,
  DEFAULT_REVIEW_AVAILABILITY,
  type DoctrineDocument,
  type DocumentKind,
  type DomainMeta,
  type DomainRecord,
  type OnboardingRecord,
  type Result,
  type VaultSettings,
  type VaultSnapshot,
} from "@lifequest/vault-core/pure";
import type { MapStoreState } from "@lifequest/vault-core";
import type { HermesSession, LifequestApi } from "../src/vite-env";

/** Convenience Result constructors shared by E2E harnesses. */
export const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
export const fail = (error: string): Result<never> => ({ ok: false, error });

type AsyncFriendlyFn<F> = F extends (...args: infer A) => Promise<infer R>
  ? (...args: A) => R | Promise<R>
  : F;

type NestedOverride<T> = {
  [K in keyof T]?: AsyncFriendlyFn<T[K]>;
};

/**
 * Strictly typed partial override map for `LifequestApi`.
 *
 * Async IPC methods accept either `R` or `Promise<R>` (normalized to a Promise
 * at runtime), and nested sub-APIs (`windowChrome`, `phone`) accept partial
 * overrides merged over their defaults.
 */
export type MockBridgeOverrides = {
  [K in keyof LifequestApi]?: LifequestApi[K] extends (...args: never[]) => unknown
    ? AsyncFriendlyFn<LifequestApi[K]>
    : LifequestApi[K] extends Record<string, unknown>
      ? NestedOverride<LifequestApi[K]>
      : LifequestApi[K];
};

export type MockBridgeCall = {
  name: string;
  args: unknown[];
};

export interface MockBridgeOptions {
  /**
   * Include shell-default methods (`windowChrome`, `on*` subscribers, empty
   * lists for theme/vault/dock reads). Defaults to `true`. Set `false` for
   * strict recording-stub rigs that explicitly enumerate every allowed call.
   */
  defaults?: boolean;
  /** Called whenever a surface invokes a bridge method not in overrides/defaults. */
  onUnexpectedCall?: (name: string, args: unknown[]) => void;
  /** Called on every bridge method invocation. */
  onCall?: (name: string, args: unknown[]) => void;
}

export interface InstallMockBridgeOptions extends MockBridgeOptions {
  /** Target window object; defaults to global `window`. */
  target?: Window;
}

export interface MockBridgeHandle {
  /** Typed `LifequestApi` proxy ready to assign to `window.lifequest`. */
  readonly bridge: LifequestApi;
  /** Every bridge call observed on this instance, in order. */
  readonly calls: MockBridgeCall[];
  /** Every unmodelled method name observed on this instance, in order. */
  readonly unexpectedCalls: string[];
  /** Install this bridge onto `window.lifequest` (or a custom target). */
  readonly install: (target?: Window) => LifequestApi;
}

const DEFAULT_WINDOW_CHROME: LifequestApi["windowChrome"] = {
  get: () => Promise.resolve({ overlay: true, platform: "win32" }),
  setTitleBarOverlay: () => Promise.resolve(),
  minimize: () => {},
  toggleMaximize: () => {},
  close: () => {},
  isMaximized: () => Promise.resolve(false),
  onMaximizeChange: () => () => {},
};

const DEFAULT_VOICE_STATE: Awaited<ReturnType<LifequestApi["voice"]["state"]>> = {
  settings: {
    schemaVersion: 1,
    sttPackId: "en-ru-uk",
    sttLanguage: "en",
    phoneTranscriptionMode: "auto",
    idleUnloadMs: 300_000,
    ttsVoiceId: "arthur",
    ttsLanguage: "en",
    ttsAutoSpeak: false,
  },
  packs: [],
  runtimeAvailable: true,
  runtimeLoaded: false,
  runtimeVariant: null,
  activeDictationId: null,
  downloadingPackId: null,
  modelsDir: "C:\\harness\\userData\\voice-models\\tinyasr",
  tts: {
    workerAvailable: true,
    workerLoaded: false,
    modelsInstalled: false,
    cloningInstalled: false,
    hasHfToken: false,
    downloading: false,
    speakingId: null,
    stockVoices: [],
    customVoices: [],
    languages: [{ code: "en", label: "English" }],
    modelsDir: "C:\\harness\\userData\\voice-models\\neutts-mini-1",
  },
};

const DEFAULT_VOICE: LifequestApi["voice"] = {
  state: () => Promise.resolve(DEFAULT_VOICE_STATE),
  updateSettings: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  downloadPack: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  removePack: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  dictationStart: () =>
    Promise.resolve(
      fail("No local speech model is installed. Open Settings → Voice to install TinyASR."),
    ),
  dictationChunk: () =>
    Promise.resolve(ok({ committedText: "", partialText: "" })),
  dictationStop: () => Promise.resolve(ok({ text: "" })),
  transcribeWav: () =>
    Promise.resolve(
      fail("No local speech model is installed. Open Settings → Voice to install TinyASR."),
    ),
  ttsSetHfToken: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  ttsClearHfToken: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  ttsDownloadModels: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  ttsRemoveModels: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  ttsSpeak: () =>
    Promise.resolve(
      fail(
        "NeuTTS Mini 1 models are not installed. Open Settings → Voice to download them.",
      ),
    ),
  ttsStop: () => Promise.resolve(ok(undefined)),
  ttsCloneVoice: () =>
    Promise.resolve(
      fail(
        "Voice cloning needs the optional encoder (~50 MB). Re-download NeuTTS Mini 1 with the cloning encoder enabled.",
      ),
    ),
  ttsDeleteCustomVoice: () => Promise.resolve(ok(DEFAULT_VOICE_STATE)),
  onEvent: () => () => {},
};

const DEFAULT_BRIDGE_HANDLERS: Partial<LifequestApi> = {
  vaultGetSnapshot: () => Promise.resolve(ok(null)),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => {},
  onVaultDataChanged: () => () => {},
  onThemesChanged: () => () => {},
  onExtensionsUpdated: () => () => {},
  extensionsList: () => Promise.resolve(ok([])),
  extensionsCatalog: () =>
    Promise.resolve(ok({ packages: [], checkedAt: "2026-01-01T00:00:00.000Z", errors: [] })),
  extensionsCheckUpdates: () =>
    Promise.resolve(
      ok({
        checkedAt: "2026-01-01T00:00:00.000Z",
        updated: [],
        availableUpdates: [],
        errors: [],
      }),
    ),
  onCompanionStream: () => () => {},
  onCompanionStatusChanged: () => () => {},
  onCompanionHarnessChanged: () => () => {},
  onCompanionSessionChanged: () => () => {},
  onUpdateProgress: () => () => {},
  onUpdateDecision: () => () => {},
  themesList: () => Promise.resolve(ok([])),
  themeGetState: () => Promise.resolve(ok({ keptFile: null })),
  themeSyncLive: () => Promise.resolve(ok(true)),
  domainGetActive: () => Promise.resolve(null),
  domainSetActive: () => Promise.resolve(ok(null)),
  pinsList: () => Promise.resolve(ok({ pins: [], locked: false })),
  decisionList: () => Promise.resolve(ok([])),
  automationList: () => Promise.resolve(ok([])),
  companionSessionsList: () => Promise.resolve(ok([])),
  companionSessionMessages: () => Promise.resolve(ok([])),
  companionModelOptions: () =>
    Promise.resolve(
      ok({
        providers: [],
        current: { model: "harness", provider: "harness" },
      }),
    ),
  sessionJournalRead: () => Promise.resolve(fail("Session journal not found")),
  documentHistory: () => Promise.resolve(ok([])),
  aboutMeHistory: () => Promise.resolve(ok([])),
  sessionPendingDecisions: () =>
    Promise.resolve(ok({ bySession: {}, pendingIds: [], counts: {} })),
  receiptReady: () => Promise.resolve(ok(false)),
  deadlineGetDismissed: () => Promise.resolve(ok(null)),
  calendarList: () => Promise.resolve(ok({ calendars: [], events: [] })),
  calendarAdd: () => Promise.resolve(ok({ calendars: [], events: [] })),
  calendarUpdate: () => Promise.resolve(ok({ calendars: [], events: [] })),
  calendarRemove: () => Promise.resolve(ok({ calendars: [], events: [] })),
  calendarSync: () => Promise.resolve(ok({ calendars: [], events: [] })),
  visionGenerateImage: () =>
    Promise.resolve(fail("Image generation is not configured in this harness.")),
  windowChrome: DEFAULT_WINDOW_CHROME,
  voice: DEFAULT_VOICE,
};

/** Every key provided by the default shell bridge — checked against preload.ts in tests. */
export const DEFAULT_BRIDGE_KEYS: readonly (keyof LifequestApi)[] = Object.keys(
  DEFAULT_BRIDGE_HANDLERS,
) as (keyof LifequestApi)[];

function isSubscriberName(name: string): boolean {
  return /^on[A-Z]/.test(name);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function wrapMethod(
  name: string,
  fn: (...args: unknown[]) => unknown,
  calls: MockBridgeCall[],
  onCall: ((name: string, args: unknown[]) => void) | undefined,
  syncReturnAllowed: boolean,
): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    calls.push({ name, args });
    onCall?.(name, args);
    const out = fn(...args);
    if (syncReturnAllowed || isPromiseLike(out)) return out;
    return Promise.resolve(out);
  };
}

function mergeNestedObject(
  namespace: string,
  base: Record<string, unknown> | undefined,
  override: Record<string, unknown>,
  calls: MockBridgeCall[],
  unexpectedCalls: string[],
  options: MockBridgeOptions,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(base ?? {}), ...override };
  const syncKeys = new Set(["minimize", "toggleMaximize", "close"]);
  return new Proxy(merged, {
    get(target, prop) {
      if (typeof prop === "symbol") return undefined;
      const fullName = `${namespace}.${prop}`;
      const found = target[prop];
      if (typeof found === "function") {
        return wrapMethod(
          fullName,
          found as (...args: unknown[]) => unknown,
          calls,
          options.onCall,
          syncKeys.has(prop) || isSubscriberName(prop),
        );
      }
      if (found !== undefined) return found;
      return (...args: unknown[]) => {
        calls.push({ name: fullName, args });
        options.onCall?.(fullName, args);
        unexpectedCalls.push(fullName);
        options.onUnexpectedCall?.(fullName, args);
        if (isSubscriberName(prop)) return () => {};
        return Promise.resolve(fail(`unmodelled bridge call: ${fullName}`));
      };
    },
    has: () => true,
  });
}

/**
 * Create a strictly-typed recording mock of `LifequestApi`.
 */
export function createMockBridge(
  overrides: MockBridgeOverrides = {},
  options: MockBridgeOptions = {},
): MockBridgeHandle {
  const useDefaults = options.defaults !== false;
  const calls: MockBridgeCall[] = [];
  const unexpectedCalls: string[] = [];

  const resolved: Record<string, unknown> = {};
  if (useDefaults) {
    Object.assign(resolved, DEFAULT_BRIDGE_HANDLERS);
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue;
    if (
      (key === "windowChrome" || key === "phone" || key === "voice") &&
      value !== null &&
      typeof value === "object"
    ) {
      const base = useDefaults
        ? (DEFAULT_BRIDGE_HANDLERS[key as keyof LifequestApi] as Record<string, unknown> | undefined)
        : undefined;
      resolved[key] = mergeNestedObject(
        key,
        base,
        value as Record<string, unknown>,
        calls,
        unexpectedCalls,
        options,
      );
      continue;
    }
    resolved[key] = value;
  }

  // Wrap default windowChrome & voice if not overridden so calls are recorded.
  if (useDefaults && !("windowChrome" in overrides)) {
    resolved.windowChrome = mergeNestedObject(
      "windowChrome",
      DEFAULT_WINDOW_CHROME as unknown as Record<string, unknown>,
      {},
      calls,
      unexpectedCalls,
      options,
    );
  }
  if (useDefaults && !("voice" in overrides)) {
    resolved.voice = mergeNestedObject(
      "voice",
      DEFAULT_VOICE as unknown as Record<string, unknown>,
      {},
      calls,
      unexpectedCalls,
      options,
    );
  }

  const proxy = new Proxy(resolved, {
    get(target, prop) {
      if (typeof prop === "symbol") return undefined;
      const name = String(prop);
      const found = target[name];
      if (typeof found === "function") {
        return wrapMethod(
          name,
          found as (...args: unknown[]) => unknown,
          calls,
          options.onCall,
          isSubscriberName(name),
        );
      }
      if (found !== undefined) return found;
      return (...args: unknown[]) => {
        calls.push({ name, args });
        options.onCall?.(name, args);
        unexpectedCalls.push(name);
        options.onUnexpectedCall?.(name, args);
        if (isSubscriberName(name)) return () => {};
        return Promise.resolve(fail(`unmodelled bridge call: ${name}`));
      };
    },
    has: () => true,
  }) as unknown as LifequestApi;

  const install = (target?: Window): LifequestApi => {
    const win = target ?? window;
    win.lifequest = proxy;
    return proxy;
  };

  return { bridge: proxy, calls, unexpectedCalls, install };
}

/**
 * Build and immediately install a typed `LifequestApi` mock onto `window.lifequest`.
 */
export function installMockBridge(
  overrides: MockBridgeOverrides = {},
  options: InstallMockBridgeOptions = {},
): MockBridgeHandle {
  const handle = createMockBridge(overrides, options);
  handle.install(options.target);
  return handle;
}

// ── Typed fixture builders ───────────────────────────────────────────────────
// One canonical place for minimal valid vault/session records, so adding a
// required field to `VaultSettings`, `OnboardingRecord`, or `MapStoreState`
// updates here once instead of breaking dozens of harnesses.

export function mockVaultSettings(overrides: Partial<VaultSettings> = {}): VaultSettings {
  return {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
    chatQuestions: [],
    decisionInbox: { ...DEFAULT_DECISION_INBOX_SETTINGS },
    reviewAvailability: { ...DEFAULT_REVIEW_AVAILABILITY },
    agentScopes: [],
    ...overrides,
  };
}

export function mockMapState(overrides: Partial<MapStoreState> = {}): MapStoreState {
  return {
    dayTypes: [],
    defaultWeek: {
      dayTypeByWeekday: [null, null, null, null, null, null, null],
      weeklyItems: [],
    },
    years: [],
    tasks: [],
    recurring: [],
    liveDays: {},
    aboutMe: "",
    ...overrides,
  };
}

export function mockOnboardingRecord(
  overrides: Partial<OnboardingRecord> = {},
): OnboardingRecord {
  return {
    status: "completed",
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:05:00.000Z",
    unlockedAreas: [],
    ...overrides,
  };
}

export function mockVaultSnapshot(overrides: Partial<VaultSnapshot> = {}): VaultSnapshot {
  return {
    rootPath: "C:\\harness\\vault",
    lifequest: {
      schemaVersion: 1,
      id: "harness-vault",
      name: "Harness Vault",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    settings: mockVaultSettings(),
    domains: [],
    agents: [],
    decisions: [],
    log: [],
    map: mockMapState(),
    mapError: null,
    goals: [],
    goalsError: null,
    reviews: [],
    planning: [],
    weeklyFileCount: 0,
    onboarding: mockOnboardingRecord(),
    onboardingProposal: null,
    ...overrides,
  };
}

export function mockHermesSession(overrides: Partial<HermesSession> = {}): HermesSession {
  return {
    id: "harness-session",
    title: "Harness",
    preview: "Harness session",
    lastActive: 1_700_000_000,
    pinned: false,
    archived: false,
    model: null,
    source: "local",
    ...overrides,
  };
}

function emptyDoc(kind: DocumentKind): DoctrineDocument {
  return {
    kind,
    title: kind.toUpperCase(),
    locked: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    bodyMarkdown: "",
    mtimeMs: 0,
  };
}

export function mockDomainRecord(
  slug: string,
  overrides: {
    name?: string;
    meta?: Partial<DomainMeta>;
    documents?: Partial<Record<DocumentKind, Partial<DoctrineDocument>>>;
  } = {},
): DomainRecord {
  const now = "2026-01-01T00:00:00.000Z";
  const label = overrides.name ?? slug.charAt(0).toUpperCase() + slug.slice(1);
  const docs: Record<DocumentKind, DoctrineDocument> = {
    premise: { ...emptyDoc("premise"), ...(overrides.documents?.premise ?? {}) },
    principles: { ...emptyDoc("principles"), ...(overrides.documents?.principles ?? {}) },
    what: { ...emptyDoc("what"), ...(overrides.documents?.what ?? {}) },
    why: { ...emptyDoc("why"), ...(overrides.documents?.why ?? {}) },
    how: { ...emptyDoc("how"), ...(overrides.documents?.how ?? {}) },
  };
  return {
    slug,
    meta: {
      name: label,
      description: null,
      color: null,
      sortOrder: 0,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      ...(overrides.meta ?? {}),
    },
    documents: docs,
  };
}
