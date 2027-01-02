/** Browser-safe pure helpers (no node:fs / node:crypto). */
export * from "./types.ts";
export type { VisionBoardLayout } from "./types.ts";
export * from "./chat-questions.ts";
export * from "./decision-inbox.ts";
// Browser-safe: imports only `period.ts`/`types.ts`, so the renderer can answer
// "which review is open" with the same rules the engine gates writes with.
export * from "./review-availability.ts";
export * from "./frontmatter.ts";
export * from "./documents.ts";
export * from "./doctrine-blame.ts";
export * from "./unlock.ts";
export * from "./domain-lens.ts";
export * from "./automation-core.ts";
export * from "./quoted-text.ts";
export { formatGoalPace, goalPace, daysUntilDeadline, deadlinePressureGoals } from "./goal-progress.ts";
export type { GoalPace } from "./goal-progress.ts";
export {
  isReviewCadence,
  isWeekStartDay,
  todayLocalIso as periodTodayLocalIso,
  weekStartOnOrBefore,
  currentPeriod,
  periodBounds,
  previousPeriod,
  nextPeriod,
  isFuturePeriod,
  isCurrentPeriod,
  periodLabel,
  periodForDate,
  periodTitle,
  isValidLocalIsoDate,
  shiftLocalIsoDate,
  formatLocalIsoDate,
  formatLocalIsoDayMonth,
  isoWeekOf,
  type IsoWeek,
} from "./period.ts";
export { isCalendarDate, todayLocalIso } from "./calendar-date.ts";
// The Dashboard's recurring block asks "what is due today?" with the same rules
// the engine and the tools use. Browser-safe: imports only dates, review
// windows and the map's pure cadence helpers.
export * from "./recurrence.ts";
// The Dashboard's practices card draws the operator's active habits and reads
// their tick from the dated log. Browser-safe: imports only the calendar-date
// rule, so the renderer can recognise the two databases and derive the rows.
export * from "./practices.ts";
// The Analytics matrix's response shapes (Phase 6), so the renderer can type its
// bridge and its table without importing the engine: `analytics.ts` reads the
// vault from disk, and only these types belong in the browser-safe surface.
export type {
  AnalyticsCell,
  AnalyticsMetricRow,
  AnalyticsMatrix,
  AnalyticsPeriod,
  GetAnalyticsMatrixInput,
  ListMetricEventsInput,
  MetricEventRow,
  MetricEvents,
} from "./analytics.ts";
// The command palette names a result by kind; browser-safe, types only.
export * from "./search-types.ts";
export * from "./calendar-types.ts";
export * from "./calendar-parse.ts";
export type { ConnectedAgent, ConnectedAgentStatus } from "./connected-agents.ts";
export * from "./project-triage.ts";
export * from "./extension-types.ts";
