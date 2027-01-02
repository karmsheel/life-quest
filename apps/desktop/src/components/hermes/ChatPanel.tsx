import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import {
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  Eye,
  EyeOff,
  Inbox,
  Keyboard,
  Link2,
  ListTodo,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquareShare,
  Mic,
  MicOff,
  MoreVertical,
  PanelLeftClose,
  PanelRightClose,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  SquarePen,
  Type,
  X,
} from "lucide-react";
import {
  matchingChatQuestions,
  unlockedAreas,
  type ChatQuestion,
  type DomainRecord,
  type SignalRecord,
} from "@lifequest/vault-core/pure";
import { copyText } from "@/lib/clipboard";
import {
  showChatJobSuggestion,
  suggestChatJobName,
} from "@/lib/chat-job-name";
import { useComposerSendKey } from "@/lib/composer-send";
import { api } from "@/lib/ipc";
import { pageLabelFor } from "@/lib/page-context";
import { isReviewCadenceRoute } from "@/lib/review-context";
import { WING_LABELS, wingForPath } from "@/components/shell/wing";
import {
  linkHost,
  parseLink,
  signalStampWhen,
  signalVisible,
} from "@/lib/signal-chain";
import { onComposerKeyDown } from "@/components/signal-chain/SignalChainFeed";
import { useSignalImageUrls } from "@/components/signal-chain/useSignalImageUrls";
import { useChatDictation } from "./useChatDictation";
import { useChatTts } from "./useChatTts";
import "./ChatDictation.css";
import {
  ComposerModelControls,
  shortModelLabel,
} from "@/components/hermes/ComposerModelControls";
import { OnboardingCards } from "@/components/hermes/OnboardingCards";
import { ReviewSourcesTray } from "@/components/hermes/ReviewSourcesTray";
import { useBoundReviewJournal } from "@/components/hermes/useBoundReviewJournal";
import { useChatTabDrag } from "@/components/hermes/useChatTabDrag";
import { PhoneDraftStrip } from "@/components/hermes/PhoneDraftStrip";
import { ChatShortcutsPage } from "@/components/hermes/ChatShortcutsPage";
import { ChatDisplayPage } from "@/components/hermes/ChatDisplayPage";
import { useActiveDomain } from "@/components/shell/useActiveDomain";
import { ChatFocusToggle } from "@/components/shell/ChatFocusToggle";
import { LayoutsMenu } from "@/components/shell/LayoutsMenu";
import { useConfirm } from "@/components/ui/useConfirm";
import { useChatDock } from "@/state/ChatDockProvider";
import { useOptionalChatDisplay } from "@/state/ChatDisplayProvider";
import { useOptionalCompanion } from "@/state/CompanionProvider";
import { AgentSwitcher, useAgentPicker } from "@/components/hermes/AgentSwitcher";
import {
  ChatSessionsProvider,
  useChatDraft,
  useChatDrafts,
  useChatSessions,
  useChatSessionsOptional,
  type ChatAttachment,
  type ChatReceipt,
} from "@/state/ChatSessionsProvider";
import { normalizeCapabilities } from "@/lib/turn-timeline";
import { DEFAULT_CHAT_DISPLAY_SETTINGS } from "@/lib/chat-display";
import { TurnTimeline } from "@/components/hermes/turn/TurnTimeline";
import { COLUMN_LABELS } from "@/components/tasks/TaskBoard";
import {
  buildLinkedTasksByChat,
  describeLinkedTasks,
  tasksLinkedToChat,
} from "@/lib/task-chats";
import {
  persistDismissedTaskProposal,
  readDismissedTaskProposals,
} from "@/lib/task-link-fences";
import { useVault } from "@/state/VaultProvider";
import { useLiveData } from "@/state/LiveDataProvider";
import {
  onPhoneQueueChanged,
  phoneBridge,
  readPhoneQueue,
} from "@/lib/phone-queue";
import { SESSION_ICON } from "@/lib/session-icon";
import { platformMarkFor } from "@/lib/platform-mark";
import type {
  CompanionModelCatalog,
  CompanionRuntimeOverride,
  PhoneDraftView,
} from "@/vite-env";
import {
  formatMessageWhen,
  isContinuableSession,
  sessionLabel,
  sessionSourceLabel,
} from "../../../electron/companion-client.ts";

/**
 * Bytes as the chip says them: 287 B, 41 KB, 1.2 MB.
 */
function formatReceiptSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Where a saved question belongs, in the words the settings page uses for it.
 * The dock shows the chip because the same thread can offer questions from two
 * scopes at once — a domain prompt and one written for this page — and the
 * operator should be able to tell which is which without opening Settings.
 */
function starterScopeLabel(
  question: ChatQuestion,
  domains: readonly DomainRecord[],
): string {
  if (question.scope === "everywhere") return "Everywhere";
  if (question.scope === "wing") {
    const wing = question.value ?? "";
    return `${WING_LABELS[wing as keyof typeof WING_LABELS] ?? wing} wing`;
  }
  if (question.scope === "domain") {
    const domain = domains.find((row) => row.slug === question.value);
    return domain ? domain.meta.name : (question.value ?? "Area");
  }
  return `${pageLabelFor(question.value ?? "/")} page`;
}

type ChatPanelProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** One shared empty pin, so an unpinned chat keeps a stable identity. */
const NO_RUNTIME_PICK: CompanionRuntimeOverride = {};

/** The composer may eat at most half the panel before it scrolls in place. */
const COMPOSER_MAX_PANEL_RATIO = 0.5;
/** Floor for that cap so a very short panel still shows a usable field. */
const COMPOSER_MIN_VISIBLE_PX = 72;
/**
 * How near the transcript's end still counts as reading the end. A wheel tick or
 * a dragged scrollbar can leave a pixel or two; growth inside that slack is not
 * the operator having scrolled away.
 */
const TRANSCRIPT_END_SLACK_PX = 8;

/**
 * Controls inside the chatbar that own their own click or focus behaviour, so
 * clicking them does not pull the caret back to the composer.
 */
const PANEL_INTERACTIVE_SELECTOR = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "summary",
  "label",
  "[role='button']",
  "[role='link']",
  "[role='tab']",
  "[role='menuitem']",
  "[role='option']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='switch']",
  "[role='dialog']",
  "[role='menu']",
  "[contenteditable='true']",
  "[contenteditable='']",
].join(", ");

/**
 * Whether the caret sits in a field somebody is typing in — ours or another
 * surface's. The dock's composer only ever takes the caret from a control (a
 * button, a row, the window itself), never from under a keystroke.
 */
function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLSelectElement) return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * The dock, with the chats it shares with the sidebar and the tabs.
 *
 * The state lives in `ChatSessionsProvider` because a chat outlives this panel:
 * the left sidebar lists it, the tab strip names it, and a parallel turn keeps
 * streaming while the operator is somewhere else. A harness that mounts the
 * panel on its own gets a provider of its own, so the component still works
 * without the shell around it.
 */
export function ChatPanel(props: ChatPanelProps) {
  const mounted = useChatSessionsOptional();
  if (mounted) return <ChatPanelView {...props} />;
  return (
    <ChatSessionsProvider>
      <ChatPanelView {...props} />
    </ChatSessionsProvider>
  );
}

function ChatPanelView({ open, onOpenChange }: ChatPanelProps) {
  const activeDomain = useActiveDomain();
  const domainName = activeDomain?.meta.name ?? "Life";
  const { snapshot, reloadGeneration, lens, refresh } = useVault();
  const [dismissedTaskProposals, setDismissedTaskProposals] = useState<Set<string>>(
    () => readDismissedTaskProposals(),
  );
  /**
   * The live-data revision: every write the partner surfaces can make the chip
   * offer appear (installing the Finance kit writes its store) arrives as one
   * bump, so the kit read below is re-run without a relaunch.
   */
  const liveData = useLiveData();
  const {
    requestedSessionId,
    requestedKickoff,
    requestedDraft,
    requestedSession,
    requestedAutomationContext,
    requestedSessionIcon,
    clearRequestedSession,
    contextCards,
    removeCardContext,
    pageContext,
    setPageContextOn,
    // The dock's side is the shell's business — it is the shell that swaps the
    // two panes — but the bottom bar's collapse arrow points out of the side it
    // collapses toward, so it reads the side too.
    side: dockSide,
    // The two-pane move, in the bottom bar beside the collapse control: the
    // titlebar no longer carries a copy of it.
    swapSide,
    // What the pane is showing. The dock's own bottom bar switches it, so the
    // store sits above the panel whose bar reads it.
    surface: view,
    setSurface: setView,
  } = useChatDock();
  const chat = useChatSessions();
  // Which key sends: the operator's choice on Settings → Composer, read here so
  // the field's own key handler answers to the same preference the page shows.
  const { sendKey } = useComposerSendKey();
  // What this dock calls the agent that answers. Settings chooses it; here it
  // is only a name.
  const companionContext = useOptionalCompanion();
  const knownHarnesses = Array.isArray(companionContext?.harnesses)
    ? companionContext.harnesses
    : null;
  const companionName =
    knownHarnesses?.find((entry) => entry.active)?.name ?? "Hermes";
  /**
   * What the active companion can show in a work log. Absent on an old stub or
   * before the list arrives, and absent means "the full experience": the dock
   * must not hide evidence it was given just because a descriptor is missing.
   */
  const capabilities = normalizeCapabilities(
    knownHarnesses?.find((entry) => entry.active)?.capabilities,
  );
  /*
    Which picker recipe the dock wears, read again here because the roster axis
    decides *where* the switcher mounts, not only how it looks: `menu` keeps it
    as the composer's own child (the stylesheet floats it in the gutter), and
    `inline` puts it in the leading cluster of the dock's control row, where
    switching is one click. The swim lane is the panel's because the panel owns
    the composer's markup; the switcher keeps its own copy of the same hook for
    the pixels it draws. A harness page with no ThemeProvider gets the shipped
    default from both reads, so the two can never disagree.
  */
  const agentPicker = useAgentPicker();
  const inlineAgentPicker = agentPicker.recipe.roster === "inline";
  const railAgentPicker =
    agentPicker.recipe.roster === "rail" ||
    agentPicker.recipe.roster === "floating-rail";
  /** The picker as it mounts inside the composer: the inline roster is a row
      under the box, the menu roster's trigger floats in the gutter. A rail
      roster does not mount here at all — ChatPanel places it on the dock's
      outer edge — so the two composers fall back to rendering null. */
  const composerPicker = inlineAgentPicker ? (
    <div className="chat-panel__composer-under">
      <AgentSwitcher />
    </div>
  ) : (
    <AgentSwitcher />
  );
  const sessions = chat.sessions;
  const sessionId = chat.activeId;
  /*
    The strip's tabs, as the store draws them: the pinned band first, then the
    open unpinned tabs. `tabIds` already comes in that order — a pinned chat is a
    tab even on a launch where it was never opened — but the two bands are put
    back together here so the strip never depends on the provider's ordering
    being the only thing keeping a square in front.
  */
  const tabIds = chat.tabIds;
  const pinnedTabIds = chat.pinnedTabIds;
  const orderedTabIds = useMemo(() => {
    const pinned = new Set(pinnedTabIds);
    return [...pinnedTabIds, ...tabIds.filter((id) => !pinned.has(id))];
  }, [tabIds, pinnedTabIds]);
  const run = chat.runOf(sessionId);
  const turns = run.turns;
  const sending = run.sending;
  const runId = run.runId;
  const approval = run.approval;
  const error = run.error ?? chat.listError;
  /**
   * The draft is its own subscription.
   *
   * It used to be a field on the sessions value, which made every keystroke
   * re-render the sidebar, the tab strip and every historical turn. Now only
   * this composer and the drafts context move.
   */
  const { draft, setDraft } = useChatDraft(sessionId);
  const drafts = useChatDrafts();
  const dictation = useChatDictation({
    sessionId,
    draft,
    setDraft,
    contextTitle: activeDomain?.meta.name ?? undefined,
    contextDescription: pageContext.label,
  });
  const tts = useChatTts();
  const receipt = chat.receiptOf(sessionId);
  /** The files waiting to ride this chat's next turn. */
  const attachments = sessionId ? chat.attachmentsOf(sessionId) : [];
  /** The messages lined up behind the turn that is running now. */
  const queued = sessionId ? chat.queuedMessages(sessionId) : [];
  /*
   * What this chat is doing, in one line under its name.
   *
   * Five states, and only five: it is working, it has prompts waiting, it has
   * pending Decisions that want you, the agent is not answering, or the vault
   * found something it will not send on top of. The priority puts the blocking
   * facts first (cannot resume, offline), then a live turn, then Needs you,
   * then waiting prompts. A pending command approval stays distinct: it is a
   * live-run control (`run.approval`, its card and ring), not a filed Decision.
   */
  const cannotResume = run.journal === "unavailable";
  const agentOffline = Boolean(companionContext?.status && companionContext.status.kind !== "ready");
  const pendingDecisionCount = chat.pendingDecisionCountOf(sessionId);
  const chatState:
    | "working"
    | "queued"
    | "needs-you"
    | "offline"
    | "cannot-resume"
    | "ready" = cannotResume
    ? "cannot-resume"
    : agentOffline
      ? "offline"
      : sending
        ? "working"
        : pendingDecisionCount > 0
          ? "needs-you"
          : queued.length > 0
            ? "queued"
            : "ready";
  /** The harness in front, named the way Settings names it. */
  const harnessLabel = companionContext?.harness === "pi" ? "Pi" : "Hermes";
  const requestIdRef = useRef(requestedSessionId);
  requestIdRef.current = requestedSessionId;
  /** The store as of this render, for effects that must not re-bind per delta. */
  const chatRef = useRef(chat);
  chatRef.current = chat;
  /**
   * The general attachment picker: the plus at the composer's bottom left. It
   * takes any media or file the operator picks — a picture, a clip, a
   * recording, a document — because a prompt is not only words and the
   * composer used to be able to carry nothing else.
   *
   * It is the composer's ONE file control. A picture's chip offers "use as
   * receipt" when the Finance kit is installed, so the receipt does not need a
   * second picker beside this one: the gesture is the same attach, and the
   * meaning is chosen afterwards, on the chip, where the operator can see the
   * picture they mean.
   */
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  /**
   * Whether the receipt store can take a picture right now: the Finance kit
   * installed and the Financial area live.
   *
   * The predicate is main's own (`receipt:ready`, backed by
   * `isReceiptStoreReady`), not the kit registry the composer could read
   * itself: the registry still lists a kit whose Financial area was archived,
   * and that vault has no store the ledger may cite. Asking main keeps the
   * chip's offer and the press on the same answer.
   *
   * Read once per vault open, after every live-data write (installing the kit,
   * archiving or opening the area all announce one) and on a reload, so the
   * offer changes without a relaunch.
   */
  const [receiptReady, setReceiptReady] = useState(false);
  /**
   * The attachment whose promotion into the receipt slot is in flight, or null.
   * The receipt slot is one picture deep and the promotion stores a file before
   * it holds it, so a second press must wait rather than race the first.
   */
  const [promotingId, setPromotingId] = useState<string | null>(null);
  /** The same guard as a ref: two presses in one tick must not both start. */
  const promotingRef = useRef(false);
  /**
   * The bubble whose text was last copied, and whether the clipboard took it.
   * `ok: false` is shown for a moment too: a copy control that silently does
   * nothing is worse than one that admits it failed.
   */
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null);
  /**
   * One of the onboarding card's writes is in flight. It disables the card's
   * buttons so a double click cannot start the interview twice or confirm a
   * batch that is already being applied.
   */
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * The phone's queue, refreshed by the two signals that can change it: a vault
   * write (the companion posting or dismissing one) and the door's own
   * `phone:changed` (a draft arriving while the dock is open).
   */
  const [phoneDrafts, setPhoneDrafts] = useState<PhoneDraftView[]>([]);

  useEffect(() => {
    // No phone bridge means this page never had a phone surface (a harness that
    // models only what it tests). Do not add bridge traffic to it: the dock must
    // behave exactly as it did before the strip existed.
    if (!phoneBridge()) return;
    let live = true;
    const refresh = () => {
      void readPhoneQueue().then((drafts) => {
        if (live) setPhoneDrafts(drafts);
      });
    };
    refresh();
    const offData = api().onVaultDataChanged(() => refresh());
    const offPhone = onPhoneQueueChanged(refresh);
    return () => {
      live = false;
      offData();
      offPhone();
    };
  }, []);

  /**
   * Put a draft in front of the companion without posting anything. The
   * operator sends (or edits) the confirmation; the companion's tool is still
   * the only thing that writes a transaction.
   */
  const askPhoneDraft = useCallback(
    (phoneDraft: PhoneDraftView) => {
      setDraft(
        `Post the phone draft: “${phoneDraft.text}” (${phoneDraft.captureDate})?`,
      );
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [setDraft],
  );

  /** Replace (or drop) the receipt waiting on the open chat. */
  const putReceipt = useCallback(
    (next: ChatReceipt | null) => {
      if (sessionId) chat.setReceiptFor(sessionId, next);
    },
    [chat, sessionId],
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  /**
   * Whether the receipt store can take a picture right now.
   *
   * Read through main, which owns the predicate (kit installed AND Financial
   * area live). A vault where either half is missing has no finance file store
   * to cite, so the chip's offer is absent rather than a dead-end press that
   * only answers "Install the Finance kit first".
   *
   * The store can appear while the dock stays open: the kit is installed from
   * the Dashboard, the Data rail or a starter page, and the area can be opened
   * or archived from Settings. Every such write announces itself on the live
   * revision, so the offer follows without a relaunch.
   */
  useEffect(() => {
    let live = true;
    void api()
      .receiptReady()
      .then((result) => {
        if (!live) return;
        setReceiptReady(result.ok && result.value === true);
      })
      .catch(() => {
        if (live) setReceiptReady(false);
      });
    return () => {
      live = false;
    };
  }, [snapshot?.lifequest.id, reloadGeneration, liveData]);

  /**
   * Copy one bubble's text as the operator sees it. A receipt-only turn has no
   * typed text, so the attached file's name is the content there.
   */
  /**
   * The thread's callbacks, held still.
   *
   * `TurnTimeline` memoises a row per turn, and a memo is only as good as its
   * props: a fresh arrow on every render of this panel would hand every historical
   * row a new `onCopy` and defeat the memo entirely. These are the three that
   * reach the rows, so they are the three that are stabilised.
   */
  const copyMessage = useCallback(async (id: string, content: string) => {
    const ok = await copyText(content);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setCopied({ id, ok });
    copyTimerRef.current = setTimeout(() => setCopied(null), 1600);
  }, []);

  const handleCopy = useCallback(
    (id: string, content: string) => void copyMessage(id, content),
    [copyMessage],
  );
  const handleSpeakTurn = useCallback(
    (turnId: string, content: string) => {
      void tts.toggle(turnId, content);
    },
    [tts.toggle],
  );
  const handleToggleFold = useCallback(
    (turnId: string, open: boolean) => {
      if (sessionId) chat.setTurnFoldOpen(sessionId, turnId, open);
    },
    [chat, sessionId],
  );
  /**
   * The inbox's two lookups, held still for the same reason as the callbacks
   * above: they reach every memoised row, so a new closure per render would make
   * the memo do nothing at all.
   */
  const goalNameOf = useCallback(
    (id: string) => snapshot?.goals.find((goal) => goal.id === id)?.name ?? null,
    [snapshot?.goals],
  );
  const domainNameOf = useCallback(
    (slug: string) =>
      snapshot?.domains.find((domain) => domain.slug === slug)?.meta.name ?? slug,
    [snapshot?.domains],
  );

  const linkedTasksByChat = useMemo(
    () => buildLinkedTasksByChat(snapshot?.map?.tasks ?? []),
    [snapshot?.map?.tasks],
  );
  const linkedTasks = useMemo(
    () => tasksLinkedToChat(snapshot?.map?.tasks ?? [], sessionId),
    [snapshot?.map?.tasks, sessionId],
  );

  const handleLinkTaskProposal = useCallback(
    async (taskId: string): Promise<boolean> => {
      if (!sessionId) return false;
      try {
        const res = await api().mapApply({
          type: "linkTaskChat",
          taskId,
          chatId: sessionId,
        });
        if (!res.ok) return false;
        chat.markSessionIcon(sessionId, "task");
        await refresh();
        return true;
      } catch {
        return false;
      }
    },
    [chat, refresh, sessionId],
  );

  const handleCreateTaskProposal = useCallback(
    async (input: {
      title: string;
      domainSlug?: string;
      notes?: string;
    }): Promise<boolean> => {
      if (!sessionId) return false;
      try {
        const res = await api().mapApply({
          type: "createTask",
          title: input.title,
          ...(input.notes ? { notes: input.notes } : {}),
          column: "in-progress",
          links: {
            chatIds: [sessionId],
            ...(input.domainSlug ? { domainSlug: input.domainSlug } : {}),
          },
        });
        if (!res.ok) return false;
        chat.markSessionIcon(sessionId, "task");
        await refresh();
        return true;
      } catch {
        return false;
      }
    },
    [chat, refresh, sessionId],
  );

  const handleDismissTaskProposal = useCallback((key: string) => {
    persistDismissedTaskProposal(key);
    setDismissedTaskProposals((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const handleDecision = useCallback(
    (decisionId: string, resolution: "approved" | "rejected") => {
      // One record, several doors: the card in the turn resolves through the
      // same call the Decisions sheet makes.
      void api()
        .decisionResolve(decisionId, resolution)
        .then((result) => {
          if (result.ok) return;
          chatRef.current.reportError(result.error);
        })
        .catch(() => undefined);
    },
    [],
  );

  /**
   * Whether one attachment's chip may offer to become this turn's receipt.
   *
   * A receipt is one JPEG or PNG — the two formats the receipts store sniffs
   * and the model providers decode — and it needs a picture for its chip, so
   * the preview URL is part of the test. Readiness is main's answer to
   * `receipt:ready` — the Finance kit installed AND the Financial area live —
   * because that is exactly what the press will find: an archived area keeps
   * its installed-kit record but has no store the ledger may cite. Without
   * readiness there is nothing to cite, so no offer is drawn.
   *
   * What this cannot see is the picture's pixel canvas: main refuses a canvas
   * over 12,000 px a side or 40 MP before decoding. Such a picture is one of a
   * kind the operator rarely attaches, and the refusal carries its own reason,
   * so the chip does not guess at dimensions it was never sent.
   */
  function receiptCandidate(attachment: ChatAttachment): boolean {
    return (
      receiptReady &&
      attachment.kind === "image" &&
      Boolean(attachment.previewUrl) &&
      (attachment.mime === "image/jpeg" || attachment.mime === "image/png")
    );
  }

  /**
   * Move one waiting picture into the receipt the next turn carries.
   *
   * The plus already stored the bytes and main holds them by id, so this press
   * only names the attachment: main reads the original, stores the finance copy
   * the ledger will cite, builds the model copy, and moves the picture from the
   * attachment slot to the receipt slot. The chip follows it — out of the
   * attachments row and into the receipt's own chip — because a turn carries
   * one receipt and it is no longer a general file.
   *
   * A refusal leaves both where they were: the attachment keeps its chip, and
   * the previous receipt (if any) keeps its slot.
   */
  async function useAsReceipt(attachment: ChatAttachment) {
    const previewUrl = attachment.previewUrl;
    // A turn that is already sending resolves the attachment store in main: a
    // promotion racing it would either take the id the turn is about to name or
    // be refused after the turn cleared the chip. The press waits for the turn
    // to settle (and the chip is drawn disabled while it runs).
    if (!sessionId || continuable || sending || promotingRef.current || !previewUrl) return;
    chat.reportError(null);
    promotingRef.current = true;
    setPromotingId(attachment.id);
    try {
      const result = await api().receiptPromote({ id: attachment.id });
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      chat.promoteAttachmentFor(sessionId, attachment.id, {
        relPath: result.value.relPath,
        name: result.value.name,
        size: result.value.size,
        previewUrl,
      });
    } catch (err) {
      chat.reportError(
        err instanceof Error ? err.message : "Could not use that picture as a receipt",
      );
    } finally {
      promotingRef.current = false;
      setPromotingId(null);
    }
  }

  /**
   * Take one file into the composer as an attachment.
   *
   * Main stores the original and answers with what the turn has to name; the
   * bytes never come back to the renderer, so the chip's picture is made here
   * from the operator's own file.
   *
   * A refusal leaves the attachments exactly as they were: an attach that
   * failed must not take the files that worked with it.
   */
  async function attachFile(file: File) {
    if (!sessionId) return;
    // A dropped or pasted file on a continued chat is refused here, because the
    // WebSocket door carries the prompt only.
    if (continuable) {
      chat.reportError(continuedFileReason ?? null);
      return;
    }
    chat.reportError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await api().attachmentAttach({
        bytes,
        mime: file.type,
        name: file.name,
      });
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      chat.addAttachmentFor(sessionId, {
        id: result.value.id,
        kind: result.value.kind,
        name: result.value.name,
        size: result.value.size,
        mime: result.value.mime,
        relPath: result.value.relPath,
        ...(result.value.kind === "image"
          ? { previewUrl: URL.createObjectURL(file) }
          : {}),
      });
    } catch (err) {
      chat.reportError(
        err instanceof Error ? err.message : "Could not attach that file",
      );
    }
  }

  /** Take one attachment off the composer. */
  function removeAttachment(id: string) {
    if (!sessionId) return;
    chat.removeAttachmentFor(sessionId, id);
  }
  /**
   * The composer's model and thinking pills. The catalog is the gateway's own
   * inventory for this profile, so the menu cannot offer a model the gateway
   * cannot route; the pick is the *chat's*, remembered across launches so a
   * thread comes back on the model it was left on.
   */
  const [modelCatalog, setModelCatalog] = useState<CompanionModelCatalog | null>(null);
  const runtimePick = (sessionId && chat.runtimePins[sessionId]) || NO_RUNTIME_PICK;
  /*
    WHICH MODEL THE NEXT TURN WILL ACTUALLY RUN ON.

    Not the showcase answer: Hermes serves an existing chat on the model its
    gateway session was created with and ignores the model a turn names. So the
    pill, this notice and the repair all read the chat's own model first; the
    profile default is only what a brand-new chat starts on.
  */
  const activeChatSession = sessionId
    ? (chat.sessions.find((session) => session.id === sessionId) ?? null)
    : null;
  const activeChatModel =
    (runtimePick.model ?? "").trim() || (activeChatSession?.model ?? "").trim();
  const catalogOffersModel = Boolean(
    modelCatalog &&
      activeChatModel &&
      modelCatalog.providers.some((provider) =>
        provider.models.some((model) => model.id === activeChatModel),
      ),
  );
  /** The reported fault: an old chat locked to a model this profile retired. */
  const chatModelRetired = Boolean(
    modelCatalog && sessionId && activeChatModel && !catalogOffersModel,
  );
  /**
   * The thread header's rename field. The list is not this dock's surface any
   * more, so this is the only rename field it carries.
   */
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  /**
   * A rename asked for from a tab's context menu. The tab may not be the one in
   * front, so the field cannot open until that chat has been activated; this
   * says which chat the field is owed to. It is consumed (or dropped) by the
   * session-change effect below, which is also what stops the field following
   * the header onto a chat nobody asked to rename.
   */
  const pendingRenameRef = useRef<string | null>(null);
  /**
   * A rename thrown away rather than saved. The field saves on blur — clicking
   * anywhere outside it is the save gesture — so Escape has to tell the blur
   * that follows it that this one was a cancel.
   */
  const renameCancelledRef = useRef(false);
  /**
   * The tab strip's context menu: the tab it was opened on, whether that tab is
   * pinned, and the pointer point it anchors to. The strip scrolls sideways, so
   * the menu is drawn fixed at the cursor rather than inside the strip — a menu
   * inside a scroll port is clipped by it. One tab's menu at a time.
   */
  const [tabMenu, setTabMenu] = useState<{
    id: string;
    pinned: boolean;
    x: number;
    y: number;
  } | null>(null);
  /** Where the menu lands once the window's own edges have clamped it. */
  const [tabMenuPos, setTabMenuPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const tabMenuRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  /**
   * The browser's tab gesture: drag a tab across its neighbours to reorder the
   * strip. The preview lives here for the length of the drag and the store
   * takes the new order on release, so a cancelled drag (Escape, a lost
   * pointer) leaves the strip exactly as it was.
   */
  const tabDrag = useChatTabDrag({
    orderedIds: orderedTabIds,
    pinnedIds: pinnedTabIds,
    stripRef: tabsRef,
    onReorder: chat.reorderTabs,
  });
  const shownTabIds = tabDrag.order;
  /**
   * The dock's questions — a chat delete, a signal delete — are asked in the
   * app's own dialog, and gated on the dock being open: a question asked from
   * the dock cannot float over the window once the panel is collapsed.
   */
  const { ask, dialog, asking } = useConfirm(open);
  /** Drives the inline control: the arrow needs text, the stop square needs a run. */
  const sendable =
    draft.trim().length > 0 || receipt !== null || attachments.length > 0;
  const controlVisible = sending || sendable;
  /** The chain's records, as the vault returned them: newest first. */
  const [signals, setSignals] = useState<SignalRecord[]>([]);
  const [signalsLoaded, setSignalsLoaded] = useState(false);
  const [chainDraft, setChainDraft] = useState("");
  /**
   * A link pasted into the chain composer, waiting for the next capture. The
   * dock takes the page's gesture: a URL on its own becomes the attachment,
   * never the body's text, and one capture carries one attachment.
   */
  const [chainLink, setChainLink] = useState<string | null>(null);
  const [chainBusy, setChainBusy] = useState(false);
  const chainBusyRef = useRef(false);
  /**
   * The row the 3-dot menu is open on, the row being edited, and the signal
   * being written to. One row at a time, for all three: two editors open in a
   * 20rem column is not a state worth supporting.
   */
  const [signalMenuId, setSignalMenuId] = useState<string | null>(null);
  const [editingSignalId, setEditingSignalId] = useState<string | null>(null);
  const [signalDraft, setSignalDraft] = useState("");
  const [signalBusyId, setSignalBusyId] = useState<string | null>(null);
  /** The same rule as the page's box: words or an attachment make a capture. */
  const chainSendable = chainDraft.trim().length > 0 || chainLink !== null;
  const chainControlVisible = chainBusy || chainSendable;
  /**
   * A capture may be a picture; the dock draws the same records the page does,
   * so it reads their bytes through the same blob-URL path.
   */
  const signalImagePaths = useMemo(
    () =>
      signals
        .map((s) =>
          s.attachment?.kind === "image" ? s.attachment.relPath : null,
        )
        .filter((path): path is string => path !== null),
    [signals],
  );
  const { urls: signalImageUrls, missing: missingSignalImages } =
    useSignalImageUrls(signalImagePaths);
  const listRef = useRef<HTMLDivElement | null>(null);
  /** The chain's own scroller: the view follows the newest signal. */
  const chainRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  /** Bottom for the composer: the box height it rests at with an empty draft. */
  const restingHeightRef = useRef(0);

  /**
   * Put the caret back in the dock's composer — the one field all three of its
   * surfaces share, since only one of them is ever mounted.
   *
   * Every write the composer starts disables its own field while the write is in
   * flight (the arrow becomes the stop square, the chain's field goes inert), and
   * a disabled field cannot hold the caret: the browser drops it on `body`.
   * Capture is one gesture — type, Enter, type again — so the field takes the
   * caret back the moment it is usable again. It is never taken from a field the
   * operator is typing in, which is what keeps an eager rule from being a rude
   * one.
   */
  const focusComposer = useCallback(() => {
    const field = inputRef.current;
    if (!field || field.disabled) return;
    if (isTypingTarget(document.activeElement)) return;
    field.focus();
  }, []);

  /**
   * Clicking anywhere in the chatbar that is not a control of its own or a
   * text selection puts the caret in the composer so the operator can type
   * right away without aiming for the field.
   */
  const onPanelClick = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (asking) return;
      const field = inputRef.current;
      if (!field || field.disabled) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || !e.currentTarget.contains(target)) return;
      if (target.closest(PANEL_INTERACTIVE_SELECTOR)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().length > 0) {
        return;
      }
      field.focus({ preventScroll: true });
    },
    [asking],
  );

  /**
   * The chat in front. It is read from the store's list rather than held here:
   * the sidebar is where the history is picked, so this panel only needs the
   * row for the open chat's header (its name, pin and archive state).
   */
  const activeSession = sessions.find((s) => s.id === sessionId) ?? null;
  const activeLabel = activeSession ? sessionLabel(activeSession) : "Chat";
  /**
   * The one-click job name for the page and area in front (LQ-UX-02 Option B).
   * It only ever fills the rename field when the operator clicks it; a new chat
   * keeps its first-question preview untouched.
   */
  const jobSuggestion = suggestChatJobName({
    route: pageContext.route,
    pageLabel: pageContext.label,
    domainName: activeDomain?.meta.name ?? null,
  });
  const visibleJobSuggestion = showChatJobSuggestion(jobSuggestion, renameDraft)
    ? jobSuggestion
    : null;
  /*
    WHOSE CONVERSATION THIS IS.

    A chat the API transport owns (`api_server`, `bot_room`, or an old row with
    no source at all) is entirely ours. Every other source — Telegram, Discord,
    Hermes Desktop, the CLI, an automation — is a chat another surface is still
    writing. The dock can now continue one of those over the gateway WebSocket,
    but that door carries a prompt and nothing else: no per-turn model or
    thinking pick, no files, no page or vault context cards, and no steering a
    live turn. So the header names the surface and the composer is honest about
    what this door cannot carry, rather than letting a control look available
    and then fail at the transport.
  */
  const continuable = isContinuableSession(activeSession);
  const sourceLabel = sessionSourceLabel(activeSession?.source);
  /*
    The platform's own mark, when it has one. A chat from Telegram or Discord
    leads with the logo instead of the word: the word is repeated in every list,
    the mark is read at a glance and survives a narrow tab. A surface without a
    mark (Hermes Desktop, the CLI, a plugin's platform) keeps its name beside the
    generic share icon, because an unnamed glyph would say "something" rather
    than which something.
  */
  const SourceMark = platformMarkFor(activeSession?.source);
  /** The composer's one quiet line, naming the surface and what is not carried. */
  const composerNote = continuable
    ? `Shared with ${sourceLabel} — replies land in the same transcript; page and vault context cards are not attached.`
    : "";
  /** Why the model and thinking pills cannot be used on a continued chat. */
  const continuedPillReason = continuable
    ? `The model and thinking level are fixed for this chat — continuing a chat from ${sourceLabel} keeps running on the model it was started with.`
    : undefined;
  /**
   * Why no file can ride a continued turn. Main refuses an attachment on these
   * turns in exactly these words, so the disabled control and the refusal say
   * the same sentence rather than two versions of it.
   */
  const continuedFileReason = continuable
    ? "A chat started on another surface can't carry an attachment yet. Send it in a new chat."
    : undefined;
  /** Why page context does not ride a continued turn. */
  const continuedPageReason = continuable
    ? `Page context isn't attached when continuing a chat from ${sourceLabel}.`
    : undefined;
  /** Why the live-turn steer gesture is not offered here. */
  const continuedSteerReason = continuable
    ? `Steering isn't carried when continuing a chat from ${sourceLabel} — queue the message instead.`
    : undefined;
  const reading = useOptionalChatDisplay();

  /**
   * The chain, lensed the way the Notebox page lenses it: everything in Life,
   * and Life (general) plus the open area in an area tab. Logging here files a
   * signal in Life (general), so what the panel writes is never hidden from it.
   */
  const visibleSignals = useMemo(
    () => signals.filter((s) => signalVisible(lens, s.domainSlug)),
    [signals, lens],
  );
  /**
   * Rendered oldest first, which is the order the list paints in: the chain
   * reads like a chat — oldest at the top, the newest just above the composer —
   * and the stack still rests there, growing upward, while it fits. The vault
   * hands records back newest first, hence the flip.
   */
  const chainItems = useMemo(() => visibleSignals.slice().reverse(), [visibleSignals]);
  /** What a signal can be assigned to: unlocked areas, as the picker offers them. */
  const domainNames = unlockedAreas(snapshot?.domains ?? []).map((d) => ({
    slug: d.slug,
    name: d.meta.name,
  }));
  /**
   * The saved questions that belong on the screen in front of the operator.
   *
   * Read live from the vault snapshot, so a question added in Settings is in
   * the dock the moment the sheet closes — no reload, no second list to keep in
   * step. The scope is matched here rather than filtered by the page: the dock
   * is the one place that knows the wing, the area lens and the route at once.
   */
  const starters = useMemo(
    () =>
      matchingChatQuestions(snapshot?.settings.chatQuestions ?? [], {
        wing: wingForPath(pageContext.route),
        domainSlug: activeDomain?.slug ?? null,
        route: pageContext.route,
      }),
    [snapshot, activeDomain, pageContext.route],
  );

  /**
   * Grow the composer with its text, then scroll inside it once it reaches half
   * the panel. Sizing is read back off the DOM (not `draft`) so the same
   * callback can serve the per-keystroke pass and the panel ResizeObserver
   * without re-binding on every character.
   *
   * The field is never shorter than the shape it rests at (the `rows`
   * attribute), so an empty or one-line draft keeps the composer's original
   * footprint — growth starts on the line that actually outgrows it.
   */
  const syncComposerHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    // Drop the inline height first: a clamped field reports the clamp through
    // scrollHeight, so the content height is only readable with the override
    // gone. Clearing overflow too means the box measured below carries no
    // scrollbar.
    el.style.height = "";
    el.style.overflowY = "";
    const resting = el.offsetHeight;
    if (resting > 0) restingHeightRef.current = resting;
    const baseline = restingHeightRef.current;
    const borderY = el.offsetHeight - el.clientHeight;
    const content = el.scrollHeight + borderY;
    if (content <= baseline) return;
    const panel = panelRef.current;
    const cap = panel
      ? Math.max(panel.clientHeight * COMPOSER_MAX_PANEL_RATIO, COMPOSER_MIN_VISIBLE_PX)
      : content;
    const height = Math.min(content, cap);
    el.style.height = `${height}px`;
    el.style.overflowY = content > height ? "auto" : "hidden";
  }, []);

  useLayoutEffect(() => {
    syncComposerHeight();
  }, [draft, chainDraft, open, view, syncComposerHeight]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || typeof ResizeObserver === "undefined") return;
    // The panel is a stretched grid cell, so window resizes change the cap
    // without touching the draft. Re-clamp from the observer, not a listener.
    const observer = new ResizeObserver(() => syncComposerHeight());
    observer.observe(panel);
    return () => observer.disconnect();
  }, [open, syncComposerHeight]);

  /** Open one chat, and hand the composer the caret the gesture implies. */
  const openSession = useCallback(
    async (id: string) => {
      await chat.openChat(id);
      focusComposer();
    },
    [chat, focusComposer],
  );

  /** Read the chain — the same call the Life-Chain page makes. */
  const loadChain = useCallback(async () => {
    try {
      const result = await api().signalChainList();
      if (!result.ok) {
        chat.reportError(result.error);
        setSignals([]);
        return;
      }
      setSignals(result.value.records);
      setSignalsLoaded(true);
    } catch (err) {
      chat.reportError(err instanceof Error ? err.message : "Failed to reach the chain");
      setSignals([]);
    }
  }, []);

  /**
   * Read it on landing on the chain, and again whenever the vault reloads: a
   * signal filed on the Life-Chain page, or written by Hermes, shows up here
   * without reopening the panel. Nothing else clears the error banner, so a
   * failed read keeps its message until the next successful one.
   *
   * Landing also drops any row UI: a menu or an editor left open on a row that
   * has since moved is worse than making the user open it again.
   */
  useEffect(() => {
    if (!open || view !== "chain") return;
    setSignalMenuId(null);
    setEditingSignalId(null);
    setSignalDraft("");
    void loadChain();
  }, [open, view, loadChain, reloadGeneration]);

  /**
   * Landing behaviour: resume the chat this dock opened last, else the most
   * recent one, else show the list. The store guards the "already landed" case,
   * so a run's deltas re-rendering this panel cannot resume it a second time.
   *
   * A surface the operator asked for by name — the dock bar's shortcuts
   * reference or its chat display page — is not a landing: opening the dock onto
   * one must not have a chat resume over the top of it. The check reads a ref
   * rather than a dependency: landing is "the dock opened", not "the surface
   * changed", and re-running when the surface changes would make closing the
   * last tab resume a chat again off a list that has not been re-read yet.
   */
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    if (
      !open ||
      requestedSessionId ||
      viewRef.current === "shortcuts" ||
      viewRef.current === "display"
    ) {
      return;
    }
    void chatRef.current.resumeLast();
  }, [open, requestedSessionId]);

  /**
   * A rename field belongs to the chat it was opened on. When the chat in front
   * changes — another chat is opened, a tab closes, or an archive hands the
   * header to its neighbour — the field must not follow the header onto the new
   * chat: saving it would write one chat's name onto another.
   *
   * The exception is a rename asked for from a tab's menu: that gesture named
   * its chat first, so the field opens on the chat the gesture has just
   * activated, prefilled from it — the same field the header's pencil opens.
   */
  useEffect(() => {
    const pending = pendingRenameRef.current;
    pendingRenameRef.current = null;
    if (pending && pending === sessionId) {
      const row = chatRef.current.sessions.find((s) => s.id === sessionId) ?? null;
      setRenameDraft(row ? sessionLabel(row) : "");
      setRenaming(true);
      return;
    }
    setRenaming(false);
    setRenameDraft("");
  }, [sessionId]);

  /**
   * The tab menu is fixed at the pointer, then pulled back inside the window:
   * a right-click on the last tab must not open a menu that hangs off the right
   * or bottom edge with its commands unreachable. It is measured after it mounts
   * — a layout effect, so no frame paints in the wrong place — and only the
   * first pass needs the anchor, after which the clamped position stands.
   */
  useLayoutEffect(() => {
    if (!tabMenu) {
      setTabMenuPos(null);
      return;
    }
    const menu = tabMenuRef.current;
    if (!menu) return;
    const gap = 8;
    const rect = menu.getBoundingClientRect();
    setTabMenuPos({
      left: Math.max(gap, Math.min(tabMenu.x, window.innerWidth - rect.width - gap)),
      top: Math.max(gap, Math.min(tabMenu.y, window.innerHeight - rect.height - gap)),
    });
  }, [tabMenu]);

  /**
   * Every way a signal menu closes, the tab menu closes too: a press anywhere
   * outside it (a tab, a transcript, another menu), Escape, a window resize, or
   * a scroll of the strip it points at — the anchor would be stale after any of
   * them. Choosing an item closes it in the item's own handler.
   */
  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      const menu = tabMenuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      close();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
    };
    const strip = tabsRef.current;
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    strip?.addEventListener("scroll", close, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      strip?.removeEventListener("scroll", close);
    };
  }, [tabMenu]);

  /** The strip is gone off the thread; a menu anchored to it has nothing to point at. */
  useEffect(() => {
    if (!open || view !== "thread") setTabMenu(null);
  }, [open, view]);

  /**
   * The strip's browser habit: the tab in front is always scrolled into view.
   *
   * Tabs keep a floor of about three characters, so a strip with many chats is
   * wider than the dock and scrolls instead of squeezing them (see
   * `.chat-panel__tabs`). A tab that opened off the right edge would be in front
   * but invisible — the operator would have a chat on screen and no tab to find
   * it by — so every change of the front tab or the strip walks it back into the
   * visible band, and no further. Nothing rides the band's trailing edge any
   * more: the plus travels with the tabs, so the whole band is tabs.
   */
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip || !sessionId) return;
    if (strip.scrollWidth <= strip.clientWidth + 1) return;
    const tab = strip.querySelector<HTMLElement>(
      `[data-tab-id="${CSS.escape(sessionId)}"]`,
    );
    if (!tab) return;
    const port = strip.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const gap = 8;
    if (box.left < port.left) {
      strip.scrollLeft -= port.left - box.left + gap;
    } else if (box.right > port.right) {
      strip.scrollLeft += box.right - port.right + gap;
    }
  }, [sessionId, orderedTabIds, view, open]);

  /**
   * A vertical wheel over the strip walks it sideways, the way a browser walks
   * a crowded tab band: the strip is the only thing under the pointer that can
   * move horizontally, and the page has nothing to scroll there. A horizontal
   * gesture (a trackpad's two-finger swipe) is left to the platform's own
   * scrolling, and a strip with room to spare keeps the wheel for its ancestors.
   *
   * Registered natively rather than as an `onWheel` prop: React's delegated
   * wheel listener is passive, so `preventDefault` there would warn and do
   * nothing.
   */
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return;
    const onWheel = (event: WheelEvent) => {
      if (strip.scrollWidth <= strip.clientWidth + 1) return;
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      strip.scrollLeft += event.deltaY;
      event.preventDefault();
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, [view, open, orderedTabIds]);

  useEffect(() => {
    if (!open || view !== "thread" || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
    // The disclosure scrolls inside the transcript, so it takes the same pass:
    // the block is capped, and a capped block left at its first row would hide
    // the calls the operator opened it to watch arrive. `toolsOpen` is in the
    // deps because opening it mounts a fresh list at scrollTop 0.
  }, [open, view, turns, sending, error]);

  /**
   * The chain's own stick-to-the-bottom pass, in a layout effect so a freshly
   * swapped-in chain never paints its oldest entries first. The newest signal is
   * the last row and the composer is right below it: without this, a chain
   * longer than the panel would open on the oldest, and a signal you just logged
   * would land below the fold.
   */
  useLayoutEffect(() => {
    if (!open || view !== "chain" || !chainRef.current) return;
    chainRef.current.scrollTop = chainRef.current.scrollHeight;
  }, [open, view, chainItems, chainBusy]);

  /**
   * Keep the transcript's end where the operator put it while the dock's column
   * changes shape under it.
   *
   * The dock is a flex column — header, tab strip, transcript, composer, action
   * bar — so anything that grows below the transcript takes its height from the
   * transcript's scroll port. That part is right: the border between them moves
   * up, the transcript gives the height up, and the composer's half-panel cap
   * bounds the whole thing. What is not right is the port's `scrollTop`. The
   * browser has no reason to touch it — the content did not change, only the
   * port's height — so a transcript being read at its end suddenly ends *below*
   * the new bottom edge: the last thing the operator was reading disappears
   * under the composer, and the composer reads as having grown over the chat
   * instead of having pushed the border up. The browser's own scroll anchoring
   * repairs content that moves inside the port; a port that *shrinks* is the
   * case it does not touch, so the dock does.
   *
   * The composer is the loudest source of that growth — it grows with the draft,
   * up to half the panel — which is why the report is "typing a long paragraph
   * eats the bottom of the chat". It is not the only source: the context cards,
   * the attachment chips, the queued rows and the interview card all sit above
   * the field in the same column and push the same border. Watching the
   * transcript's port covers all of them at once, because the port's height is
   * what each of them moves.
   *
   * Only an operator who was already at the end is followed. Someone reading
   * scrollback may type without being pulled back down to the live turn: the
   * reading position is theirs, and a correction that took it would be a worse
   * bug than the one this repairs. "Was at the end" is kept from the operator's
   * own scroll events and from the moment the watch starts, so it describes
   * where they were *before* the resize. The observation itself runs after
   * layout and before paint, so the frame that paints the grown composer is the
   * frame that already has the transcript at its end — there is no frame in
   * between to see.
   */
  useEffect(() => {
    if (!open || view === "shortcuts" || view === "display") return;
    // Both bodies stay mounted — only the one in front is visible; the other is
    // `hidden` (`display: none`), so it has no height and nothing to keep. The
    // watch follows the visible one.
    const scroller = view === "chain" ? chainRef.current : listRef.current;
    if (!scroller) return;
    const atEnd = () =>
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
      TRANSCRIPT_END_SLACK_PX;
    let wasAtEnd = atEnd();
    const onScroll = () => {
      wasAtEnd = atEnd();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => scroller.removeEventListener("scroll", onScroll);
    }
    const observer = new ResizeObserver(() => {
      // A body that is not on screen has no end to keep: a cleanup can land
      // after this delivery, so the hidden twin may still be observed for a
      // beat. Zero height means "not in front", and writing scrollTop there
      // would be a write to nobody.
      if (scroller.clientHeight === 0) return;
      // The resize that fired this observation has already happened, so
      // `wasAtEnd` is the reading from before it. Following the end here is not
      // a jump: the transcript is being put back where it was already sitting.
      if (!wasAtEnd) return;
      scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", onScroll);
    };
    // `sessionId` is here because the flag belongs to the transcript in front:
    // opening another chat re-arms the watch, so a switch to a transcript that
    // happens to sit at the same offset cannot leave it reading "scrolled away".
  }, [open, view, sessionId]);

  /**
   * How many cards are in front of this conversation, and whether the latest
   * render brought one in. The effects below react to a card *arriving* — the
   * operator pressed a card and expects the chat to come to them — and not to a
   * card leaving, which must not reopen or re-surface anything.
   */
  const contextCount = contextCards.length;
  const lastContextCount = useRef(0);
  /** The page pill starts out of context on the five Review cadence pages. */
  const reviewPage = isReviewCadenceRoute(pageContext.route);
  /**
   * The review this chat is bound to, if it is an interview, and the period's
   * journal days. One read feeds the whole context row: the tray's label, its
   * journal disclosure and its review header. Absent for an ordinary chat.
   */
  const boundReviewJournal = useBoundReviewJournal(sessionId);
  const reviewTray = !continuable && boundReviewJournal.binding !== null;

  /**
   * When the composer is handed the caret: the panel opens, a surface swaps in,
   * a chat finishes loading, or a write that disabled the field settles. Those
   * are exactly the moments the field goes from unusable to usable, which is why
   * they are what this effect waits on. The dock's own question gates all of it:
   * while a dialog is up it is the surface, so the composer must not reach behind
   * it for a caret the operator has already given to the answer.
   */
  useEffect(() => {
    if (!open || view === "shortcuts" || view === "display" || asking) return;
    if (view === "thread" && (sending || !sessionId)) return;
    if (view === "chain" && chainBusy) return;
    focusComposer();
    // The number of cards is in the list because a card handed over from the
    // Dashboard is that same moment: the field goes from "not what I am writing
    // in" to "where I describe these cards", and the operator should not have to
    // click twice to start.
  }, [open, view, sessionId, sending, chainBusy, asking, focusComposer, contextCount]);

  /**
   * Cards handed over from the Dashboard bring the chat with them.
   *
   * The pills live above the thread's composer, so a dock sitting on the chain
   * or the shortcuts reference would take the cards and show the operator
   * nothing — the click would look like it did nothing at all. The thread takes
   * over, and a vault with no chats gets the empty one "New chat" would have
   * made, because a composer with no session cannot be typed in.
   *
   * Only the arrival is reacted to. Taking a card off, or leaving the rest
   * there, changes no surface: the operator is already where they need to be.
   */
  useEffect(() => {
    const arrived = contextCount > lastContextCount.current;
    lastContextCount.current = contextCount;
    if (!arrived) return;
    onOpenChange(true);
    if (view === "thread") return;
    if (sessionId) setView("thread");
    else void newSession();
    // Deliberately keyed on the count alone: this is "a card arrived", not "the
    // view or the session changed" — reacting to those would fight the
    // operator's own navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextCount]);

  /**
   * Read the model inventory once, when the dock is first opened.
   *
   * Failure is silent and deliberate: a companion that is not up yet, or a
   * profile with no providers configured, leaves the catalog null — and a null
   * catalog means the control row is simply absent, so the composer is exactly
   * what it was before the pills existed.
   */
  useEffect(() => {
    if (!open || modelCatalog) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await api().companionModelOptions();
        if (cancelled || !result.ok) return;
        setModelCatalog(result.value);
      } catch {
        // No catalog, no row.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, modelCatalog]);

  /**
   * Pick this chat's model and thinking level.
   *
   * The pick has to reach the chat's own gateway session: Hermes runs an
   * existing chat on the model that session was created with and ignores the
   * `model` a turn names, so a pick that only rode the turn would look applied
   * and change nothing. Clearing the pick means "the profile's current default",
   * which is applied the same way.
   */
  function updateRuntimePick(next: CompanionRuntimeOverride) {
    if (!sessionId) return;
    const nextModel = (next.model ?? "").trim();
    const pickedBefore = (runtimePick.model ?? "").trim();
    chat.updateRuntimePick(sessionId, next);
    if (nextModel === pickedBefore) return;
    const target = nextModel || (modelCatalog?.current.model ?? "").trim();
    if (!target) return;
    const provider =
      (next.provider ?? "").trim() || (modelCatalog?.current.provider ?? "").trim();
    void chat.setSessionModel(sessionId, target, provider);
  }

  /**
   * Move the open chat onto the profile's current model.
   *
   * The one gesture that ends the reported "every old chat is silent" state:
   * the gateway's session lock is moved to a model the profile still serves.
   */
  async function repairChatModel() {
    if (!sessionId || !modelCatalog) return;
    const target = modelCatalog.current;
    if (!target.model.trim()) return;
    chat.updateRuntimePick(sessionId, { model: target.model, provider: target.provider });
    await chat.setSessionModel(sessionId, target.model, target.provider);
  }

  /**
   * Send one turn in a chat. The store owns the bubble, the receipt and the run;
   * this is the gesture's thin end.
   */
  async function sendMessage(text: string, overrideSessionId?: string) {
    // A promotion is mid-flight: main is moving the picture between stores, so
    // a turn sent now could name an attachment the promotion is about to take
    // (or the promotion would be refused after the turn took the store). The
    // press is short — the next keystroke sends.
    if (promotingRef.current) return;
    // The vault will not vouch for this chat's history. A turn sent here would
    // stream and then fail to be written back, so the operator chooses Resume or
    // New chat first — the two exits sit right above this field.
    if (cannotResume) return;
    // A first turn typed before the interview was opened starts the record
    // silently: the welcome card is an offer, and it must not fight the message
    // the operator was already writing.
    const target =
      overrideSessionId ?? sessionId ?? (await chat.newChat());
    if (!target) return;
    if (snapshot?.onboarding?.status === "not_started") {
      try {
        await api().onboardingStart();
      } catch {
        // The turn still sends; the card waits for the next visit.
      }
    }
    await chat.sendMessage(target, text);
  }

  /**
   * Steer the live turn: the operator's words go into the run that is already
   * working, so a thought that arrives halfway through a long answer is not
   * lost waiting for the next turn.
   *
   * This is the explicit door, reached by the **Steer** control and never by a
   * keystroke: a prompt typed against a live turn is queued by default, because
   * most of them are the next question and injecting one destroys the answer
   * the agent was mid-way through writing.
   *
   * A continued chat has no steer field: the gateway WebSocket that carries the
   * turn carries a prompt and an interrupt, nothing in between. The control is
   * drawn disabled there with its reason, and this fallback keeps the queue the
   * honest answer if it is ever reached anyway.
   *
   * The draft is cleared only when the steer lands. A refusal (the run ended
   * between the click and the call) must leave the words in the field, or the
   * operator loses them.
   */
  async function steerMessage(text: string) {
    if (!sessionId || !text) return;
    if (continuable) {
      queueMessage(text);
      return;
    }
    const ok = await chat.steerMessage(sessionId, text);
    if (ok) setDraft("");
  }

  /**
   * Line the message up behind the turn that is running. The queue lives in the
   * store, so it survives a chat switch: the operator can write the next
   * question now and find it waiting when the answer lands.
   */
  function queueMessage(text: string) {
    if (!sessionId || !text) return;
    chat.queueMessage(sessionId, text);
    setDraft("");
  }

  /** Take one queued message off the queue. */
  function removeQueued(queuedId: string) {
    if (!sessionId) return;
    chat.removeQueued(sessionId, queuedId);
  }

  /**
   * An automation, a review or a saved question hands the dock a chat outside
   * the panel's own navigation.
   *
   * The chat gets a tab of its own, beside the conversation on screen, rather
   * than taking that tab over: the page asked the dock to start a conversation,
   * and the one the operator was reading is not the price of it. A chat the page
   * has just created also hands its own row along, so the tab and the sidebar
   * carry its name from the first paint instead of showing a bare "Chat".
   *
   * The request is cleared only after the kickoff, so the landing pass cannot
   * replace the prompt bubble with a transcript the gateway has not written yet.
   */
  useEffect(() => {
    if (!requestedSessionId) return;
    let cancelled = false;
    const targetId = requestedSessionId;
    const kickoff = requestedKickoff;
    const draft = requestedDraft;
    (async () => {
      onOpenChange(true);
      await chatRef.current.openChatInNewTab(
        targetId,
        requestedSession ?? undefined,
        requestedSessionIcon ?? undefined,
      );
      if (cancelled) return;
      // Bind the automation's page material before the first turn is sent, so
      // that turn carries the same context every later turn in the chat will.
      if (requestedAutomationContext?.trim()) {
        chatRef.current.setAutomationContext(targetId, requestedAutomationContext);
      }
      if (kickoff?.trim()) {
        await chatRef.current.sendMessage(targetId, kickoff);
      }
      // A handover that preloads rather than speaks: the brief lands in the
      // chat's own composer and waits. The caret goes into the field on the
      // frame it can hold it — the composer's value comes from the store, so
      // the field is still empty at this point in the same tick.
      if (draft?.trim()) {
        // The handover text lands in the NEW chat's composer, so it goes through
        // the drafts store rather than this panel's own setter.
        drafts?.setDraftFor(targetId, draft);
        requestAnimationFrame(() => focusComposer());
      }
      if (cancelled) return;
      clearRequestedSession();
    })();
    return () => {
      cancelled = true;
    };
    // Kickoff/send intentionally tied to the request id change only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedSessionId]);

  /**
   * A pasted URL is a link capture, exactly as it is on the page: the paste
   * itself is the gesture, so the URL becomes the chip and never the body's
   * text. A URL inside a sentence is just text, and pastes a normal way.
   */
  function onChainPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const parsed = parseLink(text);
    if ("url" in parsed) {
      e.preventDefault();
      setChainLink(parsed.url);
    }
  }

  /**
   * Log one signal through the same call the page makes. It files `thought` with
   * no title and in Life (general) — the chain is for capture, and the
   * type/title/domain calls belong on the page, where there is room to make
   * them. Life (general) also means the record stays visible in every lens,
   * including this one.
   */
  async function onChainSubmit(e: FormEvent) {
    e.preventDefault();
    const body = chainDraft.trim();
    // A link is a capture on its own: the page lets an attachment carry an
    // empty description, and the dock is the same store, so it does too.
    if ((!body && !chainLink) || chainBusyRef.current) return;
    chainBusyRef.current = true;
    setChainBusy(true);
    chat.reportError(null);
    try {
      const result = await api().signalChainCreate({
        type: "thought",
        title: null,
        body,
        domainSlug: null,
        // Omitted, not null, for a text capture: the page always sends the key,
        // but the dock's text write has always been these four fields and the
        // rigs read that shape. A link is the only attachment the dock takes.
        ...(chainLink
          ? { attachment: { kind: "link" as const, url: chainLink } }
          : {}),
      });
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      setChainDraft("");
      setChainLink(null);
      await loadChain();
    } catch (err) {
      chat.reportError(err instanceof Error ? err.message : "Failed to log the signal");
    } finally {
      chainBusyRef.current = false;
      setChainBusy(false);
    }
  }

  /** Open the 3-dot menu on a row, or close the one already open. */
  function toggleSignalMenu(id: string) {
    setSignalMenuId((current) => (current === id ? null : id));
  }

  /** Edit starts from what the signal says now, so a no-op save is a no-op. */
  function startEditSignal(s: SignalRecord) {
    setSignalMenuId(null);
    setEditingSignalId(s.id);
    setSignalDraft(s.body);
  }

  function cancelEditSignal() {
    setEditingSignalId(null);
    setSignalDraft("");
  }

  /**
   * The row's own writes: assign, edit, delete. They go through the same vault
   * calls the Life-Chain page makes, so both surfaces write one chain, and they
   * take the composer's write lock — one chain write at a time, whichever
   * control asked for it.
   */
  async function onAssignSignal(id: string, nextDomain: string | null) {
    const current = signals.find((s) => s.id === id)?.domainSlug ?? null;
    if (current === nextDomain || chainBusyRef.current) return;
    chainBusyRef.current = true;
    setSignalBusyId(id);
    chat.reportError(null);
    try {
      const result = await api().signalChainUpdate(id, { domainSlug: nextDomain });
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      await loadChain();
    } catch (err) {
      chat.reportError(err instanceof Error ? err.message : "Failed to assign the signal");
    } finally {
      chainBusyRef.current = false;
      setSignalBusyId(null);
    }
  }

  async function onSaveSignal(id: string) {
    const body = signalDraft.trim();
    if (!body || chainBusyRef.current) return;
    chainBusyRef.current = true;
    setSignalBusyId(id);
    chat.reportError(null);
    try {
      const result = await api().signalChainUpdate(id, { body });
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      cancelEditSignal();
      await loadChain();
    } catch (err) {
      chat.reportError(err instanceof Error ? err.message : "Failed to save the signal");
    } finally {
      chainBusyRef.current = false;
      setSignalBusyId(null);
    }
  }

  /** Ask first: the signal leaves the chain, the row goes, and the record stays. */
  function onDeleteSignal(id: string) {
    setSignalMenuId(null);
    ask({
      title: "Delete signal",
      message: "The signal is hidden from the chain. Its record and messages stay in the vault.",
      confirmLabel: "Delete signal",
      destructive: true,
      run: () => void runDeleteSignal(id),
    });
  }

  async function runDeleteSignal(id: string) {
    if (chainBusyRef.current) return;
    chainBusyRef.current = true;
    setSignalBusyId(id);
    chat.reportError(null);
    try {
      const result = await api().signalChainDelete(id);
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      if (editingSignalId === id) cancelEditSignal();
      setSignalMenuId(null);
      await loadChain();
    } catch (err) {
      chat.reportError(err instanceof Error ? err.message : "Failed to delete the signal");
    } finally {
      chainBusyRef.current = false;
      setSignalBusyId(null);
    }
  }

  /**
   * The areas a signal can be assigned to: the unlocked ones, plus the one it
   * already names when that area has since been archived — the page makes the
   * same exception, so an archived assignment is shown rather than silently
   * dropped the moment this panel renders it.
   */
  function assignOptions(s: SignalRecord) {
    const options = domainNames.slice();
    if (s.domainSlug && !options.some((d) => d.slug === s.domainSlug)) {
      options.push({ slug: s.domainSlug, name: s.domainSlug });
    }
    return options;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (sending || (!draft.trim() && !receipt && attachments.length === 0)) return;
    // A promotion is mid-flight: keep the words in the field rather than clear
    // them for a send that would be refused (see `sendMessage`).
    if (promotingRef.current) return;
    const text = draft.trim();
    setDraft("");
    await sendMessage(text);
  }

  /**
   * The keyboard: the send key is the operator's choice, and the other key writes.
   *
   * The default is Enter as a newline and Ctrl/Cmd+Enter as the send: a prompt is
   * a paragraph, not a telegram, so the key the operator reaches for while writing
   * breaks the line rather than throwing the thought away half-written. Settings →
   * Composer can put the send back on plain Enter for a keyboard used to that;
   * Ctrl/Cmd+Enter sends in both modes, because the modified key is unambiguous.
   *
   * While a turn is running, the send key QUEUES. A prompt written against a live
   * turn is usually the next question, and injecting it into the answer already
   * being written is the destructive reading: the agent drops the paragraph it was
   * in. Steering is an explicit act — the **Steer** control beside the field — taken
   * by an operator who means to interrupt. The same key lands in the same queue in
   * a continued chat, whose transport has no steer field at all.
   *
   * Two presses are not sends at all. A held Enter repeats, and a repeated send
   * would fire a turn per repeat; and Enter during IME composition belongs to the
   * candidate list, not to the message box — committing a candidate deselects the
   * text and leaves the keydown on the field, so the press must be left alone.
   */
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey) return;
    if (e.repeat) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const modified = e.ctrlKey || e.metaKey;
    if (!modified && sendKey !== "enter") return;
    e.preventDefault();
    if (sending) {
      // The send key queues, and steering is never a keystroke: the **Steer**
      // control is the explicit door into the running turn. A continued chat
      // lands in the same queue, because its transport has no steer field.
      queueMessage(draft.trim());
      return;
    }
    if (!draft.trim() && !receipt && attachments.length === 0) return;
    // A promotion is mid-flight: the press waits, and the words stay in the
    // field rather than being cleared for a send that would be refused.
    if (promotingRef.current) return;
    const text = draft.trim();
    setDraft("");
    void sendMessage(text);
  }

  /**
   * Interrupt the open chat's live turn. The gateway stops the run cooperatively
   * and the stream closes on its own, which is what clears `sending` — nothing
   * here pretends the turn ended locally.
   */
  async function stopRun() {
    if (!sessionId) return;
    await chat.stopRun(sessionId);
  }

  /**
   * Rename, pin or archive one chat. All three are durable Hermes-side flags, so
   * the store writes them back to the gateway and Hermes Desktop sees the same
   * state. The row is patched from the patch itself, never from the reply: the
   * reply carries no `preview` and no `last_active`.
   */
  async function patchSession(
    id: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ): Promise<boolean> {
    return chat.patchSession(id, patch);
  }

  async function togglePin() {
    if (!activeSession) return;
    await patchSession(activeSession.id, { pinned: !activeSession.pinned });
  }

  async function archiveActive() {
    if (!sessionId) return;
    await patchSession(sessionId, { archived: true });
  }

  function startRename() {
    if (!activeSession) return;
    renameCancelledRef.current = false;
    setRenameDraft(sessionLabel(activeSession));
    setRenaming(true);
  }

  function cancelRename() {
    renameCancelledRef.current = true;
    setRenaming(false);
    setRenameDraft("");
  }

  /**
   * Take the job-name suggestion in one press: the chip sits outside the form
   * so it never re-adds Save/Cancel keys, its mousedown is already prevented so
   * the input does not blur and commit the half-typed draft first, and the
   * write is the same durable title patch the field's blur saves.
   */
  async function applyRenameSuggestion(title: string) {
    const id = sessionId;
    if (!id) return;
    renameCancelledRef.current = true;
    setRenaming(false);
    setRenameDraft("");
    await patchSession(id, { title });
  }

  /**
   * Save the name the field holds. Clicking anywhere outside the field is the
   * save — there is no Save button to press — and Enter blurs the field so it
   * takes the same path. A blur that follows Escape is the cancel, not a save;
   * an unchanged or empty name writes nothing.
   */
  async function commitRename() {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    const id = sessionId;
    if (!id) return;
    const title = renameDraft.trim();
    setRenaming(false);
    setRenameDraft("");
    if (!title || title === activeLabel) return;
    await patchSession(id, { title });
  }

  /**
   * Right-clicking a tab opens its verbs where the pointer is. The browser's own
   * menu never draws over the app: these are the same commands the sidebar's row
   * menu names, scoped to the tab — a pinned tab offers only the way out of the
   * band, because pinning, renaming, archiving and deleting are the unpinned
   * tab's business here.
   */
  function openTabMenu(
    event: MouseEvent<HTMLDivElement>,
    id: string,
    pinned: boolean,
  ): void {
    event.preventDefault();
    setTabMenu({ id, pinned, x: event.clientX, y: event.clientY });
  }

  /**
   * The browser's other tab gesture: the middle button closes the tab under the
   * pointer. A pinned tab is not a closable tab — Unpin is the way out of the
   * band, exactly as the close control's absence says — so that press is
   * swallowed but closes nothing. Swallowing matters on Linux, where a middle
   * press otherwise starts X11's primary-selection paste or autoscroll.
   */
  function closeTabOnMiddlePress(
    event: MouseEvent<HTMLDivElement>,
    id: string,
    pinned: boolean,
  ): void {
    if (event.button !== 1) return;
    event.preventDefault();
    if (!pinned) chat.closeTab(id);
  }

  /** Close the tab menu, whether or not it was up. */
  function closeTabMenu(): void {
    setTabMenu(null);
  }

  /** Drop one chat out of the pinned band: the pin leaves its leading slot. */
  function unpinTab(id: string): void {
    closeTabMenu();
    void patchSession(id, { pinned: false });
  }

  /** Raise one chat into the pinned band: its leading slot becomes the pin. */
  function pinTab(id: string): void {
    closeTabMenu();
    void patchSession(id, { pinned: true });
  }

  /**
   * Rename from a tab's menu. The field lives in the thread header, so the chat
   * is brought to the front first and the pending id tells the session-change
   * effect above to open the field on it — the same field, and the same write,
   * the header's pencil uses.
   */
  function renameTab(id: string): void {
    closeTabMenu();
    if (id === sessionId) {
      startRename();
      return;
    }
    pendingRenameRef.current = id;
    void openSession(id);
  }

  /** Archive one chat from its tab, as the sidebar's menu does. */
  function archiveTab(id: string): void {
    closeTabMenu();
    void patchSession(id, { archived: true });
  }

  /**
   * Delete one chat from its tab. The question is the app's own dialog and says
   * exactly what the sidebar's delete says: the chat leaves Hermes everywhere,
   * and there is no undo.
   */
  function deleteTab(id: string): void {
    closeTabMenu();
    const row = sessions.find((s) => s.id === id) ?? null;
    const label = row ? sessionLabel(row) : "Chat";
    ask({
      title: "Delete chat",
      message: `Delete "${label}"? Its messages leave Hermes everywhere, and this cannot be undone.`,
      confirmLabel: "Delete chat",
      destructive: true,
      run: () => void chat.deleteChat(id),
    });
  }

  /**
   * The id of the blank chat the "New chat" slot lands on, or null when the
   * gateway refused to make one. Returning the id is what lets a saved question
   * be sent in the same gesture: the state setter would not be visible to the
   * caller until the next render.
   */
  async function newSession(): Promise<string | null> {
    const id = await chat.newChat();
    // The slot has one case no state change can signal: the blank chat it lands
    // on may already be the open one, so neither the surface nor the session
    // moves and the caret effect never fires. The gesture still asked for the
    // field, so hand it over here.
    focusComposer();
    return id;
  }

  /**
   * One-click start: send a saved question as the first turn of the blank chat
   * the operator is looking at. If the dock is on the thread with no session
   * yet — a card handover, or a list view that lost its chat — the chat is made
   * first, so the button never looks like it did nothing.
   */
  async function askStarter(question: ChatQuestion): Promise<void> {
    if (sending) return;
    const target = sessionId ?? (await chat.newChat());
    if (!target) return;
    await sendMessage(question.text, target);
  }

  /**
   * The onboarding cards' three writes, and the two interview kickoffs.
   *
   * The dock's own turns are the operator speaking: *Begin* starts the record
   * and then sends "I'm ready to begin the interview." through the composer's
   * send path, so the transcript shows the operator's own bubble and the
   * companion answers it like any other turn. Nothing here fabricates a reply.
   */
  async function beginOnboarding(): Promise<void> {
    if (onboardingBusy) return;
    setOnboardingBusy(true);
    chat.reportError(null);
    try {
      const result = await api().onboardingStart();
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      await refresh();
      await sendMessage("I'm ready to begin the interview.");
    } catch (err) {
      chat.reportError(
        err instanceof Error ? err.message : "Could not begin the interview",
      );
    } finally {
      setOnboardingBusy(false);
    }
  }

  async function continueOnboarding(): Promise<void> {
    if (onboardingBusy) return;
    setOnboardingBusy(true);
    chat.reportError(null);
    try {
      // Idempotent on the engine side: an open record is left exactly as it is.
      const result = await api().onboardingStart();
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      await refresh();
      await sendMessage("Let's continue the interview.");
    } catch (err) {
      chat.reportError(
        err instanceof Error ? err.message : "Could not continue the interview",
      );
    } finally {
      setOnboardingBusy(false);
    }
  }

  /**
   * Acknowledge the announcement: the companion has already opened the areas
   * and written the receipt, so this only clears the receipt. The record stays
   * completed and the card never returns.
   */
  async function acknowledgeOnboarding(): Promise<void> {
    if (onboardingBusy) return;
    setOnboardingBusy(true);
    chat.reportError(null);
    try {
      const result = await api().onboardingDiscard();
      if (!result.ok) {
        chat.reportError(result.error);
        return;
      }
      await refresh();
    } catch (err) {
      chat.reportError(
        err instanceof Error ? err.message : "Could not close the announcement",
      );
    } finally {
      setOnboardingBusy(false);
    }
  }

  /**
   * The companion opens the areas through its own tool, in the main process,
   * not through an IPC call the dock made, so the vault's data revision is the
   * only announcement that the receipt (and with it the opened card) exists.
   *
   * Listen while the record is unfinished or a receipt is still on screen.
   * A re-read is cheap, and the announcement keeps no local state to lose: the
   * old confirmation card's ticked lines were the only thing a refresh could
   * have reset. Once the receipt is acknowledged and the record is completed the
   * watcher detaches for good.
   */
  useEffect(() => {
    if (!open || view !== "thread") return;
    const record = snapshot?.onboarding;
    if (!record) return;
    if (record.status === "completed" && snapshot.onboardingProposal === null) {
      return;
    }
    let stopped = false;
    let stop: (() => void) | undefined;
    try {
      stop = api().onVaultDataChanged(() => {
        if (!stopped) void refresh();
      });
    } catch {
      // No bridge (a harness page): the card still appears on the next turn or
      // the next launch, which is the old behaviour.
      stop = undefined;
    }
    return () => {
      stopped = true;
      stop?.();
    };
  }, [open, view, snapshot?.onboarding?.status, snapshot?.onboardingProposal, refresh]);

  /**
   * One signal: its stamp on the rail, the message beside it, and the
   * assignment picker under the message. Two blocks and a picker — the date
   * box is the only thing that repeats down the column, so it is what the
   * dashed thread runs through.
   */
  function signalRow(s: SignalRecord) {
    const when = signalStampWhen(s.createdAt);
    const editing = editingSignalId === s.id;
    const menuOpen = signalMenuId === s.id;
    const busy = signalBusyId === s.id;
    return (
      <li key={s.id} className="chat-panel__chain-item">
        <div className="chat-panel__chain-rail">
          <time className="chat-panel__chain-stamp" dateTime={s.createdAt}>
            <span className="chat-panel__chain-stamp-day">{when.day}</span>
            <span className="chat-panel__chain-stamp-time">{when.time}</span>
          </time>
        </div>
        <div className="chat-panel__chain-message">
          {s.title ? (
            <h3 className="chat-panel__chain-title">{s.title}</h3>
          ) : null}
          {editing ? (
            <form
              className="chat-panel__chain-edit"
              onSubmit={(e) => {
                e.preventDefault();
                void onSaveSignal(s.id);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                cancelEditSignal();
              }}
            >
              <textarea
                className="chat-panel__chain-edit-input"
                aria-label="Edit signal"
                value={signalDraft}
                rows={3}
                autoFocus
                onChange={(e) => setSignalDraft(e.target.value)}
                onKeyDown={onComposerKeyDown}
              />
              <div className="chat-panel__chain-edit-actions">
                <button
                  type="submit"
                  className="chat-panel__text-btn"
                  disabled={busy || signalDraft.trim().length === 0}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="chat-panel__text-btn"
                  disabled={busy}
                  onClick={cancelEditSignal}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              {s.attachment?.kind === "image" ? (
                <span className="chat-panel__chain-image-wrap">
                  {signalImageUrls[s.attachment.relPath] ? (
                    <img
                      className="chat-panel__chain-image"
                      src={signalImageUrls[s.attachment.relPath]}
                      alt={s.body.trim() || s.attachment.name}
                      loading="lazy"
                      width={s.attachment.width ?? undefined}
                      height={s.attachment.height ?? undefined}
                    />
                  ) : (
                    <span className="chat-panel__chain-image-missing muted">
                      {missingSignalImages[s.attachment.relPath]
                        ? "Picture missing from the vault."
                        : "Loading picture…"}
                    </span>
                  )}
                </span>
              ) : null}
              {s.attachment?.kind === "link" ? (
                <a
                  className="chat-panel__chain-link"
                  href={s.attachment.url}
                  target="_blank"
                  rel="noreferrer"
                  title={s.attachment.url}
                >
                  <Link2 size={13} aria-hidden />
                  <span>{linkHost(s.attachment.url) || s.attachment.url}</span>
                </a>
              ) : null}
              {s.body ? (
                <p className="chat-panel__chain-body">{s.body}</p>
              ) : null}
              <button
                type="button"
                className="chat-panel__chain-menu-btn"
                aria-label="Signal actions"
                title="Signal actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => toggleSignalMenu(s.id)}
              >
                <MoreVertical size={14} aria-hidden />
              </button>
              {menuOpen ? (
                <div className="chat-panel__chain-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="Edit signal"
                    disabled={busy}
                    onClick={() => startEditSignal(s)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="Delete signal"
                    disabled={busy}
                    onClick={() => void onDeleteSignal(s.id)}
                  >
                    Delete
                  </button>
                </div>
              ) : null}
            </>
          )}
          {/*
            The area picker belongs to the capture, not to the panel under it:
            it sits inside the card, after what the card says, at half the
            card's width. The page's row keeps its picks on the row for the
            same reason — what it is filed under is part of the row, not a
            second bar beneath it.
          */}
          <select
            className="chat-panel__chain-assign"
            aria-label="Assign to area"
            value={s.domainSlug ?? ""}
            disabled={busy || editing}
            onChange={(e) => void onAssignSignal(s.id, e.target.value.trim() || null)}
          >
            <option value="">Life (general)</option>
            {assignOptions(s).map((d) => (
              <option key={d.slug} value={d.slug}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      </li>
    );
  }

  const defaultModelLabel = modelCatalog?.current.model
    ? shortModelLabel(modelCatalog.current.model)
    : "";
  /*
    A chat the provider has retired the model of. Its turns fail on the gateway
    before any model call — which is why the operator sees their message go up and
    no answer arrive — so the dock says what happened and offers the one click
    that moves the chat onto the profile's current model.

    A continued chat is never offered that repair: it keeps running on the model
    its gateway session was started with, and the WebSocket door carries no
    per-turn model pick, so a "use the default model" button would promise a
    control this transport does not have. Its model is read off the disabled
    pill instead, read-only.
  */
  const modelRepairBanner =
    chatModelRetired && defaultModelLabel && !continuable ? (
      <div className="chat-panel__error chat-panel__model-repair" role="status" data-testid="chat-model-repair">
        <p>
          This chat's model (<strong>{activeChatModel}</strong>) is no longer offered by
          this profile, so it cannot answer. Move it to the model this profile uses now.
        </p>
        <div className="chat-panel__error-actions">
          <button
            type="button"
            className="chat-panel__text-btn"
            data-testid="chat-model-repair-use-default"
            disabled={sending}
            onClick={() => void repairChatModel()}
          >
            Use {modelCatalog?.current.model ?? defaultModelLabel}
          </button>
        </div>
      </div>
    ) : null;

  const errorBanner = error ? (
    <div className="chat-panel__error" role="alert">
      <p>{error}</p>
      <div className="chat-panel__error-actions">
        <Link to="/settings" className="chat-panel__link">
          Open Settings
        </Link>
        <button
          type="button"
          className="chat-panel__text-btn"
          onClick={() => chat.dismissError(sessionId)}
        >
          Dismiss
        </button>
      </div>
    </div>
  ) : null;

  /*
    Collapsed, the dock is not a narrow pane: it leaves the grid entirely and
    becomes one floating mark on the page it gave its column back to. The mark is
    the agent's own — the Nous girl — and the button is the way back in; the
    dock's bottom action bar carries the matching way out. Keeping the component
    mounted here is deliberate: the thread, the draft and the pending receipt
    survive the collapse, because only the chip's paint changes, not its state.
  */
  if (!open) {
    return (
      <>
        <button
          type="button"
          className="chat-launcher"
          data-testid="chat-launcher"
          onClick={() => onOpenChange(true)}
          aria-label="Open Hermes chat"
          title="Open Hermes chat"
        >
          <span className="chat-launcher__mark" aria-hidden />
        </button>
        {/* The dock's own confirmation, rendered beside the launcher so a
            question already asked is not stranded by a collapse. */}
        {dialog}
      </>
    );
  }

  /*
    The reading settings the transcript wears: the size and line spacing the
    operator picked in Settings → Chat display or with the dock's zoom keys.
    Published as the two custom properties the stylesheet multiplies the
    transcript's type by, so every prose surface moves together.
  */
  const readingVariables = {
    "--chat-reading-scale": String(
      (reading?.zoom ?? DEFAULT_CHAT_DISPLAY_SETTINGS.zoom) / 100,
    ),
    "--chat-reading-line": String(
      reading?.lineSpacing ?? DEFAULT_CHAT_DISPLAY_SETTINGS.lineSpacing,
    ),
  } as CSSProperties;

  return (
    <aside
      ref={panelRef}
      className="chat-panel"
      role="complementary"
      aria-label={`${companionName} chat`}
      data-chat-surface={view}
      data-agent-rail={railAgentPicker ? "true" : undefined}
      style={readingVariables}
      onClick={onPanelClick}
    >
        <div className="chat-panel__open">
          {/*
            The open chats, as tabs, in the dock's top band. The strip leads the
            dock — above the thread's header — so the chats in the air are the
            first thing the operator sees, and the name row below belongs to the
            tab in front, the way a browser draws its tabs above the page. The
            browser's tab gestures come with it: a middle click on a tab closes
            it, and Ctrl/Cmd+W closes the one in front (that key lives in the
            shortcut runner, because only it can see the strip and stand down
            under a modal or a recording row).

            It is drawn whenever the thread has a tab, even a single one: the
            plus at its trailing edge is the second tab's door, and a strip that
            only appeared once a second tab existed would hide that door behind
            the very gesture it exists for.

            A live tab's dot pulses, a tab waiting on an approval keeps a ring,
            and the close control stops a turn before it drops the tab. The
            pinned band leads the strip: a pinned tab leads with the pin in the
            slot a plain tab spends on its status mark, then wears the chat's
            name like any other tab, and keeps no close control — the way out of
            the band is the menu's Unpin, so a pin is never dropped by a stray
            press. A pin is a durable Hermes flag rather than a strip-local
            decoration, so a pinned chat has a tab even on a launch where it was
            never opened — which is why the strip shows with a single pinned
            chat and nothing else open. Right-click opens that menu on any tab.
          */}
          {view === "thread" && tabIds.length > 0 ? (
            <div
              className="chat-panel__tabs"
              role="tablist"
              aria-label="Open chats"
              data-reordering={tabDrag.draggingId ? "true" : undefined}
              ref={tabsRef}
            >
              {shownTabIds.map((id) => {
                const row = sessions.find((s) => s.id === id) ?? null;
                const tabRun = chat.runOf(id);
                const label = row ? sessionLabel(row) : "Chat";
                const pinned = row?.pinned === true;
                const live = tabRun.sending;
                const waiting = tabRun.approval !== null;
                // A kickoff chat wears the mark of the work that started it
                // instead of the plain status dot.
                const iconKind = chat.sessionIcons[id] ?? null;
                const Icon = iconKind ? SESSION_ICON[iconKind] : null;
                // A chat from another surface leads with that platform's mark,
                // the same one the Chats row wears (see lib/platform-mark.tsx).
                const PlatformMark = row ? platformMarkFor(row.source) : null;
                const linkedTaskBadge = describeLinkedTasks(
                  linkedTasksByChat.get(id) ?? [],
                );
                const hasLinkedTask = linkedTaskBadge !== null;
                const LeadingExtraIcon = pinned
                  ? null
                  : iconKind && iconKind !== "task"
                    ? Icon
                    : iconKind === "task"
                      ? null
                      : PlatformMark;
                const taskIndicatorInMark =
                  !pinned && hasLinkedTask && !LeadingExtraIcon;
                return (
                  <div
                    key={id}
                    role="presentation"
                    data-tab-id={id}
                    data-icon={iconKind ?? undefined}
                    data-linked-task={hasLinkedTask ? "true" : undefined}
                    data-linked-task-count={
                      hasLinkedTask ? linkedTaskBadge.count : undefined
                    }
                    data-source={
                      row && isContinuableSession(row) ? row.source : undefined
                    }
                    className={[
                      "chat-panel__tab",
                      pinned ? "chat-panel__tab--pinned" : "",
                      id === sessionId ? "chat-panel__tab--active" : "",
                      live ? "chat-panel__tab--live" : "",
                      tabDrag.draggingId === id ? "chat-panel__tab--dragging" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    data-pinned={pinned || undefined}
                    data-live={live || undefined}
                    data-approval={waiting || undefined}
                    data-dragging={tabDrag.draggingId === id ? "true" : undefined}
                    onContextMenu={(e) => openTabMenu(e, id, pinned)}
                    onAuxClick={(e) => closeTabOnMiddlePress(e, id, pinned)}
                    onPointerDown={(e) => tabDrag.onTabPointerDown(e, id)}
                    onMouseDown={(e) => {
                      // The press half of the middle-click close: without this
                      // the browser's autoscroll quest starts under the strip.
                      if (e.button === 1) e.preventDefault();
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={id === sessionId}
                      className="chat-panel__tab-main"
                      aria-label={pinned ? `${label} — pinned tab` : undefined}
                      title={
                        pinned
                          ? `${label} — pinned tab`
                          : `${label} — middle-click to close`
                      }
                      onClick={() => {
                        if (tabDrag.consumeClick()) return;
                        if (id === sessionId) {
                          setView("thread");
                          return;
                        }
                        void openSession(id);
                      }}
                    >
                      {pinned ? (
                        /*
                          A pinned tab leads with the pin itself, in the slot a
                          plain tab spends on its status mark, and then wears the
                          chat's name like any other tab. The pin is what makes a
                          tab pinned, not a square that hides the name; the live
                          and approval states paint the pin the way they paint a
                          status dot. It keeps no close control: a pin is never
                          dropped by a stray press, only by the menu's Unpin.
                        */
                        <span className="chat-panel__tab-mark" aria-hidden>
                          <Pin
                            className="chat-panel__tab-pin"
                            size={11}
                            fill="currentColor"
                          />
                        </span>
                      ) : (
                        /*
                          The tab's leading mark: mirrors the sidebar row. A
                          linked-task chat without another leading icon places
                          its task indicator right in this slot; a chat with
                          another origin/platform icon leads with that icon and
                          places the task indicator immediately after it.
                        */
                        <span
                          className={
                            taskIndicatorInMark
                              ? "chat-panel__tab-mark chat-panel__tab-mark--task"
                              : "chat-panel__tab-mark"
                          }
                          aria-hidden={taskIndicatorInMark ? undefined : true}
                        >
                          {LeadingExtraIcon ? (
                            <LeadingExtraIcon
                              className="chat-panel__tab-icon"
                              size={11}
                            />
                          ) : taskIndicatorInMark && linkedTaskBadge ? (
                            <span
                              className="chat-panel__tab-task-indicator"
                              data-testid="chat-tab-task-indicator"
                              data-task-count={linkedTaskBadge.count}
                              data-task-state={linkedTaskBadge.state}
                              title={linkedTaskBadge.label}
                              aria-label={linkedTaskBadge.label}
                            >
                              <ListTodo
                                className="chat-panel__tab-icon chat-panel__tab-task-icon"
                                size={11}
                                aria-hidden
                              />
                              {linkedTaskBadge.count > 1 ? (
                                <span className="chat-panel__tab-task-indicator-count">
                                  {linkedTaskBadge.count}
                                </span>
                              ) : null}
                            </span>
                          ) : Icon ? (
                            <Icon className="chat-panel__tab-icon" size={11} />
                          ) : (
                            <span className="chat-panel__tab-dot" />
                          )}
                        </span>
                      )}
                      {hasLinkedTask && !taskIndicatorInMark && linkedTaskBadge ? (
                        <span
                          className="chat-panel__tab-task-indicator chat-panel__tab-task-indicator--paired"
                          data-testid="chat-tab-task-indicator"
                          data-task-count={linkedTaskBadge.count}
                          data-task-state={linkedTaskBadge.state}
                          title={linkedTaskBadge.label}
                          aria-label={linkedTaskBadge.label}
                        >
                          <ListTodo
                            className="chat-panel__tab-task-icon"
                            size={11}
                            aria-hidden
                          />
                          {linkedTaskBadge.count > 1 ? (
                            <span className="chat-panel__tab-task-indicator-count">
                              {linkedTaskBadge.count}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                      <span className="chat-panel__tab-label">{label}</span>
                    </button>
                    {pinned ? null : (
                      <button
                        type="button"
                        className="chat-panel__tab-close"
                        aria-label={`Close ${label}`}
                        title={`Close ${label}`}
                        onClick={() => chat.closeTab(id)}
                      >
                        <X size={11} aria-hidden />
                      </button>
                    )}
                  </div>
                );
              })}
              {/*
                The strip's own door: a new blank conversation in a tab of its
                own, beside the chat in front. It is the sidebar's New chat slot
                in miniature — the same store action, the same one-blank-at-a-
                time rule — and it sits in the tab flow directly after the last
                tab, where the next tab will appear, rather than parked on the
                band's trailing edge. The strip's slack falls after the plus: the
                strip is the chats, and the full-screen door lives in the bottom
                action bar, where the dock keeps its other chrome.
              */}
              <button
                type="button"
                className="chat-panel__tab-new"
                aria-label="New chat tab"
                title="New chat tab"
                onClick={() => void newSession()}
              >
                <Plus size={13} aria-hidden />
              </button>
            </div>
          ) : null}
          {view === "chain" ? (
            <div className="chat-panel__header chat-panel__header--chain">
              {/*
                The surface's name, marked by the rail's own Notebox glyph and
                centred on the band: this is the dock's one page, so the heading
                is a label for the column rather than a title pinned left of a
                control. The full-screen door lives in the bottom action bar
                now, so the band carries nothing but its name.
              */}
              <div className="chat-panel__chain-heading">
                <Inbox size={15} aria-hidden />
                <p className="chat-panel__heading">Notebox</p>
              </div>
            </div>
          ) : view === "shortcuts" ? (
            /*
              The dock's bottom bar opens this page onto the panel. It
              shares the thread's header shape — a way back, the page's name, and
              the one control the page needs — but its body is a reference, not a
              conversation, so there is no composer under it and the tab strip
              is not drawn with it.
            */
            <div className="chat-panel__header chat-panel__header--shortcuts">
              <button
                type="button"
                className="chat-panel__icon-btn"
                aria-label="Back to chat"
                title="Back to chat"
                onClick={() => setView("thread")}
              >
                <ArrowLeft size={16} aria-hidden />
              </button>
              <p className="chat-panel__heading chat-panel__heading--thread">
                Keyboard shortcuts
              </p>
              <div className="chat-panel__header-actions">
                <Link
                  to="/settings?tab=shortcuts"
                  className="chat-panel__icon-btn"
                  aria-label="Change keyboard shortcuts in Settings"
                  title="Change in Settings"
                >
                  <Pencil size={16} aria-hidden />
                </Link>
              </div>
            </div>
          ) : view === "display" ? (
            /*
              The chat display page wears the shortcuts page's header shape: a
              way back, the page's name, and no composer or tab strip under it.
              It keeps no door into Settings: every control the page owns is
              here, and the button that opened it must not become a second way
              out of the dock.
            */
            <div className="chat-panel__header chat-panel__header--display">
              <button
                type="button"
                className="chat-panel__icon-btn"
                aria-label="Back to chat"
                title="Back to chat"
                onClick={() => setView("thread")}
              >
                <ArrowLeft size={16} aria-hidden />
              </button>
              <p className="chat-panel__heading chat-panel__heading--thread">
                Chat display
              </p>
            </div>
          ) : (
            <div
              className="chat-panel__header chat-panel__header--thread"
              data-continuable={continuable ? "true" : undefined}
              data-source={continuable ? activeSession?.source : undefined}
            >
              {renaming ? (
                <form
                  className="chat-panel__rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commitRename();
                  }}
                >
                  <input
                    className="chat-panel__rename-input"
                    data-testid="chat-name-input"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={() => void commitRename()}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === "Escape") {
                        e.preventDefault();
                        cancelRename();
                        return;
                      }
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    aria-label="Chat name"
                    autoFocus
                  />
                </form>
              ) : (
                /*
                  The name row is the name itself, not a band and not a box: the
                  tab above already names the chat, so this row is the caption
                  hung flush off the strip's bottom edge. Resting state is plain
                  neutral-gray text with no outline and no pencil — the whole
                  name is the control. Clicking it opens the field in place; the
                  field's blur (clicking anywhere else) is the save, and Escape
                  is the cancel. The tab's right-click Rename opens the same
                  field.
                */
                <button
                  type="button"
                  className="chat-panel__name"
                  data-testid="chat-name-chip"
                  aria-label={`Rename ${activeLabel}`}
                  title="Rename chat"
                  onClick={startRename}
                >
                  <span
                    className="chat-panel__heading chat-panel__heading--thread"
                    title={activeLabel}
                  >
                    {activeLabel}
                  </span>
                </button>
              )}
              {renaming && visibleJobSuggestion ? (
                <button
                  type="button"
                  className="chat-panel__rename-suggestion"
                  data-testid="chat-rename-job-suggestion"
                  title={`Name by job: ${visibleJobSuggestion}`}
                  aria-label={`Name by job: ${visibleJobSuggestion}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void applyRenameSuggestion(visibleJobSuggestion)}
                >
                  <span className="chat-panel__rename-suggestion-prefix">
                    Name by job
                  </span>
                  {" · "}
                  <span className="chat-panel__rename-suggestion-value">
                    {visibleJobSuggestion}
                  </span>
                </button>
              ) : null}
              {/*
                The surface this conversation came from, worn beside the name.
                It is a label, not a control: it answers "why does this chat
                already have history I did not write here?" without a banner or
                a second transcript. The tooltip says the one thing the label
                cannot: this is the same conversation continued from there, not
                a copy of it. Only a chat another surface owns wears it — an
                api_server chat is this app's own and has no surface to name.
              */}
              {continuable ? (
                <span
                  className={
                    SourceMark
                      ? "chat-panel__source chat-panel__source--mark"
                      : "chat-panel__source"
                  }
                  data-source={activeSession?.source}
                  role="img"
                  aria-label={`Continued from ${sourceLabel}: the same conversation, continued here, not copied`}
                  title={`Started on ${sourceLabel} — this is the same conversation, continued here, not copied.`}
                >
                  {SourceMark ? (
                    <>
                      <SourceMark className="chat-panel__source-mark" size={12} />
                      {/* The chip's accessible name is the aria-label above; the
                          word stays in the DOM for tests and for a screen reader
                          that reads the chip's text, but never paints. */}
                      <span className="visually-hidden">{sourceLabel}</span>
                    </>
                  ) : (
                    <>
                      <MessageSquareShare size={11} aria-hidden />
                      <span className="chat-panel__source-label">{sourceLabel}</span>
                    </>
                  )}
                </span>
              ) : null}
              {/*
                One line under the name: the harness in front, and what this chat
                is doing. It is a caption, not a banner — the same muted type as
                the name — because "queued" and "offline" are facts about the chat,
                not incidents. A chat that is ready shows only its harness, so the
                line is quiet in the ordinary case and loud exactly when something
                is waiting on the operator.
              */}
              <span
                className="chat-panel__chat-status"
                data-state={chatState}
                data-testid="chat-status-line"
                data-harness={companionContext?.harness ?? "hermes"}
                data-pending-decisions={
                  pendingDecisionCount > 0 ? pendingDecisionCount : undefined
                }
              >
                <span className="chat-panel__chat-harness">{harnessLabel}</span>
                {chatState === "working" ? (
                  <span className="chat-panel__chat-verdict" data-testid="chat-status-working">
                    Working{queued.length > 0 ? ` · ${queued.length} queued` : ""}
                  </span>
                ) : null}
                {chatState === "queued" ? (
                  <span className="chat-panel__chat-verdict" data-testid="chat-status-queued">
                    {queued.length} queued
                  </span>
                ) : null}
                {chatState === "needs-you" ? (
                  <span
                    className="chat-panel__chat-verdict"
                    data-testid="chat-status-needs-you"
                    data-count={pendingDecisionCount}
                  >
                    {pendingDecisionCount > 1
                      ? `Needs you · ${pendingDecisionCount}`
                      : "Needs you"}
                  </span>
                ) : null}
                {chatState === "offline" ? (
                  <span className="chat-panel__chat-verdict">Offline</span>
                ) : null}
                {chatState === "cannot-resume" ? (
                  <span className="chat-panel__chat-verdict">Cannot resume</span>
                ) : null}
              </span>
            </div>
          )}
          {/*
            The tab's menu, drawn at the pointer in the window's own coordinates.
            It is portalled to the document because the strip is a horizontal
            scroll port and the dock is a z-indexed column: a menu laid out
            inside either is clipped by the strip's edge or ordered under the
            shell's own paint. The layout effect above clamps it inside the
            window, and the stylesheet keeps it under the app's dialogs.
          */}
          {tabMenu
            ? createPortal(
                <div
                  className="chat-panel__tab-menu"
                  role="menu"
                  aria-label="Tab actions"
                  ref={tabMenuRef}
                  data-menu-for={tabMenu.pinned ? "pinned" : "unpinned"}
                  data-tab-id={tabMenu.id}
                  style={{
                    left: tabMenuPos?.left ?? tabMenu.x,
                    top: tabMenuPos?.top ?? tabMenu.y,
                    visibility: tabMenuPos ? "visible" : "hidden",
                  }}
                >
                  {tabMenu.pinned ? (
                    <button
                      type="button"
                      role="menuitem"
                      aria-label="Unpin chat"
                      onClick={() => unpinTab(tabMenu.id)}
                    >
                      <Pin size={12} fill="currentColor" aria-hidden /> Unpin
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Pin chat"
                        onClick={() => pinTab(tabMenu.id)}
                      >
                        <Pin size={12} aria-hidden /> Pin
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Rename chat"
                        onClick={() => renameTab(tabMenu.id)}
                      >
                        <Pencil size={12} aria-hidden /> Rename
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Archive chat"
                        onClick={() => archiveTab(tabMenu.id)}
                      >
                        <Archive size={12} aria-hidden /> Archive
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Delete chat"
                        className="chat-panel__tab-menu-danger"
                        onClick={() => deleteTab(tabMenu.id)}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>,
                document.body,
              )
            : null}

          {view === "thread" && linkedTasks.length > 0 ? (
            <div
              className="chat-panel__linked-tasks"
              data-testid="chat-linked-tasks"
              aria-label="Tasks linked to this chat"
            >
              <span className="chat-panel__linked-tasks-label">Tasks</span>
              <div className="chat-panel__linked-tasks-list">
                {linkedTasks.map((task) => (
                  <Link
                    key={task.id}
                    to={`/act?task=${encodeURIComponent(task.id)}`}
                    className={`chat-panel__linked-task chat-panel__linked-task--${task.column}`}
                    data-testid="chat-linked-task-pill"
                    data-task-id={task.id}
                    title={`Open "${task.title}" on Task Manager (${COLUMN_LABELS[task.column] ?? task.column})`}
                  >
                    <span className="chat-panel__linked-task-dot" aria-hidden />
                    <span className="chat-panel__linked-task-title">
                      {task.title}
                    </span>
                    <span className="chat-panel__linked-task-state">
                      {COLUMN_LABELS[task.column] ?? task.column}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <div className="chat-panel__body" ref={listRef} hidden={view !== "thread"}>
            {errorBanner}

            {approval ? (
              <div className="chat-panel__error" role="alertdialog">
                <p>{approval.summary}</p>
                <div className="chat-panel__error-actions">
                  <button
                    type="button"
                    className="chat-panel__text-btn"
                    onClick={() => {
                      if (!sessionId) return;
                      chat.approve(
                        sessionId,
                        approval.runId,
                        approval.requestId,
                        true,
                      );
                    }}
                  >
                    Allow once
                  </button>
                  <button
                    type="button"
                    className="chat-panel__text-btn"
                    onClick={() => {
                      if (!sessionId) return;
                      chat.approve(
                        sessionId,
                        approval.runId,
                        approval.requestId,
                        false,
                      );
                    }}
                  >
                    Deny
                  </button>
                </div>
              </div>
            ) : null}

            {turns.length === 0 && !sending ? (
              <div className="chat-panel__empty">
                <div className="chat-panel__empty-orb" aria-hidden />
                <p className="chat-panel__empty-title">{`Ask ${companionName}`}</p>
                <p className="chat-panel__empty-copy">
                  {companionContext?.harness === "pi"
                    ? `This is the built-in LifeQuest companion. Active area: ${domainName}.`
                    : `This is your LifeQuest companion on this vault's Hermes agent. Active area: ${domainName}.`}
                </p>
                {/*
                  The saved questions that fit this screen. One click sends the
                  question as the first turn, so a new chat can start from a
                  thought the operator has already phrased well. The chip names
                  the scope because a domain prompt and a page prompt can sit
                  side by side here.
                */}
                {starters.length > 0 ? (
                  <div className="chat-panel__starters" data-testid="chat-starters">
                    <p className="chat-panel__starters-title">Start with a question</p>
                    <ul className="chat-panel__starters-list">
                      {starters.map((question) => (
                        <li key={question.id}>
                          <button
                            type="button"
                            className="chat-panel__starter"
                            data-testid="chat-starter"
                            data-question-id={question.id}
                            disabled={sending}
                            onClick={() => void askStarter(question)}
                          >
                            <MessageCircleQuestion size={14} aria-hidden />
                            <span className="chat-panel__starter-text">
                              {question.text}
                            </span>
                            <span className="chat-panel__starter-scope">
                              {starterScopeLabel(question, snapshot?.domains ?? [])}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {/*
                      The way back to the page that writes these prompts. The
                      operator is looking at saved questions, so editing one —
                      or adding another — should not mean hunting through the
                      settings root for them. The link stays under the list,
                      where the choice was just made.
                    */}
                    <Link
                      to="/settings?tab=questions"
                      className="chat-panel__link chat-panel__starters-edit"
                      data-testid="chat-questions-settings-link"
                      aria-label="Edit the saved questions in Settings"
                    >
                      <Pencil size={12} aria-hidden />
                      Edit questions
                    </Link>
                  </div>
                ) : null}
                {/*
                  No saved question fits this screen. The way out is the page
                  that writes them, linked where the operator is already
                  looking — not the settings root, which opens Appearance and
                  says nothing about questions.
                */}
                {starters.length === 0 ? (
                  <div
                    className="chat-panel__empty-questions"
                    data-testid="chat-empty-questions"
                  >
                    <p className="chat-panel__empty-questions-title">
                      No questions set
                    </p>
                    <p className="chat-panel__empty-copy">
                      You can set your custom questions{" "}
                      <Link
                        to="/settings?tab=questions"
                        className="chat-panel__link"
                        data-testid="chat-questions-settings-link"
                        aria-label="Set your custom questions in Settings"
                      >
                        here
                      </Link>
                      .
                    </p>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="chat-panel__messages" aria-live="polite">
                <TurnTimeline
                  turns={turns}
                  capabilities={capabilities}
                  companionName={companionName}
                  latestTurnId={turns[turns.length - 1]?.turnId ?? null}
                  copied={copied}
                  onCopy={handleCopy}
                  onToggleFold={handleToggleFold}
                  onDecision={handleDecision}
                  goalName={goalNameOf}
                  domainName={domainNameOf}
                  sessionId={sessionId}
                  tasks={snapshot?.map?.tasks ?? []}
                  dismissedTaskProposals={dismissedTaskProposals}
                  onLinkTaskProposal={handleLinkTaskProposal}
                  onCreateTaskProposal={handleCreateTaskProposal}
                  onDismissTaskProposal={handleDismissTaskProposal}
                  speakingTurnId={tts.speakingTurnId}
                  onSpeakTurn={handleSpeakTurn}
                />
              </div>
            )}
          </div>

          {/*
            The chain, as the dock's third surface: its own composer below, and
            the same records the Life-Chain page shows. Rows carry their own
            controls — edit, delete, assign — because at two blocks per row they
            fit; the page still owns everything else a signal can become.
          */}
          <div
            className="chat-panel__body chat-panel__body--chain"
            ref={chainRef}
            hidden={view !== "chain"}
          >
            {errorBanner}
            {signalsLoaded && chainItems.length === 0 ? (
              <p className="chat-panel__chain-empty muted">
                {signals.length === 0
                  ? "Nothing on the chain yet. Write something below."
                  : "No Life (general) or matching signals in this area."}
              </p>
            ) : (
              <ul
                className="chat-panel__chain-list"
                aria-label="Notebox signals"
              >
                {chainItems.map(signalRow)}
              </ul>
            )}
          </div>

          {/*
            The shortcuts reference, as the dock's fourth surface: every movement
            and the keys it currently answers to, read from the same table the
            Settings page edits. It has no composer — there is nothing to send
            from a reference — and its one write path is the pencil in the header,
            which opens the editable page over the app.
          */}
          <div
            className="chat-panel__body chat-panel__body--shortcuts"
            hidden={view !== "shortcuts"}
          >
            {/* Mounted only while it is the surface: the page reads the
                shortcuts provider, and a shell mounted without one should not
                pay for a page it cannot show. */}
            {view === "shortcuts" ? <ChatShortcutsPage /> : null}
          </div>

          {/*
            The chat display settings, as the dock's fifth surface: the size and
            line spacing the transcript is read at, edited on the pane that wears
            them. It reads the same window-local pair Settings → Chat display
            edits, so the two surfaces cannot disagree; the page has no composer
            because there is nothing to send from a display setting.
          */}
          <div
            className="chat-panel__body chat-panel__body--display"
            hidden={view !== "display"}
          >
            {/* Mounted only while it is the surface, like the shortcuts page:
                it reads the display provider, and a shell without one should
                not pay for a page it cannot show. */}
            {view === "display" ? <ChatDisplayPage /> : null}
          </div>

          <div
            className="chat-panel__footer"
            hidden={view === "shortcuts" || view === "display"}
          >
            {/*
              The interview, above the composer rather than in the transcript:
              it is the app speaking, it must not scroll away with the
              conversation, and the thread's `aria-live` must not announce it as
              if the companion had said it. Thread surface only — the chain, the
              shortcuts reference and the chat display page have no interview to
              open.
            */}
            {view === "thread" ? (
              <OnboardingCards
                status={snapshot?.onboarding?.status ?? "completed"}
                proposal={snapshot?.onboardingProposal ?? null}
                busy={onboardingBusy}
                onBegin={() => void beginOnboarding()}
                onContinue={() => void continueOnboarding()}
                onAcknowledge={() => void acknowledgeOnboarding()}
              />
            ) : null}
            {/*
              The retired-model notice is dock chrome, not transcript: it sits
              above the composer under the scroll port so a long conversation
              cannot scroll the one explanation and its fix out of sight.
            */}
            {view === "thread" ? modelRepairBanner : null}
            {view === "chain" ? (
              /*
                The chain's composer: the same field, the same inline arrow, the
                same auto-grow cap — one composer idiom in the dock, two
                subjects. Only one of the two fields is ever mounted, so both
                can share `inputRef` and one height pass.
              */
              <form
                className="chat-panel__composer"
                onSubmit={(e) => void onChainSubmit(e)}
              >
                {/*
                  The link waiting to be logged, above the field: a pasted URL
                  becomes the capture's attachment, the same gesture the page's
                  own box takes, so it rides the composer rather than sitting in
                  the description as text. One attachment per capture, so a new
                  paste replaces this one.
                */}
                {chainLink ? (
                  <div
                    className="chat-panel__chain-link-chip"
                    data-testid="dock-chain-link-chip"
                  >
                    <Link2 size={13} aria-hidden />
                    <span className="chat-panel__chain-link-host">
                      {linkHost(chainLink) || chainLink}
                    </span>
                    <span className="chat-panel__chain-link-url">
                      {chainLink}
                    </span>
                    <button
                      type="button"
                      className="chat-panel__chain-link-remove"
                      aria-label="Remove the attached link"
                      title="Remove the attached link"
                      onClick={() => setChainLink(null)}
                      disabled={chainBusy}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </div>
                ) : null}
                <div
                  className={
                    chainControlVisible
                      ? "chat-panel__composer-row chat-panel__composer-row--control"
                      : "chat-panel__composer-row"
                  }
                >
                  <textarea
                    ref={inputRef}
                    className="chat-panel__composer-input"
                    placeholder="Log a signal…"
                    value={chainDraft}
                    onChange={(e) => setChainDraft(e.target.value)}
                    onKeyDown={onComposerKeyDown}
                    onPaste={onChainPaste}
                    disabled={chainBusy}
                    rows={2}
                    aria-label="Log a signal"
                    autoComplete="off"
                  />
                  {chainControlVisible ? (
                    <button
                      type="submit"
                      className="chat-panel__send"
                      data-state="send"
                      disabled={chainBusy || !chainSendable}
                      aria-label="Log signal"
                      title="Log signal"
                    >
                      <ArrowUp size={15} aria-hidden />
                    </button>
                  ) : null}
                </div>
                {/*
                  The chain composer's picker, on the same rule as the thread's:
                  the menu trigger floats in the gutter the form leaves, the
                  inline roster is a row under the field's own row. The chain has
                  no dock row to lead, so the under-row is the only place a
                  roster in the open can sit here — and it is the same place as
                  the thread's, which is the point. A rail roster mounts on the
                  dock's outer edge instead, so the composer is left clean.
                */}
                {railAgentPicker ? null : composerPicker}
              </form>
            ) : (
              <form
                className="chat-panel__composer"
                onSubmit={(e) => void onSubmit(e)}
                onDragOver={(e) => {
                  // Only a file drag needs the drop; text drags keep their
                  // native behaviour over the field.
                  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
                }}
                onDrop={(e) => {
                  // Anything dropped on the composer is an attachment, the way
                  // the plus takes it. A picture can then become the receipt
                  // from its chip, which is where the operator says what the
                  // picture MEANS; a clip or a document is simply carried.
                  const files = Array.from(e.dataTransfer?.files ?? []);
                  if (files.length === 0) return;
                  e.preventDefault();
                  for (const file of files) void attachFile(file);
                }}
              >
                {/*
                  Everything the next turn can be given, above the field, on
                  one line. Three arrangements share it:

                  - A review interview gets one tray. Its label is the period's
                    journal count (what the interview already carries) and its
                    state word is the page's, because the page starts out of
                    context there. The tray holds the review, the journal, the
                    cards and the page control, so a review chat never has to
                    explain an exception in a lone pill.
                  - An ordinary chat keeps the card pills and the page pill it
                    always had.
                  - A continued chat drops the cards and the tray: the
                    WebSocket door carries the prompt only. The page pill stays
                    in its "not sent" state, and the composer's one-line note
                    says why.
                */}
                <div className="chat-panel__contexts" data-testid="chat-context-pills">
                  {contextCards.length > 0 && !continuable && !reviewTray
                    ? contextCards.map((card) => (
                        <div
                          key={card.pin.id}
                          className="chat-panel__context"
                          data-testid="chat-context-pill"
                          data-context-pin-id={card.pin.id}
                        >
                          <MessageSquare size={12} aria-hidden />
                          <span className="chat-panel__context-label" title={card.label}>
                            {card.label}
                          </span>
                          <span className="chat-panel__context-kind">in context</span>
                          <button
                            type="button"
                            className="chat-panel__context-remove"
                            data-testid="chat-context-remove"
                            data-context-pin-id={card.pin.id}
                            aria-label={`Remove "${card.label}" from context`}
                            title="Remove card from context"
                            onClick={() => removeCardContext(card.pin.id)}
                          >
                            <X size={12} aria-hidden />
                          </button>
                        </div>
                      ))
                    : null}
                  {/*
                    The review interview's tray: the period it is bound to, the
                    journal days it carries, the cards this chat is about, and
                    the page's own on/off control. It replaces the loose card
                    and page pills for this chat, so the page's review-page
                    default is explained where it is toggled rather than in a
                    lone pill. A continued chat never carries the pack, so the
                    tray is absent rather than promising a context the turn
                    would not honour.
                  */}
                  {reviewTray ? (
                    <ReviewSourcesTray
                      journal={boundReviewJournal}
                      pageContext={pageContext}
                      setPageContextOn={setPageContextOn}
                      cards={contextCards}
                      removeCardContext={removeCardContext}
                    />
                  ) : null}
                  {/*
                    The screen the next turn will quote, beside the card pills.
                    It defaults to on and re-arms on every navigation, because
                    the failure it answers is an agent that offered to build a
                    card the screen was already showing. The five Review cadence
                    pages are the one exception: an interview is about the
                    period, so those pages start out of context and the pill
                    says why in its off state. The operator can turn it off
                    anywhere — sometimes the question is about something else —
                    and the pill stays on the line in its off state, because a
                    control that vanished when used could not be turned back
                    on. A continued chat never carries the screen: the pill is
                    disabled and reads "not sent" rather than promising state
                    the turn would not honour.
                  */}
                  {!reviewTray ? (
                    <button
                      type="button"
                      className="chat-panel__page"
                      data-state={pageContext.on && !continuable ? "on" : "off"}
                      data-testid="chat-page-context"
                      data-continued-disabled={continuable ? "true" : undefined}
                      disabled={continuable}
                      aria-pressed={pageContext.on && !continuable}
                      aria-label={
                        continuable
                          ? continuedPageReason
                          : pageContext.on
                            ? `Page context on: the ${pageContext.label} screen rides your next message`
                            : reviewPage
                              ? `Page context off: the ${pageContext.label} screen will not be sent. Review pages start out of context.`
                              : `Page context off: the ${pageContext.label} screen will not be sent`
                      }
                      title={
                        continuable
                          ? continuedPageReason
                          : pageContext.on
                            ? `The ${pageContext.label} screen is sent with your message — click to stop sending it`
                            : reviewPage
                              ? `The ${pageContext.label} screen is not sent — review pages start out of context. Click to send this one.`
                              : `The ${pageContext.label} screen is not sent — click to send it again`
                      }
                      onClick={() => setPageContextOn(!pageContext.on)}
                    >
                      {pageContext.on && !continuable ? (
                        <Eye size={12} aria-hidden />
                      ) : (
                        <EyeOff size={12} aria-hidden />
                      )}
                      <span
                        className="chat-panel__page-label"
                        data-testid="chat-page-context-label"
                      >
                        {pageContext.label}
                      </span>
                      <span className="chat-panel__page-kind">
                        {continuable
                          ? "not sent"
                          : pageContext.on
                            ? "in context"
                            : "off"}
                      </span>
                    </button>
                  ) : null}
                </div>
                {/*
                  The attachments waiting to ride this chat's next turn, above the
                  field: one chip per file, each with its own remove. They ride
                  the field rather than a panel of their own, because they belong
                  to the message being written — removing one is a small edit to
                  that message, not a change to the chat.
                */}
                {attachments.length > 0 ? (
                  <div
                    className="chat-panel__attachments"
                    data-testid="chat-attachments"
                  >
                    {attachments.map((attachment) => {
                      const canBeReceipt = receiptCandidate(attachment);
                      return (
                        <div
                          key={attachment.id}
                          className="chat-panel__attachment"
                          data-testid="chat-attachment"
                          data-attachment-kind={attachment.kind}
                          data-receipt-offer={canBeReceipt ? "true" : undefined}
                        >
                          {attachment.kind === "image" && attachment.previewUrl ? (
                            <img
                              className="chat-panel__attachment-thumb"
                              src={attachment.previewUrl}
                              alt=""
                            />
                          ) : (
                            <span className="chat-panel__attachment-icon" aria-hidden>
                              <Paperclip size={12} />
                            </span>
                          )}
                          <span className="chat-panel__attachment-name">
                            {attachment.name}
                          </span>
                          <span className="chat-panel__receipt-size">
                            {formatReceiptSize(attachment.size)}
                          </span>
                          {/* The picture's meaning is chosen here, after the
                              picker: one press moves it into the receipt slot
                              the ledger cites. Offered only for a JPEG/PNG in a
                              vault whose receipt store exists (kit installed,
                              Financial area live), and held while a turn or
                              another promotion is in flight; a picture the
                              store cannot prepare still says why. */}
                          {canBeReceipt ? (
                            <button
                              type="button"
                              className="chat-panel__attachment-receipt"
                              data-testid="chat-attachment-receipt"
                              aria-label={`Use ${attachment.name} as a receipt`}
                              title="Use this picture as a receipt — the ledger cites it as the transaction's source"
                              disabled={promotingId !== null || sending}
                              onClick={() => void useAsReceipt(attachment)}
                            >
                              Use as receipt
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="chat-panel__attachment-remove"
                            aria-label={`Remove ${attachment.name}`}
                            title={`Remove ${attachment.name}`}
                            disabled={promotingId === attachment.id}
                            onClick={() => removeAttachment(attachment.id)}
                          >
                            <X size={12} aria-hidden />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {/*
                  A chat that lives on another surface keeps its voice, but the
                  door it is continued through is narrower than the API's. This
                  is the one quiet line that says so — the conversation is the
                  same one, replies land where the surface's replies land, and
                  the two kinds of context card this composer usually carries
                  do not ride a continued turn. It is a sentence, not a warning
                  band: nothing here is broken, the chat is simply shared.
                */}
                {continuable ? (
                  <p
                    className="chat-panel__composer-note"
                    data-testid="chat-continued-note"
                    data-source={activeSession?.source}
                  >
                    <MessageSquareShare size={11} aria-hidden />
                    <span>{composerNote}</span>
                  </p>
                ) : null}
                {/*
                  The composer's own surface: one box around the field the
                  operator writes in and the control row that belongs to it.
                  The field rests on top; the row sits inside the box's bottom
                  edge. That is what makes the model and thinking picks, the
                  send control, the add control and the page pill part
                  of the composer rather than a footer line under it — and it is
                  why the accent ring is on this box instead of on the field.
                */}
                {/* A chat the vault refuses to vouch for still has two honest
                    exits, and this is where they live: next to the field the
                    operator would otherwise type into. Resuming moves the damaged
                    file aside — kept, never deleted — and rebuilds from the agent;
                    a new chat leaves it alone. Sending is off until they choose,
                    because a turn written on top of a damaged journal is a turn
                    nobody can read back. */}
                {cannotResume && sessionId ? (
                  <div
                    className="chat-panel__journal-refusal"
                    role="status"
                    data-testid="chat-cannot-resume"
                  >
                    <p className="chat-panel__journal-refusal-title">
                      This chat can&apos;t be resumed.
                    </p>
                    <p className="chat-panel__journal-refusal-copy">
                      {run.journalReason
                        ? `${run.journalReason}. Its saved history is damaged, so LifeQuest stopped rather than start an empty chat on top of it.`
                        : "Its saved history is damaged, so LifeQuest stopped rather than start an empty chat on top of it."}
                    </p>
                    <div className="chat-panel__journal-refusal-actions">
                      <button
                        type="button"
                        data-testid="chat-resume"
                        onClick={() => void chat.resumeChat(sessionId)}
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        data-testid="chat-new-from-refused"
                        onClick={() => void chat.newChat()}
                      >
                        New chat
                      </button>
                    </div>
                  </div>
                ) : null}
                {/* The vault refused to write, but the turn still streamed. One
                    quiet line says the chat is not being saved, so nobody trusts a
                    history that is not there. */}
                {run.journalSaveError && !cannotResume ? (
                  <p className="chat-panel__composer-note" data-testid="chat-not-saved">
                    <span>This chat isn&apos;t being saved — {run.journalSaveError}</span>
                  </p>
                ) : null}
                <PhoneDraftStrip drafts={phoneDrafts} onPrefill={askPhoneDraft} />
                {dictation.notice ? (
                  <div
                    className="chat-panel__dictate-notice"
                    role="status"
                    data-testid="chat-dictate-notice"
                  >
                    <span>{dictation.notice.message}</span>
                    {dictation.notice.needsModel ? (
                      <Link to="/settings?tab=voice">Settings → Voice</Link>
                    ) : null}
                    <button
                      type="button"
                      className="chat-panel__dictate-dismiss"
                      aria-label="Dismiss voice notice"
                      onClick={dictation.clearNotice}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </div>
                ) : null}
                {tts.error ? (
                  <div
                    className="chat-tts-notice"
                    role="status"
                    data-testid="chat-tts-notice"
                  >
                    <span>{tts.error}</span>
                    <Link to="/settings?tab=voice">Settings → Voice</Link>
                    <button
                      type="button"
                      aria-label="Dismiss voice notice"
                      onClick={tts.clearError}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </div>
                ) : null}
                <div className="chat-panel__composer-box">
                  <textarea
                    ref={inputRef}
                    className="chat-panel__composer-input chat-panel__composer-input--frameless"
                    placeholder={
                      sending
                        ? continuable
                          ? "Queue a message for the next turn…"
                          : "Queue a message — or Steer to interrupt…"
                        : `Message ${companionName}…`
                    }
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onKeyDown}
                    onPaste={(e) => {
                      // Any file pasted into the field becomes a general
                      // attachment, the same way the plus takes one. A squeezed
                      // screenshot is then one press from being a receipt (the
                      // chip's "use as receipt"), and the paste itself never
                      // decides what the picture means. Pasted text is left to
                      // the field's own handling.
                      const files = Array.from(e.clipboardData?.files ?? []);
                      if (files.length === 0) return;
                      e.preventDefault();
                      for (const file of files) void attachFile(file);
                    }}
                    disabled={!sessionId}
                    rows={2}
                    aria-label={`Message ${companionName}`}
                    autoComplete="off"
                  />
                  {/*
                    The row inside the box's bottom edge: the composer's own
                    controls, split by the work they do. The leading cluster is
                    what a turn carries and runs on — the add control, the model
                    and thinking picks, and the waiting receipt — at the bottom
                    left where the field starts. The trailing cluster is how the
                    turn goes: the send/stop control at the bottom right. The
                    page pill left this row for the context line above it.
                  */}
                  <div className="chat-panel__composer-dock">
                    <div className="chat-panel__composer-lead">
                      {/*
                        The composer's one file picker stays mounted here, hidden,
                        so the add control can open it and the change still lands
                        on the composer's own handler. It takes any media or file;
                        a picture's chip then offers to make it the turn's receipt,
                        because a receipt is a promise about the picture's meaning
                        and the operator makes that promise on the chip rather than
                        by choosing a second button before picking.
                      */}
                      <input
                        ref={attachmentInputRef}
                        className="chat-panel__attachment-input"
                        type="file"
                        multiple
                        aria-label="Attach a file"
                        data-testid="chat-attachment-input"
                        onChange={(e) => {
                          const files = Array.from(e.target.files ?? []);
                          for (const file of files) void attachFile(file);
                          // Clear the picker so choosing the same file twice
                          // still fires a change event.
                          e.target.value = "";
                        }}
                      />
                      {/*
                        The add control, at the bottom left of the composer: it
                        is the first gesture of the row, so it wears a circular
                        background — the one control-shaped spot the eye lands
                        on in a mostly type-only row — and takes any media or
                        file the operator picks.
                      */}
                      <button
                        type="button"
                        className="chat-panel__composer-plus"
                        data-testid="chat-attachment-button"
                        data-continued-disabled={continuable ? "true" : undefined}
                        disabled={!sessionId || continuable}
                        aria-label={continuable ? continuedFileReason : "Attach a file"}
                        title={continuable ? continuedFileReason : "Attach a file"}
                        onClick={() => attachmentInputRef.current?.click()}
                      >
                        <Plus size={15} aria-hidden />
                      </button>
                      {/*
                        The dock's version of the Hermes Desktop composer's model
                        and reasoning pills, in the spot the page pill used to
                        occupy beside the add control. Every control in it is
                        `type="button"` - nothing here can submit the field above
                        it. Absent entirely when the gateway served no catalog,
                        which leaves the add control and the receipt chip
                        carrying the left end of the row alone.
                      */}
                      <ComposerModelControls
                        catalog={modelCatalog}
                        disabled={sending || !sessionId}
                        sessionModel={activeChatSession?.model ?? null}
                        pick={runtimePick}
                        onChange={updateRuntimePick}
                        continuedReason={continuedPillReason}
                      />
                      <div className="chat-panel__receipts">
                        {receipt ? (
                          <div className="chat-panel__receipt">
                            <img
                              className="chat-panel__receipt-thumb"
                              src={receipt.previewUrl}
                              alt=""
                            />
                            <span className="chat-panel__receipt-name">{receipt.name}</span>
                            <span className="chat-panel__receipt-size">
                              {formatReceiptSize(receipt.size)}
                            </span>
                            <button
                              type="button"
                              className="chat-panel__receipt-remove"
                              aria-label="Remove receipt"
                              title="Remove receipt"
                              onClick={() => putReceipt(null)}
                            >
                              <X size={12} aria-hidden />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {/*
                      The turn's send control: the trailing end of the composer's
                      control row. It stays at the bottom right, where the operator
                      finishes a thought, and only appears once there is something
                      to send — an empty composer is a writing surface first.
                    */}
                    <div className="chat-panel__composer-trail">
                      <button
                        type="button"
                        className="chat-panel__dictate"
                        data-testid="chat-dictate-btn"
                        data-state={dictation.listening ? "listening" : "idle"}
                        disabled={!sessionId || cannotResume}
                        aria-pressed={dictation.listening}
                        aria-label={
                          dictation.listening
                            ? "Stop voice dictation"
                            : "Dictate with TinyASR"
                        }
                        title={
                          dictation.listening
                            ? "Stop voice dictation"
                            : "Dictate locally with TinyASR"
                        }
                        onClick={() => void dictation.toggle()}
                      >
                        {dictation.listening ? (
                          <MicOff size={15} aria-hidden />
                        ) : (
                          <Mic size={15} aria-hidden />
                        )}
                      </button>
                      {controlVisible ? (
                        <button
                          type={sending ? "button" : "submit"}
                          className="chat-panel__send"
                          data-state={sending ? "stop" : "send"}
                          disabled={sending ? !runId : !sessionId || cannotResume}
                          aria-label={sending ? "Stop this run" : "Send message"}
                          title={
                            sending
                              ? "Stop this run"
                              : cannotResume
                                ? "This chat can't be resumed — choose Resume or a new chat"
                                : "Send message"
                          }
                          onClick={sending ? () => void stopRun() : undefined}
                        >
                          {sending ? (
                            <span className="chat-panel__send-stop" aria-hidden />
                          ) : (
                            <ArrowUp size={15} aria-hidden />
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
                {/*
                  While a turn is running, the composer stays open and gains the
                  two ways a thought can follow the one that is already working.
                  The send key — Enter, or Ctrl/Cmd+Enter — writes the message into
                  the queue above this row, and that is the default: a prompt typed
                  at a live turn is usually the next question, and the queue is the
                  one gesture that cannot damage the answer being written. **Steer**
                  is the explicit interrupt, taken by an operator who means to change
                  the turn mid-sentence; **Queue** is the same act as the key, named
                  for the mouse. The line only appears while there is something to
                  say — an idle composer under a live turn is just the field.

                  A continued chat keeps only the Queue gesture: the gateway
                  WebSocket has no steer field, so the Steer control is drawn
                  disabled with the reason rather than looking available.
                */}
                {sending && draft.trim() ? (
                  <div className="chat-panel__composer-live">
                    <button
                      type="button"
                      className="chat-panel__composer-live-action"
                      data-testid="chat-steer-button"
                      data-continued-disabled={continuable ? "true" : undefined}
                      disabled={!runId || continuable}
                      aria-label={continuable ? continuedSteerReason : "Steer this turn"}
                      title={
                        continuable
                          ? continuedSteerReason
                          : "Send this to the turn that is running now"
                      }
                      onClick={() => void steerMessage(draft.trim())}
                    >
                      Steer
                    </button>
                    <button
                      type="button"
                      className="chat-panel__composer-live-action"
                      data-testid="chat-queue-button"
                      aria-label="Queue this message"
                      title="Run this message after the turn that is running now"
                      onClick={() => queueMessage(draft.trim())}
                    >
                      Queue
                    </button>
                  </div>
                ) : null}
                {queued.length > 0 ? (
                  <ul
                    className="chat-panel__queued"
                    data-testid="chat-queued"
                    aria-label="Queued messages"
                  >
                    {queued.map((entry) => (
                      <li
                        key={entry.id}
                        className="chat-panel__queued-row"
                        data-testid="chat-queued-row"
                      >
                        <span className="chat-panel__queued-label">Queued</span>
                        <span className="chat-panel__queued-text">{entry.text}</span>
                        <button
                          type="button"
                          className="chat-panel__queued-remove"
                          aria-label="Remove queued message"
                          title="Remove queued message"
                          onClick={() => removeQueued(entry.id)}
                        >
                          <X size={12} aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {/*
                  The picker's one mount, under the composer box. Both rosters
                  end the form: the menu roster's trigger floats in the gutter
                  the composer's own padding leaves (or just above the field on a
                  narrow dock), because for a quiet mode "who answers" should not
                  take a line of the composer's own; the inline roster is a real
                  row under the box, right-aligned to the edge the send control
                  sits on, because a roster in the open is a control the operator
                  reads across, not a floating token. The form is the anchor
                  either way: every control here is `type="button"`, so nothing
                  in the picker can submit the field above it. The shortcuts
                  reference, which has no composer, has none. A rail roster lives
                  on the dock's outer edge, outside this form.
                */}
                {railAgentPicker ? null : composerPicker}
              </form>
            )}
          </div>

          {/*
            The dock's own actions, pinned to the bottom of the bar and shared by
            every surface. The bar leads with the new-chat slot: the whole
            history lives in the sidebar, so this bar does not carry a second
            entry point to it. The full-screen door follows it, beside the chain
            (the Notebox): the mode is a way of reading the chat, and the bar is
            the dock's one piece of chrome every surface shares, so this is where
            the control can always be found — whichever surface is in front. The
            seven slots share the card evenly, so the side switch and the way out
            land at the bar's far right without a gap splitting the row in two.
          */}
          <nav className="chat-panel__actions" aria-label="Dock actions">
            <button
              type="button"
              className="chat-panel__icon-btn chat-panel__action"
              aria-label="New chat"
              title="New chat"
              onClick={() => void newSession()}
            >
              <SquarePen size={18} aria-hidden />
            </button>
            <button
              type="button"
              className="chat-panel__icon-btn chat-panel__action"
              aria-label="Notebox"
              title="Notebox"
              aria-pressed={view === "chain"}
              onClick={() => setView(view === "chain" ? "thread" : "chain")}
            >
              <Inbox size={18} aria-hidden />
            </button>
            {/*
              The layouts picker sits right beside Notebox: quick-select for the
              four workspace arrangements plus independent Page zoom and Chat
              zoom controls. Hover opens the popover above the bar; picking a
              layout still leaves the divider draggable and the side-switch free.
            */}
            <LayoutsMenu
              className="chat-panel__icon-btn chat-panel__action"
              iconSize={18}
              placement="top-center"
            />
            {/*
              The full-screen door sits beside the layouts picker: both are ways
              of changing what the dock shows, and the bar is shared by every
              surface — so a thread with no tab, the chain and the shortcuts
              reference all keep the same door in the same place. The component
              carries its own words and its own arrow-pair, and it is the window's
              one door to the mode (Mod+Shift+F is the shortcut).
            */}
            <ChatFocusToggle
              className="chat-panel__icon-btn chat-panel__action"
              testId="chat-fullscreen"
              offLabel="Full screen chat"
              onLabel="Exit full screen chat"
              iconSize={18}
            />
            {/*
              The keyboard-shortcuts reference follows the full-screen door in the
              one even row: it is a surface selector like the chain, and the dock
              is the only place it belongs now that the titlebar no longer carries
              it. Pressed while the reference is the surface in front of the
              operator, and a second press puts it away again — a door that opens a
              surface should be the same door that closes it.
            */}
            <button
              type="button"
              className="chat-panel__icon-btn chat-panel__action"
              data-testid="chat-shortcuts-action"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts"
              aria-pressed={view === "shortcuts"}
              onClick={() =>
                setView(view === "shortcuts" ? "thread" : "shortcuts")
              }
            >
              <Keyboard size={18} aria-hidden />
            </button>
            {/*
              The reading settings, beside the key reference they share a
              subject with: the dock's text size and line spacing have their own
              page, and the operator's hand is already in this bar when the
              transcript's type is what they want to change. It renders that page
              on the pane rather than opening Settings over the work: the size
              it changes is the size of the transcript behind it. A second press
              closes it, exactly as the shortcut reference's does.
            */}
            <button
              type="button"
              className="chat-panel__icon-btn chat-panel__action"
              data-testid="chat-display-settings"
              aria-label="Chat display settings"
              title="Chat display settings"
              aria-pressed={view === "display"}
              onClick={() => setView(view === "display" ? "thread" : "display")}
            >
              <Type size={18} aria-hidden />
            </button>
            {/*
              The switch-position control, beside the collapse it belongs with:
              one click trades the dock's column for the sheet's, so the chat
              panel sits just past the rail and the page takes the window's
              trailing edge. The icon is the two panes swapping sides rather
              than the side they are on — the state it is in is read off the
              layout in front of the operator. It is a move, not a toggle, so
              it carries no pressed state: a dock living on the leading edge is
              an arrangement to work in, not a mode left switched on, and the
              bar must rest as plain chrome on either side.
            */}
            <button
              type="button"
              className="chat-panel__icon-btn chat-panel__action chat-panel__action--side"
              data-testid="chat-side-switch"
              aria-label={
                dockSide === "left"
                  ? "Move chat to the right of the page"
                  : "Move chat to the left of the page"
              }
              title={
                dockSide === "left"
                  ? "Move chat to the right of the page"
                  : "Move chat to the left of the page"
              }
              onClick={swapSide}
            >
              <ArrowLeftRight size={18} aria-hidden />
            </button>
            {/*
              The way out, at the trailing end of the bar: where the operator's
              hand already is when they are done with the dock, the bottom-right
              corner, one click from the icon that brings it back.
            */}
            <button
              type="button"
              className="chat-panel__icon-btn chat-panel__action chat-panel__action--collapse"
              data-testid="chat-collapse"
              aria-label="Collapse chat"
              title="Collapse chat"
              onClick={() => onOpenChange(false)}
            >
              {dockSide === "left" ? (
                <PanelLeftClose size={18} aria-hidden />
              ) : (
                <PanelRightClose size={18} aria-hidden />
              )}
            </button>
          </nav>
        </div>

      {/* The side rail: the picker moved out of the composer to a slim strip on
          the dock's outer edge (right-docked by default, left-docked when the
          chat leads). A direct child of the panel, after the open column, so it
          rides the whole dock height and collapses with it. */}
      {railAgentPicker ? <AgentSwitcher /> : null}

      {/* The dock's own confirmation. It is drawn over the window, not the panel:
          the question is about a chat, and a platform dialog would put it on the
          display instead of in the window the application is running in. */}
      {dialog}
    </aside>
  );
}
