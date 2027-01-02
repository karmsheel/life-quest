import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/lib/ipc";
import { AUTOMATIONS_CHANGED_EVENT } from "@/lib/automations";
import { readPageContext } from "@/lib/page-context";
import {
  onPhoneQueueChanged,
  phoneBridge,
  readPhoneQueue,
} from "@/lib/phone-queue";
import { useActiveDomain, useDashboardBoard } from "@/components/shell/useActiveDomain";
import {
  useChatDock,
  type ChatCardContext,
  type ChatSurface,
} from "@/state/ChatDockProvider";
import {
  clearStoredLastSessionId,
  readStoredChatTabs,
  readStoredLastSessionId,
  restoredChatTabs,
  writeStoredChatTabs,
  writeStoredLastSessionId,
} from "@/state/chat-tabs-persistence";
import {
  readStoredSessionIcons,
  writeStoredSessionIcons,
  type SessionIcon,
  type SessionIcons,
} from "@/state/session-icons";
import { useOptionalCompanion } from "@/state/CompanionProvider";
import { useLiveDataTopics } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";
import type {
  AgentChoiceId,
  ChatStreamEvent,
  CompanionRuntimeOverride,
  CompanionStreamFrame,
  HarnessId,
  HermesSession,
  SessionJournalRead,
  SessionJournalStatus,
  SessionPendingDecisions,
} from "@/vite-env";
import type { FocusedCardContext } from "../../electron/companion-client.ts";
import {
  applyTurnEvent,
  buildTurnTimeline,
  normalizeCapabilities,
  openTurn,
  settleProvisionally,
  turnsFromJournal,
  turnJournalRecord,
  type TurnRecord,
} from "@/lib/turn-timeline";
import type { HarnessTurnCapabilities } from "@/vite-env";

/**
 * One bubble in a chat.
 *
 * The id is the renderer's own: Hermes hands back a transcript on open and then
 * streams deltas with no message id of their own, so the dock mints one per
 * bubble and keeps appending to it.
 */
export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** When the message was sent or received, as epoch milliseconds. */
  at?: number;
  /** The receipt this turn carried, as the thread remembers it after sending. */
  receipt?: { name: string; size: number };
  /** True when this guidance was injected into the live turn instead of starting one. */
  steer?: boolean;
};

/** The receipt waiting in the composer for one chat's next turn. */
export type ChatReceipt = {
  relPath: string;
  name: string;
  size: number;
  previewUrl: string;
};

/**
 * One file waiting in the composer. The renderer keeps only the metadata and a
 * local preview; the bytes stay in main, addressed by `relPath`.
 */
export type ChatAttachment = {
  id: string;
  kind: "image" | "video" | "audio" | "file";
  name: string;
  size: number;
  mime: string;
  previewUrl?: string;
  relPath?: string;
};

/** A message the operator lined up to send after the current turn settles. */
export type QueuedMessage = {
  id: string;
  text: string;
  at: number;
};

/** Everything one chat's turn is doing, kept per session so parallel runs stay apart. */
export type SessionRun = {
  /**
   * Flat message bubbles, kept for callers that still read them. The panel no
   * longer renders these: a conversation is a list of turns (below), because a
   * reply, its work log and its outcome have to stay together. Tool rows are
   * excluded here — they are evidence, not something the companion said.
   */
  messages: ChatMessage[];
  /** The transcript has been read once for this chat; a revisit keeps it. */
  messagesLoaded: boolean;
  /** Every turn in the chat, oldest first; the live one is last. */
  turns: TurnRecord[];
  /** Id of the turn currently streaming, when one is. */
  liveTurnId: string | null;
  sending: boolean;
  /** Run id of the live turn, learned from `run.started`; stop needs it. */
  runId: string | null;
  approval: { runId: string; requestId: string; summary: string } | null;
  error: string | null;
  /**
   * What the vault's journal said when this chat was last read.
   *
   * `null` means nobody has asked yet. `unavailable` is the one that matters: the
   * file exists and is damaged, so the dock refuses to send instead of painting an
   * empty transcript over a chat that had turns.
   */
  journal: SessionJournalStatus | null;
  /** Why the journal is unavailable or missing, in the operator's terms. */
  journalReason?: string;
  /**
   * The last refusal to write this chat's turns down.
   *
   * A read-only vault, a full disk, a file the OS holds: the turn still streamed,
   * so the dock owes the operator one line saying this chat is not being saved
   * rather than pretending it was.
   */
  journalSaveError?: string;
};

/** Replace one turn in a run's list without disturbing the others. */
function replaceTurn(
  turns: readonly TurnRecord[],
  turnId: string,
  next: TurnRecord,
): TurnRecord[] {
  return turns.map((turn) => (turn.turnId === turnId ? next : turn));
}

/** One string that names a turn in the journal-once bookkeeping. */
function journalKey(sessionId: string, turn: TurnRecord): string {
  return `${sessionId}\u0000${turn.turnId}`;
}

/**
 * What a turn looked like when it was last written.
 *
 * A turn settles twice in the ordinary course of a stopped run: the transport
 * closes and the app closes the turn, then the terminal frame corrects it. The
 * journal takes both lines and the reader keeps the last one per id, so a changed
 * signature is a correction worth writing and an unchanged one is not.
 */
function turnSignature(turn: TurnRecord): string {
  return `${turn.status}\u0000${turn.endedAt ?? 0}\u0000${turn.answer.length}\u0000${turn.notes.length}`;
}

/**
 * The turn a stream frame belongs to: the one this run opened, else the newest
 * turn still running. `run.started` renames the pending turn, and a late frame
 * may land after that bookkeeping — both are the same live turn.
 */
function liveTurnOf(run: SessionRun): TurnRecord | null {
  if (run.liveTurnId) {
    const byId = run.turns.find((turn) => turn.turnId === run.liveTurnId);
    if (byId) return byId;
  }
  for (let i = run.turns.length - 1; i >= 0; i -= 1) {
    const turn = run.turns[i]!;
    if (turn.status === "running") return turn;
  }
  return null;
}

/** The newest turn, settled or not: where late notes and terminals land. */
function lastTurnOf(run: SessionRun): TurnRecord | null {
  return run.turns.length > 0 ? run.turns[run.turns.length - 1]! : null;
}

/**
 * The dock's three surfaces — the open conversation, the Life-Chain the same
 * dock can show, and the keyboard-shortcuts reference — live on
 * `ChatDockProvider`, beside its open state, because the dock's own bottom bar
 * switches them. The chat store reads the surface it is on and moves it as
 * chats open and close.
 */
const EMPTY_RUN: SessionRun = Object.freeze({
  messages: [] as ChatMessage[],
  messagesLoaded: false,
  turns: [] as TurnRecord[],
  liveTurnId: null,
  sending: false,
  runId: null,
  approval: null,
  error: null,
  journal: null,
});

/** The pending-Decision index before the vault has been read. */
type PendingDecisionsIndex = {
  pendingIds: Set<string>;
  bySession: Record<string, string[]>;
};

const EMPTY_PENDING_DECISIONS: PendingDecisionsIndex = Object.freeze({
  pendingIds: new Set<string>(),
  bySession: Object.freeze({}) as Record<string, string[]>,
});

/** The client-safe session fields the gateway's PATCH accepts. */
export type CompanionSessionPatch = {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
};

const RUNTIME_PINS_KEY = "lifequest.companion.runtimePins";

/**
 * The guard key for one landing: a landing belongs to a vault and an agent.
 *
 * Two landings for the same pair must not fight (the dock's mount landing and
 * the agent switch's landing race on purpose), but a landing for another vault
 * or another agent is a different question and must not be skipped because the
 * old one has not finished. The vault is part of the key so a same-harness vault
 * switch — Pi to Pi, the common case — still lands on the new vault's chats
 * instead of being mistaken for the landing already in flight.
 */
function landingKeyFor(vaultId: string | null, agent: AgentChoiceId | null): string {
  return `${vaultId ?? "none"}:${agent ?? "legacy"}`;
}

/**
 * The refusal a Hermes transport answers while a vault switch is repointing the
 * companion, verbatim from the main process (`companion.ts`).
 *
 * It is not a failure the operator caused or can act on — it is the switch still
 * running — so the reads that answer it wait for the ready status instead of
 * painting a banner over the dock.
 */
const COMPANION_SWITCHING_ERROR = "The companion is switching to this vault's agent.";

function isCompanionSwitching(error: string | null | undefined): boolean {
  return error === COMPANION_SWITCHING_ERROR;
}

/** A pin with anything that is not a usable string dropped. */
function cleanRuntimePick(value: unknown): CompanionRuntimeOverride {
  const source = (value ?? {}) as Record<string, unknown>;
  const pick: CompanionRuntimeOverride = {};
  for (const key of ["model", "provider", "reasoningEffort"] as const) {
    const entry = source[key];
    if (typeof entry === "string" && entry.trim()) pick[key] = entry.trim();
  }
  return pick;
}

function readStoredRuntimePins(): Record<string, CompanionRuntimeOverride> {
  try {
    const raw = window.localStorage.getItem(RUNTIME_PINS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const pins: Record<string, CompanionRuntimeOverride> = {};
    for (const [sessionId, value] of Object.entries(parsed ?? {})) {
      if (!sessionId) continue;
      const pick = cleanRuntimePick(value);
      if (Object.keys(pick).length > 0) pins[sessionId] = pick;
    }
    return pins;
  } catch {
    return {};
  }
}

function writeStoredRuntimePins(pins: Record<string, CompanionRuntimeOverride>): void {
  try {
    window.localStorage.setItem(RUNTIME_PINS_KEY, JSON.stringify(pins));
  } catch {
    // A storage refusal costs the pins their memory, not the current chat.
  }
}

function nextId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The strip's tabs in drawing order: the pinned live chats first, then the open
 * unpinned tabs.
 *
 * A pin is a durable Hermes flag, not a strip-local decoration: it says "keep
 * this chat in front" on every channel. So a pinned chat is drawn as a tab even
 * when this app never opened it this run — that is what makes the squares come
 * back after a restart, with no second store to keep in step. The unpinned band
 * is the provider's own `openTabs`, in the order the operator made them.
 *
 * The pinned band keeps tab order for the pins that already have a tab, and
 * falls back to the list order for a pin that arrived without one (a pin made in
 * Hermes Desktop, or on this profile while the app was shut), so the band is
 * stable across renders instead of shuffling with activity.
 */
function visibleTabOrder(
  sessions: readonly HermesSession[],
  openTabs: readonly string[],
): string[] {
  const pinned = sessions.filter((s) => s.pinned && !s.archived);
  const pinnedIds = pinned.map((s) => s.id);
  const pinnedRank = new Map(pinnedIds.map((id, index) => [id, index]));
  const tabRank = new Map(openTabs.map((id, index) => [id, index]));
  const pinnedTabs = pinnedIds.slice().sort((a, b) => {
    const aTab = tabRank.get(a);
    const bTab = tabRank.get(b);
    if (aTab !== undefined && bTab !== undefined) return aTab - bTab;
    if (aTab !== undefined) return -1;
    if (bTab !== undefined) return 1;
    return (pinnedRank.get(a) ?? 0) - (pinnedRank.get(b) ?? 0);
  });
  const rest = openTabs.filter((id) => !pinnedRank.has(id));
  return [...pinnedTabs, ...rest];
}

/**
 * The chats, their open tabs, and every live turn — one store for the whole app.
 *
 * The dock is not the only surface that needs a chat any more: the left
 * sidebar lists them and the tab strip names the ones in flight, and a run must
 * keep streaming while the operator looks at another thread, another page, or a
 * collapsed dock. So the state lives here, above both, and `ChatPanel` is one
 * view of it.
 *
 * Parallelism is the reason the map exists at all. A turn's deltas arrive on one
 * channel, tagged with the chat that owns them (see `CompanionStreamFrame`), and
 * are folded into that chat's run: the operator can type in one thread, switch
 * to another, and both keep arriving. Nothing here serialises the chats — the
 * gateway's own cap does that, and it is generous.
 */
/** The sidebar's archived-row visibility, the three view options the menu offers. */
export type ArchivedView = "hide" | "show" | "only";

type ChatSessionsContextValue = {
  sessions: HermesSession[];
  sessionsLoaded: boolean;
  /** A list-level failure, as opposed to a turn's own error. */
  listError: string | null;

  activeId: string | null;
  /** The chats the operator has open, in the order the tabs were made. */
  openTabs: string[];
  /**
   * The strip's tabs in drawing order: every pinned live chat first (a pinned
   * chat is always a tab, even on a launch where it was never opened), then the
   * open unpinned tabs in the order they were made. This is what the dock draws
   * and what "the next tab" means when one closes; `openTabs` stays the explicit
   * working set, so the two differ exactly by the pinned chats.
   */
  tabIds: string[];
  /** The ids in `tabIds` that are pinned chats: the ones led by a pin. */
  pinnedTabIds: string[];
  activeSession: HermesSession | null;
  /**
   * The kickoff mark each remembered chat wears at the start of its tab name,
   * by session id. A chat the app started as a task, a review, a plan or an
   * automation run is in here; a chat the operator opened from the list is not,
   * and draws the plain status dot.
   */
  sessionIcons: SessionIcons;
  /** Remember a chat's kickoff mark, or call it back when no icon is given. */
  markSessionIcon: (id: string, icon: SessionIcon | null | undefined) => void;

  runOf: (id: string | null | undefined) => SessionRun;
  updateRun: (id: string, update: (run: SessionRun) => SessionRun) => void;
  /**
   * Pending Decisions this chat filed, from the session journal plus any live
   * turn ids not flushed yet. Zero means no "Needs you" mark on the dock or rail.
   */
  pendingDecisionCountOf: (id: string | null | undefined) => number;

  /** The single finance receipt waiting for one chat's next turn. */
  receiptOf: (id: string | null | undefined) => ChatReceipt | null;
  /** Replace (or drop) that single receipt, preserving its chip semantics. */
  setReceiptFor: (id: string, receipt: ChatReceipt | null) => void;
  /** Every general attachment waiting on one chat's next turn, in composer order. */
  attachmentsOf: (id: string | null | undefined) => ChatAttachment[];
  setAttachmentsFor: (id: string, attachments: ChatAttachment[]) => void;
  addAttachmentFor: (id: string, attachment: ChatAttachment) => void;
  removeAttachmentFor: (id: string, attachmentId: string) => void;
  /**
   * Move one waiting attachment into the receipt slot.
   *
   * The picture stops being a general file and becomes the one receipt the
   * turn cites: its chip leaves the attachments row and the receipt chip takes
   * the preview URL, which must keep working — so the URL is handed over
   * rather than revoked with the chip that made it.
   */
  promoteAttachmentFor: (
    id: string,
    attachmentId: string,
    receipt: ChatReceipt,
  ) => void;

  runtimePins: Record<string, CompanionRuntimeOverride>;
  updateRuntimePick: (id: string, pick: CompanionRuntimeOverride) => void;
  /**
   * Persist which model one chat runs on.
   *
   * The turn's own `model` is not enough: Hermes pins a chat to the model its
   * session was created with, so an existing chat keeps running a retired model
   * until the session's own lock is moved. Answers whether the gateway accepted
   * the change; a refusal lands on that chat's error.
   */
  setSessionModel: (id: string, model: string, provider: string) => Promise<boolean>;

  /**
   * The sidebar's archived view. "hide" is the working list; "show" adds the
   * greyed archived band below it; "only" drops the live rows so the archive
   * itself is the list. Archived rows are restorable, never openable, and the
   * dock's own working list stays live-only in all three.
   */
  archivedView: ArchivedView;
  setArchivedView: (view: ArchivedView) => void;

  loadSessions: () => Promise<HermesSession[] | null>;
  /** Navigate the active tab to a chat, the way a link navigates a browser tab. */
  openChat: (id: string) => Promise<void>;
  /**
   * Give a chat a tab of its own, keeping the one in front.
   *
   * `session` is the chat's own row for a chat the caller has just created. The
   * store lists it under that name from the first paint, because the gateway's
   * list has not been re-read yet — without it the new chat's tab would be a
   * bare "Chat" and its row would be missing from the sidebar.
   */
  openChatInNewTab: (id: string, session?: HermesSession, icon?: SessionIcon) => Promise<void>;
  resumeLast: () => Promise<void>;
  newChat: () => Promise<string | null>;
  /**
   * Rebuild a chat the vault's journal cannot vouch for: the damaged file is moved
   * aside and the gateway is asked for whatever it still has.
   */
  resumeChat: (id: string) => Promise<void>;
  closeTab: (id: string) => void;
  /**
   * Move the strip's tabs into the drawn order the operator dropped them in.
   *
   * The ids are the strip's own tabs (pinned first, then the open unpinned
   * tabs); unknown or repeated ids are ignored and any tab the caller left out
   * keeps its place at the end. Pinned chats become explicit tabs in the
   * working set, so their order is remembered beside the rest of the strip.
   */
  reorderTabs: (orderedIds: readonly string[]) => void;
  patchSession: (id: string, patch: CompanionSessionPatch) => Promise<boolean>;
  deleteChat: (id: string) => Promise<void>;
  sendMessage: (id: string, text: string) => Promise<void>;
  /** Inject guidance into the live turn without starting another turn. */
  steerMessage: (id: string, text: string) => Promise<boolean>;
  /** Line a message up to send when the current turn settles. */
  queueMessage: (id: string, text: string) => void;
  queuedMessages: (id: string | null | undefined) => QueuedMessage[];
  removeQueued: (id: string, queuedId: string) => void;
  /** Send the head of one chat's queue, if that chat is idle. */
  drainQueue: (id: string) => Promise<void>;
  stopRun: (id: string) => Promise<void>;
  approve: (id: string, runId: string, requestId: string, allow: boolean) => void;
  dismissError: (id?: string | null) => void;
  /** A failure with no turn behind it: a list read, a receipt, the chain. */
  reportError: (message: string | null) => void;
  setErrorFor: (id: string, message: string | null) => void;
  /** Open or close one turn's process fold. */
  setTurnFoldOpen: (id: string, turnId: string, open: boolean) => void;
  setAutomationContext: (id: string, context: string) => void;
};

const ChatSessionsContext = createContext<ChatSessionsContextValue | null>(null);

/**
 * The composer's per-chat text, on its own context.
 *
 * Typing is the highest-frequency state in the app and it lives here for a
 * mechanical reason: `ChatsSidebar`, `ShortcutRunner`, `TurnTimeline` and every
 * other consumer of the sessions value used to re-render once per keystroke,
 * because the draft was one more field on that one value. A draft belongs to the
 * composer and to nothing else, so it gets its own context and its own
 * subscribers — the sidebar's list and a historical turn do not move because
 * somebody is typing.
 */
type ChatDraftsContextValue = {
  draftOf: (id: string | null | undefined) => string;
  setDraftFor: (id: string, text: string) => void;
};

const ChatDraftsContext = createContext<ChatDraftsContextValue | null>(null);

export function ChatSessionsProvider({ children }: { children: ReactNode }) {
  const { snapshot, refresh } = useVault();
  const activeDomain = useActiveDomain();
  const { slug: boardSlug, locked: boardLocked } = useDashboardBoard();
  const liveData = useLiveDataTopics(["decisions"]);
  const {
    requestedAutomationContext,
    contextCards,
    setLivePinIds,
    pageContext,
    surface,
    setSurface,
  } = useChatDock();

  const [sessions, setSessions] = useState<HermesSession[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [sessionIcons, setSessionIcons] = useState<SessionIcons>({});
  const [runs, setRuns] = useState<Record<string, SessionRun>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [receipts, setReceipts] = useState<Record<string, ChatReceipt | null>>({});
  const [attachments, setAttachments] = useState<Record<string, ChatAttachment[]>>({});
  const [queues, setQueues] = useState<Record<string, QueuedMessage[]>>({});
  const [runtimePins, setRuntimePins] = useState<Record<string, CompanionRuntimeOverride>>(
    () => readStoredRuntimePins(),
  );
  const [archivedView, setArchivedViewState] = useState<ArchivedView>("hide");
  /**
   * Pending Decisions from the vault: every pending id, plus the ids each chat's
   * session journal filed. Kept beside the runs because a chat's count is the
   * union of this snapshot and the live turn ids not flushed yet.
   */
  const [pendingDecisions, setPendingDecisions] = useState<PendingDecisionsIndex>(
    EMPTY_PENDING_DECISIONS,
  );
  const pendingReadSeq = useRef(0);

  /**
   * The open vault's stable identity (`lifequest.id`, never the path: a copied
   * vault keeps its identity). Null on a harness page, which mounts this store
   * with no vault at all.
   *
   * Kept in a ref beside the state because a landing, a turn's settle and the
   * storage writes all read it after an await: they must write the key of the
   * vault the work belongs to, not whatever vault happens to be open when the
   * answer arrives.
   */
  const vaultId = snapshot?.lifequest.id ?? null;
  const vaultIdRef = useRef<string | null>(vaultId);
  vaultIdRef.current = vaultId;

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const openTabsRef = useRef(openTabs);
  openTabsRef.current = openTabs;
  const sessionIconsRef = useRef(sessionIcons);
  sessionIconsRef.current = sessionIcons;
  const runtimePinsRef = useRef(runtimePins);
  runtimePinsRef.current = runtimePins;
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const archivedViewRef = useRef(archivedView);
  archivedViewRef.current = archivedView;
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const contextCardsRef = useRef<ChatCardContext[]>(contextCards);
  contextCardsRef.current = contextCards;
  /** Chats whose tab was deliberately closed while their turn was still live. */
  const closedTabs = useRef(new Set<string>());
  /** The automation material each chat was opened with, carried by every turn. */
  const automationContexts = useRef(new Map<string, string>());
  const receiptPreviews = useRef(new Map<string, string>());
  const attachmentPreviews = useRef(new Map<string, Set<string>>());
  const resuming = useRef(false);
  /**
   * The blank-chat request in flight, shared by every gesture that asks for one.
   * Two archives whose replies land before React commits — or a press of New
   * chat during one — would otherwise each mint a blank chat.
   */
  const newChatInFlight = useRef<Promise<string | null> | null>(null);
  /**
   * Whether the landing has read the profile's remembered tab strip. Writes are
   * held off until it has: the first commit of a fresh mount has no tabs yet, and
   * persisting that would erase the very strip the landing is about to restore.
   * A failed list read leaves it false, so a gateway hiccup cannot cost the memory
   * either.
   */
  const tabsHydrated = useRef(false);
  /**
   * Whether the landing has read this vault's remembered kickoff marks. Held off
   * for the same reason the strip is: the mount before the landing has no marks,
   * and writing that empty map would erase the icons of the chats it is about to
   * restore.
   */
  const iconsHydrated = useRef(false);

  /**
   * The strip the dock draws, and the pinned subset of it. Both are derived:
   * the pins are Hermes state, the open tabs are this store's, and drawing the
   * union is what makes a pinned chat a tab without a second persisted list.
   */
  const tabIds = useMemo(
    () => visibleTabOrder(sessions, openTabs),
    [sessions, openTabs],
  );
  const pinnedTabIds = useMemo(() => {
    const pinned = new Set(
      sessions.filter((s) => s.pinned && !s.archived).map((s) => s.id),
    );
    return tabIds.filter((id) => pinned.has(id));
  }, [sessions, tabIds]);
  /**
   * The same order for callbacks that run before their state change commits:
   * closing a tab, archiving the one in front or deleting the open chat all have
   * to name the neighbour the operator can actually see.
   */
  const visibleTabsNow = useCallback(
    () => visibleTabOrder(sessionsRef.current, openTabsRef.current),
    [],
  );

  /**
   * Re-read which pending Decisions each chat's journal filed.
   *
   * The IPC answer is a read-only snapshot of the vault: pending ids plus the
   * journal's own ids per chat. A slow answer is dropped by sequence number, and
   * a bridge that does not know the channel (an older main, or a harness stub)
   * leaves the last answer alone rather than clearing a count it cannot see.
   */
  const refreshPendingDecisions = useCallback(() => {
    const seq = pendingReadSeq.current + 1;
    pendingReadSeq.current = seq;
    void Promise.resolve()
      .then(() => api().sessionPendingDecisions())
      .then((result) => {
        if (seq !== pendingReadSeq.current) return;
        if (!result || !result.ok || !result.value) return;
        const value = result.value as SessionPendingDecisions;
        const pendingIds = new Set<string>(
          Array.isArray(value.pendingIds)
            ? value.pendingIds.filter((id): id is string => typeof id === "string" && id.length > 0)
            : [],
        );
        const bySession: Record<string, string[]> = {};
        if (value.bySession && typeof value.bySession === "object") {
          for (const [sessionId, ids] of Object.entries(value.bySession)) {
            if (!sessionId || !Array.isArray(ids)) continue;
            const listed = ids.filter((id): id is string => typeof id === "string" && pendingIds.has(id));
            if (listed.length > 0) bySession[sessionId] = listed;
          }
        }
        setPendingDecisions((current) => {
          const sameIds =
            current.pendingIds.size === pendingIds.size &&
            [...pendingIds].every((id) => current.pendingIds.has(id));
          const currentKeys = Object.keys(current.bySession);
          const nextKeys = Object.keys(bySession);
          const sameBySession =
            currentKeys.length === nextKeys.length &&
            nextKeys.every((key) => {
              const left = current.bySession[key];
              const right = bySession[key];
              return (
                left !== undefined &&
                right !== undefined &&
                left.length === right.length &&
                left.every((id, index) => id === right[index])
              );
            });
          if (sameIds && sameBySession) return current;
          return { pendingIds, bySession };
        });
      })
      .catch(() => undefined);
  }, []);

  /**
   * A decision filing or answer moves `liveData`; the vault's own write signal
   * is what makes the per-chat count live across the dock, the rail and every
   * decision door (turn card, Decisions sheet, phone, MCP).
   */
  useEffect(() => {
    refreshPendingDecisions();
  }, [vaultId, liveData, refreshPendingDecisions]);

  /**
   * Pending Decisions for one chat: the journal's pending ids plus any live
   * turn ids that are already filed but not flushed to the journal yet.
   */
  const pendingDecisionCountOf = useCallback(
    (id: string | null | undefined): number => {
      if (!id) return 0;
      const ids = new Set<string>(pendingDecisions.bySession[id] ?? []);
      const run = runs[id];
      if (run) {
        for (const turn of run.turns) {
          for (const decisionId of turn.decisionIds ?? []) {
            if (pendingDecisions.pendingIds.has(decisionId)) ids.add(decisionId);
          }
        }
      }
      return ids.size;
    },
    [pendingDecisions, runs],
  );

  const runOf = useCallback(
    (id: string | null | undefined): SessionRun =>
      (id ? runs[id] : undefined) ?? EMPTY_RUN,
    [runs],
  );

  const updateRun = useCallback(
    (id: string, update: (run: SessionRun) => SessionRun) => {
      setRuns((prev) => {
        const current = prev[id] ?? EMPTY_RUN;
        const next = update(current);
        return next === current ? prev : { ...prev, [id]: next };
      });
    },
    [],
  );

  const draftOf = useCallback(
    (id: string | null | undefined) => (id ? drafts[id] ?? "" : ""),
    [drafts],
  );

  const setDraftFor = useCallback((id: string, text: string) => {
    setDrafts((prev) => (prev[id] === text ? prev : { ...prev, [id]: text }));
  }, []);

  const attachmentsOf = useCallback(
    (id: string | null | undefined) => (id ? attachments[id] ?? [] : []),
    [attachments],
  );

  const setAttachmentsFor = useCallback((id: string, next: ChatAttachment[]) => {
    const previews = attachmentPreviews.current.get(id) ?? new Set<string>();
    for (const item of attachments[id] ?? []) {
      if (item.previewUrl && !next.some((kept) => kept.id === item.id)) {
        URL.revokeObjectURL(item.previewUrl);
        previews.delete(item.previewUrl);
      }
    }
    for (const item of next) {
      if (item.previewUrl) previews.add(item.previewUrl);
    }
    if (previews.size > 0) attachmentPreviews.current.set(id, previews);
    else attachmentPreviews.current.delete(id);
    setAttachments((prev) => {
      const current = prev[id] ?? [];
      if (
        current.length === next.length &&
        current.every((item, index) => item === next[index])
      ) {
        return prev;
      }
      return { ...prev, [id]: next };
    });
  }, [attachments]);

  const addAttachmentFor = useCallback(
    (id: string, attachment: ChatAttachment) => {
      setAttachments((prev) => ({
        ...prev,
        [id]: [...(prev[id] ?? []), attachment],
      }));
      if (attachment.previewUrl) {
        const previews = attachmentPreviews.current.get(id) ?? new Set<string>();
        previews.add(attachment.previewUrl);
        attachmentPreviews.current.set(id, previews);
      }
    },
    [],
  );

  const removeAttachmentFor = useCallback((id: string, attachmentId: string) => {
    setAttachments((prev) => {
      const current = prev[id] ?? [];
      const removed = current.find((item) => item.id === attachmentId);
      const next = current.filter((item) => item.id !== attachmentId);
      if (removed?.previewUrl) {
        URL.revokeObjectURL(removed.previewUrl);
        const previews = attachmentPreviews.current.get(id);
        previews?.delete(removed.previewUrl);
        if (previews?.size === 0) attachmentPreviews.current.delete(id);
      }
      if (next.length === current.length) return prev;
      return { ...prev, [id]: next };
    });
  }, []);

  const receiptOf = useCallback(
    (id: string | null | undefined) => (id ? receipts[id] ?? null : null),
    [receipts],
  );

  const setReceiptFor = useCallback((id: string, receipt: ChatReceipt | null) => {
    const previous = receiptPreviews.current.get(id) ?? null;
    if (previous && previous !== receipt?.previewUrl) {
      URL.revokeObjectURL(previous);
      receiptPreviews.current.delete(id);
    }
    if (receipt?.previewUrl) receiptPreviews.current.set(id, receipt.previewUrl);
    setReceipts((prev) => {
      if ((prev[id] ?? null) === receipt) return prev;
      return { ...prev, [id]: receipt };
    });
  }, []);

  /**
   * Move one waiting attachment into the receipt slot.
   *
   * Main has already stored the finance copy when this runs; what is left is
   * the renderer's chip. The preview URL travels from the attachment to the
   * receipt instead of being minted again, because the chip must keep showing
   * the operator's own picture and one object URL must have one owner — a
   * revoke on the way out would break the receipt chip still on screen.
   *
   * The id may be stale by the time the answer lands: the operator can close
   * the tab, delete the chat or switch vaults while the press is in flight, and
   * those paths clear the receipt slot (and revoke its preview) before this
   * callback runs. Writing the answer into a dead chat would make a receipt
   * entry nothing draws and a URL nothing revokes, so a chat no longer on the
   * strip or in the list is told no.
   */
  const promoteAttachmentFor = useCallback(
    (id: string, attachmentId: string, receipt: ChatReceipt) => {
      const known =
        sessionsRef.current.some((session) => session.id === id) ||
        openTabsRef.current.includes(id) ||
        activeIdRef.current === id;
      if (!known) {
        if (receipt.previewUrl) URL.revokeObjectURL(receipt.previewUrl);
        return;
      }
      const current = attachments[id] ?? [];
      const moved = current.find((item) => item.id === attachmentId);
      if (!moved) return;
      if (moved.previewUrl) {
        const previews = attachmentPreviews.current.get(id);
        previews?.delete(moved.previewUrl);
        if (previews?.size === 0) attachmentPreviews.current.delete(id);
      }
      setAttachments((prev) => {
        const list = prev[id] ?? [];
        if (!list.some((item) => item.id === attachmentId)) return prev;
        return { ...prev, [id]: list.filter((item) => item.id !== attachmentId) };
      });
      setReceiptFor(id, receipt);
    },
    [attachments, setReceiptFor],
  );

  const updateRuntimePick = useCallback(
    (id: string, next: CompanionRuntimeOverride) => {
      const pick = cleanRuntimePick(next);
      setRuntimePins((prev) => {
        const pins = { ...prev };
        if (Object.keys(pick).length > 0) pins[id] = pick;
        else delete pins[id];
        writeStoredRuntimePins(pins);
        return pins;
      });
    },
    [],
  );

  /**
   * Persist a chat's model on the gateway session itself.
   *
   * WHY THIS EXISTS (a reported fault, not a guess): Hermes serves an existing
   * chat on the model its session was created with and ignores the `model` a
   * turn's body names. When the provider retires that model, every turn in that
   * chat fails — the operator sees their message go up and no answer arrive —
   * while a brand-new chat answers, because it was created on the current
   * default. The only way to move an existing chat is the gateway's own
   * `POST /api/sessions/{id}/model` lock, which this store calls. `sessions` is
   * repainted from the answer so the composer stops calling a repaired chat
   * retired before the next list read lands.
   */
  const setSessionModel = useCallback(
    async (id: string, model: string, provider: string): Promise<boolean> => {
      const target = model.trim();
      if (!id || !target) return false;
      try {
        const result = await api().companionSessionModelSet({
          sessionId: id,
          model: target,
          provider: provider.trim(),
        });
        if (!result.ok) {
          updateRun(id, (current) => ({ ...current, error: result.error }));
          return false;
        }
        setSessions((prev) =>
          prev.map((session) => (session.id === id ? { ...session, model: target } : session)),
        );
        return true;
      } catch (e) {
        updateRun(id, (current) => ({
          ...current,
          error: e instanceof Error ? e.message : String(e),
        }));
        return false;
      }
    },
    [updateRun],
  );

  /**
   * The chat list, from whichever agent is in front.
   *
   * The read carries the agent it was started for. A switch can land while it is
   * in flight, and the answer for the agent that is no longer in front must be
   * dropped rather than painted over the new one's list.
   */
  const loadSessions = useCallback(async (): Promise<HermesSession[] | null> => {
    const epoch = listEpoch.current;
    const vault = vaultEpoch.current;
    const agent = agentKeyRef.current;
    const listed = await api().companionSessionsList({
      includeArchived: archivedViewRef.current !== "hide",
    });
    if (epoch !== listEpoch.current) return null;
    // A vault switch while this read was in flight: the answer names the old
    // vault's chats, whatever the main process says its scope is now.
    if (vault !== vaultEpoch.current) return null;
    if (!listed.ok) {
      // A read that failed while the agent was still coming up is not an error
      // to paint: the rail says "loading", and the list is read again when the
      // agent reports ready. The same goes for the transport's own "switching"
      // refusal, which the main process sends while a vault switch repoints the
      // companion. Anything else is the agent's own answer.
      if (isCompanionSwitching(listed.error)) return null;
      const switchingEngine =
        switchingRef.current === null
          ? null
          : switchingRef.current === "pi"
            ? "pi"
            : "hermes";
      if (agent && (switchingRef.current === agent || switchingEngine === agent)) return null;
      setListError(listed.error);
      return null;
    }
    if (agent) {
      for (const session of listed.value) agentOfSession.current.set(session.id, agent);
    }
    // A chat the new vault's list carries is that vault's own, so it stops being
    // retired: a vault the operator switches back to can open its chats again and
    // a stopped run's trailing frames for them land normally. Only ids no
    // current list claims stay retired, and those are exactly the ones whose
    // stopped frames could still arrive.
    for (const session of listed.value) retiredSessions.current.delete(session.id);
    needsFreshLoadRef.current = false;
    setSessionsLoaded(true);
    setListError(null);
    setSessions(listed.value);
    return listed.value;
  }, []);

  /**
   * A chat belongs to the agent that made it.
   *
   * So a switch changes the sessions list and the tab strip, and nothing else:
   * the transcripts, drafts, receipts and queued turns stay where they are,
   * keyed by session id, because an agent that is not in front is not gone. A
   * turn that is streaming on the other agent keeps landing in its own chat's
   * run while the operator works here.
   */
  const companion = useOptionalCompanion();
  const harness = companion?.harness ?? null;
  /**
   * The exact agent answering now: `"pi"`, `"hermes"`, or `"hermes:<profile>"`.
   *
   * Two Hermes agents in one vault share the `"hermes"` engine but own separate
   * chat lists and tab strips. Keying the store on `agentKey` instead of
   * `harness` keeps each agent's sidebar history, open tabs, last session, and
   * kickoff icons completely isolated.
   */
  const agentKey: AgentChoiceId | null = companion?.activeAgentId ?? harness;
  const companionSwitching = companion?.switching ?? null;
  /**
   * What the active companion can put in a work log. The panel renders the
   * descriptor, never the harness id; a stub with no summary falls back to the
   * full set so an old rig sees the whole experience rather than a disabled one.
   */
  const capabilities: HarnessTurnCapabilities = useMemo(
    () =>
      normalizeCapabilities(
        companion?.harnesses?.find((entry) => entry.active)?.capabilities,
      ),
    [companion?.harnesses],
  );
  const capabilitiesRef = useRef(capabilities);
  capabilitiesRef.current = capabilities;
  const harnessStatus = companion?.status ?? null;
  const switching = companion?.switching ?? null;
  const harnessRef = useRef<HarnessId | null>(harness);
  harnessRef.current = harness;
  const agentKeyRef = useRef<AgentChoiceId | null>(agentKey);
  agentKeyRef.current = agentKey;
  /** True after an agent switch until a fresh list read lands for the new agent. */
  const needsFreshLoadRef = useRef(false);
  const switchingRef = useRef<AgentChoiceId | null>(switching);
  switchingRef.current = switching;
  /**
   * Which agent's store this is. Bumped on every switch so a list read that was
   * started for the agent being left cannot set state for the one being entered.
   */
  const listEpoch = useRef(0);
  /**
   * Which vault's store this is. Bumped on every vault change, before anything
   * is cleared and before the new vault's chats are read. Every read that can
   * outlive a vault switch (the list, a transcript, a created chat, a turn's
   * settle) carries the epoch it started under and drops its answer when it
   * moved: the previous vault's answer must not paint over the new vault.
   */
  const vaultEpoch = useRef(0);
  /**
   * Chats the previous vault's store owned, retired when the vault changed.
   *
   * Stopping a live run is not instantaneous: the gateway keeps streaming its
   * terminal frames for a moment after `companionRunStop`, and those frames name
   * a session id from the vault that is no longer open. They are dropped, so a
   * stopped turn cannot grow a tab or a run in the new vault. The pair is only
   * skipped while the new vault's list does not carry that id — a vault the
   * operator switches back to keeps its chats, and their new turns land.
   */
  const retiredSessions = useRef(new Set<string>());
  /** The most recent landing, so an older one's cleanup cannot clear its guard. */
  const landingToken = useRef(0);
  /** Draws in flight, per chat: a second settle frame must not send twice. */
  const draining = useRef(new Set<string>());
  /**
   * The last list and strip seen for each agent, so switching back paints that
   * agent's chats at once and refreshes underneath, instead of showing an empty
   * rail while the store is read.
   */
  const harnessSnapshots = useRef(
    new Map<
      AgentChoiceId,
      { sessions: HermesSession[]; openTabs: string[]; activeId: string | null }
    >(),
  );
  /** The agent a landing is in flight for, so two landings cannot fight. */
  const landingFor = useRef<string | null>(null);
  const seenHarness = useRef<AgentChoiceId | null>(null);
  /**
   * Which agent each chat belongs to.
   *
   * A turn that is still streaming on the agent the operator left must keep
   * landing in its own chat's run — and must not grow a tab in the strip of the
   * agent they switched to. The frames carry a session id, not an agent, so the
   * list read is what says whose chat it is.
   */
  const agentOfSession = useRef(new Map<string, AgentChoiceId>());
  const ownsSession = useCallback((id: string): boolean => {
    const owner = agentOfSession.current.get(id);
    const current = agentKeyRef.current;
    if (!owner || !current) return true;
    return owner === current;
  }, []);

  /**
   * Turn the sidebar's archived view on, off, or to archived-only. The list is
   * re-read rather than filtered from what is held: whether archived rows exist
   * at all is the store's answer (the gateway's page plus the profile's own
   * archived rows, see `companion-archived.ts`), and the read also refreshes the
   * live rows beside them.
   */
  const setArchivedView = useCallback(
    (view: ArchivedView) => {
      if (view === archivedViewRef.current) return;
      archivedViewRef.current = view;
      setArchivedViewState(view);
      void loadSessions();
    },
    [loadSessions],
  );

  /** Put a chat in the tab strip without moving the operator's focus. */
  const ensureTab = useCallback((id: string) => {
    if (closedTabs.current.has(id)) return;
    setOpenTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  /**
   * Every turn this session has already written to the vault.
   *
   * A turn settles, the dock redraws, and the effect below sees it again on the
   * next render. This map is what stops the second sight from being a second
   * line: it holds the signature each turn was written with, so an unchanged turn
   * is skipped and a corrected one is written again.
   */
  const journaled = useRef(new Map<string, string>());

  /**
   * Draw what the vault answered, and take the queue it remembers with it.
   *
   * The journal's turns are already settled, so they are seeded into the
   * written-map: the effect must not turn a reload into a fresh append.
   */
  const applyJournal = useCallback(
    (id: string, read: SessionJournalRead) => {
      const turns = turnsFromJournal(read, {
        sessionId: id,
        ...(harnessRef.current ? { harness: harnessRef.current } : {}),
      });
      for (const turn of turns) journaled.current.set(journalKey(id, turn), turnSignature(turn));

      updateRun(id, (current) => {
        // A turn may have begun while the vault read was in flight; replacing it
        // with the stored page would drop what is already streaming.
        if (current.sending) return { ...current, journal: read.status };
        const messages: ChatMessage[] = turns.flatMap((turn) => [
          ...(turn.user
            ? [
                {
                  id: `${turn.turnId}:u`,
                  role: "user" as const,
                  content: turn.user.text,
                  ...(turn.user.at === undefined ? {} : { at: turn.user.at }),
                },
              ]
            : []),
          ...(turn.answer
            ? [
                {
                  id: `${turn.turnId}:a`,
                  role: "assistant" as const,
                  content: turn.answer,
                  ...(turn.answerAt === undefined ? {} : { at: turn.answerAt }),
                },
              ]
            : []),
        ]);
        return {
          ...current,
          messagesLoaded: true,
          messages,
          turns,
          liveTurnId: null,
          journal: read.status,
          journalReason: read.reason,
        };
      });

      // A prompt the operator accepted and never sent is still theirs: it waits at
      // the head of the queue in the order it was taken, not in a lost render.
      const waiting = read.queue.filter((receipt) => receipt.state === "accepted");
      if (waiting.length > 0) {
        setQueues((prev) => ({
          ...prev,
          [id]: waiting.map((receipt) => ({ id: receipt.id, text: receipt.text, at: receipt.at })),
        }));
      }

      const firstUser = turns.find((turn) => turn.user?.text.trim());
      if (firstUser?.user) {
        const preview = firstUser.user.text;
        setSessions((prev) =>
          prev.map((session) => (session.id === id && !session.preview?.trim() ? { ...session, preview } : session)),
        );
      }
    },
    [updateRun],
  );

  /**
   * Read one chat's transcript.
   *
   * The vault is the store of record now, and the answer has four shapes that must
   * not be confused: `ready` and `empty` are drawn from the journal; `unavailable`
   * is a refusal (a damaged file must never paint as an empty chat); `missing`
   * falls through to the gateway, and whatever it answers is adopted into the
   * journal by the settle effect, so the next open is a vault read.
   *
   * A live turn is the one case that must not be replaced: its bubbles are
   * arriving, not yet written down.
   */
  const loadMessages = useCallback(
    async (id: string, force = false) => {
      const run = runs[id] ?? EMPTY_RUN;
      // `force` exists for the one caller that re-reads a transcript straight
      // after a turn has been settled: the settle is a state update, so this
      // callback's own `runs` is still the pre-settle value for one commit, and
      // an unforced read would refuse to repair a transcript the turn left
      // behind. The in-flight guard inside the update below still applies, so a
      // forced read can never paint over a newer turn's live bubbles.
      if (run.sending && !force) return;
      // The transcript is the old vault's if the vault changed while it was in
      // flight. Its chat id no longer belongs to the open store, so the answer is
      // dropped rather than opening a run for a chat nobody can see.
      const vault = vaultEpoch.current;

      const storedRaw = await Promise.resolve()
        .then(() => api().sessionJournalRead(id))
        .catch(() => null);
      if (vault !== vaultEpoch.current) return;
      // An older main process, or an E2E stub that only knows the gateway, answers
      // nothing here. That is `missing`, not a crash: the vault read is an
      // addition to this path, never a requirement for it.
      // A bridge that only knows the gateway answers `ok(null)` for a read it has
      // never heard of (every harness before the journal, and an older main on an
      // upgraded renderer). `ok` alone is not proof of a record: the value has to
      // be a journal read before its `status` can be named.
      const storedIsJournalRead = (candidate: unknown): candidate is { ok: true; value: SessionJournalRead } =>
        Boolean(
          candidate &&
            typeof candidate === "object" &&
            "ok" in candidate &&
            (candidate as { ok?: unknown }).ok === true &&
            "value" in candidate &&
            (candidate as { value?: unknown }).value &&
            typeof (candidate as { value?: unknown }).value === "object" &&
            typeof ((candidate as { value: { status?: unknown } }).value.status) === "string",
        );
      const stored = storedIsJournalRead(storedRaw)
        ? storedRaw
        : ({ ok: true as const, value: { status: "missing" as const, header: null, turns: [], queue: [], droppedTail: 0 } } satisfies { ok: true; value: SessionJournalRead });
      const storedStatus: SessionJournalStatus | null = stored.ok ? stored.value.status : null;
      if (stored.ok && (stored.value.status === "ready" || stored.value.status === "empty")) {
        applyJournal(id, stored.value);
        return;
      }
      if (stored.ok && stored.value.status === "unavailable") {
        // The file exists and is damaged. Sending on top of it would add lines to a
        // journal nobody can read, so the dock stops and says why; the operator's
        // exits are Resume (ask the gateway for what it still has) and New chat.
        updateRun(id, (current) =>
          current.sending
            ? current
            : {
                ...current,
                journal: "unavailable",
                journalReason: stored.value.reason ?? "",
                messagesLoaded: false,
              },
        );
        return;
      }

      const result = await api().companionSessionMessages(id);
      if (vault !== vaultEpoch.current) return;
      if (!result.ok) {
        // The read raced the vault switch's repoint: the dock keeps what it had
        // and reads again once the agent is ready.
        if (isCompanionSwitching(result.error)) return;
        updateRun(id, (current) => ({ ...current, error: result.error, journal: storedStatus }));
        return;
      }
      const transcript = result.value;
      updateRun(id, (current) => {
        // A turn may have begun while the transcript was in flight; replacing
        // it with the stored page would drop what is already streaming.
        if (current.sending) return current;
        // Tool rows are evidence inside a turn, never bubbles of their own. The
        // flat list is kept besides the turns for the callers that still read it.
        const messages = transcript.flatMap((m) =>
          m.role === "tool"
            ? []
            : [
                {
                  id: nextId(),
                  role: m.role as "user" | "assistant",
                  content: m.content,
                  ...(m.at === undefined ? {} : { at: m.at }),
                },
              ],
        );
        return {
          ...current,
          messagesLoaded: true,
          messages,
          turns: buildTurnTimeline(transcript, {
            sessionId: id,
            ...(harnessRef.current ? { harness: harnessRef.current } : {}),
          }),
          liveTurnId: null,
          journal: storedStatus,
        };
      });
      const firstUser = result.value.find((m) => m.role === "user" && m.content.trim());
      if (firstUser) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === id && !s.preview?.trim() ? { ...s, preview: firstUser.content } : s,
          ),
        );
      }
    },
    [applyJournal, runs, updateRun],
  );

  /**
   * Resume a chat the journal cannot vouch for.
   *
   * The damaged file is moved aside — kept, never deleted — the gateway is asked
   * for whatever it still has, and that answer is drawn. The adopted turns get
   * written into a fresh journal by the settle effect, so the next open is a vault
   * read again.
   *
   * If the gateway has nothing either, the chat stays refused: that is the honest
   * answer, and the operator's other exit is a new chat.
   */
  const resumeChat = useCallback(
    async (id: string) => {
      const vault = vaultEpoch.current;
      updateRun(id, (current) => (current.error === null ? current : { ...current, error: null }));
      await Promise.resolve()
        .then(() => api().sessionJournalRepair(id))
        .catch(() => null);
      if (vault !== vaultEpoch.current) return;

      const result = await api().companionSessionMessages(id);
      if (vault !== vaultEpoch.current) return;
      if (!result.ok) {
        updateRun(id, (current) => ({ ...current, error: result.error, journal: "unavailable" }));
        return;
      }

      // The repaired file is empty, so this chat's turns have to be written again.
      for (const key of [...journaled.current.keys()]) {
        if (key.startsWith(`${id}\u0000`)) journaled.current.delete(key);
      }

      const transcript = result.value;
      updateRun(id, (current) => {
        if (current.sending) return current;
        const messages: ChatMessage[] = transcript.flatMap((entry) =>
          entry.role === "tool"
            ? []
            : [
                {
                  id: nextId(),
                  role: entry.role as "user" | "assistant",
                  content: entry.content,
                  ...(entry.at === undefined ? {} : { at: entry.at }),
                },
              ],
        );
        return {
          ...current,
          messagesLoaded: true,
          messages,
          turns: buildTurnTimeline(transcript, {
            sessionId: id,
            ...(harnessRef.current ? { harness: harnessRef.current } : {}),
          }),
          liveTurnId: null,
          journal: "missing",
          journalReason: undefined,
          error: null,
        };
      });
    },
    [updateRun],
  );

  /**
   * Open one chat in the dock's working view.
   *
   * A plain click is navigation, the way a link is: the chat takes over the tab
   * the operator is looking at, and a chat that already has a tab is simply
   * activated. A second tab exists only when it was asked for — a middle click,
   * the row's "Open in new tab", the New chat slot, or a run nobody opened —
   * which is the whole difference between "look at this chat" and "keep this
   * chat".
   */
  const openChat = useCallback(
    async (id: string) => {
      closedTabs.current.delete(id);
      setActiveId(id);
      setSurface("thread");
      writeStoredLastSessionId(vaultIdRef.current, agentKeyRef.current, id);
      setListError(null);
      const tabs = openTabsRef.current;
      if (!tabs.includes(id)) {
        const clicked = sessionsRef.current.find((s) => s.id === id) ?? null;
        if (clicked?.pinned) {
          // A pinned chat already has a tab in the strip even though it is not
          // in the explicit working set. Opening it adds that tab to the set and
          // leaves the tab in front alone: the operator asked to look at the
          // pinned chat, not to throw the current conversation away.
          setOpenTabs([...tabs, id]);
        } else {
          const active = activeIdRef.current;
          const index = active ? tabs.indexOf(active) : -1;
          if (index >= 0) {
            // The clicked chat takes over the tab on screen. If that tab is
            // mid-turn, the running chat is split into its own tab first: a live
            // reply is never hidden by navigation, and it is exactly the parallel
            // session the tab strip exists to show.
            const next = tabs.slice();
            if (active && (runs[active]?.sending ?? false)) next.push(active);
            next[index] = id;
            setOpenTabs(next);
          } else {
            setOpenTabs([...tabs, id]);
          }
        }
      }
      await loadMessages(id);
    },
    [loadMessages, runs],
  );

  /**
   * Remember the small mark a kickoff chat wears at the start of its tab name.
   *
   * The mark is the one thing about a chat Hermes's row cannot say: it is the
   * kind of work that started it, known only to the page that kicked it off.
   * The request carries it in, and the store keeps it per vault and agent beside
   * the remembered strip, so the icon survives a restart even when the page
   * that started the chat never opens again. A chat with no icon (one the
   * operator opened from the list) keeps the plain dot; passing null is how a
   * caller takes a mark back.
   */
  const markSessionIcon = useCallback(
    (id: string, icon: SessionIcon | null | undefined) => {
      if (!id) return;
      setSessionIcons((prev) => {
        if (icon) return prev[id] === icon ? prev : { ...prev, [id]: icon };
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [],
  );

  /**
   * Give one chat a tab of its own, without disturbing the one in front.
   *
   * A caller that has just created the chat hands its row along: the row is
   * adopted into the list before the strip draws, so the tab wears the chat's
   * own name and the sidebar carries it at once. Re-reading the gateway's list
   * instead would leave both blank for as long as that round trip takes.
   */
  const openChatInNewTab = useCallback(
    async (id: string, session?: HermesSession, icon?: SessionIcon) => {
      closedTabs.current.delete(id);
      // `undefined` is "this door knows nothing about a mark", which is every
      // plain open — the sidebar, the New chat slot, a run opening its own tab.
      // Those must not erase a mark the chat already carries; only an explicit
      // `null` takes one back.
      if (icon !== undefined) markSessionIcon(id, icon);
      if (session) {
        const owner = agentKeyRef.current;
        if (owner) agentOfSession.current.set(session.id, owner);
        setSessions((prev) =>
          prev.some((s) => s.id === id) ? prev : [session, ...prev],
        );
      }
      setOpenTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setActiveId(id);
      setSurface("thread");
      writeStoredLastSessionId(vaultIdRef.current, agentKeyRef.current, id);
      setListError(null);
      await loadMessages(id);
    },
    [loadMessages, markSessionIcon],
  );

  /**
   * Land on one agent's chats: bring back the tab strip that agent last had
   * open (every open chat, in tab order, with the tab that was in front), else
   * resume the chat this dock opened last, else the most recent one, else the
   * thread's blank slate. Never mints a session — an empty chat made on every
   * open is how the working set filled with "New chat" tabs nobody wrote in.
   *
   * The remembered strip is reconciled against the list just read, so a chat
   * deleted or archived elsewhere while the app was shut cannot come back as a
   * tab pointing at nothing. The rest of the restored transcripts are read when
   * their tab is clicked, as any other unopened chat's is.
   *
   * `agent` is null only on a harness page, which has no companion provider at
   * all; those pages keep the pre-agent memory slot, exactly as before.
   * `fresh` forces a list read (a switch always does one), while a mount landing
   * takes the list the provider has already read. `allowSurface` lets a landing
   * put the dock on the thread; a switch leaves the dock's surface where the
   * operator put it — only the chats under the agent are supposed to move.
   */
  const landOnAgent = useCallback(
    async (
      agent: AgentChoiceId | null,
      cached: { sessions: HermesSession[]; openTabs: string[]; activeId: string | null } | null,
      fresh: boolean,
      allowSurface: boolean,
    ) => {
      // A landing belongs to a vault and an agent. The epoch pair is captured
      // with the guard: the vault can change while the list is out, and then
      // this landing's whole basis — the list, the remembered strip, the ids —
      // is the previous vault's.
      const vault = vaultIdRef.current;
      const vaultAtStart = vaultEpoch.current;
      const key = landingKeyFor(vault, agent);
      if (landingFor.current === key) return;
      const token = ++landingToken.current;
      landingFor.current = key;
      try {
        // Read the remembered strip BEFORE the list goes out. The strip is the
        // last thing the dock wrote for this agent and vault, and a write from
        // the in-flight switch could otherwise land first and blank it. The
        // kickoff marks travel with it for the same reason.
        const stored = readStoredChatTabs(vault, agent);
        const storedIcons = readStoredSessionIcons(vault, agent);
        const listed =
          !fresh && sessionsRef.current.length
            ? sessionsRef.current
            : await loadSessions();
        // No list, no landing: leave the memory alone and let the store finish
        // the mount it already started rather than clearing the strip over a
        // hiccup.
        if (!listed) return;
        // The vault moved while the list was in flight: this landing would now
        // read the previous vault's strip and chats onto the new one.
        if (vaultAtStart !== vaultEpoch.current) return;
        // The marks are the strip's companions: hydrate them with the landing,
        // before any paint that could write the mount's empty map back over
        // them. A mark a kickoff wrote while the list was in flight is kept —
        // its chat is on screen already, even when the list has not caught up.
        iconsHydrated.current = true;
        setSessionIcons((prev) => ({ ...storedIcons, ...prev }));
        const lastSessionId = readStoredLastSessionId(vault, agent);
        const live = new Set(listed.map((s) => s.id));
        // A tab a live turn opened while the list was in flight belongs to the
        // run that is happening now. On a switch, the strip already carried is
        // the incoming agent's own cached strip.
        const openNow = cached ? cached.openTabs : openTabsRef.current;
        const landing = restoredChatTabs(stored, live, { openNow, lastSessionId });
        if (landing.closedStrip) {
          // Every tab was closed before the app quit. That is a decision about
          // the working set, so the landing is the thread's blank slate — not a
          // chat resumed over the top of it, which is what made a closed chat
          // look reopened. A pinned chat is the exception the operator made:
          // its tab is permanent, so landing on one is not reopening what they
          // closed.
          tabsHydrated.current = true;
          const pinned = visibleTabOrder(listed, openNow);
          const first = pinned[0] ?? null;
          setOpenTabs([]);
          setActiveId(first);
          if (first) {
            writeStoredLastSessionId(vault, agent, first);
            setListError(null);
            await loadMessages(first);
          } else if (allowSurface) {
            setSurface("thread");
          }
          return;
        }
        if (landing.activeId) {
          tabsHydrated.current = true;
          setOpenTabs(landing.tabs);
          setActiveId(landing.activeId);
          writeStoredLastSessionId(vault, agent, landing.activeId);
          setListError(null);
          if (allowSurface) setSurface("thread");
          // A live turn's bubbles are arriving, not yet written down: its run is
          // already on screen and must not be replaced by the stored page.
          if (!runOf(landing.activeId).messagesLoaded) await loadMessages(landing.activeId);
          return;
        }
        // Nothing remembered: the cached tab in front if the agent still has
        // it, else the chat this dock opened last, else the most recent one,
        // else the thread's blank slate.
        tabsHydrated.current = true;
        const resumeId =
          (cached?.activeId && live.has(cached.activeId) ? cached.activeId : null) ??
          (lastSessionId && live.has(lastSessionId) ? lastSessionId : null) ??
          listed[0]?.id ??
          null;
        // The chat in front is a tab, like every other landing in this dock: an
        // active chat with no square in the strip is the strip having lost it.
        // Built from the target agent's own strip rather than from
        // `openTabsRef`, which still holds the agent being left in this frame.
        const kept = (cached?.openTabs ?? []).filter((id) => live.has(id));
        setOpenTabs(
          resumeId && !kept.includes(resumeId) ? [...kept, resumeId] : kept,
        );
        setActiveId(resumeId);
        if (resumeId) {
          writeStoredLastSessionId(vault, agent, resumeId);
          setListError(null);
          if (!runOf(resumeId).messagesLoaded) await loadMessages(resumeId);
        } else if (allowSurface) {
          setSurface("thread");
        }
      } finally {
        // An older landing's cleanup must not clear the guard of a newer one:
        // a vault switch resets the guard and starts its own landing while this
        // one is still unwinding.
        if (landingToken.current === token) landingFor.current = null;
      }
    },
    [loadMessages, loadSessions, runOf, setSurface],
  );

  /** The mount landing, asked for by the dock when it opens. */
  const resumeLast = useCallback(async () => {
    if (resuming.current || activeIdRef.current) return;
    resuming.current = true;
    try {
      const agent = agentKeyRef.current;
      await landOnAgent(
        agent,
        agent ? harnessSnapshots.current.get(agent) ?? null : null,
        false,
        true,
      );
    } finally {
      resuming.current = false;
    }
  }, [landOnAgent]);

  /**
   * The vault changed: this store is a different vault's store now.
   *
   * The dock keeps per-agent tab strips, transcripts, drafts, receipts, queued
   * turns, running turns and runtime pins — and every one of them names
   * something in the vault that is no longer open. None of that may survive the
   * switch: a run that outlived it would keep writing through doors that now
   * serve the other vault, and a restored strip would put the previous vault's
   * chats on screen. So the reset comes first and it is complete — live runs
   * stopped, the epochs moved (which drops the answers already in flight), then
   * every map and guard cleared. Only after that does the new vault land on its
   * own chats, when its agent is known.
   */
  const resetForVault = useCallback(() => {
    // Stop the live turns BEFORE the store forgets them: a run left running
    // keeps streaming through the doors, and those doors serve the new vault
    // now. The old vault's chats are retired so the stopped run's last frames
    // cannot reopen one of them here; the guard lifts once the new vault's own
    // list carries the id again (a vault the operator switches back to).
    for (const run of Object.values(runsRef.current)) {
      if (run.sending && run.runId) void api().companionRunStop(run.runId);
    }
    for (const id of Object.keys(runsRef.current)) retiredSessions.current.add(id);
    for (const session of sessionsRef.current) retiredSessions.current.add(session.id);
    // The epochs move FIRST: every read already in flight (a list, a transcript,
    // a created chat, a turn's settle) drops its answer from here on.
    vaultEpoch.current += 1;
    listEpoch.current += 1;
    // The refs mirror the state synchronously, before the new vault's landing
    // reads them: a landing's `openNow` is the tabs a live turn opened while the
    // list was out, and for this landing that must be none of the vault being
    // left. React updates the refs from state on the next render; the landing's
    // first await may resolve first.
    sessionsRef.current = [];
    activeIdRef.current = null;
    openTabsRef.current = [];
    sessionIconsRef.current = {};
    runsRef.current = {};
    runtimePinsRef.current = {};
    harnessSnapshots.current.clear();
    agentOfSession.current.clear();
    closedTabs.current.clear();
    automationContexts.current.clear();
    draining.current.clear();
    pendingReadSeq.current += 1;
    setPendingDecisions(EMPTY_PENDING_DECISIONS);
    newChatInFlight.current = null;
    resuming.current = false;
    needsFreshLoadRef.current = false;
    landingFor.current = null;
    landingToken.current = 0;
    tabsHydrated.current = false;
    iconsHydrated.current = false;
    for (const url of receiptPreviews.current.values()) URL.revokeObjectURL(url);
    receiptPreviews.current.clear();
    for (const urls of attachmentPreviews.current.values()) {
      for (const url of urls) URL.revokeObjectURL(url);
    }
    attachmentPreviews.current.clear();
    setSessions([]);
    setSessionsLoaded(false);
    setListError(null);
    setActiveId(null);
    setOpenTabs([]);
    setSessionIcons({});
    setRuns({});
    setDrafts({});
    setReceipts({});
    setAttachments({});
    setQueues({});
    setRuntimePins({});
    writeStoredRuntimePins({});
    // The archived view is a way of looking at one vault's history; the new
    // vault starts on its working list.
    archivedViewRef.current = "hide";
    setArchivedViewState("hide");
    setLivePinIds([]);
  }, [setLivePinIds]);

  /** The vault this store was last keyed to; `undefined` before the first read. */
  const seenVault = useRef<string | null | undefined>(undefined);
  if (seenVault.current === undefined) seenVault.current = vaultId;
  /** Whether a real vault has ever been open in this mount. */
  const everHadVault = useRef(vaultId !== null);
  useEffect(() => {
    const previous = seenVault.current ?? null;
    if (seenVault.current === vaultId) return;
    seenVault.current = vaultId;
    // The first vault a mounted store learns about is the one it was mounted for,
    // not a switch — a harness page resolves its stubbed snapshot after mount,
    // while the app's studio only mounts once the vault exists. That first read
    // must not reset the landing the dock already began.
    const initialRead = previous === null && !everHadVault.current;
    if (vaultId) everHadVault.current = true;
    if (initialRead) return;
    resetForVault();
    // The vault was closed: the store is empty and there is nothing to land on.
    if (!vaultId) return;
    const agent = agentKeyRef.current;
    if (!agent) return;
    resuming.current = true;
    void landOnAgent(agent, null, true, false).finally(() => {
      resuming.current = false;
    });
  }, [vaultId, landOnAgent, resetForVault]);

  /**
   * The swap, when the operator changes agent.
   *
   * A chat belongs to the agent that made it, so the sessions list and the tab
   * strip follow the new agent — but nothing is erased. The agent being left
   * keeps its strip in memory and in storage, the per-session transcripts and
   * drafts stay put, and the agent being entered paints its own cached strip at
   * once and refreshes underneath. What this used to do — blank the list, clear
   * the strip, write an empty strip to storage — is what made a switch read as
   * the chat column reloading and lost the other agent's tabs for good.
   */
  useEffect(() => {
    if (!agentKey) return;
    const previous = seenHarness.current;
    if (previous === agentKey) return;
    seenHarness.current = agentKey;
    // The dock's own landing can already be in flight for this very agent:
    // `ChatSessionsProvider` mounts after the harness list arrives, so the
    // panel's resume effect runs before this effect, starts the list read, and
    // is the first paint. Bumping the epoch under it cancels that read and the
    // dock lands on nothing (the list renders, no chat opens). A landing for
    // the legacy no-agent slot is not this one — it is cancelled below and
    // replaced by this agent's landing.
    if (
      resuming.current &&
      landingFor.current === landingKeyFor(vaultIdRef.current, agentKey)
    ) {
      return;
    }
    listEpoch.current += 1;
    if (previous) {
      harnessSnapshots.current.set(previous, {
        sessions: sessionsRef.current,
        openTabs: openTabsRef.current,
        activeId: activeIdRef.current,
      });
      // The strip is written for the vault it belongs to, which is the one open
      // now: after a vault change the previous agent's strip was already stored
      // under that vault's key by the write-through effect.
      writeStoredChatTabs(
        vaultIdRef.current,
        previous,
        openTabsRef.current,
        activeIdRef.current,
      );
      // The kickoff marks follow their chats: this agent's own marks are written
      // under its key before its chats leave the screen, and the incoming agent
      // reads its own back rather than inheriting these.
      if (iconsHydrated.current) {
        writeStoredSessionIcons(
          vaultIdRef.current,
          previous,
          sessionIconsRef.current,
        );
      }
    }
    const cached = harnessSnapshots.current.get(agentKey) ?? null;
    // The incoming agent's remembered strip is read HERE, before any state is
    // written for it: the persistence effect would otherwise write this empty
    // seed under the new agent's key and the landing would read back a strip the
    // operator never closed.
    const stored = readStoredChatTabs(vaultIdRef.current, agentKey);
    const seedTabs = cached?.openTabs ?? (stored.known ? stored.tabs : []);
    const seedActive = cached?.activeId ?? stored.activeId ?? null;
    iconsHydrated.current = true;
    needsFreshLoadRef.current = true;
    setSessionIcons(readStoredSessionIcons(vaultIdRef.current, agentKey));
    setListError(null);
    setSessionsLoaded(Boolean(cached));
    setSessions(cached?.sessions ?? []);
    setOpenTabs(seedTabs);
    setActiveId(seedActive);
    // When a switch is actively repointing main (e.g. between two Hermes
    // profiles), wait for `harnessReady` before reading sessions so we never
    // race the old profile's gateway and adopt its chats under the new agent.
    if (switchingRef.current === agentKey || harnessStatus?.kind === "switching") {
      return;
    }
    resuming.current = true;
    void landOnAgent(agentKey, cached, true, false).finally(() => {
      resuming.current = false;
    });
  }, [agentKey, harnessStatus?.kind, landOnAgent]);

  /**
   * The agent that a switch entered was still coming up, so its list read could
   * not answer (or was held back until main finished repointing). Now it is
   * ready: read it, and the chats appear without error banners or stale rows.
   */
  const harnessReady =
    Boolean(agentKey) &&
    !companionSwitching &&
    harnessStatus?.kind === "ready" &&
    harnessStatus.harness === harness;
  useEffect(() => {
    if (!agentKey || !harnessReady) return;
    if (sessionsLoaded && !needsFreshLoadRef.current) return;
    void landOnAgent(
      agentKey,
      harnessSnapshots.current.get(agentKey) ?? null,
      true,
      false,
    );
  }, [agentKey, harnessReady, sessionsLoaded, landOnAgent]);

  /**
   * The "New chat" slot: a blank conversation, always in a tab of its own.
   *
   * Asking for a new chat is the gesture that keeps the one in front — a fresh
   * conversation is a second thing to work in, not a replacement for the thread
   * on screen. So this takes the same path as a middle click, `openChatInNewTab`,
   * and not the navigating `openChat` a plain row click uses. A blank chat that
   * already exists still wins: it is a "New chat" row with an empty transcript
   * and no preview, and the slot lands on the tab it already has rather than
   * minting a second empty chat beside it. An archived blank chat does not
   * count: the archived view is where it is restorable, not where it is opened.
   *
   * `excludeId` is the chat being archived when this call is the archive's
   * landing. A list read that still carries it — a stale answer, or a second
   * archive racing this one — must not hand it back as the blank to open.
   */
  const newChat = useCallback(
    async (excludeId?: string): Promise<string | null> => {
      // One blank chat at a time: every gesture asking while the first request
      // is still out shares its answer instead of minting a second blank.
      if (newChatInFlight.current) return newChatInFlight.current;
      // A blank chat is minted in whichever vault is open when the call goes out:
      // one asked for before a switch must not land in the new vault as if the
      // operator had asked for it here.
      const vaultAtStart = vaultEpoch.current;
      const work = (async (): Promise<string | null> => {
        const listed = await loadSessions();
        if (vaultAtStart !== vaultEpoch.current) return null;
        const blank = listed?.find(
          (s) => s.id !== excludeId && !s.archived && !s.preview?.trim(),
        );
        if (blank) {
          await openChatInNewTab(blank.id);
          return blank.id;
        }

        const created = await api().companionSessionCreate("");
        if (vaultAtStart !== vaultEpoch.current) return null;
        if (!created.ok) {
          if (!isCompanionSwitching(created.error)) setListError(created.error);
          return null;
        }
        const creator = agentKeyRef.current;
        if (creator) agentOfSession.current.set(created.value.id, creator);
        setSessions((prev) => [
          created.value,
          ...prev.filter((s) => s.id !== created.value.id),
        ]);
        await openChatInNewTab(created.value.id);
        return created.value.id;
      })();
      newChatInFlight.current = work;
      try {
        return await work;
      } finally {
        newChatInFlight.current = null;
      }
    },
    [loadSessions, openChatInNewTab],
  );

  /**
   * Close one chat's tab.
   *
   * When the tab closed was the one in front, the strip hands the screen to its
   * neighbour — the tab that takes its place, or the one before it when it was
   * last — and the operator keeps working. With no tab left the dock falls back
   * to `emptySurface`, which is the thread's blank slate for a plain close: the
   * working set is empty, and the next step is the New chat slot. An archive
   * passes the surface the operator was already on instead, so it can land on
   * that same blank slate rather than being thrown out of the dock.
   */
  const closeTab = useCallback(
    (
      id: string,
      emptySurface: ChatSurface = "thread",
      options?: { stopRunning?: boolean },
    ) => {
      // A pinned chat's tab is the operator's chosen permanent one: closing
      // it is what Unpin is for, and nothing may drop it behind their back.
      if (sessionsRef.current.find((s) => s.id === id)?.pinned) return;
      // A run left behind a closed tab would keep streaming into a chat nobody
      // can see, so closing one stops it — unless the agent itself archived
      // the chat mid-turn, in which case we let its closing reply finish
      // settling into the archived transcript.
      const run = runs[id] ?? EMPTY_RUN;
      if (options?.stopRunning !== false && run.sending && run.runId) {
        void api().companionRunStop(run.runId);
      }
      closedTabs.current.add(id);
      const current = openTabsRef.current;
      // The neighbour is read from the drawn order, not from `openTabs`: pinned
      // chats sit in that order without being in this state, and the tab beside
      // the one closing is a fact about the strip.
      const visible = visibleTabsNow();
      const visibleIndex = visible.indexOf(id);
      const index = current.indexOf(id);
      if (index === -1) {
        setReceiptFor(id, null);
        return;
      }
      const next = current.filter((tab) => tab !== id);
      setOpenTabs(next);
      setReceiptFor(id, null);
      if (activeIdRef.current !== id) return;
      const remaining = visible.filter((tab) => tab !== id);
      const at =
        visibleIndex === -1
          ? remaining.length - 1
          : Math.min(visibleIndex, remaining.length - 1);
      const neighbor = remaining[at] ?? null;
      if (neighbor) {
        setActiveId(neighbor);
        writeStoredLastSessionId(vaultIdRef.current, agentKeyRef.current, neighbor);
        void loadMessages(neighbor);
      } else {
        setActiveId(null);
        setSurface(emptySurface);
        clearStoredLastSessionId(vaultIdRef.current, agentKeyRef.current);
      }
    },
    [runs, loadMessages, setReceiptFor, setSurface, visibleTabsNow],
  );

  /**
   * Apply a durable session patch to local sidebar and tab-strip state.
   * Shared between operator clicks (`patchSession`) and main-initiated changes
   * (`onCompanionSessionChanged`, e.g. when the companion calls `archive_chat`).
   */
  const applySessionPatchLocally = useCallback(
    (
      id: string,
      patch: CompanionSessionPatch,
      options?: { stopRunning?: boolean },
    ) => {
      setSessions((prev) =>
        prev
          .map((s) =>
            s.id === id
              ? {
                  ...s,
                  title: typeof patch.title === "string" ? patch.title : s.title,
                  pinned: typeof patch.pinned === "boolean" ? patch.pinned : s.pinned,
                  archived:
                    typeof patch.archived === "boolean"
                      ? patch.archived
                      : s.archived,
                }
              : s,
          )
          // Archiving hides the row from the working view. The archived views
          // keep it, greyed: they exist so the chat can be found and restored.
          // Hermes keeps every message either way.
          .filter(
            (s) =>
              !(
                patch.archived === true &&
                s.id === id &&
                archivedViewRef.current === "hide"
              ),
          ),
      );
      if (patch.archived === true) {
        const wasActive = activeIdRef.current === id;
        // Read the strip and the surface before the close: this callback's own
        // state updates are not visible until the next render.
        const remaining = visibleTabsNow().filter((tab) => tab !== id);
        const landingSurface = surfaceRef.current;
        // The archived chat leaves the working set, and its tab goes with it.
        // When it was the tab in front, the strip hands the screen to the tab
        // that takes its place; a background row's archive leaves the open
        // thread exactly where it was. Either way the dock stays on the thread:
        // the history is the sidebar's, and the operator did not ask to be sent
        // there.
        closeTab(id, landingSurface, options);
        if (wasActive && remaining.length === 0 && landingSurface === "thread") {
          // The last chat in the strip was the one archived. The thread stays
          // up and opens a blank conversation: the blank slate the New chat
          // slot lands on. The archived chat is excluded from the blank search;
          // a gateway that refuses to make one leaves the thread empty, which is
          // the honest state — the New chat slot is right there in the bar.
          void newChat(id);
        }
        if (archivedViewRef.current === "only") {
          void loadSessions();
        }
      }
      if (typeof patch.pinned === "boolean") {
        // An unpin keeps the chat on screen: the pin it wore as a pinned tab
        // becomes an ordinary tab, so the operator can still see the
        // conversation they just un-pinned (and reach Rename/Archive/Delete on
        // it). A pin clears the same suppression, so a chat closed in an earlier
        // frame can still be drawn again by its pin.
        closedTabs.current.delete(id);
        if (!patch.pinned) {
          setOpenTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
        }
      }
    },
    [closeTab, loadSessions, newChat, visibleTabsNow],
  );

  /**
   * Rename, pin or archive one chat. All three are durable Hermes-side flags, so
   * the write goes back to the gateway and Hermes Desktop sees the same state.
   * The row is patched from the patch itself, never from the reply: the reply
   * carries no `preview` and no `last_active` (the list query computes those).
   */
  const patchSession = useCallback(
    async (id: string, patch: CompanionSessionPatch): Promise<boolean> => {
      const result = await api().companionSessionPatch(id, patch);
      if (!result.ok) {
        setListError(result.error);
        return false;
      }
      if (patch.archived === true) {
        // Archiving a chat is the operator's sign that the work in this thread
        // is done: move any task linked to this chat to Done unless another
        // active (unarchived) chat is still linked to that task.
        const activeChatIds = sessionsRef.current
          .filter((s) => s.id !== id && !s.archived)
          .map((s) => s.id);
        const linkedOpen = (snapshot?.map?.tasks ?? []).some(
          (t) => t.column !== "done" && t.links.chatIds?.includes(id),
        );
        if (linkedOpen && typeof api().mapApply === "function") {
          void api()
            .mapApply({
              type: "completeTasksForArchivedChat",
              chatId: id,
              activeChatIds,
            })
            .then((res) => {
              if (res.ok) void refresh();
            })
            .catch(() => undefined);
        }
      }
      applySessionPatchLocally(id, patch);
      return true;
    },
    [applySessionPatchLocally, refresh, snapshot?.map?.tasks],
  );

  /**
   * Move the tabs into the order a drag left them in.
   *
   * `openTabs` is both the working set and the order the unpinned band draws
   * in; the pinned band draws in this same order among its own pins. Giving
   * the whole drawn strip here therefore moves either band (and keeps the
   * pins in front, because the caller hands them first). Writing every visible
   * tab into `openTabs` is what remembers a dragged pin's place across a
   * restart — the persistence effect stores this array as-is.
   */
  const reorderTabs = useCallback((orderedIds: readonly string[]) => {
    const current = visibleTabOrder(sessionsRef.current, openTabsRef.current);
    if (current.length === 0) return;
    const shown = new Set(current);
    const seen = new Set<string>();
    const next: string[] = [];
    for (const id of orderedIds) {
      if (!shown.has(id) || seen.has(id)) continue;
      seen.add(id);
      next.push(id);
    }
    for (const id of current) {
      if (!seen.has(id)) next.push(id);
    }
    if (next.length === current.length && next.every((id, index) => id === current[index])) {
      return;
    }
    openTabsRef.current = next;
    setOpenTabs(next);
  }, []);

  const deleteChat = useCallback(
    async (id: string) => {
      const result = await api().companionSessionDelete(id);
      if (!result.ok) {
        setListError(result.error);
        return;
      }
      // Deleting an abandoned chat removes its link from any task without
      // marking that task Done: only archiving means completion.
      const linkedAny = (snapshot?.map?.tasks ?? []).some((t) =>
        t.links.chatIds?.includes(id),
      );
      if (linkedAny && typeof api().mapApply === "function") {
        void api()
          .mapApply({ type: "unlinkTaskChat", chatId: id })
          .then((res) => {
            if (res.ok) void refresh();
          })
          .catch(() => undefined);
      }
      closedTabs.current.add(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setOpenTabs((prev) => prev.filter((tab) => tab !== id));
      setRuns((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setDrafts((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      automationContexts.current.delete(id);
      // The chat is gone from Hermes everywhere, so its mark goes with it: a
      // deleted id must not come back wearing an icon if a later list read ever
      // carried the same id again.
      setSessionIcons((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setRuntimePins((prev) => {
        if (!(id in prev)) return prev;
        const pins = { ...prev };
        delete pins[id];
        writeStoredRuntimePins(pins);
        return pins;
      });
      if (activeIdRef.current === id) {
        // The same neighbour rule as closing a tab: the next one to its right in
        // the drawn strip, else the last one left. Pinned chats count — they are
        // tabs — so deleting the chat in front never empties a strip that still
        // has a square in it.
        const visible = visibleTabsNow();
        const at = visible.indexOf(id);
        const remaining = visible.filter((tab) => tab !== id);
        const neighbor =
          remaining[at === -1 ? remaining.length - 1 : Math.min(at, remaining.length - 1)] ??
          null;
        setActiveId(neighbor);
        if (neighbor) {
          writeStoredLastSessionId(vaultIdRef.current, agentKeyRef.current, neighbor);
          // A pinned chat may be the neighbour without ever having been opened
          // this run (it is a tab because of the pin), so its transcript has to
          // be read here the way closing a tab reads its neighbour's.
          if (!(runs[neighbor] ?? EMPTY_RUN).messagesLoaded) void loadMessages(neighbor);
        } else {
          setSurface("thread");
          clearStoredLastSessionId(vaultIdRef.current, agentKeyRef.current);
        }
      }
      setReceiptFor(id, null);
    },
    [loadMessages, refresh, runs, setReceiptFor, snapshot?.map?.tasks, visibleTabsNow],
  );

  const setAutomationContext = useCallback((id: string, context: string) => {
    if (context.trim()) automationContexts.current.set(id, context);
    else automationContexts.current.delete(id);
  }, []);

  /**
   * One turn: the operator's text, the vault context, and — when the composer's
   * pills carry a pick — the model and thinking level that turn runs under.
   *
   * The user's bubble is appended to *that chat's* run before the request goes
   * out, so a chat that is switched away from still shows what was asked when
   * the operator comes back.
   */
  /**
   * A turn that never got its stream. The transport failing is not the same as
   * the agent finishing: the turn reads as failed and says so, rather than
   * settling as a completed turn with no reply and a red box underneath.
   */
  const failTurn = useCallback(
    (id: string, message: string) => {
      updateRun(id, (current) => {
        const live = liveTurnOf(current);
        const turns = live
          ? replaceTurn(
              current.turns,
              live.turnId,
              applyTurnEvent(live, { type: "error", message }, capabilitiesRef.current),
            )
          : current.turns;
        return { ...current, turns, error: message };
      });
    },
    [updateRun],
  );

  /**
   * The phone's waiting drafts, as of the last read. The turn carries them, so
   * the companion can post one after the operator confirms it in chat.
   *
   * Kept in a ref rather than read at send time: `sendMessage` runs inside the
   * composer's key handler, and awaiting a read there would delay the stream
   * call past the gesture's own turn.
   */
  const phoneDraftsRef = useRef<Array<{ clientId: string; text: string; captureDate: string }>>([]);
  useEffect(() => {
    if (!phoneBridge()) return;
    let live = true;
    const refresh = () => {
      void readPhoneQueue().then((drafts) => {
        if (!live) return;
        phoneDraftsRef.current = drafts.map((draft) => ({
          clientId: draft.clientId,
          text: draft.text,
          captureDate: draft.captureDate,
        }));
      });
    };
    refresh();
    const off = onPhoneQueueChanged(refresh);
    return () => {
      live = false;
      off();
    };
  }, []);

  const sendMessageRef = useRef<(id: string, text: string) => Promise<void>>(async () => {});
  const settleTurnRef = useRef<(id: string) => void>(() => {});
  const sendMessage = useCallback(
    async (id: string, text: string): Promise<void> => {
      const content = text.trim();
      const attached = attachments[id] ?? [];
      const receipt = receipts[id] ?? null;
      if ((!content && attached.length === 0 && !receipt) || !id) return;
      const run = runs[id] ?? EMPTY_RUN;
      if (run.sending) return;
      // The agent whose store this turn's chat lives in, as of the send. The turn
      // is not cancelled by a switch (it is already running in that agent), but
      // its settle must not write the old agent's list over the new one's.
      const turnEpoch = listEpoch.current;
      // The same for the vault: a vault switch clears the store this turn was
      // opened in, so its settle must not put a run back for a chat the new
      // vault does not have.
      const turnVault = vaultEpoch.current;

      const page = pageContext.on ? readPageContext(pageContext.route) : null;
      const automationContext = automationContexts.current.get(id);
      const pick = runtimePinsRef.current[id] ?? {};

      const sentAt = Date.now();
      // What the turn carried as pictures, named the way main stored them: the
      // receipt first, then the image attachments, in the composer's order. The
      // bubble reads those bytes back through the read door — the composer's
      // preview URLs stay the composer's, and it keeps revoking them on its own
      // schedule.
      const sentImages = [
        ...(receipt ? [{ name: receipt.name, ref: receipt.relPath }] : []),
        ...attached.flatMap((item) =>
          item.kind === "image" && item.relPath
            ? [{ name: item.name, ref: item.relPath }]
            : [],
        ),
      ];
      // The turn is opened here, with the operator's own words in it, so the
      // bubble is visible before the first frame lands and a chat switched away
      // from still shows what was asked. `run.started` adopts this turn and gives
      // it the harness's run id.
      const turn = openTurn({
        sessionId: id,
        ...(harnessRef.current ? { harness: harnessRef.current } : {}),
        at: sentAt,
        user: {
          text: content,
          at: sentAt,
          ...(receipt ? { receipt: { name: receipt.name, size: receipt.size } } : {}),
          ...(sentImages.length > 0 ? { images: sentImages } : {}),
        },
      });
      updateRun(id, (current) => ({
        ...current,
        // A newer turn folds any turn the app had closed on its own guess: the
        // guess is done, and the work log it kept visible can fold now.
        turns: [
          ...current.turns.map((row) =>
            row.provisional ? { ...row, provisional: false } : row,
          ),
          turn,
        ],
        liveTurnId: turn.turnId,
        sending: true,
        error: null,
        runId: null,
        approval: null,
      }));
      setReceiptFor(id, null);
      setAttachmentsFor(id, []);
      setSessions((prev) =>
        prev
          .map((s) => {
            if (s.id !== id) return s;
            const preview = content || receipt?.name || attached[0]?.name || "";
            return {
              ...s,
              preview: s.preview?.trim() ? s.preview : preview,
              lastActive: Date.now() / 1000,
            };
          })
          .sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0)),
      );

      // Whether this turn ended without a clean completion. A failed or lost
      // stream can still have left the answer on the companion's side, so the
      // finally below reads the transcript back when this is true.
      let failed = false;
      // Set by a transport whose terminal event is already on its way when the
      // call answers (a chat continued from another surface). Its frames and
      // this call's reply travel different channels and can arrive in either
      // order, so the safety-net settle below must not close the turn before
      // its terminal frame lands — that is what split a fast turn into "your
      // message" and "the answer" as two bubbles.
      let settlesOnStream = false;
      try {
        // The phone's queue rides every turn that has one: the companion is told
        // what the operator queued and that a draft is not a transaction. It is
        // read into a ref by the subscription below, never awaited here: this
        // function is entered from the composer's own key handler, and an await
        // before the stream call moves the send past the gesture that caused it.
        const phoneDrafts = phoneDraftsRef.current;
        const result = await api().companionChatStream({
          sessionId: id,
          input: content,
          instructionsContext: {
            domainName: activeDomain?.meta.name ?? null,
            domainSlug: activeDomain?.slug ?? null,
            viewingBoard: boardSlug,
            viewingBoardLocked: boardLocked,
            ...(contextCardsRef.current.length > 0
              ? { focusedCards: contextCardsRef.current.map(focusedCardOf) }
              : {}),
            ...(page ? { pageContext: page } : {}),
            ...(phoneDrafts.length > 0
              ? {
                  phoneDrafts: phoneDrafts.slice(0, 10).map((phoneDraft) => ({
                    clientId: phoneDraft.clientId,
                    text: phoneDraft.text,
                    captureDate: phoneDraft.captureDate,
                  })),
                }
              : {}),
            ...(automationContext ? { automationContext } : {}),
            // The interview's state rides every turn while it is unfinished:
            // the companion offers it, continues it and revises the proposal
            // from here, and knows when a card is already in front of the
            // operator. Absent once complete, so no later turn re-offers a
            // finished interview.
            onboarding:
              snapshot?.onboarding &&
              snapshot.onboarding.status !== "completed"
                ? {
                    status: snapshot.onboarding.status,
                    proposalPending: snapshot.onboardingProposal !== null,
                  }
                : null,
            aboutMe: snapshot?.map?.aboutMe ?? "",
            locked: false,
            vaultOpen: Boolean(snapshot),
            // The companion saves a picture into the vault before naming it in a
            // reply, so it has to be told where the vault is on every turn.
            ...(snapshot ? { vaultRoot: snapshot.rootPath } : {}),
          },
          runtime: pick,
          receiptRelPath: receipt?.relPath ?? null,
          attachments: attached.map(({ id, kind, name, mime, size }) => ({
            id,
            kind,
            name,
            mime,
            size,
          })),
        });
        if ("ok" in result && result.ok === false) {
          failed = true;
          if (turnVault === vaultEpoch.current) failTurn(id, result.error);
        } else if (
          "ok" in result &&
          result.ok === true &&
          "settlesOnStream" in result &&
          result.settlesOnStream === true
        ) {
          settlesOnStream = true;
        }
      } catch (err) {
        failed = true;
        if (turnVault === vaultEpoch.current) {
          failTurn(id, err instanceof Error ? err.message : "Failed to reach Hermes");
        }
      } finally {
        // The vault moved while this turn's transport was out: the store it
        // painted into is gone (the vault reset cleared it), and every write in
        // this block — the settle, the repair read, the refresh, the list —
        // belongs to the other vault. The turn was stopped by the reset.
        if (turnVault !== vaultEpoch.current) return;
        // THE TURN IS SETTLED FIRST, BEFORE ANYTHING THAT CAN WAIT.
        //
        // `sending` is the composer's lock and the rail's dot. The stream's
        // terminal frame normally clears it, but a transport that settles
        // without one (the gateway wedged mid-turn, the connection was cut) has
        // nobody else to do it. Settling it after the list read below is what
        // used to leave a finished turn pulsing as running for as long as the
        // read took — and forever, when the read waited on a companion that was
        // not answering. The refresh is a nicety; the settle is the promise.
        //
        // Except where the transport told us its own terminal frame is already
        // in flight: settling then would race that frame and split one turn into
        // two. Those turns are settled by their terminal event instead.
        if (!settlesOnStream) settleTurnRef.current(id);
        if (failed) {
          // Repair what the operator can see: a turn that failed its transport
          // may still have written its reply down. The forced read is skipped
          // by the provider when a queued message has already opened the next
          // turn in this chat.
          void loadMessages(id, true);
        }
        void refresh();
        // The list this turn's chat lives in is only re-read if the operator is
        // still on that agent. After a switch the new agent's own list is the
        // one on screen, and writing this answer over it would hand the new
        // agent's rail the old agent's chats. A read that fails is not an error
        // to paint here: the turn is settled, and the rail keeps its rows.
        try {
          if (turnEpoch === listEpoch.current) {
            const listed = await api().companionSessionsList();
            if (listed.ok && turnEpoch === listEpoch.current) {
              const owner = agentKeyRef.current;
              if (owner) {
                for (const session of listed.value) {
                  agentOfSession.current.set(session.id, owner);
                }
              }
              setSessions(listed.value);
            }
          }
        } catch {
          // The rail keeps the rows it already has.
        }
      }
    },
    [
      activeDomain,
      boardLocked,
      boardSlug,
      pageContext,
      attachments,
      failTurn,
      receipts,
      loadMessages,
      refresh,
      setAttachmentsFor,
      setReceiptFor,
      snapshot,
      updateRun,
      runs,
    ],
  );

  /**
   * Inject guidance into the turn that is already running.
   *
   * A steer is not another turn: the gateway folds the text into the live run,
   * so the reply continues in the same bubble stream. The bubble is still
   * recorded locally because the operator must see what they changed the agent's
   * course with.
   */
  const steerMessage = useCallback(
    async (id: string, text: string): Promise<boolean> => {
      const content = text.trim();
      if (!content || !id) return false;
      const run = runs[id] ?? EMPTY_RUN;
      if (!run.sending || !run.runId) {
        updateRun(id, (current) => ({
          ...current,
          error: "There is no live turn to steer",
        }));
        return false;
      }
      try {
        const result = await api().companionRunSteer(run.runId, content);
        if (!result.ok) {
          updateRun(id, (current) => ({ ...current, error: result.error }));
          return false;
        }
        updateRun(id, (current) => {
          const live = liveTurnOf(current);
          if (!live) return current;
          return {
            ...current,
            turns: replaceTurn(current.turns, live.turnId, {
              ...live,
              steers: [
                ...(live.steers ?? []),
                { text: content, at: Date.now(), steer: true },
              ],
            }),
          };
        });
        return true;
      } catch (err) {
        updateRun(id, (current) => ({
          ...current,
          error: err instanceof Error ? err.message : "Failed to steer Hermes",
        }));
        return false;
      }
    },
    [runs, updateRun],
  );

  const queuedMessages = useCallback(
    (id: string | null | undefined) => (id ? queues[id] ?? [] : []),
    [queues],
  );

  const queueMessage = useCallback((id: string, text: string) => {
    const content = text.trim();
    if (!id || !content) return;
    const queued: QueuedMessage = { id: nextId(), text: content, at: Date.now() };
    setQueues((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), queued] }));
    // Accepted means written down. The receipt goes to the vault before the
    // harness ever sees the prompt, so a reload puts it back in the queue instead
    // of losing it, and replaying the same id cannot run it twice.
    void Promise.resolve()
      .then(() => api().sessionJournalQueue(id, { id: queued.id, text: content }))
      .catch(() => undefined);
  }, []);

  const removeQueued = useCallback((id: string, queuedId: string) => {
    setQueues((prev) => {
      const current = prev[id];
      if (!current) return prev;
      const next = current.filter((queued) => queued.id !== queuedId);
      if (next.length === current.length) return prev;
      // A deleted prompt must stay deleted across a reload, so the receipt is
      // closed rather than simply forgotten.
      void Promise.resolve()
        .then(() => api().sessionJournalQueueState(id, queuedId, "deleted"))
        .catch(() => undefined);
      return { ...prev, [id]: next };
    });
  }, []);

  /**
   * Send the head of one chat's queue, but only when that chat is idle.
   *
   * The head is removed before the request goes out. A failed turn keeps the
   * operator's text rather than silently losing it: it is put back at the front
   * of the queue, and the next settled turn tries it again.
   *
   * A drain in flight claims its head by id, so a second settle frame cannot
   * send the same entry twice, and the chat is marked busy before the turn
   * starts so a third settle cannot overtake it.
   */
  const drainQueue = useCallback(
    async (id: string): Promise<void> => {
      // Queued text belongs to the chat that queued it, and a chat belongs to the
      // agent that made it. Switching agent must not hand the old agent's queued
      // turn to the new one's channel.
      if (!ownsSession(id)) return;
      // The chat belonged to the vault that was open when it was queued. Its
      // queue was cleared by the vault reset; this closes the window in which a
      // settle frame from the stopped run could still ask for a drain.
      if (
        retiredSessions.current.has(id) &&
        !sessionsRef.current.some((session) => session.id === id)
      ) {
        return;
      }
      if (draining.current.has(id)) return;
      // A turn that is still sending owns the composer: the queue waits for its
      // terminal frame rather than racing it.
      if ((runs[id] ?? EMPTY_RUN).sending) return;
      const head = queues[id]?.[0];
      if (!head) return;
      draining.current.add(id);
      setQueues((prev) => {
        const current = prev[id];
        if (!current || current[0]?.id !== head.id) return prev;
        return { ...prev, [id]: current.slice(1) };
      });
      try {
        // Handed to the harness: the receipt moves to `started` first, so a crash
        // at this exact moment cannot re-queue a prompt that already went out.
        void Promise.resolve()
          .then(() => api().sessionJournalQueueState(id, head.id, "started"))
          .catch(() => undefined);
        await sendMessageRef.current(id, head.text);
        void Promise.resolve()
          .then(() => api().sessionJournalQueueState(id, head.id, "done"))
          .catch(() => undefined);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to send queued message";
        updateRun(id, (current) => ({ ...current, error: message }));
        setQueues((prev) => {
          const current = prev[id] ?? [];
          if (current.some((queued) => queued.id === head.id)) return prev;
          return { ...prev, [id]: [head, ...current] };
        });
      } finally {
        draining.current.delete(id);
      }
    },
    [queues, runs, updateRun, ownsSession],
  );

  // The drain and the turn reach each other through refs, so neither callback's
  // initializer has to name the other.
  sendMessageRef.current = sendMessage;

  /**
   * Drain a queue once a turn has settled.
   *
   * The terminal stream frame normally does this. This fallback covers a turn
   * whose transport ended without a terminal frame: the composer was reopened,
   * so the queue must not sit there until the next unrelated frame arrives.
   */
  const settleTurn = useCallback(
    (id: string) => {
      updateRun(id, (current) => {
        if (!current.sending && !current.liveTurnId) return current;
        const live = liveTurnOf(current);
        // The transport closed without a terminal frame. The renderer cannot
        // know why, so it closes the turn it opened rather than leaving a
        // spinner forever; a terminal frame that arrives after this one still
        // says what actually happened (the reducer lets it correct the status).
        const turns =
          live && live.status === "running"
            ? replaceTurn(current.turns, live.turnId, settleProvisionally(live))
            : current.turns;
        return {
          ...current,
          turns,
          liveTurnId: null,
          sending: false,
          runId: null,
        };
      });
      void drainQueue(id);
    },
    [drainQueue, updateRun],
  );

  settleTurnRef.current = settleTurn;

  /**
   * Write each settled turn to the vault, once.
   *
   * This is the write half of the journal. The dock already reduces stream frames
   * into a `TurnRecord`, and `turnJournalRecord` turns that same record into the
   * line — so what is drawn and what is saved cannot drift apart.
   *
   * It runs on `runs` and does its own bookkeeping rather than hooking one settle
   * path, because a turn can settle twice: the transport closes and the app closes
   * it, then the terminal frame corrects it. A correction has a new signature, so
   * it is written again and the reader keeps the last line per turn id.
   *
   * A chat whose journal is `unavailable` is skipped: appending to a file nobody
   * can read would only bury the damage deeper.
   */
  useEffect(() => {
    for (const [id, run] of Object.entries(runs)) {
      if (run.journal === "unavailable") continue;
      for (const turn of run.turns) {
        if (!turn.settled) continue;
        const key = journalKey(id, turn);
        const signature = turnSignature(turn);
        if (journaled.current.get(key) === signature) continue;
        const record = turnJournalRecord(turn);
        if (!record) continue;
        // Marked before the write: a refusal must not become a retry loop on every
        // render. The operator sees the refusal instead (item: the status line).
        journaled.current.set(key, signature);
        void Promise.resolve()
          .then(() => api().sessionJournalAppend(id, record))
          .then((result) => {
            if (!result || result.ok) return;
            updateRun(id, (current) =>
              current.journalSaveError === result.error
                ? current
                : { ...current, journalSaveError: result.error },
            );
          })
          .catch(() => undefined);
      }
    }
  }, [runs, updateRun]);

  const stopRun = useCallback(async (id: string) => {
    const run = runs[id] ?? EMPTY_RUN;
    if (!run.runId) return;
    const result = await api().companionRunStop(run.runId);
    if (!result.ok) updateRun(id, (current) => ({ ...current, error: result.error }));
  }, [runs, updateRun]);

  const approve = useCallback(
    (id: string, runId: string, requestId: string, allow: boolean) => {
      void api().companionApproval({ runId, requestId, allow });
      updateRun(id, (current) =>
        current.approval?.requestId === requestId
          ? { ...current, approval: null }
          : current,
      );
    },
    [updateRun],
  );

  const dismissError = useCallback(
    (id?: string | null) => {
      setListError(null);
      const target = id ?? activeIdRef.current;
      if (target) updateRun(target, (current) => ({ ...current, error: null }));
    },
    [updateRun],
  );

  const reportError = useCallback((message: string | null) => setListError(message), []);

  const setErrorFor = useCallback(
    (id: string, message: string | null) => {
      updateRun(id, (current) =>
        current.error === message ? current : { ...current, error: message },
      );
    },
    [updateRun],
  );

  const setTurnFoldOpen = useCallback(
    (id: string, turnId: string, open: boolean) => {
      updateRun(id, (current) => {
        const turn = current.turns.find((row) => row.turnId === turnId);
        if (!turn || turn.foldOpen === open) return current;
        return {
          ...current,
          turns: replaceTurn(current.turns, turnId, { ...turn, foldOpen: open }),
        };
      });
    },
    [updateRun],
  );

  /* ——— the stream's fold and its delta buffer ——————————————————————
   *
   * `foldEvent` is the one place a non-`run.started` frame is applied, so the
   * buffered and the immediate paths cannot drift apart: a delta flushed from
   * the buffer goes through exactly the code a delta that arrived alone did.
   */
  const foldEvent = useCallback(
    (id: string, evt: ChatStreamEvent) => {
      updateRun(id, (current) => {
        const live = liveTurnOf(current);
        const terminal =
          evt.type === "run.completed" ||
          evt.type === "run.stopped" ||
          evt.type === "run.incomplete" ||
          evt.type === "error";
        // A terminal or an app note can trail the turn's own end through IPC, so
        // when nothing is live it still lands on the newest turn instead of
        // opening a phantom one. Content without a send is the one case where a
        // turn has to be created: the frame is evidence something ran.
        const appNote =
          evt.type === "decisions.filed" || evt.type === "decisions.problem";
        let target: TurnRecord | null = live;
        let turns = current.turns;
        if (!target && (terminal || appNote)) target = lastTurnOf(current);
        if (!target) {
          const opened = openTurn({
            sessionId: id,
            ...(harnessRef.current ? { harness: harnessRef.current } : {}),
          });
          turns = [...turns, opened];
          target = opened;
        }
        const next = applyTurnEvent(target, evt, capabilitiesRef.current);
        if (next === target) return current;
        return { ...current, turns: replaceTurn(turns, target.turnId, next) };
      });
    },
    [updateRun],
  );

  /** Deltas waiting for the next frame, by session. */
  const deltaFrames = useRef(new Map<string, ChatStreamEvent[]>());
  const deltaFrameHandle = useRef<number | null>(null);
  const deltaTimerHandle = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Fold everything buffered, then clear the buffer.
   *
   * Called by the frame, by the backstop timer, and by every non-delta frame —
   * the last of those is what makes the stream lossless: a terminal can never be
   * applied before the text that came with it.
   */
  const flushDeltas = useCallback(() => {
    if (deltaFrameHandle.current !== null) {
      cancelAnimationFrame(deltaFrameHandle.current);
      deltaFrameHandle.current = null;
    }
    if (deltaTimerHandle.current !== null) {
      clearTimeout(deltaTimerHandle.current);
      deltaTimerHandle.current = null;
    }
    if (deltaFrames.current.size === 0) return;
    const drained = [...deltaFrames.current.entries()];
    deltaFrames.current.clear();
    for (const [id, events] of drained) {
      for (const evt of events) foldEvent(id, evt);
    }
  }, [foldEvent]);

  /**
   * One flush per animation frame, with a timer backstop.
   *
   * The frame is the natural boundary — it is the rate the screen can show. The
   * timer exists because a hidden or background window is throttled to the point
   * where `requestAnimationFrame` may not fire at all, and a chat whose text
   * waited for a frame that never came would look stalled. Fifty milliseconds is
   * still a fifth of the commit rate a per-token stream would have produced.
   */
  const scheduleDeltaFlush = useCallback(() => {
    if (deltaFrameHandle.current !== null || deltaTimerHandle.current !== null) return;
    deltaFrameHandle.current = requestAnimationFrame(() => {
      deltaFrameHandle.current = null;
      flushDeltas();
    });
    deltaTimerHandle.current = setTimeout(() => {
      deltaTimerHandle.current = null;
      flushDeltas();
    }, 50);
  }, [flushDeltas]);

  /* ——— the stream ————————————————————————————————————————————————
   *
   * Installed once, for the provider's whole life, and routed by the frame's
   * session id. This is the piece that makes parallel chats work: a delta for a
   * chat the operator is not looking at lands in that chat's run anyway, and
   * the tab strip grows a tab for a turn nobody opened (a scheduled automation,
   * for instance) so it can be found when it finishes.
   */
  useEffect(() => {
    const off = api().onCompanionStream((frame: CompanionStreamFrame) => {
      const { sessionId: id, event: evt } = frame;
      if (!id) return;
      // A frame for a chat the previous vault owned. Stopping a run is not
      // instantaneous, so its last frames still arrive after the reset; they
      // must not grow a run or a tab in this vault. Once the new list carries
      // the id — the operator switched back to the vault it belongs to — the
      // frame is that vault's own and lands normally.
      if (
        retiredSessions.current.has(id) &&
        !sessionsRef.current.some((session) => session.id === id)
      ) {
        return;
      }
      const isActive = () => activeIdRef.current === id;
      // A frame for a chat belonging to the agent the operator has switched
      // away from still lands in that chat's run — the turn is not cancelled by
      // looking elsewhere — but it must not grow a tab in the strip of the agent
      // now in front, nor clear a closed-tab mark there.
      const onThisAgent = ownsSession(id);

      if (evt.type === "run.started") {
        // A turn boundary sees everything that streamed before it.
        flushDeltas();
        // A new turn is a new reason to show the chat: a tab the operator closed
        // after the last run belongs to that run, not to this one. (The marks
        // exist only to keep the frames still on the wire from resurrecting it.)
        if (onThisAgent) {
          closedTabs.current.delete(id);
          ensureTab(id);
        }
        const runId = evt.runId || null;
        updateRun(id, (current) => {
          const pending = liveTurnOf(current);
          if (pending) {
            // Adopt the turn `sendMessage` opened: the harness has now named the
            // run and owns its identity. The user text is already in it.
            const adopted: TurnRecord = {
              ...pending,
              turnId: runId ?? pending.turnId,
              ...(runId ? { runId } : {}),
            };
            return {
              ...current,
              turns: replaceTurn(current.turns, pending.turnId, adopted),
              liveTurnId: adopted.turnId,
              runId,
              sending: true,
              error: null,
              approval: null,
            };
          }
          // A turn nobody here typed: a scheduled automation. It has no user
          // text, so its timeline starts with the work log.
          const opened = openTurn({
            sessionId: id,
            ...(runId ? { turnId: runId } : {}),
            ...(harnessRef.current ? { harness: harnessRef.current } : {}),
          });
          return {
            ...current,
            turns: [...current.turns, opened],
            liveTurnId: opened.turnId,
            runId,
            sending: true,
            error: null,
            approval: null,
          };
        });
        if (isActive()) setLivePinIds(contextCardsRef.current.map((card) => card.pin.id));
        return;
      }
      if (evt.type === "approval.request") {
        flushDeltas();
        updateRun(id, (current) => ({
          ...current,
          approval: {
            runId: evt.runId,
            requestId: evt.requestId,
            summary: evt.summary,
          },
        }));
        return;
      }

      const terminal =
        evt.type === "run.completed" ||
        evt.type === "run.stopped" ||
        evt.type === "run.incomplete" ||
        evt.type === "error";

      /*
       * The token stream is coalesced before it reaches state.
       *
       * A model streams a delta per token — dozens a second, each one a frame
       * through the bridge and a React commit for the whole dock. The text of a
       * delta is only ever APPENDED, so nothing is lost by holding a few of them
       * for one frame and folding them together: the turn's own answer string
       * ends up identical, character for character.
       *
       * The ordering rule is the one that matters: a non-delta frame is applied
       * only after the buffered deltas have been applied, so `assistant.final`
       * still wins over the partial it replaces and a terminal still sees the
       * text that preceded it.
       */
      if (evt.type === "assistant.delta" || evt.type === "reasoning.delta") {
        const buffered = deltaFrames.current.get(id);
        if (buffered) buffered.push(evt);
        else deltaFrames.current.set(id, [evt]);
        scheduleDeltaFlush();
        return;
      }

      // Anything that is not a delta is applied in order, after the deltas.
      flushDeltas();
      foldEvent(id, evt);
      if (evt.type === "decisions.filed") {
        // A turn just filed Decisions; the journal line is not the only
        // record, and the live turn's ids are in memory already. Ask the vault
        // for the pending index at the same moment so the count makes the
        // filing visible before the settle effect writes the journal line.
        refreshPendingDecisions();
        return;
      }

      if (!terminal) return;
      closedTabs.current.delete(id);
      if (isActive()) setLivePinIds([]);
      updateRun(id, (current) => {
        const live = liveTurnOf(current);
        const error =
          evt.type === "error" ? evt.message : current.error;
        return {
          ...current,
          sending: false,
          runId: null,
          // Only the turn that was live stops being live; a late terminal for a
          // previous run must not steal the marker from a newer one.
          liveTurnId:
            live && current.liveTurnId === live.turnId ? null : current.liveTurnId,
          error,
        };
      });
      if (evt.type === "run.completed") void refresh();
      void drainQueue(id);
    });
    return () => {
      off();
      // Nothing buffered here belongs to a later mount (or a later vault), and a
      // scheduled frame or backstop timer would otherwise fire against a provider
      // that is gone — committing deltas into state that has been unmounted, or
      // (worse) draining a queue for a vault nobody is looking at any more.
      deltaFrames.current.clear();
      if (deltaFrameHandle.current !== null) {
        cancelAnimationFrame(deltaFrameHandle.current);
        deltaFrameHandle.current = null;
      }
      if (deltaTimerHandle.current !== null) {
        clearTimeout(deltaTimerHandle.current);
        deltaTimerHandle.current = null;
      }
    };
  }, [drainQueue, ensureTab, flushDeltas, foldEvent, ownsSession, refresh, refreshPendingDecisions, scheduleDeltaFlush, setLivePinIds, updateRun]);

  /**
   * The dock's landing is the provider's to arrange: the sidebar lists chats
   * from the first paint, but which chat the dock opens is still the last one
   * the operator left.
   */
  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  /**
   * Remember the strip for the agent in front, for the next run.
   *
   * Written here rather than from each gesture so every path that changes the
   * strip is covered — opening, navigating, splitting, closing, deleting,
   * archiving, a run opening a tab of its own. The pair is written together: an
   * active id naming a tab the strip does not carry is not a memory to restore,
   * it is a landing into nothing. Held off until the first landing has read the
   * profile (`tabsHydrated`), because the mount before it has no tabs yet. The
   * key carries the agent, so the strip a switch leaves behind is written by the
   * switch itself (before this store moves on) and never overwrites the other
   * agent's.
   */
  useEffect(() => {
    if (!tabsHydrated.current) return;
    // A landing is still deciding what this agent's strip is. Writing the seed
    // it started from would persist an empty strip over the memory it is about
    // to restore (and a mid-landing tab would be written under a strip the
    // landing is about to replace).
    if (landingFor.current || needsFreshLoadRef.current) return;
    writeStoredChatTabs(vaultIdRef.current, agentKeyRef.current, openTabs, activeId);
    if (activeId) writeStoredLastSessionId(vaultIdRef.current, agentKeyRef.current, activeId);
  }, [openTabs, activeId]);

  /**
   * Remember the kickoff marks beside the strip, under the same vault and agent
   * key. Held off until the landing has read the profile for the same reason the
   * strip is: the mount before it has no marks, and writing that empty map would
   * erase the icons of the chats the landing is about to restore.
   */
  useEffect(() => {
    if (!iconsHydrated.current) return;
    if (landingFor.current || needsFreshLoadRef.current) return;
    writeStoredSessionIcons(vaultIdRef.current, agentKeyRef.current, sessionIcons);
  }, [sessionIcons]);

  useEffect(() => {
    // A scheduled automation writes its run to the vault and fires the shelf's
    // change event; re-reading the list picks up the chat it started.
    const reload = () => void loadSessions();
    window.addEventListener(AUTOMATIONS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(AUTOMATIONS_CHANGED_EVENT, reload);
  }, [loadSessions]);

  useEffect(() => {
    const bridge = api();
    if (typeof bridge.onCompanionSessionChanged !== "function") return undefined;
    return bridge.onCompanionSessionChanged(({ id, patch }) => {
      applySessionPatchLocally(id, patch, { stopRunning: false });
      if (patch.archived === true) void refresh();
    });
  }, [applySessionPatchLocally, refresh]);

  useEffect(() => {
    return () => {
      for (const url of receiptPreviews.current.values()) URL.revokeObjectURL(url);
      receiptPreviews.current.clear();
      for (const urls of attachmentPreviews.current.values()) {
        for (const url of urls) URL.revokeObjectURL(url);
      }
      attachmentPreviews.current.clear();
    };
  }, []);

  // The dock handed this chat to the companion with material the operator never
  // typed (an automation's page). Bind it before the first turn is sent.
  useEffect(() => {
    if (!activeId || !requestedAutomationContext?.trim()) return;
    automationContexts.current.set(activeId, requestedAutomationContext);
  }, [activeId, requestedAutomationContext]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) ?? null,
    [sessions, activeId],
  );

  const value = useMemo<ChatSessionsContextValue>(
    () => ({
      sessions,
      sessionsLoaded,
      listError,
      activeId,
      openTabs,
      tabIds,
      pinnedTabIds,
      activeSession,
      sessionIcons,
      markSessionIcon,
      runOf,
      updateRun,
      pendingDecisionCountOf,
      receiptOf,
      setReceiptFor,
      attachmentsOf,
      setAttachmentsFor,
      addAttachmentFor,
      removeAttachmentFor,
      promoteAttachmentFor,
      runtimePins,
      updateRuntimePick,
      setSessionModel,
      archivedView,
      setArchivedView,
      loadSessions,
      openChat,
      openChatInNewTab,
      resumeLast,
      resumeChat,
      newChat,
      closeTab,
      reorderTabs,
      patchSession,
      deleteChat,
      sendMessage,
      steerMessage,
      queueMessage,
      queuedMessages,
      removeQueued,
      drainQueue,
      stopRun,
      approve,
      dismissError,
      reportError,
      setErrorFor,
      setTurnFoldOpen,
      setAutomationContext,
    }),
    [
      approve,
      addAttachmentFor,
      attachmentsOf,
      activeId,
      activeSession,
      closeTab,
      deleteChat,
      dismissError,
      drainQueue,
      draftOf,
      reportError,
      listError,
      loadSessions,
      queueMessage,
      queuedMessages,
      newChat,
      openChat,
      openChatInNewTab,
      openTabs,
      reorderTabs,
      pendingDecisionCountOf,
      pinnedTabIds,
      tabIds,
      sessionIcons,
      markSessionIcon,
      patchSession,
      receiptOf,
      resumeLast,
      resumeChat,
      runOf,
      runtimePins,
      sendMessage,
      sessions,
      sessionsLoaded,
      setArchivedView,
      archivedView,
      setAutomationContext,
      setDraftFor,
      reportError,
      removeAttachmentFor,
      promoteAttachmentFor,
      removeQueued,
      setErrorFor,
      setAttachmentsFor,
      setReceiptFor,
      setTurnFoldOpen,
      steerMessage,
      stopRun,
      updateRun,
      updateRuntimePick,
      setSessionModel,
    ],
  );

  const draftsValue = useMemo<ChatDraftsContextValue>(
    () => ({ draftOf, setDraftFor }),
    [draftOf, setDraftFor],
  );

  return (
    <ChatSessionsContext.Provider value={value}>
      <ChatDraftsContext.Provider value={draftsValue}>
        {children}
      </ChatDraftsContext.Provider>
    </ChatSessionsContext.Provider>
  );
}

export function useChatSessions(): ChatSessionsContextValue {
  const ctx = useContext(ChatSessionsContext);
  if (!ctx) {
    throw new Error("useChatSessions must be used within ChatSessionsProvider");
  }
  return ctx;
}

/**
 * One chat's composer text, and the way to change it.
 *
 * A composer subscribes to exactly this: its own draft and its own setter. That
 * is the whole point of the split — a keystroke updates this one subscriber.
 */
export function useChatDraft(sessionId: string | null | undefined): {
  draft: string;
  setDraft: (text: string) => void;
} {
  const ctx = useContext(ChatDraftsContext);
  if (!ctx) {
    throw new Error("useChatDraft must be used within ChatSessionsProvider");
  }
  const draft = sessionId ? ctx.draftOf(sessionId) : "";
  const setDraft = useCallback(
    (text: string) => {
      if (sessionId) ctx.setDraftFor(sessionId, text);
    },
    [ctx, sessionId],
  );
  return { draft, setDraft };
}

/** The drafts store itself, for a surface that moves text between chats. */
export function useChatDrafts(): ChatDraftsContextValue | null {
  return useContext(ChatDraftsContext);
}

/** The provider, or null — for a panel that may be mounted on its own. */
export function useChatSessionsOptional(): ChatSessionsContextValue | null {
  return useContext(ChatSessionsContext);
}

/** The focused-card shape the turn's instructions carry. */
function focusedCardOf(card: ChatCardContext): FocusedCardContext {
  const pin = card.pin;
  const shared = { label: card.label, pinId: pin.id, boardSlug: card.boardSlug };
  if (pin.kind === "view") {
    return { ...shared, kind: "view", domainSlug: pin.domainSlug, viewId: pin.viewId };
  }
  if (pin.kind === "page") {
    return { ...shared, kind: "page", domainSlug: pin.domainSlug, pageId: pin.pageId };
  }
  if (pin.kind === "extension-card") {
    return {
      ...shared,
      kind: "extension-card",
      domainSlug: null,
      extensionId: pin.extensionId,
    };
  }
  return {
    ...shared,
    kind: "system",
    domainSlug: null,
    system: pin.system,
  };
}

export { EMPTY_RUN };
