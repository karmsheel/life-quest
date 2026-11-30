import { Button } from "@/components/ui/Button";

export type ReviewChecklistStatus = "missing" | "draft" | "done";

export type ReviewChecklistRow = {
  scope: string;
  label: string;
  status: ReviewChecklistStatus;
};

type Props = {
  /** Overall first, then the live areas in the vault's order — the tab order. */
  rows: readonly ReviewChecklistRow[];
  /** The page the tab row is on: its row is the one marked as current. */
  activeScope: string;
  /** Every live area's page is done; the life review is the only thing left. */
  allAreasDone: boolean;
  /** The notebook is locked: nothing can be started, only read. */
  locked: boolean;
  busy: boolean;
  /** Start (or resume) one scope: `overall` for the life review, else the slug. */
  onStart: (scope: string) => void;
};

const STATUS_TEXT: Record<ReviewChecklistStatus, string> = {
  missing: "Not started",
  draft: "In progress",
  done: "Complete",
};

/** The one sentence the Overall row wears while the areas still gate it. */
const GATE_HINT =
  "Complete all the area reviews to unlock the overall review.";

/**
 * The review checklist: every review this period owes, one line each.
 *
 * It sits above the tab row and below the page heading. Each row owns its own
 * Start review, so an area review never waits for the Overall page to be opened
 * first — the old mechanism that made Overall the only door in is gone. The
 * Overall row is the one exception: its button is greyed until every live area's
 * page is complete, and its tooltip says exactly what unlocks it.
 *
 * Status is derived from the notebook summary the page already loaded, so the
 * checklist and the tabs can never disagree: a scope with no page entry has not
 * been started.
 */
export function ReviewChecklist({
  rows,
  activeScope,
  allAreasDone,
  locked,
  busy,
  onStart,
}: Props) {
  const overall = rows.find((row) => row.scope === "overall") ?? null;
  const areas = rows.filter((row) => row.scope !== "overall");
  const done = areas.filter((row) => row.status === "done").length;
  const overallDone = overall?.status === "done";

  const overallStatus: ReviewChecklistStatus | "locked" = !allAreasDone
    ? "locked"
    : overallDone
      ? "done"
      : (overall?.status ?? "missing");
  const overallText =
    overallStatus === "locked" ? "Locked" : STATUS_TEXT[overallStatus];

  const progress =
    locked && overallDone
      ? "Review complete — read-only."
      : allAreasDone
        ? "Every area is reviewed — the life review is ready"
        : `${done} of ${areas.length} areas done · Life review unlocks when every area is done`;

  const overallDisabled = busy || locked || !allAreasDone;
  const overallTitle = !allAreasDone
    ? GATE_HINT
    : locked
      ? "This review is locked."
      : undefined;

  return (
    <section
      className="review-checklist"
      data-testid="review-checklist"
      aria-label="Review checklist"
    >
      <header className="review-checklist__header">
        <h2 className="review-checklist__title">Review checklist</h2>
        <p
          className="review-checklist__progress"
          data-testid="review-progress"
          role="status"
        >
          {progress}
        </p>
      </header>

      <ul className="review-checklist__list">
        <li
          className={`review-checklist__item review-checklist__item--overall${
            activeScope === "overall" ? " is-active" : ""
          }`}
          data-testid="review-checklist-overall"
          data-status={overallStatus}
          title={overallTitle}
        >
          <Button
            variant="outline"
            className="review-checklist__start"
            data-testid="review-checklist-start-overall"
            aria-label="Start the life review"
            disabled={overallDisabled}
            title={overallTitle}
            onClick={() => onStart("overall")}
          >
            Start review
          </Button>
          <span className="review-checklist__name">Overall life review</span>
          <span
            className="review-checklist__status"
            data-status={overallStatus}
            data-testid="review-checklist-status-overall"
          >
            {overallText}
          </span>
        </li>

        {areas.map((area) => {
          const active = area.scope === activeScope;
          return (
            <li
              key={area.scope}
              className={`review-checklist__item${active ? " is-active" : ""}`}
              data-testid={`review-checklist-${area.scope}`}
              data-status={area.status}
            >
              <Button
                variant="outline"
                className="review-checklist__start"
                data-testid={`review-checklist-start-${area.scope}`}
                aria-label={`Start the ${area.label} review`}
                disabled={busy || locked}
                onClick={() => onStart(area.scope)}
              >
                Start review
              </Button>
              <span className="review-checklist__name">{area.label}</span>
              <span
                className="review-checklist__status"
                data-status={area.status}
                data-testid={`review-checklist-status-${area.scope}`}
              >
                {STATUS_TEXT[area.status]}
              </span>
            </li>
          );
        })}
      </ul>

      {allAreasDone ? null : (
        <p className="review-checklist__hint" data-testid="review-checklist-hint">
          {GATE_HINT}
        </p>
      )}
    </section>
  );
}
