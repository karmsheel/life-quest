// KAR-70: what a connected agent is allowed to read.
//
// A roster row carries the operator's assignment: which live domains the
// agent may see, whether it may write, and whether Schedule is on. This module
// is the whole of that policy in one place, so the door (which decides the
// tool list) and executeTool (which decides one call) can never disagree.
//
// Two rules carry the weight:
//
//  1. A record the grant does not cover reads as `NOT_FOUND`, the same answer
//     as a record that was never there. An agent cannot tell "you may not see
//     this" from "this does not exist", so a missing domain does not confirm
//     that a secret exists.
//  2. The desktop lens is the companion's lens. A connected agent's `activeSlug`
//     is the operator's window, not a permission, and never narrows or widens
//     what the agent may read.
import { listDomains } from "./domains.ts";
import {
  mondayOnOrBefore,
  todayLocalIso,
  yearOf,
} from "./map/dates.ts";
import { resolveWeek } from "./map/weeks.ts";
import type {
  Asset,
  DecisionRecord,
  DocumentTarget,
  Goal,
  LifeEvent,
  MapEvent,
  PeriodPack,
  ReviewRecord,
  ReviewScopeState,
  SignalRecord,
  Task,
} from "./types.ts";
import { isLiveAreaMeta } from "./domain-lens.ts";
import type { MapStoreState, ResolvedWeek } from "./map/public.ts";
import type { ConnectedAgent } from "./connected-agents.ts";

export type ConnectedGrant = {
  agentId: string;
  name: string;
  access: "read" | "write";
  domainSlugs: string[];
  schedule: boolean;
};

/**
 * KAR-70: the tools a grant allows at all. Every one of these is a read inside
 * the assigned domains; none of them names the operator's own settings.
 *
 * Projects, pages and the Life-Chain are here since 2026-11-04. The pairing
 * design already promised a connected agent pages and projects (§Domain reads);
 * the read tools that shipped on 2026-10-27 added `list_projects` /
 * `get_project`, `list_pages` / `get_page`, and the Life-Chain's
 * `list_signals` / `get_signal`, but none of them was classified, so an agent
 * with a domain grant was refused them by name and never saw them in
 * `tools/list`. Classifying them is only half the fix: each is filtered per
 * call in `executeConnectedTool`, because the grant is what decides which
 * domains a record may come from.
 */
export const CONNECTED_READ_TOOLS: ReadonlySet<string> = new Set([
  "get_doctrine",
  "get_doctrine_history",
  "list_documents",
  "get_document",
  "list_databases",
  "get_database",
  "list_rows",
  "get_row",
  "list_decisions",
  "list_goals",
  "get_state",
  "get_review",
  "list_reviews",
  "get_period_pack",
  "run_script_block",
  // Agent-built dashboard views (plan.md design): a preview is a plain read of
  // what a card would show; discovering saved views and reading a dashboard's
  // current arrangement are also reads.
  "preview_view",
  "list_views",
  "get_dashboard",
  // Metric definitions and their period comparisons (2026-11-26 metrics
  // design). A definition belongs to one area, so the per-call projection keeps
  // only the granted areas' definitions; a summary is a read of one area's
  // values and answers NOT_FOUND outside the grant.
  "list_metrics",
  "get_metrics_summary",
  // Operator surfaces whose records carry a domain: a project, a page and a
  // signal are each visible only from an assigned domain, and a record with no
  // domain stays with the companion.
  "list_projects",
  "get_project",
  "list_pages",
  "get_page",
  "list_signals",
  "get_signal",
  // The Library (asset store): reading what the vault holds is a read of the
  // areas an asset is tagged with. An asset with no area belongs to the studio,
  // not to any grant, so a connected agent sees only assets inside its areas.
  "list_assets",
  "get_asset",
]);

/**
 * KAR-70: tools with no domain of their own. These stay on the companion for
 * good — they configure the vault rather than any domain of it — so a connected
 * agent that calls one is refused rather than filtered.
 *
 * The companion brief belongs here for both halves of its rule (2026-11-05):
 * it is the studio's word, not a domain's, so there is no domain for a grant to
 * contain it; and it has exactly one writer, the companion, so even the read
 * stays with the companion rather than being filtered into a hire's lens.
 */
export const COMPANION_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "create_year",
  "delete_year",
  "set_month_day",
  "set_month_objectives",
  "set_month_notes",
  "set_about_me",
  "get_about_me_history",
  // The phone's queue. A draft is resolved only by the app's own companion,
  // after the operator confirms it in that chat; a connected agent is refused
  // by name and never sees the tools in its manifest.
  "list_phone_drafts",
  "post_phone_draft",
  "dismiss_phone_draft",
  "get_companion_brief",
  "set_companion_brief",
  // The Define wing's reads: the Vision board and Ideal State documents are
  // vault-level, not scoped to any domain grant, so there is no domain for a
  // grant to contain them — the companion keeps both, as it keeps the brief.
  "get_vision_board",
  "list_ideal_states",
  "get_ideal_state",
  // The onboarding interview is the companion's own door: a connected agent has
  // no interview to run, and the proposal is the studio's word, not a domain's.
  "propose_onboarding_unlock",
]);

/**
 * KAR-70: the Schedule surface, split by what each tool needs.
 *
 * `get_week` is a read of the live week, so Schedule alone is enough. The task
 * and live-week writes need Schedule and Write, and the day templates need the
 * same two switches — they shape the week rather than posting to it, so they
 * still file a Decision when the gate lets them through.
 *
 * Recurring tasks are here with the task tools for the same reason: a schedule
 * is work's rhythm, not a domain's record, so a grant scoped to Schedule (with
 * Write for the changes) is what a connected agent needs to keep one.
 */
const CONNECTED_SCHEDULE_READ_TOOLS: ReadonlySet<string> = new Set(["get_week"]);

export const CONNECTED_SCHEDULE_TOOLS: ReadonlySet<string> = new Set([
  "set_week_day_type",
  "set_week_day_items",
  "set_week_weekly_items",
  "place_grid_block",
  "clear_grid_block",
  "reset_week",
  "create_task",
  "link_task_chat",
  "update_task",
  "record_task_mention",
  "move_task",
  "delete_task",
  "create_recurring_task",
  "update_recurring_task",
  "delete_recurring_task",
  "complete_recurring_task",
]);

export const CONNECTED_DAY_TEMPLATE_TOOLS: ReadonlySet<string> = new Set([
  "create_day_type",
  "update_day_type",
  "delete_day_type",
  "set_default_weekday_type",
  "set_default_weekly_items",
]);

/**
 * KAR-70: the writes that file a Decision. They follow the companion's rule
 * exactly — doctrine, library notes, goals, projects, and CHANGES TO DATABASE
 * DATA never land on their own — so the only thing this task adds is the domain
 * they are allowed to touch.
 *
 * `upsert_row` is the one mixed tool: without an id it CREATES a row and writes
 * it at once (the companion's own policy, 2026-10-28); with an id it updates
 * existing data and files a Decision. It stays in this list because the update
 * case is the one a grant's write check is guarding, and the per-call domain
 * check below runs for every database write either way.
 *
 * `delete_database` and `merge_databases` (2026-11-15) are here, not in the
 * immediate set: deleting a database or moving its rows into another one changes
 * data that already exists (LAWS/DATABASES.md), so both file ONE pending
 * Decision and write nothing. Their per-call domain check is the same
 * `domainSlug` argument every database write names.
 *
 * Fort-Knox AGENT-10: this list is the *advertised* surface, so it may only
 * carry tools that really do file a Decision. `unlock_review` stays refused by
 * name (unclassified = denied) so a connected agent cannot unlock a locked
 * review. `write_review` and `mark_review_done` live in the immediate set
 * below: both apply directly on unlocked area pages (and `write_review` files
 * a Decision when locked), gated per call to granted live area slugs only
 * (never `overall` or daily reviews).
 */
export const CONNECTED_DECISION_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "update_document",
  "create_library_document",
  "create_goal",
  "update_goal",
  "delete_goal",
  "create_project",
  "update_project",
  "close_project",
  "upsert_row",
  "delete_row",
  "add_column",
  "add_column_option",
  "delete_database",
  "merge_databases",
  // Agent-built dashboard views (plan.md design): a view or a pin change is a
  // write, and whether it lands or becomes a Decision is the board's own page
  // lock rather than this list. It is classified here because the gate is what
  // decides whether an agent may write in these domains at all — the lock is
  // checked later, inside the tool.
  "save_view",
  "arrange_dashboard",
  // Deleting an asset takes bytes out of the vault, so it waits for the
  // operator exactly as a document change does.
  "delete_asset",
]);

/**
 * KAR-70: the writes that apply immediately, as they do for the companion:
 * events, script blocks on a page, the capture thread, and — since the
 * 2026-10-28 policy — adding database data (`create_database`,
 * `insert_rows`). `create_signal` and `update_signal` are here for the same
 * reason as those: a Notebox capture is adding data and a triage edit is
 * working the operator's inbox, the companion writes both at once and logs
 * them under the agent's name, and a Decision per captured thought or status
 * click would turn the inbox into an approval queue. A new row through
 * `upsert_row` is not named here because the same tool also updates existing
 * rows; it is classified with the Decision writes above and the per-call domain
 * check runs either way. Each tool here still needs its domain inside the
 * assignment — which is why a connected agent may not file an unassigned
 * signal: there is no domain to check.
 *
 * Fort-Knox AGENT-10: `write_review` and `mark_review_done` belong here —
 * both apply directly to an unlocked area review page (on a locked review
 * `write_review` files a Decision), and the per-call domain gate enforces
 * that `scope` is one of the grant's live area slugs (never `overall` or
 * daily reviews, so a connected agent can never write or lock the overall
 * review).
 */
export const CONNECTED_IMMEDIATE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "create_event",
  "update_event",
  "delete_event",
  "apply_script_block",
  "create_page",
  "update_page",
  "capture_transaction",
  "undo_capture",
  "correct_capture",
  "reconcile_captures",
  "write_review",
  "mark_review_done",
  "create_database",
  "insert_rows",
  "create_signal",
  "update_signal",
  // The Library: adding an asset or captioning/tagging one is working the
  // operator's own store, not changing doctrine, so it applies at once — the
  // per-call area check is what keeps it inside the grant.
  "create_asset",
  "update_asset",
  "link_area",
  // Creating a metric DEFINITION and logging one dated metric event both apply
  // immediately (spec §10.6): creating is the "define it now" act, and a logged
  // event is adding data, the same rule `insert_rows` follows. Editing or
  // deleting a definition is the Decision-gated half and is not exposed as a
  // tool at all yet. Both still name one area, which the per-call domain check
  // enforces.
  "define_metric",
  "log_metric",
]);

/**
 * KAR-70: the capture tools name no domain argument — the finance ledger is
 * theirs by definition — so `financial` is the domain the grant has to cover.
 */
export const CAPTURE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "capture_transaction",
  "undo_capture",
  "correct_capture",
  "reconcile_captures",
]);

/** How a write reaches the vault: a pending Decision, or applied at once. */
type ConnectedWriteKind = "decision" | "immediate";

/**
 * KAR-70: which of the two write shapes a tool has, or `null` when the tool is
 * not a write. Split out from `toolAllowed` because the per-call answer also
 * depends on the domains the arguments name, which the gate does not see.
 */
export function connectedWriteKind(name: string): ConnectedWriteKind | null {
  if (CONNECTED_DECISION_WRITE_TOOLS.has(name)) return "decision";
  if (CONNECTED_IMMEDIATE_WRITE_TOOLS.has(name)) return "immediate";
  return null;
}

/**
 * KAR-70: a write names one or more domains, and every one of them must be
 * inside the assignment. A record with no domain stays with the companion, so
 * an empty list is refused rather than waved through: a write with no domain is
 * a write to everything.
 */
export function connectedWriteDomainsAllowed(
  slugs: ReadonlyArray<string | null | undefined>,
  grant: ConnectedGrant,
): boolean {
  if (slugs.length === 0) return false;
  return slugs.every(
    (slug) => typeof slug === "string" && grant.domainSlugs.includes(slug),
  );
}

/**
 * KAR-70: the first gate. `NO_GRANT` means the row itself reaches nothing —
 * approval alone is not a grant. `FORBIDDEN` means the row has a grant and this
 * tool is outside it.
 *
 * A read is allowed as soon as one assigned domain remains; which records it
 * may actually see is settled per call by the projection. A write needs the
 * Write switch, and a capture additionally needs `financial` in the assignment,
 * because that is the domain the capture thread writes. The domains a write
 * *names* are checked per call, before the tool body runs.
 */
export function toolAllowed(
  name: string,
  grant: ConnectedGrant,
): "allow" | "NO_GRANT" | "FORBIDDEN" {
  if (grant.domainSlugs.length === 0 && !grant.schedule) return "NO_GRANT";
  if (COMPANION_ONLY_TOOLS.has(name)) return "FORBIDDEN";
  if (CONNECTED_READ_TOOLS.has(name)) {
    return grant.domainSlugs.length > 0 ? "allow" : "FORBIDDEN";
  }
  // Reading the live week is a Schedule read, not a domain read: an agent with
  // no domains still gets it, because tasks and the week belong to no domain.
  if (CONNECTED_SCHEDULE_READ_TOOLS.has(name)) {
    return grant.schedule ? "allow" : "FORBIDDEN";
  }
  const isScheduleWrite =
    CONNECTED_SCHEDULE_TOOLS.has(name) || CONNECTED_DAY_TEMPLATE_TOOLS.has(name);
  if (
    !isScheduleWrite &&
    !CONNECTED_DECISION_WRITE_TOOLS.has(name) &&
    !CONNECTED_IMMEDIATE_WRITE_TOOLS.has(name)
  ) {
    // Unclassified by name, not merely unlisted: a tool added later without a
    // gate entry must not become writable by falling through here.
    return "FORBIDDEN";
  }
  if (isScheduleWrite) {
    if (!grant.schedule) return "FORBIDDEN";
  } else if (grant.domainSlugs.length === 0) {
    // Everything left is a domain tool: a doctrine read, a database write, a
    // capture. None of them names a domain this grant covers, so there is
    // nothing for the call to be inside. `NO_GRANT` is not the answer — the row
    // does reach the week — so this is `FORBIDDEN`.
    return "FORBIDDEN";
  }
  if (grant.access !== "write") return "FORBIDDEN";
  // Capture names no domain argument, so the gate settles it here rather than
  // per call: no financial in the assignment means no capture tool at all.
  if (CAPTURE_WRITE_TOOLS.has(name) && !grant.domainSlugs.includes("financial")) {
    return "FORBIDDEN";
  }
  return "allow";
}

/**
 * KAR-70: the row as it stands at call time. A domain archived after it was
 * assigned drops out of the copy, so the roster keeps the operator's intent
 * while the effective grant stops covering a domain that no longer exists.
 */
export async function effectiveGrant(
  rootPath: string,
  agent: ConnectedAgent,
): Promise<ConnectedGrant> {
  const listed = await listDomains(rootPath);
  const live = new Set(
    listed.ok
      ? listed.value.filter((d) => isLiveAreaMeta(d.meta)).map((d) => d.slug)
      : [],
  );
  return {
    agentId: agent.id,
    name: agent.name,
    access: agent.access,
    domainSlugs: agent.domainSlugs.filter((slug) => live.has(slug)),
    schedule: agent.schedule,
  };
}

/** A record with no domain stays with the companion. */
export function connectedEventVisible(
  event: Pick<MapEvent, "domainSlug">,
  grant: ConnectedGrant,
): boolean {
  return event.domainSlug !== null && grant.domainSlugs.includes(event.domainSlug);
}

/**
 * KAR-70: a map task filed to an area is visible only from that area, inside
 * the grant (the door has already narrowed the grant to live areas, so an area
 * locked after pairing is out). A task with no area belongs to the board itself
 * — the Schedule surface — and stays visible whenever Schedule is on, the same
 * rule the palette and the period pack apply to an unscoped task.
 */
export function connectedTaskVisible(
  task: Pick<Task, "links">,
  grant: ConnectedGrant,
): boolean {
  const slug = task.links?.domainSlug;
  return slug === undefined || slug === null || grant.domainSlugs.includes(slug);
}

/**
 * KAR-70: one card as a connected agent may read it.
 *
 * A mention's `note` is a short excerpt from a source a connected agent has no
 * tool to read (the Daily Journal, a chat, a review). The board's own tooltip
 * shows only when and where a task was mentioned, so the granted projection
 * keeps exactly that and drops the note; the companion's own reads are
 * untouched.
 */
export function projectConnectedTask(task: Task): Task {
  if (!task.mentions || task.mentions.length === 0) return task;
  return {
    ...task,
    mentions: task.mentions.map((mention) =>
      mention.note === undefined
        ? mention
        : { date: mention.date, source: mention.source },
    ),
  };
}

/**
 * Fort-Knox AGENT-01: whether a dashboard (pin board) is inside the grant.
 *
 * A board is a domain: the domain's own board names its slug, and `null` is the
 * Overview board, which spans every domain — so it is never a connected agent's
 * board, read or write. The write gate already judged `boardSlug: null` that
 * way; the read tools had no such check at all, which is how a read-only agent
 * read another domain's cards and pins.
 *
 * An absent slug is not a board either: it means the caller did not say, which
 * the tools resolve to Overview, so it is refused rather than guessed at.
 */
export function connectedBoardAllowed(
  boardSlug: string | null | undefined,
  grant: ConnectedGrant,
): boolean {
  return typeof boardSlug === "string" && grant.domainSlugs.includes(boardSlug);
}

export function connectedGoalVisible(
  goal: Pick<Goal, "domainSlug">,
  grant: ConnectedGrant,
): boolean {
  return goal.domainSlug !== null && grant.domainSlugs.includes(goal.domainSlug);
}

/**
 * KAR-70: a captured signal is visible only from an assigned domain. A signal
 * with no domain is the companion's, exactly as an unassigned event or goal is:
 * it is the operator's own capture, not part of any assignment.
 */
export function connectedSignalVisible(
  signal: Pick<SignalRecord, "domainSlug">,
  grant: ConnectedGrant,
): boolean {
  return signal.domainSlug !== null && grant.domainSlugs.includes(signal.domainSlug);
}

/**
 * KAR-70: a library note is visible only when it has at least one domain and
 * every one of those domains is assigned. A note tagged across an assigned and
 * an unassigned domain is not visible: it would carry the other domain's
 * content, and there is no safe way to redact one tag out of a note.
 */
export function connectedLibraryVisible(
  domainSlugs: string[],
  grant: ConnectedGrant,
): boolean {
  if (domainSlugs.length === 0) return false;
  return domainSlugs.every((slug) => grant.domainSlugs.includes(slug));
}

/**
 * The Library record a connected agent may see, or null.
 *
 * An asset is visible when at least one of its areas is assigned, and the
 * record then names only the assigned areas — a caption or a tag that says
 * which area an asset came from is the asset's own content, so the same rule
 * the note projection follows applies here. An asset with no area is
 * vault-level by design, which is the studio's, not any one hire's.
 */
export function projectConnectedAsset(
  asset: Asset,
  grant: ConnectedGrant,
): Record<string, unknown> | null {
  const areaSlugs = asset.areaSlugs.filter((slug) => grant.domainSlugs.includes(slug));
  if (areaSlugs.length === 0) return null;
  return {
    id: asset.id,
    ref: `asset:${asset.id}`,
    relPath: asset.relPath,
    name: asset.name,
    kind: asset.kind,
    mime: asset.mime,
    bytes: asset.bytes,
    width: asset.width ?? null,
    height: asset.height ?? null,
    caption: asset.caption,
    url: asset.url ?? null,
    areaSlugs,
    tags: asset.tags,
    createdAt: asset.createdAt,
  };
}

/**
 * KAR-70: a pairing Decision is the operator's own business, not the agent's —
 * the agent may not read who else is connected. Any other Decision needs a
 * non-empty domain list entirely inside the assignment.
 */
export function connectedDecisionVisible(
  decision: Pick<DecisionRecord, "target" | "domainSlugs">,
  grant: ConnectedGrant,
): boolean {
  const target = decision.target as DocumentTarget | undefined;
  if (target?.type === "agent-pairing") return false;
  const slugs = decision.domainSlugs ?? [];
  if (slugs.length === 0) return false;
  return slugs.every((slug) => grant.domainSlugs.includes(slug));
}

/**
 * KAR-70: `get_state` for a connected agent is events only, inside the assigned
 * domains, plus the Schedule surface when Schedule is on. Everything else in the
 * map store — About me, the years, the month cells, the day-type catalogue — is
 * the operator's own configuration and is never returned.
 *
 * `tasks` and `week` appear only when Schedule is on. Schedule off omits the keys
 * entirely rather than emptying them, because an empty array would read as "the
 * week was empty" when the truth is that the agent may not see it.
 *
 * The week is the one `get_week` would return for the current week, resolved
 * here rather than left to the caller, so the two reads cannot disagree.
 */
export function projectConnectedState(
  state: MapStoreState,
  grant: ConnectedGrant,
): { events: MapEvent[]; tasks?: Task[]; week?: ResolvedWeek | null } {
  const events: MapEvent[] = [];
  for (const year of state.years) {
    for (const event of year.events) {
      if (connectedEventVisible(event, grant)) events.push(event);
    }
  }
  if (!grant.schedule) return { events };
  return {
    events,
    // A card filed to an area outside the grant stays with that area; an
    // unscoped card is the board's own work and stays on the Schedule surface.
    tasks: state.tasks
      .filter((task) => connectedTaskVisible(task, grant))
      .map(projectConnectedTask),
    week: currentWeek(state),
  };
}

/**
 * KAR-70: one project and the work collated around it, as a connected agent may
 * read it. `get_project` is one read that reaches several surfaces, so each part
 * is projected by the rule its own tool would apply:
 *
 *  - the project only from an assigned domain; `null` means the caller answers
 *    `NOT_FOUND`, the same answer as a project that does not exist;
 *  - the collated tasks — and the signals reached through them — only when
 *    Schedule is on, because the board belongs to no domain and Schedule is its
 *    switch. The keys are omitted rather than emptied, exactly as `get_state`
 *    does, so an empty array cannot read as "this project has no work";
 *  - a linked signal only from an assigned domain; a signal with no domain is
 *    the operator's own capture and stays with the companion;
 *  - a Decision only when its own domain list is non-empty and entirely inside
 *    the assignment, the same rule `list_decisions` applies;
 *  - a log line only from an assigned domain, so a project moved between
 *    domains does not leak the domain it came from through its own history.
 */
export function projectConnectedProjectRead(
  project: Record<string, unknown>,
  grant: ConnectedGrant,
): Record<string, unknown> | null {
  const domainSlug = project.domainSlug;
  if (typeof domainSlug !== "string" || !grant.domainSlugs.includes(domainSlug)) {
    return null;
  }
  const out: Record<string, unknown> = { ...project };
  if (grant.schedule) {
    // A collated card filed to another area is that area's record, not this
    // project's: the same task fence `get_state` applies.
    out.tasks = ((project.tasks ?? []) as Task[])
      .filter((task) => connectedTaskVisible(task, grant))
      .map(projectConnectedTask);
    out.signals = ((project.signals ?? []) as SignalRecord[]).filter((signal) =>
      connectedSignalVisible(signal, grant),
    );
  } else {
    delete out.tasks;
    delete out.signals;
  }
  out.decisions = (
    (project.decisions ?? []) as Pick<DecisionRecord, "target" | "domainSlugs">[]
  ).filter((decision) => connectedDecisionVisible(decision, grant));
  out.log = ((project.log ?? []) as LifeEvent[]).filter((event) =>
    connectedEventVisible(event, grant),
  );
  return out;
}

/**
 * The live week as the store stands today, or `null` when the store carries no
 * year for it — `resolveWeek` throws on a year it does not have, and a missing
 * week is a fact worth reporting rather than a crash to propagate.
 */
function currentWeek(state: MapStoreState): ResolvedWeek | null {
  const today = todayLocalIso();
  const year = yearOf(today);
  if (!state.years.some((y) => y.year === year)) return null;
  try {
    return resolveWeek(state, year, mondayOnOrBefore(today));
  } catch {
    return null;
  }
}

/**
 * KAR-70: the domain slice of a period pack. Tasks and live days are the
 * Schedule surface and go empty unless Schedule is on; the previous review and
 * the overall section list belong to the `overall` scope, which a connected
 * agent never has, so they go whatever Schedule says.
 *
 * Fort-Knox AGENT-02: `dailyNotes` goes too. A daily note is not domain-scoped —
 * `getPeriodPack` attaches every note in the window to every scope ("every scope
 * sees the same journal") — so a grant cannot contain it, exactly as the
 * daily-note tools are refused by name to a connected agent. Leaving the field
 * in this spread handed the operator's journal to a one-domain read grant.
 *
 * `reviewPages` is the notebook's inventory for the whole period, `overall`
 * included, so it is cut to the assigned areas for the same reason
 * `projectConnectedReview` cuts `pages`: a page an agent cannot read must not be
 * named to it.
 */
export function projectConnectedPack(pack: PeriodPack, grant: ConnectedGrant): PeriodPack {
  return {
    ...pack,
    tasks: grant.schedule
      ? pack.tasks
          .filter((task) => connectedTaskVisible(task, grant))
          .map(projectConnectedTask)
      : [],
    liveDays: grant.schedule ? pack.liveDays : [],
    dailyNotes: [],
    previousReview: null,
    domainSections: [],
    reviewPages: pack.reviewPages?.filter((page) =>
      grant.domainSlugs.includes(page.scope),
    ),
  };
}

/** Lower-cased domain name to slug, the key the review body headings use. */
export function reviewHeadingSlugs(
  domains: readonly { slug: string; meta: { name: string } }[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const d of domains) map.set(d.meta.name.toLowerCase(), d.slug);
  return map;
}

/**
 * KAR-70: a review body is one H1, then the `overall` preamble and its required
 * headings, then one H2 per domain. A connected agent gets the H1 and the H2
 * sections of its assigned domains, and nothing else — dropping the preamble as
 * well as the other domains' sections, because the preamble is the operator's
 * own cross-domain view.
 *
 * Only whole sections are kept or dropped. A section is never partially redacted:
 * a half-removed `### Keep` list would leave the agent reading a conclusion with
 * the evidence removed.
 */
export function projectConnectedReviewBody(
  body: string,
  grant: ConnectedGrant,
  headingSlugs: Map<string, string>,
): string {
  const out: string[] = [];
  let keep = false;
  for (const line of body.split("\n")) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const text = heading[2]!.trim();
      if (level === 1) {
        // The title names the period, not a domain, so it is not a leak.
        out.push(line);
        continue;
      }
      if (level === 2) {
        const slug = headingSlugs.get(text.toLowerCase());
        keep = slug !== undefined && grant.domainSlugs.includes(slug);
      }
      if (keep) out.push(line);
      continue;
    }
    if (keep) out.push(line);
  }
  return out.join("\n");
}

/**
 * KAR-70: a review record reduced to the assigned domains. `scopes` keeps only
 * granted slugs — the `overall` scope belongs to the companion — so the agent
 * cannot learn that another domain's review exists.
 */
export function projectConnectedReview(
  review: ReviewRecord,
  grant: ConnectedGrant,
  headingSlugs: Map<string, string>,
): ReviewRecord {
  const scopes: Record<string, ReviewScopeState> = {};
  for (const [slug, state] of Object.entries(review.scopes)) {
    if (grant.domainSlugs.includes(slug)) scopes[slug] = state;
  }
  return {
    ...review,
    scopes,
    bodyMarkdown: projectConnectedReviewBody(review.bodyMarkdown, grant, headingSlugs),
    // The compatibility read also carries every page summary of the notebook
    // (`pages`). The scopes and the body are cut down to the assignment, so the
    // inventory has to be cut the same way: left whole it names every other
    // area's page, its status, its size and the chat bound to it — the existence
    // the NOT_FOUND answers above exist to hide.
    pages: review.pages?.filter((page) => grant.domainSlugs.includes(page.scope)),
  };
}

/** True when a review still has at least one scope the agent may read. */
export function connectedReviewVisible(
  scopes: Record<string, { status: string; sessionId: string | null }>,
  grant: ConnectedGrant,
): boolean {
  return Object.keys(scopes).some((slug) => grant.domainSlugs.includes(slug));
}