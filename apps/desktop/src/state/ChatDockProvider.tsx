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
import { useLocation } from "react-router-dom";
import type { Pin } from "@lifequest/vault-core";
import { isSheetPath } from "@/components/shell/useSheetBackground";
import { pageLabelFor } from "@/lib/page-context";
import { defaultPageContextOn } from "@/lib/review-context";
import { useVault } from "@/state/VaultProvider";
import type { HermesSession } from "@/vite-env";
import type { SessionIcon } from "@/state/session-icons";

/**
 * One chat a page asks the dock to show.
 *
 * The id is the conversation; the rest is material only the page has. `kickoff`
 * is the first turn, sent once the chat is on screen. `automationContext` is the
 * page the operator was reading, riding inside that first turn as hidden
 * reference. `session` is the chat's own row when the page has just created it:
 * Hermes holds it from the moment it is made, while the renderer's list only
 * learns about it on the next read — so the request carries it and the dock
 * adopts it, and the chat is named and listed from its first paint rather than
 * showing up as a bare "Chat".
 */
export type ChatSessionRequest = {
  id: string;
  kickoff?: string;
  /**
   * Text the chat opens with in its composer, **not** sent.
   *
   * A handover that preloads the context and waits for the operator is this
   * field rather than `kickoff`: the chat is made, the dock opens on it, and the
   * composer holds the brief with the caret in it, so the operator can add a
   * line of their own or just press Enter to send it. `kickoff` is the other
   * door — the app speaking as the operator without waiting.
   */
  draft?: string;
  automationContext?: string;
  session?: HermesSession;
  /**
   * What kind of work started this chat, when the app started it rather than
   * the operator: a task handed over from the Act board, a review or plan
   * interview, an automation run. The dock remembers it with the chat, so the
   * tab wears the matching icon before its name — now and after a restart.
   */
  icon?: SessionIcon;
};

/**
 * One dashboard card the operator has put in front of the chat.
 *
 * The pin travels whole rather than as a flattened shape: it already carries the
 * identity the companion's tools address a card by (`viewId` and its own
 * `domainSlug`, or a page id, or a built-in kind), so there is no second
 * vocabulary to keep in step. `label` is what the board calls the card, read off
 * the card's own heading at the moment the operator asked for it; `boardSlug` is
 * the board it sits on, which is not the same thing as the pin's own domain on
 * the Overview board.
 */
export type ChatCardContext = {
  pin: Pin;
  label: string;
  boardSlug: string | null;
};

/**
 * How many cards the chat can hold in front of one conversation.
 *
 * The number lives here and nowhere else: the toggle refuses a fourth card, the
 * pill row draws at most this many, and the turn's instruction names them all.
 * A renderer that invented its own ceiling would be a second answer to a
 * question this one already answers.
 */
export const MAX_CONTEXT_CARDS = 3;

/**
 * Which side of the workspace the dock sits on.
 *
 * `right` is the shipped arrangement — rail, sheet, dock, one pane abutting the
 * next. `left` is the same three panes with the last two swapped: the dock takes
 * the middle column and the sheet becomes the trailing one. The rail does not
 * move, because it is not a pane of this tray — it is the window's chrome, and
 * it stays flush to the window's leading edge either way.
 *
 * Like the rail's own collapse, this is session state rather than a stored
 * preference: it is a way of looking at the workspace for a moment, and the
 * dock's bottom action bar puts the control one click away.
 */
export type ChatDockSide = "left" | "right";

/**
 * The arrangements the layouts picker offers.
 *
 * These are not themes and not routes: they are four ways of dividing the same
 * window, chosen from one control in the title bar. The three beyond the shipped
 * arrangement are the ones an operator reaches for when a page needs the whole
 * desk, when the conversation does, or when both deserve half of it:
 *
 *  - `studio` — the shipped studio: rail, page, dock at the dock's own width.
 *  - `page-agent` — an even split, the page leading and the agent trailing.
 *  - `agent-page` — the same split with the panes swapped.
 *  - `agent` — full-screen chat: the page leaves and the agent takes the
 *    workspace beside the rail. It is the *same* state as the dock's own
 *    full-screen control, not a second copy of it.
 *
 * The id is derived rather than stored: `focus`, `split` and `side` already say
 * exactly which of the four is on screen, and a fourth stored answer would be
 * one more thing that can disagree with the doors the operator actually pressed.
 */
export type LayoutId = "studio" | "page-agent" | "agent-page" | "agent";

/**
 * What the dock is showing: the open thread, the Life-Chain the dock can carry,
 * the keyboard-shortcuts reference, or the chat display settings.
 *
 * The all-chats list is not one of them: it lives in the sidebar, where the
 * whole history belongs and where it stays visible beside every page. The dock
 * keeps one chat in front of the operator rather than a second copy of the
 * history.
 *
 * The display page is a surface for the same reason the shortcuts reference is:
 * the dock's bottom bar opens it beside the transcript it changes, and the
 * operator's hand is already there when the type is what they want to adjust.
 * Every one of these is a way of looking at the pane, so the bar that switches
 * them lives on the pane rather than in the chat store; the chat store still
 * moves the surface when a chat opens or closes, because that lands the dock on
 * its thread.
 */
export type ChatSurface = "thread" | "chain" | "shortcuts" | "display";

type ChatDockContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  present: boolean;
  setPresent: (present: boolean) => void;
  side: ChatDockSide;
  surface: ChatSurface;
  setSurface: (surface: ChatSurface) => void;
  /**
   * The dock's one control over it: the two panes trade places. There is no
   * setter beside it — nothing else in the app has an opinion about which side
   * the dock is on, and a side the operator cannot see is not worth a second
   * entry point.
   */
  swapSide: () => void;
  /**
   * Wear the side the worn theme asks for, unless the operator has already
   * swapped the dock themselves this session — a theme proposes the layout, the
   * operator's own gesture wins for as long as the window is open.
   */
  setThemeSide: (side: ChatDockSide) => void;
  /**
   * How wide the operator has dragged the dock's column, in px, or null while it
   * is still the width the tokens ask for.
   *
   * The drag writes here rather than into a store on purpose. It is session state
   * exactly as `side` is — a way of looking at the workspace for a moment, set by
   * a handle one gesture away — and the number is a *request*, not the width on
   * screen: the shell clamps it against the frame the dock is standing in when it
   * draws, so a window that shrinks under a wide dock re-caps the pane instead of
   * carrying the old width off the edge. The divider is the one writer.
   */
  width: number | null;
  setWidth: (px: number) => void;
  requestedSessionId: string | null;
  requestedKickoff: string | null;
  /**
   * The composer text this chat opens with, when the page handed the operator a
   * brief to send rather than a first turn already spoken. Null when the request
   * had none.
   */
  requestedDraft: string | null;
  /**
   * The chat's own row when the page created it for this request. The dock
   * adopts it into the chat store, so the new conversation has a name, a tab
   * label and a row in the sidebar from the first paint instead of waiting for
   * the gateway's list to be re-read. Null when the page is opening a chat that
   * already exists.
   */
  requestedSession: HermesSession | null;
  /**
   * The page material an automation hands its new chat, if this request came
   * from one. It rides the session request rather than a composer field: it is
   * the page's own content, not something the operator types, and it belongs to
   * the first send of that chat.
   */
  requestedAutomationContext: string | null;
  /**
   * The kickoff mark this chat wears at the start of its tab name, when a page
   * started it as a task, a review, a plan or an automation run. Null for a
   * chat the operator opened from the list.
   */
  requestedSessionIcon: SessionIcon | null;
  requestSession: (request: ChatSessionRequest) => void;
  clearRequestedSession: () => void;
  /**
   * The cards this chat is about, in the order the operator chose them.
   *
   * It is the dock's live state like the pending receipt: it belongs to the
   * conversation in front of the operator, not to a file, and it lasts until
   * they take the cards off the composer. The board derives its rings from this
   * array and keeps no copy of its own, so there is nothing that can disagree
   * with the chat.
   */
  contextCards: ChatCardContext[];
  /**
   * Put a card in the chat's context, or take it back out when it is already
   * there. `full` is the third answer: the ceiling refused the add and nothing
   * changed.
   */
  toggleCardContext: (card: ChatCardContext) => "added" | "removed" | "full";
  /** Take one card out of context, by pin id — the pill's own door. */
  removeCardContext: (pinId: string) => void;
  /** Take every card out of context — the empty board's own door. */
  clearCardContext: () => void;
  /**
   * The cards a running companion turn is working on, by pin id.
   *
   * This is the donut, not the filling: it says a turn is under way and which
   * cards it is about, and it changes nothing about their content. A card redraws
   * itself off the vault's own change signal, exactly as it does for any other
   * write — so a board that was told "these are being edited" and a board that
   * was not are drawing the same picture. This exists so the operator can see
   * that the quiet card in front of them is the one being worked on rather than
   * one that failed to update.
   *
   * It is set from the chat's own turn events rather than from the vault: the turn
   * begins before any write and ends after the last one, which is the window the
   * operator actually waits through.
   */
  livePinIds: string[];
  setLivePinIds: (pinIds: string[]) => void;
  /**
   * The screen the operator is on, and whether the next turn will quote it.
   *
   * `on` re-arms on every navigation: walking to another page is the operator
   * saying "this is what I am looking at now", and the page they just arrived
   * on is the one they will ask about. Turning the pill off is about the screen
   * in front of them, so it does not survive the walk to the next one.
   *
   * The five Review cadence pages are the one exception: an interview is about
   * the period, not the report being written, so those pages start out of
   * context and the operator sends one deliberately if they want it. Analytics
   * and every other page keep the ordinary default.
   */
  pageContext: { route: string; label: string; on: boolean };
  setPageContextOn: (on: boolean) => void;
  /**
   * Full-screen chat: the main page pane is collapsed and the dock takes the
   * workspace beside the rail.
   *
   * It is the dock's own arrangement, like `side` and `width`, and for the same
   * reason: it is a way of looking at the same window for a moment, not a place
   * the app navigates to. There is no route and no stored preference. The rail
   * stays, because it holds the chats list the dock's own tabs cannot replace —
   * the mode gives the conversation the room the page was using, and nothing
   * else leaves.
   *
   * The dock's bottom-bar control and the `panel.chat.focus` shortcut both
   * toggle this one flag, so they cannot disagree about whether the mode is on.
   *
   * It also leaves on its own when the operator walks to another page: the mode
   * trades the page away, so a press that lands on a page is asking to see it,
   * and a page that changed behind the dock was asked for and never shown.
   */
  focus: boolean;
  /**
   * Turn the mode on or off. Turning it on opens the dock if it is collapsed:
   * a full-screen chat with no chat in it is not a mode, it is a blank window.
   */
  setFocus: (focus: boolean) => void;
  /** Trade the mode for its opposite; the one action every door calls. */
  toggleFocus: () => void;
  /**
   * The even split the layouts picker can put the page and the dock in: two
   * equal columns of the frame beside the rail, the side saying which pane
   * leads.
   *
   * It is a step further than `side`: `side` is where the dock sits in the
   * studio's three unequal panes, while the split gives the page and the agent
   * the same half and leaves the dock's own width token for the studio
   * arrangement to come back to. The two split cards in the picker write this
   * one flag plus a side; the dock's own swap control still trades the sides,
   * so the swap and the picker cannot disagree about which way round the split
   * is. Session state like `side` and `width`, for the same reason.
   */
  split: boolean;
  /** Toggle split mode directly (used when dragging the divider out of a split
   *  preset, or restoring it if that drag is cancelled). */
  setSplit: (split: boolean) => void;
  /** Which of the picker's four arrangements is on screen, derived from the
   *  flags above and never stored beside them. */
  layout: LayoutId;
  /**
   * Wear one of the picker's four arrangements. This is the only entry point
   * that writes `split`, and it takes every card through the same door: a pick
   * comes to rest with the dock open, and `agent` is the existing full-screen
   * mode rather than a second mode beside it.
   */
  setLayout: (layout: LayoutId) => void;
};

const ChatDockContext = createContext<ChatDockContextValue | null>(null);

export function ChatDockProvider({ children }: { children: ReactNode }) {
  const [open, setOpenState] = useState(true);
  const [focus, setFocusState] = useState(false);
  const [split, setSplitState] = useState(false);
  const [present, setPresent] = useState(false);
  const [side, setSide] = useState<ChatDockSide>("right");
  const [surface, setSurface] = useState<ChatSurface>("thread");
  const [width, setWidthState] = useState<number | null>(null);
  const setWidth = useCallback((px: number) => {
    setWidthState(px);
    setSplitState(false);
  }, []);
  const [requestedSessionId, setRequestedSessionId] = useState<string | null>(
    null,
  );
  const [requestedKickoff, setRequestedKickoff] = useState<string | null>(null);
  const [requestedDraft, setRequestedDraft] = useState<string | null>(null);
  const [requestedSession, setRequestedSession] =
    useState<HermesSession | null>(null);
  const [requestedAutomationContext, setRequestedAutomationContext] = useState<
    string | null
  >(null);
  const [requestedSessionIcon, setRequestedSessionIcon] =
    useState<SessionIcon | null>(null);
  const [contextCards, setContextCards] = useState<ChatCardContext[]>([]);
  /**
   * The same array, synchronously.
   *
   * The toggle has to answer what it just did (`added` / `removed` / `full`) in
   * the same press that changed the array, and a `setState` updater runs after
   * the handler has returned. One ref is written by the three actions and then
   * mirrored into state, so two presses in one tick still see each other and the
   * answer is about the array the operator is actually getting.
   */
  const contextCardsRef = useRef<ChatCardContext[]>([]);
  const [livePinIds, setLivePinIds] = useState<string[]>([]);
  const { pathname } = useLocation();
  const [pageContextOn, setPageContextOn] = useState(() =>
    defaultPageContextOn(pathname),
  );

  /**
   * The page the operator was last on, with sheets taken out.
   *
   * Settings and the Decisions inbox are paths in the address bar but surfaces
   * over the page: the page underneath stays, and the sheet is the thing on
   * screen. The mode belongs to that page, so a sheet must not end it — not one
   * the operator opens, and not the inbox the companion's filing opens by
   * itself.
   */
  const lastPagePath = useRef(pathname);

  // The page changed, so the page in context changed with it: the operator is
  // looking at something new, and the pill says so from the moment it draws.
  // The default is the page's own — the five Review cadence pages start out
  // of context, everything else starts in it — and a sheet asks the page
  // underneath, because a sheet is a surface over that page rather than a new
  // one.
  //
  // A walk to a different page also ends full-screen chat. The mode trades the
  // page away for the dock, so a press that lands on another page is the
  // operator asking to see it; a route that changed behind the dock would be a
  // page asked for and never shown. The sheet check keeps this a page rule
  // rather than an address-bar rule: opening or closing a sheet leaves the page
  // where it was, and the mode with it.
  useEffect(() => {
    const sheet = isSheetPath(pathname);
    setPageContextOn(
      defaultPageContextOn(sheet ? lastPagePath.current : pathname),
    );
    const before = lastPagePath.current;
    if (!sheet) lastPagePath.current = pathname;
    if (sheet || isSheetPath(before)) return;
    if (before !== pathname) setFocusState(false);
  }, [pathname]);

  const commitContextCards = useCallback((next: ChatCardContext[]) => {
    contextCardsRef.current = next;
    setContextCards(next);
  }, []);

  /**
   * Put a card in the context, or take it out; refuse a fourth card.
   *
   * Identity is the pin id: the same card cannot be held twice, and a second
   * press on a held card is the operator changing their mind about that card —
   * not about the other one or two beside it.
   */
  const toggleCardContext = useCallback(
    (card: ChatCardContext): "added" | "removed" | "full" => {
      const current = contextCardsRef.current;
      if (current.some((held) => held.pin.id === card.pin.id)) {
        commitContextCards(current.filter((held) => held.pin.id !== card.pin.id));
        return "removed";
      }
      if (current.length >= MAX_CONTEXT_CARDS) return "full";
      commitContextCards([...current, card]);
      return "added";
    },
    [commitContextCards],
  );

  const removeCardContext = useCallback(
    (pinId: string) => {
      const current = contextCardsRef.current;
      if (!current.some((held) => held.pin.id === pinId)) return;
      commitContextCards(current.filter((held) => held.pin.id !== pinId));
    },
    [commitContextCards],
  );

  const clearCardContext = useCallback(() => {
    if (contextCardsRef.current.length === 0) return;
    commitContextCards([]);
  }, [commitContextCards]);

  const requestSession = useCallback((request: ChatSessionRequest) => {
    setRequestedSessionId(request.id);
    setRequestedKickoff(request.kickoff?.trim() ? request.kickoff : null);
    setRequestedDraft(request.draft?.trim() ? request.draft : null);
    setRequestedSession(request.session ?? null);
    setRequestedAutomationContext(
      request.automationContext?.trim() ? request.automationContext : null,
    );
    setRequestedSessionIcon(request.icon ?? null);
  }, []);

  const clearRequestedSession = useCallback(() => {
    setRequestedSessionId(null);
    setRequestedKickoff(null);
    setRequestedDraft(null);
    setRequestedSession(null);
    setRequestedAutomationContext(null);
    setRequestedSessionIcon(null);
  }, []);

  /**
   * The vault changed: the dock is a different vault's dock now.
   *
   * Everything the composer holds for the conversation — the cards in context,
   * the live pins, the chat a page asked for — names something in the vault that
   * is no longer open. A card id or a chat id from another vault would dress the
   * new vault's first turn in the old vault's context, so the request and the
   * conversation state are cleared with the vault. The dock itself (open,
   * surface, side, width) is a way of looking at the workspace, not vault data,
   * and stays where the operator put it.
   */
  const { snapshot } = useVault();
  const vaultId = snapshot?.lifequest.id ?? null;
  const seenVault = useRef<string | null | undefined>(undefined);
  if (seenVault.current === undefined) seenVault.current = vaultId;
  /** Whether a real vault has ever been open in this mount. */
  const everHadVault = useRef(vaultId !== null);
  useEffect(() => {
    const previous = seenVault.current ?? null;
    if (seenVault.current === vaultId) return;
    seenVault.current = vaultId;
    // A harness page's stubbed snapshot resolves after mount; that first read is
    // this dock's own vault, not a switch, and it must not eat a request the page
    // made in the meantime. A vault that was open and closed and opened again is
    // a real change.
    const initialRead = previous === null && !everHadVault.current;
    if (vaultId) everHadVault.current = true;
    if (initialRead) return;
    commitContextCards([]);
    setLivePinIds([]);
    clearRequestedSession();
  }, [vaultId, commitContextCards, clearRequestedSession]);

  /** Set once the operator uses the dock's own swap control. */
  const operatorChoseSide = useRef(false);

  const swapSide = useCallback(() => {
    operatorChoseSide.current = true;
    setSide((current) => (current === "left" ? "right" : "left"));
  }, []);

  const setThemeSide = useCallback((next: ChatDockSide) => {
    if (operatorChoseSide.current) return;
    setSide(next);
  }, []);

  /**
   * The one writer of `open`, so the two facts cannot drift: a dock that left
   * the layout takes the full-screen mode with it. Otherwise collapsing the
   * chat while it held the whole workspace would leave the operator looking at
   * a page-less window and a launcher — the mode would be on with nothing in it.
   *
   * The even split leaves with it for the same reason: a split with no agent in
   * it is a page beside an empty column, and the launcher is the dock's own way
   * of saying "not in the layout right now". Reopening returns the studio
   * arrangement; the layouts picker is one press away for anything else.
   */
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (!next) {
      setFocusState(false);
      setSplitState(false);
    }
  }, []);

  const setFocus = useCallback((next: boolean) => {
    setFocusState(next);
    if (next) setOpenState(true);
  }, []);

  const toggleFocus = useCallback(() => {
    setFocusState((current) => !current);
    // Every door to the mode and the shortcut go through here, and a mode turned
    // on over a collapsed dock has to bring the dock back with it.
    setOpenState(true);
  }, []);

  /**
   * Wear one of the picker's four arrangements.
   *
   * Every card comes through here so the picker holds no arrangement of its
   * own: a pick opens the dock (all four cards place it), the split cards set
   * the side they name and count as the operator choosing it — a theme's
   * proposed side must not undo a split the operator just asked for — and the
   * full-agent card hands the window to the dock's own full-screen mode without
   * clearing the arrangement underneath it.
   *
   * That last part is deliberate: full-screen is a mode laid over whichever
   * arrangement is on screen, not a fifth arrangement, so the card and the
   * dock's own control behave identically. Leaving the mode — with the dock's
   * control, its shortcut, or by choosing Studio in the picker — puts back the
   * boxes the window had when the mode went on: the split returns to its
   * halves, and Studio returns to the dock's own width.
   */
  const setLayout = useCallback((next: LayoutId) => {
    setOpenState(true);
    if (next === "agent") {
      setFocusState(true);
      return;
    }
    setFocusState(false);
    if (next === "studio") {
      setSplitState(false);
      setWidthState(null);
      return;
    }
    operatorChoseSide.current = true;
    setSide(next === "agent-page" ? "left" : "right");
    setWidthState(null);
    setSplitState(true);
  }, []);

  const layout: LayoutId = focus
    ? "agent"
    : split
      ? side === "left"
        ? "agent-page"
        : "page-agent"
      : "studio";

  const pageLabel = useMemo(() => pageLabelFor(pathname), [pathname]);

  const value = useMemo(
    () => ({
      open,
      setOpen,
      present,
      setPresent,
      side,
      surface,
      setSurface,
      swapSide,
      setThemeSide,
      width,
      setWidth,
      requestedSessionId,
      requestedKickoff,
      requestedDraft,
      requestedSession,
      requestedAutomationContext,
      requestedSessionIcon,
      requestSession,
      clearRequestedSession,
      contextCards,
      toggleCardContext,
      removeCardContext,
      clearCardContext,
      livePinIds,
      setLivePinIds,
      pageContext: { route: pathname, label: pageLabel, on: pageContextOn },
      setPageContextOn,
      focus,
      setFocus,
      toggleFocus,
      split,
      setSplit: setSplitState,
      layout,
      setLayout,
    }),
    [
      open,
      present,
      side,
      surface,
      swapSide,
      setThemeSide,
      width,
      setWidth,
      requestedSessionId,
      requestedKickoff,
      requestedDraft,
      requestedSession,
      requestedAutomationContext,
      requestedSessionIcon,
      requestSession,
      clearRequestedSession,
      contextCards,
      toggleCardContext,
      removeCardContext,
      clearCardContext,
      livePinIds,
      pathname,
      pageLabel,
      pageContextOn,
      focus,
      setFocus,
      toggleFocus,
      split,
      layout,
      setLayout,
    ],
  );

  return (
    <ChatDockContext.Provider value={value}>{children}</ChatDockContext.Provider>
  );
}

export function useChatDock(): ChatDockContextValue {
  const ctx = useContext(ChatDockContext);
  if (!ctx) {
    throw new Error("useChatDock must be used within ChatDockProvider");
  }
  return ctx;
}
