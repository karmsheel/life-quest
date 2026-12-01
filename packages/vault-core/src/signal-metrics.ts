/**
 * The Notebox as a metric source.
 *
 * A capture is a JSON record under `.lifequest/signal-chain/`, not a row in a
 * database, so a signals metric cannot run the view engine: it counts the
 * records the chain already holds. The count is still ONE function — the same
 * one the review figure, the Analytics matrix and the companion's summary call —
 * so those three can never disagree about how many notes a period held.
 *
 * Two rules are the point:
 *
 *  1. **The window is the capture's own day.** A signal is stamped with the
 *     instant it was captured; the review period is a local calendar window, so
 *     the record belongs to the day `createdAt` falls on HERE, never the UTC
 *     day `toISOString` would name.
 *  2. **Zero is an answer, not a gap.** Unlike a manually logged metric, where
 *     no rows means "not tracked", the chain is complete: the app can see every
 *     capture there is, so a window with none genuinely held zero. A signals
 *     metric therefore answers 0 rather than null.
 *
 * The filter is the definition's own: scope (`vault` = every area, `area` =
 * the definition's area), and optional kinds/types/statuses. A status filter is
 * the capture's CURRENT state, so "still open from this period" is a window of
 * captures that have not moved on yet — a deliberate mixed-time query, said in
 * the definition rather than hidden in a figure.
 */
import { todayLocalIso } from "./calendar-date.ts";
import { isBaseAreaSlug } from "./domain-lens.ts";
import { listSignals } from "./signal-chain.ts";
import {
  SIGNAL_METRIC_KINDS,
  SIGNAL_METRIC_SCOPES,
  SIGNAL_STATUSES,
  SIGNAL_TYPES,
  type MetricDefinition,
  type Result,
  type SignalMetricKind,
  type SignalMetricScope,
  type SignalRecord,
  type SignalStatus,
  type SignalType,
} from "./types.ts";

/** The capture day window a count reads, the same shape metrics use. */
export type SignalWindow = { start: string; end: string };

/** Everything one chain scan yields, so a summary reads the files only once. */
export type SignalSource = {
  records: readonly SignalRecord[];
  /** Malformed capture files the reader dropped; a short count is named, not hidden. */
  skipped: number;
};

/** The filter half of a definition a count reads. */
export type SignalMetricFilter = Pick<
  MetricDefinition,
  "signalScope" | "signalKinds" | "signalTypes" | "signalStatuses"
>;

/**
 * Read the chain once for every signals metric in one summary. A read must not
 * create anything, and an absent chain reads as an empty one — a vault that has
 * never captured a note answers 0, not an error.
 */
export async function readSignalSource(root: string): Promise<Result<SignalSource>> {
  const listed = await listSignals(root);
  if (!listed.ok) return listed;
  return { ok: true, value: { records: listed.value.records, skipped: listed.value.skipped } };
}

/** The capture kind decided by the attachment it carries. */
export function signalMetricKind(signal: SignalRecord): SignalMetricKind {
  const attachment = signal.attachment;
  if (!attachment) return "text";
  return attachment.kind;
}

/** The day a capture belongs to here, or null when its stamp is unreadable. */
export function signalLocalDay(signal: SignalRecord): string | null {
  const at = new Date(signal.createdAt);
  if (Number.isNaN(at.getTime())) return null;
  return todayLocalIso(at);
}

/**
 * A capture the definition counts: inside the window's days, and matching the
 * scope and every filter the definition set. Filters are additive — a note must
 * pass all of them — and an absent or empty list means "every value".
 */
export function signalMatchesMetric(
  definition: SignalMetricFilter,
  areaSlug: string,
  signal: SignalRecord,
  window: SignalWindow,
): boolean {
  const day = signalLocalDay(signal);
  if (day === null || day < window.start || day > window.end) return false;

  const scope: SignalMetricScope = definition.signalScope ?? "vault";
  if (scope === "area") {
    // The base area's captures are the ones filed to no area at all, exactly as
    // the area lens draws them.
    const expected = isBaseAreaSlug(areaSlug) ? null : areaSlug;
    if (signal.domainSlug !== expected) return false;
  }

  const kinds = definition.signalKinds ?? [];
  if (kinds.length > 0 && !kinds.includes(signalMetricKind(signal))) return false;
  const types = definition.signalTypes ?? [];
  if (types.length > 0 && !types.includes(signal.type)) return false;
  const statuses = definition.signalStatuses ?? [];
  if (statuses.length > 0 && !statuses.includes(signal.status ?? "inbox")) return false;
  return true;
}

/** How many captures of `areaSlug` the source holds in this window for this definition. */
export function countSignalsForMetric(
  source: SignalSource,
  definition: SignalMetricFilter,
  areaSlug: string,
  window: SignalWindow,
): number {
  let count = 0;
  for (const signal of source.records) {
    if (signalMatchesMetric(definition, areaSlug, signal, window)) count += 1;
  }
  return count;
}

function isScope(value: unknown): value is SignalMetricScope {
  return typeof value === "string" && (SIGNAL_METRIC_SCOPES as readonly string[]).includes(value);
}

function isKind(value: unknown): value is SignalMetricKind {
  return typeof value === "string" && (SIGNAL_METRIC_KINDS as readonly string[]).includes(value);
}

function isType(value: unknown): value is SignalType {
  return typeof value === "string" && (SIGNAL_TYPES as readonly string[]).includes(value);
}

function isStatus(value: unknown): value is SignalStatus {
  return typeof value === "string" && (SIGNAL_STATUSES as readonly string[]).includes(value);
}

/** One optional filter list, deduped and kept in the writer's order. */
function readFilterList<T>(
  raw: unknown,
  accepts: (value: unknown) => value is T,
  field: string,
): { ok: true; value: T[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: `${field} must be an array of strings` };
  }
  const out: T[] = [];
  for (const item of raw) {
    if (!accepts(item)) {
      return { ok: false, error: `${field} contains an unknown value: ${JSON.stringify(item)}` };
    }
    if (!out.includes(item)) out.push(item);
  }
  return { ok: true, value: out };
}

/**
 * The signals half of a definition write, validated in one place. The store
 * (an operator write) and the tolerant file read both go through this, so a
 * hand-edited file and a form cannot mean different things by the same keys.
 */
export function readSignalMetricFilter(raw: {
  signalScope?: unknown;
  signalKinds?: unknown;
  signalTypes?: unknown;
  signalStatuses?: unknown;
}):
  | { ok: true; value: SignalMetricFilter & { signalScope: SignalMetricScope } }
  | { ok: false; error: string } {
  let signalScope: SignalMetricScope = "vault";
  if (raw.signalScope !== undefined && raw.signalScope !== null) {
    if (!isScope(raw.signalScope)) {
      return {
        ok: false,
        error: `signalScope must be one of: ${SIGNAL_METRIC_SCOPES.join(", ")}`,
      };
    }
    signalScope = raw.signalScope;
  }
  const kinds = readFilterList(raw.signalKinds, isKind, "signalKinds");
  if (!kinds.ok) return kinds;
  const types = readFilterList(raw.signalTypes, isType, "signalTypes");
  if (!types.ok) return types;
  const statuses = readFilterList(raw.signalStatuses, isStatus, "signalStatuses");
  if (!statuses.ok) return statuses;
  return {
    ok: true,
    value: {
      signalScope,
      ...(kinds.value.length > 0 ? { signalKinds: kinds.value } : {}),
      ...(types.value.length > 0 ? { signalTypes: types.value } : {}),
      ...(statuses.value.length > 0 ? { signalStatuses: statuses.value } : {}),
    },
  };
}
