/**
 * The Data page's one overlay frame: `New database`, `Import CSV / PDF` and
 * `Data settings`.
 *
 * WHY A MODAL AND NOT A RAIL
 *
 * These were three permanent panels in a right-hand rail on `/data`. Creating a
 * database, importing a file and setting the exchange rate are occasional acts;
 * held open beside the catalog they cost a third of the sheet's width every
 * second the operator is only browsing. So the acts moved behind the header's
 * buttons and this is the frame they open in.
 *
 * It is portalled to `document.body` for the reason `ConfirmDialog` is: the page
 * lives inside the shell's scrolling column, and a `position: fixed` backdrop
 * rendered in there is trapped in that column's stacking context (and can be
 * clipped by it). The window's stack is the one a modal promise needs.
 *
 * Three ways out, as everywhere else in the app: the cross, the scrim, Escape.
 * Focus moves to the first control on open and returns to the button that opened
 * it on close, so a keyboard operator is never dropped at the top of the page.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type DataDialogProps = {
  open: boolean;
  title: string;
  /** One line under the title: what this dialog is for. */
  hint?: string;
  /** Wider frame for the import dialog's mapping form. */
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function DataDialog({
  open,
  title,
  hint,
  wide = false,
  onClose,
  children,
}: DataDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  // The close handler is a new function on every parent render (every keystroke
  // in the name field). Held in a ref so the keyboard effect can depend on
  // `open` alone: if it depended on the handler, each render would tear the
  // effect down — returning focus to the opener mid-typing — and rebuild it.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The dialog's own first control takes the caret, not the corner cross.
    const first = panelRef.current?.querySelector<HTMLElement>(
      "[data-dialog-initial], " + FOCUSABLE,
    );
    (first ?? panelRef.current)?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      // A focus trap, kept here rather than promised into being later: a modal
      // that lets Tab walk out into the page behind it is a modal you can lose.
      const items = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      const back = returnFocusRef.current;
      if (back && document.contains(back)) back.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="data-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={wide ? "data-dialog data-dialog--wide" : "data-dialog"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={panelRef}
        tabIndex={-1}
      >
        <div className="data-dialog__head">
          <h2 className="data-dialog__title" id={titleId}>
            {title}
          </h2>
          <button
            type="button"
            className="data-dialog__close"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        {hint ? <p className="data-dialog__hint">{hint}</p> : null}
        <div className="data-dialog__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
