/**
 * The Notebox's standard metric set.
 *
 * "How many notes did I add, and what kind?" is not a one-off question: it is
 * the shape an area review asks of its period. Shipping it as six definitions
 * rather than making the operator build them one at a time keeps the numbers
 * comparable period over period — the ids never change, so the figures and the
 * Analytics rows keep their history.
 *
 * The set is additive and idempotent. Installing it into an area that already
 * has one of these ids reports the id as existing and writes nothing, so a
 * second click is harmless and a definition the operator has since edited is
 * never overwritten. The definitions are `signals` metrics with `vault` scope:
 * the Notebox is one chain, and "notes added" must mean the same number on
 * every area's review page.
 */
import { isDomainLive } from "./domain-databases.ts";
import { defineMetric } from "./metrics.ts";
import {
  USER_ACTOR,
  type Actor,
  type DefineMetricInput,
  type Result,
} from "./types.ts";

/** One definition in the shipped set, in the order the review should read it. */
export type NoteboxMetricDefinition = Pick<
  DefineMetricInput,
  "id" | "label" | "unit" | "source" | "aggregation" | "signalScope" | "signalKinds" | "signalStatuses"
>;

/**
 * Captures, then the three attachment kinds beside plain text, then the triage
 * question. The numeric prefix is the reading order: definitions list by file
 * name, and a set whose parts shuffle between periods would read as six
 * unrelated metrics.
 */
export const NOTEBOX_METRIC_SET: readonly NoteboxMetricDefinition[] = [
  {
    id: "notebox-1-captures",
    label: "Notebox captures",
    unit: "captures",
    source: "signals",
    aggregation: "count",
    signalScope: "vault",
  },
  {
    id: "notebox-2-text",
    label: "Text captures",
    unit: "captures",
    source: "signals",
    aggregation: "count",
    signalScope: "vault",
    signalKinds: ["text"],
  },
  {
    id: "notebox-3-pictures",
    label: "Picture captures",
    unit: "captures",
    source: "signals",
    aggregation: "count",
    signalScope: "vault",
    signalKinds: ["image"],
  },
  {
    id: "notebox-4-files",
    label: "File captures",
    unit: "captures",
    source: "signals",
    aggregation: "count",
    signalScope: "vault",
    signalKinds: ["file"],
  },
  {
    id: "notebox-5-links",
    label: "Link captures",
    unit: "captures",
    source: "signals",
    aggregation: "count",
    signalScope: "vault",
    signalKinds: ["link"],
  },
  {
    id: "notebox-6-open",
    label: "Still-open captures",
    unit: "captures",
    source: "signals",
    aggregation: "count",
    signalScope: "vault",
    signalStatuses: ["inbox", "triaged", "acting"],
  },
];

export type NoteboxMetricsInstall = {
  created: string[];
  existing: string[];
  problems: string[];
};

/**
 * Install the set into one live area. Creating a definition applies
 * immediately (the same rule as a single metric), so this is the operator's
 * one click rather than a Decision; an existing id is never touched.
 */
export async function ensureNoteboxMetrics(
  root: string,
  slug: string,
  actor: Actor = USER_ACTOR,
): Promise<Result<NoteboxMetricsInstall>> {
  if (!(await isDomainLive(root, slug))) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }
  const created: string[] = [];
  const existing: string[] = [];
  const problems: string[] = [];
  for (const definition of NOTEBOX_METRIC_SET) {
    const written = await defineMetric(root, slug, { ...definition }, actor);
    if (written.ok) created.push(written.value.id);
    else if (written.code === "EXISTS") existing.push(definition.id);
    else problems.push(`${definition.id}: ${written.error}`);
  }
  return { ok: true, value: { created, existing, problems } };
}
