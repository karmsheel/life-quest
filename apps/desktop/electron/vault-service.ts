import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fetchExternalCalendarEvents } from "./calendar-transport.ts";
import { hermesRoot, listHermesProfiles } from "./companion-profile.ts";
import {
  addCalendarConnection,
  amendDecision,
  applyScriptBlock,
  appendLog,
  assertPhysicalContainment,
  archiveDomain,
  clearVaultPathCache,
  closeAllDomainSqlites,
  closeAllVaultCaches,
  collectImpliedTurn,
  COMPANION_ACTOR,
  createDatabase,
  createDecision,
  createFairRwLane,
  createManualDecision,
  createDomain,
  createIdealState,
  createPage,
  createSignal,
  createVault,
  confirmOnboarding,
  dailyNotesInWindow,
  deleteDomain,
  deleteIdealState,
  deleteImage,
  deletePage,
  deleteRow,
  deleteSignal,
  discardOnboardingProposal,
  dismissAgent,
  dismissBriefItem,
  DOCUMENT_KINDS,
  ensurePlanningStub,
  ensureReview,
  ensureReviewPage,
  fileImpliedChanges,
  getDailyNote,
  invalidateAreaFence,
  invalidateVaultCache,
  loadCalendarState,
  readCompanionBrief,
  recordCalendarSyncResult,
  removeCalendarConnection,
  todayLocalIso,
  updateCalendarConnection,
  type CalendarAddInput,
  type CalendarUpdateInput,
  type ExternalCalendarState,
  searchVaultCached,
  type SearchHit,
  getDatabase,
  getDocument,
  getIdealState,
  getPage,
  getPeriodPack,
  getReview,
  getReviewNotebook,
  getReviewPageBody,
  getRow,
  getAsset,
  getAssetBoard,
  hireAgent,
  libraryCreate,
  libraryDelete,
  libraryGet,
  libraryList,
  libraryUpdate,
  listAboutRevisions,
  listAgents,
  listConnectedAgents,
  listDatabases,
  listDailyNotes,
  listDecisionSummary,
  listDecisions,
  listDoctrineRevisions,
  listIdealStates,
  listImages,
  listAssets,
  listManualDecisions,
  listPages,
  listPinBoard,
  listPlanningIndex,
  listReviewIndex,
  listRows,
  listSignals,
  liveAreaSlugs,
  loadMapState,
  markConnectedAgent,
  markReviewDone,
  openLiveDomain,
  openVault,
  registerScopedConnectedAgent,
  normaliseFinancePayeeHistory,
  projectCreate,
  projectGet,
  projectList,
  projectUpdate,
  readDocumentMedia,
  readImage,
  readSignalFile,
  readSignalImage,
  readOnboardingProposal,
  readOnboardingRecord,
  readLog,
  readLogTail,
  runScriptBlock,
  resolveDecision,
  saveDatabaseFile,
  readDatabaseFile,
  saveDocument,
  saveDocumentMedia,
  saveImage,
  saveAsset,
  saveAssetBoard,
  readAsset,
  parseAssetRef,
  updateAsset,
  deleteAsset,
  linkAssetArea,
  // The one-time consolidation of the pre-store file stores into `assets/`.
  consolidateLibrary,
  proposeLibraryConsolidation,
  setDocumentLocked,
  setLibraryLocked,
  setDatabaseIcon,
  setPins,
  setPinBoardLocked,
  isAreaLive,
  startOnboarding,
  unarchiveDomain,
  unlockDomain,
  unlockReview,
  updateConnectedAgent,
  updateAgent,
  updateDomain,
  updateIdealState,
  updateImage,
  updatePage,
  writeDailyNote,
  // Agent-built dashboard views (plan.md design)
  saveView,
  listViews,
  getView,
  deleteView,
  runView,
  runViewBlocks,
  runSavedView,
  updateSettings,
  updateSignal,
  upsertRow,
  USER_ACTOR,
  vaultPaths,
  withVaultRead as withSharedVaultRead,
  withVaultWrite as withSharedVaultWrite,
  writeReview,
  writeReviewPage,
  // The cadence's standing review rules, and the snapshot pass that fills the
  // review from them before an interview starts.
  getReviewSkill,
  writeReviewSkill,
  prepopulateReview,
  // Phase 6: the Analytics matrix, and the metric events/log/define door the
  // page uses to log and create definitions. The writes apply immediately (the
  // add-vs-change split): editing an existing definition stays on the Decision
  // path.
  getAnalyticsMatrix,
  listMetricEvents,
  logMetric,
  defineMetric,
  ensureNoteboxMetrics,
  getMetric,
  draftToDefineMetricInput,
  proposeMetricDefinitionChange,
  isReviewCadence,
  addDatabaseColumn,
  withDecisionDisplayLabels,
  exportDomainBooks,
  restoreDomainBooks,
  applyGoalsCommand,
  createAutomation,
  deleteAutomation,
  loadAutomations,
  markAutomationRun,
  updateAutomation,
  applyMapCommand,
  installFinanceKit,
  ensureManualCapturesDatabase,
  reconcileManualCaptures,
  installMentorsKit,
  applyCareerCommand,
  readCareerBook,
  type CareerBook,
  refreshFxRate,
  setFxRateSource,
  fxSourceOf,
  listInstalledKits,
  isReceiptStoreReady,
  getFinanceKitSettings,
  setFinanceCaptureAccount,
  budgetVsActual,
  netWorth,
  scenarioCompare,
  saveAssumptionSet,
  acceptIngestRows,
  editIngestRow,
  ingestFile as ingestFileCore,
  listIngestBatches,
  listIngestRows,
  listMappings,
  proposeMapping,
  rejectIngestRows,
  linkDatabaseAdapter,
  unlinkDatabaseAdapter,
  syncDatabase,
  syncLinkedDatabases,
  listSyncConflicts,
  resolveSyncConflict,
  type AgentHire,
  type AutomationRecord,
  type AutomationRunPatch,
  type ConnectedAgent,
  type DailyNote,
  type DailyNoteIndexEntry,
  type DatabaseColumnType,
  type GoalsCommand,
  type IdealStateCreateInput,
  type IdealStateDocument,
  type IdealStateIndexEntry,
  type IdealStateUpdatePatch,
  type ImageSaveInput,
  type ImageUpdatePatch,
  type Asset,
  type AssetFilter,
  type AssetSaveInput,
  type ConsolidationReport,
  type AssetUpdatePatch,
  type VisionBoard,
  type VaultImage,
  type ImpliedChange,
  type ImpliedFilingOutcome,
  type IngestBatch,
  type IngestFileResult,
  type IngestMapping,
  type IngestRow,
  type IngestSourceKind,
  type MapActor,
  type MapCommand,
  type MapStoreState,
  type DecisionAmendment,
  type DecisionRecord,
  type DocumentKind,
  type DocumentTarget,
  type ManualDecisionInput,
  type ManualDecisionRecord,
  type AboutRevision,
  type DoctrineDocument,
  type DoctrineRevision,
  type DomainMeta,
  type DomainRecord,
  type LibraryCreateInput,
  type LibraryDocument,
  type LibraryListResult,
  type LibraryUpdatePatch,
  type Project,
  type ProjectCreateInput,
  type ProjectListResult,
  type ProjectUpdatePatch,
  type LifeEvent,
  type MappingWriteResult,
  type OnboardingConfirmOptions,
  type OnboardingConfirmResult,
  type OnboardingRecord,
  type PeriodPack,
  type PlanningStub,
  type Result,
  type ReviewCadence,
  type ReviewPrepopulateResult,
  type ReviewNotebook,
  type ReviewPageBody,
  type ReviewPageWriteOutcome,
  type ReviewRecord,
  type ReviewWriteOutcome,
  type ReviewSkill,
  type AnalyticsMatrix,
  type MetricDefinition,
  type MetricDefinitionDraft,
  type MetricEventRow,
  type MetricEvents,
  type SignalChainListResult,
  type SignalCreateInput,
  type SignalRecord,
  type SignalUpdatePatch,
  type VaultSettings,
  type VaultSnapshot,
  type AdapterKind,
  type AdapterSecretStore,
  type AssumptionDelta,
  type SyncResult,
  type SyncConflict,
  listInstalledExtensions,
  getInstalledExtensionPayload,
  listExtensionHistory,
  setExtensionSettings,
  rollbackExtension,
  removeExtension,
  type ExtensionHistoryEntry,
  type ExtensionKind,
  type ExtensionUpdateNotice,
  type InstalledExtension,
} from "@lifequest/vault-core";
import {
  checkExtensionUpdates,
  fetchExtensionCatalog,
  installExtensionFromCatalog,
  installLocalExtensionFolder,
  type CatalogFetchResult,
  type ExtensionUpdateCheckResult,
} from "./extension-registry.ts";
import { buildExtensionCardData } from "./extension-data.ts";
import { getFileUnsolicited } from "./companion-filing.js";
import { readChatImage } from "./chat-image.js";
import { prepareReceipt } from "./receipt-image.js";
import {
  commitVisionImage,
  prepareVisionImage,
  visionGenerateRequest,
  type GeneratedVisionImage,
  type VisionImageSize,
} from "./vision-image-gen.js";
import { pendingReceipt } from "./pending-receipt.js";
import {
  storedAttachmentAbsolutePath,
  storeAttachment,
  type AttachmentKind,
} from "./attachment-store.js";
import { pendingAttachments } from "./pending-attachment.js";
import {
  getActiveDomain,
  listRecentVaults,
  recordRecentVault,
  setActiveDomain,
  type RecentEntry,
} from "./recent-vaults.js";
import { setVaultScope } from "./vault-scope.js";
import {
  adoptLegacyVaultDataOnce,
  applyVaultAgentBinding,
  detectLegacyInstall,
} from "./vault-agents.js";
import {
  clearHermesKey,
  getHermesKey,
  hasHermesKey,
  hermesKeyEndpoint,
  adoptHermesKeyEndpoint,
  setHermesKey,
  getAdapterSecret,
  setAdapterSecret,
  clearAdapterSecret,
} from "./secrets.js";
import { authorizeSecretDial } from "./secret-transport.ts";
import { isSafeSessionId } from "../shared/session-id.ts";
import {
  bindRemoteAgentId,
  dropInvite,
  dropRemoteAgentBearer,
  ensureCompanionToken,
  ensureRemoteAgentBearer,
  getRemoteAgentBearer,
  listUnusedInvites,
  mintInvite,
} from "./pairing-secrets.js";
import { adapterTransport } from "./adapter-transport.js";
import {
  hermesChat,
  hermesScanAgents,
  hermesTest,
} from "./hermes-proxy.js";
import { runPlannerLoop } from "./map-tools.js";
import { noteDataChanged } from "./data-revision.js";
import {
  cachedDecisionList,
  cachedDecisionSummary,
  decisionListGeneration,
  invalidateDecisionList,
  patchCachedDecision,
  storeDecisionList,
  type DecisionListSummary,
} from "./decision-list-cache.js";
import { clearToolPipelineVaultCache } from "./tool-pipeline.js";
import {
  startMcp,
  stopMcp,
  getMcpDoors,
  getPairingSecretsDir,
  type McpDoors,
} from "./mcp-server.js";
import * as companion from "./companion.js";
import * as harness from "./harness/facade.js";
import { startPhoneForVault } from "./phone-service.js";
import type {
  ChatStreamEvent,
  ChatStreamOutcome,
  CompanionInstructionsInput,
  CompanionRuntimeOverride,
  TurnAttachment,
  TurnAttachmentRequest,
} from "./companion-client.js";
import { onboardingContextOf, sanitizeStreamEvent } from "./companion-client.js";
import {
  buildBoundReviewContext,
  startOrResumePlanSession as startOrResumePlanSessionCore,
  startOrResumeReviewSession as startOrResumeReviewSessionCore,
  type BoundSessionResult,
} from "./review-sessions.js";

let currentRoot: string | null = null;
let currentVaultId: string | null = null;
let currentLens: string | null = null;
/**
 * One-shot snapshot populated by `preopenLastVault()` during main startup so
 * the renderer's first `vaultGetSnapshot()` returns immediately without paying
 * a second `openVault()` round trip. Cleared once consumed or on any write.
 */
let preopenedSnapshot: { root: string; snapshot: VaultSnapshot } | null = null;
/**
 * True when a title/record write or focus refresh may have changed what the
 * command palette indexes. Avoids rebuilding FTS5 on every `Mod+K` press when
 * nothing changed since the last build.
 */
let searchIndexDirty = true;

/**
 * The vault service's lifecycle lane, layered over `@lifequest/vault-core`'s
 * shared per-vault fair RW coordinator (`withVaultRead` / `withVaultWrite`).
 *
 *  - `serviceLane` orders vault open/switch transitions against active IPC
 *    reads and writes while letting reads run concurrently;
 *  - once inside `serviceLane`, operations on the open vault also enter that
 *    vault root's shared fair RW lane, so IPC handlers, MCP tools
 *    (`map-tools.ts`), and the phone door (`phone-door.ts`) all serialize
 *    through one coordinator with FIFO read/write fairness.
 *
 * `enqueue`/`withVault` stay the WRITE lane (the safe default); read-only work
 * explicitly asks for `enqueueRead`/`withVaultRead`.
 */
const serviceLane = createFairRwLane();

/** The write lane: strictly serialized across IPC, MCP, and phone doors. */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  return serviceLane.write(() =>
    currentRoot ? withSharedVaultWrite(currentRoot, fn) : fn(),
  );
}

/** The read lane: concurrent with other reads, strictly ordered around writes. */
function enqueueRead<T>(fn: () => Promise<T>): Promise<T> {
  return serviceLane.read(() =>
    currentRoot ? withSharedVaultRead(currentRoot, fn) : fn(),
  );
}

function withVault<T>(fn: (root: string) => Promise<Result<T>>): Promise<Result<T>> {
  preopenedSnapshot = null;
  searchIndexDirty = true;
  return enqueue(async () => {
    if (!currentRoot) return noVaultError<T>();
    return fn(currentRoot);
  });
}

/**
 * A handler that only reads.
 *
 * The root is captured when the task actually starts, not when it was queued,
 * so a read that waited behind a vault switch reads the vault that is open now.
 */
function withVaultRead<T>(fn: (root: string) => Promise<Result<T>>): Promise<Result<T>> {
  return enqueueRead(async () => {
    if (!currentRoot) return noVaultError<T>();
    return fn(currentRoot);
  });
}

/** Serialize an internal main-process vault write (e.g. phone door) on the same queue. */
export function runSerializedVaultWrite<T>(
  fn: (root: string) => Promise<Result<T>>,
): Promise<Result<T>> {
  return withVault(async (root) => {
    const result = await fn(root);
    if (result.ok) noteDataChanged();
    return result;
  });
}

/** Run an internal main-process vault read on the shared read lane. */
export function runSerializedVaultRead<T>(
  fn: (root: string) => Promise<Result<T>>,
): Promise<Result<T>> {
  return withVaultRead(fn);
}

/**
 * What the open vault's tracked files looked like when the app last read them.
 *
 * The mtime is the cheap half: it says "look again". The digest is the half that
 * decides. A file whose bytes are byte-identical is not news — a sync client, an
 * editor's save, or this app's own atomic rewrite can all move an mtime without
 * changing a character, and a prompt the operator can do nothing about is worse
 * than no prompt.
 */
type DoctrineFingerprint = { mtimeMs: number; size: number; digest: string };
let doctrineBaseline: Map<string, DoctrineFingerprint> = new Map();
let doctrineBaselinePending: Promise<void> | null = null;
/** Last MCP start error, surfaced in Settings while a vault is open. */
let mcpError: string | null = null;

function noVaultError<T>(): Result<T> {
  return { ok: false, error: "No vault is open" };
}

/**
 * KAR-70: the pairing secrets dir, from mcp-server. userData, never inside
 * a vault — a vault can be copied or synced, and a copy must not carry
 * the companion's credential with it. Electron's `app` is reached there
 * rather than here, so this module stays loadable outside a running app.
 */
function pairingSecretsDir(): string {
  return getPairingSecretsDir();
}


/**
 * The cold decision-list read currently in flight, if any.
 *
 * Several surfaces ask for the list in the same breath — the rail's badge, the
 * auto-open watcher, the inbox, the dashboard behind the sheet — and each one
 * used to start its own read, which the vault's write queue then serialized:
 * five readers meant five full scans of the Decisions directory before the next
 * write could run. One read is enough for all of them, so a caller that arrives
 * while a read for the same vault and the same generation is open joins it.
 *
 * The generation is part of the identity on purpose: a read that started before
 * a write landed is not the answer a caller who asked after that write should
 * get, so it is joined only while no write has superseded it.
 */
let decisionReadInFlight: {
  root: string;
  generation: number;
  promise: Promise<Result<DecisionRecord[]>>;
} | null = null;

/**
 * Read the decisions and resolve their display labels — the cold path.
 *
 * The labels are resolved here, at the display boundary, rather than in the
 * renderer: a database row's relation cells hold row ids and the card has to
 * draw names. Both halves are what made this expensive, which is why the answer
 * is kept in `decision-list-cache.ts` and only this cache-miss path pays for it.
 */
function readDecisionList(root: string): Promise<Result<DecisionRecord[]>> {
  const promise = withVaultRead(async (openRoot) => {
    // Captured where the read actually runs, not where it was asked for: the
    // vault queue may have run writes (and their patches) in between, and the
    // generation this read has to survive is the one of the state it is
    // reading. Any write that lands after this point moves it again.
    const generation = decisionListGeneration();
    const listed = await listDecisions(openRoot);
    if (!listed.ok) return listed;
    const labeled = await withDecisionDisplayLabels(openRoot, listed.value);
    storeDecisionList(openRoot, labeled, generation);
    return { ok: true, value: labeled };
  });
  decisionReadInFlight = { root, generation: decisionListGeneration(), promise };
  // Settle the bookkeeping without ever deriving an unhandled rejection from
  // the promise the callers already own.
  promise.then(
    () => {
      if (decisionReadInFlight?.promise === promise) decisionReadInFlight = null;
    },
    () => {
      if (decisionReadInFlight?.promise === promise) decisionReadInFlight = null;
    },
  );
  return promise;
}

/**
 * Keep the cached list true after one Decision write landed.
 *
 * The write returns the record it wrote, so the cached list is patched with it
 * instead of being thrown away and re-read. Approving a queue of cards is then a
 * run of writes with no list reads in between, which is the difference between
 * the operator waiting on the vault and the operator answering cards.
 *
 * The one record is labeled on its own: patching a bare record into a list of
 * labeled ones would leave that card drawing row ids where every other card
 * draws names. A labeling failure is not worth failing the write over — the
 * cache is invalidated instead, and the next read resolves the labels again.
 */
async function patchDecisionCache(
  root: string,
  record: DecisionRecord,
): Promise<void> {
  try {
    const [labeled] = await withDecisionDisplayLabels(root, [record]);
    patchCachedDecision(root, labeled ?? record);
  } catch {
    invalidateDecisionList();
  }
}

/**
 * The adapter secret store vault-core takes, built once.
 *
 * `AdapterSecretStore` answers `put`/`delete` with a plain promise, while the
 * Keystore under it answers with a `Result`. A refusal has to become something
 * the callers can see: `put` throws (every link path already sits in a try that
 * turns a throw into a failed Result), and a refused delete is swallowed the
 * way the adapters' own `.catch(() => undefined)` would.
 *
 * One definition, six callers: it used to be six copies of the same literal,
 * which is why the mismatch went unnoticed.
 */
function adapterSecretStore(vaultId: string): AdapterSecretStore {
  // Adapter secrets live per vault: a binding id (a Sheet or Notion id) is
  // plaintext in `registry.json`, so a shared vault carrying the same id must
  // not inherit or delete another vault's token.
  const owner = vaultId.trim() || "no-vault";
  return {
    get: (bindingId) => getAdapterSecret(owner, bindingId),
    put: async (bindingId, secret) => {
      const stored = await setAdapterSecret(owner, bindingId, secret);
      if (!stored.ok) throw new Error(stored.error);
    },
    delete: async (bindingId) => {
      await clearAdapterSecret(owner, bindingId).catch(() => undefined);
    },
  };
}

/**
 * The digest of a file's bytes, or null when it is gone.
 *
 * The doctrine files and the two store files are small (a few KB), so a full
 * read is cheaper than keeping a second copy of every document in memory just to
 * compare it.
 */
async function fingerprintFile(filePath: string): Promise<DoctrineFingerprint | null> {
  try {
    const bytes = await fs.readFile(filePath);
    return {
      mtimeMs: (await fs.stat(filePath)).mtimeMs,
      size: bytes.byteLength,
      digest: createHash("sha256").update(bytes).digest("hex"),
    };
  } catch {
    // Missing file — omitted from the baseline, which makes a later appearance
    // an addition rather than a phantom change (the path is simply not tracked).
    return null;
  }
}

/**
 * How many tracked files are read and hashed at once.
 *
 * The baseline is taken on every open, every refresh and after every write the
 * app makes, and it reads each tracked file whole to hash it. One at a time that
 * is a chain of N sequential reads on the main process; sixteen at a time is one
 * pass the OS can issue in parallel, and the map is rebuilt from the results so
 * the order the files were read in still does not matter.
 */
const DOCTRINE_SCAN_CHUNK = 16;

/**
 * Read the tracked files as the vault on disk is now: every area's doctrine
 * markdown, the Map store and About me, and Goals.
 *
 * Called when the app reads the vault (open, refresh, create) and after every
 * write the app itself makes, so "changed on disk" means "changed since the app
 * last looked", never "since some checkpoint only the IPC door knew about".
 */
async function captureDoctrineBaseline(root: string): Promise<void> {
  const paths = vaultPaths(root);
  const next = new Map<string, DoctrineFingerprint>();
  const tracks: string[] = [];
  try {
    const liveSlugs = await liveAreaSlugs(root);
    for (const slug of liveSlugs) {
      const area = await openLiveDomain(root, slug);
      if (!area.ok) continue;
      for (const kind of DOCUMENT_KINDS) {
        tracks.push(area.value.paths.documentMd(kind));
      }
    }
  } catch {
    // No domains dir — the store files below are still tracked.
  }
  // Watch the Map store and Goals files so external edits surface in the
  // focus reload prompt.
  tracks.push(paths.mapJson, paths.aboutMd, paths.goalsJson);
  for (let i = 0; i < tracks.length; i += DOCTRINE_SCAN_CHUNK) {
    const batch = tracks.slice(i, i + DOCTRINE_SCAN_CHUNK);
    const fingerprints = await Promise.all(
      batch.map(async (filePath) => ({
        filePath,
        fingerprint: await fingerprintFile(filePath),
      })),
    );
    for (const { filePath, fingerprint } of fingerprints) {
      if (fingerprint) next.set(filePath, fingerprint);
    }
  }
  doctrineBaseline = next;
}

/** Update a single tracked file in the baseline instead of rehashing the whole vault. */
async function updateDoctrineBaselineFile(filePath: string): Promise<void> {
  const fingerprint = await fingerprintFile(filePath);
  if (fingerprint) {
    doctrineBaseline.set(filePath, fingerprint);
  } else {
    doctrineBaseline.delete(filePath);
  }
}

/**
 * Drop short-lived read-cache stamps when the window regains focus so external
 * edits made outside this process are picked up immediately on the next read.
 */
export function onWindowFocusInvalidate(): void {
  preopenedSnapshot = null;
  searchIndexDirty = true;
  if (!currentRoot) return;
  invalidateAreaFence(currentRoot);
  invalidateVaultCache(currentRoot);
  clearToolPipelineVaultCache(currentRoot);
}

/**
 * Move the baseline past writes this process just made through a door that does
 * not go through the IPC wrappers above.
 *
 * The MCP door — the companion's only way to write — applies map commands
 * straight through `map-tools.ts`, and deleting an archived area removes its
 * doctrine files. Neither is a `withVault` caller, so without this the next
 * focus check reads the app's own work as somebody else's edit and asks the
 * operator to reload a vault that is already current.
 *
 * Queued, not awaited: the read has to land after every write in flight, and a
 * caller that is itself running inside the queue must never wait on it. Nobody
 * reads the answer — the next focus check needs the baseline, and it is queued
 * behind this task.
 */
export function rebaselineVaultFiles(): void {
  if (!currentRoot) return;
  const root = currentRoot;
  void enqueue(async () => {
    await captureDoctrineBaseline(root);
  }).catch(() => undefined);
}

/**
 * Re-stat the tracked files and report the ones whose bytes are not what the app
 * last read. A missing tracked file counts: the page is older than a vault that
 * lost a document, and the operator is the one who can put it back.
 *
 * Does not update the baseline, so the notice stays up until the operator
 * reloads or dismisses it. Runs on the vault READ lane: it writes nothing, and
 * the old write-queue placement meant a window focus could put a whole-vault
 * stat sweep ahead of the operator's own card reads.
 *
 * `DOCTRINE_SCAN_CHUNK` at a time, not file by file: this is a stat per tracked
 * doctrine file across every area, and on a vault with twenty areas that is 100+
 * sequential stats on the thread that paints the window.
 */
export async function detectExternalDoctrineChanges(): Promise<
  { path: string }[]
> {
  if (doctrineBaselinePending) await doctrineBaselinePending;
  return enqueueRead(async () => {
    if (!currentRoot || doctrineBaseline.size === 0) return [];
    const entries = [...doctrineBaseline.entries()];
    const changed: { path: string }[] = [];
    for (let i = 0; i < entries.length; i += DOCTRINE_SCAN_CHUNK) {
      const batch = entries.slice(i, i + DOCTRINE_SCAN_CHUNK);
      const results = await Promise.all(
        batch.map(async ([filePath, previous]): Promise<{ path: string } | null> => {
          let stat: Awaited<ReturnType<typeof fs.stat>>;
          try {
            stat = await fs.stat(filePath);
          } catch {
            return { path: filePath };
          }
          // The cheap half: an untouched mtime and size cannot hide an edit.
          if (stat.mtimeMs === previous.mtimeMs && stat.size === previous.size) {
            return null;
          }
          // The half that decides: bytes this app already read are not news.
          const fingerprint = await fingerprintFile(filePath);
          if (!fingerprint || fingerprint.digest !== previous.digest) {
            return { path: filePath };
          }
          return null;
        }),
      );
      for (const hit of results) if (hit) changed.push(hit);
    }
    return changed;
  });
}

async function rememberOpen(snapshot: VaultSnapshot): Promise<void> {
  // Opening a vault (or switching to another one) makes the cached decision
  // list somebody else's list. A root check would already refuse to serve it,
  // but a vault close followed by a re-open of the same folder must not carry
  // the previous open's answer either.
  invalidateDecisionList();
  // The previous vault's handles are released here, before the new root is
  // published: an open SQLite connection would keep that vault's book locked
  // (and on Windows unremovable) long after the operator left it, and the
  // verified-prefix cache would vouch for directories under the old root.
  if (currentRoot !== snapshot.rootPath) {
    closeAllDomainSqlites();
    closeAllVaultCaches();
    clearVaultPathCache();
    clearToolPipelineVaultCache();
  }
  searchIndexDirty = true;
  currentRoot = snapshot.rootPath;
  currentVaultId = snapshot.lifequest.id;
  // The vault is now current, and that includes everything keyed by it: the
  // chat stores read this before they answer a single list. Published before
  // the lens and the MCP doors so no read can land on the previous vault.
  setVaultScope({ id: snapshot.lifequest.id, rootPath: snapshot.rootPath });
  // Restore the persisted lens for this vault (KAR-6).
  const persisted = await getActiveDomain(snapshot.lifequest.id);
  // A persisted lens that is locked or archived no longer names a lens: the
  // area the studio reopens on is Life, not a hidden one.
  const persistedDomain =
    persisted === null
      ? undefined
      : snapshot.domains.find((d) => d.slug === persisted);
  currentLens =
    persistedDomain && isAreaLive(persistedDomain) ? persisted : null;
  if (persisted !== null && currentLens === null) {
    await setActiveDomain(snapshot.lifequest.id, null);
  }
  // Capture the doctrine baseline in the background on the read lane so opening
  // the vault does not wait on hashing 35+ files before returning to the UI,
  // while `detectExternalDoctrineChanges()` awaits it so checks never race.
  const baselineRoot = snapshot.rootPath;
  const pending = enqueueRead(async () => {
    if (currentRoot === baselineRoot) {
      await captureDoctrineBaseline(baselineRoot);
    }
  })
    .catch(() => undefined)
    .finally(() => {
      if (doctrineBaselinePending === pending) doctrineBaselinePending = null;
    });
  doctrineBaselinePending = pending;
  // Whether this install has a pre-vault world must be read BEFORE this open is
  // recorded as recent: afterwards every install looks like it had a previous
  // vault, and a fresh install whose machine happens to have Hermes on PATH
  // would bind the shared `lifequest` agent on its first open. Reading the
  // history is best-effort, and an unreadable one is treated as legacy — losing
  // an operator's old chats is worse than a fresh vault that starts clean.
  let legacyInstall: boolean;
  try {
    legacyInstall = await detectLegacyInstall();
  } catch {
    legacyInstall = true;
  }
  await recordRecentVault({
    id: snapshot.lifequest.id,
    name: snapshot.lifequest.name,
    path: snapshot.rootPath,
  });
  // The vault's chats and agents follow it, so its agent binding is settled
  // before anything reads either store. The one-time adoption runs first: it is
  // what gives the vault that was open at the upgrade the chats and agent the
  // app used to keep, and every other vault — and every fresh install — starts
  // clean.
  //
  // Neither step may fail the open. An unreadable binding, a profile that is
  // gone, or an adoption that cannot move a file is a companion status (or a
  // chat that stays where it was) the operator can act on — not a reason to keep
  // the previous vault's chats on screen.
  try {
    await adoptLegacyVaultDataOnce(snapshot.lifequest.id, {
      legacyInstall,
      effectiveHarness: harness.activeHarnessId(),
    });
  } catch {
    // The old chats stay where they are; the vault is still open.
  }
  try {
    await applyVaultAgentBinding({
      id: snapshot.lifequest.id,
      rootPath: snapshot.rootPath,
    });
  } catch {
    // The companion reports its own failure on the status bus.
  }
  // Open the loopback MCP doors for this vault. A failed start keeps the
  // vault open; we record the error for Settings instead of throwing.
  // startMcp rebinds when a listener already exists, so switching vaults
  // moves both doors rather than leaving them on the first vault.
  mcpError = null;
  const mcpResult = await startMcp(
    snapshot.rootPath,
    snapshot.lifequest.id,
    () => currentLens,
  );
  if (!mcpResult.ok) {
    mcpError = mcpResult.error;
  }
  // The phone door follows the same life as the vault: one root, rebound on a
  // switch. A failed bind is recorded in the phone service for Settings and
  // never fails the open.
  try {
    await startPhoneForVault(snapshot.rootPath);
  } catch {
    // startPhoneForVault reports its own errors; a broken door must not make
    // the vault unopenable.
  }
  // KAR-70: the doors are now bound to this vault, so the profile must carry
  // this vault companion token. Switching vaults has to refresh the header,
  // or the profile keeps a bearer the rebound doors no longer accept.
  //
  // ensureCompanionToken is called directly, not through
  // ensureCurrentCompanionToken: that helper enqueues, and rememberOpen is
  // already holding the vault queue, so the inner task would wait on the
  // outer one and the open would never finish. Best effort either way — a
  // profile that cannot be written must not fail the open.
  let token: string | null = null;
  try {
    token = await ensureCompanionToken(pairingSecretsDir(), snapshot.lifequest.id);
  } catch {
    token = null;
  }
  // DOOR-01: only hand the bearer to the profile when THIS process owns the
  // local door. `startMcp` can fail (a port-squatter already on 8643), and a
  // profile written with a token + url pointing at a door we did not bind would
  // hand the master bearer to whatever is listening there.
  const doors = getMcpDoors();
  const localDoorIsOurs = Boolean(doors.localUrl);
  await companion.companionWriteMcpProfile(localDoorIsOurs ? token : null);
  // KAR-71: the profile now names a live door, but the host read its
  // `mcp_servers` when it started — and a host that was already running when
  // these doors bound has parked on them, which leaves every session on the
  // profile without lifequest tools until Hermes probes it again 300s later.
  // Ask after the handshake window and, if the companion never arrived, cycle
  // THIS profile's served runtime through the host's control socket. Never
  // restart the host: it is the one multiplexer every profile on this machine
  // shares. Deliberately not awaited: the vault is open, the answer is a scoped
  // refresh that takes seconds, and neither a slow host nor a failed one may
  // hold the open — or the vault queue this runs on — while it is decided.
  void companion.companionConfirmDoors().catch(() => {
    /* the companion's own status is where a failure to reach it is reported */
  });
}

export function getMcpError(): string | null {
  return mcpError ?? getMcpDoors().localError;
}

/**
 * KAR-70: both doors and their own errors. Settings reads this, so a door
 * that failed to bind shows its error while the other door's url stays.
 */
export function getMcpDoorState(): McpDoors {
  return getMcpDoors();
}

export function getMcpUrl(): string {
  return getMcpDoors().localUrl;
}

// ── KAR-70: the connected-agent roster ────────────────────────────────

/**
 * The open vault's roster. Rejected and revoked rows stay in the file but
 * are omitted from the list the UI renders: there is nothing left to act
 * on for either of them.
 */
export async function connectedAgentsList(): Promise<Result<ConnectedAgent[]>> {
  return enqueue(async () => {
    if (!currentRoot) return noVaultError<ConnectedAgent[]>();
    const res = await listConnectedAgents(currentRoot);
    if (!res.ok) return res;
    return {
      ok: true,
      value: res.value.filter((a) => a.status === "pending" || a.status === "active"),
    };
  });
}

/** The operator's grant edit: the domain list, Write, and Schedule. */
export async function connectedAgentsUpdate(
  id: string,
  patch: { access?: "read" | "write"; domainSlugs?: string[]; schedule?: boolean },
): Promise<Result<ConnectedAgent>> {
  return enqueue(async () => {
    if (!currentRoot) return noVaultError<ConnectedAgent>();
    if (typeof id !== "string" || !id) {
      return { ok: false, error: "Agent id is required" };
    }
    if (!patch || typeof patch !== "object") {
      return { ok: false, error: "A grant patch is required" };
    }
    const updated = await updateConnectedAgent(currentRoot, id, patch);
    if (updated.ok) {
      // Refresh any live remote Hermes WS session's MCP manifest so toggling
      // Write or changing assigned areas takes effect on the next turn.
      void companion.companionReloadRemoteMcp().catch(() => undefined);
    }
    return updated;
  });
}

/**
 * Revoke. The bearer hash stays in the secrets file, so that key reconnects
 * as this same revoked row instead of introducing itself a second time.
 */
export async function connectedAgentsRevoke(
  id: string,
): Promise<Result<ConnectedAgent>> {
  return enqueue(async () => {
    if (!currentRoot) return noVaultError<ConnectedAgent>();
    if (typeof id !== "string" || !id) {
      return { ok: false, error: "Agent id is required" };
    }
    return markConnectedAgent(currentRoot, id, "revoked");
  });
}

/**
 * Mint an invite code. The raw code is returned once and only its hash is
 * stored, so this is the only moment the operator ever sees it.
 */
export async function connectedAgentsInvite(): Promise<
  Result<{ id: string; code: string; expiresAt: string }>
> {
  return enqueue(async () => {
    if (!currentVaultId) {
      return noVaultError<{ id: string; code: string; expiresAt: string }>();
    }
    const res = await mintInvite(pairingSecretsDir(), currentVaultId);
    if (!res.ok) return res;
    // The id travels with the code so a Drop can name the record. Only
    // the hash is stored, and the code itself is returned exactly once.
    return {
      ok: true,
      value: {
        id: res.value.id,
        code: res.value.code,
        expiresAt: res.value.expiresAt,
      },
    };
  });
}

/**
 * KAR-70: the invites still waiting to be used, as . Never
 * the code — only its hash is stored.
 */
export async function connectedAgentsListInvites(): Promise<
  Result<{ id: string; expiresAt: string }[]>
> {
  return enqueue(async () => {
    if (!currentVaultId) {
      return noVaultError<{ id: string; expiresAt: string }[]>();
    }
    return {
      ok: true,
      value: await listUnusedInvites(pairingSecretsDir(), currentVaultId),
    };
  });
}

/** Drop an unused invite code. A used code is already spent and stays put. */
export async function connectedAgentsDropInvite(
  id: string,
): Promise<Result<{ dropped: true }>> {
  return enqueue(async () => {
    if (!currentVaultId) return noVaultError<{ dropped: true }>();
    if (typeof id !== "string" || !id) {
      return { ok: false, error: "Invite id is required" };
    }
    const res = await dropInvite(pairingSecretsDir(), currentVaultId, id);
    if (!res.ok) return res;
    // A refusal is not a success: the code is still there, and telling the
    // panel it is gone would leave an invite it can no longer name.
    if (!res.value) {
      return {
        ok: false,
        error: "That invite is unknown or already used, so it was not dropped.",
      };
    }
    return { ok: true, value: { dropped: true } };
  });
}

/**
 * Mint (or reuse) a scoped Invite-door bearer and active read-only ConnectedAgent
 * row for a remote Hermes agent added to the open vault. Runs on the vault queue
 * so `.lifequest/connected-agents.json` is never written concurrently.
 */
export async function connectedAgentsProvisionRemote(input: {
  profileRef: string;
  displayName: string;
  domainSlugs?: string[];
}): Promise<Result<{ bearer: string; fingerprint: string; agent: ConnectedAgent }>> {
  return enqueue(async () => {
    if (!currentRoot || !currentVaultId) {
      return noVaultError<{ bearer: string; fingerprint: string; agent: ConnectedAgent }>();
    }
    const secrets = pairingSecretsDir();
    const record = await ensureRemoteAgentBearer(
      secrets,
      currentVaultId,
      input.profileRef,
    );
    const registered = await registerScopedConnectedAgent(currentRoot, {
      name: input.displayName,
      fingerprint: record.fingerprint,
      ...(input.domainSlugs ? { domainSlugs: input.domainSlugs } : {}),
    });
    if (!registered.ok) return registered;
    await bindRemoteAgentId(
      secrets,
      currentVaultId,
      input.profileRef,
      registered.value.id,
    );
    noteDataChanged();
    return {
      ok: true,
      value: {
        bearer: record.bearer,
        fingerprint: record.fingerprint,
        agent: registered.value,
      },
    };
  });
}

/** Look up the stored scoped bearer for a remote agent in the open vault, if any. */
export async function connectedAgentsGetRemoteBearer(
  profileRef: string,
): Promise<string | null> {
  if (!currentVaultId) return null;
  const record = await getRemoteAgentBearer(
    pairingSecretsDir(),
    currentVaultId,
    profileRef,
  );
  return record?.bearer ?? null;
}

/**
 * Revoke and forget the scoped MCP grant for a remote Hermes agent that was
 * removed from the open vault.
 */
export async function connectedAgentsRevokeRemote(
  profileRef: string,
): Promise<Result<true>> {
  return enqueue(async () => {
    if (!currentRoot || !currentVaultId) return { ok: true, value: true };
    const dropped = await dropRemoteAgentBearer(
      pairingSecretsDir(),
      currentVaultId,
      profileRef,
    );
    if (dropped?.agentId) {
      await markConnectedAgent(currentRoot, dropped.agentId, "revoked").catch(
        () => null,
      );
      noteDataChanged();
    }
    return { ok: true, value: true };
  });
}

/**
 * The companion token for the open vault, minted on first use. This is
 * what the profile writer puts behind the door's Authorization header.
 */
export async function ensureCurrentCompanionToken(): Promise<Result<string>> {
  return enqueue(async () => {
    if (!currentVaultId) return noVaultError<string>();
    return {
      ok: true,
      value: await ensureCompanionToken(pairingSecretsDir(), currentVaultId),
    };
  });
}

export function getCurrentRoot(): string | null {
  return currentRoot;
}

/**
 * Release every file handle the open vault keeps: the pooled SQLite books and
 * the verified-prefix cache.
 *
 * Called when the app quits. A domain book left open leaves its `-wal`/`-shm`
 * beside the vault for SQLite to recover on the next launch, and on Windows an
 * open handle can outlive the process's own exit.
 */
export function releaseVaultHandles(): void {
  preopenedSnapshot = null;
  closeAllDomainSqlites();
  closeAllVaultCaches();
  clearVaultPathCache();
  clearToolPipelineVaultCache();
}

export function getCurrentVaultId(): string | null {
  return currentVaultId;
}

export async function vaultCreate(
  rootPath: string,
  name?: string,
): Promise<Result<VaultSnapshot>> {
  return enqueue(async () => {
    if (typeof rootPath !== "string" || !rootPath.trim()) {
      return { ok: false, error: "A vault folder is required" };
    }
    const abs = path.resolve(rootPath);
    // A vault is a folder the operator picked; the filesystem root and an
    // existing non-directory are never one, and creating a vault skeleton there
    // would write into places the app has no business owning.
    if (path.dirname(abs) === abs) {
      return { ok: false, error: "Choose a folder for the vault, not a filesystem root" };
    }
    try {
      const stat = await fs.stat(abs);
      if (!stat.isDirectory()) {
        return { ok: false, error: `Not a folder: ${abs}` };
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const res = await createVault(abs, name ?? "Personal");
    if (!res.ok) return res;
    await rememberOpen(res.value);
    return res;
  });
}

export async function vaultOpen(
  rootPath: string,
): Promise<Result<VaultSnapshot>> {
  return enqueue(async () => {
    preopenedSnapshot = null;
    const abs = path.resolve(rootPath);
    const res = await openVault(abs);
    if (!res.ok) return res;
    await rememberOpen(res.value);
    // Run one-time migrations/payee repair and linked-adapter network sync
    // asynchronously after open so slow/offline external APIs never block
    // opening the studio.
    const openedRoot = res.value.rootPath;
    const openedVaultId = res.value.lifequest.id;
    void enqueue(async () => {
      if (currentRoot !== openedRoot) return;
      try {
        await ensureManualCapturesDatabase(openedRoot);
      } catch {
        // Missing Manual captures migration must not block opening the vault.
      }
      try {
        await normaliseFinancePayeeHistory(openedRoot);
      } catch {
        // Retry on next open because the marker was never written.
      }
      try {
        const secretStore = adapterSecretStore(openedVaultId);
        const synced = await syncLinkedDatabases(openedRoot, null, {
          secrets: secretStore,
          transport: adapterTransport,
          online: true,
        });
        if (synced.ok && Array.isArray(synced.value) && synced.value.length > 0) {
          noteDataChanged(["db", "views", "metrics", "log"]);
        }
      } catch {
        // Sync failure must not affect an already-open vault.
      }
    }).catch(() => undefined);
    return res;
  });
}

/**
 * Speculatively open the most recently opened vault in parallel with window
 * creation so the renderer's initial `vaultGetSnapshot()` already has data on
 * first mount. No-op when `recent.json` is empty or another vault is open.
 */
export async function preopenLastVault(): Promise<void> {
  try {
    if (currentRoot !== null) return;
    const recent = await listRecentVaults();
    const target = recent[0]?.path?.trim();
    if (!target) return;
    const opened = await vaultOpen(target);
    if (opened.ok && currentRoot === opened.value.rootPath) {
      preopenedSnapshot = { root: opened.value.rootPath, snapshot: opened.value };
    }
  } catch {
    // Best-effort boot acceleration: Welcome flow handles any failure cleanly.
  }
}

export async function vaultGetSnapshot(): Promise<Result<VaultSnapshot | null>> {
  return enqueueRead(async () => {
    if (!currentRoot) return { ok: true, value: null };
    if (preopenedSnapshot && preopenedSnapshot.root === currentRoot) {
      const snap = preopenedSnapshot.snapshot;
      preopenedSnapshot = null;
      return { ok: true, value: snap };
    }
    const res = await openVault(currentRoot);
    if (res.ok) {
      await captureDoctrineBaseline(currentRoot);
    }
    return res;
  });
}

export async function vaultListRecent(): Promise<RecentEntry[]> {
  return listRecentVaults();
}

export async function domainCreate(input: {
  name: string;
  slug?: string;
}): Promise<Result<DomainRecord>> {
  return withVault(async (root) => {
    const res = await createDomain(root, input);
    if (res.ok) await captureDoctrineBaseline(root);
    return res;
  });
}

export async function domainUpdate(
  slug: string,
  patch: Partial<Pick<DomainMeta, "name" | "description" | "color" | "sortOrder">>,
): Promise<Result<DomainRecord>> {
  return withVault((root) => updateDomain(root, slug, patch));
}

export async function domainArchive(
  slug: string,
): Promise<Result<DomainRecord>> {
  return withVault((root) => archiveDomain(root, slug));
}

export async function domainUnarchive(
  slug: string,
): Promise<Result<DomainRecord>> {
  return withVault((root) => unarchiveDomain(root, slug));
}

/** Unlock a seeded area. A flag flip: nothing is created or moved. */
export async function domainUnlock(slug: string): Promise<Result<DomainRecord>> {
  return withVault((root) => unlockDomain(root, slug));
}

/**
 * Begin the onboarding interview. Idempotent: `in_progress` and `completed`
 * come back unchanged, and `onboarding.started` is logged exactly once.
 *
 * The actor is the operator: *Begin* is their click, and a chat that types
 * first starts the interview before it sends their words. Nothing the engine
 * writes here is new vault data — the record file is the interview's own memory
 * — so the only refresh the renderer needs is the data revision the IPC
 * registrar emits for every mutating channel.
 */
export async function onboardingStart(): Promise<Result<OnboardingRecord>> {
  return withVault((root) => startOnboarding(root));
}

/**
 * Apply the pending confirmation as one operator-confirmed batch: unlock the
 * heard areas, write their doctrine with the companion as author, create the
 * one table and the one note, then complete the record.
 *
 * Doctrine files are rewritten, so the mtime snapshot is re-captured: without
 * it the next focus check would read the interview's own writes as an external
 * edit and prompt the operator to reload a vault that is already current.
 */
export async function onboardingConfirm(
  options?: OnboardingConfirmOptions,
): Promise<Result<OnboardingConfirmResult>> {
  return withVault(async (root) => {
    const res = await confirmOnboarding(root, options);
    if (res.ok) await captureDoctrineBaseline(root);
    return res;
  });
}

/**
 * Decline the pending proposal. The record stays `in_progress`, so the dock
 * returns to *Continue the interview* rather than the welcome card; the
 * returned record is read after the delete so the caller never has to guess
 * which status it is looking at.
 */
export async function onboardingDiscard(): Promise<Result<OnboardingRecord>> {
  return withVault(async (root) => {
    const discarded = await discardOnboardingProposal(root);
    if (!discarded.ok) return discarded;
    return readOnboardingRecord(root);
  });
}

export async function domainDelete(
  slug: string,
): Promise<Result<{ slug: string }>> {
  return withVault(async (root) => {
    const res = await deleteDomain(root, slug);
    // The area's doctrine files went with it: re-read the baseline or the next
    // focus check reports the app's own delete as an outside edit.
    if (res.ok) await captureDoctrineBaseline(root);
    if (res.ok && currentLens === slug && currentVaultId) {
      currentLens = null;
      await setActiveDomain(currentVaultId, null);
    }
    return res;
  });
}

// KAR-53 ingest
export async function ingestFile(slug: string, input: {
  databaseId: string;
  bytes: Uint8Array;
  mime: string;
  name: string;
  extractedRows?: Record<string, string>[];
}): Promise<Result<import("@lifequest/vault-core").IngestFileResult>> {
  return withVault((root) => ingestFileCore(root, slug, { ...input, actor: USER_ACTOR }));
}

export async function ingestProposeMapping(slug: string, input: {
  mappingId?: string;
  databaseId: string;
  fingerprint: string;
  sourceKind: import("@lifequest/vault-core").IngestSourceKind;
  columns: import("@lifequest/vault-core").IngestColumnMapping[];
}): Promise<Result<import("@lifequest/vault-core").MappingWriteResult>> {
  return withVault((root) => proposeMapping(root, slug, { ...input, actor: USER_ACTOR }));
}

export async function ingestListMappings(slug: string, databaseId?: string): Promise<Result<import("@lifequest/vault-core").IngestMapping[]>> {
  return withVaultRead((root) => listMappings(root, slug, databaseId));
}

export async function ingestListBatches(slug: string, databaseId?: string): Promise<Result<import("@lifequest/vault-core").IngestBatch[]>> {
  return withVaultRead((root) => listIngestBatches(root, slug, databaseId));
}

export async function ingestListRows(slug: string, batchId: string): Promise<Result<import("@lifequest/vault-core").IngestRow[]>> {
  return withVaultRead((root) => listIngestRows(root, slug, batchId));
}

export async function ingestEditRow(slug: string, batchId: string, rowId: string, cells: Record<string, unknown>): Promise<Result<import("@lifequest/vault-core").IngestRow>> {
  return withVault((root) => editIngestRow(root, slug, batchId, rowId, cells));
}

export async function ingestAccept(slug: string, batchId: string, rowIds?: string[]): Promise<Result<import("@lifequest/vault-core").IngestAcceptResult>> {
  return withVault(async (root) => {
    const batches = await listIngestBatches(root, slug);
    const databaseId = batches.ok
      ? batches.value.find((b) => b.id === batchId)?.databaseId
      : undefined;
    // The operator pressed Accept: the life-log line says so, as it does for
    // ingestFile and proposeMapping above.
    const res = await acceptIngestRows(root, slug, batchId, rowIds, USER_ACTOR);
    // KAR-59: sync that database after accept. A sync failure does not roll back posted rows.
    if (res.ok && databaseId) {
      try {
        const secretStore = adapterSecretStore(currentVaultId ?? "");
        await syncDatabase(root, slug, databaseId, {
          secrets: secretStore,
          transport: adapterTransport,
          online: true,
        });
      } catch {
        // Sync failure does not roll back accept
      }
    }
    return res;
  });
}

export async function ingestReject(slug: string, batchId: string, rowIds?: string[]): Promise<Result<{ rejected: number }>> {
  return withVault((root) => rejectIngestRows(root, slug, batchId, rowIds, USER_ACTOR));
}

export async function domainSetActive(slug: string | null): Promise<Result<string | null>> {
  return enqueue(async () => {
    if (!currentRoot || !currentVaultId) return noVaultError<string | null>();
    if (slug === null) {
      currentLens = null;
      await setActiveDomain(currentVaultId, null);
      return { ok: true, value: null };
    }
    const snap = await openVault(currentRoot);
    if (!snap.ok) return snap;
    const domain = snap.value.domains.find((d) => d.slug === slug);
    if (!domain) {
      return { ok: false, error: `Domain not found: ${slug}` };
    }
    if (domain.meta.archivedAt) {
      return { ok: false, error: `Domain is archived: ${slug}` };
    }
    if (domain.meta.unlockedAt === null) {
      return { ok: false, error: `Area is locked: ${slug}` };
    }
    currentLens = slug;
    await setActiveDomain(currentVaultId, slug);
    return { ok: true, value: slug };
  });
}

export async function domainGetActive(): Promise<string | null> {
  if (!currentVaultId) return null;
  return currentLens;
}

// KAR-55 domain databases
export async function dbList(domainSlug: string | null): Promise<Result<import("@lifequest/vault-core").DatabaseListEntry[]>> {
  return withVaultRead((root) => listDatabases(root, domainSlug));
}

export async function dbGet(slug: string, dbId: string): Promise<Result<import("@lifequest/vault-core").DatabaseMeta>> {
  return withVaultRead((root) => getDatabase(root, slug, dbId));
}

export async function dbCreate(slug: string, input: { name: string }): Promise<Result<import("@lifequest/vault-core").DatabaseMeta>> {
  return withVault((root) => createDatabase(root, slug, input));
}

/**
 * The glyph an operator picked for a database. Writes `registry.json` through
 * the same serialized queue as every other vault write, and `null` clears the
 * override so the page falls back to the name-matched glyph.
 */
export async function dbSetIcon(
  slug: string,
  dbId: string,
  icon: string | null,
): Promise<Result<import("@lifequest/vault-core").DatabaseMeta>> {
  return withVault((root) => setDatabaseIcon(root, slug, dbId, icon));
}

export async function dbAddColumn(
  slug: string,
  dbId: string,
  input: { name: string; type: DatabaseColumnType; options?: string[]; relationDatabaseId?: string },
): Promise<Result<import("@lifequest/vault-core").DatabaseMeta>> {
  return withVault((root) => addDatabaseColumn(root, slug, dbId, input));
}

export async function dbListRows(slug: string, dbId: string): Promise<Result<import("@lifequest/vault-core").DatabaseRow[]>> {
  return withVaultRead((root) => listRows(root, slug, dbId));
}

export async function dbGetRow(slug: string, dbId: string, rowId: string): Promise<Result<import("@lifequest/vault-core").DatabaseRow>> {
  return withVaultRead((root) => getRow(root, slug, dbId, rowId));
}

export async function dbUpsertRow(
  slug: string,
  dbId: string,
  input: { id?: string; cells: Record<string, unknown> },
): Promise<Result<import("@lifequest/vault-core").DatabaseRow>> {
  return withVault((root) => upsertRow(root, slug, dbId, input));
}

export async function dbDeleteRow(slug: string, dbId: string, rowId: string): Promise<Result<{ id: string }>> {
  return withVault((root) => deleteRow(root, slug, dbId, rowId));
}

export async function dbFileSave(
  slug: string,
  input: { bytes: Uint8Array; mime: string; name: string },
): Promise<Result<{ relPath: string; fileId: string }>> {
  return withVault((root) => saveDatabaseFile(root, slug, input));
}

/**
 * One stored attachment's bytes, through the engine's own guarded read door.
 *
 * Main asks for these to draw a table thumbnail, so this returns the original
 * — main resizes it with Electron's `nativeImage` and hands the renderer only
 * the small copy. `nativeImage` never appears here: this module has no Electron
 * import and the engine package must stay runnable under plain node.
 */
export async function dbFileRead(
  slug: string,
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
  return withVaultRead((root) => readDatabaseFile(root, slug, relPath));
}

/**
 * Turn one waiting attachment into the receipt the next turn carries.
 *
 * The composer has one file control: the plus takes anything, and a picture's
 * chip offers "use as receipt". That press is the receipt's explicit intent —
 * a receipt is a picture with a meaning, because the ledger cites it as a
 * transaction's source and the model gets a re-encoded copy instead of the
 * whole original. So this reads the bytes main already stored, prepares the
 * finance-store original and the model copy the way the receipt path always
 * has, and moves the picture from the attachment slot to the receipt slot.
 *
 * The stores are changed only after the preparation succeeds: a refusal leaves
 * the attachment exactly where it was, with nothing stored and nothing held.
 */
export async function receiptPromoteAttachment(input: {
  id: string;
}): Promise<Result<{ relPath: string; fileId: string; name: string; size: number }>> {
  return withVault(async (root) => {
    const pending = pendingAttachments.find(input.id);
    if (!pending) {
      return { ok: false, error: "That attachment is no longer waiting." };
    }
    if (pending.kind !== "image") {
      return { ok: false, error: "Only a picture can become a receipt." };
    }

    // The bytes are read out of the vault rather than handed back through the
    // bridge: the reference in the pending store is the only source of the
    // file, so the receipt the ledger cites and the picture the operator picked
    // cannot come from two different places. A current attachment is named by
    // the asset store's `asset:<uuid>`; a turn from before the consolidation
    // still names a vault path, and both are read here the same way.
    const assetId = parseAssetRef(pending.relPath);
    let target: string | null = null;
    let bytes: Uint8Array;
    try {
      if (assetId) {
        const asset = await readAsset(root, assetId);
        if (!asset.ok) {
          const stale = /not found|missing/i.test(asset.error);
          return {
            ok: false,
            error: stale
              ? "That attachment is no longer waiting."
              : "That attachment could not be read back.",
          };
        }
        bytes = asset.value.bytes;
      } else {
        target = await assertPhysicalContainment(
          root,
          path.resolve(root, ...pending.relPath.split("/")),
        );
        const stat = await fs.stat(target);
        if (!stat.isFile()) {
          return { ok: false, error: "Only a picture can become a receipt." };
        }
        bytes = new Uint8Array(await fs.readFile(target));
      }
    } catch (err) {
      // A missing file is the stale-chip case — the pending store outlived the
      // bytes. Anything else (a symlinked component, a permission that changed
      // under the chip, a read that failed) is not the operator's pick being
      // gone, and saying it is would send them to pick the file again with the
      // chip still on screen failing the same way.
      const code = (err as NodeJS.ErrnoException | null)?.code;
      return {
        ok: false,
        error:
          code === "ENOENT"
            ? "That attachment is no longer waiting."
            : "That attachment could not be read back.",
      };
    }

    const prepared = await prepareReceipt(root, {
      bytes,
      mime: pending.mime,
      name: pending.name,
    });
    if (!prepared.ok) return prepared;
    const { relPath, fileId, name, size, modelCopy } = prepared.value;
    pendingAttachments.remove(pending.id);
    pendingReceipt.set({
      relPath,
      name,
      dataUrl: `data:image/jpeg;base64,${Buffer.from(modelCopy).toString("base64")}`,
      bytes: modelCopy.byteLength,
    });
    // The picture is in the finance store now. An asset is content-addressed,
    // so the receipt's save either added the Finance area to the attachment's
    // own asset or folded these identical bytes into an asset that already
    // existed; either way there is one copy of the bytes and the asset stays
    // (it may be cited by another record). A legacy path copy is this turn's
    // alone, so it leaves the vault.
    if (!assetId && target) {
      await fs.unlink(target).catch(() => undefined);
    }
    return { ok: true, value: { relPath, fileId, name, size } };
  });
}

/**
 * Attach any file to the chat.
 *
 * This is the composer's one file control: it accepts anything - a video, a
 * recording, a PDF, a photo - and stores the ORIGINAL bytes in the vault so
 * the agent can reach the file with its own tools. A picture attached here is
 * a general attachment; the chip's "use as receipt" promotes it through the
 * finance path when the operator means it as evidence for a transaction.
 *
 * The id minted here is the join key. The renderer sends it back with the
 * turn, and main resolves the stored path from the pending store, so the path
 * the agent is told about and the file on disk cannot come from two different
 * places. The pending store is updated with the attachment that was just
 * added, so several attachments may be waiting at once and each turn takes
 * exactly the ones it names.
 */
export async function attachmentAttach(input: {
  bytes: Uint8Array;
  mime: string;
  name: string;
}): Promise<
  Result<{
    id: string;
    kind: AttachmentKind;
    name: string;
    size: number;
    mime: string;
    relPath: string;
  }>
> {
  return withVault(async (root) => {
    const stored = await storeAttachment(root, input);
    if (!stored.ok) return stored;
    const { fileId, relPath, name, size, mime, kind, dataUrl } = stored.value;
    const id = randomUUID();
    pendingAttachments.add({
      id,
      kind,
      name,
      size,
      mime,
      relPath,
      dataUrl,
    });
    return { ok: true, value: { id, kind, name, size, mime, relPath } };
  });
}

export async function dbExportBooks(
  slug: string,
): Promise<Result<import("@lifequest/vault-core").DomainBooksExport>> {
  return withVault((root) => exportDomainBooks(root, slug));
}

export async function dbRestoreBooks(
  slug: string,
  options: { confirm: boolean },
): Promise<Result<{ databases: number; rows: number }>> {
  return withVault((root) => restoreDomainBooks(root, slug, options));
}

// KAR-60 pages and pins
export async function pageList(domainSlug: string | null): Promise<Result<import("@lifequest/vault-core").PageListEntry[]>> {
  return withVaultRead((root) => listPages(root, domainSlug));
}

export async function pageGet(slug: string, pageId: string): Promise<Result<import("@lifequest/vault-core").PageRecord>> {
  return withVaultRead((root) => getPage(root, slug, pageId));
}

export async function pageCreate(
  slug: string,
  input: {
    title: string;
    blocks?: import("@lifequest/vault-core").PageBlock[];
    icon?: string | null;
  },
): Promise<Result<import("@lifequest/vault-core").PageRecord>> {
  return withVault((root) => createPage(root, slug, input));
}

export async function pageUpdate(
  slug: string,
  pageId: string,
  input: {
    title?: string;
    blocks?: import("@lifequest/vault-core").PageBlock[];
    icon?: string | null;
  },
): Promise<Result<import("@lifequest/vault-core").PageWriteResult>> {
  return withVault((root) => updatePage(root, slug, pageId, input, USER_ACTOR));
}

export async function pageDelete(slug: string, pageId: string): Promise<Result<{ id: string }>> {
  return withVault((root) => deletePage(root, slug, pageId));
}

// KAR-56 script blocks
export async function scriptApply(input: {
  domainSlug: string;
  pageId: string;
  blockId?: string;
  name: string;
  source: string;
}): Promise<Result<import("@lifequest/vault-core").ScriptApplyResult>> {
  return withVault((root) =>
    applyScriptBlock(root, { ...input, actor: USER_ACTOR }),
  );
}

export async function scriptRun(input: {
  domainSlug: string;
  source: string;
}): Promise<Result<import("@lifequest/vault-core").ScriptRunResult>> {
  return withVaultRead((root) => runScriptBlock(root, { domainSlug: input.domainSlug, source: input.source }));
}

export async function pinsList(
  domainSlug: string | null,
): Promise<Result<import("@lifequest/vault-core").PinBoardRead>> {
  return withVaultRead((root) => listPinBoard(root, domainSlug));
}

export async function pinsSet(
  domainSlug: string | null,
  pins: import("@lifequest/vault-core").Pin[],
): Promise<Result<import("@lifequest/vault-core").PinWriteResult>> {
  return withVault((root) => setPins(root, domainSlug, pins, USER_ACTOR));
}

/**
 * The operator's page lock on one dashboard. The user actor is passed here and
 * nowhere else: `setPinBoardLocked` refuses an agent, so an agent tool call
 * cannot reach an unlocked board by unlocking it first.
 */
export async function pinsSetLocked(
  domainSlug: string | null,
  locked: boolean,
): Promise<Result<import("@lifequest/vault-core").PinBoardRead>> {
  return withVault((root) => setPinBoardLocked(root, domainSlug, locked, USER_ACTOR));
}

// Agent-built dashboard views (plan.md design)
export async function viewList(slug: string) {
  return withVaultRead((root) => listViews(root, slug));
}

export async function viewGet(slug: string, viewId: string) {
  return withVaultRead((root) => getView(root, slug, viewId));
}

export async function viewSave(
  slug: string,
  spec: Omit<import("@lifequest/vault-core").ViewSpec, "schemaVersion">,
  viewId?: string,
) {
  return withVault((root) => saveView(root, slug, spec, { id: viewId }));
}

export async function viewDelete(slug: string, viewId: string) {
  return withVault((root) => deleteView(root, slug, viewId));
}

export async function viewRun(
  slug: string,
  spec: import("@lifequest/vault-core").ViewSpec,
) {
  return withVaultRead((root) => runView(root, slug, spec));
}

export async function viewRunSaved(slug: string, viewId: string) {
  return withVaultRead((root) => runSavedView(root, slug, viewId));
}

/**
 * A dashboard card's whole repaint, in one round trip.
 *
 * The card used to ask for three things — the view, its run, and the database
 * meta it draws with — across three invokes, and each of those is a round trip
 * through the bridge plus a file read on the main side. Every live revision
 * bump re-ran all three for every pinned card, which is the flicker the operator
 * sees when the vault changes.
 *
 * The view file is read ONCE here and the run is given the spec from it, so the
 * second read `runSavedView` would have done is gone too. `db` is null rather
 * than an error when the database cannot be read: the card draws prose and
 * numbers without it, and a card that refused to paint because its database
 * meta was stale would be a worse answer than the one it used to give.
 *
 * `view:get`/`view:runSaved`/`db:get` stay registered: a harness that models
 * only those still works, and `ViewCard` falls back to them.
 */
export async function viewRunSavedWithMeta(
  slug: string,
  viewId: string,
): Promise<
  Result<{
    view: import("@lifequest/vault-core").SavedView;
    /**
     * The run's own Result, not a flattened one.
     *
     * "The view file is gone" and "the query the view names failed" are two
     * different answers to the operator: the first unpins a stale card, the
     * second tells them the block is broken. Returning `runRes` intact is what
     * lets the card tell them apart; an `ok: false` here means only the view
     * could not be read.
     */
    run: Result<import("@lifequest/vault-core").ComposedViewRunResult>;
    db: import("@lifequest/vault-core").DatabaseMeta | null;
  }>
> {
  return withVaultRead(async (root) => {
    const viewRes = await getView(root, slug, viewId);
    if (!viewRes.ok) return viewRes;
    const view = viewRes.value;
    const { id: _id, createdAt: _c, updatedAt: _u, ...spec } = view;
    const runRes = await runViewBlocks(root, slug, spec, new Date());
    const dbRes = await getDatabase(root, slug, view.databaseId);
    return {
      ok: true,
      value: { view, run: runRes, db: dbRes.ok ? dbRes.value : null },
    };
  });
}

export async function documentGet(
  slug: string,
  kind: DocumentKind,
): Promise<Result<DoctrineDocument>> {
  return withVaultRead((root) => getDocument(root, slug, kind));
}

export async function documentSave(
  slug: string,
  kind: DocumentKind,
  bodyMarkdown: string,
  title?: string,
  changeNote?: string,
  sourceRef?: Parameters<typeof saveDocument>[7],
): Promise<Result<DoctrineDocument>> {
  return withVault(async (root) => {
    const res = await saveDocument(
      root,
      slug,
      kind,
      bodyMarkdown,
      title,
      USER_ACTOR,
      changeNote,
      sourceRef,
    );
    // The save rewrote one tracked file; update only that entry in the baseline.
    if (res.ok) {
      const area = await openLiveDomain(root, slug);
      if (area.ok) await updateDoctrineBaselineFile(area.value.paths.documentMd(kind));
    }
    return res;
  });
}

export async function documentHistory(
  slug: string,
  kind: DocumentKind,
): Promise<Result<DoctrineRevision[]>> {
  return withVaultRead((root) => listDoctrineRevisions(root, slug, kind));
}

export async function aboutMeHistory(): Promise<Result<AboutRevision[]>> {
  return withVaultRead((root) => listAboutRevisions(root));
}

export async function documentSetLocked(
  slug: string,
  kind: DocumentKind,
  locked: boolean,
): Promise<Result<DoctrineDocument>> {
  return withVault(async (root) => {
    const res = await setDocumentLocked(root, slug, kind, locked, USER_ACTOR);
    if (res.ok) {
      const area = await openLiveDomain(root, slug);
      if (area.ok) await updateDoctrineBaselineFile(area.value.paths.documentMd(kind));
    }
    return res;
  });
}

export async function librarySetLocked(
  id: string,
  locked: boolean,
): Promise<Result<LibraryDocument>> {
  return withVault((root) => setLibraryLocked(root, id, locked, USER_ACTOR));
}

export async function documentMediaSave(
  slug: string,
  input: { bytes: Uint8Array; mime: string },
): Promise<Result<{ relPath: string }>> {
  return withVault((root) => saveDocumentMedia(root, slug, input));
}

export async function documentMediaRead(
  slug: string,
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
  return withVaultRead((root) => readDocumentMedia(root, slug, relPath));
}

// KAR-61 finance kit
export async function kitInstallFinance(): Promise<Result<unknown>> {
  return withVault((root) => installFinanceKit(root, USER_ACTOR));
}

export async function kitInstallMentors(): Promise<Result<unknown>> {
  return withVault((root) => installMentorsKit(root, USER_ACTOR));
}

export async function kitList(slug: string): Promise<Result<string[]>> {
  return withVaultRead((root) => listInstalledKits(root, slug));
}

/**
 * Whether the receipt path can store and cite a picture right now.
 *
 * The composer asks this before offering "Use as receipt" on an attached
 * picture. The answer has to be main's own (`isReceiptStoreReady`), not the
 * kit registry's: the registry still lists a kit whose Financial area was
 * archived, and that vault has no store the ledger may cite. One predicate in
 * one place is what keeps the offer and the press from disagreeing.
 */
export async function receiptReady(): Promise<Result<boolean>> {
  return withVaultRead(async (root) => ({ ok: true, value: await isReceiptStoreReady(root) }));
}

export async function kitFinanceSettings(): Promise<Result<unknown>> {
  return withVaultRead(async (root) => {
    const res = await getFinanceKitSettings(root);
    if (!res.ok || !res.value) return res;
    // The operator is shown the source IN FORCE, not the absence of a setting: a
    // vault nobody has pointed anywhere still reads a rate from the default, and
    // three blank fields would say the opposite. Resolving it here rather than in
    // the renderer also keeps the default out of the browser bundle, which cannot
    // import vault-core's root — it reaches node:sqlite.
    return { ok: true, value: { ...res.value, fxSource: fxSourceOf(res.value) } };
  });
}

export async function kitSetCaptureAccount(accountRowId: string | null): Promise<Result<unknown>> {
  return withVault((root) => setFinanceCaptureAccount(root, accountRowId));
}

export async function kitReconcileCaptures(): Promise<Result<import("@lifequest/vault-core").ReconcileManualCapturesResult>> {
  return withVault((root) => reconcileManualCaptures(root, { actor: USER_ACTOR }));
}

// KAR-57 finance FX (USD→ZAR): the rate comes from a source the operator names,
// and the main process is what reads it — the renderer never fetches a URL.
export async function fxRateRefresh(): Promise<Result<unknown>> {
  return withVault((root) => refreshFxRate(root));
}

export async function fxSetSource(input: {
  url?: string | null;
  path?: string | null;
  asOfPath?: string | null;
}): Promise<Result<unknown>> {
  return withVault((root) => setFxRateSource(root, input, USER_ACTOR));
}

/** True when a vault is open — the hourly refresh has nothing to do otherwise. */
export function fxVaultOpen(): boolean {
  return currentRoot !== null;
}

// KAR-57 finance plan loop
export async function financeBudgetVsActual(asOf: string): Promise<Result<unknown>> {
  return withVault((root) => budgetVsActual(root, { asOf }));
}

export async function financeNetWorth(asOf: string): Promise<Result<unknown>> {
  return withVault((root) => netWorth(root, { asOf }));
}

export async function financeScenarioCompare(input: {
  asOf: string;
  assumptionSetId: string;
  compareSetId?: string | null;
}): Promise<Result<unknown>> {
  return withVault((root) => scenarioCompare(root, input));
}

export async function financeSaveAssumptionSet(input: {
  rowId: string;
  name: string;
  horizonMonths: number;
  deltas: AssumptionDelta[];
}): Promise<Result<unknown>> {
  return withVault((root) => saveAssumptionSet(root, { ...input, actor: USER_ACTOR }));
}

/**
 * The inbox's list.
 *
 * A person reads this inbox, so a database row's relation cells are resolved to
 * row labels here, at the display boundary: the stored Decision keeps the raw
 * payload the approve path applies, and the agent's own read path
 * (`list_decisions`) still sees exactly what was filed.
 *
 * The answer is cached per open vault (`decision-list-cache.ts`) and patched by
 * every Decision write, so the many readers of one change — and an operator
 * answering a queue of cards — do not each pay for a full scan of the Decisions
 * directory. The cache is invalidated by the app's own change signal, which is
 * what keeps it a live reader rather than a second source of truth.
 */
/**
 * The palette's read: the vault's searchable titles, ranked for one query.
 *
 * The build is lazy and held for a short while, so typing does not re-read the
 * vault on every keystroke; `refresh` is for opening the palette, where the
 * operator expects a note they just renamed to be found under its new title.
 * A build reads files only and never blocks a vault open: nothing here runs
 * until the first query.
 */
export async function searchVault(
  query: string,
  refresh = false,
): Promise<Result<SearchHit[]>> {
  const root = currentRoot;
  if (root === null) return noVaultError<SearchHit[]>();
  const shouldRefresh = refresh && searchIndexDirty;
  return withVaultRead(async (openRoot) => {
    const hits = await searchVaultCached(openRoot, query, {
      refresh: shouldRefresh,
    });
    if (shouldRefresh) searchIndexDirty = false;
    return { ok: true, value: hits };
  });
}

export async function decisionSummary(): Promise<Result<DecisionListSummary>> {
  const root = currentRoot;
  if (root === null) return noVaultError<DecisionListSummary>();
  const cached = cachedDecisionSummary(root);
  if (cached !== null) return { ok: true, value: cached };
  return withVaultRead((openRoot) => listDecisionSummary(openRoot));
}

export async function decisionList(): Promise<Result<DecisionRecord[]>> {
  const root = currentRoot;
  if (root === null) return noVaultError<DecisionRecord[]>();
  const cached = cachedDecisionList(root);
  // A copy per caller: the array is handed over IPC (which clones it) but a
  // same-process caller must not be able to edit what the next caller sees.
  if (cached !== null) return { ok: true, value: cached.slice() };
  if (
    decisionReadInFlight !== null &&
    decisionReadInFlight.root === root &&
    decisionReadInFlight.generation === decisionListGeneration()
  ) {
    return decisionReadInFlight.promise;
  }
  return readDecisionList(root);
}

export async function decisionCreate(input: {
  target: DocumentTarget;
  rationale?: string | null;
  proposedTitle?: string | null;
  previousTitle?: string | null;
  proposedBodyMarkdown: string;
  previousBodyMarkdown?: string | null;
}): Promise<Result<DecisionRecord>> {
  return withVault(async (root) => {
    const res = await createDecision(root, {
      ...input,
      actor: USER_ACTOR,
    });
    if (res.ok) await patchDecisionCache(root, res.value);
    return res;
  });
}

/**
 * The operator's correction to a pending proposal.
 *
 * A separate call from `decisionCreate` rather than a flag on it: creating a
 * Decision files a proposal, amending one edits a proposal someone else filed,
 * and the record has to remember both — the agent's original and the version
 * the operator is about to approve.
 */
export async function decisionAmend(
  id: string,
  input: DecisionAmendment,
): Promise<Result<DecisionRecord>> {
  return withVault(async (root) => {
    const res = await amendDecision(root, id, input, USER_ACTOR);
    if (res.ok) await patchDecisionCache(root, res.value);
    return res;
  });
}

export async function decisionResolve(
  id: string,
  resolution: "approved" | "rejected",
): Promise<Result<DecisionRecord>> {
  return withVault(async (root) => {
    const res = await resolveDecision(root, id, resolution);
    // Approval rewrites a doctrine file — refresh mtimes to avoid false stale.
    if (res.ok) {
      await captureDoctrineBaseline(root);
      // The card the operator just answered must be answered on the next read,
      // without a re-read to learn it: patching is what keeps an approve burst
      // free of list scans.
      await patchDecisionCache(root, res.value);
    }
    return res;
  });
}

/**
 * The operator's manual decisions.
 *
 * A separate pair of calls rather than a flag on `decisionList`: the inbox is
 * the approval queue, and a logged decision is not in it. The page reads this
 * store only for History and for its own form's recent list.
 */
export async function manualDecisionList(): Promise<Result<ManualDecisionRecord[]>> {
  return withVault((root) => listManualDecisions(root));
}

export async function manualDecisionCreate(
  input: ManualDecisionInput,
): Promise<Result<ManualDecisionRecord>> {
  return withVault((root) => createManualDecision(root, input));
}

export async function logList(): Promise<Result<LifeEvent[]>> {
  return withVaultRead((root) => readLog(root));
}

export async function logTail(limit = 50): Promise<Result<LifeEvent[]>> {
  return withVaultRead((root) => readLogTail(root, limit));
}

export async function signalChainList(): Promise<Result<SignalChainListResult>> {
  return withVaultRead((root) => listSignals(root));
}

export async function signalChainCreate(
  input: SignalCreateInput,
): Promise<Result<SignalRecord>> {
  return withVault((root) => createSignal(root, input));
}

export async function signalChainUpdate(
  id: string,
  patch: SignalUpdatePatch,
): Promise<Result<SignalRecord>> {
  return withVault((root) => updateSignal(root, id, patch));
}

export async function signalChainDelete(
  id: string,
): Promise<Result<SignalRecord>> {
  return withVault((root) => deleteSignal(root, id));
}

export async function signalChainReadImage(
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: import("@lifequest/vault-core").ImageMimeType }>> {
  return withVaultRead((root) => readSignalImage(root, relPath));
}

/** A capture's non-image file, read back so the renderer can save a copy. */
export async function signalChainReadFile(
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
  return withVaultRead((root) => readSignalFile(root, relPath));
}

export async function libraryListCall(): Promise<Result<LibraryListResult>> {
  return withVaultRead((root) => libraryList(root));
}

export async function libraryCreateCall(
  input: LibraryCreateInput,
): Promise<Result<LibraryDocument>> {
  return withVault((root) => libraryCreate(root, input));
}

export async function libraryGetCall(
  id: string,
): Promise<Result<LibraryDocument>> {
  return withVaultRead((root) => libraryGet(root, id));
}

export async function libraryUpdateCall(
  id: string,
  patch: LibraryUpdatePatch,
): Promise<Result<LibraryDocument>> {
  return withVault((root) => libraryUpdate(root, id, patch));
}

export async function libraryDeleteCall(
  id: string,
): Promise<Result<LibraryDocument>> {
  return withVault((root) => libraryDelete(root, id));
}

// KAR-7: operator project writes are direct. No Decision.
export async function projectsList(): Promise<Result<ProjectListResult>> {
  return withVaultRead((root) => projectList(root));
}

export async function projectsGet(
  id: string,
): Promise<Result<Project>> {
  return withVaultRead((root) => projectGet(root, id));
}

export async function projectsCreate(
  input: ProjectCreateInput,
): Promise<Result<Project>> {
  return withVault((root) => projectCreate(root, input));
}

export async function projectsUpdate(
  id: string,
  patch: ProjectUpdatePatch,
): Promise<Result<Project>> {
  return withVault((root) => projectUpdate(root, id, patch));
}

export async function agentsList(): Promise<Result<AgentHire[]>> {
  return withVaultRead((root) => listAgents(root));
}

export async function agentsHire(input: {
  hermesAgentId: string;
  name: string;
  roleLabel?: string | null;
  domainSlug?: string | null;
  /** Every area this agent works in; `domainSlug` is kept as its first entry. */
  domainSlugs?: string[];
}): Promise<Result<AgentHire>> {
  return withVault((root) =>
    hireAgent(root, {
      hermesAgentId: input.hermesAgentId,
      name: input.name,
      roleLabel: input.roleLabel ?? null,
      domainSlug: input.domainSlug ?? null,
      ...(Array.isArray(input.domainSlugs) ? { domainSlugs: input.domainSlugs } : {}),
    }),
  );
}

/**
 * Change one hire's name, role label or areas.
 *
 * A direct operator write, like hiring: the roster is the operator's own desk,
 * and renaming an agent or moving it to other areas does not need a Decision.
 */
export async function agentsUpdate(
  id: string,
  patch: {
    name?: string;
    roleLabel?: string | null;
    domainSlug?: string | null;
    domainSlugs?: string[];
  },
): Promise<Result<AgentHire>> {
  return withVault((root) => updateAgent(root, typeof id === "string" ? id : "", patch));
}

export async function agentsDismiss(id: string): Promise<Result<AgentHire>> {
  return withVault((root) => dismissAgent(root, id));
}

export async function settingsUpdate(
  patch: Partial<VaultSettings>,
): Promise<Result<VaultSettings>> {
  return withVault((root) => updateSettings(root, patch));
}

export async function secretsHasHermesKey(): Promise<boolean> {
  return enqueue(async () => {
    if (!currentVaultId) return false;
    return hasHermesKey(currentVaultId);
  });
}

export async function secretsSetHermesKey(key: string): Promise<Result<true>> {
  return enqueue(async () => {
    if (!currentVaultId || !currentRoot) return noVaultError<true>();
    // The key is stamped with the endpoint it is being entered for, read from
    // the vault rather than taken from the caller: the binding is only worth
    // anything if the two halves come from the same place.
    return setHermesKey(currentVaultId, key, await hermesBaseUrlOf(currentRoot));
  });
}

/**
 * The Hermes base URL this vault points at, or "" when unset/unreadable.
 *
 * Best-effort by design: a settings file that cannot be read is answered by the
 * callers' own refusals ("not configured" from the send path, no stamp from the
 * save path), never by throwing inside a queue.
 */
async function hermesBaseUrlOf(root: string): Promise<string> {
  try {
    const settingsPath = vaultPaths(root).settingsJson;
    await assertPhysicalContainment(root, settingsPath, "read");
    const settingsRaw = await fs.readFile(settingsPath, "utf8");
    const settings = JSON.parse(settingsRaw) as VaultSettings;
    return typeof settings.hermesBaseUrl === "string"
      ? settings.hermesBaseUrl.trim().replace(/\/$/, "")
      : "";
  } catch {
    return "";
  }
}

export async function secretsClearHermesKey(): Promise<Result<true>> {
  return enqueue(async () => {
    if (!currentVaultId) return noVaultError<true>();
    return clearHermesKey(currentVaultId);
  });
}

async function loadHermesCreds(): Promise<
  Result<{ baseUrl: string; apiKey: string }>
> {
  if (!currentRoot || !currentVaultId) {
    return noVaultError<{ baseUrl: string; apiKey: string }>();
  }
  try {
    // Build through the vault paths (which validate every segment and refuse a
    // symlinked `.lifequest`), not a hand-joined path.
    const settingsPath = vaultPaths(currentRoot).settingsJson;
    await assertPhysicalContainment(currentRoot, settingsPath, "read");
    const settingsRaw = await fs.readFile(settingsPath, "utf8");
    const settings = JSON.parse(settingsRaw) as VaultSettings;
    const baseUrl = (settings.hermesBaseUrl || "").trim().replace(/\/$/, "");
    if (!baseUrl) {
      return { ok: false, error: "Hermes base URL is not configured" };
    }
    // Single credential dial gate (`secret-transport.ts`, LAWS/SECRETS.md §3
    // and §5): validates scheme and endpoint binding BEFORE decrypting the
    // stored key from OS secure storage, on every send.
    const vaultId = currentVaultId;
    const storedEndpoint = await hermesKeyEndpoint(vaultId);
    const { secret: apiKey } = await authorizeSecretDial({
      url: baseUrl,
      boundEndpoint: storedEndpoint,
      resolveSecret: () => getHermesKey(vaultId),
    });
    if (!apiKey) {
      return {
        ok: false,
        error: "Hermes API key is not set. Add it in Settings.",
      };
    }
    // A key written before the endpoint was recorded is bound to the endpoint it
    // is first used against. Adoption is once and best-effort: a stamp that
    // cannot be written must not fail the turn, and the next read asks again.
    if (!storedEndpoint) {
      await adoptHermesKeyEndpoint(currentVaultId, baseUrl).catch(() => undefined);
    }
    return { ok: true, value: { baseUrl, apiKey } };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function hermesTestCall(): Promise<
  Result<{ latencyMs: number; baseUrl: string }>
> {
  const creds = await loadHermesCreds();
  if (!creds.ok) return creds;
  return hermesTest(creds.value.baseUrl, creds.value.apiKey);
}

export async function hermesChatCall(
  messages: { role: string; content: string }[],
): Promise<Result<{ content: string }>> {
  const creds = await loadHermesCreds();
  if (!creds.ok) return creds;
  return hermesChat(creds.value.baseUrl, creds.value.apiKey, messages);
}

export async function hermesChatToolsCall(
  messages: { role: string; content: string }[],
  /** KAR-9: a hire dispatched from Act. id + name only, never a key. */
  hire?: { id: string; name: string },
): Promise<Result<{ content: string }>> {
  const creds = await loadHermesCreds();
  if (!creds.ok) return creds;
  if (!currentRoot) return noVaultError<{ content: string }>();

  // Build read-only context the planner loop injects as extra system text:
  // active domain slug and About me.
  const activeSlug = currentLens;
  const snap = await openVault(currentRoot);
  const map = snap.ok ? snap.value.map : null;
  const aboutMe = map?.aboutMe ?? "";
  const extraSystem = [
    `Active area: ${activeSlug ?? "life"}`,
    `About me: ${aboutMe}`,
  ].join("\n");

  return runPlannerLoop({
    root: currentRoot,
    activeSlug,
    baseUrl: creds.value.baseUrl,
    apiKey: creds.value.apiKey,
    extraSystem,
    messages,
    // KAR-9: a named hire acts as itself; otherwise the companion acts.
    actor:
      hire && hire.id && hire.name
        ? { type: "agent", id: hire.id, name: hire.name }
        : undefined,
  });
}

export async function hermesScanAgentsCall(): Promise<
  Result<{ id: string; name: string }[]>
> {
  const creds = await loadHermesCreds();
  if (creds.ok) return hermesScanAgents(creds.value.baseUrl, creds.value.apiKey);
  // No legacy gateway key or endpoint. A Hermes DESKTOP install is the other way
  // an operator has agents, and its profiles ARE its agents — so the scan falls
  // back to this machine's own profiles rather than answering "Hermes API key is
  // not set", which reads as a broken app on a machine that is working fine.
  const usable = (
    await listHermesProfiles(hermesRoot(process.env, os.homedir()))
  ).filter((profile) => profile.hasConfig || profile.hasSoul);
  if (usable.length === 0) return creds;
  return {
    ok: true,
    value: usable.map((profile) => ({ id: profile.name, name: profile.name })),
  };
}

export async function mapGetState(): Promise<Result<MapStoreState>> {
  return withVaultRead((root) => loadMapState(root));
}

export async function mapApply(
  command: MapCommand,
  actor: MapActor = "user",
): Promise<Result<VaultSnapshot>> {
  return withVault(async (root) => {
    // The operator drove this from the UI, so the log names the operator.
    const applied = await applyMapCommand(root, command, actor, undefined, USER_ACTOR);
    if (!applied.ok) return applied;
    return openVault(root);
  });
}

export async function goalsApply(
  command: GoalsCommand,
): Promise<Result<VaultSnapshot>> {
  return withVault(async (root) => {
    const applied = await applyGoalsCommand(root, command);
    if (!applied.ok) return applied;
    return openVault(root);
  });
}

export async function careerGet(): Promise<Result<CareerBook>> {
  return withVaultRead((root) => readCareerBook(root));
}

export async function careerApply(command: unknown): Promise<Result<CareerBook>> {
  return withVault((root) => applyCareerCommand(root, command, USER_ACTOR));
}

/** The vault's automation shelf, defaults included when the store is absent. */
export async function automationList(): Promise<Result<AutomationRecord[]>> {
  return withVaultRead((root) => loadAutomations(root));
}

export async function automationCreate(
  input: unknown,
): Promise<Result<AutomationRecord[]>> {
  return withVault((root) => createAutomation(root, input));
}

export async function automationUpdate(
  id: string,
  input: unknown,
): Promise<Result<AutomationRecord[]>> {
  return withVault((root) => updateAutomation(root, id, input));
}

export async function automationDelete(
  id: string,
): Promise<Result<AutomationRecord[]>> {
  return withVault((root) => deleteAutomation(root, id));
}

/**
 * What a scheduled run came to. The scheduler writes this after the turn has
 * started or failed, so the next due check does not replay the same occurrence.
 */
export async function automationMarkRun(
  id: string,
  patch: AutomationRunPatch,
): Promise<Result<AutomationRecord[]>> {
  return withVault((root) => markAutomationRun(root, id, patch));
}

export async function reviewGet(
  cadence: ReviewCadence,
  period: string,
): Promise<Result<ReviewRecord>> {
  return withVaultRead((root) => getReview(root, cadence, period));
}

export async function reviewEnsure(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<ReviewRecord>> {
  return withVault((root) => ensureReview(root, { cadence, period, scope }));
}

export async function reviewWrite(
  cadence: ReviewCadence,
  period: string,
  body: string,
  baseRev?: number,
): Promise<ReviewWriteOutcome> {
  // The whole-body editor path: it carries the rev it loaded so a write that
  // raced another writer comes back as CONFLICT instead of overwriting prose.
  return enqueue(async () => {
    if (!currentRoot) return { ok: false, error: "No vault is open", code: "MALFORMED" };
    return writeReview(currentRoot, {
      cadence,
      period,
      bodyMarkdown: body,
      actor: USER_ACTOR,
      baseRev,
    });
  });
}

/**
 * The period's notebook summary: identity, lock and one row per page.
 *
 * Phase 2's page UI reads this for its tabs, so it is the one door onto a
 * notebook that has no body in it. `reviewPageGet` is the body beside it.
 */
export async function reviewNotebookGet(
  cadence: ReviewCadence,
  period: string,
): Promise<Result<ReviewNotebook>> {
  return withVaultRead((root) => getReviewNotebook(root, cadence, period));
}

/** One page's body and rev, for the page the operator is reading. */
export async function reviewPageGet(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<ReviewPageBody>> {
  return withVaultRead((root) => getReviewPageBody(root, cadence, period, scope));
}

/**
 * Create one page (and the notebook, when the period has none) without starting
 * an interview: the page's "Write it myself" and the first half of Start.
 */
export async function reviewPageEnsure(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<ReviewNotebook>> {
  return withVault((root) => ensureReviewPage(root, { cadence, period, scope }));
}

/** Write one page against the rev it was read at. */
export async function reviewPageWrite(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
  body: string,
  baseRev: number,
): Promise<ReviewPageWriteOutcome> {
  return enqueue(async () => {
    if (!currentRoot) {
      return {
        ok: false as const,
        code: "MALFORMED" as const,
        error: "No vault is open",
        message: "No vault is open",
      };
    }
    return writeReviewPage(currentRoot, {
      cadence,
      period,
      scope,
      bodyMarkdown: body,
      baseRev,
      actor: USER_ACTOR,
    });
  });
}

export async function reviewMarkDone(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<ReviewRecord>> {
  return withVault((root) => markReviewDone(root, { cadence, period, scope }));
}

export async function reviewUnlock(
  cadence: ReviewCadence,
  period: string,
): Promise<Result<ReviewRecord>> {
  return withVault((root) => unlockReview(root, cadence, period));
}

export async function reviewPeriodPack(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<PeriodPack>> {
  return withVaultRead((root) => getPeriodPack(root, { cadence, period, scope }));
}

/** The day's note, or `Daily note not found` for a day never written. */
export async function dailyNoteGet(date: string): Promise<Result<DailyNote>> {
  return withVaultRead((root) => getDailyNote(root, date));
}

/**
 * The companion's brief, as the card reads it.
 *
 * Reading is not writing here: the card only asks. The writer is the companion's
 * `set_companion_brief` tool; the operator's own verb is `companionBriefDismiss`.
 */
export async function companionBriefGet(): Promise<
  Result<import("@lifequest/vault-core").CompanionBriefRead>
> {
  return withVaultRead((root) => readCompanionBrief(root));
}

/**
 * The operator dismissing one brief item, carried as the user actor so the vault
 * refuses any agent that tries to settle its own item.
 */
export async function companionBriefDismiss(
  itemId: string,
  reason: import("@lifequest/vault-core").BriefDismissalReason,
): Promise<Result<import("@lifequest/vault-core").CompanionBriefRead>> {
  return withVault((root) => dismissBriefItem(root, USER_ACTOR, itemId, reason));
}

/** Write the one note that day has. The operator is the author, always. */
export async function dailyNoteWrite(
  date: string,
  body: string,
): Promise<Result<DailyNote>> {
  return withVault((root) => writeDailyNote(root, { date, bodyMarkdown: body }));
}

/** Every date that holds a note, oldest first. */
export async function dailyNoteList(): Promise<Result<DailyNoteIndexEntry[]>> {
  return withVaultRead((root) => listDailyNotes(root));
}

/** The notes inside an inclusive date window — what a review period reads. */
export async function dailyNoteWindow(
  start: string,
  end: string,
): Promise<Result<DailyNote[]>> {
  return withVaultRead((root) => dailyNotesInWindow(root, { start, end }));
}

/** One titled Ideal State document. Missing is `Ideal state document not found`. */
export async function idealStateGet(
  id: string,
): Promise<Result<IdealStateDocument>> {
  return withVaultRead((root) => getIdealState(root, id));
}

/** Every titled Ideal State document, newest first. */
export async function idealStateList(): Promise<Result<IdealStateIndexEntry[]>> {
  return withVaultRead((root) => listIdealStates(root));
}

/** Create a titled document. The operator names it; the vault mints the id. */
export async function idealStateCreate(
  input: IdealStateCreateInput,
): Promise<Result<IdealStateDocument>> {
  return withVault((root) => createIdealState(root, input));
}

/** Rewrite a document's title and/or body. */
export async function idealStateUpdate(
  id: string,
  patch: IdealStateUpdatePatch,
): Promise<Result<IdealStateDocument>> {
  return withVault((root) => updateIdealState(root, id, patch));
}

/** Remove a document from the page and from the vault. */
export async function idealStateDelete(
  id: string,
): Promise<Result<IdealStateDocument>> {
  return withVault((root) => deleteIdealState(root, id));
}

/** Define → Images: every picture in the vault-level library, in upload order. */
export async function imagesList(): Promise<Result<VaultImage[]>> {
  return withVaultRead((root) => listImages(root));
}

/** Store one uploaded picture; the bytes decide the kind, not the name. */
export async function imagesSave(
  input: ImageSaveInput,
): Promise<Result<VaultImage>> {
  return withVault((root) => saveImage(root, input));
}

/** The bytes of one stored picture, drawn from a blob URL by the renderer. */
export async function imagesRead(
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: import("@lifequest/vault-core").ImageMimeType }>> {
  return withVaultRead((root) => readImage(root, relPath));
}

/** Rename or caption a picture. The stored file never moves. */
export async function imagesUpdate(
  id: string,
  patch: ImageUpdatePatch,
): Promise<Result<VaultImage>> {
  return withVault((root) => updateImage(root, id, patch));
}

/** Remove a picture and its bytes from the vault. */
export async function imagesDelete(id: string): Promise<Result<{ id: string }>> {
  return withVault((root) => deleteImage(root, id));
}

/** The one vision document beside the library. Missing reads as empty. */
export async function imagesBoardGet(
  domainSlug?: string | null,
): Promise<Result<VisionBoard>> {
  return withVaultRead((root) => getAssetBoard(root, domainSlug));
}

/** Replace the vision document's blocks and layout. */
export async function imagesBoardSave(input: {
  blocks: unknown;
  layout?: unknown;
  domainSlug?: string | null;
}): Promise<Result<VisionBoard>> {
  return withVault((root) => saveAssetBoard(root, input));
}

/**
 * Define → Vision board: generate a picture on the companion's configured
 * endpoint and file it in the Library.
 *
 * The outbound call and the live-area gate run OUTSIDE the vault lanes — a
 * generation can take half a minute, and holding a write lock that long stalls
 * every other read and write — and only the final `saveAsset` enters the write
 * lane, so a generation racing a vault switch fails closed instead of filing
 * the picture into the wrong vault.
 */
export async function visionGenerateImage(input: {
  prompt: string;
  size?: VisionImageSize;
  model?: string;
  domainSlug?: string | null;
}): Promise<Result<GeneratedVisionImage>> {
  // Pick only the declared IPC fields at the door (E2E overrides live in the
  // compiled-out `e2e-overrides.ts` module, never on the input payload).
  const request = visionGenerateRequest(input);
  const captured = await withVaultRead(async (openRoot) => ({
    ok: true as const,
    value: openRoot,
  }));
  if (!captured.ok) return captured;
  const root = captured.value;

  const prepared = await prepareVisionImage(root, request);
  if (!prepared.ok) return prepared;

  return withVault(async (openRoot) => {
    if (openRoot !== root) {
      return {
        ok: false,
        error: "The vault changed while the image was generating.",
      };
    }
    const saved = await commitVisionImage(openRoot, prepared.value);
    if (saved.ok) noteDataChanged();
    return saved;
  });
}

// ── The Library: the unified asset store ────────────────────────────────────
//
// Every file the operator keeps — a picture, a PDF, a document, a video, a
// recording, a link — goes through these six doors. The bytes never cross to
// the renderer as a path: `assetsRead` answers with the bytes and the page
// draws them from a blob URL, which keeps the CSP's `file:` door shut.

/** Every asset in the store, optionally filtered by kind, area or tag. */
export async function assetsList(filter?: AssetFilter): Promise<Result<Asset[]>> {
  return withVaultRead((root) => listAssets(root, filter ?? {}));
}

/** One asset's record. Still returned when its bytes have gone. */
export async function assetsGet(id: string): Promise<Result<Asset>> {
  return withVaultRead((root) => getAsset(root, id));
}

/** Store one uploaded file, or a link. The bytes decide the kind. */
export async function assetsSave(input: AssetSaveInput): Promise<Result<Asset>> {
  return withVault((root) => saveAsset(root, input));
}

/** The bytes of one asset, drawn from a blob URL by the renderer. */
export async function assetsRead(
  id: string,
): Promise<Result<{ bytes: Uint8Array; mime: string; name: string }>> {
  return withVaultRead((root) => readAsset(root, id));
}

/** Rewrite an asset's words: caption, name, areas, tags, a link's URL. */
export async function assetsUpdate(
  id: string,
  patch: AssetUpdatePatch,
): Promise<Result<Asset>> {
  return withVault((root) => updateAsset(root, id, patch));
}

/** Tag one asset with a live area, keeping the areas it already has. */
export async function assetsLinkArea(id: string, areaSlug: string): Promise<Result<Asset>> {
  return withVault((root) => linkAssetArea(root, id, areaSlug));
}

/** Remove an asset and its bytes, unless another record still cites it (or `unlink` clears them first). */
export async function assetsDelete(
  id: string,
  options?: { unlink?: boolean },
): Promise<Result<{ id: string; unlinked?: number }>> {
  return withVault((root) => deleteAsset(root, id, options));
}

/**
 * What consolidating the vault's older file stores would do, measured and
 * written nowhere.
 *
 * The dry run is a read in every sense that matters: no journal, no index row,
 * no byte moved. It is the preview the operator approves, and it is the only
 * thing the renderer can ask for without a Decision.
 */
export async function libraryConsolidationPreview(): Promise<Result<ConsolidationReport>> {
  return withVaultRead((root) => consolidateLibrary(root, { dryRun: true }));
}

/**
 * Ask the operator to run the consolidation.
 *
 * This files a Decision and moves nothing: the migration is the one change in
 * this app that rewrites the operator's own files, so the approval is the
 * consent, not a confirmation of a button that already ran.
 */
export async function libraryConsolidate(): Promise<
  Result<{ decisionId: string; report: ConsolidationReport }>
> {
  return withVault((root) => proposeLibraryConsolidation(root, USER_ACTOR));
}

/** A cadence's standing review rules, defaulted when the file is not there. */
export async function reviewSkillGet(
  cadence: ReviewCadence,
): Promise<Result<ReviewSkill>> {
  return withVaultRead((root) => getReviewSkill(root, cadence));
}

export async function reviewSkillWrite(
  cadence: ReviewCadence,
  markdown: string,
): Promise<Result<ReviewSkill>> {
  return withVault((root) => writeReviewSkill(root, cadence, markdown));
}

/**
 * Fill a review from its cadence's skill before the interview starts.
 *
 * Reads only from the operator's own databases, and writes only inside the
 * marker pairs it owns — the operator's prose in the same section is never
 * touched. A locked review is reported as locked and left alone.
 */
export async function reviewPrepopulate(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<ReviewPrepopulateResult>> {
  return withVault((root) =>
    prepopulateReview(root, { cadence, period, scope, actor: USER_ACTOR }),
  );
}

// ---------------------------------------------------------------------------
// Phase 6: the Analytics matrix, and logging / defining metrics
// ---------------------------------------------------------------------------

/**
 * The Analytics matrix: every definition's value over the last N periods of a
 * cadence, scoped by the lens (null = Life, every live area). A read; it never
 * creates the events table and never writes.
 */
export async function analyticsMatrix(input: {
  cadence: string;
  lens: string | null;
  count?: number;
}): Promise<Result<AnalyticsMatrix>> {
  if (!isReviewCadence(input.cadence)) {
    return { ok: false, error: `Unknown review cadence: ${String(input.cadence)}` };
  }
  return withVaultRead((root) =>
    getAnalyticsMatrix(root, {
      cadence: input.cadence as ReviewCadence,
      lens: typeof input.lens === "string" && input.lens ? input.lens : null,
      count: input.count,
    }),
  );
}

/**
 * One events metric's logged rows for a period, with the metrics database's
 * minted column ids so the page can edit a row through the standard row path.
 * A derived metric answers an error: it has no rows to list.
 */
export async function metricEvents(input: {
  area: string;
  metricId: string;
  start: string;
  end: string;
}): Promise<Result<MetricEvents>> {
  return withVaultRead((root) =>
    listMetricEvents(root, {
      area: input.area,
      metricId: input.metricId,
      start: input.start,
      end: input.end,
    }),
  );
}

/**
 * Log one dated event. Applies immediately — logging a row is the add-vs-change
 * line (editing an existing row goes through the standard Decision path) — and
 * the engine logs `metric.logged` itself, so no second line is written here.
 */
export async function metricLogEvent(input: {
  area: string;
  metricId: string;
  date?: string;
  value?: number;
  note?: string;
}): Promise<Result<MetricEventRow>> {
  return withVault(async (root) => {
    const logged = await logMetric(
      root,
      input.area,
      input.metricId,
      { date: input.date, value: input.value, note: input.note },
      USER_ACTOR,
    );
    if (!logged.ok) return { ok: false, error: logged.error };
    return {
      ok: true,
      value: {
        rowId: logged.value.rowId,
        date: logged.value.date,
        value: logged.value.value,
        note: logged.value.note ?? "",
      },
    };
  });
}

export type MetricDefineInput = {
  area: string;
  definition: MetricDefinitionDraft;
};

/**
 * Create one metric definition from the bridge's draft. Creation applies
 * immediately (the companion's own add rule) and is attributed to the operator;
 * the engine writes the `metric.created` line and creates the area's Metrics
 * database if needed. A derived draft names its database and two columns and the
 * engine builds the one-number spec; the renderer never holds a ViewSpec.
 * Editing an existing definition is `metricPropose`, not this door: a duplicate
 * id is refused here.
 */
export async function metricDefine(
  input: MetricDefineInput,
): Promise<Result<MetricDefinition>> {
  return withVault((root) =>
    defineMetric(root, input.area, draftToDefineMetricInput(input.definition), USER_ACTOR),
  );
}

/** Read one definition, for the Analytics page's edit form to prefill. */
export async function metricGet(input: {
  area: string;
  metricId: string;
}): Promise<Result<MetricDefinition>> {
  return withVaultRead(async (root) => {
    const read = await getMetric(root, input.area, input.metricId);
    if (!read.ok) return { ok: false, error: read.error };
    return { ok: true, value: read.value };
  });
}

/**
 * Install the six standard Notebox metrics into one live area.
 *
 * Additive and idempotent: an id that already exists is reported back and left
 * untouched, so the button can be pressed twice and an operator-edited
 * definition is never overwritten. Creating definitions applies immediately,
 * the same rule as one metric from the form.
 */
export async function metricInstallNotebox(input: {
  area: string;
}): Promise<Result<{ created: string[]; existing: string[]; problems: string[] }>> {
  return withVault((root) => ensureNoteboxMetrics(root, input.area, USER_ACTOR));
}

/**
 * File the Decision that proposes editing or deleting one definition. Writes no
 * definition: the change applies only when the operator approves it. The engine
 * validates the proposed payload and names any identical pending proposal
 * instead of filing a duplicate card.
 */
export async function metricPropose(input: {
  area: string;
  metricId: string;
  action: "update" | "delete";
  definition?: MetricDefinitionDraft;
}): Promise<Result<{ decisionId: string }>> {
  return withVault((root) =>
    proposeMetricDefinitionChange(
      root,
      {
        area: input.area,
        metricId: input.metricId,
        action: input.action,
        ...(input.definition !== undefined
          ? { definition: draftToDefineMetricInput(input.definition) }
          : {}),
      },
      USER_ACTOR,
    ),
  );
}

export async function planningEnsure(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<PlanningStub>> {  return withVault((root) =>
    ensurePlanningStub(root, { cadence, period, scope }),
  );
}

const companionSessionFns = {
  open: () => harness.harnessSessionsOpen(),
  list: () => harness.harnessSessionsList(),
  create: (title: string) => harness.harnessSessionCreate(title),
};

export async function reviewStartOrResume(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<BoundSessionResult>> {
  return withVault((root) =>
    startOrResumeReviewSessionCore(
      root,
      { cadence, period, scope },
      companionSessionFns,
    ),
  );
}

export async function planningStartOrResume(
  cadence: ReviewCadence,
  period: string,
  scope: "overall" | string,
): Promise<Result<BoundSessionResult>> {
  return withVault((root) =>
    startOrResumePlanSessionCore(
      root,
      { cadence, period, scope },
      companionSessionFns,
    ),
  );
}

/**
 * One picture a chat bubble wants to draw: its bytes, and the mime to label
 * them.
 *
 * The vault supplies the containment root; the active companion profile
 * supplies the one other place a picture may legitimately live — the gateway's
 * retained copy of something the operator sent. A closed vault answers the
 * ordinary no-vault Result rather than throwing, so a bubble that asks before a
 * vault is open gets its quiet missing chip and nothing else.
 */
export async function chatImageRead(
  ref: string,
  profileHome: string | null,
): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
  return withVaultRead((root) => readChatImage({ vaultRoot: root, profileHome, ref }));
}

/**
 * The general attachments a turn named, as the chat call needs them.
 *
 * The renderer sends the ids it attached; main resolves them here, against
 * the pending store. The absolute path is computed HERE, from the vault that
 * is open right now, because the agent's file tools resolve a relative path
 * against the gateway process's working directory - which is neither the
 * vault nor stable - and a relative path in the instruction would be a path
 * the agent cannot open.
 *
 * An id the pending store does not know is refused rather than skipped: a
 * turn that silently drops one of the operator's files is a turn that reads
 * as though the attachment was ignored.
 */
async function resolveTurnAttachments(
  root: string,
  requested: TurnAttachmentRequest[],
): Promise<Result<TurnAttachment[]>> {
  const ids = requested.map((value) => value.id);
  const found = pendingAttachments.take(ids);
  const missing = ids.filter((id) => !found.some((value) => value.id === id));
  if (missing.length > 0) {
    return {
      ok: false,
      error: "Attach that file again.",
    };
  }
  const resolved: TurnAttachment[] = [];
  for (const value of found) {
    resolved.push({
      id: value.id,
      kind: value.kind,
      relPath: value.relPath,
      name: value.name,
      size: value.size,
      mime: value.mime,
      dataUrl: value.dataUrl,
      absolutePath: await storedAttachmentAbsolutePath(root, value.relPath),
    });
  }
  return { ok: true, value: resolved };
}

/** How long assistant deltas are batched before one IPC frame. */
const DELTA_FLUSH_MS = 50;

export async function companionChatStreamWithPack(
  sessionId: string,
  input: string,
  instructionsContext: CompanionInstructionsInput,
  onEvent: (evt: ChatStreamEvent) => void,
  runtime?: CompanionRuntimeOverride | null,
  receiptRelPath?: string | null,
  attachmentRequests?: TurnAttachmentRequest[] | null,
): Promise<ChatStreamOutcome> {
  // The id arrives from the renderer and ends up on a cmd.exe command line when
  // a paused turn is recovered (`companion.ts`, `discardLostTurn`), so it is
  // refused here — before a receipt is taken out of its slot, before the vault
  // is opened, before anything is sent. A chat whose id is not one plain token
  // is not a chat this app can continue.
  if (!isSafeSessionId(sessionId)) {
    return { ok: false, error: "This chat's id is not valid, so nothing was sent." };
  }
  // The turn belongs to the vault open when it starts: a switch mid-turn must
  // not file this vault's proposed changes into the vault the operator moved to.
  const turnRoot = currentRoot;
  // The slot is the only source of the image, so a turn that names a receipt
  // main is not holding is refused rather than sent as a text-only turn the
  // operator would read as "the agent ignored my photo".
  let attachment: TurnAttachment | null = null;
  if (receiptRelPath) {
    const taken = pendingReceipt.take(receiptRelPath);
    if (!taken) {
      return { ok: false, error: "Attach that receipt again." };
    }
    attachment = {
      id: taken.relPath,
      kind: "image",
      relPath: taken.relPath,
      name: taken.name,
      size: taken.bytes,
      mime: "image/jpeg",
      dataUrl: taken.dataUrl,
      absolutePath: turnRoot
        ? await storedAttachmentAbsolutePath(turnRoot, taken.relPath)
        : taken.relPath,
    };
  }
  // The general attachments ride the same turn. They are resolved before the
  // turn is posted, so a file the app no longer holds is reported rather than
  // sent as a turn that quietly lacks it.
  let attachments: TurnAttachment[] | null = null;
  if (attachmentRequests && attachmentRequests.length > 0) {
    if (!turnRoot) {
      return { ok: false, error: "No vault is open" };
    }
    const resolved = await resolveTurnAttachments(turnRoot, attachmentRequests);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    attachments = resolved.value;
  }

  const fileUnsolicited = await getFileUnsolicited().catch(() => true);
  const ctx: CompanionInstructionsInput = {
    ...instructionsContext,
    fileUnsolicited,
    chatSessionId: sessionId,
  };
  if (turnRoot) {
    // Lightweight targeted reads instead of a full `openVault()` scan on every
    // chat turn: onboarding status, bound review/planning indexes, and the map
    // task list so the companion knows which tasks this chat already owns.
    const [onboardingRes, proposalRes, reviewsRes, planningRes, mapRes] =
      await Promise.all([
        readOnboardingRecord(turnRoot),
        readOnboardingProposal(turnRoot),
        listReviewIndex(turnRoot),
        listPlanningIndex(turnRoot),
        loadMapState(turnRoot),
      ]);
    const scopedRemote =
      harness.activeHarnessId() === "hermes" &&
      (await companion.companionIsRemoteActive().catch(() => false));
    const reviewContext = await buildBoundReviewContext(
      turnRoot,
      {
        reviews: reviewsRes.ok ? reviewsRes.value : [],
        planning: planningRes.ok ? planningRes.value : [],
      },
      sessionId,
      { scopedRemote },
    );
    if (reviewContext) ctx.reviewContext = reviewContext;
    if (onboardingRes.ok) {
      ctx.onboarding = onboardingContextOf(
        onboardingRes.value,
        proposalRes.ok && proposalRes.value !== null,
      );
    }
    if (mapRes.ok) {
      const columnRank: Record<string, number> = {
        "in-progress": 0,
        today: 1,
        "this-week": 2,
        "next-30-days": 3,
        backlog: 4,
        done: 5,
      };
      const linkedTasks: NonNullable<CompanionInstructionsInput["linkedTasks"]> = [];
      const openTasks: NonNullable<CompanionInstructionsInput["openTasks"]> = [];
      for (const task of mapRes.value.tasks) {
        const isLinked = task.links.chatIds?.includes(sessionId) ?? false;
        if (isLinked) {
          linkedTasks.push({
            id: task.id,
            title: task.title,
            column: task.column,
          });
        } else if (task.column !== "done") {
          openTasks.push({
            id: task.id,
            title: task.title,
            column: task.column,
            ...(task.links.domainSlug ? { domainSlug: task.links.domainSlug } : {}),
          });
        }
      }
      openTasks.sort(
        (a, b) => (columnRank[a.column] ?? 9) - (columnRank[b.column] ?? 9),
      );
      ctx.linkedTasks = linkedTasks;
      ctx.openTasks = openTasks.slice(0, 25);
    }
  }

  // Collect the turn so a fence in the assistant text can become one pending
  // Decision after the stream returns. Collecting is not approving.
  let assistantText = "";
  const completedToolNames: string[] = [];
  // Pi emits a delta per token; one IPC frame per token is pure overhead on the
  // channel the panel renders from. Deltas are batched here and flushed before
  // any frame that changes what the panel is doing (a tool, a terminal, an
  // error), so the UI never shows a tool row before the text that preceded it.
  let pendingDelta = "";
  let deltaTimer: ReturnType<typeof setTimeout> | null = null;
  const flushDelta = () => {
    if (deltaTimer) {
      clearTimeout(deltaTimer);
      deltaTimer = null;
    }
    if (!pendingDelta) return;
    const text = pendingDelta;
    pendingDelta = "";
    onEvent({ type: "assistant.delta", text });
  };
  const forward = (evt: ChatStreamEvent) => {
    if (evt.type === "assistant.delta") {
      assistantText += evt.text;
      pendingDelta += evt.text;
      if (!deltaTimer) deltaTimer = setTimeout(flushDelta, DELTA_FLUSH_MS);
      return;
    }
    flushDelta();
    if (evt.type === "tool.completed") completedToolNames.push(evt.name);
    onEvent(sanitizeStreamEvent(evt));
  };

  const result = await harness.harnessChatStream(
    sessionId,
    input,
    ctx,
    forward,
    runtime,
    attachment,
    attachments,
  );
  flushDelta();
  if (result.ok && turnRoot) {
    const root = turnRoot;
    try {
      const verdict = collectImpliedTurn({
        fileUnsolicited,
        assistantText,
        completedToolNames,
      });
      if (verdict.changes.length > 0 || verdict.failures.length > 0) {
        // One turn can propose several changes; every one of them is filed.
        // `fileImpliedChanges` skips a proposal identical to one already pending
        // (the same note proposed twice is one card), and hands back the ones
        // that failed instead of dropping them.
        let outcome: ImpliedFilingOutcome;
        try {
          outcome = await fileImpliedChanges(root, verdict.changes);
        } catch (err) {
          // A throwing filing is still a filing the operator has to hear about.
          outcome = {
            filed: [],
            skipped: 0,
            errors: verdict.changes.map((change) => ({
              change,
              error: err instanceof Error ? err.message : String(err),
            })),
          };
        }
        // The window hears about the ATTEMPT, not about the result. This is the
        // one door that files a Decision without passing a registrar that already
        // announces a write — `decision:create` and every MCP tool go through
        // `data-revision.ts`'s own lists, and this is a function call inside the
        // chat handler — and the result is not the question, because
        // `createDecision` writes the Decision file BEFORE it writes the life
        // log: a log that fails returns not-ok with the Decision already on disk.
        // Announcing a filing that wrote nothing costs one repaint; not
        // announcing one that wrote is the operator watching an inbox that never
        // hears about the proposal the companion just said it filed. The cached
        // list is part of what has to hear it: these filings bypass
        // `decision:create` and the MCP door, so neither of their invalidations
        // runs for this one.
        if (verdict.changes.length > 0) {
          invalidateDecisionList();
          noteDataChanged();
        }

        // And the operator is told in the chat itself what became of the
        // proposals. The inbox is live, but "it said it filed three and I see
        // nothing" was also a report about the app not saying anything back:
        // a turn that filed, or failed to file, says so on the transcript.
        if (outcome.filed.length > 0) {
          try {
            onEvent({
              type: "decisions.filed",
              ids: outcome.filed.map((decision) => decision.id),
              titles: outcome.filed.map((decision) => decision.title),
            });
          } catch {
            // The window closed mid-turn; the Decisions are already on disk and
            // the next window reads them from the vault.
          }
        }

        const lost = [
          ...verdict.failures.map((failure) => failure.detail),
          ...outcome.errors.map(
            (failure) => `${describeImpliedChange(failure.change)} — ${failure.error}`,
          ),
        ];
        if (lost.length > 0) {
          const message = unfiledMessage(lost, outcome.filed.length, verdict.changes.length);
          try {
            onEvent({ type: "decisions.problem", message });
          } catch {
            // Same as above: the durable record below is what survives.
          }
          // The chat is ephemeral, so the proposals that could not be filed also
          // get a line in the Log: "nothing slips through" cannot depend on the
          // operator having been looking at the dock when the turn ended.
          try {
            await appendLog(root, {
              domainSlug: null,
              type: "decision.unfiled",
              summary: `${lost.length === 1 ? "One proposed change" : `${lost.length} proposed changes`} from the companion could not be filed`,
              payload: { details: lost.slice(0, 12).map((detail) => clip(detail, 400)) },
              actor: COMPANION_ACTOR,
            });
          } catch {
            // A log write failing must not fail the chat; the chat said it.
          }
        }
      }
    } catch {
      // A filing failure must not fail the chat.
    }
  }
  return result;
}

/** One line a lost proposal is named by, in the chat and in the Log. */
function describeImpliedChange(change: ImpliedChange): string {
  switch (change.kind) {
    case "doctrine":
      return `${change.documentKind} of ${change.domainSlug}`;
    case "library":
      return `the note "${change.title}"`;
    case "goal": {
      const name = (change.command as { name?: unknown }).name;
      return typeof name === "string" && name.trim() ? `the goal "${name}"` : "a goal change";
    }
    case "day-template": {
      const name = (change.command as { name?: unknown }).name;
      return typeof name === "string" && name.trim()
        ? `the day template "${name}"`
        : "a day-template change";
    }
    case "project":
      return change.command.type === "createProject"
        ? `the project "${change.command.title}"`
        : "a project close";
  }
}

/** Bound a sentence so one wild proposal cannot stretch a turn note off the dock. */
function clip(text: string, max: number): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/**
 * The one sentence a turn is owed when some of its proposals did not land.
 *
 * It says how many DID land when any did, because "filed 2 of 3" is the fact an
 * operator needs; the inbox's arrival line already covers the happy path.
 */
function unfiledMessage(lost: readonly string[], filed: number, proposed: number): string {
  const head =
    filed > 0
      ? `Filed ${filed} of ${proposed} proposals, but ${lost.length} could not be filed`
      : lost.length === 1
        ? "One proposal in that reply could not be filed"
        : `${lost.length} proposals in that reply could not be filed`;
  const shown = lost.slice(0, 2).map((detail) => clip(detail, 160)).join(" ");
  const more = lost.length > 2 ? ` (+${lost.length - 2} more in the Log)` : "";
  return `${head}: ${shown}${more}`;
}

// KAR-59 adapter secrets
export async function secretsHasAdapterSecret(bindingId: string): Promise<boolean> {
  return getAdapterSecret(currentVaultId ?? "", bindingId).then((v) => v !== null);
}

export async function secretsSetAdapterSecret(bindingId: string, secret: string): Promise<Result<true>> {
  return setAdapterSecret(currentVaultId ?? "", bindingId, secret);
}

export async function secretsClearAdapterSecret(bindingId: string): Promise<Result<true>> {
  return clearAdapterSecret(currentVaultId ?? "", bindingId);
}

// KAR-59 adapter sync
export async function dbLinkAdapter(
  slug: string,
  dbId: string,
  input: {
    kind: AdapterKind;
    bindingId?: string;
    secret: string;
    sotMode: "linked-canonical" | "local-canonical-mirror";
  },
): Promise<Result<unknown>> {
  return withVault(async (root) => {
    const secretStore = adapterSecretStore(currentVaultId ?? "");
    return linkDatabaseAdapter(root, slug, dbId, { ...input, actor: USER_ACTOR }, { secrets: secretStore });
  });
}

export async function dbUnlinkAdapter(slug: string, dbId: string): Promise<Result<unknown>> {
  return withVault(async (root) => {
    const secretStore = adapterSecretStore(currentVaultId ?? "");
    return unlinkDatabaseAdapter(root, slug, dbId, { secrets: secretStore }, USER_ACTOR);
  });
}

export async function dbSync(slug: string, dbId?: string): Promise<Result<SyncResult | SyncResult[]>> {
  // Two shapes answer this one: one database's result, or every linked one's.
  // The type argument is what tells `withVault` they are the same Result.
  return withVault<SyncResult | SyncResult[]>(async (root) => {
    const secretStore = adapterSecretStore(currentVaultId ?? "");
    if (dbId) {
      return syncDatabase(root, slug, dbId, {
        secrets: secretStore,
        transport: adapterTransport,
        online: true,
      });
    }
    return syncLinkedDatabases(root, slug, {
      secrets: secretStore,
      transport: adapterTransport,
      online: true,
    });
  });
}

export async function dbListConflicts(slug: string, dbId?: string): Promise<Result<SyncConflict[]>> {
  return withVaultRead((root) => listSyncConflicts(root, slug, dbId));
}

export async function dbResolveConflict(
  slug: string,
  conflictId: string,
  choice: "keep-local" | "keep-remote" | "skip",
): Promise<Result<SyncConflict | null>> {
  return withVault(async (root) => {
    const secretStore = adapterSecretStore(currentVaultId ?? "");
    return resolveSyncConflict(root, slug, conflictId, choice, {
      secrets: secretStore,
      transport: adapterTransport,
      online: true,
    });
  });
}

// External read-only calendar sync (Google Calendar + ICS URL)
function calendarSecretBinding(id: string): string {
  return `calendar:${id}`;
}

export async function calendarList(): Promise<Result<ExternalCalendarState>> {
  return withVaultRead((root) => loadCalendarState(root));
}

export async function calendarAdd(
  input: CalendarAddInput,
): Promise<Result<ExternalCalendarState>> {
  return withVault(async (root) => {
    const secret = typeof input.secret === "string" ? input.secret.trim() : "";
    if (!secret) {
      return {
        ok: false,
        error:
          input.provider === "google"
            ? "Google Calendar access token is required"
            : "ICS feed URL is required",
      };
    }
    const added = await addCalendarConnection(root, {
      provider: input.provider,
      name: input.name,
      color: input.color,
      calendarId: input.calendarId,
      domainSlug: input.domainSlug,
    });
    if (!added.ok) return added;

    const owner = currentVaultId ?? "";
    const stored = await setAdapterSecret(
      owner,
      calendarSecretBinding(added.value.id),
      secret,
    );
    if (!stored.ok) {
      await removeCalendarConnection(root, added.value.id).catch(() => undefined);
      return stored;
    }

    const fetched = await fetchExternalCalendarEvents(
      added.value,
      secret,
      todayLocalIso(),
    );
    const syncedAt = new Date().toISOString();
    return recordCalendarSyncResult(
      root,
      added.value.id,
      fetched.ok
        ? { ok: true, events: fetched.value, syncedAt }
        : { ok: false, error: fetched.error, syncedAt },
    );
  });
}

export async function calendarUpdate(
  id: string,
  patch: CalendarUpdateInput,
): Promise<Result<ExternalCalendarState>> {
  return withVault(async (root) => {
    const updated = await updateCalendarConnection(root, id, {
      name: patch.name,
      color: patch.color,
      calendarId: patch.calendarId,
      domainSlug: patch.domainSlug,
      enabled: patch.enabled,
    });
    if (!updated.ok) return updated;

    if (typeof patch.secret === "string" && patch.secret.trim()) {
      const owner = currentVaultId ?? "";
      const stored = await setAdapterSecret(
        owner,
        calendarSecretBinding(id),
        patch.secret.trim(),
      );
      if (!stored.ok) return stored;
    }

    return loadCalendarState(root);
  });
}

export async function calendarRemove(
  id: string,
): Promise<Result<ExternalCalendarState>> {
  return withVault(async (root) => {
    const removed = await removeCalendarConnection(root, id);
    if (!removed.ok) return removed;
    const owner = currentVaultId ?? "";
    await clearAdapterSecret(owner, calendarSecretBinding(id)).catch(() => undefined);
    return loadCalendarState(root);
  });
}

export async function calendarSync(
  id?: string,
): Promise<Result<ExternalCalendarState>> {
  return withVault(async (root) => {
    const current = await loadCalendarState(root);
    if (!current.ok) return current;
    const targets = id
      ? current.value.calendars.filter((c) => c.id === id)
      : current.value.calendars.filter((c) => c.enabled);
    if (id && targets.length === 0) {
      return { ok: false, error: `Calendar not found: ${id}` };
    }

    const owner = currentVaultId ?? "";
    const today = todayLocalIso();
    let latest: ExternalCalendarState = current.value;
    for (const cal of targets) {
      const secret = await getAdapterSecret(owner, calendarSecretBinding(cal.id));
      const fetched = await fetchExternalCalendarEvents(cal, secret ?? "", today);
      const syncedAt = new Date().toISOString();
      const recorded = await recordCalendarSyncResult(
        root,
        cal.id,
        fetched.ok
          ? { ok: true, events: fetched.value, syncedAt }
          : { ok: false, error: fetched.error, syncedAt },
      );
      if (recorded.ok) latest = recorded.value;
    }
    return { ok: true, value: latest };
  });
}

// ── Vault-installed Extensions (Cards & Themes) ─────────────────────────────

export async function extensionsList(): Promise<Result<InstalledExtension[]>> {
  return withVaultRead((root) => listInstalledExtensions(root));
}

export async function extensionsGetPayload(
  kind: ExtensionKind,
  id: string,
): Promise<Result<{ extension: InstalledExtension; payload: string }>> {
  return withVaultRead((root) => getInstalledExtensionPayload(root, kind, id));
}

export async function extensionsCatalog(): Promise<Result<CatalogFetchResult>> {
  return withVaultRead((root) => fetchExtensionCatalog(root));
}

export async function extensionsInstall(input: {
  registryId?: string;
  kind: ExtensionKind;
  id: string;
}): Promise<Result<{ extension: InstalledExtension; notice: ExtensionUpdateNotice | null }>> {
  return withVault((root) =>
    installExtensionFromCatalog(root, {
      registryId: input.registryId,
      kind: input.kind,
      id: input.id,
      actor: USER_ACTOR,
      automatic: false,
    }),
  );
}

export async function extensionsInstallLocal(
  folderPath: string,
): Promise<Result<InstalledExtension>> {
  return withVault((root) => installLocalExtensionFolder(root, folderPath, USER_ACTOR));
}

export async function extensionsSetSettings(
  kind: ExtensionKind,
  id: string,
  patch: { enabled?: boolean; autoUpdate?: boolean },
): Promise<Result<InstalledExtension>> {
  return withVault((root) => setExtensionSettings(root, kind, id, patch, USER_ACTOR));
}

export async function extensionsHistory(
  kind: ExtensionKind,
  id: string,
): Promise<Result<ExtensionHistoryEntry[]>> {
  return withVaultRead((root) => listExtensionHistory(root, kind, id));
}

export async function extensionsRollback(
  kind: ExtensionKind,
  id: string,
  historyId?: string | null,
): Promise<Result<InstalledExtension>> {
  return withVault((root) => rollbackExtension(root, kind, id, historyId ?? null, USER_ACTOR));
}

export async function extensionsRemove(
  kind: ExtensionKind,
  id: string,
): Promise<Result<{ removed: true }>> {
  return withVault((root) => removeExtension(root, kind, id, USER_ACTOR));
}

export async function extensionsCheckUpdates(): Promise<Result<ExtensionUpdateCheckResult>> {
  return withVault((root) => checkExtensionUpdates(root, USER_ACTOR));
}

export async function extensionsCardData(
  id: string,
  domainSlug: string | null,
): Promise<Result<{ extension: InstalledExtension; html: string; data: Record<string, unknown> }>> {
  return withVaultRead(async (root) => {
    const payloadRes = await getInstalledExtensionPayload(root, "card", id);
    if (!payloadRes.ok) return payloadRes;
    const { extension, payload } = payloadRes.value;
    const reads = extension.manifest.reads ?? [];
    const dataRes = await buildExtensionCardData(root, reads, domainSlug);
    if (!dataRes.ok) return dataRes;
    return {
      ok: true,
      value: {
        extension,
        html: payload,
        data: dataRes.value,
      },
    };
  });
}
