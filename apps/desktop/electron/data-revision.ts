/**
 * The vault's change signal: one number that moves whenever something a
 * dashboard card reads has been written, and one way to hear about it.
 *
 * WHY THIS EXISTS (reported, not imagined): the operator told the companion to
 * log an expense, then looked at the pinned "Recent transactions" card and the
 * expense was not on it. The card's spec was a live query and the engine had
 * always re-run it correctly — but nothing ever ASKED it to run again. A card
 * re-ran on mount and when its own presentation switch was clicked, and never
 * when the rows underneath it changed. The Life log agreed: the capture was
 * posted at 19:59:33, and the card's view file had last been touched at 19:54:42.
 *
 * The signal is drawn from the app's two write doors, which are the two places a
 * change is knowable in the main process without instrumenting every writer in
 * vault-core:
 *
 *  - the MCP door, which is the only way the companion writes rows. Every tool
 *    call it serves funnels through `executeTool` in `map-tools.ts`.
 *  - the IPC door, which is the only way the renderer writes anything. Every
 *    channel it serves is registered in one function in `main.ts`.
 *
 * Both are classified by NAME below, and the two classifications fail in
 * opposite directions on purpose:
 *
 *  - IPC: a fixed list of channels that can write. A channel this list does not
 *    name is assumed to only read. That direction is the safe one here, because
 *    the renderer's re-render itself issues reads — and a read that announced a
 *    change would drive the cards to re-run forever. A missed entry costs a
 *    stale card until the next write, focus, or day change.
 *  - MCP: a fixed list of tools that only read. Anything else is assumed to have
 *    changed something. That direction is safe there because a tool call is
 *    never caused by a card re-running, so there is no loop to fear — and the
 *    cost of the wrong guess is one wasted repaint, against a missed write
 *    being exactly the bug this module exists to fix.
 *
 * This module is deliberately free of Electron imports: it is a counter and two
 * functions, so a test can drive it in plain Node.
 */

export type DataChangeTopic =
  | "decisions"
  | "log"
  | "map"
  | "goals"
  | "pins"
  | "pages"
  | "views"
  | "db"
  | "notes"
  | "reviews"
  | "signals"
  | "metrics"
  | "settings"
  | "agents"
  | "onboarding"
  | "assets"
  | "extensions"
  | "all";

export type DataChangeNotice = {
  revision: number;
  topics: DataChangeTopic[];
  domainSlug?: string | null;
};

let revision = 0;
const listeners = new Set<(revision: number, notice: DataChangeNotice) => void>();

/** How many changes have been noted. Monotonic; only its movement matters. */
export function dataRevision(): number {
  return revision;
}

function normalizeTopics(
  topics: readonly DataChangeTopic[] | undefined,
): DataChangeTopic[] {
  if (topics === undefined || topics.length === 0) return ["all"];
  if (topics.includes("all")) return ["all"];
  return [...new Set(topics)];
}

/**
 * Note that the vault changed, and tell everyone listening.
 *
 * With no topics this keeps the legacy meaning: the whole vault may have
 * changed. A listener that throws is caught rather than propagated: this is
 * called from inside a write's success path, and a broken listener must not be
 * able to turn a posted expense into a failed one.
 */
export function noteDataChanged(
  topics?: readonly DataChangeTopic[],
  domainSlug?: string | null,
): number {
  revision += 1;
  const notice: DataChangeNotice = {
    revision,
    topics: normalizeTopics(topics),
    domainSlug: domainSlug ?? null,
  };
  for (const listener of [...listeners]) {
    try {
      listener(revision, notice);
    } catch {
      // A listener's failure is its own; the write it heard about already landed.
    }
  }
  return revision;
}

/** Listen for changes. Returns the unsubscribe. */
export function onDataChanged(
  listener: (revision: number, notice: DataChangeNotice) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The IPC channels that can change what a dashboard card draws.
 *
 * The rule for membership: if a successful call could move a number, a row, a
 * label, or a board, it belongs here. Reads do not — see the note at the top of
 * this file for why that direction is the one that has to be explicit.
 *
 * `settings:update` is here for a reason that is easy to miss: it carries the
 * finance home currency and the operator's USD→ZAR rate, and those change what
 * every money card on the board says without a single row being written.
 */
export const MUTATING_CHANNELS: ReadonlySet<string> = new Set([
  // the vault itself
  "vault:create",
  // domains
  "domain:create",
  "domain:update",
  "domain:archive",
  "domain:unarchive",
  "domain:delete",
  // the onboarding interview: starting, confirming and declining all move what
  // the dock's first-run cards show, and confirm also unlocks areas, writes
  // doctrine, a table and a note. An unseen card is a stale card here.
  "onboarding:start",
  "onboarding:confirm",
  "onboarding:discard",
  // databases, their schema, their rows, and the adapter sync that writes rows
  "db:create",
  "db:addColumn",
  "db:upsertRow",
  "db:deleteRow",
  "db:fileSave",
  "db:restoreBooks",
  "db:linkAdapter",
  "db:unlinkAdapter",
  "db:sync",
  "db:resolveConflict",
  // ingest: a batch is written when it is accepted, and edited before that
  "ingest:file",
  "ingest:proposeMapping",
  "ingest:editRow",
  "ingest:accept",
  "ingest:reject",
  // pages, their blocks, and the script a page applies
  "page:create",
  "page:update",
  "page:delete",
  "script:apply",
  // the boards themselves
  "pins:set",
  "pins:setLocked",
  // the brief's operator verb (dismiss one item)
  "brief:dismiss",
  // saved view cards
  "view:save",
  "view:delete",
  // doctrine documents and library notes
  "document:save",
  "document:setLocked",
  "document:mediaSave",
  // Define → Images: the picture library and the vision document
  "images:save",
  "images:update",
  "images:delete",
  "images:boardSave",
  // Library: unified asset store (deleting with unlink also clears citing records)
  "assets:save",
  "assets:update",
  "assets:linkArea",
  "assets:delete",
  // Define → Vision board: a generated picture lands in the Library and its
  // image block changes the board.
  "vision:generateImage",
  // Define → Ideal State: the operator's titled documents. Each create, update
  // or delete writes (or removes) a markdown file under notes/ideal-state/.
  "ideal-state:create",
  "ideal-state:update",
  "ideal-state:delete",
  "library:create",
  "library:update",
  "library:delete",
  "library:setLocked",
  // the finance kit and what it reads
  "kit:installFinance",
  "kit:installMentors",
  "kit:setCaptureAccount",
  "kit:reconcileCaptures",
  "fx:refresh",
  "fx:setSource",
  "finance:saveAssumptionSet",
  // Decisions: filing one, amending one, and resolving one all change what is
  // pending. The amendment matters to every other reader too — another window's
  // inbox must redraw the edited proposal rather than the version it last read.
  "decision:create",
  "decision:amend",
  "decision:resolve",
  // A logged manual decision changes History and the manual tab's own list.
  "manualDecision:create",
  // the chain, projects, the roster, the map, goals, reviews, daily notes
  "signalChain:create",
  "signalChain:update",
  "signalChain:delete",
  "projects:create",
  "projects:update",
  "workshop:delegate",
  "workshop:syncRun",
  "workshop:applyReport",
  "agents:hire",
  "agents:update",
  "agents:dismiss",
  "connectedAgents:update",
  "connectedAgents:revoke",
  "connectedAgents:invite",
  "connectedAgents:dropInvite",
  "map:apply",
  "goals:apply",
  "career:apply",
  "review:ensure",
  "review:pageEnsure",
  "review:pageWrite",
  "review:write",
  "review:markDone",
  "review:unlock",
  "review:prepopulate",
  "review:skillWrite",
  // metrics: logging an event writes a row into the area's Metrics database, and
  // defining a metric writes a definition file and may create that database, so
  // both move what the Analytics matrix and the review figures read. Proposing
  // an edit/delete writes a Decision (not the definition): the inbox and the
  // board must redraw to show the new pending card.
  "metrics:logEvent",
  "metrics:define",
  "metrics:installNotebox",
  "metrics:propose",
  "note:write",
  "planning:ensure",
  // settings carry the currency and the FX rate
  "settings:update",
  // vault-installed extensions (cards and themes)
  "extensions:install",
  "extensions:installLocal",
  "extensions:setSettings",
  "extensions:rollback",
  "extensions:remove",
  "extensions:checkUpdates",
]);

/** Whether a successful call on this channel could have changed the data. */
export function channelMayChangeData(channel: string): boolean {
  return MUTATING_CHANNELS.has(channel);
}

/**
 * The MCP tools that only read.
 *
 * These are the discovery and inspection tools, and they are the ones a model
 * calls in bursts — a dozen `list_rows` and `preview_view` calls while it works
 * out what a database holds. Skipping them saves a repaint per call; missing one
 * from this set would only cost a repaint, which is the direction this list is
 * allowed to be wrong in.
 */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "get_state",
  "get_doctrine",
  "get_week",
  "list_goals",
  "list_domains",
  "list_databases",
  "get_database",
  "list_rows",
  "get_row",
  "list_decisions",
  "list_views",
  "get_view",
  "get_dashboard",
  "preview_view",
  "list_documents",
  "get_document",
  "get_doctrine_history",
  "get_about_me_history",
  "list_daily_notes",
  "get_daily_note",
  "get_companion_brief",
  "get_review",
  "list_reviews",
  "get_period_pack",
  "get_review_skill",
  "list_projects",
  "get_project",
  "list_pages",
  "get_page",
  "list_signals",
  "get_signal",
  "list_assets",
  "get_asset",
  "run_script_block",
  "list_phone_drafts",
  "get_theme",
  "validate_theme",
  // Metric definitions and their period comparison (2026-11-26 metrics design),
  // and the review page contract: all reads, so none of them may fire the
  // whole-vault repaint a write does.
  "list_metrics",
  "get_metrics_summary",
  "get_review_template",
  "library_list",
  "library_get",
  "list_library_notes",
  "get_library_note",
  "list_connected_agents",
  // Define wing reads: the Vision board and the Ideal State document index/body.
  "get_vision_board",
  "list_ideal_states",
  "get_ideal_state",
]);

/**
 * Whether a tool call could have changed what a dashboard card draws.
 *
 * Inverted on purpose: a tool this list does not know about is treated as a
 * write, because a wrong guess here costs one repaint, and the other wrong guess
 * is the stale dashboard this module was written to fix.
 */
export function toolMayChangeData(name: string): boolean {
  return !READ_ONLY_TOOLS.has(name);
}

const ALL_TOPICS: readonly DataChangeTopic[] = ["all"];
const DECISIONS_LOG: readonly DataChangeTopic[] = ["decisions", "log"];
const DB_VIEW_METRICS_LOG: readonly DataChangeTopic[] = ["db", "views", "metrics", "log"];
const DOMAIN_TOPICS: readonly DataChangeTopic[] = ["decisions", "views", "metrics", "log"];
const PAGES_LOG: readonly DataChangeTopic[] = ["pages", "log"];
const NOTES_LOG: readonly DataChangeTopic[] = ["notes", "log"];
const REVIEWS_LOG: readonly DataChangeTopic[] = ["reviews", "log"];
const SETTINGS_VIEW_METRICS: readonly DataChangeTopic[] = ["settings", "views", "metrics"];
const MAP_LOG: readonly DataChangeTopic[] = ["map", "log"];
const GOALS_LOG: readonly DataChangeTopic[] = ["goals", "log"];
const METRICS_WRITE: readonly DataChangeTopic[] = ["metrics", "db", "views", "log"];
const AGENTS_LOG: readonly DataChangeTopic[] = ["agents", "log"];

const CHANNEL_TOPICS: Readonly<Record<string, readonly DataChangeTopic[]>> = {
  "vault:create": ALL_TOPICS,

  "domain:create": DOMAIN_TOPICS,
  "domain:update": DOMAIN_TOPICS,
  "domain:archive": DOMAIN_TOPICS,
  "domain:unarchive": DOMAIN_TOPICS,
  "domain:delete": DOMAIN_TOPICS,

  "onboarding:start": ["onboarding"],
  "onboarding:confirm": [
    "onboarding",
    "decisions",
    "db",
    "notes",
    "views",
    "metrics",
    "log",
  ],
  "onboarding:discard": ["onboarding"],

  "db:create": DB_VIEW_METRICS_LOG,
  "db:addColumn": DB_VIEW_METRICS_LOG,
  "db:upsertRow": DB_VIEW_METRICS_LOG,
  "db:deleteRow": DB_VIEW_METRICS_LOG,
  "db:fileSave": DB_VIEW_METRICS_LOG,
  "db:restoreBooks": DB_VIEW_METRICS_LOG,
  "db:linkAdapter": DB_VIEW_METRICS_LOG,
  "db:unlinkAdapter": DB_VIEW_METRICS_LOG,
  "db:sync": DB_VIEW_METRICS_LOG,
  "db:resolveConflict": DB_VIEW_METRICS_LOG,

  "ingest:file": ["db"],
  "ingest:proposeMapping": ["db", "decisions"],
  "ingest:editRow": ["db"],
  "ingest:accept": ["decisions", ...DB_VIEW_METRICS_LOG],
  "ingest:reject": ["db"],

  "page:create": PAGES_LOG,
  "page:update": PAGES_LOG,
  "page:delete": ["pages"],
  "script:apply": PAGES_LOG,

  "pins:set": ["pins"],
  "pins:setLocked": ["pins"],

  "brief:dismiss": ["notes"],

  "view:save": ["views"],
  "view:delete": ["views"],

  "document:save": ["notes"],
  "document:setLocked": ["notes"],
  "document:mediaSave": ["notes", "assets"],

  "images:save": ["assets"],
  "images:update": ["assets"],
  "images:delete": ["assets"],
  "images:boardSave": ["assets"],
  "vision:generateImage": ["assets"],

  "ideal-state:create": ["notes"],
  "ideal-state:update": ["notes"],
  "ideal-state:delete": ["notes"],

  "library:create": ["notes"],
  "library:update": ["notes"],
  "library:delete": ["notes"],
  "library:setLocked": ["notes"],

  "kit:installFinance": ["decisions", "db", "views", "metrics", "pages", "pins", "log"],
  "kit:installMentors": ["decisions", "db", "views", "metrics", "pages", "pins", "log"],
  "kit:setCaptureAccount": SETTINGS_VIEW_METRICS,
  "kit:reconcileCaptures": DB_VIEW_METRICS_LOG,

  "fx:refresh": SETTINGS_VIEW_METRICS,
  "fx:setSource": SETTINGS_VIEW_METRICS,

  "finance:saveAssumptionSet": ["decisions", ...DB_VIEW_METRICS_LOG],

  "decision:create": DECISIONS_LOG,
  "decision:amend": DECISIONS_LOG,
  "decision:resolve": DECISIONS_LOG,

  "manualDecision:create": DECISIONS_LOG,

  "signalChain:create": ["signals"],
  "signalChain:update": ["signals"],
  "signalChain:delete": ["signals"],

  "projects:create": NOTES_LOG,
  "projects:update": NOTES_LOG,
  "workshop:delegate": ["log", "map"],
  "workshop:syncRun": ["log"],
  "workshop:applyReport": ["log", "map"],

  "agents:hire": AGENTS_LOG,
  "agents:update": AGENTS_LOG,
  "agents:dismiss": AGENTS_LOG,

  "connectedAgents:update": ["agents"],
  "connectedAgents:revoke": ["agents"],
  "connectedAgents:invite": ["agents"],
  "connectedAgents:dropInvite": ["agents"],

  "map:apply": MAP_LOG,
  "goals:apply": GOALS_LOG,
  "career:apply": ["decisions", ...DB_VIEW_METRICS_LOG],

  "review:ensure": REVIEWS_LOG,
  "review:pageEnsure": REVIEWS_LOG,
  "review:pageWrite": REVIEWS_LOG,
  "review:write": REVIEWS_LOG,
  "review:markDone": REVIEWS_LOG,
  "review:unlock": REVIEWS_LOG,
  "review:prepopulate": ["reviews"],
  "review:skillWrite": REVIEWS_LOG,

  "metrics:logEvent": METRICS_WRITE,
  "metrics:define": METRICS_WRITE,
  "metrics:installNotebox": METRICS_WRITE,
  "metrics:propose": DECISIONS_LOG,

  "note:write": ["notes"],

  "planning:ensure": ["reviews"],

  "settings:update": SETTINGS_VIEW_METRICS,

  "extensions:install": ["extensions", "pins", "log"],
  "extensions:installLocal": ["extensions", "pins", "log"],
  "extensions:setSettings": ["extensions", "pins", "log"],
  "extensions:rollback": ["extensions", "pins", "log"],
  "extensions:remove": ["extensions", "pins", "log"],
  "extensions:checkUpdates": ["extensions", "pins", "log"],
};

/** Minimal topics a mutating IPC channel can change; unknown -> all. */
export function channelChangeTopics(channel: string): readonly DataChangeTopic[] {
  if (Object.prototype.hasOwnProperty.call(CHANNEL_TOPICS, channel)) {
    return CHANNEL_TOPICS[channel]!;
  }
  return ALL_TOPICS;
}

/**
 * Channels that can change decision records themselves, or change the domains,
 * database schemas or rows that decision display labels resolve against.
 */
const DECISION_LIST_INVALIDATING_CHANNELS: ReadonlySet<string> = new Set([
  "vault:create",
  "domain:create",
  "domain:update",
  "domain:archive",
  "domain:unarchive",
  "domain:delete",
  "onboarding:confirm",
  "db:create",
  "db:addColumn",
  "db:upsertRow",
  "db:deleteRow",
  "db:fileSave",
  "db:restoreBooks",
  "db:linkAdapter",
  "db:unlinkAdapter",
  "db:sync",
  "db:resolveConflict",
  "ingest:accept",
  "kit:installFinance",
  "kit:installMentors",
  "kit:setCaptureAccount",
  "finance:saveAssumptionSet",
  "decision:create",
  "decision:amend",
  "decision:resolve",
  "metrics:logEvent",
  "metrics:define",
  "metrics:installNotebox",
  "metrics:propose",
  "review:skillWrite",
]);

/** Whether a mutating channel can make the cached Decision list stale. */
export function channelInvalidatesDecisionList(channel: string): boolean {
  return DECISION_LIST_INVALIDATING_CHANNELS.has(channel);
}

const MAP_MUTATING_TOOLS = [
  "create_year",
  "delete_year",
  "create_event",
  "update_event",
  "delete_event",
  "set_month_day",
  "set_month_objectives",
  "set_month_notes",
  "create_day_type",
  "update_day_type",
  "delete_day_type",
  "set_default_weekday_type",
  "set_default_weekly_items",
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
  "set_about_me",
] as const;

const DB_MUTATING_TOOLS = [
  "upsert_row",
  "insert_rows",
  "delete_row",
  "create_database",
  "add_column",
  "add_column_option",
  "delete_database",
  "merge_databases",
] as const;

const REVIEW_MUTATING_TOOLS = [
  "write_review",
  "mark_review_done",
  "unlock_review",
  "write_review_skill",
  "write_review_template",
] as const;

const GOAL_MUTATING_TOOLS = ["create_goal", "update_goal", "delete_goal"] as const;
const SIGNAL_MUTATING_TOOLS = ["create_signal", "update_signal"] as const;
const PROJECT_MUTATING_TOOLS = ["create_project", "update_project", "close_project"] as const;
const ASSET_MUTATING_TOOLS = [
  "create_asset",
  "update_asset",
  "link_area",
  "delete_asset",
] as const;
const CAPTURE_MUTATING_TOOLS = [
  "capture_transaction",
  "undo_capture",
  "correct_capture",
] as const;
const VIEW_MUTATING_TOOLS = ["save_view", "arrange_dashboard"] as const;
const THEME_MUTATING_TOOLS = ["write_theme", "store_background_picture"] as const;

const TOOL_TOPICS = new Map<string, readonly DataChangeTopic[]>();

function registerToolTopics(
  names: readonly string[],
  topics: readonly DataChangeTopic[],
): void {
  for (const name of names) TOOL_TOPICS.set(name, topics);
}

registerToolTopics(MAP_MUTATING_TOOLS, MAP_LOG);
registerToolTopics(GOAL_MUTATING_TOOLS, GOALS_LOG);
registerToolTopics(DB_MUTATING_TOOLS, DB_VIEW_METRICS_LOG);
registerToolTopics(CAPTURE_MUTATING_TOOLS, DB_VIEW_METRICS_LOG);
registerToolTopics(REVIEW_MUTATING_TOOLS, REVIEWS_LOG);
registerToolTopics(SIGNAL_MUTATING_TOOLS, ["signals"]);
registerToolTopics(PROJECT_MUTATING_TOOLS, NOTES_LOG);
registerToolTopics(ASSET_MUTATING_TOOLS, ["assets", "log"]);
registerToolTopics(VIEW_MUTATING_TOOLS, ["views"]);
registerToolTopics(THEME_MUTATING_TOOLS, ["settings"]);
registerToolTopics(["create_page"], PAGES_LOG);
registerToolTopics(["update_page"], PAGES_LOG);
registerToolTopics(["apply_script_block"], PAGES_LOG);
registerToolTopics(["create_library_document"], NOTES_LOG);
registerToolTopics(["update_document"], ["notes", "decisions", "log"]);
registerToolTopics(["define_metric"], METRICS_WRITE);
registerToolTopics(["log_metric"], METRICS_WRITE);
registerToolTopics(["propose_onboarding_unlock"], CHANNEL_TOPICS["onboarding:confirm"]!);
registerToolTopics(["set_companion_brief"], ["notes"]);
registerToolTopics(["post_phone_draft", "dismiss_phone_draft"], NOTES_LOG);
registerToolTopics(["delete_signal"], ["signals"]);
registerToolTopics(["archive_chat"], MAP_LOG);

/**
 * Minimal topics an MCP tool can change. Read-only tools change nothing;
 * read-only membership is explicit, so an unknown tool fails safe to `all`.
 */
export function toolChangeTopics(name: string): readonly DataChangeTopic[] {
  if (READ_ONLY_TOOLS.has(name)) return [];
  const topics = TOOL_TOPICS.get(name);
  return topics ?? ALL_TOPICS;
}

/**
 * Whether an MCP tool's return value indicates that a pending Decision was
 * filed. Every decision-filing tool returns `{ decisionId, ... }` (or
 * `{ decisionIds: [...] }`), so inspecting the result guarantees that
 * `NavRail` and `DecisionInboxAutoOpen` hear `"decisions"` immediately even
 * when the tool's static topic list is scoped to its target domain/store.
 */
export function toolResultFiledDecision(result: unknown): boolean {
  if (result === null || typeof result !== "object") return false;
  const rec = result as Record<string, unknown>;
  if (typeof rec.decisionId === "string" && rec.decisionId.length > 0) {
    return true;
  }
  if (Array.isArray(rec.decisionIds) && rec.decisionIds.length > 0) {
    return true;
  }
  return false;
}

const DECISION_LIST_INVALIDATING_TOOLS: ReadonlySet<string> = new Set([
  "propose_onboarding_unlock",
  ...DB_MUTATING_TOOLS,
  ...CAPTURE_MUTATING_TOOLS,
  ...GOAL_MUTATING_TOOLS,
  ...PROJECT_MUTATING_TOOLS,
  "create_day_type",
  "update_day_type",
  "delete_day_type",
  "set_default_weekday_type",
  "set_default_weekly_items",
  "define_metric",
  "log_metric",
  "write_review",
  "write_review_skill",
  "write_review_template",
  "create_library_document",
  "update_document",
  "delete_asset",
  "save_view",
  "arrange_dashboard",
  "create_page",
  "update_page",
  "apply_script_block",
]);

/** Whether an MCP tool call can make the cached Decision list stale. */
export function toolInvalidatesDecisionList(name: string): boolean {
  if (READ_ONLY_TOOLS.has(name)) return false;
  if (DECISION_LIST_INVALIDATING_TOOLS.has(name)) return true;
  // Known mutating tools whose effect is outside the Decision list's inputs.
  if (TOOL_TOPICS.has(name)) return false;
  // Unknown tool: fail safe.
  return true;
}
