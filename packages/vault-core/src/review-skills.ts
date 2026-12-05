import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile } from "./atomic-write.ts";
import { listDomains } from "./domains.ts";
import { isDomainLive } from "./domain-databases.ts";
import { ensureFinanceMetrics, listInstalledKits } from "./finance-kit.ts";
import { appendLog } from "./log.ts";
import { metricDisplayValue } from "./metrics.ts";
import {
  FIGURE_SECTION,
  METRICS_OVERALL_ID,
  metricFigureId,
  planAreaFigures,
  planOverallFigures,
  removeMetricsOverallBlock,
  removeStaleMetricFigures,
  upsertFigureBlock,
  type MetricFigurePlan,
} from "./review-figures.ts";
import { periodBounds } from "./period.ts";
import { vaultPaths } from "./paths.ts";
import {
  ensureReviewPage,
  getReview,
  getReviewPageBody,
  writeReviewPage,
} from "./reviews.ts";
import { applyViewDefaults, resolveViewBlocks, runViewBlocks } from "./views.ts";
import {
  FINANCE_DOMAIN_SLUG,
  FINANCE_KIT_ID,
  USER_ACTOR,
  type Actor,
  type ComposedViewRunResult,
  type Result,
  type ReviewCadence,
  type ReviewFigureOutcome,
  type ReviewPrepopulateOutcome,
  type ReviewPrepopulateResult,
  type ReviewSnapshotDirective,
  type ReviewSnapshotOutcome,
  type ReviewSkill,
  type ViewBlockSpec,
  type ViewSpec,
} from "./types.ts";

/**
 * The review skill: what a cadence's review session is told to do, and what the
 * app fills in before the interview begins.
 *
 * Two halves in one file, because they are one intention. The prose is injected
 * verbatim into the session's instructions, so "ask about sleep", "keep it under
 * a page", "compare against the previous review" are the operator's own standing
 * rules rather than a guess the model makes each time. The fenced directives are
 * executed by the app instead of the model, because a figure that is supposed to
 * be there when the operator opens the review must not depend on a gateway being
 * up or a model choosing to fetch it. That is the difference between a snapshot
 * and a question.
 *
 * The file is per cadence and vault-scoped: `.lifequest/reviews/weekly.md`. An
 * operator who asks the companion to "always put my week's spending in the
 * Financial section" is not asking for a prompt tweak, they are asking for a
 * directive, and the companion writes one here with `write_review_skill`.
 *
 * WHY A DEFAULT AND NOT A SEED. `getReviewSkill` answers with the shipped
 * default when the file is missing and does not write it. A read that created a
 * file would freeze the default at the version that first ran; keeping the read
 * pure means a later release can improve a cadence's starting rules. The one
 * exception is `ensureReviewSkill`: when the file on disk is BYTE-IDENTICAL to
 * the previous shipped default, it was never the operator's, so the write path
 * replaces it with the improved default. An operator's edit is never matched by
 * bytes and never touched.
 */

/** The fence that carries one directive: ```lifequest-snapshot */
const SNAPSHOT_FENCE_OPEN = /^```lifequest-snapshot\s*$/;
const FENCE_CLOSE = /^```\s*$/;

/**
 * What one cadence's rules may hold.
 *
 * The file is injected verbatim into every review session and each of its fences
 * is executed by the app at every Start, so it is bounded the way a page template
 * is (12 extra headings): an agent-written rule set is a page of prose, not a
 * document. The shipped defaults are ~2.2 kB with no fences, so these caps leave
 * an operator seven times the room the product itself uses.
 */
export const REVIEW_SKILL_MAX_CHARS = 16_000;
export const REVIEW_SKILL_MAX_SNAPSHOTS = 12;

/** Machine markers in the review body: what a written block is found by. */
export function snapshotOpenMarker(id: string): string {
  return `<!-- lifequest:snapshot:${id} -->`;
}

export function snapshotCloseMarker(id: string): string {
  return `<!-- /lifequest:snapshot:${id} -->`;
}

/**
 * The four sub-headings every domain section carries, and what a directive may
 * name. Kept here rather than imported from `reviews.ts` because this module
 * decides where a block goes, and a section name outside this set has no
 * heading to land under.
 */
export const REVIEW_SECTIONS = [
  "Look-back",
  "Keep",
  "Change",
  "Next-period intent",
] as const;

/**
 * The PREVIOUS shipped default's finance snapshot, kept in code on purpose.
 *
 * The shipped figure used to be one "Spending this period" block: a plain
 * `sum(amount)` with no filters, which is net cash flow, not spending, and it
 * printed a week's mixed income and expenses under a "Spending" heading. It is
 * replaced by Cash in / Cash out / Net cash flow (spec §10.3, decision D3).
 *
 * The old builder stays because a vault that never edited its skill file has the
 * old default ON DISK, byte for byte, and `ensureReviewSkill` must recognise
 * exactly that content before replacing it. Checking "is this the old default?"
 * by feature instead of by bytes would also match an operator's edit.
 */
function previousFinanceSnapshotBlock(): Record<string, unknown>[] {
  return [
    {
      id: "total",
      title: "Spend",
      presentation: "metric",
      groupBy: null,
      timeBucket: null,
      timeColumnId: "date",
      timeWindow: "all",
      filters: [],
      measure: "sum",
      measureColumnId: "amount",
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      convertToZar: true,
      columns: [],
      span: 2,
    },
    {
      id: "by-category",
      title: "By category",
      presentation: "table",
      groupBy: "category",
      timeBucket: null,
      timeColumnId: "date",
      timeWindow: "all",
      filters: [],
      measure: "sum",
      measureColumnId: "amount",
      per: null,
      sort: { by: "value", dir: "desc" },
      limit: 12,
      convertToZar: true,
      columns: [],
      span: 2,
    },
  ];
}

const PREVIOUS_FINANCE_SNAPSHOT_ID = "finance-spend";

function previousFinanceSnapshotJson(): string {
  return JSON.stringify(
    {
      id: PREVIOUS_FINANCE_SNAPSHOT_ID,
      domain: "financial",
      section: "Look-back",
      title: "Spending this period",
      window: "period",
      spec: {
        databaseId: "finance:transactions",
        title: "Spending this period",
        presentation: "metric",
        groupBy: null,
        timeBucket: null,
        timeColumnId: "date",
        timeWindow: "all",
        filters: [],
        measure: "sum",
        measureColumnId: "amount",
        per: null,
        sort: { by: "value", dir: "desc" },
        limit: 12,
        convertToZar: true,
        columns: [],
        blocks: previousFinanceSnapshotBlock(),
      },
    },
    null,
    2,
  );
}

/**
 * One shipped finance figure: a single metric spec over the ledger, with the
 * filters and measure that make its number mean what its title says.
 *
 * These are plain `metric` specs — not the snapshot's composed `blocks` form —
 * because a figure is one number. The `transfer_id is-not-set` filter is the
 * gross rule (decision D3): a transfer is two rows sharing a transfer id, and
 * counting either leg as income or spend would inflate both.
 */
function financeMetricSpec(input: {
  title: string;
  filters: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  return {
    databaseId: "finance:transactions",
    title: input.title,
    presentation: "metric",
    groupBy: null,
    timeBucket: null,
    timeColumnId: "date",
    timeWindow: "all",
    filters: input.filters,
    measure: "sum",
    measureColumnId: "amount",
    per: null,
    sort: { by: "value", dir: "desc" },
    limit: 12,
    convertToZar: true,
    columns: [],
  };
}

/**
 * The three shipped finance figures, in reading order.
 *
 * Cash in and Cash out are GROSS — transfers excluded — and Cash out is the
 * negative side of the ledger printed as its size (`magnitude: "abs"`), never a
 * negated query. Net includes transfers and says so in its title, because the
 * ledger's `sum(amount)` is net cash flow and labelling it "Spending" was the
 * concrete weakness the metrics proposal was written to fix.
 */
function financeSnapshotDirectives(): Array<Record<string, unknown>> {
  return [
    {
      id: "finance-in",
      domain: "financial",
      section: "Look-back",
      title: "Cash in this period",
      window: "period",
      spec: financeMetricSpec({
        title: "Cash in this period",
        filters: [
          { columnId: "amount", op: "gt", value: 0 },
          { columnId: "transfer_id", op: "is-not-set" },
        ],
      }),
    },
    {
      id: "finance-out",
      domain: "financial",
      section: "Look-back",
      title: "Cash out this period",
      window: "period",
      magnitude: "abs",
      spec: financeMetricSpec({
        title: "Cash out this period",
        filters: [
          { columnId: "amount", op: "lt", value: 0 },
          { columnId: "transfer_id", op: "is-not-set" },
        ],
      }),
    },
    {
      id: "finance-net",
      domain: "financial",
      section: "Look-back",
      title: "Net cash flow this period (transfers included)",
      window: "period",
      spec: financeMetricSpec({
        title: "Net cash flow this period (transfers included)",
        filters: [],
      }),
    },
  ];
}

function phase4DefaultSkillMarkdown(cadence: ReviewCadence): string {
  const shared = [
    "## How to run this review",
    "",
    "- Work from the review page the app has open. Read it with `get_review` and the scope you were given before you change anything; a page is written with `write_review(scope, body, baseRev)`.",
    "- Look-back is for what happened, told straight. Keep is for what worked and should stay. Change is for what to do differently. Next-period intent is for what the next period is for.",
    "- Prefer the operator's own words over your summary of them. `get_period_pack` carries the period's daily notes, log, tasks, goals and events — use it rather than asking for facts it already holds.",
    "- Write into the section you were asked about, and leave the other sections, and the other pages, as they are.",
    "- On the overall page, read every area page first and put the areas back together under the four common headings; never rewrite an area's page from there.",
    "- When the report is ready, propose `mark_review_done` rather than marking it done yourself.",
    "",
  ];
  const perCadence: Record<ReviewCadence, string[]> = {
    daily: [
      "- One day is small: keep it to a few honest lines rather than a report.",
      "- The one question worth asking every day is what the day was actually for.",
    ],
    weekly: [
      "- A week is where patterns start to show. Name the one pattern worth changing, not five.",
      "- Compare against the previous week's review when there is one.",
    ],
    monthly: [
      "- A month is where a goal either has a pulse or does not. Check the open goals before you write intent.",
    ],
    quarterly: [
      "- A quarter is long enough that the honest question is what to stop doing.",
    ],
    yearly: [
      "- A year is a story, not a list. Read the months before you write the year.",
    ],
  };
  const fences = financeSnapshotDirectives().flatMap((directive) => [
    "```lifequest-snapshot",
    JSON.stringify(directive, null, 2),
    "```",
    "",
  ]);
  return [
    "---",
    `cadence: ${cadence}`,
    "---",
    "# " + cadence.charAt(0).toUpperCase() + cadence.slice(1) + " review skill",
    "",
    "Standing rules for this cadence's review sessions. Edit freely, or ask the",
    "companion to add a rule — the whole file is handed to the review session.",
    "",
    ...shared,
    ...perCadence[cadence],
    "",
    "## Snapshots",
    "",
    "Each fenced block below names a figure the app itself writes into the review",
    "before the interview starts, so the numbers are there whether or not the agent",
    "is running. `window: period` means the block reads exactly the review's own",
    "period; on the Financial page the three figures are gross cash in, gross cash",
    "out (transfers excluded, printed positive) and net cash flow (transfers",
    "included). Marked blocks are refreshed in place on every Start.",
    "",
    ...fences,
  ].join("\n");
}

/**
 * The shipped default from this release on.
 *
 * The figures are no longer written from fences in this file: the app reads each
 * area's metric definitions (Phase 4) and writes one figure per definition on
 * Start. The file therefore describes what the operator will see and how to
 * change it, and keeps the one door that still belongs to the operator — a
 * hand-written fence for a custom figure no definition covers.
 */
function defaultSkillMarkdown(cadence: ReviewCadence): string {
  const shared = [
    "## How to run this review",
    "",
    "- Work from the review page the app has open. Read it with `get_review` and the scope you were given before you change anything; a page is written with `write_review(scope, body, baseRev)`.",
    "- Look-back is for what happened, told straight. Keep is for what worked and should stay. Change is for what to do differently. Next-period intent is for what the next period is for.",
    "- Prefer the operator's own words over your summary of them. `get_period_pack` carries the period's daily notes, log, tasks, goals and events — use it rather than asking for facts it already holds.",
    "- Write into the section you were asked about, and leave the other sections, and the other pages, as they are.",
    "- On the overall page, read every area page first and put the areas back together under the four common headings; never rewrite an area's page from there.",
    "- When the report is ready, propose `mark_review_done` rather than marking it done yourself.",
    "",
  ];
  const perCadence: Record<ReviewCadence, string[]> = {
    daily: [
      "- One day is small: keep it to a few honest lines rather than a report.",
      "- The one question worth asking every day is what the day was actually for.",
    ],
    weekly: [
      "- A week is where patterns start to show. Name the one pattern worth changing, not five.",
      "- Compare against the previous week's review when there is one.",
    ],
    monthly: [
      "- A month is where a goal either has a pulse or does not. Check the open goals before you write intent.",
    ],
    quarterly: [
      "- A quarter is long enough that the honest question is what to stop doing.",
    ],
    yearly: [
      "- A year is a story, not a list. Read the months before you write the year.",
    ],
  };
  return [
    "---",
    `cadence: ${cadence}`,
    "---",
    "# " + cadence.charAt(0).toUpperCase() + cadence.slice(1) + " review skill",
    "",
    "Standing rules for this cadence's review sessions. Edit freely, or ask the",
    "companion to add a rule — the whole file is handed to the review session.",
    "",
    ...shared,
    ...perCadence[cadence],
    "",
    "## Figures",
    "",
    "The app writes this review's figures itself when Start is pressed. Each one is",
    "read from the area's own metric definitions, so the numbers are there whether",
    "or not the agent is running, and a figure prints its label, its value and unit,",
    "the window it covers, the as-of minute it was read, and the database or event",
    "it came from. A review window opens before its period ends, so a figure read",
    "early says \"period to date\" — the as-of line is what makes the number honest.",
    "",
    "Figures refresh on Start while the review is open and freeze once it is",
    "locked: a finished review is history, not a live dashboard. To change what a",
    "figure measures, change that area's metric definitions rather than this file.",
    "",
    "A hand-written `lifequest-snapshot` fence in this file is still honoured for a",
    "custom figure the metric definitions do not cover; the app writes and refreshes",
    "that block on Start exactly as before.",
    "",
  ].join("\n");
}

function previousDefaultSkillMarkdown(cadence: ReviewCadence): string {
  /**
   * EXACTLY the bullets 0.3.4 shipped, and nothing else.
   *
   * This is a byte-for-byte reproduction of a file that already exists on real
   * operators' disks, not a "close enough" copy of one: if one character differs
   * the comparison in `ensureReviewSkill` never matches and an untouched vault
   * keeps its old "Spending this period" figure forever. The wording here was
   * captured from the 0.3.4 release, so it predates the Phase 3 page-contract
   * rewording (`write_review(scope, body, baseRev)`, the extra overall-page
   * bullet). Do not "tidy" it — a reworded bullet is a broken migration.
   */
  const shared = [
    "## How to run this review",
    "",
    "- Work from the review file the app has open. Read it with `get_review` before you change anything.",
    "- Look-back is for what happened, told straight. Keep is for what worked and should stay. Change is for what to do differently. Next-period intent is for what the next period is for.",
    "- Prefer the operator's own words over your summary of them. `get_period_pack` carries the period's daily notes, log, tasks, goals and events — use it rather than asking for facts it already holds.",
    "- Write into the section you were asked about, and leave the other sections as they are.",
    "- When the report is ready, propose `mark_review_done` rather than marking it done yourself.",
    "",
  ];
  const perCadence: Record<ReviewCadence, string[]> = {
    daily: [
      "- One day is small: keep it to a few honest lines rather than a report.",
      "- The one question worth asking every day is what the day was actually for.",
    ],
    weekly: [
      "- A week is where patterns start to show. Name the one pattern worth changing, not five.",
      "- Compare against the previous week's review when there is one.",
    ],
    monthly: [
      "- A month is where a goal either has a pulse or does not. Check the open goals before you write intent.",
    ],
    quarterly: [
      "- A quarter is long enough that the honest question is what to stop doing.",
    ],
    yearly: [
      "- A year is a story, not a list. Read the months before you write the year.",
    ],
  };
  return [
    "---",
    `cadence: ${cadence}`,
    "---",
    "# " + cadence.charAt(0).toUpperCase() + cadence.slice(1) + " review skill",
    "",
    "Standing rules for this cadence's review sessions. Edit freely, or ask the",
    "companion to add a rule — the whole file is handed to the review session.",
    "",
    ...shared,
    ...perCadence[cadence],
    "",
    "## Snapshots",
    "",
    "Each fenced block below names a figure the app itself writes into the review",
    "before the interview starts, so the numbers are there whether or not the agent",
    "is running. `window: period` means the block reads exactly the review's own",
    "period. Marked blocks are refreshed in place on every Start.",
    "",
    "```lifequest-snapshot",
    previousFinanceSnapshotJson(),
    "```",
    "",
  ].join("\n");
}

export function defaultReviewSkill(cadence: ReviewCadence): string {
  return defaultSkillMarkdown(cadence);
}

/**
 * The default this release replaced, exposed for exactly two readers: the
 * one-time rewrite above (which must compare bytes against it) and a test that
 * seeds a pre-upgrade vault. It is NOT an alternative default — nothing should
 * answer a read with it.
 */
export function previousShippedDefaultReviewSkill(cadence: ReviewCadence): string {
  return previousDefaultSkillMarkdown(cadence);
}

/**
 * The Phase 4 default (the three finance `lifequest-snapshot` fences), kept in
 * code for the same two readers as the 0.3.4 copy above.
 *
 * A vault that ran Phase 4 but never edited its skill file has exactly this
 * content on disk, byte for byte. Phase 5 moved the figures from fences to
 * metric definitions, so the upgrade must recognise this file and replace it
 * once — an operator's edit is never byte-identical to it and is left alone.
 */
export function previousPhase4DefaultReviewSkill(cadence: ReviewCadence): string {
  return phase4DefaultSkillMarkdown(cadence);
}

/**
 * The directives in a skill file.
 *
 * A fence that is not a JSON object, or that is missing an id, a domain or a
 * spec, is reported rather than thrown: a typo in one directive must not be
 * able to stop a review's other snapshots from being written, and the operator
 * needs to be told which one to fix.
 */
export function parseSnapshotDirectives(markdown: string): {
  directives: ReviewSnapshotDirective[];
  problems: string[];
} {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const directives: ReviewSnapshotDirective[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i += 1) {
    if (!SNAPSHOT_FENCE_OPEN.test(lines[i]!)) continue;
    const body: string[] = [];
    i += 1;
    while (i < lines.length && !FENCE_CLOSE.test(lines[i]!)) {
      body.push(lines[i]!);
      i += 1;
    }
    const label = `snapshot ${directives.length + problems.length + 1}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.join("\n"));
    } catch (e) {
      problems.push(
        `${label}: not valid JSON (${e instanceof Error ? e.message : String(e)})`,
      );
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      problems.push(`${label}: the fence must hold one JSON object`);
      continue;
    }
    const raw = parsed as Record<string, unknown>;
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const domain = typeof raw.domain === "string" ? raw.domain.trim() : "";
    if (!id) {
      problems.push(`${label}: "id" is required`);
      continue;
    }
    if (seen.has(id)) {
      problems.push(`${label}: duplicate id "${id}"`);
      continue;
    }
    if (!domain) {
      problems.push(`${label} (${id}): "domain" is required`);
      continue;
    }
    const spec = raw.spec;
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
      problems.push(`${label} (${id}): "spec" must be one view spec object`);
      continue;
    }
    const section =
      typeof raw.section === "string" && raw.section.trim()
        ? raw.section.trim()
        : "Look-back";
    if (!REVIEW_SECTIONS.includes(section as (typeof REVIEW_SECTIONS)[number])) {
      problems.push(
        `${label} (${id}): "section" must be one of ${REVIEW_SECTIONS.join(", ")}`,
      );
      continue;
    }
    const window =
      raw.window === "all" ? "all" : raw.window === "period" || raw.window == null ? "period" : null;
    if (window === null) {
      problems.push(`${label} (${id}): "window" must be "period" or "all"`);
      continue;
    }
    let magnitude: "abs" | "negate" | null = null;
    if (raw.magnitude !== undefined && raw.magnitude !== null) {
      if (raw.magnitude !== "abs" && raw.magnitude !== "negate") {
        problems.push(`${label} (${id}): "magnitude" must be "abs" or "negate"`);
        continue;
      }
      magnitude = raw.magnitude;
    }
    seen.add(id);
    directives.push({
      id,
      domain,
      section,
      title:
        typeof raw.title === "string" && raw.title.trim()
          ? raw.title.trim()
          : "Snapshot",
      window,
      ...(magnitude ? { magnitude } : {}),
      spec: applyViewDefaults(
        spec as Omit<ViewSpec, "schemaVersion">,
      ) as Omit<ViewSpec, "schemaVersion">,
    });
  }
  return { directives, problems };
}

function skillFrom(cadence: ReviewCadence, markdown: string, exists: boolean): ReviewSkill {
  const { directives, problems } = parseSnapshotDirectives(markdown);
  // A hand-edited file can exceed the caps the write path refuses. Report it on
  // read rather than throwing (the page would become unreadable) or accepting it
  // silently (the tool says the most is 12).
  if (markdown.length > REVIEW_SKILL_MAX_CHARS) {
    problems.push(
      `the rules are ${markdown.length} characters; the most is ${REVIEW_SKILL_MAX_CHARS}`,
    );
  }
  if (directives.length > REVIEW_SKILL_MAX_SNAPSHOTS) {
    problems.push(
      `the rules carry ${directives.length} snapshots; the most is ${REVIEW_SKILL_MAX_SNAPSHOTS}`,
    );
  }
  return { cadence, markdown, snapshots: directives, problems, exists };
}

/** A cadence's rules: the file when it is there, the shipped default when not. */
export async function getReviewSkill(
  rootPath: string,
  cadence: ReviewCadence,
): Promise<Result<ReviewSkill>> {
  try {
    // The builder validates its segment and throws on a traversing cadence
    // (VAULT-06); inside the try so this read keeps its Result contract.
    const file = vaultPaths(rootPath).reviewSkillMd(cadence);
    const markdown = await fs.readFile(file, "utf8");
    return { ok: true, value: skillFrom(cadence, markdown, true) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        ok: true,
        value: skillFrom(cadence, defaultReviewSkill(cadence), false),
      };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Write one cadence's rules, atomically, normalising the trailing newline.
 * Shared by the three writers — the first-run seed, the default replacement and
 * the operator's own `write_review_skill` — so every file on disk has one shape.
 */
async function writeSkillFile(file: string, markdown: string): Promise<Result<true>> {
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await atomicWriteFile(file, markdown.endsWith("\n") ? markdown : `${markdown}\n`);
    return { ok: true, value: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Write one cadence's rules, and only if there is no file yet for `ensure`.
 * An edited skill is never overwritten: the operator's rules are theirs.
 *
 * The one rewrite is a release that replaced the shipped default. Two are
 * recognised by bytes, because two releases shipped a default that vaults still
 * carry on disk: the 0.3.4 single "Spending this period" snapshot, and the Phase
 * 4 three-fence cash in / out / net default. A file byte-identical to either was
 * never the operator's, so it is replaced with the current default and logged
 * once. Comparing bytes is the whole safety property — an operator who changed
 * even one character no longer matches and is left alone.
 */
export async function ensureReviewSkill(
  rootPath: string,
  cadence: ReviewCadence,
  actor: Actor = USER_ACTOR,
): Promise<Result<ReviewSkill>> {
  try {
    const file = vaultPaths(rootPath).reviewSkillMd(cadence);
    const existing = await getReviewSkill(rootPath, cadence);
    if (!existing.ok) return existing;
    if (existing.value.exists) {
      const replaced = previousDefaultSkillMarkdown(cadence);
      const phase4 = phase4DefaultSkillMarkdown(cadence);
      if (existing.value.markdown !== replaced && existing.value.markdown !== phase4) {
        return existing;
      }
      const from =
        existing.value.markdown === phase4 ? "phase-4-default" : "0.3.4-default";
      const migrated = await writeSkillFile(file, defaultReviewSkill(cadence));
      if (!migrated.ok) return migrated;
      await appendLog(rootPath, {
        domainSlug: null,
        type: "review-skill.migrated",
        summary: `Replaced the shipped ${from} ${cadence} review skill with the metric-figures default`,
        payload: { cadence, from, to: "figures-default" },
        actor,
      });
      return getReviewSkill(rootPath, cadence);
    }
    const written = await writeSkillFile(file, existing.value.markdown);
    if (!written.ok) return written;
    return getReviewSkill(rootPath, cadence);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Replace a cadence's standing rules.
 *
 * Fort-Knox AGENT-09: this write had no life-log line at all, which made the
 * instruction-poisoning path — a companion rewriting the rules that every later
 * review session is told "outrank your own habits" — invisible. The line
 * carries the actor, the cadence, and the new length; not the prose, which is
 * already in the file.
 */
export async function writeReviewSkill(
  rootPath: string,
  cadence: ReviewCadence,
  markdown: string,
  actor: Actor = USER_ACTOR,
): Promise<Result<ReviewSkill>> {
  try {
    if (markdown.length > REVIEW_SKILL_MAX_CHARS) {
      return {
        ok: false,
        error:
          `The rules are ${markdown.length} characters; the most is ${REVIEW_SKILL_MAX_CHARS}. ` +
          "Keep the standing rules short: they are read at the start of every review.",
      };
    }
    const { directives } = parseSnapshotDirectives(markdown);
    if (directives.length > REVIEW_SKILL_MAX_SNAPSHOTS) {
      return {
        ok: false,
        error:
          `The rules carry ${directives.length} snapshots; the most is ` +
          `${REVIEW_SKILL_MAX_SNAPSHOTS}. Every fence is run at every Start, so keep the set small.`,
      };
    }
    // The builder validates its segment (VAULT-06) and throws on a traversing
    // cadence; inside the try so this write keeps its Result contract for every
    // caller (the tool, the renderer IPC, the review session).
    const written = await writeSkillFile(
      vaultPaths(rootPath).reviewSkillMd(cadence),
      markdown,
    );
    if (!written.ok) return written;
    await appendLog(rootPath, {
      domainSlug: null,
      type: "review-skill.written",
      summary: `Wrote the ${cadence} review skill`,
      payload: { cadence, chars: markdown.length },
      actor,
    });
    return getReviewSkill(rootPath, cadence);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// The block a snapshot writes
// ---------------------------------------------------------------------------

/** `1234.5` → `1,234.5`; the dashboard's own grouping, without a locale. */
export function formatSnapshotNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 100) / 100;
  const negative = rounded < 0;
  const [whole, fraction] = Math.abs(rounded).toFixed(2).split(".");
  const grouped = (whole ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const trimmed = fraction === "00" ? grouped : `${grouped}.${fraction}`;
  return negative ? `-${trimmed}` : trimmed;
}

function unitSuffix(currency: ComposedViewRunResult["blocks"][number]["result"]["currency"]): string {
  return currency && currency !== "mixed" ? ` (${currency})` : "";
}

/** `next_date` → `Next date`, the way a card heads a column it grouped by. */
function humanizeId(id: string): string {
  const spaced = id.replace(/[_-]+/g, " ").trim();
  if (!spaced) return id;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A cell that cannot break a table: pipes and newlines are escaped out. */
function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
}

/**
 * One run rendered as the markdown that goes into the review.
 *
 * The shapes mirror the dashboard card's own: a metric prints its number, a
 * listing keeps its rows, and an aggregate prints its fold — so a snapshot reads
 * as a small version of the same card rather than a second way of saying it.
 */
export function renderSnapshotMarkdown(
  directive: ReviewSnapshotDirective,
  run: ComposedViewRunResult,
  options: {
    windowLabel?: string;
    buckets?: Array<"day" | "week" | "month" | null>;
    groups?: Array<string | null>;
  } = {},
): { markdown: string; groups: number } {
  const out: string[] = [];
  const covers = options.windowLabel ? ` · ${options.windowLabel}` : "";
  out.push(`**${directive.title}**${covers}`);
  out.push("");

  /**
   * A directive's magnitude is DISPLAY ONLY. "Cash out" sums the ledger's
   * negative amounts (-3,000) and prints the size the operator spent (3,000);
   * the query and the stored rows keep the sign, so a figure can never change
   * what the data says. `negate` is the mirror rule.
   */
  const shown = (value: number): number =>
    metricDisplayValue(
      value,
      directive.magnitude ? { magnitude: directive.magnitude } : null,
    ) ?? value;

  let groups = 0;
  run.blocks.forEach((block, index) => {
    const result = block.result;
    const named = run.blocks.length > 1 && block.title ? [`_${block.title}_`, ""] : [];
    if (result.listRows && result.listRows.length > 0) {
      groups += result.listRows.length;
      out.push(...named);
      out.push(`| ${result.columns.map(cell).join(" | ")} |`);
      out.push(`| ${result.columns.map(() => "---").join(" | ")} |`);
      for (const row of result.listRows) {
        out.push(`| ${row.map((v) => cell(String(v))).join(" | ")} |`);
      }
      out.push("");
      return;
    }
    if (block.presentation === "metric") {
      const value = shown(result.rows[0]?.[1] ?? 0);
      groups += 1;
      out.push(
        `${formatSnapshotNumber(value)}${unitSuffix(result.currency)}${result.rows.length === 0 ? " — no rows in this window" : ""}`,
      );
      out.push("");
      return;
    }
    if (result.rows.length === 0) {
      out.push("_No rows in this window._");
      out.push("");
      return;
    }
    groups += result.rows.length;
    const bucket = options.buckets?.[index] ?? null;
    const grouped = options.groups?.[index] ?? null;
    const label = bucket
      ? bucket === "day"
        ? "Day"
        : bucket === "week"
          ? "Week"
          : "Month"
      : grouped
        ? humanizeId(grouped)
        : "Group";
    out.push(...named);
    out.push(`| ${cell(label)} | Total${unitSuffix(result.currency)} |`);
    out.push("| --- | --- |");
    for (const [name, value] of result.rows) {
      out.push(`| ${cell(name)} | ${formatSnapshotNumber(shown(value))} |`);
    }
    out.push("");
  });

  if (run.warnings.length > 0) {
    out.push(
      ...run.warnings.map((w) => `> ${w}`),
      "",
    );
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return { markdown: out.join("\n"), groups };
}

// ---------------------------------------------------------------------------
// Putting a block into the review body
// ---------------------------------------------------------------------------

type SectionSpan = {
  /** The line index of the heading the block belongs after — an H3 under a
   *  domain, or the overall section's own H2. */
  headingIndex: number;
  /** The line index just past this section's own content. */
  endIndex: number;
};

/**
 * Where a directive's block goes, in the order that is the contract.
 *
 * 1. The area path — `findDomainSection`: `## Financial` then `### Look-back`.
 * 2. The overall path — `findOverallSection`: the section's own name as an H2,
 *    `## Look-back`, the general skeleton every review file carries, whether the
 *    cadence has area sections or not.
 *
 * The area path is tried first so a review that carries both can never have its
 * block drift out of the area section and into the general one: one shipped
 * directive has to serve a weekly review (which has areas) and a daily one
 * (which by design has none) with no per-cadence copy of the rule.
 *
 * Only a null from both is a review with nowhere to put the block. A review is
 * not invented a section here — `prepopulateReview` owns that decision, and it
 * asks the area path alone, because a plant can only add an area section.
 */
function findSection(
  lines: string[],
  domainName: string,
  section: string,
): SectionSpan | null {
  return (
    findDomainSection(lines, domainName, section) ??
    findOverallSection(lines, section)
  );
}

/**
 * Step 1: the section under the domain's DISPLAY name.
 *
 * Display name because that is what the review file carries: `## Financial`, not
 * `## financial`. The span runs from the `###` heading to the next `###` in the
 * same domain, the next `##`, or the next `#`.
 */
function findDomainSection(
  lines: string[],
  domainName: string,
  section: string,
): SectionSpan | null {
  let inDomain = false;
  let headingIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2) {
      if (inDomain && headingIndex >= 0) return { headingIndex, endIndex: i };
      inDomain = h2[1] === domainName;
      headingIndex = -1;
      continue;
    }
    if (!inDomain) continue;
    const h3 = /^###\s+(.+?)\s*$/.exec(line);
    if (h3) {
      if (headingIndex >= 0) return { headingIndex, endIndex: i };
      if (h3[1] === section) headingIndex = i;
      continue;
    }
    const h1 = /^#\s+/.exec(line);
    if (h1) {
      if (headingIndex >= 0) return { headingIndex, endIndex: i };
      inDomain = false;
      headingIndex = -1;
    }
  }
  if (inDomain && headingIndex >= 0) return { headingIndex, endIndex: lines.length };
  return null;
}

/**
 * Step 2: the section as an H2, outside every domain section.
 *
 * A domain section is an H2 of its own, so the first H2 carrying the section's
 * own name is the general skeleton's, and its span ends at the next H2, the next
 * H1, or the end of the file.
 */
function findOverallSection(lines: string[], section: string): SectionSpan | null {
  for (let i = 0; i < lines.length; i += 1) {
    const h2 = /^##\s+(.+?)\s*$/.exec(lines[i]!);
    if (!h2 || h2[1] !== section) continue;
    let endIndex = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^#{1,2}\s/.test(lines[j]!)) {
        endIndex = j;
        break;
      }
    }
    return { headingIndex: i, endIndex };
  }
  return null;
}

/** `findSection` on a whole body, normalising line endings once. */
function findSnapshotSection(
  body: string,
  domainName: string,
  section: string,
): SectionSpan | null {
  return findSection(body.replace(/\r\n/g, "\n").split("\n"), domainName, section);
}

/** The area path alone, on a whole body — what a plant decision asks. */
function findDomainSnapshotSection(
  body: string,
  domainName: string,
  section: string,
): SectionSpan | null {
  return findDomainSection(
    body.replace(/\r\n/g, "\n").split("\n"),
    domainName,
    section,
  );
}

/**
 * Put one rendered snapshot where it belongs, replacing what a previous run put
 * there. Replacement is by the marker pair, not by section: the operator's own
 * prose in the same section is never touched, and running Start twice leaves one
 * block rather than two.
 */
export function upsertSnapshotBlock(
  body: string,
  directive: ReviewSnapshotDirective,
  domainName: string,
  markdown: string,
): { body: string; status: "written" | "unchanged" | "skipped"; reason?: string } {
  return upsertSnapshotAt(
    body,
    directive,
    domainName,
    findSnapshotSection(body, domainName, directive.section),
    markdown,
  );
}

/**
 * `upsertSnapshotBlock`, once the destination has already been resolved.
 *
 * Placement takes the span rather than looking for it again, so the decision to
 * run and the decision where the block goes are one decision: `prepopulateReview`
 * resolves each directive once, skips on null, and hands the hit here. The marker
 * path needs no span — a block a previous run wrote is replaced where it stands,
 * whatever the headings later say.
 */
function upsertSnapshotAt(
  body: string,
  directive: ReviewSnapshotDirective,
  domainName: string,
  found: SectionSpan | null,
  markdown: string,
): { body: string; status: "written" | "unchanged" | "skipped"; reason?: string } {
  const open = snapshotOpenMarker(directive.id);
  const close = snapshotCloseMarker(directive.id);
  const block = [open, "", ...markdown.split("\n"), "", close];
  const lines = body.replace(/\r\n/g, "\n").split("\n");

  const openAt = lines.indexOf(open);
  if (openAt !== -1) {
    const closeAt = lines.indexOf(close, openAt + 1);
    const end = closeAt === -1 ? openAt + 1 : closeAt + 1;
    const next = [...lines.slice(0, openAt), ...block, ...lines.slice(end)];
    const joined = next.join("\n");
    return {
      body: joined,
      status: joined === body ? "unchanged" : "written",
    };
  }

  if (!found) {
    return {
      body,
      status: "skipped",
      reason: `this review has no "${directive.section}" section under ${domainName}`,
    };
  }
  // Straight after the heading and whatever blank lines follow it, so the block
  // opens the section and the operator's prose reads under it. When the section
  // already holds figures, the new one goes after the LAST of them: directives
  // are declared in reading order (Cash in, Cash out, Net), and inserting each
  // at the top would reverse them on the first pass.
  let at = found.headingIndex + 1;
  while (at < lines.length && lines[at]!.trim() === "") at += 1;
  const closeMarker = /^<!-- \/lifequest:snapshot:.+ -->$/;
  for (let i = found.headingIndex + 1; i < found.endIndex && i < lines.length; i += 1) {
    if (!closeMarker.test(lines[i]!)) continue;
    at = i + 1;
    while (at < lines.length && lines[at]!.trim() === "") at += 1;
  }
  const next = [...lines.slice(0, at), ...block, "", ...lines.slice(at)];
  return { body: next.join("\n"), status: "written" };
}

/**
 * Install the shipped finance metric definitions for a vault that already has
 * the kit, without letting a definition failure fail the review pass.
 *
 * The kit's own install path calls the same helper for a fresh install; this is
 * the catch-up path for every vault installed before metrics existed. It runs
 * on Start, which is when the finance figures are about to be written, and it
 * only creates absent files — an operator's edit or deletion is respected.
 */
async function ensureShippedFinanceMetrics(rootPath: string): Promise<void> {
  try {
    if (!(await isDomainLive(rootPath, FINANCE_DOMAIN_SLUG))) return;
    const kits = await listInstalledKits(rootPath, FINANCE_DOMAIN_SLUG);
    if (!kits.ok || !kits.value.includes(FINANCE_KIT_ID)) return;
    await ensureFinanceMetrics(rootPath);
  } catch {
    // The ledger figures still run; a missing definition file is a library
    // convenience, not a precondition for the review's own numbers.
  }
}

/**
 * Fill a review from its cadence's skill, before the interview starts.
 *
 * This is the app doing the reading, not the model: the operator opens a weekly
 * review and the week's spending is already under Financial, whether or not a
 * gateway is up. Everything it touches is inside a marker pair of its own, so
 * the operator's writing in the same file is never at risk, and a locked review
 * is not touched at all — locking means "this is finished".
 */
export async function prepopulateReview(
  rootPath: string,
  input: { cadence: ReviewCadence; period: string; scope: string; actor: Actor },
): Promise<Result<ReviewPrepopulateResult>> {
  const recordRes = await getReview(rootPath, input.cadence, input.period);
  if (!recordRes.ok) return recordRes;
  const record = recordRes.value;

  const lockedValue = (bodyMarkdown: string): ReviewPrepopulateResult => ({
    cadence: input.cadence,
    period: input.period,
    scope: input.scope,
    outcomes: [],
    applied: 0,
    planted: [],
    locked: true,
    bodyMarkdown,
  });

  if (record.locked) {
    return { ok: true, value: lockedValue(record.bodyMarkdown) };
  }

  // The page is the write unit now. A Start can arrive for a page that was not
  // ensured first (the window's Start does ensure it), so ensure here too: the
  // figures need a page to land on, and the editor still reads the whole body.
  const ensured = await ensureReviewPage(rootPath, {
    cadence: input.cadence,
    period: input.period,
    scope: input.scope,
  });
  if (!ensured.ok) return ensured;
  const pageRes = await getReviewPageBody(
    rootPath,
    input.cadence,
    input.period,
    input.scope,
  );
  if (!pageRes.ok) return pageRes;
  let page = pageRes.value;

  const skill = await ensureReviewSkill(rootPath, input.cadence, input.actor);
  if (!skill.ok) return skill;
  // A vault that installed the finance kit before metric definitions shipped
  // has the ledger but not the three shipped definitions. Start is where the
  // figures are about to be read, so it is where they are written — idempotent
  // (only absent files are created) and never overwriting an operator's edit
  // (spec §10.3). A failure here must not fail the Start's own figures, which
  // still run from whatever the ledger holds.
  await ensureShippedFinanceMetrics(rootPath);

  /**
   * Which directives belong to this page.
   *
   * A directive names a domain, and a page has exactly one scope, so the rule is
   * the scope's own directives. The daily review is the exception: it is one
   * general page by design, so its page runs every directive (a day's spending
   * belongs in the day's Look-back). An area-bearing cadence's overall page runs
   * no domain directive — those figures live on the area pages, and the
   * cross-domain table is an app-rendered block, not a per-area snapshot.
   */
  const wanted = skill.value.snapshots.filter((directive) => {
    if (input.cadence === "daily") return true;
    if (input.scope === "overall") return directive.domain === "";
    return directive.domain === input.scope;
  });

  const compatBody = async (): Promise<string> => {
    const fresh = await getReview(rootPath, input.cadence, input.period);
    return fresh.ok ? fresh.value.bodyMarkdown : page.bodyMarkdown;
  };

  /**
   * The app's own figures for this page (spec §10.4).
   *
   * An area page gets one figure per definition of that area. The overall page
   * (daily included: a day is one overall page) gets only the cross-domain
   * table — this is why the notebook order matters here, and why the pass reads
   * it after the page was ensured.
   */
  const freshRecord = await getReview(rootPath, input.cadence, input.period);
  const notebookOrder = freshRecord.ok
    ? (freshRecord.value.pages ?? []).map((summary) => summary.scope)
    : [];
  /**
   * A figure must never fail Start (spec §10.4): the planning helpers report
   * every read failure as a `failed` outcome, and this belt-and-braces catch
   * covers an unexpected throw the same way — the operator hears that the
   * figures did not refresh, and the interview still starts.
   */
  let figurePlan: MetricFigurePlan;
  try {
    figurePlan =
      input.scope === "overall"
        ? await planOverallFigures(rootPath, {
            cadence: input.cadence,
            period: input.period,
            notebookOrder,
          })
        : await planAreaFigures(rootPath, {
            cadence: input.cadence,
            period: input.period,
            scope: input.scope,
          });
  } catch (e) {
    figurePlan = {
      figures: [],
      overall: null,
      liveDefinitionIds: null,
      removeOverall: false,
      outcomes: [
        {
          kind: input.scope === "overall" ? "overall" : "metric",
          id: input.scope === "overall" ? METRICS_OVERALL_ID : `metrics:${input.scope}`,
          domain: input.scope === "overall" ? "" : input.scope,
          section: FIGURE_SECTION,
          title: "Figures",
          status: "failed",
          reason: e instanceof Error ? e.message : String(e),
        },
      ],
    };
  }

  const boundsRes = periodBounds(input.cadence, input.period, record.weekStartDay);
  if (!boundsRes.ok) return boundsRes;
  const bounds = boundsRes.value;

  const outcomes: ReviewPrepopulateOutcome[] = skill.value.problems.map(
    (problem, index) => ({
      id: `unparsed-${index + 1}`,
      domain: "",
      section: "",
      title: "Snapshot rule",
      status: "failed" as const,
      reason: problem,
    }),
  );

  // Run every view first. The query is the slow half of a Start, and a retry
  // after a conflict must not run it again: only placement changes with the body.
  const renderedById = new Map<string, { markdown: string; groups: number }>();
  const failedById = new Map<string, string>();
  for (const directive of wanted) {
    const run = await runSnapshot(rootPath, directive, bounds);
    if (!run.ok) {
      failedById.set(directive.id, run.error);
      continue;
    }
    const rendered = renderSnapshotMarkdown(directive, run.value.run, {
      windowLabel:
        directive.window === "period"
          ? `${bounds.start} → ${bounds.end}`
          : "all time",
      buckets: run.value.blocks.map((b) => b.timeBucket),
      groups: run.value.blocks.map((b) => b.groupBy),
    });
    renderedById.set(directive.id, { markdown: rendered.markdown, groups: rendered.groups });
  }

  /**
   * Place the already-rendered blocks into this page. It is a pure function of
   * the page body and the rendered figures, which is what makes the write below
   * retryable: a conflict re-reads the page and places the same figures into the
   * newer body rather than replaying the queries.
   *
   * Placement resolves the page's own H2, not an area wrapper: a page *is* the
   * area now, so `### Look-back` under `## Health` has become `## Look-back`.
   */
  const place = (sourceBody: string) => {
    let body = sourceBody;
    const placed: ReviewPrepopulateOutcome[] = [];

    // A definition the operator deleted must stop appearing. The block is the
    // app's own writing, so this is part of the same write as the refresh; it
    // only ever runs while the notebook is unlocked (the lock path returned
    // above), which is what freezes a finished review's figures.
    if (figurePlan.liveDefinitionIds !== null) {
      const stale = removeStaleMetricFigures(
        body,
        new Set(figurePlan.liveDefinitionIds),
      );
      if (stale.removed.length > 0) {
        body = stale.body;
        for (const definitionId of stale.removed) {
          placed.push({
            kind: "metric",
            id: metricFigureId(definitionId),
            definitionId,
            domain: input.scope,
            section: FIGURE_SECTION,
            title: definitionId,
            status: "written",
            reason: "its metric definition no longer exists",
          });
        }
      }
    }

    for (const directive of wanted) {
      const failure = failedById.get(directive.id);
      if (failure !== undefined) {
        placed.push({
          id: directive.id,
          domain: directive.domain,
          section: directive.section,
          title: directive.title,
          status: "failed",
          reason: failure,
        });
        continue;
      }
      const lines = body.replace(/\r\n/g, "\n").split("\n");
      const found = findOverallSection(lines, directive.section);
      if (!found) {
        placed.push({
          id: directive.id,
          domain: directive.domain,
          section: directive.section,
          title: directive.title,
          status: "skipped",
          reason: `this page has no "${directive.section}" section`,
        });
        continue;
      }
      const prepared = renderedById.get(directive.id)!;
      const upserted = upsertSnapshotAt(body, directive, input.scope, found, prepared.markdown);
      if (upserted.status === "skipped") {
        placed.push({
          id: directive.id,
          domain: directive.domain,
          section: directive.section,
          title: directive.title,
          status: "skipped",
          reason: upserted.reason,
        });
        continue;
      }
      body = upserted.body;
      placed.push({
        id: directive.id,
        domain: directive.domain,
        section: directive.section,
        title: directive.title,
        status: upserted.status,
        groups: prepared.groups,
      });
    }

    // No definitions at all: the overall page must not keep a table of numbers
    // nothing produces any more.
    if (figurePlan.removeOverall) {
      const removed = removeMetricsOverallBlock(body);
      if (removed.removed) {
        body = removed.body;
        placed.push({
          kind: "overall",
          id: METRICS_OVERALL_ID,
          domain: "",
          section: FIGURE_SECTION,
          title: "Metrics this period",
          status: "written",
          reason: "there are no metric definitions to show",
        });
      }
    }

    // Figures go after the operator's snapshot blocks, in definition order: the
    // upsert opens the Look-back only when the section holds no app-written
    // block yet, so each one lands after the previous.
    for (const figure of figurePlan.figures) {
      const upserted = upsertFigureBlock(body, figure);
      if (upserted.status === "skipped") {
        placed.push({
          kind: "metric",
          id: figure.directive.id,
          definitionId: figure.directive.definitionId,
          domain: figure.directive.domain,
          section: FIGURE_SECTION,
          title: figure.directive.title,
          status: "failed",
          reason: upserted.reason,
        });
        continue;
      }
      body = upserted.body;
      placed.push({
        kind: "metric",
        id: figure.directive.id,
        definitionId: figure.directive.definitionId,
        domain: figure.directive.domain,
        section: FIGURE_SECTION,
        title: figure.directive.title,
        status: upserted.status,
      });
    }
    if (figurePlan.overall !== null) {
      const upserted = upsertFigureBlock(body, figurePlan.overall);
      if (upserted.status === "skipped") {
        placed.push({
          kind: "overall",
          id: METRICS_OVERALL_ID,
          domain: "",
          section: FIGURE_SECTION,
          title: "Metrics this period",
          status: "failed",
          reason: upserted.reason,
        });
      } else {
        body = upserted.body;
        placed.push({
          kind: "overall",
          id: METRICS_OVERALL_ID,
          domain: "",
          section: FIGURE_SECTION,
          title: "Metrics this period",
          status: upserted.status,
        });
      }
    }
    return { body, outcomes: placed };
  };

  // A page write carries the page rev it read and retries on a conflict: an
  // operator's autosave that landed between the read and the write keeps their
  // prose, and the figures are placed into the newer page instead of reverting it.
  let placed = place(page.bodyMarkdown);
  let wrote = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (placed.body === page.bodyMarkdown) break;
    const written = await writeReviewPage(rootPath, {
      cadence: input.cadence,
      period: input.period,
      scope: input.scope,
      bodyMarkdown: placed.body,
      baseRev: page.rev,
      actor: input.actor,
    });
    if (written.ok) {
      wrote = true;
      page = written.page;
      break;
    }
    if (written.code === "LOCKED") {
      return { ok: true, value: lockedValue(await compatBody()) };
    }
    if (written.code !== "CONFLICT") {
      return { ok: false, error: written.error };
    }
    const fresh = await getReviewPageBody(
      rootPath,
      input.cadence,
      input.period,
      input.scope,
    );
    if (!fresh.ok) return fresh;
    page = fresh.value;
    placed = place(page.bodyMarkdown);
  }

  if (!wrote && placed.body !== page.bodyMarkdown) {
    return {
      ok: false,
      error: "The review changed while its figures were being written; try Start again.",
    };
  }

  // The log is a record of changes, not of Starts: a pass whose write left the
  // page exactly as it found it — a second Start, a review none of whose rules
  // could be placed — appends nothing, so a line here means a figure landed.
  const bodyMarkdown = await compatBody();
  const isFigureOutcome = (
    outcome: ReviewPrepopulateOutcome,
  ): outcome is ReviewFigureOutcome => "kind" in outcome;
  const snapshotOutcomes = placed.outcomes.filter(
    (outcome): outcome is ReviewSnapshotOutcome => !isFigureOutcome(outcome),
  );
  if (wrote && snapshotOutcomes.some((outcome) => outcome.status === "written")) {
    await logSnapshotPass(rootPath, input, record.title, snapshotOutcomes);
  }

  // Figures log on their own line, with the page scope, so a reader can tell an
  // operator fence from an app figure and see which page changed. A figure that
  // FAILED is logged even when the body did not move: it is the one thing an
  // operator needs to hear about from a pass that otherwise looks clean.
  const figureOutcomes: ReviewFigureOutcome[] = [
    ...figurePlan.outcomes,
    ...placed.outcomes.filter(isFigureOutcome),
  ];
  const figureWritten = figureOutcomes.filter((outcome) => outcome.status === "written").length;
  const figureFailed = figureOutcomes.filter((outcome) => outcome.status === "failed").length;
  if (figureWritten > 0 || figureFailed > 0) {
    await logFigurePass(rootPath, input, figureOutcomes);
  }
  return {
    ok: true,
    value: {
      cadence: input.cadence,
      period: input.period,
      scope: input.scope,
      outcomes: [...outcomes, ...figurePlan.outcomes, ...placed.outcomes],
      applied: placed.outcomes.filter((outcome) => outcome.status === "written").length,
      planted: [],
      locked: false,
      bodyMarkdown,
    },
  };
}

/**
 * The audit line for a pass that wrote, refreshed or failed figures.
 *
 * Counts, not prose, and the page scope with them: `written` and `unchanged`
 * answer "did anything move?", `failed` says a definition could not answer —
 * which must be visible without failing the Start itself.
 */
async function logFigurePass(
  rootPath: string,
  input: { cadence: ReviewCadence; period: string; scope: string; actor: Actor },
  outcomes: ReviewFigureOutcome[],
): Promise<void> {
  const count = (status: ReviewFigureOutcome["status"]): number =>
    outcomes.filter((outcome) => outcome.status === status).length;
  const written = count("written");
  const failed = count("failed");
  await appendLog(rootPath, {
    domainSlug: null,
    type: "review.figures",
    summary:
      written > 0
        ? `Wrote ${written} figure${written === 1 ? "" : "s"} on the ${input.scope === "overall" ? "overall" : input.scope} page`
        : `Could not write ${failed} figure${failed === 1 ? "" : "s"} on the ${input.scope === "overall" ? "overall" : input.scope} page`,
    payload: {
      cadence: input.cadence,
      period: input.period,
      scope: input.scope,
      written,
      unchanged: count("unchanged"),
      failed,
    },
    actor: input.actor,
  });
}

/**
 * The audit line for a pass that changed the review.
 *
 * Counts, not prose: the file holds the report itself, and the log's job is to
 * say that a Start actually changed something, who caused it, and how the rules
 * fared — `written`, `skipped`, `failed`. Before this a skip was invisible
 * everywhere, which is how a shipped rule could serve every daily review for the
 * length of a release and leave no trace. The event type is new, so a reader
 * that ignores unknown types keeps working, and a logging failure must not fail
 * the write that already landed: `appendLog` reports rather than throws.
 */
async function logSnapshotPass(
  rootPath: string,
  input: { cadence: ReviewCadence; period: string; scope: string; actor: Actor },
  title: string,
  outcomes: ReviewSnapshotOutcome[],
): Promise<void> {
  const count = (status: ReviewSnapshotOutcome["status"]): number =>
    outcomes.filter((outcome) => outcome.status === status).length;
  const written = count("written");
  await appendLog(rootPath, {
    domainSlug: null,
    type: "review.snapshots",
    summary:
      written > 0
        ? `Filled ${written} snapshot${written === 1 ? "" : "s"} in the ${title}`
        : `Updated the ${title}`,
    payload: {
      cadence: input.cadence,
      period: input.period,
      scope: input.scope,
      written,
      skipped: count("skipped"),
      failed: count("failed"),
    },
    actor: input.actor,
  });
}

/**
 * One directive's read. A `period` directive has its window rewritten to the
 * review's own bounds — at the root and on every block that reads a date — so
 * the same shipped rule is a day's spending in a daily review and a year's in a
 * yearly one, with no per-cadence copy of the spec.
 */
async function runSnapshot(
  rootPath: string,
  directive: ReviewSnapshotDirective,
  bounds: { start: string; end: string },
): Promise<Result<{ run: ComposedViewRunResult; blocks: ViewBlockSpec[] }>> {
  const spec = directive.spec as Omit<ViewSpec, "schemaVersion">;
  const windowed =
    directive.window === "period"
      ? ({ kind: "custom", start: bounds.start, end: bounds.end } as const)
      : null;
  const next: Omit<ViewSpec, "schemaVersion"> = {
    ...spec,
    ...(windowed ? { timeWindow: windowed } : {}),
    ...(spec.blocks
      ? {
          blocks: spec.blocks.map((b) =>
            windowed && b.timeColumnId ? { ...b, timeWindow: windowed } : b,
          ),
        }
      : {}),
  };
  const resolved = { ...next, schemaVersion: 1 } as ViewSpec;
  const run = await runViewBlocks(rootPath, directive.domain, resolved);
  if (!run.ok) return run;
  // The blocks as the runner saw them, so the markdown's own headings can be
  // as honest as the card's: a weekly bucket is headed "Week", not "Group".
  return { ok: true, value: { run: run.value, blocks: resolveViewBlocks(resolved) } };
}
