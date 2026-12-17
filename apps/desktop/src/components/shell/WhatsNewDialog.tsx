import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { LifeQuestEmblem } from "@/components/brand/LifeQuestEmblem";
import { formatReleaseDate, type WhatsNewRelease } from "@/lib/whats-new";
import { ReleaseNotes } from "./ReleaseNotes";

/**
 * The "what's new" sheet: the release, drawn as a short magazine page rather
 * than as the update dialog's technical offer.
 *
 * It is a separate surface from `UpdateDialog` on purpose. The offer answers
 * "should I install this?" and ends in a download; this panel answers "what did
 * I get?" and ends in a dismissal. The offer's own **What's new** door opens
 * this sheet over the popup rather than folding a second, plainer reader into
 * it, so the one place release notes are read is always the full page.
 *
 * The banner is the app's own landscape, not artwork: four topographic lines and
 * a dashed trail, drawn with the brand's ink at a low opacity over the card. It
 * gives the sheet a cover without adding a picture, a texture or a second
 * frame. The version sits in the kicker under it, where the operator expects the
 * exact number.
 *
 * Focus follows the app's modal promise: the cross, the release link and Got it
 * are the only tab stops, Tab wraps between them, Escape and the scrim both
 * close, and the control that opened the sheet gets the caret back.
 */
export function WhatsNewDialog({
  open,
  release,
  kicker,
  stamp = "Update",
  onClose,
  onAllReleases,
}: {
  open: boolean;
  release: WhatsNewRelease | null;
  /** The line above the title, e.g. `Updated to v0.4.0`. */
  kicker?: string;
  /** The banner's small label. */
  stamp?: string;
  onClose: () => void;
  /** Opens the release page; omitted when the app has no URL to offer. */
  onAllReleases?: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    // The opener is whatever had the caret before the panel mounted. It is read
    // here rather than during render because a modal is allowed to move focus
    // only after it exists; focusing the primary action is the same effect's
    // second job, so the capture happens before that focus, and the cleanup
    // hands the caret back to a control that is still on the page.
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement ? active : null;
    const frame = requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>(".whats-new__got")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      const target = returnFocusRef.current;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (!focusable.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (current === first || current === panel)) {
        event.preventDefault();
        last.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !release) return null;

  const date = formatReleaseDate(release.date);
  const resolvedKicker = kicker ?? `LifeQuest v${release.version}`;

  return createPortal(
    <div
      className="whats-new-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="whats-new"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
        data-whats-new={release.version}
        data-whats-new-source={release.source}
      >
        <div className="whats-new__banner">
          <Contours />
          <div className="whats-new__banner-row">
            <span className="whats-new__stamp">
              <span className="whats-new__stamp-mark" aria-hidden="true">
                <LifeQuestEmblem />
              </span>
              {stamp}
            </span>
            <button
              type="button"
              className="whats-new__close"
              aria-label="Close"
              title="Close"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="whats-new__body">
          <div className="whats-new__kicker-row">
            <p className="whats-new__kicker" data-whats-new-kicker="">
              {resolvedKicker}
            </p>
            {date ? <p className="whats-new__date">{date}</p> : null}
          </div>
          <h2 className="whats-new__title" id={titleId}>
            Here's what's new
          </h2>
          <ReleaseNotes release={release} />
        </div>

        <footer className="whats-new__footer">
          {onAllReleases ? (
            <Button
              type="button"
              variant="outline"
              className="whats-new__all"
              aria-label="All releases"
              onClick={onAllReleases}
            >
              All releases
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            variant="primary"
            className="whats-new__got"
            onClick={onClose}
          >
            Got it
          </Button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** The cover's landscape: contour lines and one trail, never a bitmap. */
function Contours() {
  return (
    <svg
      className="whats-new__contours"
      viewBox="0 0 576 112"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <g className="whats-new__contour-group" fill="none">
        <path
          className="whats-new__contour"
          d="M-30 98 C 70 98 120 74 210 80 S 340 110 440 90 S 540 58 620 66"
        />
        <path
          className="whats-new__contour"
          d="M-30 84 C 70 84 120 60 210 66 S 340 96 440 76 S 540 44 620 52"
        />
        <path
          className="whats-new__contour"
          d="M-30 70 C 70 70 120 46 210 52 S 340 82 440 62 S 540 30 620 38"
        />
        <path
          className="whats-new__contour"
          d="M-30 56 C 70 56 120 32 210 38 S 340 68 440 48 S 540 16 620 24"
        />
      </g>
      <path
        className="whats-new__trail"
        d="M 40 116 C 160 108 220 94 320 90 S 430 78 470 66"
        fill="none"
      />
      <circle className="whats-new__trail-halo" cx="470" cy="66" r="9" />
      <circle className="whats-new__trail-dot" cx="470" cy="66" r="2.6" />
    </svg>
  );
}
