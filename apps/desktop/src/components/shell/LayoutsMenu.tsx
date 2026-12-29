import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { LayoutTemplate, Minus, Plus, RotateCcw, ZoomIn } from "lucide-react";
import { useChatDock, type LayoutId } from "@/state/ChatDockProvider";
import { useOptionalChatDisplay } from "@/state/ChatDisplayProvider";
import { useOptionalPageZoom } from "@/state/PageZoomProvider";
import {
  CHAT_ZOOM_MAX,
  CHAT_ZOOM_MIN,
  DEFAULT_CHAT_DISPLAY_SETTINGS,
} from "@/lib/chat-display";
import {
  DEFAULT_PAGE_ZOOM,
  PAGE_ZOOM_MAX,
  PAGE_ZOOM_MIN,
} from "@/lib/page-zoom";
import { useMenuPosition } from "@/components/ui/useMenuPosition";

/**
 * The layouts control and its picker.
 *
 * The studio is one window made of the same three panes, and sometimes the
 * operator wants them in a different shape: the page alone, the conversation
 * alone, or the two of them sharing the frame evenly. The picker is the door to
 * those shapes, and it sits in the title bar beside the day/night control,
 * because what it changes is the window's own arrangement — like the palette,
 * not like anything inside a page.
 *
 * It is a popover, not a sheet: four thumbnails small enough to take in at a
 * glance and press in one movement, the way a window manager's layout gallery
 * works. The thumbnails are drawn from the app's own tokens — the rail, the
 * page and the agent as three blocks in their real order — so the card shows
 * the arrangement rather than describing it.
 *
 * The four arrangements are:
 *
 *  - **Studio** — the shipped studio, the dock back at its own width.
 *  - **Page · Agent** — an even split, page leading, agent trailing.
 *  - **Agent · Page** — the same split with the panes swapped.
 *  - **Full agent** — the dock's own full-screen mode: the page leaves and the
 *    agent takes the workspace beside the rail.
 *
 * Nothing here owns an arrangement: every card writes the dock's own state
 * through `setLayout`, and the card that reads as pressed is the one derived
 * from that state. So a swap, a collapse or the dock's own full-screen control
 * moves the picker's answer with it instead of leaving a stale tick behind.
 *
 * The picker carries one setting beside the shapes: the page's zoom. It belongs
 * to the same question — how much of the window the page gets — and the strip has
 * no room for a second door, so the same popover holds both. Its stepper is not a
 * card and does not close the menu: the operator presses `+` and watches the page
 * behind it grow, which is the whole reason the control is here rather than in a
 * settings sheet. The value is the `PageZoomProvider`'s, the same one `Ctrl` and
 * the wheel write over the page, so the two cannot disagree.
 */

type LayoutOption = {
  id: LayoutId;
  label: string;
  /** What the card does, said in one line for the tooltip and the screen
   *  reader; the thumbnail carries the shape itself. */
  hint: string;
};

const LAYOUT_OPTIONS: readonly LayoutOption[] = [
  {
    id: "studio",
    label: "Studio",
    hint: "The studio: rail, page and agent at the dock's own width",
  },
  {
    id: "page-agent",
    label: "Page · Agent",
    hint: "Even split: the page on the left, the agent on the right",
  },
  {
    id: "agent-page",
    label: "Agent · Page",
    hint: "Even split: the agent on the left, the page on the right",
  },
  {
    id: "agent",
    label: "Full agent",
    hint: "Full-screen chat: the agent takes the workspace beside the rail",
  },
];

/** The pointer rests here a moment before the picker appears; a stray crossing
 *  of the titlebar should not open it. */
const OPEN_DELAY_MS = 130;
/** Long enough to cross the gap between the control and the picker, short
 *  enough that leaving the picker feels immediate. */
const CLOSE_DELAY_MS = 220;

/**
 * One card's thumbnail: the same three panes, in the order the card puts them.
 *
 * The rail is always first — it is the window's chrome and it never leaves —
 * and each block is a plain span so the stylesheet alone decides the fills
 * (the agent wears the accent tint, so the eye finds it in every card).
 */
function LayoutThumbnail({ id }: { id: LayoutId }) {
  return (
    <span
      className={`layout-thumb layout-thumb--${id}`}
      aria-hidden="true"
      data-testid={`layout-thumb-${id}`}
    >
      <span
        className="layout-thumb__pane layout-thumb__pane--rail"
        data-pane="rail"
      />
      {id === "agent-page" ? (
        <>
          <span
            className="layout-thumb__pane layout-thumb__pane--agent"
            data-pane="agent"
          />
          <span
            className="layout-thumb__pane layout-thumb__pane--page"
            data-pane="page"
          />
        </>
      ) : id === "agent" ? (
        <span
          className="layout-thumb__pane layout-thumb__pane--agent"
          data-pane="agent"
        />
      ) : (
        <>
          <span
            className="layout-thumb__pane layout-thumb__pane--page"
            data-pane="page"
          />
          <span
            className="layout-thumb__pane layout-thumb__pane--agent"
            data-pane="agent"
          />
        </>
      )}
    </span>
  );
}

/**
 * The titlebar's layouts control.
 *
 * Resting the pointer on the control opens the picker, the same gesture the
 * day/night control teaches one button over, so the operator can look at the
 * four shapes before committing to one. A press still opens it too (and a
 * second press closes it), because that is the door a keyboard or a touch screen
 * has; a press outside it, Escape, or leaving both the control and the picker
 * closes it.
 *
 * The menu is portalled to the body because the window strip owns the trigger
 * and must not decide where the menu is drawn, and it is positioned off the
 * trigger on every open, resize and scroll so a moving window cannot leave it
 * behind.
 *
 * The timers are the same pair the theme quick menu uses: a short open delay so
 * a pointer merely crossing the strip does not flash the picker, and a longer
 * close delay so the pointer can cross the gap between the control and the
 * picker without it vanishing underneath.
 */
export function LayoutsMenu({
  className,
  iconSize = 18,
  placement = "top-center",
}: {
  className?: string;
  iconSize?: number;
  placement?: "bottom-end" | "top-center";
}) {
  const { layout, setLayout } = useChatDock();
  /*
   * The page's size and the chat bar's size, beside the window's shape. Both
   * are facts about the frame the operator is reading, so they share one
   * popover instead of a second door. Both readings are optional because a rig
   * can mount the shell without the full provider stack: there the steppers
   * draw the shipped 100% and change nothing.
   */
  const pageZoom = useOptionalPageZoom();
  const pageZoomValue = pageZoom?.zoom ?? DEFAULT_PAGE_ZOOM;
  const canZoomIn = pageZoomValue < PAGE_ZOOM_MAX;
  const canZoomOut = pageZoomValue > PAGE_ZOOM_MIN;

  const chatDisplay = useOptionalChatDisplay();
  const chatZoomValue = chatDisplay?.zoom ?? DEFAULT_CHAT_DISPLAY_SETTINGS.zoom;
  const canChatZoomIn = chatZoomValue < CHAT_ZOOM_MAX;
  const canChatZoomOut = chatZoomValue > CHAT_ZOOM_MIN;

  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const { menuStyle, updateMenuPosition } = useMenuPosition(
    triggerRef,
    placement,
    { width: 18.5 * 16 },
  );

  const clearTimers = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleOpen = useCallback(() => {
    if (open) return;
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    cancelClose();
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null;
      setOpen(true);
    }, OPEN_DELAY_MS);
  }, [open, cancelClose]);

  const scheduleClose = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  }, []);

  useEffect(() => {
    setMounted(true);
    return clearTimers;
  }, [clearTimers]);

  const close = useCallback(
    (returnFocus = true) => {
      clearTimers();
      setOpen(false);
      if (returnFocus) triggerRef.current?.focus();
    },
    [clearTimers],
  );

  /**
   * The menu's own keyboard walk: a small radio group, so the arrow keys move
   * between the cards the way a menu's owner expects and Home/End jump to the
   * ends. Tab still leaves the group.
   */
  const onMenuKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const cards = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>(
          ".layouts-menu__card",
        ) ?? [],
      );
      if (cards.length === 0) return;
      const index = cards.findIndex((card) => card === document.activeElement);
      const focusAt = (next: number) => {
        const card = cards[(next + cards.length) % cards.length];
        card?.focus();
        event.preventDefault();
      };
      if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        focusAt(index < 0 ? 0 : index + 1);
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        focusAt(index < 0 ? cards.length - 1 : index - 1);
      } else if (event.key === "Home") {
        focusAt(0);
      } else if (event.key === "End") {
        focusAt(cards.length - 1);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open) return;

    updateMenuPosition();

    function onMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      close(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [open, updateMenuPosition, close]);

  const popover =
    open && mounted ? (
      <div
        ref={menuRef}
        id="layouts-menu"
        className="settings-menu__popover settings-menu__popover--portal layouts-menu__popover"
        role="menu"
        aria-label="Layouts"
        data-testid="layouts-menu"
        style={menuStyle}
        onKeyDown={onMenuKeyDown}
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
      >
        <section className="settings-menu__section">
          <div className="settings-menu__section-title">
            <LayoutTemplate size={14} aria-hidden />
            <span>Layouts</span>
          </div>
          <div
            className="layouts-menu__grid"
            role="group"
            aria-label="Workspace layout"
          >
            {LAYOUT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={layout === option.id}
                aria-label={`${option.label} — ${option.hint}`}
                title={option.hint}
                data-testid={`layout-option-${option.id}`}
                className={[
                  "layouts-menu__card",
                  layout === option.id ? "is-active" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => {
                  setLayout(option.id);
                  close();
                }}
              >
                <LayoutThumbnail id={option.id} />
                <span className="layouts-menu__card-label">{option.label}</span>
              </button>
            ))}
          </div>
        </section>
        {/* The page's size. A stepper rather than a card: it is one number with
            two directions and a way back, and the menu has to stay open while it
            moves or the operator cannot watch the page under it change. The
            ends of the range are disabled rather than looping, and the readout is
            a polite live region so a keyboard user hears each notch. */}
        <section className="settings-menu__section layouts-menu__zoom-section">
          <div className="settings-menu__section-title">
            <ZoomIn size={14} aria-hidden />
            <span>Page zoom</span>
          </div>
          <div
            className="layouts-menu__zoom"
            role="group"
            aria-label="Page zoom"
          >
            <button
              type="button"
              className="layouts-menu__zoom-step"
              data-testid="layouts-zoom-out"
              aria-label="Zoom the page out"
              title="Zoom the page out"
              disabled={!canZoomOut}
              onClick={() => pageZoom?.stepZoom(-1)}
            >
              <Minus size={13} aria-hidden />
            </button>
            <span
              className="layouts-menu__zoom-value"
              data-testid="layouts-zoom-value"
              data-zoom={pageZoomValue}
              aria-live="polite"
            >
              {pageZoomValue}%
            </span>
            <button
              type="button"
              className="layouts-menu__zoom-step"
              data-testid="layouts-zoom-in"
              aria-label="Zoom the page in"
              title="Zoom the page in"
              disabled={!canZoomIn}
              onClick={() => pageZoom?.stepZoom(1)}
            >
              <Plus size={13} aria-hidden />
            </button>
            <button
              type="button"
              className="layouts-menu__zoom-reset"
              data-testid="layouts-zoom-reset"
              aria-label="Reset the page zoom to 100%"
              title="Reset the page zoom to 100%"
              disabled={pageZoomValue === DEFAULT_PAGE_ZOOM}
              onClick={() => pageZoom?.reset()}
            >
              <RotateCcw size={12} aria-hidden />
              <span>Reset</span>
            </button>
          </div>
        </section>
        {/* The chat bar's reading zoom, right beside the page zoom so the
            operator can read and adjust either surface from the same popover.
            Reset restores chat zoom to 100% without touching line spacing. */}
        <section className="settings-menu__section layouts-menu__zoom-section">
          <div className="settings-menu__section-title">
            <ZoomIn size={14} aria-hidden />
            <span>Chat zoom</span>
          </div>
          <div
            className="layouts-menu__zoom"
            role="group"
            aria-label="Chat zoom"
          >
            <button
              type="button"
              className="layouts-menu__zoom-step"
              data-testid="layouts-chat-zoom-out"
              aria-label="Zoom the chat out"
              title="Zoom the chat out"
              disabled={!canChatZoomOut}
              onClick={() => chatDisplay?.stepZoom(-1)}
            >
              <Minus size={13} aria-hidden />
            </button>
            <span
              className="layouts-menu__zoom-value"
              data-testid="layouts-chat-zoom-value"
              data-zoom={chatZoomValue}
              aria-live="polite"
            >
              {chatZoomValue}%
            </span>
            <button
              type="button"
              className="layouts-menu__zoom-step"
              data-testid="layouts-chat-zoom-in"
              aria-label="Zoom the chat in"
              title="Zoom the chat in"
              disabled={!canChatZoomIn}
              onClick={() => chatDisplay?.stepZoom(1)}
            >
              <Plus size={13} aria-hidden />
            </button>
            <button
              type="button"
              className="layouts-menu__zoom-reset"
              data-testid="layouts-chat-zoom-reset"
              aria-label="Reset the chat zoom to 100%"
              title="Reset the chat zoom to 100%"
              disabled={chatZoomValue === DEFAULT_CHAT_DISPLAY_SETTINGS.zoom}
              onClick={() =>
                chatDisplay?.setZoom(DEFAULT_CHAT_DISPLAY_SETTINGS.zoom)
              }
            >
              <RotateCcw size={12} aria-hidden />
              <span>Reset</span>
            </button>
          </div>
        </section>
      </div>
    ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={["layouts-menu__trigger", className]
          .filter(Boolean)
          .join(" ")}
        data-testid="layouts-trigger"
        aria-label="Layouts"
        title="Layouts"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="layouts-menu"
        onPointerEnter={scheduleOpen}
        onPointerLeave={scheduleClose}
        onClick={() => {
          // The press is both a way in (keyboard, touch, a deliberate click)
          // and the toggle that closes the picker. Clearing the hover timers
          // keeps a pending open from firing just after a closing press.
          clearTimers();
          setOpen((current) => !current);
        }}
      >
        <LayoutTemplate size={iconSize} aria-hidden />
      </button>
      {popover ? createPortal(popover, document.body) : null}
    </>
  );
}
