import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import {
  formatLocalIsoDayMonth,
  isoWeekOf,
  periodBounds,
  periodLabel,
  type ReviewCadence,
  type WeekStartDay,
} from "@lifequest/vault-core/pure";

/** One period the cadence has, as the index knows it. */
export type ReviewHistoryRow = {
  period: string;
  status: "missing" | "draft" | "done";
  /** Multi-area draft rows count finished live areas against the live total. */
  progress?: { done: number; total: number };
};

type Props = {
  cadence: ReviewCadence;
  /** The periods, newest first: the page's own period, then every earlier review. */
  rows: readonly ReviewHistoryRow[];
  /** The period the page is on: its row is the current one. */
  currentPeriod: string;
  weekStartDay: WeekStartDay;
  open: boolean;
  onToggle: () => void;
  onSelect: (period: string) => void;
};

/**
 * A period's name at the width of a mini sidebar: `W49 '26`, `14 Nov '26`,
 * `Nov 2026`. The full label is the row's tooltip, so nothing is lost — the
 * column is narrow because the index is a list of destinations, not a document.
 */
function compactLabel(
  cadence: ReviewCadence,
  period: string,
  weekStartDay: WeekStartDay,
): string {
  if (cadence === "daily") {
    return `${formatLocalIsoDayMonth(period)} '${period.slice(2, 4)}`;
  }
  if (cadence === "weekly") {
    const bounds = periodBounds("weekly", period, weekStartDay);
    const isoWeek = bounds.ok ? isoWeekOf(bounds.value.end) : null;
    if (isoWeek) return `W${isoWeek.week} '${String(isoWeek.year).slice(-2)}`;
  }
  return periodLabel(cadence, period, weekStartDay);
}

/**
 * The period index beside the review: every period this cadence has a review
 * for, newest first, so a week is reached by name rather than by stepping.
 *
 * THE PAGE IS THE PERIOD, and the pager's arrows could only ever walk it one
 * step at a time: to read a review from six weeks ago the operator pressed
 * Back six times, passing through periods they did not want. The index is the
 * same navigation at the scale of a year, listed the way the operator thinks
 * about it — the most recent first. It is also where a period that was skipped
 * is visible as skipped, because a row's mark says whether its review was
 * started, finished or never opened.
 *
 * ONE ROW IS THE PAGE. It sits in the review's own grid row, so its cap lines up
 * with the checklist's on the wide arrangement instead of floating above the
 * page, and it is flush with the sheet's leading edge.
 *
 * IT FOLDS AWAY. Collapsed, the column narrows to the toggle alone and the
 * document takes the room back — the index is a convenience, never a tax on the
 * reading measure.
 *
 * ITS NAME SAYS WHICH SIDE OF THE PAGE IT IS. The column lists the periods
 * already reviewed, so its cap reads `Past reviews`: `Reviews` alone named the
 * rail and the wing, not the list, and the list is what the column is.
 */
export function ReviewHistory({
  cadence,
  rows,
  currentPeriod,
  weekStartDay,
  open,
  onToggle,
  onSelect,
}: Props) {
  return (
    <nav
      className="review-history"
      data-testid="review-history"
      data-open={open ? "true" : "false"}
      aria-label="Review history"
    >
      <div className="review-history__cap">
        {open ? <h2 className="review-history__title">Past reviews</h2> : null}
        <button
          type="button"
          className="review-history__toggle"
          data-testid="review-history-toggle"
          aria-expanded={open}
          aria-label={open ? "Collapse review history" : "Expand review history"}
          title={open ? "Collapse review history" : "Expand review history"}
          onClick={onToggle}
        >
          {open ? (
            <PanelLeftClose size={15} aria-hidden />
          ) : (
            <PanelLeftOpen size={15} aria-hidden />
          )}
        </button>
      </div>

      {open ? (
        rows.length > 0 ? (
          <ol className="review-history__list" data-testid="review-history-list">
            {rows.map((row) => (
              <li key={row.period}>
                <button
                  type="button"
                  className="review-history__row"
                  data-testid={`review-history-row-${row.period}`}
                  data-status={row.status}
                  aria-current={row.period === currentPeriod ? "page" : undefined}
                  title={periodLabel(cadence, row.period, weekStartDay)}
                  onClick={() => onSelect(row.period)}
                >
                  <span className="review-history__label">
                    {compactLabel(cadence, row.period, weekStartDay)}
                  </span>
                  {row.status === "draft" && row.progress ? (
                    <span
                      className="review-history__progress"
                      aria-label={`${row.progress.done} of ${row.progress.total} areas done`}
                    >
                      {row.progress.done}/{row.progress.total}
                    </span>
                  ) : null}
                  <span className="review-history__mark" aria-hidden>
                    {row.status === "done" ? (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.8}
                      >
                        <path d="M4 12l5 5L20 6" />
                      </svg>
                    ) : row.status === "draft" ? (
                      <svg viewBox="0 0 24 24">
                        <circle cx="12" cy="12" r="4" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <circle cx="12" cy="12" r="8" />
                      </svg>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="review-history__empty" data-testid="review-history-empty">
            No reviews yet.
          </p>
        )
      ) : null}
    </nav>
  );
}
