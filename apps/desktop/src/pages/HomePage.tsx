import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Link } from "react-router-dom";
import { Pin as PinIcon } from "lucide-react";
import type {
  InstalledExtension,
  LifeEvent,
  PageListEntry,
  Pin,
} from "@lifequest/vault-core";
import {
  isAreaLive,
  liveAreas,
  OFFICIAL_REGISTRY_ID,
  SYSTEM_PIN_KINDS,
  type SystemPinKind,
} from "@lifequest/vault-core/pure";
import { api, hasBridgeMethod } from "@/lib/ipc";
import { Button } from "@/components/ui/Button";
import { PageMenu } from "@/components/ui/PageMenu";
import { useConfirm } from "@/components/ui/useConfirm";
import { useVault } from "@/state/VaultProvider";
import { useLiveDataTopics } from "@/state/LiveDataProvider";
import { useChatDock, type ChatCardContext } from "@/state/ChatDockProvider";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { GoalProgressCard } from "@/pages/home-pins/GoalProgressCard";
import { DeadlineBanner } from "@/pages/home-pins/DeadlineBanner";
import { TodayWeekCard } from "@/pages/home-pins/TodayWeekCard";
import { RecentLogCard } from "@/pages/home-pins/RecentLogCard";
import { CompanionBriefCard } from "@/pages/home-pins/CompanionBriefCard";
import { TodayPracticesCard } from "@/pages/home-pins/TodayPracticesCard";
import { LibraryStoreCard } from "@/pages/home-pins/LibraryStoreCard";
import { PinChrome } from "@/components/home/PinChrome";
import { cardNameIn } from "@/components/home/card-name";
import {
  anchorOf,
  boardFrame,
  boardScrolls,
  restoreBoardHold,
  watchBoardHold,
  type BoardHold,
} from "@/components/home/board-hold";
import { usePinArrange, type CommitOutcome } from "@/components/home/usePinArrange";
import { useTileSpans } from "@/components/home/useTileSpans";
import { useCardResize, type CardSizePatch } from "@/components/home/useCardResize";
import { ViewCard } from "@/components/ui/ViewCard";
import { HtmlArtifactFrame } from "@/components/pages/HtmlArtifactFrame";
import { ExtensionCardHost } from "@/components/home/ExtensionCardHost";
import type { SavedView } from "@lifequest/vault-core";

/**
 * A view plus the domain that owns it. `SavedView` is the file's contents and
 * carries no domain — the domain is which directory it was read from — and the
 * Overview board shows views from every domain, so the pair has to travel
 * together or a pin cannot be addressed.
 */
type BoardView = SavedView & { domainSlug: string };

/**
 * What a press outside the cards must not be mistaken for.
 *
 * A card's own controls — its menu trigger and items, its size handles, a link,
 * a field, a native button — are that control's press. The card body is the
 * context toggle, and these are the things inside it that are not the body.
 */
const CARD_CONTROL =
  'a, button, input, select, textarea, [role="button"], [role="menu"], [role="menuitem"], [role="separator"], [data-pin-handle]';

/** What the fourth card is told, when three are already in front of the chat. */
const CONTEXT_FULL_NOTICE =
  "Three cards are already in the chat context — take one out first.";

export default function HomePage() {
  const { snapshot, reloadGeneration, refresh } = useVault();
  /**
   * The board's own liveness. A view pin re-runs itself off this (see
   * `ViewCard`), and the built-in cards — the life log, pending Decisions, the
   * week, goal progress — read data this page owns, so the page re-reads that
   * data too. Both halves are needed: a write that lands while the operator
   * watches must move the ledger table AND the log line that says it happened.
   */
  const live = useLiveDataTopics([
    "log",
    "pins",
    "pages",
    "views",
    "db",
    "settings",
    "onboarding",
    "extensions",
  ]);
  const {
    contextCards,
    toggleCardContext,
    clearCardContext,
    setOpen: setChatOpen,
    livePinIds,
  } = useChatDock();
  const lens = useDomainLens();
  const title =
    lens.kind === "domain"
      ? (snapshot?.domains.find((d) => d.slug === lens.slug)?.meta.name ?? "Life")
      : "Life";
  /**
   * The app's own yes/no question, for the one thing on this page that cannot be
   * undone. It is asked in the window rather than by the platform, so it lands
   * over the board that asked it and a rig can answer it.
   */
  const { ask, dialog } = useConfirm();

  const [events, setEvents] = useState<LifeEvent[]>([]);
  const [pins, setPins] = useState<Pin[]>([]);
  /**
   * The operator's page lock on THIS board. Unlocked, the board is edited in
   * place by the pin chrome and by the companion; locked, the board is read-only
   * here and every agent change lands in Decisions instead. The lock itself is
   * read from the board file, so the state and the pins always agree.
   */
  const [locked, setLocked] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  /**
   * Whether the pin board is showing.
   *
   * The row is furniture for a control used once in a while, and below a board of
   * seven cards it sat off the bottom of the window — so the operator had to
   * scroll past everything they own to add anything. It is an item in the page's
   * menu now, closed on landing, and the board is the page. Live state, not a
   * preference: there is no file that says how somebody left a row, and this
   * adds none.
   */
  const [addOpen, setAddOpen] = useState(false);
  /**
   * Why the last press did not do what it looked like it would.
   *
   * The one such press on this board is the fourth card: the chat holds three,
   * and adding a fourth would either drop one silently or grow a second ceiling.
   * The line says what happened and goes away on the next successful press (or
   * after a few seconds), because it is an answer, not a state of the board.
   */
  const [contextNotice, setContextNotice] = useState<string | null>(null);
  /**
   * Which card's 3-dot menu is open, if any.
   *
   * One at a time, the same rule the chat list and the chain follow: two open
   * menus on one board is not a state worth supporting. It closes when the
   * trigger is pressed again, when another card's is, on Escape, on any press
   * outside the menu, and when either item is chosen.
   */
  const [menuPinId, setMenuPinId] = useState<string | null>(null);
  /**
   * Which card is in Edit mode, if any.
   *
   * One at a time: Edit mode is the operator holding one card's borders, and a
   * second card's handles would make the board a page of grips. Entered from the
   * card's menu, left by a press anywhere outside the card or by Escape — and the
   * state is the only thing that decides whether the handles exist, so a stale
   * render cannot leave an invisible edge listening.
   */
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [pages, setPages] = useState<PageListEntry[]>([]);
  const [views, setViews] = useState<BoardView[]>([]);
  const [installedExtensions, setInstalledExtensions] = useState<InstalledExtension[]>([]);
  /**
   * A board write in flight — a pin write, an arrange, or a delete.
   *
   * One flag for all of them, because they are one thing to the operator: while
   * any of them is running the board must not be picked up, dropped, or written
   * again. `usePinArrange` takes it as its `busy`, so a card being written cannot
   * be lifted mid-flight.
   */
  const [boardBusy, setBoardBusy] = useState(false);
  const [installedKits, setInstalledKits] = useState<string[] | null>(null);
  /**
   * Whether a gesture owns the board's geometry right now — a card in the air, or
   * a card's size being dragged.
   *
   * One flag for both, because they are one thing to the measurement pass that
   * reads it: while either is running, the card under the hand is the truth about
   * its own size, and a pass that measured and re-wrote every card's width would
   * be the page arguing with the pointer.
   */
  const [resizing, setResizing] = useState(false);

  /** A page pin's card names the page the board lists. */
  const pageTitleOf = useCallback(
    (pin: Extract<Pin, { kind: "page" }>) =>
      pages.find((entry) => entry.domainSlug === pin.domainSlug && entry.page.id === pin.pageId)
        ?.page.title ?? pin.pageId,
    [pages],
  );

  /**
   * A view pin's card names the view it draws — read off the saved views the page
   * already has, rather than off the DOM, because this names the card for a screen
   * reader at render time and the card may not have drawn its heading yet.
   */
  const viewTitleOf = useCallback(
    (pin: Extract<Pin, { kind: "view" }>) =>
      views.find((view) => view.domainSlug === pin.domainSlug && view.id === pin.viewId)?.title ??
      pin.viewId,
    [views],
  );

  /**
   * A card's name, for the two resize handles' accessible labels.
   *
   * The cards themselves draw their own headings; this is the render-time name
   * beside them, so the handle can say "Width of Recent transactions" instead of
   * "Width of this card". It follows the same words the headings use.
   */
  const cardLabelOf = (pin: Pin): string => {
    if (pin.kind === "view") return viewTitleOf(pin);
    if (pin.kind === "page") return pageTitleOf(pin);
    if (pin.kind === "extension-card") {
      return (
        installedExtensions.find((ext) => ext.kind === "card" && ext.id === pin.extensionId)
          ?.manifest.name ?? pin.extensionId
      );
    }
    switch (pin.system) {
      case "goal-progress":
        return "Goals";
      case "deadline":
        return "Deadline";
      case "today-week":
        return "Today & this week";
      case "recent-log":
        return "Recent activity";
      case "companion-brief":
        return "Companion brief";
      case "today-practices":
        return "Today's practices";
      case "library-store":
        return "Library";
      default:
        return "This card";
    }
  };

  /**
   * The board's own gesture: hold a card to lift it, drag it, drop it. The hook
   * needs the lock and the write guard because a locked board has no gesture at
   * all, and a card being written must not be picked up mid-flight.
   */
  const arrange = usePinArrange({
    pins,
    locked,
    busy: boardBusy,
    onCommit: (next) => persistPins(next),
  });

  /**
   * The board's tiles: every card as wide as its content needs, and the board
   * never narrower than its widest card.
   *
   * A card is a live query, and the reported fault was the one thing a grid of
   * fixed cells cannot know: the "Recent transactions" pin is stored one cell
   * wide while its table is four nowrap columns, so the table painted over the
   * card's own frame. The rule and its arithmetic are in `useTileSpans` and
   * `tile-span.ts`; what this page contributes is the two facts the hook cannot
   * read for itself — the board's order, and the vault revision that redraws
   * every card on it.
   *
   * It runs before the hold below, because the hold's whole job is to keep the
   * operator's place while the board reflows, and a span decided after the
   * correction would be a reflow the operator sees.
   */
  const tiles = useTileSpans({
    gridRef: arrange.gridRef,
    pins,
    live,
    // A width being dragged owns the geometry of the card under it, exactly as a
    // card in the air does: the measurement pass writes `width` on every card, and
    // a pass landing mid-drag would fight the hand. The board is re-measured the
    // moment either gesture ends.
    arranging: arrange.isArranging || resizing,
    editing: editingPinId !== null,
  });

  /**
   * The operator's own hand on a card's size, while Edit mode is on.
   *
   * Width's range is [what the card's content needs, the whole row] — never
   * narrower, because that is the spill this board was reported for — and the far
   * end of it means "fill the row". Height's range starts at what the content
   * needs and has no practical ceiling: it is a floor on the card, not a box the
   * content is squeezed into. One drop is one write, and a drag that ends where it
   * started writes nothing at all.
   */
  const resize = useCardResize({
    gridRef: arrange.gridRef,
    tiles,
    locked,
    busy: boardBusy,
    // Enabled by Edit mode and by nothing else: the handles only exist on the
    // card whose menu opened it, and the hook refuses a press that arrives after
    // a stale render has taken them away.
    enabled: editingPinId !== null,
    onGesture: setResizing,
    onCommit: (pinId, patch) => onResizeCommit(pinId, patch),
  });

  /**
   * The place the board is in, held across whatever the vault does to it.
   *
   * A card is a live query: the companion saves a view, the card redraws with
   * different content, its box changes height, and the grid below it reflows —
   * which moves every card after it. The operator did not scroll, and their
   * `scrollTop` did not change, but everything they were reading moved. That is the
   * reported bug, and `board-hold.ts` is the whole of the repair.
   *
   * WHY THE CORRECTION IS UNCONDITIONAL, AND WHY THAT IS NOT RECKLESS
   *
   * The hold is a description of where the operator was looking when it was taken,
   * so restoring it IS enforcing that description — and enforcing a description the
   * operator has left is the failure mode worth fearing. The answer is not to make
   * the correction conditional on some reading of the board; two such readings were
   * tried and measured, and both are wrong in the same direction (see the listener
   * below). The answer is that the hold is kept current by the one signal that
   * genuinely means "the operator moved": a scroll event.
   *
   * THE BROWSER'S OWN ANCHORING RUNS TOO, deliberately. Chromium frequently absorbs
   * a reflow before a layout pass of ours can, and when it has, the hold already
   * agrees with the board and our correction is a no-op. The two are not in conflict:
   * the browser reacts within the frame, and this is the exact, named correction that
   * always runs — the rig is what says that between them no frame is wrong.
   *
   * Written in a layout effect so the correction lands before the frame is painted —
   * a `useEffect` would let the browser draw the reflowed board once and then snap it
   * back, which is the jump the operator reported, only faster. Skipped entirely
   * while the operator is arranging: a drag moves the anchor card as the whole point
   * of the gesture, and holding it then would be the page overruling the hand.
   */
  const holdRef = useRef<BoardHold | null>(null);
  const arrangingRef = useRef(arrange.isArranging);
  arrangingRef.current = arrange.isArranging;
  useLayoutEffect(() => {
    const frame = boardFrame(arrange.gridRef.current);
    if (!frame || !boardScrolls(frame) || arrange.isArranging) return;
    restoreBoardHold(frame, holdRef.current);
    holdRef.current = anchorOf(frame);
    // `pins` and the live revision are the two things that can change the board's
    // layout — one reorders it, the other redraws every card on it.
  }, [arrange.gridRef, arrange.isArranging, pins, live]);

  /**
   * The other half of the hold: the operator's own scrolling.
   *
   * A manual scroll changes no React state, so the layout effect above would never
   * hear about it — and a hold taken at the top of the board would still be on the
   * books after the operator had scrolled six screens down, dragging them back the
   * next time the companion wrote anything. A scroll EVENT is the honest signal for
   * that and the only one.
   *
   * Two plausible alternatives were tried and are both wrong in the same direction.
   * "The offset is not the one I last wrote" and "the anchor is not where the hold
   * says it is" are each a comparison of a remembered board against the live one —
   * and a card re-running displaces the board inside React's own commit, before any
   * layout pass of ours runs, so each of them reads a reflow as the operator moving
   * and drops the hold at exactly the moment the hold is needed. Measured, with the
   * browser's own anchoring switched off: both slid the anchor 64px on the rig's
   * above-the-eye leg, where this passes it.
   *
   * The page's own correction fires this listener too, and that is harmless: at that
   * instant the hold and the board agree, so re-taking it is a no-op.
   */
  useEffect(() => {
    const frame = boardFrame(arrange.gridRef.current);
    if (!frame) return;
    return watchBoardHold(frame, (hold) => {
      if (arrangingRef.current) return;
      holdRef.current = hold;
    });
  }, [arrange.gridRef, pins, live]);

  const load = useCallback(async () => {
    const boardSlug = lens.kind === "domain" ? lens.slug : null;
    try {
      const [logResult, pinsRes, pagesRes, viewsRes, kitRes, extRes] = await Promise.all([
        hasBridgeMethod("logTail") ? api().logTail!(25) : api().logList(),
        api().pinsList(boardSlug),
        api().pageList(boardSlug),
        // Views exist per area; Life lists every live area's views so a card
        // can be pinned there from any lens. Each one is tagged with the area
        // it came from, because that is what its pin has to name.
        //
        // The areas are read TOGETHER rather than one after another: the vault
        // accepts concurrent reads now, and a board on Life used to pay a full
        // round trip per area before it could draw a single card.
        lens.kind === "domain"
          ? api()
              .viewList(lens.slug)
              .then((r) => (r.ok ? (r.value as SavedView[]).map((v) => ({ ...v, domainSlug: lens.slug })) : []))
          : (async () => {
              const slugs = liveAreas(snapshot?.domains ?? []).map(
                (d) => d.slug,
              );
              const lists = await Promise.all(
                slugs.map(async (s) => {
                  const res = await api().viewList(s);
                  return res.ok
                    ? (res.value as SavedView[]).map((v) => ({ ...v, domainSlug: s }))
                    : [];
                }),
              );
              return lists.flat();
            })(),
        // The installed-kit read rides the same burst: it was awaited on its own
        // after the five above had already resolved.
        api().kitList("financial"),
        hasBridgeMethod("extensionsList")
          ? api().extensionsList()
          : Promise.resolve({ ok: true as const, value: [] as InstalledExtension[] }),
      ]);
      const allEvents = logResult.ok ? logResult.value : [];

      setEvents(allEvents);
      setPins(pinsRes.ok ? pinsRes.value.pins : []);
      setLocked(pinsRes.ok ? pinsRes.value.locked : false);
      setPages(pagesRes.ok ? (pagesRes.value as PageListEntry[]) : []);
      setViews(viewsRes);
      setInstalledKits(kitRes.ok ? (kitRes.value as string[]) : []);
      setInstalledExtensions(extRes.ok ? extRes.value : []);
    } catch {
      setEvents([]);
      setPins([]);
      setLocked(false);
      setPages([]);
      setViews([]);
      setInstalledKits([]);
      setInstalledExtensions([]);
    }
  }, [lens]);

  useEffect(() => {
    void load();
  }, [load, reloadGeneration, live]);

  /**
   * A menu closes on anything that is not it.
   *
   * Escape, and any press that is not on the open menu or on a trigger: the
   * second half is what keeps a menu from outliving the gesture that started
   * elsewhere — a press on the board is the beginning of an arrange, a press on
   * another card is the beginning of that card's menu, and neither should leave
   * a popup floating over a board that has moved on.
   *
   * Presses *on a trigger* are exempt rather than closed: the trigger's own click
   * decides, which is what makes pressing it again close the menu instead of
   * closing and immediately reopening it.
   */
  useEffect(() => {
    if (!menuPinId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(".home-pin__menu, [data-testid='pin-menu-toggle']")) return;
      setMenuPinId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuPinId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuPinId]);

  /**
   * Edit mode ends when the operator's attention leaves the card.
   *
   * A press anywhere outside the card is the operator moving on — another card,
   * the board's header, the chat dock — and the borders go back to being borders.
   * The test is the card's own `[data-pin-id]` box rather than a list of handles,
   * so a press on the card's content, its chrome or its menu keeps the mode: the
   * card is still the thing being edited.
   *
   * Escape is the keyboard's way out, and the lock's own effect below means a
   * board that becomes read-only never keeps a pair of live handles.
   */
  useEffect(() => {
    if (!editingPinId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(`[data-pin-id="${CSS.escape(editingPinId)}"]`)) return;
      setEditingPinId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditingPinId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [editingPinId]);

  // A locked board has no Edit card in its chrome; a lock that lands while one
  // card is still in Edit mode takes the handles with it.
  useEffect(() => {
    if (locked) setEditingPinId(null);
  }, [locked]);

  // A card that leaves the board — archived, deleted, or dropped by the read path
  // because its view is gone — cannot stay in Edit mode.
  useEffect(() => {
    if (editingPinId && !pins.some((pin) => pin.id === editingPinId)) {
      setEditingPinId(null);
    }
  }, [editingPinId, pins]);

  const boardSlug = lens.kind === "domain" ? lens.slug : null;
  // A locked Finance area offers no kit: liveness is the whole test.
  const financialLive = (snapshot?.domains ?? []).some(
    (d) => d.slug === "financial" && isAreaLive(d),
  );
  const showFinanceInstall =
    financialLive &&
    installedKits !== null &&
    !installedKits.includes("finance") &&
    (lens.kind !== "domain" || lens.slug === "financial");

  function availableSystemKinds(): SystemPinKind[] {
    const onBoard = new Set(
      pins.filter((p) => p.kind === "system").map((p) => p.system),
    );
    return SYSTEM_PIN_KINDS.filter((k) => !onBoard.has(k));
  }

  function availablePagePins(): PageListEntry[] {
    const onBoard = new Set(
      pins
        .filter((p) => p.kind === "page")
        .map((p) => (p.kind === "page" ? `${p.domainSlug}:${p.pageId}` : "")),
    );
    return pages.filter((e) => !onBoard.has(`${e.domainSlug}:${e.page.id}`));
  }

  /**
   * Views not yet on this board.
   *
   * A view belongs to the domain that owns its database, and the board may be
   * that domain or Overview. A view pin carries its OWN domainSlug — including
   * on Overview, which is the board that aggregates them — so the identity of a
   * pin is domain + view, never the board plus view. Keying on the board would
   * silently drop every cross-domain view from the Overview board's add list.
   */
  function availableViewPins(): BoardView[] {
    const onBoard = new Set(
      pins.filter((p) => p.kind === "view").map((p) => (p.kind === "view" ? `${p.domainSlug}:${p.viewId}` : "")),
    );
    return views.filter((v) => !onBoard.has(`${v.domainSlug}:${v.id}`));
  }

  function availableExtensionCards(): InstalledExtension[] {
    const onBoard = new Set(
      pins
        .filter((p) => p.kind === "extension-card")
        .map((p) => (p.kind === "extension-card" ? p.extensionId : "")),
    );
    return installedExtensions.filter(
      (ext) =>
        ext.kind === "card" &&
        ext.enabled &&
        !ext.manifest.overrides &&
        !onBoard.has(ext.id),
    );
  }

  async function onAddExtensionCardPin(ext: InstalledExtension) {
    const newPin: Pin = {
      id: `ext:${ext.id}`,
      kind: "extension-card",
      extensionId: ext.id,
    };
    await persistPins([...pins, newPin]);
  }

  async function onAddViewPin(view: BoardView) {
    const newPin: Pin = {
      id: `view:${view.domainSlug}:${view.id}`,
      kind: "view",
      domainSlug: view.domainSlug,
      viewId: view.id,
      span: 1,
    };
    await persistPins([...pins, newPin]);
  }

  /**
   * The board's one write path, and the only thing that reaches the vault for a
   * pin change.
   *
   * The new order goes on screen first — a dropped card that springs back to
   * where it came from while the write is in flight would undo the gesture the
   * operator just made — and comes back down if the vault did not take it. The
   * rollback is a re-read rather than a restored copy of the old array: the
   * vault is the truth, and a board that changed while the write was in flight
   * must not be overwritten with a stale list.
   */
  async function persistPins(next: Pin[]): Promise<CommitOutcome> {
    // The locked board has no chrome to click, but a keyboard path or a stale
    // render could still reach here: refuse locally rather than filing a
    // Decision the operator did not ask for by clicking.
    if (locked) return "locked";
    setBoardBusy(true);
    setPins(next);
    try {
      const res = await api().pinsSet(boardSlug, next);
      if (!res.ok) {
        await load();
        return "refused";
      }
      if (!res.value.applied) {
        await load();
        return "locked";
      }
      setPins(res.value.pins);
      return "applied";
    } finally {
      setBoardBusy(false);
    }
  }

  /** Flip this board's page lock. Read-only boards can only be unlocked. */
  async function onToggleLock() {
    if (lockBusy) return;
    const next = !locked;
    setLockBusy(true);
    try {
      const res = await api().pinsSetLocked(boardSlug, next);
      if (res.ok) {
        setLocked(res.value.locked);
        setPins(res.value.pins);
      }
    } finally {
      setLockBusy(false);
    }
  }

  /**
   * Take one card off this board.
   *
   * This is the whole of "remove the card": the pin goes, the thing it draws
   * stays. It is reversible — the Add-pin row offers the card again — which is
   * why it asks nothing, and why Delete, which is not reversible, does.
   */
  async function onArchive(pinId: string) {
    setMenuPinId(null);
    await persistPins(pins.filter((p) => p.id !== pinId));
  }

  /**
   * Delete what a card draws — the saved view, or the page and its blocks.
   *
   * Asked for by name first, because this is the only thing the board can do
   * that the vault cannot bring back. Nothing here re-pins by hand: `listPinBoard`
   * already drops a pin whose view or page is gone, and `deletePage` strips its
   * own page pins, so one `load()` is what makes the card leave every board that
   * showed it — including the ones the operator is not looking at.
   */
  function onDeleteRequest(pin: Pin, control: HTMLElement) {
    setMenuPinId(null);
    const label = cardNameIn(control.closest(".home-pin")) || pin.id;
    const view = pin.kind === "view";
    ask({
      title: `Delete “${label}”?`,
      message: view
        ? "The saved view is deleted from the vault, and the card leaves every dashboard that shows it. This cannot be undone."
        : "The page and its blocks are deleted from the vault, and the card leaves every dashboard that shows it. This cannot be undone.",
      confirmLabel: view ? "Delete view" : "Delete page",
      destructive: true,
      run: () => void runDelete(pin),
    });
  }

  async function runDelete(pin: Pin) {
    if (pin.kind === "system" || pin.kind === "extension-card" || boardBusy) return;
    setBoardBusy(true);
    try {
      const res =
        pin.kind === "view"
          ? await api().viewDelete(pin.domainSlug, pin.viewId)
          : await api().pageDelete(pin.domainSlug, pin.pageId);
      if (!res.ok) return;
      // The board is re-read rather than patched: the vault is the truth about
      // which cards survive a delete, and it is the read path that decides.
      await load();
      void refresh();
    } finally {
      setBoardBusy(false);
    }
  }

  /**
   * The context one card carries into the chat: its pin exactly as the board
   * holds it, the name read off its own heading at the press, and the board it
   * sits on.
   */
  function cardContextOf(pin: Pin, card: Element | null): ChatCardContext {
    return {
      pin,
      label: cardNameIn(card) || cardLabelOf(pin),
      boardSlug,
    };
  }

  /**
   * Put a card in the chat's context, or take it back out.
   *
   * The card IS the control now. A card already in front of the chat is the same
   * operator changing their mind, and only that card leaves; a card not in front
   * of the chat goes in behind at most two others. The dock opens on the way — a
   * ring the operator can see in one pane and a pill they cannot see in the
   * other is a press that only half happened.
   *
   * A fourth card is refused without changing anything: the ceiling is the
   * chat's, and the line above the board says so rather than dropping a card the
   * operator did not ask to lose.
   */
  function togglePinContext(pin: Pin, card: Element | null) {
    const outcome = toggleCardContext(cardContextOf(pin, card));
    if (outcome === "full") {
      setContextNotice(CONTEXT_FULL_NOTICE);
      return;
    }
    setContextNotice(null);
    if (outcome === "added") setChatOpen(true);
  }

  /**
   * A press on the card body.
   *
   * Controls inside the card keep their own press — the menu, the size handles,
   * a link, a field — and so does the tail of an arrange gesture, which the
   * browser still delivers to the card as a click. Edit mode is the operator
   * holding the card's borders, so a press there is about the size, not the
   * chat. A locked board is deliberately not a reason to refuse: asking the
   * companion about a card is not editing it.
   */
  function onCardClick(event: ReactMouseEvent<HTMLDivElement>, pin: Pin) {
    if (editingPinId !== null) return;
    if (arrange.consumeClickSuppression()) return;
    const target = event.target as Element | null;
    if (target?.closest(CARD_CONTROL)) return;
    togglePinContext(pin, event.currentTarget);
  }

  /**
   * A press on the keyboard/AT control every card carries.
   *
   * It is a real button so the context is reachable without a pointer; it stops
   * its own press from bubbling into the card body, which would toggle twice.
   */
  function onContextToggleClick(
    event: ReactMouseEvent<HTMLButtonElement>,
    pin: Pin,
  ) {
    event.stopPropagation();
    togglePinContext(pin, event.currentTarget.closest(".home-pin"));
  }

  /**
   * A press on the board that is not on a card.
   *
   * Empty board space is the operator's way of taking every card back out at
   * once, and nothing else on this page is: the board's own controls, the page
   * menu, the pin board and the confirm dialog keep their presses, and presses
   * on another app surface — the chat, the rail, another route — do not reach
   * this handler at all.
   */
  function onDashboardClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as Element | null;
    if (!target) return;
    if (target.closest("[data-pin-id]")) return;
    if (arrange.consumeClickSuppression()) return;
    if (target.closest(CARD_CONTROL)) return;
    if (contextCards.length === 0) return;
    clearCardContext();
    setContextNotice(null);
  }

  // The fourth-card answer is an answer, not a state of the board: it clears
  // itself after a few seconds so it cannot outlive the press that asked for it.
  useEffect(() => {
    if (!contextNotice) return;
    const timer = window.setTimeout(() => setContextNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [contextNotice]);

  async function onAddSystemPin(kind: SystemPinKind) {
    const newPin: Pin = { id: `sys:${kind}`, kind: "system", system: kind };
    await persistPins([...pins, newPin]);
  }

  async function onAddPagePin(entry: PageListEntry) {
    const newPin: Pin = {
      id: `page:${entry.domainSlug}:${entry.page.id}`,
      kind: "page",
      domainSlug: entry.domainSlug,
      pageId: entry.page.id,
    };
    await persistPins([...pins, newPin]);
  }

  /**
   * Save the size a drag chose.
   *
   * The far end of the width handle's range is the row itself, and it is stored as
   * the row — `span: 2` — rather than as a very wide card, so a drag to the edge
   * leaves the board in one responsive state instead of one that only looked right
   * at this window size. Naming the row drops any hand-set width, because a span
   * IS a width and two answers to one question is how a board disagrees with
   * itself.
   *
   * Every other width and every height is stored in rem: a card 398.9px wide stays
   * 398.9px wide whatever the window, which is what picking a size by hand means.
   * Height is drawn as a minimum on the card, and the board is never narrower than
   * its content, so a save that arrives after the content grew is still drawn at
   * the content's floor.
   */
  async function onResizeCommit(
    pinId: string,
    patch: CardSizePatch,
  ): Promise<CommitOutcome> {
    const next = pins.map((pin) => {
      if (pin.id !== pinId) return pin;
      if (patch.span === 2) {
        const { width: _width, ...withoutWidth } = pin;
        return { ...withoutWidth, span: 2 as const } as Pin;
      }
      return { ...pin, ...patch } as Pin;
    });
    return persistPins(next);
  }

  const renderPin = (pin: Pin) => {
    if (pin.kind === "extension-card") {
      return (
        <ExtensionCardHost
          key={pin.id}
          extensionId={pin.extensionId}
          domainSlug={boardSlug}
        />
      );
    }
    if (pin.kind === "system") {
      const builtIn = (() => {
        switch (pin.system) {
          case "goal-progress":
            return <GoalProgressCard key={pin.id} />;
          case "deadline":
            return <DeadlineBanner key={pin.id} />;
          case "today-week":
            return <TodayWeekCard key={pin.id} />;
          case "today-practices":
            return (
              <TodayPracticesCard
                key={pin.id}
                areaSlug={boardSlug}
                editable={!locked}
              />
            );
          case "recent-log":
            return <RecentLogCard key={pin.id} events={events} />;
          case "library-store":
            return <LibraryStoreCard key={pin.id} />;
          case "companion-brief":
            return <CompanionBriefCard key={pin.id} />;
          default:
            return null;
        }
      })();
      const officialOverride = installedExtensions.find(
        (ext) =>
          ext.kind === "card" &&
          ext.enabled &&
          ext.sourceRegistryId === OFFICIAL_REGISTRY_ID &&
          ext.manifest.overrides === pin.system,
      );
      if (officialOverride) {
        return (
          <ExtensionCardHost
            key={`${pin.id}:override:${officialOverride.id}:${officialOverride.manifest.version}`}
            extensionId={officialOverride.id}
            domainSlug={boardSlug}
            fallback={builtIn}
          />
        );
      }
      return builtIn;
    }
    // A view pin renders ViewCard, the design's single drawing path. A locked
    // board hands the card `editable: false`: the board's page lock governs the
    // cards on it, for the operator as much as for the companion.
    //
    // The card is the pin's own child, with no wrapper of ours around it. There
    // used to be one, carrying a span marker, and it earned its removal twice
    // over: `ViewCard` already draws `section.view-card`, so a wrapper wearing
    // that class nested two card shells and the pin showed a frame inside its
    // frame — two borders, two radii, two shadows, and the card's own padding
    // twice over — and the width it marked is no longer a class's business at
    // all. `useTileSpans` measures the card and writes its span; the operator's
    // own "fill the row" is carried on the pin below, where the sheet paints it.
    if (pin.kind === "view") {
      return <ViewCard domainSlug={pin.domainSlug} viewId={pin.viewId} editable={!locked} />;
    }
    const domainName =
      snapshot?.domains.find((d) => d.slug === pin.domainSlug)?.meta.name ??
      pin.domainSlug;
    const pageEntry = pages.find(
      (entry) => entry.domainSlug === pin.domainSlug && entry.page.id === pin.pageId,
    );
    const htmlBlock = pageEntry?.page.blocks.find(
      (b): b is Extract<typeof b, { kind: "html" }> => b.kind === "html",
    );
    return (
      <section key={pin.id} className="home-card">
        <h2 className="home-card__title">{pageTitleOf(pin)}</h2>
        <p className="muted home-mini-list__meta">{domainName}</p>
        {htmlBlock ? (
          <HtmlArtifactFrame
            domainSlug={pin.domainSlug}
            title={htmlBlock.title || pageTitleOf(pin)}
            html={htmlBlock.html}
            querySource={htmlBlock.querySource}
            height={htmlBlock.height}
            compact
          />
        ) : null}
        <Link to={`/pages/${pin.domainSlug}/${pin.pageId}`} className="home-card__more">
          Open page →
        </Link>
      </section>
    );
  };

  const availableKinds = availableSystemKinds();
  const addablePages = availablePagePins();
  const addableViews = availableViewPins();
  const addableExtensionCards = availableExtensionCards();

  /**
   * Whether the chat is holding this card.
   *
   * It is asked of the dock's own context array rather than kept in a second
   * piece of board state: the card is ringed while it is one of the cards the
   * chat is about, and the ring goes the moment it is not — whether the operator
   * took it off with a press on the card, with the pill's own ✕, or with a press
   * on the empty board. There is nothing to keep in step, and so nothing that can
   * disagree with the chat.
   */
  const chatHolds = (pinId: string) =>
    contextCards.some((card) => card.pin.id === pinId);
  /**
   * Whether there is an add path at all.
   *
   * A locked board has none: the board is read-only, and an "Add pin" that
   * silently filed a Decision would be a second, hidden way to propose what the
   * page's lock already says is not editable. A board with everything already
   * pinned has none either — there is nothing to offer.
   */
  const canAdd =
    !locked &&
    (availableKinds.length > 0 ||
      addablePages.length > 0 ||
      addableViews.length > 0 ||
      addableExtensionCards.length > 0);

  return (
    <div className="home-dashboard" onClick={onDashboardClick}>
      <header className="home-dashboard__header">
        <div className="home-dashboard__intro">
          <WingEyebrow page="Dashboard" />
          <h1 className="home-dashboard__title">
            {title}
            {/* The state badge stays beside the page's name: it labels the board
                the way it labels a doctrine document, and the corner is left to
                the controls that change it. */}
            <span
              className={`doc-status-badge doc-status-badge--${locked ? "locked" : "unlocked"}`}
              data-locked={locked ? "true" : "false"}
              data-testid="board-lock-badge"
            >
              {locked ? "Locked" : "Unlocked"}
            </span>
          </h1>
          <p className="home-dashboard__lock-hint muted" data-testid="board-lock-hint">
            {locked
              ? "This dashboard is locked. Unlock to add, move, or remove cards; the companion's changes wait in Decisions."
              : "This dashboard is unlocked. You and the companion change it in place."}
          </p>
        </div>
        {/* The page's own actions, behind one three-dot menu at the title's
            top-right edge. The lock is the menu's first item — it is the page
            setting every lockable page shares — and the pin board follows it,
            offered exactly when there is something left to pin: a locked board
            is not editable here, and a board with everything pinned has nothing
            left to offer. The menu is the board's one control, so the corner
            does not grow a second row as actions accrue. */}
        <div className="page-corner" data-testid="home-page-corner">
          <PageMenu
            label="Dashboard actions"
            testId="board-page-menu"
            lock={{
              testId: "board-lock-toggle",
              locked,
              busy: lockBusy,
              label: locked ? "Unlock this dashboard" : "Lock this dashboard",
              onToggle: () => void onToggleLock(),
            }}
            actions={
              canAdd
                ? [
                    {
                      testId: "board-add-toggle",
                      label: addOpen ? "Hide pin board" : "Pin board",
                      icon: <PinIcon size={13} aria-hidden />,
                      expanded: addOpen,
                      onSelect: () => setAddOpen((wasOpen) => !wasOpen),
                    },
                  ]
                : []
            }
          />
        </div>
      </header>

      {/* The fourth card is the one press on this board that does not land: the
          chat holds three, and the answer is said here rather than made into a
          state of the board. A polite status, so a screen reader hears it too. */}
      {contextNotice ? (
        <p
          className="home-dashboard__context-status"
          role="status"
          data-testid="pin-context-status"
        >
          {contextNotice}
        </p>
      ) : null}

      {/* The pin board, above the board it adds to. */}
      {canAdd && addOpen ? (
        <section className="home-card home-pin-add" data-testid="board-add-pin">
          {/* One pin vocabulary: the row that puts a card on wears the same
              pin the chrome takes it off with. */}
          <h2 className="home-card__title">
            <PinIcon size={12} aria-hidden />
            Add pin
          </h2>
          <div className="home-pin-add__row">
          {availableKinds.map((kind) => (
            <button
              key={kind}
              className="home-pin-add__btn"
              onClick={() => onAddSystemPin(kind)}
              disabled={boardBusy}
            >
              {kind}
            </button>
          ))}
          {addablePages.map((entry) => (
            <button
              key={`${entry.domainSlug}:${entry.page.id}`}
              className="home-pin-add__btn"
              onClick={() => onAddPagePin(entry)}
              disabled={boardBusy}
            >
              {entry.page.title}
            </button>
          ))}
          {addableViews.map((view) => (
            <button
              key={`view:${boardSlug}:${view.id}`}
              className="home-pin-add__btn home-pin-add__btn--view"
              onClick={() => onAddViewPin(view)}
              disabled={boardBusy}
              title="Pin this saved view to the dashboard"
            >
              {view.title}
            </button>
          ))}
          {addableExtensionCards.map((ext) => (
            <button
              key={`ext:${ext.id}`}
              className="home-pin-add__btn"
              data-testid={`add-extension-card-${ext.id}`}
              onClick={() => void onAddExtensionCardPin(ext)}
              disabled={boardBusy}
              title={`Pin ${ext.manifest.name} card to this dashboard`}
            >
              {ext.manifest.name}
            </button>
          ))}
          </div>
        </section>
      ) : null}

      <div
        className={arrange.isArranging ? "home-dashboard__grid is-arranging" : "home-dashboard__grid"}
        ref={arrange.gridRef}
        {...arrange.gridHandlers}
      >
        {arrange.order.map((pin) => (
          <div
            key={pin.id}
            data-pin-id={pin.id}
            /*
              The card's hand-set height, as a floor. React owns the inline value
              outside a drag, so the height survives a remeasure and a reload; the
              drag preview writes the same property directly and restores this
              value on a cancel.
            */
            style={pin.height === undefined ? undefined : { minHeight: `${pin.height}rem` }}
            /*
              The card is the chat's control now.

              There is no corner icon to find: a press anywhere on the card puts
              it in front of the chat, and a second press takes that card back
              out. The board's own gestures keep their own presses — the arrange
              hold, Edit mode's borders, the 3-dot menu — because the page
              refuses a press that belongs to them.

              The card is still its own arrange handle for the keyboard: the
              `tabIndex` below is the arrange path, and the hidden toggle beside
              it is the context path, so one card can be moved and asked about
              without a pointer. A locked card is not a tab stop (there is
              nothing to arrange), but the context toggle still is.
            */
            tabIndex={locked ? undefined : 0}
            aria-describedby={locked ? undefined : "pin-arrange-hint"}
            onClick={(event) => onCardClick(event, pin)}
            className={[
              "home-pin",
              /*
                The operator's own width choice, carried as a class because it is
                the sheet's business rather than the hook's: `home-pin--span2` is
                painted `1 / -1` — the whole row — and it is also what tells
                `useTileSpans` to leave this card's width alone. `home-pin--sized`
                marks a card whose width came from a hand-drag; it lets Edit card
                size a built-in banner that would otherwise own the row.
              */
              pin.span === 2 ? "home-pin--span2" : "",
              pin.span !== 2 && pin.width !== undefined ? "home-pin--sized" : "",
              editingPinId === pin.id ? "is-editing" : "",
              arrange.isLifted(pin.id) ? "is-lifted" : "",
              livePinIds.includes(pin.id) ? "is-live" : "",
              chatHolds(pin.id) ? "is-in-context" : "",
              resize.resizingPinId === pin.id ? "is-resizing" : "",
              resize.resizingPinId === pin.id && resize.resizingAxis === "width"
                ? "is-resizing-width"
                : "",
              resize.resizingPinId === pin.id && resize.resizingAxis === "height"
                ? "is-resizing-height"
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {/*
              The context toggle, for the keyboard and the screen reader.

              The card body is a pointer target, not a button: it holds links,
              tables and its own chrome, so making the whole wrapper a button
              would swallow them. This is the real control behind the same fact:
              one hidden button per card, named with the card's own heading and
              the action it will take, and invisible until it is focused. It is
              outside `.home-pin__chrome` on purpose — asking about a card is not
              editing the board, so the lock does not take it away.
            */}
            <button
              type="button"
              className="home-pin__context-toggle"
              data-testid="pin-context-toggle"
              data-context-pin-id={pin.id}
              aria-pressed={chatHolds(pin.id)}
              aria-label={
                chatHolds(pin.id)
                  ? `Take "${cardLabelOf(pin)}" out of the chat context`
                  : `Add "${cardLabelOf(pin)}" to the chat context`
              }
              onClick={(event) => onContextToggleClick(event, pin)}
            >
              {chatHolds(pin.id) ? "In the chat context" : "Add to chat context"}
            </button>
            {/*
              The card's editing chrome, in one row in the corner.

              `.home-pin__chrome` still means *board-editing chrome*: the lock
              takes the whole row away, and what stays is the hidden context
              toggle above it and the card itself as the pointer target.
            */}
            {locked ? null : (
              <div className="home-pin__tools">
                <PinChrome
                  busy={boardBusy}
                  menuOpen={menuPinId === pin.id}
                  onToggleMenu={() =>
                    setMenuPinId((openId) => (openId === pin.id ? null : pin.id))
                  }
                  onEdit={() => {
                    setMenuPinId(null);
                    setEditingPinId(pin.id);
                  }}
                  onArchive={() => void onArchive(pin.id)}
                  onDelete={
                    // A built-in card is app furniture, not a record: there is
                    // nothing behind it to delete, so the menu does not offer it.
                    pin.kind === "system" || pin.kind === "extension-card"
                      ? undefined
                      : (control) => onDeleteRequest(pin, control)
                  }
                />
              </div>
            )}
            {renderPin(pin)}
            {/*
              Edit mode's two borders, on an unlocked card and no other.

              The width handle is the right border and the height handle is the
              bottom border: the whole edge is the target, because "the borders
              become draggable" is the gesture, not a pair of 6px grips hidden in
              the corners. Both are `separator`s rather than buttons, because that
              is what a resizable edge is — a value between a minimum and a
              maximum, which is what a screen reader reads out — and the arrows
              step it.

              They name the card they belong to in their own attribute rather than
              in `data-pin-id`: every card lookup on this board — the drag
              geometry, the scroll hold, the arrange gesture — is a `[data-pin-id]`
              query, and a handle wearing that attribute would be read as a card.
            */}
            {locked || editingPinId !== pin.id ? null : (
              <>
                <div
                  className="home-pin__resize home-pin__resize--width"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Width of ${cardLabelOf(pin)}`}
                  tabIndex={0}
                  title="Drag to set this card's width — the arrow keys step it"
                  {...resize.handleProps(pin.id, "width")}
                />
                <div
                  className="home-pin__resize home-pin__resize--height"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label={`Height of ${cardLabelOf(pin)}`}
                  tabIndex={0}
                  title="Drag to set this card's height — the arrow keys step it"
                  {...resize.handleProps(pin.id, "height")}
                />
              </>
            )}
          </div>
        ))}
        </div>

        {showFinanceInstall ? (
        <section className="home-card home-rail__finance-cta">
          <h2 className="home-card__title">Finance</h2>
          <p className="home-card__empty">
            Install the kit into the Finance area. It adds the ledger databases and starter pages.
          </p>
          <Button
            variant="primary"
            className="home-dashboard__submit"
            onClick={async () => {
              const res = await api().kitInstallFinance();
              if (res.ok) await load();
            }}
          >
            Install Finance kit
          </Button>
        </section>
        ) : null}

      {/* How a keyboard operator learns that the card they landed on can be
          moved at all. The grip used to say so by existing; with it gone, the
          card names its own keys. It is a description rather than a label,
          because a card's name is its own heading and a label here would
          replace it. */}
      {locked ? null : (
        <p className="visually-hidden" id="pin-arrange-hint">
          Press Enter to move this card: the arrow keys place it, Enter drops it, Escape cancels.
        </p>
      )}

      {/* Arranging is a gesture, so its outcome is not visible in the chrome the
          way a button's is: this line is how a keyboard or screen-reader
          operator learns that the card moved, that the order was saved, or that
          the vault refused it. Polite, not assertive — an arrangement is not an
          emergency, and the operator is mid-gesture. */}
      <p
        className="visually-hidden"
        role="status"
        aria-live="polite"
        data-testid="pin-arrange-status"
      >
        {arrange.announce}
      </p>

      {/* The same for a size: a drag has no button to come back to, and a
          handle's own value is only read when it has focus. */}
      <p
        className="visually-hidden"
        role="status"
        aria-live="polite"
        data-testid="pin-resize-status"
      >
        {resize.announce}
      </p>

      {/* The board's own yes/no question, drawn over the window it was asked
          from. Delete is the one thing here the vault cannot bring back, so it
          is the one thing that asks. */}
      {dialog}
    </div>
  );
}
