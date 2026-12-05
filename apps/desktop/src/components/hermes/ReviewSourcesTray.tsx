/**
 * The review interview's context, as one tray on the composer's context line.
 *
 * A review chat is not just a chat: it is bound to one `(cadence, period,
 * scope)`, and main gives it that period's whole pack on every turn. The
 * operator needs to see two things at once — what the interview already knows,
 * and that the page in front of them is *not* being sent by default. A row of
 * loose pills says neither of those well: the journal chip has nowhere to put
 * the period, and the page pill has to explain an exception it cannot name.
 *
 * So the row carries one control whose label is the journal count and whose
 * state word is the page's, and pressing it opens the inventory:
 *
 *  - the review it is bound to, and the scope it is writing;
 *  - the period's journal, with the days behind a disclosure;
 *  - the cards this chat is about, each removable here (they have no pills of
 *    their own while the tray is the row);
 *  - the page, with the one action that sends it or stops sending it.
 *
 * The tray is a disclosure, not a modal: Escape and a click outside close it,
 * the trigger toggles it, and the page action is a real `aria-pressed` button.
 * It is absent for an ordinary chat, which keeps the page pill and card pills
 * it always had.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  Eye,
  EyeOff,
  Layers,
  MessageSquare,
  X,
} from "lucide-react";
import {
  formatLocalIsoDate,
  periodLabel,
  REVIEW_PACK_DAILY_NOTE_CAP,
  type DomainRecord,
} from "@lifequest/vault-core/pure";
import {
  isReviewCadenceRoute,
  journalContextWindow,
  REVIEW_CADENCE_LABEL,
  type BoundReview,
} from "@/lib/review-context";
import type { ChatCardContext } from "@/state/ChatDockProvider";
import { useVault } from "@/state/VaultProvider";
import type { BoundReviewJournal } from "@/components/hermes/useBoundReviewJournal";

const SCOPE_WHOLE_LIFE = "the whole life";
const SCOPE_WHOLE_DAY = "the day as a whole";

/**
 * What the review's scope is called in the operator's words.
 *
 * The daily review has one scope, `overall`, but it means the day rather than
 * the life; a weekly-or-longer `overall` means the life. An area scope is the
 * area's own display name, so the tray names the section the interview writes
 * rather than its slug.
 */
function scopeName(
  binding: BoundReview,
  domains: readonly DomainRecord[],
): string {
  if (binding.cadence === "daily") return SCOPE_WHOLE_DAY;
  if (binding.scope === "overall") return SCOPE_WHOLE_LIFE;
  return (
    domains.find((domain) => domain.slug === binding.scope)?.meta.name ??
    binding.scope
  );
}

export function ReviewSourcesTray({
  journal,
  pageContext,
  setPageContextOn,
  cards,
  removeCardContext,
}: {
  journal: BoundReviewJournal;
  pageContext: { route: string; label: string; on: boolean };
  setPageContextOn: (on: boolean) => void;
  cards: readonly ChatCardContext[];
  removeCardContext: (pinId: string) => void;
}) {
  const { binding, dates, error, weekStartDay } = journal;
  const { snapshot } = useVault();
  const domains = snapshot?.domains ?? [];
  const [open, setOpen] = useState(false);
  const [daysOpen, setDaysOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  // A different interview is a different tray: leaving it open over the next
  // chat would describe the one before it.
  useEffect(() => {
    setOpen(false);
    setDaysOpen(false);
  }, [binding?.cadence, binding?.period, binding?.scope]);

  useEffect(() => {
    if (!open) setDaysOpen(false);
  }, [open]);

  // The composer's own menu idiom: Escape and a click outside close it, the
  // trigger toggles it.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  if (!binding) return null;

  const journalWindow =
    dates && !error
      ? journalContextWindow(dates, REVIEW_PACK_DAILY_NOTE_CAP)
      : null;
  const count = journalWindow?.sent.length ?? null;
  const listed = journalWindow ? [...journalWindow.sent].reverse() : [];
  const triggerLabel =
    count === null
      ? "Journal"
      : `${count} journal day${count === 1 ? "" : "s"}`;
  const pageKind = pageContext.on ? "page on" : "page off";
  const period = periodLabel(binding.cadence, binding.period, weekStartDay);
  const scope = scopeName(binding, domains);
  const reviewName = `${REVIEW_CADENCE_LABEL[binding.cadence]} review`;
  const journalValue = error
    ? "not readable"
    : count === null
      ? "reading…"
      : journalWindow && journalWindow.total === 0
        ? "no notes"
        : journalWindow?.truncated
          ? `${count} of ${journalWindow.total} days`
          : `${count} ${count === 1 ? "day" : "days"}`;

  return (
    <div className="chat-panel__tray" ref={wrapRef}>
      <button
        type="button"
        className="chat-panel__tray-pill"
        data-testid="chat-context-tray"
        data-state={open ? "open" : "closed"}
        data-page={pageContext.on ? "on" : "off"}
        aria-label={`Context: ${triggerLabel}, ${pageKind}. Open the sources.`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={`${triggerLabel} in context, ${pageKind} — open what this interview already carries`}
        onClick={() => setOpen((current) => !current)}
      >
        <Layers size={12} aria-hidden />
        <span className="chat-panel__tray-pill-label">{triggerLabel}</span>
        <span className="chat-panel__tray-pill-kind">{pageKind}</span>
        <ChevronDown className="chat-panel__tray-caret" size={11} aria-hidden />
      </button>

      {open ? (
        <div
          className="chat-panel__tray-pop"
          id={panelId}
          role="group"
          aria-label="In context"
        >
          <p className="chat-panel__tray-eyebrow">In context</p>
          <p className="chat-panel__tray-title">{reviewName}</p>
          <p className="chat-panel__tray-sub">
            {period} · {scope}
          </p>
          <p className="chat-panel__tray-note">
            The period pack — signals, tasks, goals, events and this period&apos;s
            notes — rides every turn.
          </p>

          <div className="chat-panel__tray-divider" aria-hidden />
          <div className="chat-panel__tray-row">
            <BookOpen size={12} aria-hidden />
            <span className="chat-panel__tray-label">Journal</span>
            <span className="chat-panel__tray-value">{journalValue}</span>
            {listed.length > 0 ? (
              <button
                type="button"
                className="chat-panel__tray-link"
                aria-expanded={daysOpen}
                onClick={() => setDaysOpen((current) => !current)}
              >
                {daysOpen ? "Hide days" : "Show days"}
              </button>
            ) : null}
          </div>

          {daysOpen && listed.length > 0 ? (
            <ul
              className="chat-panel__tray-days"
              aria-label="Journal days in context"
            >
              {listed.map((date) => (
                <li key={date} className="chat-panel__tray-day">
                  {formatLocalIsoDate(date)}
                </li>
              ))}
            </ul>
          ) : null}

          {error ? (
            <p className="chat-panel__tray-note" role="status">
              The period&apos;s daily notes could not be read: {error}. The
              interview&apos;s pack is read separately and may still carry them.
            </p>
          ) : journalWindow && journalWindow.total === 0 ? (
            <p className="chat-panel__tray-note" role="status">
              No daily notes in this period. This interview&apos;s pack carries
              none.
            </p>
          ) : journalWindow?.truncated ? (
            <p className="chat-panel__tray-note">
              The latest {count} of {journalWindow.total} days ride this
              interview; its pack keeps the most recent.
            </p>
          ) : null}

          {cards.length > 0 ? (
            <>
              <div className="chat-panel__tray-divider" aria-hidden />
              <div className="chat-panel__tray-row">
                <MessageSquare size={12} aria-hidden />
                <span className="chat-panel__tray-label">Cards</span>
                <span className="chat-panel__tray-value">
                  {cards.length === 1 ? "1 card" : `${cards.length} cards`}
                </span>
              </div>
              <ul className="chat-panel__tray-cards">
                {cards.map((card) => (
                  <li key={card.pin.id} className="chat-panel__tray-card">
                    <span
                      className="chat-panel__tray-card-label"
                      title={card.label}
                    >
                      {card.label}
                    </span>
                    <button
                      type="button"
                      className="chat-panel__tray-card-remove"
                      aria-label={`Remove "${card.label}" from context`}
                      title="Remove card from context"
                      onClick={() => removeCardContext(card.pin.id)}
                    >
                      <X size={11} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <div className="chat-panel__tray-divider" aria-hidden />
          <div className="chat-panel__tray-row">
            {pageContext.on ? (
              <Eye size={12} aria-hidden />
            ) : (
              <EyeOff size={12} aria-hidden />
            )}
            <span className="chat-panel__tray-label">Page</span>
            <span className="chat-panel__tray-value">
              {pageContext.label} · {pageContext.on ? "in context" : "off"}
            </span>
            <button
              type="button"
              className="chat-panel__tray-action"
              aria-pressed={pageContext.on}
              onClick={() => setPageContextOn(!pageContext.on)}
            >
              {pageContext.on ? "Stop sending" : "Send this page"}
            </button>
          </div>
          <p className="chat-panel__tray-note">
            {pageContext.on
              ? "The page rides your next message."
              : isReviewCadenceRoute(pageContext.route)
                ? "Review pages start out of context."
                : "This page will not be sent."}
          </p>
        </div>
      ) : null}
    </div>
  );
}
