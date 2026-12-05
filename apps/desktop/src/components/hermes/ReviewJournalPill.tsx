/**
 * The review interview's journal, on the composer's context line.
 *
 * A review chat is given its whole period pack on every turn — life log, tasks,
 * goals, the previous review, and the period's daily notes — so the operator
 * can see what the interview already knows without waiting for it to ask. The
 * page pill says nothing about that; this chip does, and it stays out of the
 * way of the page pill's own on/off state.
 *
 * It is a disclosure, not a toggle. The notes are not something the operator
 * adds and removes; the engine binds them to `(cadence, period, scope)` and the
 * pack carries them for the life of that chat. A removable chip would promise a
 * send path the review engine does not have, so this one has no `×` — press it
 * to see the days, and the popover says what the pack does.
 *
 * The count comes from the same period-window read the engine's pack makes,
 * capped by the same number the pack uses. It is deliberately not
 * `dailyNoteList`'s raw index: the pack drops a future day, an empty hand-edited
 * note and an unreadable file, and the chip must count what the model got, not
 * what happens to exist on disk.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronDown } from "lucide-react";
import {
  formatLocalIsoDate,
  periodBounds,
  periodLabel,
  REVIEW_PACK_DAILY_NOTE_CAP,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { boundReviewFor, journalContextWindow } from "@/lib/review-context";
import { useVault } from "@/state/VaultProvider";

const CADENCE_LABEL = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
} as const;

export function ReviewJournalPill({ sessionId }: { sessionId: string | null }) {
  const { snapshot, reloadGeneration } = useVault();
  const weekStartDay = snapshot?.settings.weekStartDay ?? "monday";
  const binding = useMemo(
    () => boundReviewFor(snapshot, sessionId),
    [snapshot, sessionId],
  );
  const bounds = useMemo(
    () =>
      binding
        ? periodBounds(binding.cadence, binding.period, weekStartDay)
        : null,
    [binding, weekStartDay],
  );

  const [dates, setDates] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  // The same window read the review pack makes, so the chip counts the days the
  // model actually receives: future, empty and unreadable notes are already out.
  // `reloadGeneration` is the vault's own "something changed" signal, so a note
  // written while the interview is open moves the count without closing the
  // chat.
  useEffect(() => {
    if (!binding) {
      setDates(null);
      setError(null);
      return;
    }
    if (!bounds) return;
    if (!bounds.ok) {
      setDates([]);
      setError(bounds.error);
      return;
    }
    let live = true;
    setDates(null);
    setError(null);
    void (async () => {
      try {
        const result = await api().dailyNoteWindow(
          bounds.value.start,
          bounds.value.end,
        );
        if (!live) return;
        if (!result.ok) {
          setDates([]);
          setError(result.error);
          return;
        }
        setDates(result.value.map((note) => note.date));
      } catch (err) {
        if (!live) return;
        setDates([]);
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      live = false;
    };
  }, [binding, bounds, reloadGeneration]);

  // A chat that stops being an interview (or a vault switch) takes its chip
  // with it; a popover left open over the next conversation would describe the
  // one before it.
  useEffect(() => {
    if (!binding) setOpen(false);
  }, [binding]);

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

  const journal =
    dates && !error
      ? journalContextWindow(dates, REVIEW_PACK_DAILY_NOTE_CAP)
      : null;
  const count = journal?.sent.length ?? null;
  const label =
    count === null
      ? "Journal"
      : `${count} journal day${count === 1 ? "" : "s"}`;
  const period = periodLabel(binding.cadence, binding.period, weekStartDay);
  const title =
    count === null
      ? `This interview's journal is in context${error ? ` — ${error}` : ""}`
      : journal?.truncated
        ? `${count} journal days in context — the latest ${count} of ${journal.total} in this period`
        : `${label} in context — this period's journal rides every turn`;

  // Oldest first is the engine's order; the operator reads a list of days the
  // way a calendar does, newest first, so only the popover reverses it.
  const listed = journal ? [...journal.sent].reverse() : [];

  return (
    <div className="chat-panel__journal" ref={wrapRef}>
      <button
        type="button"
        className="chat-panel__journal-pill"
        data-testid="chat-journal-context"
        data-state={open ? "open" : "closed"}
        data-truncated={journal?.truncated ? "true" : undefined}
        aria-label={`${label} in context — this interview's daily notes`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={title}
        onClick={() => setOpen((current) => !current)}
      >
        <BookOpen size={12} aria-hidden />
        <span className="chat-panel__journal-label">{label}</span>
        <ChevronDown
          className="chat-panel__journal-caret"
          size={11}
          aria-hidden
        />
      </button>

      {open ? (
        <div
          className="chat-panel__journal-pop"
          id={panelId}
          role="group"
          aria-label="Journal in context"
        >
          <p className="chat-panel__journal-title">Journal in context</p>
          <p className="chat-panel__journal-sub">
            {CADENCE_LABEL[binding.cadence]} · {period}
            {count !== null
              ? ` · ${count} ${count === 1 ? "day" : "days"}`
              : ""}
          </p>
          {error ? (
            <p className="chat-panel__journal-note" role="status">
              The period&apos;s daily notes could not be read: {error}. The
              interview&apos;s pack is read separately and may still carry
              them.
            </p>
          ) : listed.length === 0 ? (
            <p className="chat-panel__journal-note" role="status">
              No daily notes in this period. This interview&apos;s pack carries
              none.
            </p>
          ) : (
            <>
              <ul className="chat-panel__journal-days">
                {listed.map((date) => (
                  <li key={date} className="chat-panel__journal-day">
                    {formatLocalIsoDate(date)}
                  </li>
                ))}
              </ul>
              <p className="chat-panel__journal-note">
                {journal?.truncated
                  ? `The latest ${count} of ${journal.total} days ride this interview; its pack keeps the most recent.`
                  : "These notes ride every turn of this interview — they are not a one-off attachment."}
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
