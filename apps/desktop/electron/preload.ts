import { contextBridge, ipcRenderer } from "electron";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * The journal body this bridge forwards, mirrored rather than imported.
 *
 * The bridge deliberately imports nothing from the engine — it is the only file
 * both processes load — so the shape is restated here. Main narrows every field
 * again in `electron/session-journal.ts`; this type is the renderer's convenience,
 * not the contract.
 */
type SessionJournalQueueState = "accepted" | "started" | "done" | "deleted";

type SessionJournalAppend =
  | {
      kind: "turn";
      turnId: string;
      outcome: "done" | "stopped" | "failed";
      startedAt?: number;
      settledAt?: number;
      user: { text: string; images?: { ref: string; name?: string }[] };
      answer?: { text: string; reasoning?: string } | null;
      tools?: { name: string; target?: string; isError?: boolean }[];
      steers?: { text: string; at: number }[];
      decisionIds?: string[];
      usage?: Record<string, unknown> | null;
    }
  | { kind: "queue"; id: string; text?: string; at?: number; state: SessionJournalQueueState };

/**
 * The bridge's metric-definition payload: the two sources, neither carrying a
 * ViewSpec. A `derived` draft names its database and two columns and the engine
 * builds/validates the query.
 */
type MetricDefinitionDraft =
  | {
      id: string;
      label: string;
      unit: string;
      source: "events";
      aggregation: "sum" | "count" | "last" | "avg";
      eventKey: string;
      target?: number | null;
      direction?: "higher-is-better" | "lower-is-better" | "neutral" | null;
    }
  | {
      id: string;
      label: string;
      unit: string;
      source: "derived";
      aggregation: "sum" | "count" | "last" | "avg";
      databaseId: string;
      measureColumnId?: string | null;
      timeColumnId: string;
      target?: number | null;
      direction?: "higher-is-better" | "lower-is-better" | "neutral" | null;
    };

/** KAR-70: the two loopback doors, as main reports them. */
type McpDoors = {
  localUrl: string;
  inviteUrl: string;
  localError: string | null;
  inviteError: string | null;
};

/** KAR-70: one roster row. Mirrors vault-core ConnectedAgent. */
type ConnectedAgent = {
  id: string;
  name: string;
  fingerprint: string;
  status: "pending" | "active" | "rejected" | "revoked";
  access: "read" | "write";
  domainSlugs: string[];
  schedule: boolean;
  door: "local" | "invite";
  createdAt: string;
  decidedAt: string | null;
};

/** Which agent a vault runs on, as main stores it. */
type VaultAgentBinding = {
  harness: "hermes" | "pi";
  /** The Hermes agent answering right now; null while the vault has none. */
  hermesProfile: string | null;
  /** Every Hermes agent the vault holds; absent when it holds at most one. */
  hermesProfiles?: string[];
};

/** One Hermes profile the operator could bind, with the vaults it already uses. */
type VaultAgentProfile = {
  name: string;
  path: string;
  isDefault: boolean;
  hasSoul: boolean;
  hasConfig: boolean;
  usedBy: { vaultId: string; vaultName: string }[];
  /** Whether Hermes Desktop has a picture for this profile. */
  hasAvatar: boolean;
  /** That picture as a small PNG data URL, or null when it has none. */
  avatarDataUrl: string | null;
};

/** Settings → Agents in this vault, in one read. */
type VaultAgentsState = {
  vaultId: string | null;
  binding: VaultAgentBinding;
  installedProfiles: VaultAgentProfile[];
  vaultOpen: boolean;
};

/** Create a new agent for the vault, or reuse an installed one explicitly. */
type VaultAgentAddInput =
  | { mode: "fresh"; name?: string }
  | { mode: "existing"; profile: string };

/** The push that says the open vault's agent changed. */
type CompanionHarnessChanged = {
  harness: "hermes" | "pi";
  vaultId: string | null;
};

/** One file in the app profile's `themes/` directory, as main reads it. */
type ThemeFileEntry =
  | { file: string; raw: string; mtime: number }
  | { file: string; error: string };

/**
 * One saved version of one theme file. Declared locally (rather than imported
 * from main's store) so the preload bundle stays a bridge and nothing more;
 * the fields mirror `ThemeVersion` in `theme-store.ts` and `vite-env.d.ts`.
 */
type ThemeVersion = {
  id: string;
  savedAt: string;
  label: string;
  bytes: number;
};

const lifequest = {
  vaultCreate: (path: string, name?: string) =>
    ipcRenderer.invoke("vault:create", path, name) as Promise<Result<unknown>>,
  vaultOpen: (path: string) =>
    ipcRenderer.invoke("vault:open", path) as Promise<Result<unknown>>,
  vaultGetSnapshot: () =>
    ipcRenderer.invoke("vault:getSnapshot") as Promise<Result<unknown>>,
  vaultListRecent: () =>
    ipcRenderer.invoke("vault:listRecent") as Promise<
      { id: string; name: string; path: string; lastOpenedAt: string }[]
    >,
  dialogOpenDirectory: () =>
    ipcRenderer.invoke("dialog:openDirectory") as Promise<string | null>,

  domainCreate: (input: { name: string; slug?: string }) =>
    ipcRenderer.invoke("domain:create", input) as Promise<Result<unknown>>,
  domainUpdate: (slug: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke("domain:update", slug, patch) as Promise<
      Result<unknown>
    >,
  domainArchive: (slug: string) =>
    ipcRenderer.invoke("domain:archive", slug) as Promise<Result<unknown>>,
  domainUnarchive: (slug: string) =>
    ipcRenderer.invoke("domain:unarchive", slug) as Promise<Result<unknown>>,
  domainUnlock: (slug: string) =>
    ipcRenderer.invoke("domain:unlock", slug) as Promise<Result<unknown>>,
  domainDelete: (slug: string) =>
    ipcRenderer.invoke("domain:delete", slug) as Promise<Result<unknown>>,
  domainSetActive: (slug: string | null) =>
    ipcRenderer.invoke("domain:setActive", slug) as Promise<Result<string | null>>,
  domainGetActive: () =>
    ipcRenderer.invoke("domain:getActive") as Promise<string | null>,

  // The onboarding interview's three operator verbs. Each re-reads the vault on
  // the way through and the IPC door announces the write, so the dock's
  // welcome/continue/confirmation cards redraw without a reload.
  onboardingStart: () =>
    ipcRenderer.invoke("onboarding:start") as Promise<Result<unknown>>,
  onboardingConfirm: (options?: {
    skipDoctrineKinds?: string[];
    includeTable?: boolean;
    includeNote?: boolean;
  }) =>
    ipcRenderer.invoke("onboarding:confirm", options) as Promise<Result<unknown>>,
  onboardingDiscard: () =>
    ipcRenderer.invoke("onboarding:discard") as Promise<Result<unknown>>,

  // KAR-55 domain databases
  dbList: (domainSlug: string | null) =>
    ipcRenderer.invoke("db:list", domainSlug) as Promise<Result<unknown>>,
  dbGet: (slug: string, dbId: string) =>
    ipcRenderer.invoke("db:get", slug, dbId) as Promise<Result<unknown>>,
  dbCreate: (slug: string, input: { name: string }) =>
    ipcRenderer.invoke("db:create", slug, input) as Promise<Result<unknown>>,
  dbSetIcon: (slug: string, dbId: string, icon: string | null) =>
    ipcRenderer.invoke("db:setIcon", slug, dbId, icon) as Promise<Result<unknown>>,
  dbAddColumn: (slug: string, dbId: string, input: { name: string; type: string; options?: string[]; relationDatabaseId?: string }) =>
    ipcRenderer.invoke("db:addColumn", slug, dbId, input) as Promise<Result<unknown>>,
  dbListRows: (slug: string, dbId: string) =>
    ipcRenderer.invoke("db:listRows", slug, dbId) as Promise<Result<unknown>>,
  dbGetRow: (slug: string, dbId: string, rowId: string) =>
    ipcRenderer.invoke("db:getRow", slug, dbId, rowId) as Promise<Result<unknown>>,
  dbUpsertRow: (slug: string, dbId: string, input: { id?: string; cells: Record<string, unknown> }) =>
    ipcRenderer.invoke("db:upsertRow", slug, dbId, input) as Promise<Result<unknown>>,
  dbDeleteRow: (slug: string, dbId: string, rowId: string) =>
    ipcRenderer.invoke("db:deleteRow", slug, dbId, rowId) as Promise<Result<unknown>>,
  dbFileSave: (slug: string, input: { bytes: Uint8Array; mime: string; name: string }) =>
    ipcRenderer.invoke("db:fileSave", slug, input) as Promise<Result<unknown>>,
  dbFileThumb: (slug: string, relPath: string, maxEdge?: number) =>
    ipcRenderer.invoke("db:fileThumb", slug, relPath, maxEdge) as Promise<Result<unknown>>,

  // KAR-58 books export and restore
  dbExportBooks: (slug: string) =>
    ipcRenderer.invoke("db:exportBooks", slug) as Promise<Result<unknown>>,
  dbRestoreBooks: (slug: string, options: { confirm: boolean }) =>
    ipcRenderer.invoke("db:restoreBooks", slug, options) as Promise<Result<unknown>>,

  // KAR-59 adapter IPC
  dbLinkAdapter: (slug: string, dbId: string, input: { kind: string; bindingId?: string; secret: string; sotMode: string }) =>
    ipcRenderer.invoke("db:linkAdapter", slug, dbId, input) as Promise<Result<unknown>>,
  dbUnlinkAdapter: (slug: string, dbId: string) =>
    ipcRenderer.invoke("db:unlinkAdapter", slug, dbId) as Promise<Result<unknown>>,
  dbSync: (slug: string, dbId?: string) =>
    ipcRenderer.invoke("db:sync", slug, dbId) as Promise<Result<unknown>>,
  dbListConflicts: (slug: string, dbId?: string) =>
    ipcRenderer.invoke("db:listConflicts", slug, dbId) as Promise<Result<unknown>>,
  dbResolveConflict: (slug: string, conflictId: string, choice: string) =>
    ipcRenderer.invoke("db:resolveConflict", slug, conflictId, choice) as Promise<Result<unknown>>,

  // KAR-60 pages and pins
  pageList: (domainSlug: string | null) =>
    ipcRenderer.invoke("page:list", domainSlug) as Promise<Result<unknown>>,
  pageGet: (slug: string, pageId: string) =>
    ipcRenderer.invoke("page:get", slug, pageId) as Promise<Result<unknown>>,
  pageCreate: (slug: string, input: { title: string; blocks?: unknown[]; icon?: string | null }) =>
    ipcRenderer.invoke("page:create", slug, input) as Promise<Result<unknown>>,
  pageUpdate: (
    slug: string,
    pageId: string,
    input: { title?: string; blocks?: unknown[]; icon?: string | null },
  ) => ipcRenderer.invoke("page:update", slug, pageId, input) as Promise<Result<unknown>>,
  pageDelete: (slug: string, pageId: string) =>
    ipcRenderer.invoke("page:delete", slug, pageId) as Promise<Result<unknown>>,
  // KAR-56 script blocks
  scriptApply: (input: {
    domainSlug: string;
    pageId: string;
    blockId?: string;
    name: string;
    source: string;
  }) => ipcRenderer.invoke("script:apply", input) as Promise<Result<unknown>>,
  scriptRun: (input: { domainSlug: string; source: string }) =>
    ipcRenderer.invoke("script:run", input) as Promise<Result<unknown>>,
  pinsList: (domainSlug: string | null) =>
    ipcRenderer.invoke("pins:list", domainSlug) as Promise<Result<unknown>>,
  pinsSet: (domainSlug: string | null, pins: unknown[]) =>
    ipcRenderer.invoke("pins:set", domainSlug, pins) as Promise<Result<unknown>>,
  pinsSetLocked: (domainSlug: string | null, locked: boolean) =>
    ipcRenderer.invoke("pins:setLocked", domainSlug, locked) as Promise<Result<unknown>>,
  // Agent-built dashboard views (plan.md design)
  viewList: (slug: string) =>
    ipcRenderer.invoke("view:list", slug) as Promise<Result<unknown>>,
  viewGet: (slug: string, viewId: string) =>
    ipcRenderer.invoke("view:get", slug, viewId) as Promise<Result<unknown>>,
  viewSave: (slug: string, spec: Record<string, unknown>, viewId?: string) =>
    ipcRenderer.invoke("view:save", slug, spec, viewId) as Promise<Result<unknown>>,
  viewDelete: (slug: string, viewId: string) =>
    ipcRenderer.invoke("view:delete", slug, viewId) as Promise<Result<unknown>>,
  viewRun: (slug: string, spec: Record<string, unknown>) =>
    ipcRenderer.invoke("view:run", slug, spec) as Promise<Result<unknown>>,
  viewRunSaved: (slug: string, viewId: string) =>
    ipcRenderer.invoke("view:runSaved", slug, viewId) as Promise<Result<unknown>>,
  // One card repaint in one round trip: the view, its run and the database meta.
  viewRunSavedWithMeta: (slug: string, viewId: string) =>
    ipcRenderer.invoke("view:runSavedWithMeta", slug, viewId) as Promise<Result<unknown>>,
  // The composer's receipt: a picture the operator attached is promoted into
  // the finance file store, so the turn that follows carries the receipt.
  receiptPromote: (input: { id: string }) =>
    ipcRenderer.invoke("receipt:promote", input) as Promise<
      Result<{ relPath: string; fileId: string; name: string; size: number }>
    >,
  // Whether the receipt store exists (kit installed, Financial area live). One
  // predicate, owned by main, so the chip's offer and the press agree.
  receiptReady: () =>
    ipcRenderer.invoke("receipt:ready") as Promise<Result<boolean>>,
  // The composer's general attachment: any media or file, stored in the vault
  // before the turn is posted. Main answers with the id the turn names back.
  attachmentAttach: (input: { bytes: Uint8Array; mime: string; name: string }) =>
    ipcRenderer.invoke("attachment:attach", input) as Promise<
      Result<{
        id: string;
        kind: "image" | "video" | "audio" | "file";
        name: string;
        size: number;
        mime: string;
        relPath: string;
      }>
    >,
  // KAR-53 ingest
  // KAR-61 finance kit
  kitInstallFinance: () =>
    ipcRenderer.invoke("kit:installFinance") as Promise<Result<unknown>>,
  kitInstallMentors: () =>
    ipcRenderer.invoke("kit:installMentors") as Promise<Result<unknown>>,
  kitList: (slug: string) =>
    ipcRenderer.invoke("kit:list", slug) as Promise<Result<unknown>>,
  kitFinanceSettings: () =>
    ipcRenderer.invoke("kit:financeSettings") as Promise<Result<unknown>>,
  kitSetCaptureAccount: (accountRowId: string | null) =>
    ipcRenderer.invoke("kit:setCaptureAccount", accountRowId) as Promise<Result<unknown>>,
  kitReconcileCaptures: () =>
    ipcRenderer.invoke("kit:reconcileCaptures") as Promise<Result<unknown>>,
  // The USD→ZAR rate source: the main process reads the URL, the renderer only
  // names it.
  fxRefresh: () => ipcRenderer.invoke("fx:refresh") as Promise<Result<unknown>>,
  fxSetSource: (input: { url?: string | null; path?: string | null; asOfPath?: string | null }) =>
    ipcRenderer.invoke("fx:setSource", input) as Promise<Result<unknown>>,

  // KAR-57 finance plan loop
  financeBudgetVsActual: (asOf: string) =>
    ipcRenderer.invoke("finance:budgetVsActual", asOf) as Promise<Result<unknown>>,
  financeNetWorth: (asOf: string) =>
    ipcRenderer.invoke("finance:netWorth", asOf) as Promise<Result<unknown>>,
  financeScenarioCompare: (input: { asOf: string; assumptionSetId: string; compareSetId?: string | null }) =>
    ipcRenderer.invoke("finance:scenarioCompare", input) as Promise<Result<unknown>>,
  financeSaveAssumptionSet: (input: { rowId: string; name: string; horizonMonths: number; deltas: unknown[] }) =>
    ipcRenderer.invoke("finance:saveAssumptionSet", input) as Promise<Result<unknown>>,
  ingestFile: (slug: string, input: { databaseId: string; bytes: Uint8Array; mime: string; name: string; extractedRows?: Record<string, string>[] }) =>
    ipcRenderer.invoke("ingest:file", slug, input) as Promise<Result<unknown>>,
  ingestProposeMapping: (slug: string, input: { mappingId?: string; databaseId: string; fingerprint: string; sourceKind: string; columns: Array<{ source: string; columnId: string }> }) =>
    ipcRenderer.invoke("ingest:proposeMapping", slug, input) as Promise<Result<unknown>>,
  ingestListMappings: (slug: string, databaseId?: string) =>
    ipcRenderer.invoke("ingest:listMappings", slug, databaseId) as Promise<Result<unknown>>,
  ingestListBatches: (slug: string, databaseId?: string) =>
    ipcRenderer.invoke("ingest:listBatches", slug, databaseId) as Promise<Result<unknown>>,
  ingestListRows: (slug: string, batchId: string) =>
    ipcRenderer.invoke("ingest:listRows", slug, batchId) as Promise<Result<unknown>>,
  ingestEditRow: (slug: string, batchId: string, rowId: string, cells: Record<string, unknown>) =>
    ipcRenderer.invoke("ingest:editRow", slug, batchId, rowId, cells) as Promise<Result<unknown>>,
  ingestAccept: (slug: string, batchId: string, rowIds?: string[]) =>
    ipcRenderer.invoke("ingest:accept", slug, batchId, rowIds) as Promise<Result<unknown>>,
  ingestReject: (slug: string, batchId: string, rowIds?: string[]) =>
    ipcRenderer.invoke("ingest:reject", slug, batchId, rowIds) as Promise<Result<unknown>>,

  documentGet: (slug: string, kind: string) =>
    ipcRenderer.invoke("document:get", slug, kind) as Promise<Result<unknown>>,
  documentSave: (
    slug: string,
    kind: string,
    bodyMarkdown: string,
    title?: string,
    changeNote?: string,
    sourceRef?: unknown,
  ) =>
    ipcRenderer.invoke(
      "document:save",
      slug,
      kind,
      bodyMarkdown,
      title,
      changeNote,
      sourceRef,
    ) as Promise<Result<unknown>>,
  documentHistory: (slug: string, kind: string) =>
    ipcRenderer.invoke("document:history", slug, kind) as Promise<Result<unknown>>,
  aboutMeHistory: () =>
    ipcRenderer.invoke("about:history") as Promise<Result<unknown>>,
  documentSetLocked: (slug: string, kind: string, locked: boolean) =>
    ipcRenderer.invoke(
      "document:setLocked",
      slug,
      kind,
      locked,
    ) as Promise<Result<unknown>>,
  librarySetLocked: (id: string, locked: boolean) =>
    ipcRenderer.invoke("library:setLocked", id, locked) as Promise<Result<unknown>>,
  documentMediaSave: (
    slug: string,
    input: { bytes: Uint8Array; mime: string },
  ) =>
    ipcRenderer.invoke("document:mediaSave", slug, input) as Promise<
      Result<{ relPath: string }>
    >,
  documentMediaRead: (slug: string, relPath: string) =>
    ipcRenderer.invoke("document:mediaRead", slug, relPath) as Promise<
      Result<{ bytes: Uint8Array; mime: string }>
    >,

  decisionList: () =>
    ipcRenderer.invoke("decision:list") as Promise<Result<unknown>>,
  decisionSummary: () =>
    ipcRenderer.invoke("decision:summary") as Promise<
      Result<{ pendingCount: number; pendingIds: string[]; totalCount: number }>
    >,
  searchVault: (query: string, refresh?: boolean) =>
    ipcRenderer.invoke("search:query", query, refresh === true) as Promise<Result<unknown>>,
  decisionCreate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("decision:create", input) as Promise<Result<unknown>>,
  decisionAmend: (id: string, input: Record<string, unknown>) =>
    ipcRenderer.invoke("decision:amend", id, input) as Promise<Result<unknown>>,
  decisionResolve: (id: string, resolution: "approved" | "rejected") =>
    ipcRenderer.invoke("decision:resolve", id, resolution) as Promise<
      Result<unknown>
    >,
  manualDecisionList: () =>
    ipcRenderer.invoke("manualDecision:list") as Promise<Result<unknown>>,
  manualDecisionCreate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("manualDecision:create", input) as Promise<Result<unknown>>,

  logList: () => ipcRenderer.invoke("log:list") as Promise<Result<unknown>>,
  logTail: (limit?: number) =>
    ipcRenderer.invoke("log:tail", limit) as Promise<Result<unknown>>,

  signalChainList: () =>
    ipcRenderer.invoke("signalChain:list") as Promise<Result<unknown>>,
  signalChainCreate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("signalChain:create", input) as Promise<Result<unknown>>,
  signalChainUpdate: (id: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke("signalChain:update", id, patch) as Promise<
      Result<unknown>
    >,
  signalChainDelete: (id: string) =>
    ipcRenderer.invoke("signalChain:delete", id) as Promise<Result<unknown>>,
  signalChainReadImage: (relPath: string) =>
    ipcRenderer.invoke("signalChain:readImage", relPath) as Promise<
      Result<unknown>
    >,
  signalChainReadFile: (relPath: string) =>
    ipcRenderer.invoke("signalChain:readFile", relPath) as Promise<
      Result<unknown>
    >,

  libraryList: () => ipcRenderer.invoke("library:list"),
  libraryCreate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("library:create", input),
  libraryGet: (id: string) => ipcRenderer.invoke("library:get", id),
  libraryUpdate: (id: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke("library:update", id, patch),
  libraryDelete: (id: string) => ipcRenderer.invoke("library:delete", id),

  // KAR-7 projects: direct operator writes, no Decision.
  projectsList: () => ipcRenderer.invoke("projects:list"),
  projectsGet: (id: string) => ipcRenderer.invoke("projects:get", id),
  projectsCreate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("projects:create", input),
  projectsUpdate: (id: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke("projects:update", id, patch),

  workshopConnectors: () => ipcRenderer.invoke("workshop:connectors"),
  workshopWorkspaces: (connector: string) =>
    ipcRenderer.invoke("workshop:workspaces", connector),
  workshopDelegate: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("workshop:delegate", input),
  workshopSyncRun: (projectId: string, runId: string) =>
    ipcRenderer.invoke("workshop:syncRun", projectId, runId),
  workshopApplyReport: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("workshop:applyReport", input),

  agentsList: () =>
    ipcRenderer.invoke("agents:list") as Promise<Result<unknown>>,
  agentsHire: (input: Record<string, unknown>) =>
    ipcRenderer.invoke("agents:hire", input) as Promise<Result<unknown>>,
  agentsUpdate: (id: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke("agents:update", id, patch) as Promise<Result<unknown>>,
  agentsDismiss: (id: string) =>
    ipcRenderer.invoke("agents:dismiss", id) as Promise<Result<unknown>>,

  settingsUpdate: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke("settings:update", patch) as Promise<Result<unknown>>,

  phone: {
    state: () => ipcRenderer.invoke("phone:state"),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke("phone:setEnabled", enabled),
    setKeepInTray: (keepInTray: boolean) =>
      ipcRenderer.invoke("phone:setKeepInTray", keepInTray),
    setPublicOrigin: (origin: string) =>
      ipcRenderer.invoke("phone:setPublicOrigin", origin),
    setMetric: (metric: string | null) =>
      ipcRenderer.invoke("phone:setMetric", metric),
    pairingStart: () => ipcRenderer.invoke("phone:pairingStart"),
    pairingCancel: () => ipcRenderer.invoke("phone:pairingCancel"),
    revokeDevice: (id: string) => ipcRenderer.invoke("phone:revokeDevice", id),
    queue: () => ipcRenderer.invoke("phone:queue"),
    onChanged: (cb: () => void) => {
      const listener = () => {
        cb();
      };
      ipcRenderer.on("phone:changed", listener);
      return () => {
        ipcRenderer.removeListener("phone:changed", listener);
      };
    },
  },

  secretsHasHermesKey: () =>
    ipcRenderer.invoke("secrets:hasHermesKey") as Promise<boolean>,
  secretsSetHermesKey: (key: string) =>
    ipcRenderer.invoke("secrets:setHermesKey", key) as Promise<Result<true>>,
  secretsClearHermesKey: () =>
    ipcRenderer.invoke("secrets:clearHermesKey") as Promise<Result<true>>,

  hermesTest: () =>
    ipcRenderer.invoke("hermes:test") as Promise<Result<unknown>>,
  hermesChat: (messages: { role: string; content: string }[]) =>
    ipcRenderer.invoke("hermes:chat", messages) as Promise<Result<unknown>>,
  hermesChatTools: (
    messages: { role: string; content: string }[],
    hire?: { id: string; name: string },
  ) =>
    ipcRenderer.invoke(
      "hermes:chatTools",
      messages,
      hire,
    ) as Promise<Result<unknown>>,
  hermesScanAgents: () =>
    ipcRenderer.invoke("hermes:scanAgents") as Promise<Result<unknown>>,
  /** This machine's Hermes Desktop agents, read off the disk (no gateway). */
  hermesDiscoverProfiles: () =>
    ipcRenderer.invoke("hermes:discoverProfiles") as Promise<Result<unknown>>,
  /** One profile's Hermes Desktop avatar, as a small PNG data URL. */
  hermesProfileAvatar: (profile: string) =>
    ipcRenderer.invoke("hermes:profileAvatar", profile) as Promise<
      Result<string | null>
    >,

  mcpGetUrl: () =>
    ipcRenderer.invoke("mcp:getUrl") as Promise<string>,
  mcpGetError: () =>
    ipcRenderer.invoke("mcp:getError") as Promise<string | null>,
  // KAR-70: both doors and their own errors.
  mcpGetDoors: () => ipcRenderer.invoke("mcp:getDoors") as Promise<McpDoors>,

  connectedAgentsList: () =>
    ipcRenderer.invoke("connectedAgents:list") as Promise<Result<ConnectedAgent[]>>,
  connectedAgentsUpdate: (
    id: string,
    patch: { access?: "read" | "write"; domainSlugs?: string[]; schedule?: boolean },
  ) =>
    ipcRenderer.invoke("connectedAgents:update", id, patch) as Promise<Result<ConnectedAgent>>,
  connectedAgentsRevoke: (id: string) =>
    ipcRenderer.invoke("connectedAgents:revoke", id) as Promise<Result<ConnectedAgent>>,
  connectedAgentsInvite: () =>
    ipcRenderer.invoke("connectedAgents:invite") as Promise<
    Result<{ id: string; code: string; expiresAt: string }>
  >,
  connectedAgentsListInvites: () =>
    ipcRenderer.invoke("connectedAgents:listInvites") as Promise<
    Result<{ id: string; expiresAt: string }[]>
  >,
  connectedAgentsDropInvite: (id: string) =>
    ipcRenderer.invoke("connectedAgents:dropInvite", id) as Promise<Result<{ dropped: true }>>,

  companionEnsure: (options?: { fallBackToPi?: boolean }) =>
    ipcRenderer.invoke("companion:ensure", options),
  companionStatus: () => ipcRenderer.invoke("companion:status"),
  /**
   * The companion's status moved after it was first reported — today that is the
   * model probe, which answers a round-trip after the ready status so it cannot
   * hold the splash. Returns the unsubscribe.
   */
  onCompanionStatusChanged: (cb: (status: unknown) => void) => {
    const listener = (_event: unknown, status: unknown) => {
      cb(status);
    };
    ipcRenderer.on("companion:statusChanged", listener);
    return () => {
      ipcRenderer.removeListener("companion:statusChanged", listener);
    };
  },
  // The profile picker (see CompanionSetupScreen): every installed Hermes
  // profile plus the active one, and the switch that moves the companion onto
  // one — or creates the app's own `lifequest`.
  companionProfilesList: () => ipcRenderer.invoke("companion:profilesList"),
  companionUseProfile: (name: string) =>
    ipcRenderer.invoke("companion:useProfile", name),
  /**
   * Which companion the dock is talking to, and the switch. A chat belongs to
   * the harness that made it, so the picker is app-level, not per chat.
   */
  companionHarnesses: () => ipcRenderer.invoke("companion:harnesses"),
  companionUseHarness: (id: string) =>
    ipcRenderer.invoke("companion:useHarness", id),
  /**
   * The switch made from the open studio: it answers at once with what is
   * already known about the target (or a `switching` status), and the target's
   * ensure lands later on `companion:statusChanged`.
   */
  companionSwitchHarness: (id: string) =>
    ipcRenderer.invoke("companion:switchHarness", id),
  /**
   * The agents in this vault. The companion choice and the Hermes agent belong
   * to the vault, so Settings asks here instead of the app-level picker above
   * (which the setup screen keeps, because it runs before a vault exists).
   */
  vaultAgentsGet: () =>
    ipcRenderer.invoke("vaultAgents:get") as Promise<VaultAgentsState>,
  vaultAgentsAddHermes: (input: VaultAgentAddInput) =>
    ipcRenderer.invoke("vaultAgents:addHermes", input) as Promise<
      Result<VaultAgentBinding>
    >,
  vaultAgentsRemoveHermes: (profile?: string) =>
    ipcRenderer.invoke("vaultAgents:removeHermes", profile) as Promise<
      Result<VaultAgentBinding>
    >,
  /**
   * The open vault's agent changed — its binding was applied on vault open, or
   * the operator switched from the dock. Separate from the status push: the
   * harness id can move while neither agent's status does.
   */
  onCompanionHarnessChanged: (cb: (payload: CompanionHarnessChanged) => void) => {
    const listener = (_event: unknown, payload: CompanionHarnessChanged) => {
      cb(payload);
    };
    ipcRenderer.on("companion:harnessChanged", listener);
    return () => {
      ipcRenderer.removeListener("companion:harnessChanged", listener);
    };
  },
  /**
   * A companion chat's durable flags changed in main (e.g. `archive_chat` tool
   * call). The sidebar and tab strip apply the patch immediately.
   */
  onCompanionSessionChanged: (
    cb: (payload: {
      id: string;
      patch: { title?: string; pinned?: boolean; archived?: boolean };
    }) => void,
  ) => {
    const listener = (
      _event: unknown,
      payload: {
        id: string;
        patch: { title?: string; pinned?: boolean; archived?: boolean };
      },
    ) => {
      cb(payload);
    };
    ipcRenderer.on("companion:sessionChanged", listener);
    return () => {
      ipcRenderer.removeListener("companion:sessionChanged", listener);
    };
  },
  /** The built-in companion's endpoint. The key is write-only in this direction. */
  companionPiSettings: () => ipcRenderer.invoke("companion:piSettings"),
  companionPiSettingsSave: (input: {
    baseUrl?: string;
    model?: string;
    providerName?: string;
    apiKey?: string | null;
  }) => ipcRenderer.invoke("companion:piSettingsSave", input),
  companionSessionsList: (options?: { includeArchived?: boolean }) =>
    ipcRenderer.invoke("companion:sessionsList", options),
  companionSessionCreate: (title: string) =>
    ipcRenderer.invoke("companion:sessionCreate", title),
  companionSessionMessages: (id: string) =>
    ipcRenderer.invoke("companion:sessionMessages", id),
  // The session journal: the vault's copy of a chat, written as turns settle and
  // read before the gateway. `read` answers a four-state status, so a damaged or
  // missing chat is never painted as an empty one.
  sessionJournalRead: (id: string) => ipcRenderer.invoke("session-journal:read", id),
  sessionJournalStatus: (id: string) => ipcRenderer.invoke("session-journal:status", id),
  /** Move a damaged journal aside so the chat can be rebuilt from the gateway. */
  sessionJournalRepair: (id: string) => ipcRenderer.invoke("session-journal:repair", id),
  sessionJournalAppend: (id: string, body: SessionJournalAppend, options?: { title?: string | null }) =>
    ipcRenderer.invoke("session-journal:append", id, body, options),
  sessionJournalQueue: (id: string, prompt: { id: string; text: string }) =>
    ipcRenderer.invoke("session-journal:queue", id, prompt),
  sessionJournalQueueState: (id: string, promptId: string, state: SessionJournalQueueState) =>
    ipcRenderer.invoke("session-journal:queueState", id, promptId, state),
  /** Pending Decisions each chat's session journal references, and the vault's pending ids. */
  sessionPendingDecisions: () =>
    ipcRenderer.invoke("session-journal:pending-decisions"),
  // One picture a chat bubble wants to draw. The ref is what the transcript
  // stored — a vault-relative path, or the gateway's absolute `native-inputs`
  // hint — and main refuses anything that is not a real picture inside the
  // vault or that copy. A refusal is the bubble's quiet missing chip.
  chatImageRead: (ref: string) =>
    ipcRenderer.invoke("chat:imageRead", ref) as Promise<
      Result<{ bytes: Uint8Array; mime: string }>
    >,
  companionSessionModelSet: (payload: { sessionId: string; model: string; provider?: string }) =>
    ipcRenderer.invoke("companion:sessionModelSet", payload),
  companionSessionPatch: (
    id: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ) => ipcRenderer.invoke("companion:sessionPatch", id, patch),
  companionSessionDelete: (id: string) =>
    ipcRenderer.invoke("companion:sessionDelete", id),
  companionModelOptions: () => ipcRenderer.invoke("companion:modelOptions"),
  companionChatStream: (payload: {
    sessionId: string;
    input: string;
    instructionsContext: {
      domainName: string | null;
      domainSlug: string | null;
      viewingBoard?: string | null;
      viewingBoardLocked?: boolean;
      focusedCards?: {
        label: string;
        pinId: string;
        kind: "system" | "view" | "page";
        boardSlug: string | null;
        domainSlug: string | null;
        viewId?: string;
        pageId?: string;
        system?: string;
      }[] | null;
      pageContext?: {
        route: string;
        label: string;
        body: string;
      } | null;
      automationContext?: string;
      /**
       * The vault's onboarding interview, while it is unfinished. The renderer
       * sends it for the same reason it sends the board: the paragraph has to
       * be in the turn. Main re-derives it from the snapshot before the turn is
       * sent, so a stale value here cannot re-offer a finished interview.
       */
      onboarding?: {
        status: "not_started" | "in_progress";
        proposalPending: boolean;
      } | null;
      aboutMe: string;
      locked: boolean;
      vaultOpen: boolean;
    };
    runtime?: {
      model?: string;
      provider?: string;
      reasoningEffort?: string;
    } | null;
    receiptRelPath?: string | null;
    /** The files this turn carries, named by the id main minted for them. */
    attachments?: Array<{
      id: string;
      kind: "image" | "video" | "audio" | "file";
      name: string;
      mime: string;
      size: number;
      relPath?: string;
    }> | null;
  }) => ipcRenderer.invoke("companion:chatStream", payload),
  companionApproval: (payload: {
    runId: string;
    requestId: string;
    allow: boolean;
  }) => ipcRenderer.invoke("companion:approval", payload),
  companionRunStop: (runId: string) =>
    ipcRenderer.invoke("companion:runStop", runId) as Promise<
      { ok: true } | { ok: false; error: string }
    >,
  // Steer the live run: the operator's words go into the turn that is already
  // working, instead of waiting for the next one.
  companionRunSteer: (runId: string, text: string) =>
    ipcRenderer.invoke("companion:runSteer", runId, text) as Promise<
      { ok: true } | { ok: false; error: string }
    >,
  companionOpenProfileFolder: () =>
    ipcRenderer.invoke("companion:openProfileFolder"),
  companionGetFiling: () =>
    ipcRenderer.invoke("companion:getFiling") as Promise<boolean>,
  companionSetFiling: (enabled: boolean) =>
    ipcRenderer.invoke("companion:setFiling", enabled) as Promise<void>,
  companionPrompts: () => ipcRenderer.invoke("companion:prompts"),
  onCompanionStream: (cb: (evt: unknown) => void) => {
    const listener = (_event: unknown, evt: unknown) => {
      cb(evt);
    };
    ipcRenderer.on("companion:stream", listener);
    return () => {
      ipcRenderer.removeListener("companion:stream", listener);
    };
  },

  mapGetState: () =>
    ipcRenderer.invoke("map:getState") as Promise<Result<unknown>>,
  mapApply: (command: unknown) =>
    ipcRenderer.invoke("map:apply", command) as Promise<Result<unknown>>,
  calendarList: () =>
    ipcRenderer.invoke("calendar:list") as Promise<Result<unknown>>,
  calendarAdd: (input: unknown) =>
    ipcRenderer.invoke("calendar:add", input) as Promise<Result<unknown>>,
  calendarUpdate: (id: string, patch: unknown) =>
    ipcRenderer.invoke("calendar:update", id, patch) as Promise<Result<unknown>>,
  calendarRemove: (id: string) =>
    ipcRenderer.invoke("calendar:remove", id) as Promise<Result<unknown>>,
  calendarSync: (id?: string) =>
    ipcRenderer.invoke("calendar:sync", id) as Promise<Result<unknown>>,
  goalsApply: (command: unknown) =>
    ipcRenderer.invoke("goals:apply", command) as Promise<Result<unknown>>,
  careerGet: () => ipcRenderer.invoke("career:get") as Promise<Result<unknown>>,
  careerApply: (command: unknown) =>
    ipcRenderer.invoke("career:apply", command) as Promise<Result<unknown>>,
  automationList: () =>
    ipcRenderer.invoke("automation:list") as Promise<Result<unknown>>,
  automationCreate: (input: unknown) =>
    ipcRenderer.invoke("automation:create", input) as Promise<Result<unknown>>,
  automationUpdate: (id: string, input: unknown) =>
    ipcRenderer.invoke("automation:update", id, input) as Promise<Result<unknown>>,
  automationDelete: (id: string) =>
    ipcRenderer.invoke("automation:delete", id) as Promise<Result<unknown>>,
  automationMarkRun: (
    id: string,
    patch: { status: string; sessionId?: string | null; at?: string; error?: string | null },
  ) =>
    ipcRenderer.invoke("automation:markRun", id, patch) as Promise<Result<unknown>>,

  reviewGet: (cadence: string, period: string) =>
    ipcRenderer.invoke("review:get", cadence, period) as Promise<Result<unknown>>,
  reviewNotebookGet: (cadence: string, period: string) =>
    ipcRenderer.invoke("review:notebook", cadence, period) as Promise<
      Result<unknown>
    >,
  reviewPageGet: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("review:pageGet", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  reviewPageEnsure: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("review:pageEnsure", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  reviewPageWrite: (
    cadence: string,
    period: string,
    scope: string,
    body: string,
    baseRev: number,
  ) =>
    ipcRenderer.invoke(
      "review:pageWrite",
      cadence,
      period,
      scope,
      body,
      baseRev,
    ) as Promise<unknown>,
  reviewEnsure: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("review:ensure", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  reviewWrite: (cadence: string, period: string, body: string, baseRev?: number) =>
    ipcRenderer.invoke("review:write", cadence, period, body, baseRev) as Promise<
      unknown
    >,
  reviewMarkDone: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("review:markDone", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  reviewUnlock: (cadence: string, period: string) =>
    ipcRenderer.invoke("review:unlock", cadence, period) as Promise<
      Result<unknown>
    >,
  reviewPeriodPack: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("review:periodPack", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  reviewSkillGet: (cadence: string) =>
    ipcRenderer.invoke("review:skillGet", cadence) as Promise<Result<unknown>>,
  reviewSkillWrite: (cadence: string, markdown: string) =>
    ipcRenderer.invoke("review:skillWrite", cadence, markdown) as Promise<
      Result<unknown>
    >,
  reviewPrepopulate: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("review:prepopulate", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  // Phase 6 Analytics: the matrix read, one events metric's rows for a period,
  // and the two immediate writes (log an event, define an events metric).
  analyticsMatrix: (input: {
    cadence: string;
    lens: string | null;
    count?: number;
  }) => ipcRenderer.invoke("analytics:matrix", input) as Promise<Result<unknown>>,
  metricEvents: (input: {
    area: string;
    metricId: string;
    start: string;
    end: string;
  }) => ipcRenderer.invoke("metrics:events", input) as Promise<Result<unknown>>,
  metricLogEvent: (input: {
    area: string;
    metricId: string;
    date?: string;
    value?: number;
    note?: string;
  }) => ipcRenderer.invoke("metrics:logEvent", input) as Promise<Result<unknown>>,
  metricDefine: (input: {
    area: string;
    definition: MetricDefinitionDraft;
  }) => ipcRenderer.invoke("metrics:define", input) as Promise<Result<unknown>>,
  // The six standard Notebox metrics, installed into one area at once.
  metricInstallNotebox: (input: {
    area: string;
  }) => ipcRenderer.invoke("metrics:installNotebox", input) as Promise<Result<unknown>>,
  // Editing/deleting a definition is a governed change: these door calls read
  // one definition for the form, or file the proposal (nothing changes until the
  // operator approves the Decision).
  metricGet: (input: {
    area: string;
    metricId: string;
  }) => ipcRenderer.invoke("metrics:get", input) as Promise<Result<unknown>>,
  metricPropose: (input: {
    area: string;
    metricId: string;
    action: "update" | "delete";
    definition?: MetricDefinitionDraft;
  }) => ipcRenderer.invoke("metrics:propose", input) as Promise<Result<unknown>>,
  planningEnsure: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke("planning:ensure", cadence, period, scope) as Promise<
      Result<unknown>
    >,
  reviewStartOrResume: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke(
      "review:startOrResume",
      cadence,
      period,
      scope,
    ) as Promise<Result<unknown>>,
  planningStartOrResume: (cadence: string, period: string, scope: string) =>
    ipcRenderer.invoke(
      "planning:startOrResume",
      cadence,
      period,
      scope,
    ) as Promise<Result<unknown>>,

  dailyNoteGet: (date: string) =>
    ipcRenderer.invoke("note:get", date) as Promise<Result<unknown>>,
  dailyNoteWrite: (date: string, body: string) =>
    ipcRenderer.invoke("note:write", date, body) as Promise<Result<unknown>>,
  dailyNoteList: () =>
    ipcRenderer.invoke("note:list") as Promise<Result<unknown>>,
  dailyNoteWindow: (start: string, end: string) =>
    ipcRenderer.invoke("note:window", start, end) as Promise<Result<unknown>>,

  // The companion's brief is read from the renderer, and the operator's only
  // verb is dismissing one item; the companion's `set_companion_brief` tool is
  // the only writer.
  briefGet: () => ipcRenderer.invoke("brief:get") as Promise<Result<unknown>>,
  briefDismiss: (itemId: string, reason: string) =>
    ipcRenderer.invoke("brief:dismiss", itemId, reason) as Promise<Result<unknown>>,

  idealStateList: () =>
    ipcRenderer.invoke("ideal-state:list") as Promise<Result<unknown>>,
  idealStateGet: (id: string) =>
    ipcRenderer.invoke("ideal-state:get", id) as Promise<Result<unknown>>,
  idealStateCreate: (input: unknown) =>
    ipcRenderer.invoke("ideal-state:create", input) as Promise<Result<unknown>>,
  idealStateUpdate: (id: string, patch: unknown) =>
    ipcRenderer.invoke("ideal-state:update", id, patch) as Promise<Result<unknown>>,
  idealStateDelete: (id: string) =>
    ipcRenderer.invoke("ideal-state:delete", id) as Promise<Result<unknown>>,

  // Define → Images. Bytes in, ids out — the renderer never names a vault path.
  imagesList: () =>
    ipcRenderer.invoke("images:list") as Promise<Result<unknown>>,
  imagesSave: (input: {
    bytes: Uint8Array;
    mime: string;
    name: string;
    width?: number | null;
    height?: number | null;
  }) => ipcRenderer.invoke("images:save", input) as Promise<Result<unknown>>,
  imagesRead: (relPath: string) =>
    ipcRenderer.invoke("images:read", relPath) as Promise<Result<unknown>>,
  imagesUpdate: (id: string, patch: { name?: string; caption?: string }) =>
    ipcRenderer.invoke("images:update", id, patch) as Promise<Result<unknown>>,
  imagesDelete: (id: string) =>
    ipcRenderer.invoke("images:delete", id) as Promise<Result<unknown>>,
  imagesBoardGet: (domainSlug?: string | null) =>
    ipcRenderer.invoke("images:boardGet", domainSlug) as Promise<Result<unknown>>,
  imagesBoardSave: (input: {
    blocks: unknown[];
    layout?: "canvas" | "document";
    domainSlug?: string | null;
  }) =>
    ipcRenderer.invoke("images:boardSave", input) as Promise<Result<unknown>>,
  // Define → Vision board: one generated picture, saved into the Library. The
  // key stays in the main process; the renderer only names the prompt.
  visionGenerateImage: (input: {
    prompt: string;
    size?: "1024x1024" | "1536x1024" | "1024x1536";
    model?: string;
    domainSlug?: string | null;
  }) =>
    ipcRenderer.invoke("vision:generateImage", input) as Promise<Result<unknown>>,

  // The Library: the unified asset store. Same rule — bytes in, ids out.
  assetsList: (filter?: {
    kind?: string;
    areaSlug?: string;
    tag?: string;
    limit?: number;
  }) => ipcRenderer.invoke("assets:list", filter) as Promise<Result<unknown>>,
  assetsGet: (id: string) =>
    ipcRenderer.invoke("assets:get", id) as Promise<Result<unknown>>,
  assetsSave: (input: {
    bytes?: Uint8Array;
    url?: string;
    name?: string;
    mime?: string;
    caption?: string;
    areaSlugs?: string[];
    projectIds?: string[];
    tags?: string[];
    width?: number | null;
    height?: number | null;
  }) => ipcRenderer.invoke("assets:save", input) as Promise<Result<unknown>>,
  assetsRead: (id: string) =>
    ipcRenderer.invoke("assets:read", id) as Promise<Result<unknown>>,
  assetsUpdate: (
    id: string,
    patch: {
      name?: string;
      caption?: string;
      areaSlugs?: string[];
      projectIds?: string[];
      tags?: string[];
      url?: string;
    },
  ) => ipcRenderer.invoke("assets:update", id, patch) as Promise<Result<unknown>>,
  assetsLinkArea: (id: string, areaSlug: string) =>
    ipcRenderer.invoke("assets:linkArea", id, areaSlug) as Promise<Result<unknown>>,
  assetsDelete: (id: string, options?: { unlink?: boolean }) =>
    ipcRenderer.invoke("assets:delete", id, options) as Promise<Result<unknown>>,
  // The one-time consolidation: a preview that writes nothing, and the door
  // that files the Decision an approval runs.
  libraryConsolidateDryRun: () =>
    ipcRenderer.invoke("library:consolidateDryRun") as Promise<Result<unknown>>,
  libraryConsolidate: () =>
    ipcRenderer.invoke("library:consolidate") as Promise<Result<unknown>>,

  deadlineDismiss: () =>
    ipcRenderer.invoke("deadline:dismiss") as Promise<Result<true>>,

  // The handler answers `{ ok: true, value: <iso date> | null }` — one Result,
  // whose value is the date. Declaring a Result *of that object* made the
  // renderer unwrap a level that is not there.
  deadlineGetDismissed: () =>
    ipcRenderer.invoke("deadline:getDismissed") as Promise<
      Result<string | null>
    >,

  deadlineMaybeNotify: () =>
    ipcRenderer.invoke("deadline:maybeNotify") as Promise<
      Result<{ ok: true; notified: boolean; title: string; body: string }>
    >,

  // —— auto-update ——————————————————————————————————————————————————————————
  // The release feed is public, so there is no secret on this bridge at all:
  // reading the feed, and running what it offers.
  updateCheck: (options?: { force?: boolean }) =>
    ipcRenderer.invoke("update:check", options) as Promise<
      { ok: true; decision: unknown } | { ok: false; error: string }
    >,
  updateInstall: (asset: { name: string; url: string; size: number }) =>
    ipcRenderer.invoke("update:install", asset) as Promise<
      | { ok: true; launched: true; installer: string }
      | { ok: false; error: string }
    >,
  updateOpenReleasePage: (url: string) =>
    ipcRenderer.invoke("update:openReleasePage", url) as Promise<Result<true>>,
  onUpdateProgress: (
    cb: (progress: { downloaded: number; total: number }) => void,
  ) => {
    const listener = (
      _event: unknown,
      progress: { downloaded: number; total: number },
    ) => {
      cb(progress);
    };
    ipcRenderer.on("update:progress", listener);
    return () => {
      ipcRenderer.removeListener("update:progress", listener);
    };
  },
  /**
   * The feed answered on main's own clock: a release to show, or the news that a
   * release already announced is gone. Pushed, not asked for — the renderer has
   * no timer of its own, so a hidden or throttled window cannot miss the news.
   */
  onUpdateDecision: (cb: (decision: unknown) => void) => {
    const listener = (_event: unknown, decision: unknown) => {
      cb(decision);
    };
    ipcRenderer.on("update:decision", listener);
    return () => {
      ipcRenderer.removeListener("update:decision", listener);
    };
  },

  onVaultFileChanged: (cb: (payload: { path: string }) => void) => {
    const listener = (_event: unknown, payload: { path: string }) => {
      cb(payload);
    };
    ipcRenderer.on("vault:fileChanged", listener);
    return () => {
      ipcRenderer.removeListener("vault:fileChanged", listener);
    };
  },

  /**
   * The vault changed: something was written that a dashboard card reads.
   *
   * `revision` is a monotonic count, not a payload — a listener re-reads what it
   * draws rather than being handed the new data, because the read paths (a view
   * run, a row list) are the app's own and must stay the single source of truth
   * about what a card shows.
   */
  onVaultDataChanged: (
    cb: (
      revision: number,
      notice?: { revision: number; topics: string[]; domainSlug?: string | null },
    ) => void,
  ) => {
    const listener = (
      _event: unknown,
      payload:
        | number
        | { revision?: number; topics?: string[]; domainSlug?: string | null },
    ) => {
      if (typeof payload === "number") {
        cb(payload, { revision: payload, topics: ["all"] });
        return;
      }
      if (payload && typeof payload === "object") {
        const rev = typeof payload.revision === "number" ? payload.revision : 0;
        const topics = Array.isArray(payload.topics) ? payload.topics : ["all"];
        cb(rev, {
          revision: rev,
          topics,
          domainSlug: payload.domainSlug ?? null,
        });
        return;
      }
      cb(0, { revision: 0, topics: ["all"] });
    };
    ipcRenderer.on("vault:dataChanged", listener);
    return () => {
      ipcRenderer.removeListener("vault:dataChanged", listener);
    };
  },

  /**
   * Theme files, v2. The directory is the app profile's, never the vault's; the
   * window reads it on mount and again whenever main says it moved.
   */
  themesList: () =>
    ipcRenderer.invoke("theme:list") as Promise<Result<ThemeFileEntry[]>>,
  themeGetState: () =>
    ipcRenderer.invoke("theme:getState") as Promise<
      Result<{
        keptFile: string | null;
        areaThemes?: Record<string, Record<string, string>>;
      }>
    >,
  themeSetKept: (file: string | null) =>
    ipcRenderer.invoke("theme:setKept", file) as Promise<
      Result<{ keptFile: string | null }>
    >,
  themeSetAreaTheme: (
    vaultId: string,
    areaSlug: string,
    file: string | null,
  ) =>
    ipcRenderer.invoke("theme:setAreaTheme", vaultId, areaSlug, file) as Promise<
      Result<{ areaThemes: Record<string, Record<string, string>> }>
    >,
  themeSyncLive: (live: unknown) =>
    ipcRenderer.invoke("theme:syncLive", live) as Promise<Result<boolean>>,
  themeRead: (file: string) =>
    ipcRenderer.invoke("theme:read", file) as Promise<Result<string>>,
  themeWrite: (file: string, raw: string) =>
    ipcRenderer.invoke("theme:write", file, raw) as Promise<
      Result<{ file: string }>
    >,
  themeDelete: (file: string) =>
    ipcRenderer.invoke("theme:delete", file) as Promise<
      Result<{ deleted: boolean }>
    >,
  themeOpenFolder: () =>
    ipcRenderer.invoke("theme:openFolder") as Promise<Result<boolean>>,
  themeExport: (theme: unknown) =>
    ipcRenderer.invoke("theme:export", theme) as Promise<
      Result<{ path: string } | null>
    >,
  /** The saved versions behind one file, newest first; empty means none yet. */
  themeHistory: (file: string) =>
    ipcRenderer.invoke("theme:history", file) as Promise<
      Result<{ file: string; versions: ThemeVersion[] }>
    >,
  /** Put a saved version back; it previews like any other write. */
  themeRestore: (file: string, id: string) =>
    ipcRenderer.invoke("theme:restore", file, id) as Promise<
      Result<{ file: string; label: string }>
    >,
  /** Import a theme through main's dialog; `null` is the operator cancelling. */
  themeImport: () =>
    ipcRenderer.invoke("theme:import") as Promise<
      Result<{ file: string; label: string } | null>
    >,
  /**
   * Choose a background picture through main's dialog; main copies it into the
   * profile and answers with the stored file name. `null` is the operator
   * cancelling, and a refusal is main's operator-readable sentence.
   */
  themePickBackground: () =>
    ipcRenderer.invoke("theme:pickBackground") as Promise<
      Result<{ file: string } | null>
    >,
  /** One stored background picture's bytes; a failed read is a quiet refusal. */
  themeReadBackground: (file: string) =>
    ipcRenderer.invoke("theme:readBackground", file) as Promise<
      Result<{ file: string; mime: string; bytes: Uint8Array }>
    >,
  onThemesChanged: (cb: () => void) => {
    const listener = () => {
      cb();
    };
    ipcRenderer.on("theme:changed", listener);
    return () => {
      ipcRenderer.removeListener("theme:changed", listener);
    };
  },

  extensionsList: () =>
    ipcRenderer.invoke("extensions:list") as Promise<Result<unknown>>,
  extensionsCatalog: () =>
    ipcRenderer.invoke("extensions:catalog") as Promise<Result<unknown>>,
  extensionsInstall: (input: { registryId?: string; kind: "card" | "theme"; id: string }) =>
    ipcRenderer.invoke("extensions:install", input) as Promise<Result<unknown>>,
  extensionsInstallLocal: () =>
    ipcRenderer.invoke("extensions:installLocal") as Promise<Result<unknown>>,
  extensionsSetSettings: (
    kind: "card" | "theme",
    id: string,
    patch: { enabled?: boolean; autoUpdate?: boolean },
  ) =>
    ipcRenderer.invoke("extensions:setSettings", kind, id, patch) as Promise<Result<unknown>>,
  extensionsHistory: (kind: "card" | "theme", id: string) =>
    ipcRenderer.invoke("extensions:history", kind, id) as Promise<Result<unknown>>,
  extensionsRollback: (kind: "card" | "theme", id: string, historyId?: string | null) =>
    ipcRenderer.invoke("extensions:rollback", kind, id, historyId ?? null) as Promise<
      Result<unknown>
    >,
  extensionsRemove: (kind: "card" | "theme", id: string) =>
    ipcRenderer.invoke("extensions:remove", kind, id) as Promise<Result<unknown>>,
  extensionsCheckUpdates: () =>
    ipcRenderer.invoke("extensions:checkUpdates") as Promise<Result<unknown>>,
  extensionsCardData: (id: string, domainSlug: string | null) =>
    ipcRenderer.invoke("extensions:cardData", id, domainSlug) as Promise<Result<unknown>>,
  onExtensionsUpdated: (cb: (notices: unknown[]) => void) => {
    const listener = (_event: unknown, notices: unknown[]) => {
      cb(notices);
    };
    ipcRenderer.on("extensions:updated", listener);
    return () => {
      ipcRenderer.removeListener("extensions:updated", listener);
    };
  },

  windowChrome: {
    get: () =>
      ipcRenderer.invoke("window:getChrome") as Promise<{
        overlay: boolean;
        platform: string;
      }>,
    setTitleBarOverlay: (opts: { color: string; symbolColor: string }) =>
      ipcRenderer.invoke("window:setTitleBarOverlay", opts) as Promise<void>,
    minimize: () => {
      ipcRenderer.send("window:minimize");
    },
    toggleMaximize: () => {
      ipcRenderer.send("window:toggleMaximize");
    },
    close: () => {
      ipcRenderer.send("window:close");
    },
    isMaximized: () =>
      ipcRenderer.invoke("window:isMaximized") as Promise<boolean>,
    onMaximizeChange: (cb: (maximized: boolean) => void) => {
      const listener = (_event: unknown, maximized: boolean) => {
        cb(maximized);
      };
      ipcRenderer.on("window:maximizeChanged", listener);
      return () => {
        ipcRenderer.removeListener("window:maximizeChanged", listener);
      };
    },
  },

  voice: {
    state: () => ipcRenderer.invoke("voice:state") as Promise<unknown>,
    updateSettings: (patch: Record<string, unknown>) =>
      ipcRenderer.invoke("voice:updateSettings", patch) as Promise<
        Result<unknown>
      >,
    downloadPack: (packId: string) =>
      ipcRenderer.invoke("voice:downloadPack", packId) as Promise<
        Result<unknown>
      >,
    removePack: (packId: string) =>
      ipcRenderer.invoke("voice:removePack", packId) as Promise<
        Result<unknown>
      >,
    dictationStart: (opts?: {
      language?: string;
      context?: {
        title?: string;
        description?: string;
        caption?: string;
        score?: number;
      };
    }) =>
      ipcRenderer.invoke("voice:dictationStart", opts) as Promise<
        Result<{ sessionId: string; language: string }>
      >,
    dictationChunk: (sessionId: string, pcm16k: Float32Array) =>
      ipcRenderer.invoke("voice:dictationChunk", sessionId, pcm16k) as Promise<
        Result<{
          committedText: string;
          partialText: string;
          eou?: { at: number; p: number };
        }>
      >,
    dictationStop: (sessionId: string) =>
      ipcRenderer.invoke("voice:dictationStop", sessionId) as Promise<
        Result<{ text: string }>
      >,
    transcribeWav: (bytes: Uint8Array) =>
      ipcRenderer.invoke("voice:transcribeWav", bytes) as Promise<
        Result<{
          text: string;
          language: string;
          durationMs: number;
          rtf: number;
        }>
      >,
    ttsSetHfToken: (token: string) =>
      ipcRenderer.invoke("voice:ttsSetHfToken", token) as Promise<
        Result<unknown>
      >,
    ttsClearHfToken: () =>
      ipcRenderer.invoke("voice:ttsClearHfToken") as Promise<Result<unknown>>,
    ttsDownloadModels: (opts?: { includeCloning?: boolean }) =>
      ipcRenderer.invoke("voice:ttsDownloadModels", opts) as Promise<
        Result<unknown>
      >,
    ttsRemoveModels: () =>
      ipcRenderer.invoke("voice:ttsRemoveModels") as Promise<Result<unknown>>,
    ttsSpeak: (opts: {
      text: string;
      voiceId?: string;
      language?: string;
      turnId?: string;
    }) =>
      ipcRenderer.invoke("voice:ttsSpeak", opts) as Promise<
        Result<{ requestId: string }>
      >,
    ttsStop: () =>
      ipcRenderer.invoke("voice:ttsStop") as Promise<Result<void>>,
    ttsCloneVoice: (opts: {
      name: string;
      transcript: string;
      language: string;
      wavBytes: Uint8Array;
    }) =>
      ipcRenderer.invoke("voice:ttsCloneVoice", opts) as Promise<
        Result<{ voice: unknown; warnings: string[] }>
      >,
    ttsDeleteCustomVoice: (voiceId: string) =>
      ipcRenderer.invoke("voice:ttsDeleteCustomVoice", voiceId) as Promise<
        Result<unknown>
      >,
    onEvent: (cb: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => {
        cb(payload);
      };
      ipcRenderer.on("voice:event", listener);
      return () => {
        ipcRenderer.removeListener("voice:event", listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld("lifequest", lifequest);
