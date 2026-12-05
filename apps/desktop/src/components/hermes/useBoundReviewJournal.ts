/**
 * What a review interview already carries, for the composer's context tray.
 *
 * A review chat is bound to `(cadence, period, scope)` by the engine, and main
 * builds that period's pack on every turn. The renderer knows the binding from
 * the vault snapshot and can name the period's journal days with the same
 * window read the pack uses — so the tray can say what the model got without a
 * second answer to a question the engine already answers.
 *
 * The binding is resolved from the review index, not from the route or the
 * session icon: a review chat opened on the Dashboard is still that review's
 * chat, and an ordinary chat on a Review page is not. The vault's
 * `reloadGeneration` is the "something changed" signal, so a note written while
 * the interview is open moves the count without closing the chat.
 */
import { useEffect, useMemo, useState } from "react";
import {
  periodBounds,
  type WeekStartDay,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { boundReviewFor, type BoundReview } from "@/lib/review-context";
import { useVault } from "@/state/VaultProvider";

export type BoundReviewJournal = {
  /** The review this chat is bound to, or null for an ordinary conversation. */
  binding: BoundReview | null;
  /** The period's journal dates, oldest first, or null while loading. */
  dates: string[] | null;
  /** Why the window could not be read, when it could not. */
  error: string | null;
  /** The week start the period's label and bounds are drawn with. */
  weekStartDay: WeekStartDay;
};

export function useBoundReviewJournal(
  sessionId: string | null,
): BoundReviewJournal {
  const { snapshot, reloadGeneration } = useVault();
  const weekStartDay = snapshot?.settings.weekStartDay ?? "monday";
  const binding = useMemo(
    () => boundReviewFor(snapshot, sessionId),
    [snapshot, sessionId],
  );

  const [dates, setDates] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Depend on the binding's fields rather than the object: a vault refresh
  // rebuilds the snapshot (and the binding object with it) for a task tick or a
  // theme change, and that must not re-read a year of journal bodies. A real
  // move to another review, or a new week start, does.
  useEffect(() => {
    if (!binding) {
      setDates(null);
      setError(null);
      return;
    }
    const bounds = periodBounds(binding.cadence, binding.period, weekStartDay);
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
        // The same read the pack makes, so future, empty and unreadable notes
        // are already out of the count.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see the note above
  }, [
    binding?.cadence,
    binding?.period,
    binding?.scope,
    weekStartDay,
    reloadGeneration,
  ]);

  return { binding, dates, error, weekStartDay };
}
