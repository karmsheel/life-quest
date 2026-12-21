import { Button } from "@/components/ui/Button";
import type { ReviewLayoutMode } from "@/lib/themes/theme-file";

export type ReviewChecklistStatus = "missing" | "draft" | "done";

export type ReviewChecklistRow = {
  scope: string;
  label: string;
  status: ReviewChecklistStatus;
};

type Props = {
  layout: ReviewLayoutMode;
  /** Overall first, then the live areas in the vault's order — the page order. */
  rows: readonly ReviewChecklistRow[];
  /** The page the deck is on: its card is the one marked as current. */
  activeScope: string;
  /** Every live area's page is done; the life review is the only thing left. */
  allAreasDone: boolean;
  /** The notebook is locked: nothing can be started, only read. */
  locked: boolean;
  busy: boolean;
  /** The next area still waiting for a completion, for the ledger footer. */
  nextArea: { slug: string; label: string } | null;
  /** Jump to the next area that is not done yet. */
  onJumpNext: () => void;
  /** Start (or resume) one scope: `overall` for the life review, else the slug. */
  onStart: (scope: string) => void;
  /** Open one scope's page: `overall` for the life review, else the slug. */
  onSelect: (scope: string) => void;
  /** Arrow/Home/End on a card, in the deck's order (overall, then the areas). */
  onTabKeyDown: (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => void;
  /** Keeps the roving-focus map on the page's side. */
  registerTab: (scope: string, element: HTMLButtonElement | null) => void;
};

const STATUS_TEXT: Record<ReviewChecklistStatus, string> = {
  missing: "Not started",
  draft: "In progress",
  done: "Complete",
};

/** The one sentence the parent card wears while the areas still gate it. */
const GATE_HINT =
  "Complete all the area reviews to unlock the overall review.";

function LockIcon() {
  return (
    <svg
      className="review-deck__lock"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      aria-hidden
    >
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function StatusMark({ status }: { status: ReviewChecklistStatus }) {
  if (status === "done") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.6}
      >
        <path d="M4 12l5 5L20 6" />
      </svg>
    );
  }
  if (status === "draft") {
    return (
      <svg viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="4" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
    >
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

/**
 * The review ledger (split-ledger) and flush area ribbon (focused-ribbon).
 *
 * Both layouts are one tablist: the Overall synthesis first in DOM order, then
 * the live areas in vault order. CSS places the synthesis beneath the area rows
 * in the ledger and right-anchors it in the ribbon, so keyboard order and the
 * causal order (finish areas → unlock Overall) stay legible without a second
 * selection model.
 */
export function ReviewChecklist({
  layout,
  rows,
  activeScope,
  allAreasDone,
  locked,
  busy,
  nextArea,
  onJumpNext,
  onStart,
  onSelect,
  onTabKeyDown,
  registerTab,
}: Props) {
  const overall = rows.find((row) => row.scope === "overall") ?? null;
  const areas = rows.filter((row) => row.scope !== "overall");
  const done = areas.filter((row) => row.status === "done").length;
  const overallDone = overall?.status === "done";
  const isLedger = layout === "split-ledger";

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
  const overallActionLabel =
    overallStatus === "done"
      ? "Done"
      : overallStatus === "draft"
        ? "Continue"
        : "Start life review";
  const areaActionLabel = (status: ReviewChecklistStatus): string =>
    status === "draft" ? "Continue" : "Start";
  const remaining = Math.max(0, areas.length - done);
  const fraction = areas.length === 0 ? 0 : done / areas.length;

  return (
    <section
      className={`review-deck review-deck--${isLedger ? "ledger" : "focused-ribbon"}`}
      data-testid="review-checklist"
      data-layout={layout}
      aria-label="Review checklist"
    >
      <header className="review-deck__cap">
        <h2 className="review-deck__title">Areas</h2>
        <span className="review-deck__cap-count" aria-hidden>
          {done} / {areas.length}
        </span>
        <p
          className="review-deck__progress"
          data-testid="review-progress"
          role="status"
        >
          {progress}
        </p>
      </header>

      <div
        className="review-deck__pages"
        role="tablist"
        aria-label="Review pages"
        data-testid="review-tabs"
      >
        <div
          className="review-deck__parent"
          data-testid="review-checklist-overall"
          data-status={overallStatus}
          data-gate={allAreasDone ? "open" : "locked"}
          title={overallTitle}
        >
          <span className="review-deck__section-label" aria-hidden>
            Synthesis
          </span>
          <div className="review-deck__parent-main-row">
            <button
              type="button"
              role="tab"
              id="review-tab-overall"
              aria-selected={activeScope === "overall"}
              aria-controls="review-page-panel"
              tabIndex={activeScope === "overall" ? 0 : -1}
              data-testid="review-tab-overall"
              data-scope="overall"
              data-status={overall?.status ?? "missing"}
              className={`review-deck__parent-main${
                activeScope === "overall" ? " is-active" : ""
              }`}
              onClick={() => onSelect("overall")}
              onKeyDown={(event) => onTabKeyDown(event, 0)}
              ref={(element) => registerTab("overall", element)}
            >
              {isLedger ? (
                <>
                  {!allAreasDone ? (
                    <span className="review-deck__synthesis-lock" aria-hidden>
                      <LockIcon />
                    </span>
                  ) : null}
                  <span className="review-deck__compact-label">
                    {!allAreasDone ? <LockIcon /> : null}
                    Overall {done}/{areas.length}
                  </span>
                  <span className="review-deck__parent-text">
                    <span className="review-deck__parent-name">
                      Overall life review
                    </span>
                    <span className="review-deck__parent-why">
                      {allAreasDone
                        ? "Written from the area reviews."
                        : `Finishes after the ${remaining} remaining area review${remaining === 1 ? "" : "s"} ${remaining === 1 ? "is" : "are"} complete.`}
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <span className="review-deck__tab-mark" aria-hidden>
                    {!allAreasDone ? <LockIcon /> : null}
                  </span>
                  <span className="review-deck__tab-label">
                    Overall {done}/{areas.length}
                  </span>
                </>
              )}
            </button>

            <div className="review-deck__parent-side">
              <span
                className="review-deck__state"
                data-status={overallStatus}
                data-testid="review-checklist-status-overall"
              >
                {overallStatus === "locked" ? <LockIcon /> : null}
                {overallText}
              </span>
              {overallStatus === "done" ? null : (
                <Button
                  variant="outline"
                  className="review-deck__start"
                  data-testid="review-checklist-start-overall"
                  aria-label={
                    overallStatus === "draft"
                      ? "Continue the life review"
                      : "Start the life review"
                  }
                  disabled={overallDisabled}
                  title={overallTitle}
                  onClick={() => onStart("overall")}
                >
                  {overallActionLabel}
                </Button>
              )}
            </div>
          </div>

          <div className="review-deck__meter">
            <span className="review-deck__segs" aria-hidden>
              {Array.from({ length: areas.length }, (_, index) => (
                <i key={index} data-on={index < done ? "1" : "0"} />
              ))}
            </span>
            <span className="review-deck__count">
              {done} / {areas.length}
            </span>
          </div>
        </div>

        <div className="review-deck__tiles">
          {areas.map((area, index) => {
            const active = area.scope === activeScope;
            return (
              <div
                key={area.scope}
                className={`review-deck__tile${active ? " is-active" : ""}`}
                data-testid={`review-checklist-${area.scope}`}
                data-status={area.status}
              >
                <button
                  type="button"
                  role="tab"
                  id={`review-tab-${area.scope}`}
                  aria-selected={active}
                  aria-controls="review-page-panel"
                  tabIndex={active ? 0 : -1}
                  data-testid={`review-tab-${area.scope}`}
                  data-scope={area.scope}
                  data-status={area.status}
                  className="review-deck__tile-main"
                  title={`${area.label} — ${STATUS_TEXT[area.status]}`}
                  onClick={() => onSelect(area.scope)}
                  onKeyDown={(event) => onTabKeyDown(event, index + 1)}
                  ref={(element) => registerTab(area.scope, element)}
                >
                  <span className="review-deck__mark" aria-hidden>
                    <StatusMark status={area.status} />
                  </span>
                  <span className="review-deck__tile-name">{area.label}</span>
                </button>

                <div className="review-deck__tile-foot">
                  <span
                    className="review-deck__state"
                    data-status={area.status}
                    data-testid={`review-checklist-status-${area.scope}`}
                  >
                    {STATUS_TEXT[area.status]}
                  </span>
                  {area.status === "done" ? (
                    <span className="review-deck__open" aria-hidden>
                      {isLedger ? "Done" : "Open"}
                    </span>
                  ) : (
                    <Button
                      variant="outline"
                      className="review-deck__start"
                      data-testid={`review-checklist-start-${area.scope}`}
                      aria-label={
                        area.status === "draft"
                          ? `Continue the ${area.label} review`
                          : `Start the ${area.label} review`
                      }
                      disabled={busy || locked}
                      onClick={() => onStart(area.scope)}
                    >
                      {areaActionLabel(area.status)}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {!isLedger ? (
        <div className="review-deck__ribbon-progress" aria-hidden>
          <span style={{ width: `${fraction * 100}%` }} />
        </div>
      ) : null}

      {isLedger && nextArea ? (
        <footer className="review-deck__ledger-footer">
          <p className="review-deck__upnext">
            Up next: <strong>{nextArea.label}</strong>
          </p>
          <Button
            variant="outline"
            className="review-deck__jump"
            data-testid="review-next-unreviewed"
            onClick={onJumpNext}
          >
            Jump to next unreviewed →
          </Button>
        </footer>
      ) : null}

      {allAreasDone ? null : (
        <p
          className="review-deck__hint"
          data-testid="review-checklist-hint"
          hidden={!isLedger}
        >
          {GATE_HINT}
        </p>
      )}
    </section>
  );
}
