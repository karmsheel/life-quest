/// <reference types="vite/client" />

import type {
  AboutRevision,
  AgentHire,
  Asset,
  AssetFilter,
  AssetSaveInput,
  AssetUpdatePatch,
  CalendarAddInput,
  CalendarUpdateInput,
  ConnectedAgent,
  ConsolidationReport,
  DatabaseListEntry,
  DatabaseMeta,
  DatabaseRow,
  DecisionAmendment,
  DecisionRecord,
  DocumentKind,
  DoctrineDocument,
  DoctrineRevision,
  DoctrineSourceRef,
  DocumentTarget,
  DomainBooksExport,
  DomainMeta,
  DomainRecord,
  ExternalCalendarState,
  GoalsCommand,
  LibraryCreateInput,
  LibraryDocument,
  LibraryListResult,
  LibraryUpdatePatch,
  ManualDecisionRecord,
  OnboardingConfirmOptions,
  OnboardingConfirmResult,
  OnboardingRecord,
  Project,
  ProjectCreateInput,
  SearchHit,
  ProjectListResult,
  ProjectStatus,
  ProjectUpdatePatch,
  ProjectWorkshopConnectorKind,
  ProjectWorkshopMachine,
  ProjectWorkshopRun,
  LifeEvent,
  MapCommand,
  MapStoreState,
  AutomationInput,
  AutomationRecord,
  AutomationRunPatch,
  CareerBook,
  CareerCommand,
  AnalyticsMatrix,
  MetricDefinition,
  MetricDefinitionDraft,
  MetricEventRow,
  MetricEvents,
  PageBlock,
  PageListEntry,
  PageRecord,
  PageWriteResult,
  DailyNote,
  DailyNoteIndexEntry,
  IdealStateCreateInput,
  IdealStateDocument,
  IdealStateIndexEntry,
  IdealStateUpdatePatch,
  ImageMimeType,
  ImageSaveInput,
  ImageUpdatePatch,
  IngestAcceptResult,
  VaultImage,
  VisionBoard,
  VisionBoardBlock,
  VisionBoardLayout,
  PeriodPack,
  Pin,
  PinBoardRead,
  PinWriteResult,
  CompanionBriefRead,
  BriefDismissalReason,
  PlanningStub,
  Result,
  ReviewCadence,
  ReviewPrepopulateResult,
  ReviewRecord,
  ReviewSkill,
  ReviewWriteOutcome,
  ScriptApplyResult,
  ScriptRunResult,
  SavedView,
  ComposedViewRunResult,
  ViewRunResult,
  SignalChainListResult,
  SignalCreateInput,
  SignalRecord,
  SignalUpdatePatch,
  VaultSettings,
  VaultSnapshot,
  // The session journal's types are declared once, in the engine that writes the
  // file, so the record the dock appends and the record the reader parses cannot
  // drift apart. Re-exported below for the renderer's own call sites.
  JournalRead as SessionJournalRead,
  JournalTurn as SessionJournalTurn,
  JournalQueueReceipt as SessionJournalQueueReceipt,
  JournalQueueState as SessionJournalQueueState,
  JournalStatus as SessionJournalStatus,
  JournalAppendInput as SessionJournalAppend,
  JournalHeader as SessionJournalHeader,
  PendingDecisionsBySession as SessionPendingDecisions,
} from "@lifequest/vault-core";
// The same names, re-exported: the renderer's call sites (the dock, the turn
// reducer) read them from this module, and nothing in the app declares a second
// copy of the journal's shape.
export type {
  JournalHeader as SessionJournalHeader,
  JournalQueueReceipt as SessionJournalQueueReceipt,
  JournalQueueState as SessionJournalQueueState,
  JournalRead as SessionJournalRead,
  JournalStatus as SessionJournalStatus,
  JournalTurn as SessionJournalTurn,
  PendingDecisionsBySession as SessionPendingDecisions,
} from "@lifequest/vault-core";
export type { JournalAppendInput as SessionJournalAppend } from "@lifequest/vault-core";
// The composer's model/thinking pick, declared once in the main-side module the
// renderer already imports its session helpers from — so the shape the pill
// sends and the shape main hands the gateway cannot drift apart.
import type {
  CompanionModelCatalog,
  CompanionModelChoice,
  CompanionModelProvider,
  CompanionRuntimeOverride,
  PageContextInput,
} from "../electron/companion-client";
// The update decision is declared once, in the main-side module that makes it:
// the shape main hands the renderer and the shape the badge renders cannot drift
// apart, and no second copy of the version rules is born here.
import type { UpdateAsset, UpdateDecision } from "../electron/updater";

type RecentVaultEntry = {
  id: string;
  name: string;
  path: string;
  lastOpenedAt: string;
};

type HarnessId = "hermes" | "pi";

/**
 * One choice in the agent switcher.
 *
 * `HarnessId` is the engine; a vault may hold several Hermes agents, and
 * `hermes:<profile>` names one of them. A bare `hermes` is the vault's active
 * agent — the id every earlier caller sends.
 */
type AgentChoiceId = "pi" | "hermes" | `hermes:${string}`;

/** One file in the app profile's `themes/` directory, as main read it. */
type ThemeFileEntry =
  | { file: string; raw: string; mtime: number }
  | { file: string; error: string };

/**
 * One saved version of one theme file, as main keeps it under
 * `theme-history/`. `savedAt` is the real ISO timestamp; `id` is the name the
 * restore call takes.
 */
type ThemeVersion = {
  id: string;
  savedAt: string;
  label: string;
  bytes: number;
};

/**
 * One companion's status, whichever companion answered.
 *
 * `harness` and `detail` are the harness-neutral part: the renderer shows the
 * sentence and never formats a port or a profile path itself. The Hermes fields
 * are optional because a built-in companion has neither.
 *
 * Every status on the wire is tagged with the agent that produced it, so a late
 * answer from an agent the operator has since switched away from can be
 * dropped instead of painted over the one now in front. `switching` is the
 * answer a switch gives at once, before the target has come up.
 */
type CompanionStatus =
  | {
      kind: "ready";
      harness: HarnessId;
      /** One sentence: "Ready · <provider> · <model>" or "Ready · <url> · attached". */
      detail: string;
      /**
       * Set when the model probe found the pinned model missing from this
       * companion's catalog. Arrives AFTER the first ready status, on
       * `onCompanionStatusChanged`, so the splash never waits for it.
       */
      modelWarning?: string;
      /**
       * Set when an automatically chosen agent could not start and this one
       * took over — the failed agent's own sentence, shown in the chat rail so
       * the fallback is never silent.
       */
      fallback?: { harness: HarnessId; message: string };
      // Hermes-only facts.
      port?: number;
      baseUrl?: string;
      startedByLifeQuest?: boolean;
      profilePath?: string;
      cliPath?: string;
      childPid?: number | null;
    }
  | { kind: "needs_install"; harness?: HarnessId }
  /** Built in, but no endpoint/model/key configured yet. */
  | { kind: "needs_setup"; message?: string; harness?: HarnessId }
  | { kind: "profile_error"; message: string; path?: string; harness?: HarnessId }
  | { kind: "port_busy"; port: number; harness?: HarnessId }
  /**
   * What the Hermes CLI said when the gateway could not be brought up. Whichever
   * stream carried it — Hermes prints its refusals on stdout — plus the exit-code
   * fallback when it said nothing at all.
   */
  | { kind: "gateway_exited"; detail: string; harness?: HarnessId }
  | { kind: "disconnected"; harness?: HarnessId }
  | { kind: "hermes_too_old"; version?: string; harness?: HarnessId }
  | { kind: "auth_error"; harness?: HarnessId }
  /** Chosen from the switcher, not up yet: the ensure is running in the background. */
  | { kind: "switching"; harness: HarnessId };

/**
 * What a harness can put in a turn's work log. The renderer omits what is
 * false instead of drawing an empty placeholder; `reasoning` says whether the
 * row is a real delta stream or a lossy preview.
 */
type HarnessTurnCapabilities = {
  toolRows: boolean;
  toolArgs: boolean;
  toolCallIds: boolean;
  toolResultsLive: boolean;
  toolResultsOnSettle: boolean;
  toolDurations: boolean;
  toolProgress: boolean;
  reasoning: "delta" | "preview" | "none";
  commentary: boolean;
  steps: boolean;
  usage: boolean;
  history: boolean;
  approvals: boolean;
  steering: boolean;
};

/** One companion the picker offers. */
type HarnessSummary = {
  /** The CHOICE this row is: `hermes:<profile>` names one of the vault's agents. */
  id: AgentChoiceId;
  name: string;
  blurb: string;
  kind: "external" | "embedded";
  active: boolean;
  /** Which mark the switcher draws. */
  icon: string;
  /** The Hermes profile this row is, when it is one agent rather than an engine. */
  profile?: string;
  /** Present when this Hermes agent runs on a remote Hermes Desktop machine. */
  remote?: {
    connectionId: string;
    label: string;
    kind: "ssh" | "remote";
  };
  /** Its Hermes Desktop face as a small PNG data URL; null/absent = draw the mark. */
  avatarDataUrl?: string | null;
  capabilities: HarnessTurnCapabilities;
};

/** The built-in companion's endpoint, as Settings reads it. The key is never returned. */
type PiSettings = {
  baseUrl: string;
  model: string;
  providerName: string;
  hasKey: boolean;
  /** False when OS secure storage is unavailable and the key is session-only. */
  keyPersisted: boolean;
};

/** One installed Hermes profile, as the picker lists it. */
type CompanionProfileInfo = {
  name: string;
  path: string;
  /** The root home itself, which the multiplexer serves with no `/p/` prefix. */
  isDefault: boolean;
  hasConfig: boolean;
  hasSoul: boolean;
  hasEnv: boolean;
  /** Whether the profile carries an avatar picture in its `assets/`. */
  hasAvatar: boolean;
};

type CompanionProfilesResult = {
  /** The profile the companion runs on right now. */
  active: string;
  profiles: CompanionProfileInfo[];
};

/**
 * Which agent a vault runs on. A vault is the profile that is loaded, so its
 * companion choice and its Hermes agents are the vault's, never the app's.
 */
export type VaultAgentBinding = {
  harness: HarnessId;
  /** The Hermes agent answering right now; null while the vault has none. */
  hermesProfile: string | null;
  /**
   * Every Hermes agent this vault holds. Absent when it holds at most one, so a
   * single-agent vault keeps the record the app has always written.
   */
  hermesProfiles?: string[];
};

/**
 * One Hermes profile the operator could bind, with the vaults it already works
 * on. A non-empty `usedBy` is the reuse warning: memory, skills and knowledge
 * would be shared with those vaults.
 */
export type VaultAgentSource = {
  kind: "local" | "ssh" | "remote";
  connectionId: string;
  label: string;
  host?: string;
  url?: string;
};

export type VaultAgentProfile = {
  name: string;
  profileName?: string;
  displayName?: string | null;
  path: string;
  isDefault: boolean;
  hasSoul: boolean;
  hasConfig: boolean;
  usedBy: { vaultId: string; vaultName: string }[];
  /** Whether Hermes Desktop has a picture for this profile. */
  hasAvatar: boolean;
  /** That picture as a small PNG data URL, or null when it has none. */
  avatarDataUrl: string | null;
  /** Where this profile lives (`local`, `ssh`, or `remote`). */
  source?: VaultAgentSource;
};

/** Settings → Agents in this vault, in one read. */
export type VaultAgentsState = {
  vaultId: string | null;
  binding: VaultAgentBinding;
  installedProfiles: VaultAgentProfile[];
  vaultOpen: boolean;
  remoteConnectionErrors?: { connectionId: string; label: string; error: string }[];
};

/** Create a new agent for the vault, or reuse an installed one explicitly. */
export type VaultAgentAddInput =
  | { mode: "fresh"; name?: string; domains?: string[] }
  | { mode: "existing"; profile: string; domains?: string[] };

/**
 * The open vault's agent changed: its binding was applied on vault open, or the
 * operator switched from the dock. The harness id can move while neither
 * agent's status does, so this is its own push rather than a status event.
 */
export type CompanionHarnessChanged = {
  harness: HarnessId;
  vaultId: string | null;
};

type CompanionInstructionsContext = {
  domainName: string | null;
  domainSlug: string | null;
  /** Which home Dashboard board the operator is looking at: null = Overview. */
  viewingBoard?: string | null;
  /**
   * That board's page lock. Unlocked, the companion's dashboard writes land;
   * locked, the same calls file a pending Decision. Absent means no board is in
   * view, which gates nothing.
   */
  viewingBoardLocked?: boolean;
  /**
   * The dashboard cards the operator put in front of this chat, in the order
   * they were chosen. Absent means nobody pointed at a card, and the turn is the
   * turn it always was.
   */
  focusedCards?: FocusedCardContext[] | null;
  /**
   * The page the operator has open, when the composer's page-context pill is
   * on. Absent means the pill is off, and the turn is the turn it always was.
   */
  pageContext?: PageContextInput | null;
  aboutMe: string;
  locked: boolean;
  vaultOpen: boolean;
  /**
   * The open vault's absolute root, when one is open.
   *
   * The picture rule tells the companion to save a generated or shared picture
   * into the vault before writing the markdown tag that draws it, and the
   * gateway's working directory is neither the vault nor stable — so a turn
   * names the root it may save under. Absent when no vault is open.
   */
  vaultRoot?: string | null;
  reviewContext?: string;
  /** The page material an automation opened this chat with, already fenced. */
  automationContext?: string;
  /** Drafts waiting on the operator's phone; absent when the queue is empty. */
  phoneDrafts?: Array<{ clientId: string; text: string; captureDate: string }>;
  /**
   * The vault's onboarding interview, while it is unfinished. Absent or null
   * once the record is complete, which is what keeps the five-area rubric out
   * of every later turn. Main re-derives it from the snapshot before sending, so
   * a stale renderer value cannot re-offer a finished interview.
   */
  onboarding?: {
    status: "not_started" | "in_progress";
    proposalPending: boolean;
  } | null;
  fileUnsolicited?: boolean;
};

/**
 * The dashboard card the chat is about, in the flat shape the per-turn
 * instructions are built from. Its ids are the ones the companion's card tools
 * address a view by, so the model is told how to change the card it was given.
 */
type FocusedCardContext = {
  /** What the board calls the card, read off its own heading. */
  label: string;
  pinId: string;
  kind: "system" | "view" | "page" | "extension-card";
  /** The board it sits on: null is the Overview board. */
  boardSlug: string | null;
  domainSlug: string | null;
  viewId?: string;
  pageId?: string;
  system?: string;
  extensionId?: string;
};

/** Exact token accounting for one turn, when the harness reports it. */
type TurnUsage = {
  input?: number;
  output?: number;
  total?: number;
};

/**
 * One picture a transcript row carries. `src` (a data URL) paints directly;
 * `ref` is a path main reads through `chat:imageRead`, because a reloaded
 * Hermes turn records where the gateway kept the operator's picture rather than
 * the bytes. A row has at least one of them.
 */
export type TranscriptImage = { name: string; ref?: string; src?: string };

/**
 * One structured transcript row, as history rebuilds it: a user message, an
 * assistant message with the calls it requested, or a tool result. The flat
 * `{role, content, at}` rows older stubs return are a strict subset.
 */
type TranscriptMessage = {
  role: "user" | "assistant" | "tool";
  content: string;
  at?: number;
  /** User rows: the pictures this message carried. */
  images?: TranscriptImage[];
  toolCalls?: { id: string; name: string; args?: unknown }[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  reasoning?: string;
  usage?: TurnUsage;
};

type TranscriptEntry = TranscriptMessage;

type ChatStreamEvent =
  | { type: "run.started"; runId: string }
  | { type: "assistant.delta"; text: string }
  | { type: "reasoning.delta"; text: string }
  | { type: "assistant.commentary"; text: string; alreadyStreamed?: boolean }
  | { type: "assistant.final"; text: string }
  | { type: "tool.started"; name: string; target: string; callId?: string; args?: unknown }
  | { type: "tool.progress"; callId: string; text: string }
  | {
      type: "tool.completed";
      name: string;
      callId?: string;
      isError?: boolean;
      durationMs?: number;
      resultPreview?: string;
    }
  | { type: "usage"; usage: TurnUsage }
  | { type: "approval.request"; runId: string; requestId: string; summary: string }
  | { type: "run.stopped"; usage?: TurnUsage; snapshot?: TranscriptEntry[] }
  | { type: "run.incomplete"; reason: string; usage?: TurnUsage; snapshot?: TranscriptEntry[] }
  | { type: "run.completed"; usage?: TurnUsage; stopReason?: string; snapshot?: TranscriptEntry[] }
  | { type: "error"; message: string }
  /** Pending Decisions this turn's fenced proposals became (app-sent). */
  | { type: "decisions.filed"; ids: string[]; titles: string[] }
  /** Proposals in this turn's reply that could not be filed, and why (app-sent). */
  | { type: "decisions.problem"; message: string };

/**
 * One frame of the companion's stream. The session id sits on the envelope
 * rather than on each event: several turns can be in the air at once, and the
 * renderer routes a delta by the chat that owns it — never by whichever thread
 * happens to be on screen.
 */
type CompanionStreamFrame = {
  sessionId: string;
  event: ChatStreamEvent;
};

type HermesSession = {
  id: string;
  title: string;
  preview: string | null;
  lastActive: number | null;
  /**
   * The model this chat's gateway session is locked to, or null when the
   * gateway did not say. Hermes runs an existing chat on the model its session
   * was created with, so this — not the composer's pill — is what the next turn
   * actually uses.
   */
  model: string | null;
  /** The surface that created the chat (`api_server`, `local`, …). */
  source: string;
  /** Durable Hermes-side flag: pinned chats sort into their own section. */
  pinned: boolean;
  /**
   * Durable Hermes-side flag: an archived chat. The list carries these only
   * when the caller asks for them (the sidebar's view options), and they are
   * restorable rather than openable.
   */
  archived: boolean;
};

/**
 * KAR-70: the two loopback doors and their own bind errors. A door that
 * failed to bind has an empty url and a non-null error of its own.
 */
export type McpDoors = {
  localUrl: string;
  inviteUrl: string;
  localError: string | null;
  inviteError: string | null;
};

/** One phone paired to this vault, as Settings lists it (never its hash). */
export type PhoneDeviceView = {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
};

export type PhoneDraftView = {
  clientId: string;
  text: string;
  captureDate: string;
  deviceName: string;
};

export type PhoneStateView = {
  enabled: boolean;
  keepInTray: boolean;
  doorUrl: string;
  publicOrigin: string | null;
  error: string | null;
  devices: PhoneDeviceView[];
  metric: "net_worth" | "month_spend" | "month_income" | null;
  pendingDrafts: PhoneDraftView[];
};

export type PhonePairingView = {
  code: string;
  link: string;
  qrDataUrl: string;
  expiresAt: string;
};

/** One skill in the companion's library, as Settings lists it. */
export type CompanionSkill = {
  name: string;
  description: string;
  category: string;
  relPath: string;
  /** True for the skills this app's own domain owns — skills/lifequest/*. */
  lifequest: boolean;
  bundled: boolean;
  pinned: boolean;
  useCount: number;
  viewCount: number;
  lastUsedAt: string | null;
  version: string | null;
  tags: string[];
};

/** What the companion is told, and what it has been given to read. */
export type CompanionPrompts = {
  profilePath: string;
  soul: { path: string; text: string; seeded: boolean; edited: boolean };
  instructions: { text: string; context: CompanionInstructionsContext };
  skills: CompanionSkill[];
  soulSeedPath: string;
};

/** Frozen IPC API exposed on window.lifequest via preload. */
type LifequestApi = {
  vaultCreate: (path: string, name?: string) => Promise<Result<VaultSnapshot>>;
  vaultOpen: (path: string) => Promise<Result<VaultSnapshot>>;
  vaultGetSnapshot: () => Promise<Result<VaultSnapshot | null>>;
  vaultListRecent: () => Promise<RecentVaultEntry[]>;
  dialogOpenDirectory: () => Promise<string | null>;
  domainCreate: (input: {
    name: string;
    slug?: string;
  }) => Promise<Result<DomainRecord>>;
  domainUpdate: (
    slug: string,
    patch: Partial<
      Pick<DomainMeta, "name" | "description" | "color" | "sortOrder">
    >,
  ) => Promise<Result<DomainRecord>>;
  domainArchive: (slug: string) => Promise<Result<DomainRecord>>;
  domainUnarchive: (slug: string) => Promise<Result<DomainRecord>>;
  /** Unlock a seeded area. A flag flip: nothing is created or moved. */
  domainUnlock: (slug: string) => Promise<Result<DomainRecord>>;
  domainDelete: (slug: string) => Promise<Result<{ slug: string }>>;
  domainSetActive: (slug: string | null) => Promise<Result<string | null>>;
  domainGetActive: () => Promise<string | null>;
  /**
   * Begin the onboarding interview. Idempotent: `in_progress` and `completed`
   * come back unchanged, and `onboarding.started` is logged exactly once.
   * *Begin* is the operator's click, so this is the actor it records.
   */
  onboardingStart: () => Promise<Result<OnboardingRecord>>;
  /**
   * Apply the pending confirmation card as one operator-confirmed batch:
   * unlock the heard areas, write their doctrine (the companion is the author),
   * create the one table and the one note, and complete the record.
   */
  onboardingConfirm: (
    options?: OnboardingConfirmOptions,
  ) => Promise<Result<OnboardingConfirmResult>>;
  /**
   * Decline the pending proposal. Nothing is written; the record stays
   * `in_progress` so the dock returns to *Continue the interview*.
   */
  onboardingDiscard: () => Promise<Result<OnboardingRecord>>;
  documentGet: (
    slug: string,
    kind: DocumentKind,
  ) => Promise<Result<DoctrineDocument>>;
  documentSave: (
    slug: string,
    kind: DocumentKind,
    bodyMarkdown: string,
    title?: string,
    changeNote?: string,
    sourceRef?: DoctrineSourceRef | null,
  ) => Promise<Result<DoctrineDocument>>;
  documentHistory: (
    slug: string,
    kind: DocumentKind,
  ) => Promise<Result<DoctrineRevision[]>>;
  aboutMeHistory: () => Promise<Result<AboutRevision[]>>;
  documentSetLocked: (
    slug: string,
    kind: DocumentKind,
    locked: boolean,
  ) => Promise<Result<DoctrineDocument>>;
  librarySetLocked: (id: string, locked: boolean) => Promise<Result<LibraryDocument>>;
  documentMediaSave: (
    slug: string,
    input: { bytes: Uint8Array; mime: string },
  ) => Promise<Result<{ relPath: string }>>;
  documentMediaRead: (
    slug: string,
    relPath: string,
  ) => Promise<Result<{ bytes: Uint8Array; mime: string }>>;
  decisionList: () => Promise<Result<DecisionRecord[]>>;
  /** Fast pending-count and pending-id summary without reading/labeling history. */
  decisionSummary?: () => Promise<
    Result<{ pendingCount: number; pendingIds: string[]; totalCount: number }>
  >;
  /** The palette's title search; `refresh` rebuilds the index on open. */
  searchVault: (query: string, refresh?: boolean) => Promise<Result<SearchHit[]>>;
  decisionCreate: (input: {
    target: DocumentTarget;
    rationale?: string | null;
    proposedTitle?: string | null;
    previousTitle?: string | null;
    proposedBodyMarkdown: string;
    previousBodyMarkdown?: string | null;
  }) => Promise<Result<DecisionRecord>>;
  decisionAmend: (
    id: string,
    input: DecisionAmendment,
  ) => Promise<Result<DecisionRecord>>;
  decisionResolve: (
    id: string,
    resolution: "approved" | "rejected",
  ) => Promise<Result<DecisionRecord>>;
  manualDecisionList: () => Promise<Result<ManualDecisionRecord[]>>;
  manualDecisionCreate: (input: {
    title: string;
    rationale?: string | null;
    domainSlug?: string | null;
  }) => Promise<Result<ManualDecisionRecord>>;
  logList: () => Promise<Result<LifeEvent[]>>;
  /** Tail of the life log without parsing the full JSONL history. */
  logTail?: (limit?: number) => Promise<Result<LifeEvent[]>>;
  signalChainList: () => Promise<Result<SignalChainListResult>>;
  signalChainCreate: (input: SignalCreateInput) => Promise<Result<SignalRecord>>;
  signalChainUpdate: (
    id: string,
    patch: SignalUpdatePatch,
  ) => Promise<Result<SignalRecord>>;
  signalChainDelete: (id: string) => Promise<Result<SignalRecord>>;
  signalChainReadImage: (
    relPath: string,
  ) => Promise<Result<{ bytes: Uint8Array; mime: ImageMimeType }>>;
  /** A capture's non-image file, read back so the renderer can save a copy. */
  signalChainReadFile: (
    relPath: string,
  ) => Promise<Result<{ bytes: Uint8Array; mime: string }>>;
  libraryList: () => Promise<Result<LibraryListResult>>;
  libraryCreate: (input: LibraryCreateInput) => Promise<Result<LibraryDocument>>;
  libraryGet: (id: string) => Promise<Result<LibraryDocument>>;
  libraryUpdate: (
    id: string,
    patch: LibraryUpdatePatch,
  ) => Promise<Result<LibraryDocument>>;
  libraryDelete: (id: string) => Promise<Result<LibraryDocument>>;
  // KAR-7 projects: direct operator writes, no Decision.
  projectsList: () => Promise<Result<ProjectListResult>>;
  projectsGet: (id: string) => Promise<Result<Project>>;
  projectsCreate: (input: ProjectCreateInput) => Promise<Result<Project>>;
  projectsUpdate: (
    id: string,
    patch: ProjectUpdatePatch,
  ) => Promise<Result<Project>>;
  /** Pluggable ADE Workshop connectors (Cloudroom first) + triage delegation. */
  workshopConnectors?: () => Promise<
    Result<
      Array<{
        id: ProjectWorkshopConnectorKind;
        label: string;
        available: boolean;
        detail: string;
        serverUrl?: string | null;
      }>
    >
  >;
  workshopWorkspaces?: (connector: ProjectWorkshopConnectorKind) => Promise<
    Result<Array<{ id: string; name: string; path?: string | null }>>
  >;
  workshopDelegate?: (input: {
    projectId: string;
    taskId: string;
    connector?: ProjectWorkshopConnectorKind;
    workspaceRef?: string | null;
    machine?: ProjectWorkshopMachine;
    provider?: string | null;
    model?: string | null;
    extraNote?: string;
    saveAsRule?: { match: string; instruction?: string | null } | null;
  }) => Promise<Result<{ project: Project; run: ProjectWorkshopRun }>>;
  workshopSyncRun?: (
    projectId: string,
    runId: string,
  ) => Promise<Result<{ project: Project; run: ProjectWorkshopRun }>>;
  workshopApplyReport?: (input: {
    projectId: string;
    runId: string;
    markTaskDone?: boolean;
    progress?: number | null;
    note?: string;
  }) => Promise<Result<{ project: Project; run: ProjectWorkshopRun }>>;
  agentsList: () => Promise<Result<AgentHire[]>>;
  agentsHire: (input: {
    hermesAgentId: string;
    name: string;
    roleLabel?: string | null;
    domainSlug?: string | null;
    domainSlugs?: string[];
  }) => Promise<Result<AgentHire>>;
  agentsUpdate: (
    id: string,
    patch: {
      name?: string;
      roleLabel?: string | null;
      domainSlug?: string | null;
      domainSlugs?: string[];
    },
  ) => Promise<Result<AgentHire>>;
  agentsDismiss: (id: string) => Promise<Result<AgentHire>>;
  settingsUpdate: (
    patch: Partial<VaultSettings>,
  ) => Promise<Result<VaultSettings>>;
  phone: {
    state: () => Promise<PhoneStateView>;
    setEnabled: (enabled: boolean) => Promise<PhoneStateView>;
    setKeepInTray: (keepInTray: boolean) => Promise<PhoneStateView>;
    setPublicOrigin: (origin: string) => Promise<Result<PhoneStateView>>;
    setMetric: (
      metric: "net_worth" | "month_spend" | "month_income" | null,
    ) => Promise<Result<{ schemaVersion: 1; metric: "net_worth" | "month_spend" | "month_income" | null }>>;
    pairingStart: () => Promise<Result<PhonePairingView>>;
    pairingCancel: () => Promise<void>;
    revokeDevice: (id: string) => Promise<Result<PhoneStateView>>;
    queue: () => Promise<{ drafts: PhoneDraftView[]; count: number }>;
    onChanged: (cb: () => void) => () => void;
  };
  secretsHasHermesKey: () => Promise<boolean>;
  secretsSetHermesKey: (key: string) => Promise<Result<true>>;
  secretsClearHermesKey: () => Promise<Result<true>>;
  hermesTest: () => Promise<Result<{ latencyMs: number; baseUrl: string }>>;
  hermesChat: (
    messages: { role: string; content: string }[],
  ) => Promise<Result<{ content: string }>>;
  hermesChatTools: (
    messages: { role: string; content: string }[],
    hire?: { id: string; name: string },
  ) => Promise<Result<{ content: string }>>;
  hermesScanAgents: () => Promise<Result<{ id: string; name: string }[]>>;
  hermesDiscoverProfiles: () => Promise<Result<VaultAgentProfile[]>>;
  hermesProfileAvatar: (profile: string) => Promise<Result<string | null>>;
  mcpGetUrl: () => Promise<string>;
  mcpGetError: () => Promise<string | null>;
  mcpGetDoors: () => Promise<McpDoors>;
  connectedAgentsList: () => Promise<Result<ConnectedAgent[]>>;
  connectedAgentsUpdate: (
    id: string,
    patch: { access?: "read" | "write"; domainSlugs?: string[]; schedule?: boolean },
  ) => Promise<Result<ConnectedAgent>>;
  connectedAgentsRevoke: (id: string) => Promise<Result<ConnectedAgent>>;
  connectedAgentsInvite: () =>
    Promise<Result<{ id: string; code: string; expiresAt: string }>>;
  connectedAgentsListInvites: () =>
    Promise<Result<{ id: string; expiresAt: string }[]>>;
  connectedAgentsDropInvite: (id: string) =>
    Promise<Result<{ dropped: true }>>;
  /**
   * Bring the active companion up. `fallBackToPi` is the boot read's: an
   * automatic choice that cannot start is replaced by Pi instead of being left
   * on screen. Settings' Recheck omits it so diagnosing a chosen agent never
   * moves the operator off it.
   */
  companionEnsure: (options?: { fallBackToPi?: boolean }) => Promise<CompanionStatus>;
  companionStatus: () => Promise<CompanionStatus>;
  /**
   * Every Hermes profile this install has, plus the one the companion runs on.
   * The vault's own agent list is read through `vaultAgentsGet`; this is the
   * machine-wide view, and what a diagnostics or harness page asks for when it
   * needs the profiles without a vault binding.
   */
  companionProfilesList: () => Promise<CompanionProfilesResult>;
  /**
   * Move the companion onto one profile (an installed one, or the app's own
   * `lifequest`, which is created on the spot) and bring it up. Answers with
   * the new status, so the caller re-renders from one call.
   */
  companionUseProfile: (name: string) => Promise<CompanionStatus>;
  companionHarnesses: () => Promise<HarnessSummary[]>;
  /**
   * Pick a companion and wait for it to come up, so a failure is reported in
   * that agent's own words. The agent scoping rules use it; a switch from the
   * open studio uses `companionSwitchHarness` instead.
   */
  companionUseHarness: (id: AgentChoiceId) => Promise<CompanionStatus>;
  /**
   * The switch made from the open studio. Answers at once with what is already
   * known about the target (or a `switching` status); the target's ensure lands
   * later on `onCompanionStatusChanged`.
   */
  companionSwitchHarness: (id: AgentChoiceId) => Promise<CompanionStatus>;
  /**
   * The agents in this vault: which companion it runs on, whether it has a
   * Hermes agent, and the profiles the operator could reuse.
   */
  vaultAgentsGet: () => Promise<VaultAgentsState>;
  /**
   * Add a Hermes agent to the open vault — a fresh profile the companion seeds
   * on first use, or an installed one reused (the caller has shown the shared
   * memory warning).
   */
  vaultAgentsAddHermes: (
    input: VaultAgentAddInput,
  ) => Promise<Result<VaultAgentBinding>>;
  /** Remove one named Hermes profile from the vault, or all when omitted. */
  vaultAgentsRemoveHermes: (
    profile?: string,
  ) => Promise<Result<VaultAgentBinding>>;
  /**
   * The open vault's agent changed after its binding was applied, or because
   * the operator switched. Distinguish it from the status push: the harness id
   * can move while neither agent's status moves.
   */
  onCompanionHarnessChanged: (
    cb: (payload: CompanionHarnessChanged) => void,
  ) => () => void;
  /**
   * A companion chat's durable flags changed in main (e.g. `archive_chat` tool
   * call), pushed so the sidebar and tab strip update immediately.
   */
  onCompanionSessionChanged?: (
    cb: (payload: { id: string; patch: CompanionSessionPatch }) => void,
  ) => () => void;
  companionPiSettings: () => Promise<PiSettings>;
  companionPiSettingsSave: (input: {
    baseUrl?: string;
    model?: string;
    providerName?: string;
    apiKey?: string | null;
  }) => Promise<CompanionStatus>;
  companionSessionsList: (options?: {
    includeArchived?: boolean;
  }) => Promise<Result<HermesSession[]>>;
  companionSessionCreate: (title: string) => Promise<Result<HermesSession>>;
  companionSessionMessages: (id: string) => Promise<Result<TranscriptMessage[]>>;
  /**
   * The vault's own copy of a chat, written as its turns settle.
   *
   * `read` goes first and `status` says what it found, because the dock behaves
   * differently for each answer: `ready` draws from the journal and treats the
   * gateway as a repair source, `empty` draws a chat that said nothing, `missing`
   * adopts the gateway's copy, and `unavailable` refuses to send rather than
   * painting an empty transcript over a damaged one.
   */
  sessionJournalRead: (id: string) => Promise<Result<SessionJournalRead>>;
  sessionJournalStatus: (id: string) => Promise<Result<{ status: SessionJournalStatus; reason?: string }>>;
  /** Move a damaged journal aside so the chat can be rebuilt from the gateway. */
  sessionJournalRepair: (id: string) => Promise<Result<{ archivedTo: string } | null>>;
  sessionJournalAppend: (
    id: string,
    body: SessionJournalAppend,
    options?: { title?: string | null },
  ) => Promise<Result<{ headerWritten: boolean }>>;
  /** Accept a prompt id once; replaying it answers the same receipt. */
  sessionJournalQueue: (
    id: string,
    prompt: { id: string; text: string },
  ) => Promise<Result<{ receipt: SessionJournalQueueReceipt; appended: boolean }>>;
  sessionJournalQueueState: (
    id: string,
    promptId: string,
    state: SessionJournalQueueState,
  ) => Promise<Result<SessionJournalQueueReceipt>>;
  /**
   * Pending Decisions filed by each chat's saved turns, plus every pending
   * Decision id in the vault. A chat's live turn ids are unioned in the
   * renderer between settles, so this stays a read-only snapshot.
   */
  sessionPendingDecisions: () => Promise<Result<SessionPendingDecisions>>;
  /**
   * One picture a chat bubble wants to draw. `ref` is what the transcript
   * stored — a vault-relative path, or the gateway's absolute `native-inputs`
   * hint — and main decides whether it may be read. A refusal is the bubble's
   * quiet missing chip, never an error page.
   */
  chatImageRead: (ref: string) => Promise<Result<{ bytes: Uint8Array; mime: string }>>;
  /**
   * Persist the model this chat runs on.
   *
   * A turn's own `model`/`provider` is ignored by the gateway for an existing
   * chat (its session keeps the model it was created with), so choosing a model
   * has to move the session's own lock.
   */
  companionSessionModelSet: (payload: {
    sessionId: string;
    model: string;
    provider?: string;
  }) => Promise<Result<true>>;
  companionSessionPatch: (
    id: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ) => Promise<Result<HermesSession>>;
  companionSessionDelete: (id: string) => Promise<Result<{ id: string; deleted: boolean }>>;
  /** The gateway's model inventory for this profile, for the composer's pills. */
  companionModelOptions: () => Promise<
    { ok: true; value: CompanionModelCatalog } | { ok: false; error: string }
  >;
  companionChatStream: (payload: {
    sessionId: string;
    input: string;
    instructionsContext: CompanionInstructionsContext;
    /** The composer's model / thinking-level pick for this turn. */
    runtime?: CompanionRuntimeOverride | null;
    /** The receipt waiting in main for this turn, by the path main minted. */
    receiptRelPath?: string | null;
    /** The files this turn carries, named by the ids main minted. */
    attachments?: Array<{
      id: string;
      kind: "image" | "video" | "audio" | "file";
      name: string;
      mime: string;
      size: number;
      relPath?: string;
    }> | null;
  }) => Promise<
    Result<true> | { ok: true; settlesOnStream?: boolean } | { ok: false; error: string }
  >;
  companionApproval: (payload: {
    runId: string;
    requestId: string;
    allow: boolean;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  companionRunStop: (
    runId: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Steer the live run: the words go into the turn that is already working,
   * rather than waiting for the next one.
   */
  companionRunSteer: (
    runId: string,
    text: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  companionOpenProfileFolder: () => Promise<void>;
  companionGetFiling: () => Promise<boolean>;
  companionSetFiling: (enabled: boolean) => Promise<void>;
  /** The system prompts and skill library the companion is actually given. */
  companionPrompts: () => Promise<
    { ok: true; value: CompanionPrompts } | { ok: false; error: string }
  >;
  onCompanionStream: (cb: (frame: CompanionStreamFrame) => void) => () => void;
  mapGetState: () => Promise<Result<MapStoreState>>;
  mapApply: (command: MapCommand) => Promise<Result<VaultSnapshot>>;
  calendarList: () => Promise<Result<ExternalCalendarState>>;
  calendarAdd: (input: CalendarAddInput) => Promise<Result<ExternalCalendarState>>;
  calendarUpdate: (
    id: string,
    patch: CalendarUpdateInput,
  ) => Promise<Result<ExternalCalendarState>>;
  calendarRemove: (id: string) => Promise<Result<ExternalCalendarState>>;
  calendarSync: (id?: string) => Promise<Result<ExternalCalendarState>>;
  goalsApply: (command: GoalsCommand) => Promise<Result<VaultSnapshot>>;
  careerGet: () => Promise<Result<CareerBook>>;
  careerApply: (command: CareerCommand) => Promise<Result<CareerBook>>;
  automationList: () => Promise<Result<AutomationRecord[]>>;
  automationCreate: (input: AutomationInput) => Promise<Result<AutomationRecord[]>>;
  automationUpdate: (
    id: string,
    input: AutomationInput,
  ) => Promise<Result<AutomationRecord[]>>;
  automationDelete: (id: string) => Promise<Result<AutomationRecord[]>>;
  automationMarkRun: (
    id: string,
    patch: AutomationRunPatch,
  ) => Promise<Result<AutomationRecord[]>>;
  reviewGet: (
    cadence: ReviewCadence,
    period: string,
  ) => Promise<Result<ReviewRecord>>;
  /** The period's notebook summary: tabs, lock and page statuses, no bodies. */
  reviewNotebookGet: (
    cadence: ReviewCadence,
    period: string,
  ) => Promise<Result<ReviewNotebook>>;
  /** One page's body and rev, for the page the operator is reading. */
  reviewPageGet: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<ReviewPageBody>>;
  /** Create one page (and the notebook) without starting an interview. */
  reviewPageEnsure: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<ReviewNotebook>>;
  /** Write one page against the rev it was read at. */
  reviewPageWrite: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
    body: string,
    baseRev: number,
  ) => Promise<ReviewPageWriteOutcome>;
  reviewEnsure: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<ReviewRecord>>;
  reviewWrite: (
    cadence: ReviewCadence,
    period: string,
    body: string,
    baseRev?: number,
  ) => Promise<ReviewWriteOutcome>;
  reviewMarkDone: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<ReviewRecord>>;
  reviewUnlock: (
    cadence: ReviewCadence,
    period: string,
  ) => Promise<Result<ReviewRecord>>;
  reviewPeriodPack: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<PeriodPack>>;
  /** The cadence's standing rules; the shipped default when no file exists. */
  reviewSkillGet: (cadence: ReviewCadence) => Promise<Result<ReviewSkill>>;
  reviewSkillWrite: (
    cadence: ReviewCadence,
    markdown: string,
  ) => Promise<Result<ReviewSkill>>;
  /**
   * Fill a review from its cadence's skill. Runs before the agent is asked for
   * anything, so the figures are there whether or not a gateway is up.
   */
  reviewPrepopulate: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<ReviewPrepopulateResult>>;
  /**
   * The Analytics matrix: rows = metric definitions, columns = the last recent
   * periods of `cadence`, scoped by the lens (null = Life, every live area).
   * `count` defaults to 8; the engine also reads one older window so the oldest
   * column can still show a delta.
   */
  analyticsMatrix: (input: {
    cadence: string;
    lens: string | null;
    count?: number;
  }) => Promise<Result<AnalyticsMatrix>>;
  /** One events metric's logged rows for one period, with the metrics
   *  database's minted column ids so a row can be edited through dbUpsertRow. */
  metricEvents: (input: {
    area: string;
    metricId: string;
    start: string;
    end: string;
  }) => Promise<Result<MetricEvents>>;
  /** Log one dated event. Applies immediately; the engine logs `metric.logged`. */
  metricLogEvent: (input: {
    area: string;
    metricId: string;
    date?: string;
    value?: number;
    note?: string;
  }) => Promise<Result<MetricEventRow>>;
  /** Create one metric definition from the bridge draft (events or derived).
   *  Creation applies immediately; an existing id is refused here — propose the
   *  edit through metricPropose. */
  metricDefine: (input: {
    area: string;
    definition: MetricDefinitionDraft;
  }) => Promise<Result<MetricDefinition>>;
  /** Install the six standard Notebox metrics into one area. Additive and
   *  idempotent: existing ids are reported and left untouched. */
  metricInstallNotebox: (input: {
    area: string;
  }) => Promise<Result<{ created: string[]; existing: string[]; problems: string[] }>>;
  /** Read one definition, e.g. to prefill the Analytics edit form. */
  metricGet: (input: {
    area: string;
    metricId: string;
  }) => Promise<Result<MetricDefinition>>;
  /** File a Decision proposing an edit or delete of an existing definition.
   *  Nothing changes until the operator approves it. */
  metricPropose: (input: {
    area: string;
    metricId: string;
    action: "update" | "delete";
    definition?: MetricDefinitionDraft;
  }) => Promise<Result<{ decisionId: string }>>;
  planningEnsure: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<Result<PlanningStub>>;
  reviewStartOrResume: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<
    Result<{
      sessionId: string;
      created: boolean;
      kickoff: string;
      /** The chat's own row, so the dock lists it before the next list read. */
      session: HermesSession;
    }>
  >;
  planningStartOrResume: (
    cadence: ReviewCadence,
    period: string,
    scope: "overall" | string,
  ) => Promise<
    Result<{
      sessionId: string;
      created: boolean;
      kickoff: string;
      /** The chat's own row, so the dock lists it before the next list read. */
      session: HermesSession;
    }>
  >;
  /** The one note a day has. Missing is `Daily note not found`, not an error. */
  dailyNoteGet: (date: string) => Promise<Result<DailyNote>>;
  dailyNoteWrite: (date: string, body: string) => Promise<Result<DailyNote>>;
  dailyNoteList: () => Promise<Result<DailyNoteIndexEntry[]>>;
  dailyNoteWindow: (start: string, end: string) => Promise<Result<DailyNote[]>>;
  /**
   * The companion's brief: one record for the studio. The card reads it here;
   * the companion's `set_companion_brief` tool is the only writer, and the
   * operator's only verb is dismissing one item.
   */
  briefGet: () => Promise<Result<CompanionBriefRead>>;
  briefDismiss: (
    itemId: string,
    reason: BriefDismissalReason,
  ) => Promise<Result<CompanionBriefRead>>;
  /**
   * Ideal State: any number of titled, freeform markdown documents in the
   * Define wing. The operator is the only author.
   */
  idealStateList: () => Promise<Result<IdealStateIndexEntry[]>>;
  idealStateGet: (id: string) => Promise<Result<IdealStateDocument>>;
  idealStateCreate: (
    input: IdealStateCreateInput,
  ) => Promise<Result<IdealStateDocument>>;
  idealStateUpdate: (
    id: string,
    patch: IdealStateUpdatePatch,
  ) => Promise<Result<IdealStateDocument>>;
  idealStateDelete: (id: string) => Promise<Result<IdealStateDocument>>;
  /**
   * Define → Images: the vault-level picture library and the one vision
   * document written beside it. The renderer hands over bytes and asks for
   * bytes back; it never names a vault path.
   */
  imagesList: () => Promise<Result<VaultImage[]>>;
  imagesSave: (input: ImageSaveInput) => Promise<Result<VaultImage>>;
  imagesRead: (
    relPath: string,
  ) => Promise<Result<{ bytes: Uint8Array; mime: ImageMimeType }>>;
  imagesUpdate: (
    id: string,
    patch: ImageUpdatePatch,
  ) => Promise<Result<VaultImage>>;
  imagesDelete: (id: string) => Promise<Result<{ id: string }>>;
  imagesBoardGet: (domainSlug?: string | null) => Promise<Result<VisionBoard>>;
  imagesBoardSave: (input: {
    blocks: VisionBoardBlock[];
    layout?: VisionBoardLayout;
    domainSlug?: string | null;
  }) => Promise<Result<VisionBoard>>;
  /**
   * Define → Vision board: generate one picture on the companion's configured
   * endpoint and save it into the Library. The key never crosses this bridge;
   * the answer is the stored asset and any revised prompt the model returned.
   */
  visionGenerateImage: (input: {
    prompt: string;
    size?: "1024x1024" | "1536x1024" | "1024x1536";
    model?: string;
    domainSlug?: string | null;
  }) => Promise<Result<{ asset: Asset; revisedPrompt: string | null }>>;
  /**
   * The Library: the unified asset store. Every file the vault keeps — a
   * picture, a PDF, a document, a video, a recording, a link — is an asset, and
   * the renderer names it by id, never by path.
   */
  assetsList: (filter?: AssetFilter) => Promise<Result<Asset[]>>;
  assetsGet: (id: string) => Promise<Result<Asset>>;
  assetsSave: (input: AssetSaveInput) => Promise<Result<Asset>>;
  assetsRead: (
    id: string,
  ) => Promise<Result<{ bytes: Uint8Array; mime: string; name: string }>>;
  assetsUpdate: (id: string, patch: AssetUpdatePatch) => Promise<Result<Asset>>;
  assetsLinkArea: (id: string, areaSlug: string) => Promise<Result<Asset>>;
  assetsDelete: (
    id: string,
    options?: { unlink?: boolean },
  ) => Promise<Result<{ id: string; unlinked?: number }>>;
  /**
   * The one-time consolidation of the vault's older file stores into the
   * Library. The dry run writes nothing (no journal, no index, no byte moved);
   * `libraryConsolidate` files the Decision whose approval runs it, because a
   * migration that rewrote the operator's files on a button press would not be
   * gated at all.
   */
  libraryConsolidateDryRun: () => Promise<Result<ConsolidationReport>>;
  libraryConsolidate: () => Promise<
    Result<{ decisionId: string; report: ConsolidationReport }>
  >;
  deadlineDismiss: () => Promise<Result<true>>;
  deadlineGetDismissed: () => Promise<Result<string | null>>;
  deadlineMaybeNotify: () => Promise<
    Result<{ ok: true; notified: boolean; title: string; body: string }>
  >;
  /**
   * Auto-update. `updateCheck` without `force` answers with the session's one
   * answer — the launch's check; `force` re-reads the feed, which is what the
   * rail's build number and Settings do when the operator asks by hand. The
   * launch's own answer is no longer the only one the app gets: main also reads
   * the feed on a clock and pushes a fresh answer over `onUpdateDecision`.
   * `updateInstall` runs the installer main already downloaded and verified,
   * silently, and quits the app so it can replace its files.
   */
  updateCheck: (
    options?: { force?: boolean },
  ) => Promise<
    { ok: true; decision: UpdateDecision } | { ok: false; error: string }
  >;
  updateInstall: (
    asset: UpdateAsset,
  ) => Promise<
    | { ok: true; launched: true; installer: string }
    | { ok: false; error: string }
  >;
  updateOpenReleasePage: (url: string) => Promise<Result<true>>;
  onUpdateProgress: (
    cb: (progress: { downloaded: number; total: number }) => void,
  ) => () => void;
  /**
   * Main's watch read the feed: an available release to surface, or the news
   * that the one it announced is no longer offered. Shaped like an
   * `UpdateDecision`, and validated by the renderer before it is drawn.
   */
  onUpdateDecision: (cb: (decision: UpdateDecision) => void) => () => void;
  // KAR-55 domain databases
  dbList: (domainSlug: string | null) => Promise<Result<DatabaseListEntry[]>>;
  dbGet: (slug: string, dbId: string) => Promise<Result<DatabaseMeta>>;
  dbCreate: (slug: string, input: { name: string }) => Promise<Result<DatabaseMeta>>;
  dbSetIcon: (slug: string, dbId: string, icon: string | null) => Promise<Result<DatabaseMeta>>;
  dbAddColumn: (slug: string, dbId: string, input: {
    name: string;
    type: string;
    options?: string[];
    relationDatabaseId?: string;
  }) => Promise<Result<DatabaseMeta>>;
  dbListRows: (slug: string, dbId: string) => Promise<Result<DatabaseRow[]>>;
  dbGetRow: (slug: string, dbId: string, rowId: string) => Promise<Result<DatabaseRow>>;
  dbUpsertRow: (slug: string, dbId: string, input: {
    id?: string;
    cells: Record<string, unknown>;
  }) => Promise<Result<DatabaseRow>>;
  dbDeleteRow: (slug: string, dbId: string, rowId: string) => Promise<Result<{ id: string }>>;
  dbFileSave: (slug: string, input: {
    bytes: Uint8Array;
    mime: string;
    name: string;
  }) => Promise<Result<{ relPath: string; fileId: string }>>;
  /**
   * The small JPEG main makes from one stored attachment, for the Rows table's
   * thumbnail. Main reads the guarded file, so the bytes cross this bridge at
   * `maxEdge` pixels rather than at the original's size; a cell whose file is
   * missing, is not a picture or does not decode answers `{ ok: false }`.
   */
  dbFileThumb: (
    slug: string,
    relPath: string,
    maxEdge?: number,
  ) => Promise<Result<{ bytes: Uint8Array; mime: string }>>;
  /**
   * Promotes one picture already attached in the composer into the receipt the
   * next turn carries: main reads the stored original, keeps the finance copy
   * and the re-encoded model copy, and moves the picture to the receipt slot.
   * The bytes never come back through this bridge.
   */
  receiptPromote: (input: {
    id: string;
  }) => Promise<Result<{ relPath: string; fileId: string; name: string; size: number }>>;
  /**
   * Whether the receipt store can take a picture now — the Finance kit
   * installed and its area live. The composer offers "Use as receipt" only on a
   * true answer; main owns the predicate so the offer and the press agree.
   */
  receiptReady: () => Promise<Result<boolean>>;
  /**
   * Stores one general attachment — any image, clip, recording or document — in
   * the vault and leaves it waiting in main for the next turn. The bytes never
   * come back through this bridge.
   */
  attachmentAttach: (input: {
    bytes: Uint8Array;
    mime: string;
    name: string;
  }) => Promise<
    Result<{
      id: string;
      kind: "image" | "video" | "audio" | "file";
      name: string;
      size: number;
      mime: string;
      relPath: string;
    }>
  >;
  // KAR-58 books export and restore
  dbExportBooks: (slug: string) => Promise<Result<DomainBooksExport>>;
  dbRestoreBooks: (
    slug: string,
    options: { confirm: boolean },
  ) => Promise<Result<{ databases: number; rows: number }>>;
  // KAR-59 adapter IPC
  dbLinkAdapter: (slug: string, dbId: string, input: {
    kind: "google-sheet" | "notion" | "url";
    bindingId?: string;
    secret: string;
    sotMode: "linked-canonical" | "local-canonical-mirror";
  }) => Promise<Result<unknown>>;
  dbUnlinkAdapter: (slug: string, dbId: string) => Promise<Result<unknown>>;
  dbSync: (slug: string, dbId?: string) => Promise<Result<unknown>>;
  dbListConflicts: (slug: string, dbId?: string) => Promise<Result<unknown>>;
  dbResolveConflict: (
    slug: string,
    conflictId: string,
    choice: "keep-local" | "keep-remote" | "skip",
  ) => Promise<Result<unknown>>;
  // KAR-60 pages and pins
  pageList: (domainSlug: string | null) => Promise<Result<PageListEntry[]>>;
  pageGet: (slug: string, pageId: string) => Promise<Result<PageRecord>>;
  pageCreate: (
    slug: string,
    input: { title: string; blocks?: PageBlock[]; icon?: string | null },
  ) => Promise<Result<PageRecord>>;
  pageUpdate: (
    slug: string,
    pageId: string,
    input: {
      title?: string;
      blocks?: PageBlock[];
      icon?: string | null;
    },
  ) => Promise<Result<PageWriteResult>>;
  pageDelete: (slug: string, pageId: string) => Promise<Result<{ id: string }>>;
  // KAR-56 script blocks
  scriptApply: (input: {
    domainSlug: string;
    pageId: string;
    blockId?: string;
    name: string;
    source: string;
  }) => Promise<Result<ScriptApplyResult>>;
  scriptRun: (input: { domainSlug: string; source: string }) => Promise<Result<ScriptRunResult>>;
  pinsList: (domainSlug: string | null) => Promise<Result<PinBoardRead>>;
  pinsSet: (domainSlug: string | null, pins: Pin[]) => Promise<Result<PinWriteResult>>;
  /** The Dashboard page lock. User-only; the board read reports the state. */
  pinsSetLocked: (domainSlug: string | null, locked: boolean) => Promise<Result<PinBoardRead>>;
  // Agent-built dashboard views (plan.md design, slices 2/3)
  viewList: (slug: string) => Promise<Result<SavedView[]>>;
  viewGet: (slug: string, viewId: string) => Promise<Result<SavedView>>;
  viewSave: (slug: string, spec: Record<string, unknown>, viewId?: string) => Promise<Result<SavedView>>;
  viewDelete: (slug: string, viewId: string) => Promise<Result<{ id: string }>>;
  viewRun: (slug: string, spec: Record<string, unknown>) => Promise<Result<ComposedViewRunResult>>;
  viewRunSaved: (slug: string, viewId: string) => Promise<Result<ComposedViewRunResult>>;
  /**
   * A card's whole repaint in one round trip.
   *
   * The three reads a `ViewCard` needs — the saved view, its run, and the
   * database meta it draws with — answered once instead of three times. A
   * harness that stubs only `viewGet`/`viewRunSaved` still works: the card
   * detects the missing method and falls back to the three calls.
   */
  viewRunSavedWithMeta: (
    slug: string,
    viewId: string,
  ) => Promise<
    Result<{
      view: SavedView;
      /** The run's own Result: `ok: false` here is a broken query, not a deleted view. */
      run: Result<ComposedViewRunResult>;
      db: DatabaseMeta | null;
    }>
  >;
  // KAR-61 finance kit
  kitInstallFinance: () => Promise<Result<unknown>>;
  kitInstallMentors: () => Promise<Result<unknown>>;
  kitList: (slug: string) => Promise<Result<unknown>>;
  kitFinanceSettings: () => Promise<Result<unknown>>;
  kitSetCaptureAccount: (accountRowId: string | null) => Promise<Result<unknown>>;
  kitReconcileCaptures: () => Promise<Result<import("@lifequest/vault-core").ReconcileManualCapturesResult>>;
  /**
   * Read the USD→ZAR rate from the configured source and store it. The fetch
   * happens in the main process, so this is the renderer's only way to ask for
   * one and never a URL the renderer itself opens.
   */
  fxRefresh: () => Promise<Result<unknown>>;
  /** Point the vault at another rate source; null url restores the default. */
  fxSetSource: (input: {
    url?: string | null;
    path?: string | null;
    asOfPath?: string | null;
  }) => Promise<Result<unknown>>;
  // KAR-57 finance plan loop
  financeBudgetVsActual: (asOf: string) => Promise<Result<unknown>>;
  financeNetWorth: (asOf: string) => Promise<Result<unknown>>;
  financeScenarioCompare: (input: {
    asOf: string;
    assumptionSetId: string;
    compareSetId?: string | null;
  }) => Promise<Result<unknown>>;
  financeSaveAssumptionSet: (input: {
    rowId: string;
    name: string;
    horizonMonths: number;
    deltas: unknown[];
  }) => Promise<Result<unknown>>;
  // KAR-53 ingest
  ingestFile: (slug: string, input: {
    databaseId: string;
    bytes: Uint8Array;
    mime: string;
    name: string;
    extractedRows?: Record<string, string>[];
  }) => Promise<Result<unknown>>;
  ingestProposeMapping: (slug: string, input: {
    mappingId?: string;
    databaseId: string;
    fingerprint: string;
    sourceKind: string;
    columns: Array<{ source: string; columnId: string }>;
  }) => Promise<Result<unknown>>;
  ingestListMappings: (slug: string, databaseId?: string) => Promise<Result<unknown>>;
  ingestListBatches: (slug: string, databaseId?: string) => Promise<Result<unknown>>;
  ingestListRows: (slug: string, batchId: string) => Promise<Result<unknown>>;
  ingestEditRow: (slug: string, batchId: string, rowId: string, cells: Record<string, unknown>) => Promise<Result<unknown>>;
  ingestAccept: (slug: string, batchId: string, rowIds?: string[]) => Promise<Result<IngestAcceptResult>>;
  ingestReject: (slug: string, batchId: string, rowIds?: string[]) => Promise<Result<unknown>>;
  onVaultFileChanged: (cb: (payload: { path: string }) => void) => () => void;
  /** The app profile's `themes/` directory, as main last read it. */
  themesList: () => Promise<Result<ThemeFileEntry[]>>;
  /** The kept theme's file name and per-area assignments, stored in main so the companion tools agree. */
  themeGetState: () => Promise<
    Result<{
      keptFile: string | null;
      areaThemes?: Record<string, Record<string, string>>;
    }>
  >;
  themeSetKept: (
    file: string | null,
  ) => Promise<Result<{ keptFile: string | null }>>;
  /** Assign a theme file to one vault area, or `null` to inherit Default/global. */
  themeSetAreaTheme: (
    vaultId: string,
    areaSlug: string,
    file: string | null,
  ) => Promise<Result<{ areaThemes: Record<string, Record<string, string>> }>>;
  /** Mirror live mode, palette, and overrides into main for the companion's `get_theme`. */
  themeSyncLive: (live: unknown) => Promise<Result<boolean>>;
  themeDelete: (file: string) => Promise<Result<{ deleted: boolean }>>;
  /** Read one theme file's raw JSON text — the Customizations editor's load. */
  themeRead: (file: string) => Promise<Result<string>>;
  /**
   * Write one theme file after main's own validation. The refusal names the
   * field; only a valid file is written, and the renderer hears `theme:changed`.
   */
  themeWrite: (
    file: string,
    raw: string,
  ) => Promise<Result<{ file: string }>>;
  themeOpenFolder: () => Promise<Result<boolean>>;
  themeExport: (theme: unknown) => Promise<Result<{ path: string } | null>>;
  /**
   * The saved versions behind one theme file, newest first. Main keeps them
   * outside `themes/`, so they never appear in the theme list.
   */
  themeHistory: (
    file: string,
  ) => Promise<Result<{ file: string; versions: ThemeVersion[] }>>;
  /** Put one saved version back; main versions the bytes it replaces. */
  themeRestore: (
    file: string,
    id: string,
  ) => Promise<Result<{ file: string; label: string }>>;
  /**
   * Copy a theme file from disk through main's dialog and validation. `null`
   * is the operator cancelling; the copy previews like any write, never kept.
   */
  themeImport: () => Promise<Result<{ file: string; label: string } | null>>;
  /**
   * Choose a background picture through main's dialog. Main copies it into the
   * app profile's `backgrounds/` and answers with the stored file name; `null`
   * is the operator cancelling, and a refusal carries main's own sentence.
   */
  themePickBackground: () => Promise<Result<{ file: string } | null>>;
  /**
   * One stored background picture's bytes, for the worn scene to draw. A
   * failure is a quiet `null` to the page: the drawn preset keeps painting.
   */
  themeReadBackground: (
    file: string,
  ) => Promise<Result<{ file: string; mime: string; bytes: Uint8Array }>>;
  /** Main saw the directory move; the renderer reads it again. */
  onThemesChanged: (cb: () => void) => () => void;

  /** Vault-installed extensions (sandboxed cards & catalog themes). */
  extensionsList: () => Promise<Result<import("@lifequest/vault-core/pure").InstalledExtension[]>>;
  extensionsCatalog: () => Promise<
    Result<{
      packages: import("@lifequest/vault-core/pure").CatalogPackageView[];
      checkedAt: string;
      errors: string[];
    }>
  >;
  extensionsInstall: (input: {
    registryId?: string;
    kind: import("@lifequest/vault-core/pure").ExtensionKind;
    id: string;
  }) => Promise<
    Result<{
      extension: import("@lifequest/vault-core/pure").InstalledExtension;
      notice: import("@lifequest/vault-core/pure").ExtensionUpdateNotice | null;
    }>
  >;
  extensionsInstallLocal: () => Promise<
    Result<import("@lifequest/vault-core/pure").InstalledExtension | null>
  >;
  extensionsSetSettings: (
    kind: import("@lifequest/vault-core/pure").ExtensionKind,
    id: string,
    patch: { enabled?: boolean; autoUpdate?: boolean },
  ) => Promise<Result<import("@lifequest/vault-core/pure").InstalledExtension>>;
  extensionsHistory: (
    kind: import("@lifequest/vault-core/pure").ExtensionKind,
    id: string,
  ) => Promise<Result<import("@lifequest/vault-core/pure").ExtensionHistoryEntry[]>>;
  extensionsRollback: (
    kind: import("@lifequest/vault-core/pure").ExtensionKind,
    id: string,
    historyId?: string | null,
  ) => Promise<Result<import("@lifequest/vault-core/pure").InstalledExtension>>;
  extensionsRemove: (
    kind: import("@lifequest/vault-core/pure").ExtensionKind,
    id: string,
  ) => Promise<Result<{ removed: true }>>;
  extensionsCheckUpdates: () => Promise<
    Result<{
      checkedAt: string;
      updated: import("@lifequest/vault-core/pure").ExtensionUpdateNotice[];
      availableUpdates: import("@lifequest/vault-core/pure").CatalogPackageView[];
      errors: string[];
    }>
  >;
  extensionsCardData: (
    id: string,
    domainSlug: string | null,
  ) => Promise<
    Result<{
      extension: import("@lifequest/vault-core/pure").InstalledExtension;
      html: string;
      data: Record<string, unknown>;
    }>
  >;
  onExtensionsUpdated: (
    cb: (notices: import("@lifequest/vault-core/pure").ExtensionUpdateNotice[]) => void,
  ) => () => void;
  /**
   * The vault changed: re-read whatever the page draws. `revision` only ever
   * moves forward, so a listener can ignore a value it has already seen.
   */
  onVaultDataChanged: (
    cb: (
      revision: number,
      notice?: { revision: number; topics: string[]; domainSlug?: string | null },
    ) => void,
  ) => () => void;
  /**
   * The companion's status moved after it was first reported — the model probe
   * answers after the ready status, so a late verdict reaches the screen here.
   */
  onCompanionStatusChanged: (cb: (status: CompanionStatus) => void) => () => void;
  windowChrome: {
    get: () => Promise<{ overlay: boolean; platform: string }>;
    setTitleBarOverlay: (opts: {
      color: string;
      symbolColor: string;
    }) => Promise<void>;
    minimize: () => void;
    toggleMaximize: () => void;
    close: () => void;
    isMaximized: () => Promise<boolean>;
    onMaximizeChange: (cb: (maximized: boolean) => void) => () => void;
  };
  voice: {
    state: () => Promise<VoiceStateView>;
    updateSettings: (
      patch: VoiceSettingsPatch,
    ) => Promise<Result<VoiceStateView>>;
    downloadPack: (packId: string) => Promise<Result<VoiceStateView>>;
    removePack: (packId: string) => Promise<Result<VoiceStateView>>;
    dictationStart: (opts?: {
      language?: string;
      context?: VoiceContextBias;
    }) => Promise<Result<{ sessionId: string; language: string }>>;
    dictationChunk: (
      sessionId: string,
      pcm16k: Float32Array,
    ) => Promise<Result<VoiceSessionUpdate>>;
    dictationStop: (sessionId: string) => Promise<Result<{ text: string }>>;
    transcribeWav: (
      bytes: Uint8Array,
    ) => Promise<
      Result<{
        text: string;
        language: string;
        durationMs: number;
        rtf: number;
      }>
    >;
    ttsSetHfToken: (token: string) => Promise<Result<VoiceStateView>>;
    ttsClearHfToken: () => Promise<Result<VoiceStateView>>;
    ttsDownloadModels: (opts?: {
      includeCloning?: boolean;
    }) => Promise<Result<VoiceStateView>>;
    ttsRemoveModels: () => Promise<Result<VoiceStateView>>;
    ttsSpeak: (opts: {
      text: string;
      voiceId?: string;
      language?: string;
      turnId?: string;
    }) => Promise<Result<{ requestId: string }>>;
    ttsStop: () => Promise<Result<void>>;
    ttsCloneVoice: (opts: {
      name: string;
      transcript: string;
      language: string;
      wavBytes: Uint8Array;
    }) => Promise<
      Result<{ voice: NeuTtsCustomVoiceView; warnings: string[] }>
    >;
    ttsDeleteCustomVoice: (voiceId: string) => Promise<Result<VoiceStateView>>;
    onEvent: (cb: (event: VoiceEvent) => void) => () => void;
  };
};

type PhoneTranscriptionMode = "auto" | "local" | "api";

type VoiceSettings = {
  schemaVersion: 1;
  sttPackId: string;
  sttLanguage: string;
  phoneTranscriptionMode: PhoneTranscriptionMode;
  idleUnloadMs: number;
  ttsVoiceId: string;
  ttsLanguage: string;
  ttsAutoSpeak: boolean;
};

type VoiceSettingsPatch = Partial<
  Pick<
    VoiceSettings,
    | "sttPackId"
    | "sttLanguage"
    | "phoneTranscriptionMode"
    | "idleUnloadMs"
    | "ttsVoiceId"
    | "ttsLanguage"
    | "ttsAutoSpeak"
  >
>;

type VoicePackView = {
  id: string;
  name: string;
  file: string;
  languages: readonly { code: string; label: string }[];
  gzBytes: number;
  recommended: boolean;
  installed: boolean;
  installedBytes: number | null;
  installedAt: string | null;
};

type VoiceDownloadProgress = {
  packId: string;
  file: string;
  phase: "downloading" | "extracting" | "verifying" | "done" | "error";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string;
};

type VoiceContextBias = {
  title?: string;
  description?: string;
  caption?: string;
  score?: number;
};

type VoiceSessionUpdate = {
  committedText: string;
  partialText: string;
  eou?: { at: number; p: number };
};

type NeuTtsStockVoiceView = {
  id: string;
  label: string;
  language: string;
  transcript: string;
  file: string;
  installed: boolean;
};

type NeuTtsCustomVoiceView = {
  id: string;
  label: string;
  language: string;
  transcript: string;
  file: string;
  createdAt: string;
};

type NeuTtsTtsStatusView = {
  workerAvailable: boolean;
  workerLoaded: boolean;
  modelsInstalled: boolean;
  cloningInstalled: boolean;
  hasHfToken: boolean;
  downloading: boolean;
  speakingId: string | null;
  stockVoices: readonly NeuTtsStockVoiceView[];
  customVoices: readonly NeuTtsCustomVoiceView[];
  languages: readonly { code: string; label: string }[];
  modelsDir: string;
};

type VoiceStateView = {
  settings: VoiceSettings;
  packs: VoicePackView[];
  runtimeAvailable: boolean;
  runtimeLoaded: boolean;
  runtimeVariant: "relaxed" | "baseline" | null;
  activeDictationId: string | null;
  downloadingPackId: string | null;
  modelsDir: string;
  tts: NeuTtsTtsStatusView;
};

type VoiceEvent =
  | { type: "state"; state: VoiceStateView }
  | { type: "download"; progress: VoiceDownloadProgress }
  | {
      type: "dictation";
      sessionId: string;
      committedText: string;
      partialText: string;
      eou?: { at: number; p: number };
    }
  | {
      type: "tts-audio";
      requestId: string;
      pcmBase64: string;
      sampleRate: number;
      chunkIndex: number;
    }
  | {
      type: "tts-state";
      requestId: string | null;
      status: "idle" | "speaking" | "done" | "cancelled" | "error";
      error?: string;
    };

declare global {
  interface Window {
    lifequest?: LifequestApi;
    __LQ_SPLASH_T0?: number;
  }
}

export type {
  AgentChoiceId,
  ChatStreamEvent,
  HarnessTurnCapabilities,
  TranscriptEntry,
  TranscriptImage,
  TranscriptMessage,
  TurnUsage,
  CompanionHarnessChanged,
  CompanionInstructionsContext,
  CompanionModelCatalog,
  CompanionModelChoice,
  CompanionModelProvider,
  CompanionProfileInfo,
  CompanionProfilesResult,
  CompanionPrompts,
  CompanionRuntimeOverride,
  CompanionStreamFrame,
  CompanionSkill,
  CompanionStatus,
  FocusedCardContext,
  HarnessId,
  HarnessSummary,
  HermesSession,
  LifequestApi,
  PageContextInput,
  PhoneDeviceView,
  PhoneDraftView,
  PhonePairingView,
  PhoneStateView,
  PiSettings,
  RecentVaultEntry,
  Result,
  UpdateAsset,
  UpdateDecision,
  VaultAgentAddInput,
  VaultAgentBinding,
  VaultAgentProfile,
  VaultAgentsState,
  PhoneTranscriptionMode,
  NeuTtsCustomVoiceView,
  NeuTtsStockVoiceView,
  NeuTtsTtsStatusView,
  VoiceContextBias,
  VoiceDownloadProgress,
  VoiceEvent,
  VoicePackView,
  VoiceSessionUpdate,
  VoiceSettings,
  VoiceSettingsPatch,
  VoiceStateView,
};
