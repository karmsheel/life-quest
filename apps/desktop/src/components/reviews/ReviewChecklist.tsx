import { Button } from "@/components/ui/Button";

export type ReviewChecklistStatus = "missing" | "draft" | "done";

export type ReviewChecklistRow = {
  scope: string;
  label: string;
  status: ReviewChecklistStatus;
};

type Props = {
  /** Overall first, then the live areas in the vault's order — the page order. */
  rows: readonly ReviewChecklistRow[];
  /** The page the deck is on: its card is the one marked as current. */
  activeScope: string;
  /** Every live area's page is done; the life review is the only thing left. */
  allAreasDone: boolean;
  /** The notebook is locked: nothing can be started, only read. */
  locked: boolean;
  busy: boolean;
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

/**
 * A seven-part ring: the parent's completion as a shape, before any words.
 *
 * It reads the same two numbers as the segment row beneath it — the ring is the
 * glance, the segments are the count — so neither can become a second truth.
 */
function ProgressRing({
  done,
  total,
  size = 46,
}: {
  done: number;
  total: number;
  size?: number;
}) {
  const stroke = 3;
  const radius = (size - stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const fraction = total === 0 ? 0 : done / total;
  return (
    <svg
      className="review-deck__ring"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden
    >
      <circle
        className="review-deck__ring-track"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
      />
      <circle
        className="review-deck__ring-value"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - fraction)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        className="review-deck__ring-text"
        x={size / 2}
        y={size / 2}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {done}/{total}
      </text>
    </svg>
  );
}

/**
 * The review deck: the period's parent review with its seven area reviews in it.
 *
 * THE PARENT HOLDS THE CHILDREN. "Overall life review" is not the first of eight
 * equal lines — it is the card the area cards sit inside, and its completion is
 * drawn twice (a ring and seven segments) so the gate is legible before a word
 * is read. It completes only when its areas do: the sentence says so, and its
 * action is disabled until then.
 *
 * THE CARDS ARE THE PAGES. Each card is a tab: pressing its name opens that page
 * and pressing Start review begins the interview without leaving the deck. The
 * cards never wait on the parent — only the parent waits on them.
 *
 * WIDE OR NARROW. One markup, one component: a container query on the page turns
 * the deck into a rail beside the document or a stack above it. Nothing here
 * measures the window.
 *
 * Status is derived from the notebook summary the page already loaded, so the
 * deck and the document can never disagree: a scope with no page entry has not
 * been started.
 */
export function ReviewChecklist({
  rows,
  activeScope,
  allAreasDone,
  locked,
  busy,
  onStart,
  onSelect,
  onTabKeyDown,
  registerTab,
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
  const actionLabel = (status: ReviewChecklistStatus | "locked"): string =>
    status === "draft" ? "Continue review" : "Start review";

  return (
    <section
      className="review-deck"
      data-testid="review-checklist"
      aria-label="Review checklist"
    >
      <header className="review-deck__cap">
        <h2 className="review-deck__title">Review checklist</h2>
        <p
          className="review-deck__progress"
          data-testid="review-progress"
          role="status"
        >
          {progress}
        </p>
      </header>

      {/* The deck is ONE tablist: the parent first, then its areas. */}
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
            <ProgressRing done={done} total={areas.length} />
            <span className="review-deck__parent-text">
              <span className="review-deck__parent-name">Overall life review</span>
              <span className="review-deck__parent-why">
                {allAreasDone
                  ? "Written from the seven area reviews below."
                  : "Completes once every area review below is complete."}
              </span>
            </span>
          </button>

          <div className="review-deck__parent-side">
            <span
              className="review-deck__state"
              data-status={overallStatus}
              data-testid="review-checklist-status-overall"
            >
              {overallStatus === "locked" ? (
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
              ) : null}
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
                {actionLabel(overallStatus)}
              </Button>
            )}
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
                    {area.status === "done" ? (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.6}
                      >
                        <path d="M4 12l5 5L20 6" />
                      </svg>
                    ) : area.status === "draft" ? (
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
                      Open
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
                      {actionLabel(area.status)}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {allAreasDone ? null : (
        <p className="review-deck__hint" data-testid="review-checklist-hint">
          {GATE_HINT}
        </p>
      )}
    </section>
  );
}
