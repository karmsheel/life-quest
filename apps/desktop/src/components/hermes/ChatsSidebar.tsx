import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ListTodo,
  MoreVertical,
  Pencil,
  Pin,
  Search,
  Settings2,
  SquarePen,
  SquarePlus,
  X,
} from "lucide-react";
import { useChatSessions } from "@/state/ChatSessionsProvider";
import { useChatDock } from "@/state/ChatDockProvider";
import { useOptionalCompanion } from "@/state/CompanionProvider";
import { useVault } from "@/state/VaultProvider";
import { useActiveDomain } from "@/components/shell/useActiveDomain";
import {
  buildLinkedTasksByChat,
  describeLinkedTasks,
} from "@/lib/task-chats";
import { companionStatusSummary } from "@/lib/companion-status-copy";
import {
  showChatJobSuggestion,
  suggestChatJobName,
} from "@/lib/chat-job-name";
import { SESSION_ICON } from "@/lib/session-icon";
import { platformMarkFor } from "@/lib/platform-mark";
import { useConfirm } from "@/components/ui/useConfirm";
import { Button } from "@/components/ui/Button";
import { Link } from "react-router-dom";
import {
  formatSessionWhen,
  isContinuableSession,
  sessionLabel,
} from "../../../electron/companion-client.ts";
import type { HermesSession } from "@/vite-env";

/** The seconds-based stamp a `<time>` needs, or undefined when unknown. */
function timeValue(lastActive: number | null): string | undefined {
  if (lastActive == null || !Number.isFinite(lastActive)) return undefined;
  const date = new Date(lastActive * 1000);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

/**
 * The pinned rows' order, most recently pinned first.
 *
 * The pin itself is durable in Hermes — that is what keeps the row above the
 * unpinned chats on every channel. What Hermes does not carry is the order
 * WITHIN that pinned band: the gateway sorts the list by activity, so a pinned
 * chat that has been quiet for a week would drift under the ones that just
 * spoke. The operator's gesture says "keep this at the top", so the sidebar
 * remembers the order the pins were made in, browser-locally, exactly as the
 * reference client does. This store is only consulted for the pinned band and
 * is reconciled against the live list on every render, so a stale id costs
 * nothing.
 */
const PINNED_ORDER_KEY = "lifequest.companion.pinnedOrder";

function readPinnedOrder(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_ORDER_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

function writePinnedOrder(ids: string[]): void {
  try {
    window.localStorage.setItem(PINNED_ORDER_KEY, JSON.stringify(ids));
  } catch {
    // A storage refusal costs the order its memory, not the pin: the pin is
    // already durable in Hermes, which is what keeps the row in the band.
  }
}

/**
 * The chats section of the sidebar: every conversation on the companion
 * profile, between the wing's pages above and the governed shelf at the foot.
 *
 * The list used to be a page inside the dock, which meant a chat was only
 * reachable once the operator had already opened the dock. Here it is part of
 * the one wide sidebar: one click loads a chat into the dock (opening it first
 * if it was collapsed). A plain click is navigation and takes over the tab on
 * screen; a middle click, the row's "Open in new tab", or the New chat button
 * below is what adds a tab.
 *
 * Pinning follows the desktop reference client rather than two labelled
 * sections: there is no "Pinned"/"Recent" eyebrow, the pinned chats simply form
 * the top of one list, and the row itself carries the gesture. Pin and archive
 * are hover buttons (with the kebab menu still holding the named commands for
 * keyboard and rename/delete); a pinned row keeps a filled pin at rest in the
 * slot the hover pin button will occupy, so the state is legible without
 * hovering. Pinning fronts the row in the pinned band, unpinning drops it back
 * to the activity order, and archiving takes it out of the list. A pinned row
 * hides the archive hover control and the Archive/Delete entries in its menu:
 * a pin is a promise that the chat stays in the working set, so both gestures
 * are one unpin away rather than hidden behind an accidental click. Every pin
 * is also a tab in the dock's strip — see `ChatSessionsProvider.tabIds`.
 *
 * The header carries the two controls the list needs to stay usable as it
 * grows. The magnifier does not open a second row under the heading: the field
 * takes the header's own line, where the title and both icons were, focused and
 * ready for the query; the cross, a press anywhere outside it, or Escape hands
 * the usual header back. The sliders open the view menu that decides how
 * archived chats are listed: hidden, listed below the live ones, or alone in
 * their own greyed, tagged band. Archived rows are restorable but never
 * openable — the chat is out of the working set, but not lost.
 *
 * Rows are the same Hermes sessions the dock's tabs are, read from
 * `ChatSessionsProvider`, so a pin from here is a pin in the dock, in Hermes
 * Desktop, and on every other channel on this profile. A live turn is a dot on
 * the row: parallel chats all report here, whichever one is on screen.
 */
export function ChatsSidebar() {
  const chat = useChatSessions();
  const { snapshot } = useVault();
  const { open: dockOpen, setOpen: setDockOpen, pageContext } = useChatDock();
  const activeDomain = useActiveDomain();
  const linkedTasksByChat = useMemo(
    () => buildLinkedTasksByChat(snapshot?.map?.tasks ?? []),
    [snapshot?.map?.tasks],
  );
  const jobSuggestion = suggestChatJobName({
    route: pageContext.route,
    pageLabel: pageContext.label,
    domainName: activeDomain?.meta.name ?? null,
  });
  const { ask, dialog } = useConfirm(true);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [pinnedOrder, setPinnedOrder] = useState<string[]>(readPinnedOrder);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  /**
   * Which side of its row the open menu hangs on. The list is the scroll port
   * that clips the menu, so a menu drawn under a row near the foot of that port
   * would be half outside it and reachable only by scrolling. The side is
   * measured when the menu opens; see the layout effect below.
   */
  const [menuPlacement, setMenuPlacement] = useState<"below" | "above">("below");
  const [menuMaxHeight, setMenuMaxHeight] = useState<number | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const needle = query.trim().toLowerCase();
  const matches = (s: HermesSession) => {
    if (!needle) return true;
    return (
      sessionLabel(s).toLowerCase().includes(needle) ||
      (s.preview ?? "").toLowerCase().includes(needle)
    );
  };
  const shown = chat.sessions.filter(matches);

  /**
   * One live list, pinned band first, then the activity order. The pinned band
   * follows the remembered pin order (newest pin at the front); a pinned chat
   * the local order has not seen yet waits at the back of the band, ordered the
   * way the gateway sent it. Archived rows are not part of this list: they have
   * their own band at the foot when the view shows them.
   */
  const pinned = useMemo(() => {
    const rank = new Map<string, number>();
    pinnedOrder.forEach((id, index) => {
      if (!rank.has(id)) rank.set(id, index);
    });
    return shown
      .filter((s) => s.pinned && !s.archived)
      .sort((a, b) => {
        const aRank = rank.get(a.id) ?? Number.POSITIVE_INFINITY;
        const bRank = rank.get(b.id) ?? Number.POSITIVE_INFINITY;
        if (aRank !== bRank) return aRank - bRank;
        return (b.lastActive ?? 0) - (a.lastActive ?? 0);
      });
  }, [shown, pinnedOrder]);
  const recent = shown.filter((s) => !s.pinned && !s.archived);
  const archived = shown.filter((s) => s.archived);
  /**
   * The archived-only view drops the working list: the operator asked to work
   * through the archive, and a live row between the archived ones would be the
   * one thing that view is not for. The dock is untouched either way — its
   * working list never carries an archived chat.
   */
  const onlyArchived = chat.archivedView === "only";
  const ordered = onlyArchived ? [] : [...pinned, ...recent];
  const matchCount = ordered.length + archived.length;
  const liveCount = chat.tabIds.filter((id) => chat.runOf(id).sending).length;
  const listEmpty =
    chat.sessionsLoaded &&
    (onlyArchived ? archived.length === 0 : chat.sessions.length === 0);
  /*
   * The rail's other state. A switch moves the list to the new agent at once;
   * while that agent's store is being read, the rail says what it is doing
   * rather than showing "No chats yet" — an empty rail that is wrong for a
   * moment is what made a switch look like the chats had been wiped.
   *
   * An agent that cannot answer at all is a third state. The studio stays open
   * (it opened with an agent, and an agent is a service), so the rail is where
   * that agent's own sentence belongs — with the way to fix it, never a silent
   * empty column.
   */
  const companion = useOptionalCompanion();
  const agentName =
    companion?.harnesses?.find((entry) => entry.active)?.name ?? "the agent";
  const agentStatus = companion?.status ?? null;
  const agentStarting = companion?.switching != null;
  const agentTrouble =
    Boolean(companion) &&
    companion?.switching == null &&
    agentStatus !== null &&
    agentStatus.kind !== "ready" &&
    agentStatus.kind !== "switching";
  /**
   * The sentence a fallback left behind.
   *
   * When an automatically chosen agent could not start, main moved the studio
   * to Pi and attached the failed agent's own words to Pi's ready status. The
   * operator should not have to discover the switch by noticing the picker; the
   * same rail that names a broken agent names the agent that was replaced.
   */
  const fallbackNote =
    agentStatus?.kind === "ready" ? agentStatus.fallback ?? null : null;
  const listLoading =
    !chat.sessionsLoaded && !chat.listError && !listEmpty && !agentTrouble;

  /** Load one chat into the dock, opening the dock if it was put away. */
  async function openChat(id: string) {
    setMenuId(null);
    if (!dockOpen) setDockOpen(true);
    await chat.openChat(id);
  }

  /** The gesture that keeps the chat on screen instead of replacing it. */
  async function openInNewTab(id: string) {
    setMenuId(null);
    if (!dockOpen) setDockOpen(true);
    await chat.openChatInNewTab(id);
  }

  async function createChat() {
    setMenuId(null);
    if (!dockOpen) setDockOpen(true);
    await chat.newChat();
  }

  function toggleMenu(id: string) {
    setMenuId((current) => (current === id ? null : id));
  }

  /**
   * Pin or unpin one chat. The order moves on the gesture, not on the reply:
   * the operator clicks pin and the row is at the top before the gateway has
   * answered, which is what the row should feel like. A refused write puts the
   * remembered order back and the provider's error banner does the talking.
   */
  function togglePin(s: HermesSession) {
    setMenuId(null);
    const next = !s.pinned;
    const previous = pinnedOrder;
    const applied = next
      ? [s.id, ...pinnedOrder.filter((id) => id !== s.id)]
      : pinnedOrder.filter((id) => id !== s.id);
    setPinnedOrder(applied);
    writePinnedOrder(applied);
    void chat.patchSession(s.id, { pinned: next }).then((ok) => {
      if (ok) return;
      setPinnedOrder((current) => {
        // Only undo the move if nothing else has pinned since; a newer gesture
        // owns the order and must not be overwritten by this refusal.
        if (current.join("|") !== applied.join("|")) return current;
        writePinnedOrder(previous);
        return previous;
      });
    });
  }

  /**
   * Archive takes the chat out of the list; if it had a tab, that tab closes
   * with it and the strip hands the front to its neighbour.
   */
  function archiveChat(s: HermesSession) {
    setMenuId(null);
    void chat.patchSession(s.id, { archived: true });
  }

  /**
   * The field is the header while it is open: the "Chats" title and its two
   * icons step aside for a full-width input, and the cross (or a press anywhere
   * outside it) hands that header back.
   */
  const closeSearch = useCallback((focusButton = false) => {
    setSearchOpen(false);
    setQuery("");
    if (!focusButton) return;
    // The header re-renders with the magnifier in this same commit; put the
    // keyboard back on the control that opened the field.
    requestAnimationFrame(() => searchButtonRef.current?.focus());
  }, []);

  function openSearch() {
    setViewMenuOpen(false);
    setMenuId(null);
    setQuery("");
    setSearchOpen(true);
  }

  useEffect(() => {
    if (!searchOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const box = searchBoxRef.current;
      if (box && event.target instanceof Node && box.contains(event.target)) return;
      closeSearch(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [searchOpen, closeSearch]);

  /**
   * Open the row menu on whichever side of the row has room for it.
   *
   * The list scrolls inside itself, and a scroll port clips its contents: the
   * menu is drawn against its row, so the last row's menu used to hang below the
   * foot of the port — half of it out of sight, and the operator had to scroll
   * to reach the rest. That is backwards: a menu opens into the space that
   * exists, and the space that exists at the foot of a scrolled list is above
   * the row.
   *
   * The menu is measured after it mounts (a layout effect, so no frame paints in
   * the wrong place). It stays below whenever it fits there, which is the
   * common case and the one the pointer expects; only a menu that would not fit
   * under the row is flipped over it, and only when the room overhead is the
   * larger of the two. If neither side can hold the whole menu — a very short
   * window — the winning side's room becomes the menu's max height, so the menu
   * scrolls itself instead of being clipped by the list.
   */
  useLayoutEffect(() => {
    if (!menuId) {
      setMenuPlacement("below");
      setMenuMaxHeight(null);
      return;
    }
    const menu = menuRef.current;
    const list = listRef.current;
    const row = menu?.closest<HTMLElement>(".chats-rail__row") ?? null;
    if (!menu || !list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    // The menu's natural height, not the drawn one: a menu clamped by the last
    // pass must still report the room it really needs, or the clamp and the
    // unclamp would trade places on every pass.
    const border = menu.offsetHeight - menu.clientHeight;
    const menuHeight = menu.scrollHeight + border;
    const below = Math.max(0, listBox.bottom - rowBox.bottom);
    const above = Math.max(0, rowBox.top - listBox.top);
    // Downward unless it does not fit there and the overhead is roomier.
    const placement =
      below >= menuHeight || below >= above ? "below" : "above";
    const room = placement === "below" ? below : above;
    setMenuPlacement(placement);
    setMenuMaxHeight(menuHeight > room ? Math.max(0, Math.floor(room)) : null);
  }, [menuId, menuPlacement]);

  function startRename(s: HermesSession) {
    setMenuId(null);
    setRenamingId(s.id);
    setRenameDraft(sessionLabel(s));
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameDraft("");
  }

  async function commitRename(e: FormEvent, id: string) {
    e.preventDefault();
    const title = renameDraft.trim();
    cancelRename();
    await chat.patchSession(id, { title });
  }

  /**
   * Take the "Name by job" chip in one press: close the row's field and write
   * the same durable title patch the Save button sends, so the row updates
   * everywhere the chat is named.
   */
  async function applyRenameSuggestion(id: string, title: string) {
    cancelRename();
    await chat.patchSession(id, { title });
  }

  /**
   * Delete asks through the app's own dialog. The row menu closes on the way in:
   * the question is the surface now, and it names the chat it will take.
   */
  function deleteChat(s: HermesSession) {
    const label = sessionLabel(s);
    setMenuId(null);
    ask({
      title: "Delete chat",
      message: `Delete "${label}"? Its messages leave Hermes everywhere, and this cannot be undone.`,
      confirmLabel: "Delete chat",
      destructive: true,
      run: () => void chat.deleteChat(s.id),
    });
  }

  function renderRow(s: HermesSession) {
    const label = sessionLabel(s);
    const when = formatSessionWhen(s.lastActive);
    const run = chat.runOf(s.id);
    const active = s.id === chat.activeId;
    const archived = s.archived === true;
    const menuOpen = menuId === s.id;
    const renaming = renamingId === s.id;
    const visibleJobSuggestion =
      renaming && showChatJobSuggestion(jobSuggestion, renameDraft)
        ? jobSuggestion
        : null;
    // What this chat is doing, in the same states the dock's status line
    // names: waiting prompts, a damaged journal, pending Decisions the chat
    // filed, or nothing to say. A pending command approval is not a filed
    // Decision: it keeps its own live ring (`data-approval`) and card.
    const queuedCount = chat.queuedMessages(s.id).length;
    const pendingDecisionCount = chat.pendingDecisionCountOf(s.id);
    const journalState = run.journal;
    // A chat another surface owns is continued over the gateway WebSocket
    // rather than written through the API transport. The row carries the fact
    // for the dock's source chip and for the E2E rig; it is not a badge on the
    // row itself, because the list is about where a chat is, not where it began.
    const continuable = isContinuableSession(s);
    // The same origin mark the dock's tab wears: a chat the app started as a
    // task, a review, a plan or an automation run leads its name with that
    // feature's icon; a chat the operator opened keeps the quiet status dot.
    const iconKind = chat.sessionIcons[s.id] ?? null;
    const OriginIcon = iconKind ? SESSION_ICON[iconKind] : null;
    // A chat from another surface leads its name with that platform's mark —
    // Telegram's plane, Discord's controller — instead of the plain dot, so the
    // rail says where the conversation began without adding a word to its title.
    const PlatformMark = platformMarkFor(s.source);
    const linkedTasks = linkedTasksByChat.get(s.id) ?? [];
    const linkedTaskBadge = describeLinkedTasks(linkedTasks);
    const hasLinkedTask = linkedTaskBadge !== null;
    // An action-based task kickoff (`iconKind === "task"`) already uses
    // ListTodo, so when the chat also has linked tasks we render one unified
    // task indicator in the leftmost slot instead of duplicating ListTodo. Any
    // other leading icon (review/plan/automation or a foreign platform mark)
    // stays in front of the linked-task indicator.
    const LeadingExtraIcon =
      iconKind && iconKind !== "task"
        ? OriginIcon
        : iconKind === "task"
          ? null
          : PlatformMark;
    const taskIndicatorInMark = hasLinkedTask && !LeadingExtraIcon;
    return (
      <li
        key={s.id}
        className="chats-rail__row"
        data-continuable={continuable ? "true" : undefined}
        data-source={continuable ? s.source : undefined}
        data-active={active || undefined}
        data-archived={archived || undefined}
        data-pinned={s.pinned || undefined}
        data-menu-open={menuOpen || undefined}
        data-live={run.sending || undefined}
        data-queued={queuedCount > 0 || undefined}
        data-needs-you={pendingDecisionCount > 0 || undefined}
        data-pending-decisions={
          pendingDecisionCount > 0 ? pendingDecisionCount : undefined
        }
        data-journal={journalState === "unavailable" ? "unavailable" : undefined}
        data-approval={run.approval !== null || undefined}
        data-icon={iconKind ?? undefined}
        data-linked-task={hasLinkedTask ? "true" : undefined}
        data-linked-task-count={hasLinkedTask ? linkedTasks.length : undefined}
      >
        {renaming ? (
          <form
            className="chats-rail__rename"
            onSubmit={(e) => void commitRename(e, s.id)}
          >
            <div className="chats-rail__rename-row">
              <input
                className="chats-rail__rename-input"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelRename();
                  }
                }}
                aria-label="Chat name"
                autoFocus
              />
              <button type="submit" className="chats-rail__text-btn" aria-label="Save chat name">
                Save
              </button>
              <button
                type="button"
                className="chats-rail__text-btn"
                aria-label="Cancel rename"
                onClick={cancelRename}
              >
                Cancel
              </button>
            </div>
            {visibleJobSuggestion ? (
              <button
                type="button"
                className="chats-rail__rename-suggestion"
                data-testid="chat-rename-job-suggestion"
                title={`Name by job: ${visibleJobSuggestion}`}
                aria-label={`Name by job: ${visibleJobSuggestion}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  void applyRenameSuggestion(s.id, visibleJobSuggestion)
                }
              >
                <span className="chats-rail__rename-suggestion-prefix">
                  Name by job
                </span>
                {" · "}
                <span className="chats-rail__rename-suggestion-value">
                  {visibleJobSuggestion}
                </span>
              </button>
            ) : null}
          </form>
        ) : (
          <>
            <button
              type="button"
              className="chats-rail__row-main"
              aria-current={active ? "true" : undefined}
              aria-disabled={archived || undefined}
              disabled={archived}
              title={
                archived
                  ? `${label} — archived; restore it to open`
                  : `${label} — middle-click to open in a new tab`
              }
              onClick={() => void openChat(s.id)}
              onAuxClick={(e) => {
                // Middle click is "keep this one too": the browser gesture the
                // operator already knows, transplanted to the chat list.
                if (e.button !== 1) return;
                e.preventDefault();
                void openInNewTab(s.id);
              }}
              onMouseDown={(e) => {
                // Without this the middle press starts the platform's autoscroll
                // cursor and the aux click never lands on the control.
                if (e.button === 1) e.preventDefault();
              }}
            >
              {/*
                The row's leading slot, the same one the dock's tab keeps: the
                quiet status dot for a chat the operator opened, the linked-task
                indicator when the chat is backed by a task (with no extra
                leading icon), or the origin/platform icon of the work that
                started it. When a chat has both another leading icon and a
                linked task, that icon leads and the task indicator sits
                immediately between it and the chat name.
              */}
              <span
                className={
                  taskIndicatorInMark
                    ? "chats-rail__mark chats-rail__mark--task"
                    : "chats-rail__mark"
                }
                aria-hidden={taskIndicatorInMark ? undefined : true}
              >
                {LeadingExtraIcon ? (
                  <LeadingExtraIcon className="chats-rail__mark-icon" size={11} />
                ) : taskIndicatorInMark && linkedTaskBadge ? (
                  <span
                    className="chats-rail__task-indicator"
                    data-testid="chat-task-indicator"
                    data-task-count={linkedTaskBadge.count}
                    data-task-state={linkedTaskBadge.state}
                    title={linkedTaskBadge.label}
                    aria-label={linkedTaskBadge.label}
                  >
                    <ListTodo
                      className="chats-rail__mark-icon chats-rail__task-icon"
                      size={11}
                      aria-hidden
                    />
                    {linkedTaskBadge.count > 1 ? (
                      <span className="chats-rail__task-indicator-count">
                        {linkedTaskBadge.count}
                      </span>
                    ) : null}
                  </span>
                ) : OriginIcon ? (
                  <OriginIcon className="chats-rail__mark-icon" size={11} />
                ) : (
                  <span className="chats-rail__dot" />
                )}
              </span>
              {hasLinkedTask && !taskIndicatorInMark && linkedTaskBadge ? (
                <span
                  className="chats-rail__task-indicator chats-rail__task-indicator--paired"
                  data-testid="chat-task-indicator"
                  data-task-count={linkedTaskBadge.count}
                  data-task-state={linkedTaskBadge.state}
                  title={linkedTaskBadge.label}
                  aria-label={linkedTaskBadge.label}
                >
                  <ListTodo className="chats-rail__task-icon" size={11} aria-hidden />
                  {linkedTaskBadge.count > 1 ? (
                    <span className="chats-rail__task-indicator-count">
                      {linkedTaskBadge.count}
                    </span>
                  ) : null}
                </span>
              ) : null}
              <span className="chats-rail__label">{label}</span>
              {/* The states that wait on the operator speak up here; working
                  and ready leave the row alone, because a live pulse and a quiet
                  dot already say those. A damaged journal refuses the chat; a
                  pending Decision the chat filed needs an answer. */}
              {journalState === "unavailable" ? (
                <span className="chats-rail__state" data-state="cannot-resume">
                  Cannot resume
                </span>
              ) : pendingDecisionCount > 0 ? (
                <span
                  className="chats-rail__state"
                  data-state="needs-you"
                  data-count={pendingDecisionCount}
                >
                  {pendingDecisionCount > 1
                    ? `Needs you · ${pendingDecisionCount}`
                    : "Needs you"}
                </span>
              ) : queuedCount > 0 ? (
                <span className="chats-rail__state" data-state="queued">
                  {queuedCount} queued
                </span>
              ) : null}
              {archived ? (
                <span className="chats-rail__archived-tag">Archived</span>
              ) : when ? (
                <time className="chats-rail__when" dateTime={timeValue(s.lastActive)}>
                  {when}
                </time>
              ) : null}
            </button>
            {archived ? null : s.pinned ? (
              <span
                className="chats-rail__pin-state"
                role="img"
                aria-label="Pinned"
                title="Pinned"
              >
                <Pin size={14} fill="currentColor" aria-hidden />
              </span>
            ) : null}
            {/*
              The row's own verbs. The pin is rightmost because the marker it
              replaces at rest sits there, and archive is its neighbour — the
              same pair, in the same places, as the reference client. Both are
              paint-only until the row is hovered (or focused, so the keyboard
              can reach them), which is what keeps a quiet list quiet. A pinned
              row has no archive control at all: unpinning first is what brings
              archive back, so a pinned chat cannot leave the working set by
              accident. An archived row has no working verbs: its menu offers
              Unarchive.
            */}
            <span className="chats-rail__actions">
              <button
                type="button"
                className="chats-rail__menu-btn"
                aria-label="Chat actions"
                title="Chat actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                // A pointer press must not leave focus on the revealed control:
                // focus keeps the verbs on screen (`:focus-within`), and a click
                // that ends with the row stuck open would read as a stuck hover.
                // Keyboard focus still arrives by Tab, which is the point of
                // showing the verbs on focus at all.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggleMenu(s.id)}
              >
                <MoreVertical size={14} aria-hidden />
              </button>
              {archived ? null : (
                <>
                  {s.pinned ? null : (
                    <button
                      type="button"
                      className="chats-rail__archive-btn"
                      aria-label="Archive chat"
                      title="Archive chat"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => archiveChat(s)}
                    >
                      <Archive size={14} aria-hidden />
                    </button>
                  )}
                  <button
                    type="button"
                    className="chats-rail__pin-btn"
                    data-pinned={s.pinned || undefined}
                    aria-label={s.pinned ? "Unpin chat" : "Pin chat"}
                    title={s.pinned ? "Unpin chat" : "Pin chat"}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => togglePin(s)}
                  >
                    <Pin
                      size={14}
                      fill={s.pinned ? "currentColor" : "none"}
                      aria-hidden
                    />
                  </button>
                </>
              )}
            </span>
            {menuOpen ? (
              <div
                className="chats-rail__menu"
                role="menu"
                ref={menuRef}
                data-menu-placement={menuPlacement}
                style={menuMaxHeight === null ? undefined : { maxHeight: menuMaxHeight }}
              >
                {archived ? (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="Unarchive chat"
                    onClick={() => {
                      setMenuId(null);
                      void chat.patchSession(s.id, { archived: false });
                    }}
                  >
                    <ArchiveRestore size={12} aria-hidden /> Unarchive
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label="Open in new tab"
                      onClick={() => void openInNewTab(s.id)}
                    >
                      <SquarePlus size={12} aria-hidden /> Open in new tab
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label={s.pinned ? "Unpin chat" : "Pin chat"}
                      onClick={() => togglePin(s)}
                    >
                      {s.pinned ? (
                        <>
                          <Pin size={12} fill="currentColor" aria-hidden /> Unpin
                        </>
                      ) : (
                        <>
                          <Pin size={12} aria-hidden /> Pin
                        </>
                      )}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  role="menuitem"
                  aria-label="Rename chat"
                  onClick={() => startRename(s)}
                >
                  <Pencil size={12} aria-hidden /> Rename
                </button>
                {archived || s.pinned ? null : (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="Archive chat"
                    onClick={() => archiveChat(s)}
                  >
                    <Archive size={12} aria-hidden /> Archive
                  </button>
                )}
                {/*
                  Archive and delete are one gesture further away while the chat
                  is pinned: the menu keeps Unpin and Rename, and the row is out
                  of the working set's reach until the operator unpins it. The
                  commands are hidden rather than disabled so a pinned row does
                  not offer a control that only refuses.
                */}
                {s.pinned ? null : (
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="Delete chat"
                    className="chats-rail__menu-danger"
                    onClick={() => deleteChat(s)}
                  >
                    Delete
                  </button>
                )}
              </div>
            ) : null}
          </>
        )}
      </li>
    );
  }

  return (
    <section className="chats-rail" aria-label="Chats">
      <header
        className={[
          "chats-rail__header",
          searchOpen ? "chats-rail__header--search" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {searchOpen ? (
          /*
            The field takes the header's own line, where the magnifier was: one
            row, the full width of the column, focused and ready for the query.
            Nothing sits above it but the wing switcher.
          */
          <div className="chats-rail__search" role="search" ref={searchBoxRef}>
            <Search size={13} aria-hidden />
            <input
              className="chats-rail__search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.preventDefault();
                closeSearch(true);
              }}
              placeholder="Search chats"
              aria-label="Search chats"
              autoFocus
            />
            <button
              type="button"
              className="chats-rail__search-clear"
              aria-label="Close search"
              title="Close search"
              onClick={() => closeSearch(true)}
            >
              <X size={12} aria-hidden />
            </button>
          </div>
        ) : (
          <>
            <p className="chats-rail__title">Chats</p>
            {liveCount > 0 ? (
              <span
                className="chats-rail__live-count"
                title={`${liveCount} ${liveCount === 1 ? "chat is" : "chats are"} running`}
              >
                {liveCount} running
              </span>
            ) : null}
            <div className="chats-rail__header-actions">
              <button
                type="button"
                className="chats-rail__icon-btn"
                aria-label="Search chats"
                title="Search chats"
                ref={searchButtonRef}
                onClick={openSearch}
              >
                <Search size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="chats-rail__icon-btn"
                aria-label="View options"
                title="View options"
                aria-haspopup="menu"
                aria-expanded={viewMenuOpen}
                onClick={() => {
                  setMenuId(null);
                  setViewMenuOpen((open) => !open);
                }}
              >
                <Settings2 size={14} aria-hidden />
              </button>
              {viewMenuOpen ? (
                <div
                  className="chats-rail__menu chats-rail__view-menu"
                  role="menu"
                  aria-label="View options"
                >
                  <p className="chats-rail__menu-title">View options</p>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={chat.archivedView === "hide"}
                    aria-label="Hide archived chats"
                    onClick={() => {
                      chat.setArchivedView("hide");
                      setViewMenuOpen(false);
                    }}
                  >
                    <span className="chats-rail__check" aria-hidden>
                      {chat.archivedView === "hide" ? <Check size={12} /> : null}
                    </span>
                    Hide archived
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={chat.archivedView === "show"}
                    aria-label="Show archived chats"
                    onClick={() => {
                      chat.setArchivedView("show");
                      setViewMenuOpen(false);
                    }}
                  >
                    <span className="chats-rail__check" aria-hidden>
                      {chat.archivedView === "show" ? <Check size={12} /> : null}
                    </span>
                    Show archived
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={chat.archivedView === "only"}
                    aria-label="Only archived chats"
                    onClick={() => {
                      chat.setArchivedView("only");
                      setViewMenuOpen(false);
                    }}
                  >
                    <span className="chats-rail__check" aria-hidden>
                      {chat.archivedView === "only" ? <Check size={12} /> : null}
                    </span>
                    Only archived
                  </button>
                </div>
              ) : null}
            </div>
          </>
        )}
      </header>

      {/* The one write that starts a chat wears the raised key's shape and
          black lift, but keeps its own colour: a dark gray face rather than the
          skin's accent, outlined in the live theme's accent. Opening a chat is
          a permanent act, so the key should not be repainted by each palette
          the operator tries. */}
      <Button
        variant="raised-neutral"
        className="chats-rail__new"
        aria-label="New chat"
        title="New chat"
        onClick={() => void createChat()}
      >
        <SquarePen size={15} aria-hidden />
        <span>New chat</span>
      </Button>

      {agentTrouble && agentStatus ? (
        <div className="chats-rail__error" role="status">
          <p>{companionStatusSummary(agentStatus, false)}</p>
          <Link to="/settings?tab=hermes" className="chats-rail__text-btn">
            Companion settings
          </Link>
        </div>
      ) : null}

      {fallbackNote ? (
        <div className="chats-rail__error chats-rail__error--fallback" role="status">
          <p>
            <strong>Pi is answering.</strong> {fallbackNote.message}
          </p>
          <Link to="/settings?tab=hermes" className="chats-rail__text-btn">
            Companion settings
          </Link>
        </div>
      ) : null}

      {chat.listError ? (
        <div className="chats-rail__error" role="alert">
          <p>{chat.listError}</p>
          <button
            type="button"
            className="chats-rail__text-btn"
            onClick={() => chat.reportError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="chats-rail__list" ref={listRef}>
        {agentTrouble && !chat.sessionsLoaded ? null : listLoading ? (
          <p className="chats-rail__empty chats-rail__empty--loading">
            {agentStarting
              ? `Starting ${agentName}…`
              : `Loading ${agentName}\u2019s chats…`}
          </p>
        ) : listEmpty ? (
          <p className="chats-rail__empty">
            {onlyArchived ? "No archived chats" : "No chats yet"}
          </p>
        ) : (
          <ul className="chats-rail__rows" aria-label="Chats">
            {ordered.map(renderRow)}
            {archived.length > 0 ? (
              <>
                <li className="chats-rail__group">Archived</li>
                {archived.map(renderRow)}
              </>
            ) : null}
            {needle && matchCount === 0 ? (
              <li className="chats-rail__empty">
                No chats match “{query.trim()}”
              </li>
            ) : null}
          </ul>
        )}
      </div>

      {/* The question is asked here because the row is here; the dialog paints
          over the window rather than the column, so it is not clipped. */}
      {dialog}
    </section>
  );
}
