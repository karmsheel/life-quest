import {
  applyMapCommand,
  commandForGoalTool,
  commandForTool,
  createDecision,
  GOALS_TOOL_DEFS,
  listDomains,
  loadGoals,
  MAP_TOOL_DEFS,
  openVault,
  resolveWeekForArgs,
  DOCUMENT_TOOL_DEFS,
  executeDocumentTool,
  REVIEW_TOOL_DEFS,
  executeReviewTool,
  METRICS_TOOL_DEFS,
  executeMetricsTool,
  DAILY_NOTE_TOOL_DEFS,
  executeDailyNoteTool,
  COMPANION_BRIEF_TOOL_DEFS,
  executeCompanionBriefTool,
  DEFINE_TOOL_DEFS,
  executeDefineTool,
  ONBOARDING_TOOL_DEFS,
  executeOnboardingTool,
  CAPTURE_TOOL_DEFS,
  executeCaptureTool,
  SCRIPT_TOOL_DEFS,
  executeScriptTool,
  VIEW_TOOL_DEFS,
  executeViewTool,
  PROJECT_TOOL_DEFS,
  ALL_TOOL_DEFS,
  DATABASE_TOOL_DEFS,
  executeDatabaseTool,
  PHONE_TOOL_DEFS,
  executePhoneTool,
  PAGE_TOOL_DEFS,
  executePageTool,
  SIGNAL_TOOL_DEFS,
  executeSignalTool,
  ASSET_TOOL_DEFS,
  executeAssetTool,
  getAsset,
  listAssets,
  type Asset,
  type AssetKind,
  commandForProjectTool,
  executeProjectReadTool,
  isProjectReadTool,
  projectGet,
  projectToolArgumentError,
  listDecisions,
  listSignals,
  libraryGet,
  connectedDecisionVisible,
  connectedGoalVisible,
  isLiveAreaMeta,
  connectedReviewVisible,
  connectedLibraryVisible,
  connectedSignalVisible,
  projectConnectedAsset,
  connectedBoardAllowed,
  connectedWriteDomainsAllowed,
  connectedWriteKind,
  projectConnectedPack,
  projectConnectedProjectRead,
  projectConnectedReview,
  projectConnectedState,
  reviewHeadingSlugs,
  toolAllowed,
  type ConnectedGrant,
  type PeriodPack,
  type ReviewIndexEntry,
  type ReviewRecord,
  type ReviewScopeState,
  type ProjectCommand,
  type GoalsCommand,
  type MapCommand,
  type MapStoreState,
  type MapToolDef,
  type Result,
  type SignalRecord,
  type Actor as VaultActor,
} from "@lifequest/vault-core";
import { noteDataChanged, toolMayChangeData } from "./data-revision.ts";
import { invalidateDecisionList } from "./decision-list-cache.ts";
import { hermesChatWithTools } from "./hermes-proxy.ts";
import { THEME_TOOL_DEFS, executeThemeTool } from "./theme-tools.ts";

const AGENT_ACTOR = { type: "agent", id: "companion", name: "Hermes" } as const;

const SYSTEM = `You are the LifeQuest planner. Use tools to read and change the map and tasks. Recurring tasks are standing records beside the board (create_recurring_task / update_recurring_task / complete_recurring_task / delete_recurring_task); they show on the Dashboard's Today & this week card when due and are not the same thing as a task card. About me is lifestyle context, not a command surface. You may propose updates to Premise, Vision, Purpose, Strategy (How), and library notes with update_document / create_library_document; an agent edit to doctrine always files a pending Decision for operator approval (whether or not the document is locked), so nothing is written until they approve. You cannot lock or unlock documents. Read the Vision board with get_vision_board, and the operator's Ideal State documents with list_ideal_states and get_ideal_state. Goals are vault-wide outcomes in goals.json; Life Map events are single-date deadlines that may link to a Goal.`;

export async function runPlannerLoop(opts: {
  root: string;
  activeSlug: string | null;
  baseUrl: string;
  apiKey: string;
  extraSystem: string;
  messages: { role: string; content: string }[];
  /** KAR-9: who is acting. The companion when no hire is passed. */
  actor?: VaultActor;
}): Promise<Result<{ content: string }>> {
  const actor = opts.actor ?? AGENT_ACTOR;
  // The same composed constant the MCP server registers, so the planner's tool
  // list can never disagree with the server about what exists.
  const openaiTools = [...ALL_TOOL_DEFS, ...THEME_TOOL_DEFS].map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
  const history: unknown[] = [
    { role: "system", content: `${SYSTEM}\n${opts.extraSystem}` },
    ...opts.messages,
  ];
  for (let round = 0; round < 8; round++) {
    const step = await hermesChatWithTools(
      opts.baseUrl,
      opts.apiKey,
      history,
      openaiTools,
    );
    if (!step.ok) return step;
    if (step.value.type === "text") {
      return { ok: true, value: { content: step.value.content } };
    }
    const toolResult = await executeTool(
      opts.root,
      opts.activeSlug,
      step.value.name,
      step.value.args,
      actor,
    );
    history.push(step.value.raw);
    history.push({
      role: "tool",
      tool_call_id: step.value.id,
      content: JSON.stringify(toolResult),
    });
  }
  return { ok: true, value: { content: "Stopped after too many tool calls." } };
}

/**
 * KAR-70: the exact tool messages a grant refusal uses. Same shape as the HTTP
 * auth failures, so a client reads one refusal vocabulary.
 */
const GRANT_MESSAGES = {
  NO_GRANT: "No domain or schedule is assigned",
  FORBIDDEN: "Outside this agent's grant",
  NOT_FOUND: "Not found",
} as const;

function grantRefusal(code: keyof typeof GRANT_MESSAGES): unknown {
  return { error: { code, message: GRANT_MESSAGES[code] } };
}

/**
 * One tool call, as the door serves it.
 *
 * This is the wrapper every caller uses, and it is thin on purpose: the call it
 * makes is what it always was, and the one thing it adds is the vault's change
 * notice. It is here — at the door, not inside any tool — because this is the
 * only place the companion's writes are knowable in one line: the door serves
 * every tool through this function (see `pairing-door.ts`), so "the agent logged
 * an expense" and "the dashboard repaints" can never be wired up separately and
 * drift apart.
 *
 * A tool the notice list calls a read writes nothing, and announcing it anyway
 * would only repaint the cards an extra time; a tool the list does not know is
 * announced whether or not it wrote, because a wasted repaint is cheap and a
 * dashboard that misses a write is the bug this exists to fix.
 */
export async function executeTool(
  root: string,
  activeSlug: string | null,
  name: string,
  args: unknown,
  actor: VaultActor = AGENT_ACTOR,
  grant?: ConnectedGrant,
): Promise<unknown> {
  const result = await executeToolInner(root, activeSlug, name, args, actor, grant);
  if (toolMayChangeData(name)) {
    // The tool door writes rows, documents and Decisions without passing the
    // IPC registrar, so its writes invalidate the inbox's cached list here.
    // Coarse on purpose: a tool this classification does not name may have
    // written anything, and one wasted re-read is cheaper than a card that
    // never appears.
    invalidateDecisionList();
    noteDataChanged();
    // And the same write moved the vault's changed-on-disk baseline: without
    // this, the focus check reads the task the companion just ticked as an
    // outside edit and asks the operator to reload a vault already on screen.
    await moveVaultBaseline();
  }
  return result;
}

/**
 * Move the changed-on-disk baseline past a write this door just made.
 *
 * The stat-and-digest work lives in `vault-service`, which already imports this
 * module for the planner loop — so importing it back at module scope would be a
 * cycle. Loaded on first write instead, and never after that.
 *
 * A baseline that cannot move is not allowed to fail the write that caused it:
 * the cost of a missed move is one unnecessary prompt, and the write is already
 * on disk.
 */
let baselineMover: Promise<typeof import("./vault-service.ts")> | null = null;
async function moveVaultBaseline(): Promise<void> {
  try {
    baselineMover ??= import("./vault-service.ts");
    const { rebaselineVaultFiles } = await baselineMover;
    // Queued inside the vault service, so it lands after this write and the
    // focus check that follows it; nothing here reads the result.
    rebaselineVaultFiles();
  } catch {
    // A vault mid-close, or a module load that failed: the next focus check
    // may prompt once. That is cheaper than failing a write that succeeded.
  }
}

/**
 * The `get_week` answer for one call. The arguments are model-supplied, so a
 * year or monday the caller got wrong must come back as the door's own error
 * envelope. Casting them straight into `resolveWeek` used to throw on a year
 * the store does not hold (`resolveWeek` is strict because the renderer checks
 * first); `resolveWeekForArgs` answers MALFORMED for a bad shape and NOT_FOUND
 * for an absent year instead.
 */
function weekAnswer(map: MapStoreState, rec: Record<string, unknown>): unknown {
  const week = resolveWeekForArgs(map, rec.year, rec.monday);
  return week.ok
    ? { week: week.value }
    : { error: { code: week.error.code, message: week.error.message } };
}

async function executeToolInner(
  root: string,
  activeSlug: string | null,
  name: string,
  args: unknown,
  /** KAR-9: the acting vault actor. Defaults to the companion. */
  actor: VaultActor = AGENT_ACTOR,
  /**
   * KAR-70: the connected agent's grant. Present only for a paired agent: it
   * decides what the call may read, and it names the actor. Absent for the
   * companion, which keeps the desktop lens.
   */
  grant?: ConnectedGrant,
): Promise<unknown> {
  const rec =
    args !== null && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (grant) {
    // The gate runs before anything else, so a refused call never reaches a tool
    // that could write or file a Decision.
    const verdict = toolAllowed(name, grant);
    if (verdict !== "allow") return grantRefusal(verdict);
    // A write is checked against the domains its arguments name, and that check
    // also runs before the tool body: a refused write files no Decision and
    // applies no command.
    if (connectedWriteKind(name) !== null) {
      const refused = await connectedWriteRefusal(root, name, rec, grant);
      if (refused) return refused;
    }
    // A connected agent acts as itself. `activeSlug` is the operator's open
    // window, not a permission, and is ignored for every decision below.
    return executeConnectedTool(root, name, rec, {
      grant,
      actor: { type: "agent", id: grant.agentId, name: grant.name },
    });
  }
  // Theme tools are app-profile state, not vault state, so they dispatch before
  // the vault is opened: a theme may be inspected even when no vault is. The
  // root still rides along because one of them copies a vault picture into the
  // profile — the tool refuses on its own when there is no vault.
  if (THEME_TOOL_DEFS.some((t) => t.name === name)) {
    return executeThemeTool(name, rec, root);
  }

  const snap = await openVault(root);
  if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };

  if (DOCUMENT_TOOL_DEFS.some((t) => t.name === name)) {
    return executeDocumentTool(root, actor, name, rec);
  }

  // get_review, list_reviews, write_review, mark_review_done, unlock_review, get_period_pack
  if (REVIEW_TOOL_DEFS.some((t) => t.name === name)) {
    return executeReviewTool(root, actor, name, rec);
  }

  // define_metric, log_metric, list_metrics, get_metrics_summary — metric
  // definitions and dated events. Creating a definition or logging an event
  // applies at once; the two reads run through the same view engine the review
  // figures use, so the tool door cannot produce a second opinion about a
  // number.
  if (METRICS_TOOL_DEFS.some((t) => t.name === name)) {
    return executeMetricsTool(root, actor, name, rec);
  }

  // list_daily_notes, get_daily_note — the operator's journal, read-only. A
  // daily note is vault-level, not domain-scoped, so no grant can contain it:
  // connected agents are refused by name in `toolAllowed` and never reach here.
  if (DAILY_NOTE_TOOL_DEFS.some((t) => t.name === name)) {
    return executeDailyNoteTool(root, actor, name, rec);
  }

  // capture_transaction, undo_capture, correct_capture
  if (CAPTURE_TOOL_DEFS.some((t) => t.name === name)) {
    return executeCaptureTool(root, actor, name, rec);
  }

  // list_phone_drafts, post_phone_draft, dismiss_phone_draft. The phone's
  // queue is companion-only; a connected agent is refused by name in
  // `toolAllowed` and never reaches this branch.
  if (PHONE_TOOL_DEFS.some((t) => t.name === name)) {
    return executePhoneTool(root, actor, name, rec);
  }

  // apply_script_block, run_script_block
  if (SCRIPT_TOOL_DEFS.some((t) => t.name === name)) {
    return executeScriptTool(root, actor, name, rec);
  }

  // list_views, get_dashboard, preview_view, propose_view, arrange_dashboard
  if (VIEW_TOOL_DEFS.some((t) => t.name === name)) {
    return executeViewTool(root, actor, name, rec);
  }

  // list_databases, get_database, list_rows, get_row, and the write tools —
  // create_database and insert_rows apply at once, while an upsert_row with an
  // id, delete_row, add_column, add_column_option, delete_database and
  // merge_databases file a Decision — plus the read-only list_decisions. The
  // actor is passed in from executeTool and is never read from args.
  if (DATABASE_TOOL_DEFS.some((t) => t.name === name)) {
    return executeDatabaseTool(root, actor, name, rec);
  }

  // list_pages, get_page, create_page, update_page — the operator's page studio.
  // Creates and updates apply directly so the companion can build live canvases
  // and sandboxed HTML artifacts on the fly and name them in chat.
  if (PAGE_TOOL_DEFS.some((t) => t.name === name)) {
    return executePageTool(root, actor, name, rec);
  }

  // list_signals, get_signal, create_signal, update_signal — Notebox. A
  // capture or a triage change applies at once, exactly like a task write: a
  // signal is a note, not a document change, and the chain is where the
  // companion files what it noticed and works the inbox.
  if (SIGNAL_TOOL_DEFS.some((t) => t.name === name)) {
    return executeSignalTool(root, actor, name, rec);
  }

  // list_assets, get_asset, create_asset, update_asset, link_area, delete_asset
  // — the Library. Five apply at once and the delete files a Decision, all
  // through the same store the Library page writes, so the tool door cannot
  // produce a second opinion about what the vault holds.
  if (ASSET_TOOL_DEFS.some((t) => t.name === name)) {
    return executeAssetTool(root, actor, name, rec);
  }

  // get_companion_brief, set_companion_brief — the companion brief. The write
  // tool is companion-only, and `setCompanionBrief` enforces that itself; a
  // connected agent is refused both tools by name in `toolAllowed` (the record
  // belongs to the studio, not to any one domain). Dismissal is intentionally
  // absent: it is the operator's verb and travels over IPC, not the tool door.
  if (COMPANION_BRIEF_TOOL_DEFS.some((t) => t.name === name)) {
    return executeCompanionBriefTool(root, actor, name, rec);
  }

  // get_vision_board, list_ideal_states, get_ideal_state — the Define wing's
  // reads. They are companion-only: the grant gate (`toolAllowed`) refuses a
  // connected agent before this point because neither the Vision board nor
  // Ideal State is scoped to a domain grant.
  if (DEFINE_TOOL_DEFS.some((t) => t.name === name)) {
    return executeDefineTool(root, actor, name, rec);
  }

  // propose_onboarding_unlock — the interview's one confirmation card. The tool
  // writes `.lifequest/onboarding-proposal.json` and nothing else; the card is
  // the consent, and the operator's Confirm is what unlocks, drafts and writes
  // through the IPC verbs. It is companion-only (the grant gate refuses it
  // before this point) because the areas it may open are not any one hire's.
  // The `executeTool` wrapper above already announces the write, so the dock's
  // confirmation card appears on the operator's open window without a reload.
  if (ONBOARDING_TOOL_DEFS.some((t) => t.name === name)) {
    return executeOnboardingTool(root, actor, name, rec);
  }

  // list_projects, get_project — direct reads of the operator's projects and the
  // work collated around them. Project writes are Decision-gated below.
  if (isProjectReadTool(name)) {
    return executeProjectReadTool(root, name, rec);
  }

  if (name === "get_state") return { state: snap.value.map };
  if (name === "get_doctrine") {
    const requested = rec.domainSlug as string | undefined;
    const live = snap.value.domains.filter((d) => isLiveAreaMeta(d.meta));
    if (requested) {
      const domain = live.find((d) => d.slug === requested);
      if (!domain) return { error: { code: "NOT_FOUND", message: "Domain not found" } };
      return {
        slug: domain.slug,
        name: domain.meta.name,
        why: domain.documents.why,
        what: domain.documents.what,
        how: domain.documents.how,
        premise: domain.documents.premise,
      };
    }
    if (activeSlug) {
      const domain = live.find((d) => d.slug === activeSlug);
      if (!domain) return { error: { code: "NOT_FOUND", message: "Domain not found" } };
      return {
        slug: domain.slug,
        name: domain.meta.name,
        why: domain.documents.why,
        what: domain.documents.what,
        how: domain.documents.how,
        premise: domain.documents.premise,
      };
    }
    return {
      domains: live.map((domain) => ({
        slug: domain.slug,
        name: domain.meta.name,
        why: domain.documents.why,
        what: domain.documents.what,
        how: domain.documents.how,
        premise: domain.documents.premise,
      })),
    };
  }
  if (name === "get_week") {
    if (!snap.value.map) {
      return { error: { code: "NOT_FOUND", message: snap.value.mapError } };
    }
    return weekAnswer(snap.value.map, rec);
  }
  if (name === "list_goals") return { goals: snap.value.goals, goalsError: snap.value.goalsError };
  const projectArgError = projectToolArgumentError(name, rec);
  if (projectArgError) return { error: { code: "MALFORMED", message: projectArgError } };
  const projectCmd = commandForProjectTool(name, rec);
  if (projectCmd) {
    // KAR-7: agent project create and close wait for approval. File a pending
    // Decision; the markdown file is written only on approve.
    return proposeProjectDecision(root, projectCmd, actor);
  }
  const goalCmd = commandForGoalTool(name, rec);
  if (goalCmd) {
    // Agent goal writes wait for approval: file a pending Decision, do not touch goals.json.
    return proposeGoalDecision(root, goalCmd, actor);
  }
  const command = commandForTool(name, rec) as MapCommand | null;
  if (!command) return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
  if (DAY_TEMPLATE_TOOLS.has(name)) {
    // Agent Architecture day-template writes wait for approval too.
    return proposeDayTemplateDecision(root, command, actor);
  }
  // Every other map tool (tasks, the live week, years, events, month cells) applies now.
  // KAR-9: the map actor stays the string, but the life-log line records the
  // named vault actor that ran it.
  const applied = await applyMapCommand(root, command, "agent", undefined, actor);
  if (!applied.ok) {
    const [code, ...rest] = applied.error.split(": ");
    return { error: { code, message: rest.join(": ") } };
  }
  return { state: applied.value };
}

/**
 * KAR-70: one call from a connected agent.
 *
 * Two shapes of rule, applied in this order:
 *
 *  - A single-record read whose `domainSlug` argument is outside the grant
 *    answers NOT_FOUND without the tool running. This is what makes an
 *    unassigned domain indistinguishable from one that does not exist.
 *  - A list tool runs and then has rows outside the grant dropped, because a
 *    list is defined by its scope rather than by one record.
 *
 * `activeSlug` is deliberately absent: the desktop lens is the operator's open
 * window, and a connected agent's window is its own grant. Passing it here
 * would let whatever domain the operator happens to be looking at decide what a
 * remote agent can read.
 */
async function executeConnectedTool(
  root: string,
  name: string,
  rec: Record<string, unknown>,
  ctx: { grant: ConnectedGrant; actor: VaultActor },
): Promise<unknown> {
  const { grant, actor } = ctx;
  const granted = (slug: unknown): boolean =>
    typeof slug === "string" && grant.domainSlugs.includes(slug);

  // ── single-record reads: refuse before the tool runs ──────────────────────
  if (name === "get_doctrine") {
    const requested = rec.domainSlug;
    if (requested !== undefined && requested !== null && !granted(requested)) {
      return grantRefusal("NOT_FOUND");
    }
    const snap = await openVault(root);
    if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
    const live = snap.value.domains.filter((d) => isLiveAreaMeta(d.meta));
    const pick = (d: (typeof live)[number]) => ({
      slug: d.slug,
      name: d.meta.name,
      why: d.documents.why,
      what: d.documents.what,
      how: d.documents.how,
      premise: d.documents.premise,
    });
    if (requested !== undefined && requested !== null) {
      const domain = live.find((d) => d.slug === requested);
      if (!domain) return grantRefusal("NOT_FOUND");
      return pick(domain);
    }
    // No domain named: the granted domains are the whole answer.
    return { domains: live.filter((d) => granted(d.slug)).map(pick) };
  }

  if (
    name === "get_database" ||
    name === "list_rows" ||
    name === "get_row" ||
    name === "get_page" ||
    name === "run_script_block"
  ) {
    if (!granted(rec.domainSlug)) return grantRefusal("NOT_FOUND");
  }

  // A list scoped to one domain is still a read of that domain: an ungranted
  // domain answers as missing rather than as a successful empty list, which
  // would confirm the domain exists.
  if (
    (name === "list_databases" ||
      name === "list_pages" ||
      name === "list_projects" ||
      name === "list_signals" ||
      name === "list_metrics") &&
    rec.domainSlug !== undefined &&
    rec.domainSlug !== null
  ) {
    if (!granted(rec.domainSlug)) return grantRefusal("NOT_FOUND");
  }

  if (name === "get_document") {
    const id = rec.id;
    if (typeof id === "string" && id.length > 0) {
      const lib = await libraryGet(root, id);
      // A miss and an ungranted note are the same answer. Passing the engine's
      // "Document not found" through would tell the agent which of the two it
      // hit, and that difference is the whole point of the shape.
      if (!lib.ok) return grantRefusal("NOT_FOUND");
      if (!connectedLibraryVisible(lib.value.domainSlugs, grant)) {
        return grantRefusal("NOT_FOUND");
      }
    } else if (rec.domainSlug !== undefined && rec.domainSlug !== null) {
      if (!granted(rec.domainSlug)) return grantRefusal("NOT_FOUND");
    }
  }

  if (name === "get_project") {
    const result = await executeProjectReadTool(root, name, rec);
    // A project the grant does not cover and a project that does not exist are
    // the same answer, as they are for every other single-record read here. The
    // engine's own "Project not found" string is not distinguishable from an
    // out-of-grant project, so a miss is answered in the grant's own words.
    if (isGrantError(result)) {
      const code = (result as { error?: { code?: string } }).error?.code;
      return code === "NOT_FOUND" ? grantRefusal("NOT_FOUND") : result;
    }
    const projected = projectConnectedProjectRead(result as Record<string, unknown>, grant);
    return projected ?? grantRefusal("NOT_FOUND");
  }

  if (name === "get_signal") {
    const result = await executeSignalTool(root, actor, name, rec);
    if (isGrantError(result)) {
      const code = (result as { error?: { code?: string } }).error?.code;
      return code === "NOT_FOUND" ? grantRefusal("NOT_FOUND") : result;
    }
    const signal = (result as { signal?: SignalRecord }).signal;
    return signal && connectedSignalVisible(signal, grant)
      ? { signal }
      : grantRefusal("NOT_FOUND");
  }

  // The Library. An asset is visible only from an assigned area, and the record
  // the agent gets names only the areas it may see: the same projection every
  // other read here makes, so a caption cannot leak what the grant excludes.
  if (name === "list_assets") {
    const listed = await listAssets(root, {
      ...(typeof rec.kind === "string" ? { kind: rec.kind as AssetKind } : {}),
      ...(typeof rec.areaSlug === "string" ? { areaSlug: rec.areaSlug } : {}),
      ...(typeof rec.tag === "string" ? { tag: rec.tag } : {}),
      limit:
        typeof rec.limit === "number" && Number.isInteger(rec.limit) && rec.limit > 0
          ? Math.min(rec.limit, 500)
          : 100,
    });
    if (!listed.ok) return { error: { code: "FAILED", message: listed.error } };
    return {
      assets: listed.value
        .map((asset) => projectConnectedAsset(asset, grant))
        .filter((asset): asset is Record<string, unknown> => asset !== null),
    };
  }
  if (name === "get_asset") {
    const id = typeof rec.id === "string" ? rec.id : "";
    const found = id ? await getAsset(root, id) : null;
    if (!found || !found.ok) return grantRefusal("NOT_FOUND");
    const projected = projectConnectedAsset(found.value, grant);
    return projected ? { asset: projected } : grantRefusal("NOT_FOUND");
  }

  // The Library's writes. `list_assets` and `get_asset` answered above with the
  // area projection; these four run the same store the Library page writes. The
  // per-call gate has already judged the asset and the areas named, and
  // `delete_asset` files a Decision for an agent actor.
  //
  // Two things the store itself cannot know: de-duplication must stay inside
  // the grant (an identical file filed under another area becomes a new asset,
  // not that area's record), and the answer is projected like every other read
  // so a shared asset's other areas and tags never ride back to the hire.
  if (
    name === "create_asset" ||
    name === "update_asset" ||
    name === "link_area" ||
    name === "delete_asset"
  ) {
    const result = await executeAssetTool(root, actor, name, rec, {
      dedupeWithin: grant.domainSlugs,
    });
    const written = (result as { asset?: unknown }).asset;
    if (written && typeof written === "object") {
      const projected = projectConnectedAsset(written as Asset, grant);
      if (!projected) return grantRefusal("FORBIDDEN");
      return { ...(result as Record<string, unknown>), asset: projected };
    }
    return result;
  }

  if (name === "get_review" || name === "list_reviews") {
    const result = await executeReviewTool(root, actor, name, rec);
    // Before the generic grant-error check, because the engine's own NOT_FOUND
    // is error-shaped too and would pass straight through. The engine says
    // "Review file not found" for a period with no review and succeeds for a
    // period whose scopes are all outside the grant; passing that payload
    // through would tell the agent which of the two it hit, so a missing file is
    // answered in the grant's own words instead.
    const missed = (result as { error?: { code?: string } }).error;
    if (missed?.code === "NOT_FOUND") return grantRefusal("NOT_FOUND");
    if (isGrantError(result)) return result;
    const headings = await reviewHeadingMap(root);
    if (name === "get_review") {
      const review = (result as { review: ReviewRecord }).review;
      if (!connectedReviewVisible(review.scopes, grant)) return grantRefusal("NOT_FOUND");
      // A scoped read names the page it wants; a page outside the grant answers
      // NOT_FOUND exactly like a missing one, so the agent cannot map the review.
      const scope = typeof rec.scope === "string" ? rec.scope : null;
      if (scope !== null && !granted(scope)) return grantRefusal("NOT_FOUND");
      const projected = projectConnectedReview(review, grant, headings);
      if (scope === null) return { review: projected };
      const page = (result as { page?: unknown }).page;
      if (page === undefined) return grantRefusal("NOT_FOUND");
      return { review: projected, page };
    }
    const { reviews } = result as { reviews: ReviewIndexEntry[] };
    return {
      // An entry with no granted scope is dropped rather than returned empty:
      // an entry is the fact that a period was reviewed at all.
      reviews: reviews
        .filter((entry) => connectedReviewVisible(entry.scopes, grant))
        .map((entry) => {
          const scopes = pickGrantedScopes(entry.scopes, grant);
          // `pageCount` and `doneCount` count the whole notebook, `overall`
          // included. Recomputed from the picked scopes so the counts describe
          // the same pages the agent is shown instead of tallying the pages it
          // may not read.
          return {
            ...entry,
            scopes,
            pageCount: Object.keys(scopes).length,
            doneCount: Object.values(scopes).filter((state) => state.status === "done")
              .length,
          };
        }),
    };
  }

  // mark_review_done returns the whole review it just marked, and that file
  // carries the `overall` preamble and every domain's section. The write was
  // already checked against the assigned scope; the response still has to be
  // cut down to the same slice get_review would have returned.
  if (name === "mark_review_done") {
    const marked = await executeReviewTool(root, actor, name, rec);
    const review = (marked as { review?: ReviewRecord }).review;
    if (!review) return grantRefusal("NOT_FOUND");
    if (!connectedReviewVisible(review.scopes, grant)) return grantRefusal("NOT_FOUND");
    const headings = await reviewHeadingMap(root);
    return { review: projectConnectedReview(review, grant, headings) };
  }

  // A period pack is the domain slice or nothing. `overall` spans every domain
  // and so has no slice a connected agent could be given.
  if (name === "get_period_pack") {
    const scope = typeof rec.scope === "string" ? rec.scope : "overall";
    if (!granted(scope)) return grantRefusal("FORBIDDEN");
    const result = await executeReviewTool(root, actor, name, rec);
    if (!isGrantError(result)) {
      const pack = (result as { pack: PeriodPack }).pack;
      return { pack: projectConnectedPack(pack, grant) };
    }
    return result;
  }

  // ── dashboard views: a view belongs to a domain, a board *is* a domain ────
  //
  // Fort-Knox AGENT-01: these three were the hole in the gate. They are granted
  // by name, but their domain argument was never read here, so they fell
  // through to the blind VIEW dispatch and a one-domain read grant could read
  // another domain's rows, saved-card inventory, board and page ids. A read of
  // an unassigned domain answers NOT_FOUND, the same answer as a missing one;
  // the Overview board is a real board the agent knows exists, so it answers
  // FORBIDDEN instead — `connectedBoardAllowed` makes that judgement once.
  if (name === "preview_view" || name === "list_views") {
    if (!granted(rec.domainSlug)) return grantRefusal("NOT_FOUND");
    if (name === "list_views") return executeViewTool(root, actor, name, rec);
    // `preview_view`'s board argument is only a lock advisory. A named board
    // must be in the grant; an absent one means the Overview board, whose lock
    // state is not the agent's to read, so the advisory is dropped instead of
    // answered. The query itself was already scoped by `domainSlug`.
    const board = rec.boardSlug as string | null | undefined;
    const overview = board === undefined || board === null || board === "null";
    if (!overview && !connectedBoardAllowed(board, grant)) return grantRefusal("NOT_FOUND");
    const previewed = await executeViewTool(root, actor, name, rec);
    return overview ? withoutBoardAdvisory(previewed) : previewed;
  }

  if (name === "get_dashboard") {
    const board = rec.domainSlug as string | null | undefined;
    if (!connectedBoardAllowed(board, grant)) {
      // A named-but-unassigned board must not confirm that board exists.
      return board === undefined || board === null || board === "null"
        ? grantRefusal("FORBIDDEN")
        : grantRefusal("NOT_FOUND");
    }
    return executeViewTool(root, actor, name, rec);
  }

  // ── list reads: run, then drop what the grant does not cover ─────────────
  if (name === "list_databases") {
    const result = await executeDatabaseTool(root, actor, name, rec);
    if (isGrantError(result)) return result;
    const { kits, databases } = result as {
      kits: Array<{ domainSlug: string }>;
      databases: Array<{ domainSlug: string }>;
    };
    return {
      kits: kits.filter((k) => granted(k.domainSlug)),
      databases: databases.filter((d) => granted(d.domainSlug)),
    };
  }

  if (name === "list_documents") {
    const result = await executeDocumentTool(root, actor, name, rec);
    if (isGrantError(result)) return result;
    const { records } = result as {
      records: Array<Record<string, unknown>>;
    };
    return {
      records: records.filter((record) =>
        record.type === "doctrine"
          ? granted(record.domainSlug)
          : connectedLibraryVisible((record.domainSlugs as string[]) ?? [], grant),
      ),
    };
  }

  if (name === "list_projects") {
    const result = await executeProjectReadTool(root, name, rec);
    if (isGrantError(result)) return result;
    const { projects } = result as { projects: Array<Record<string, unknown>> };
    // A project with no domain stays with the companion, and a list is defined
    // by its scope: the rows outside the assignment are dropped, not refused.
    const visible = projects.filter(
      (project) => typeof project.domainSlug === "string" && granted(project.domainSlug),
    );
    return { projects: visible, total: visible.length };
  }

  if (name === "list_pages" || name === "get_page") {
    // `get_page`'s domain was checked above, before the tool ran: a page in a
    // domain the grant does not cover is `NOT_FOUND`, never "no such page".
    const result = await executePageTool(root, actor, name, rec);
    if (isGrantError(result)) return result;
    if (name === "get_page") return result;
    const { pages } = result as { pages: Array<{ domainSlug: string }> };
    const visible = pages.filter((entry) => granted(entry.domainSlug));
    return { pages: visible, total: visible.length };
  }

  // The page writes: the write gate has already judged the named area, and
  // `executePageTool` checks it is live and applies at once, exactly as it does
  // for the companion. Without this branch both tools were advertised and
  // allowed by the grant only to fall through to "Unknown tool".
  if (name === "create_page" || name === "update_page") {
    return executePageTool(root, actor, name, rec);
  }

  if (name === "list_signals") {
    const result = await executeSignalTool(root, actor, name, rec);
    if (isGrantError(result)) return result;
    const listed = result as {
      signals: SignalRecord[];
      total: number;
      skipped?: number;
    };
    const visible = listed.signals.filter((signal) => connectedSignalVisible(signal, grant));
    // `total` is the filtered count, not the companion's: the agent's chain is
    // the assigned domains' slice, and the unfiltered number would count
    // signals it may not read. `skipped` stays the reader's own malformed-file
    // count, which names no record.
    return { signals: visible, total: visible.length, skipped: listed.skipped ?? 0 };
  }

  if (name === "list_goals") {
    const snap = await openVault(root);
    if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
    return {
      goals: snap.value.goals.filter((g) => connectedGoalVisible(g, grant)),
      goalsError: snap.value.goalsError,
    };
  }

  // ── metrics: a definition belongs to one area, so it is visible only when
  // that area is in the grant. The ungranted-area case was refused above when
  // the call named a domain; an all-areas listing is filtered here, problems
  // included — a problem's file path names its area, so a malformed file in an
  // ungranted area must not leak the slug.
  if (name === "list_metrics") {
    const result = await executeMetricsTool(root, actor, name, rec);
    if (isGrantError(result)) return result;
    const listed = result as {
      metrics: Array<{ domainSlug: string }>;
      problems: Array<{ file?: string }>;
    };
    const visible = listed.metrics.filter((metric) => granted(metric.domainSlug));
    const problems = listed.problems.filter((problem) => {
      const match = /^domains\/([^/]+)\//.exec(problem.file ?? "");
      return match ? granted(match[1]) : false;
    });
    return { metrics: visible, problems };
  }

  if (name === "get_metrics_summary") {
    // A summary is a read of one area's metric values, so an ungranted area is
    // NOT_FOUND exactly like a missing one.
    if (!granted(rec.domainSlug)) return grantRefusal("NOT_FOUND");
    // A signals definition may say `signalScope: "vault"` — the default, and
    // what the six shipped Notebox metrics use — which counts every area's
    // captures. The grant covers this area only, so the summary is confined to
    // it and reports the scope it actually measured. Set here, by the door, and
    // never read from `rec`: it is a boundary, not a preference the model picks.
    return executeMetricsTool(root, actor, name, rec, { areaScopedSignals: true });
  }

  // The live week belongs to no domain, so the Schedule gate has already
  // settled it and there is nothing further to check per call. Same payload as
  // the companion's, resolved from the same store.
  if (name === "get_week") {
    const snap = await openVault(root);
    if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
    if (!snap.value.map) {
      return { error: { code: "NOT_FOUND", message: snap.value.mapError } };
    }
    return weekAnswer(snap.value.map, rec);
  }

  if (name === "get_state") {
    const snap = await openVault(root);
    if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
    if (!snap.value.map) {
      return { error: { code: "NOT_FOUND", message: snap.value.mapError } };
    }
    return { state: projectConnectedState(snap.value.map, grant) };
  }

  if (name === "list_decisions") {
    // listDecisions is read here rather than through executeDatabaseTool because
    // the tool's own result carries no domainSlugs, and a Decision is filtered by
    // its domain list.
    const listed = await listDecisions(root);
    if (!listed.ok) return { error: { code: "FAILED", message: listed.error } };
    let items = listed.value.filter((d) => connectedDecisionVisible(d, grant));
    if (typeof rec.status === "string") {
      items = items.filter((d) => d.status === rec.status);
    }
    const limit = typeof rec.limit === "number" && rec.limit >= 1 && rec.limit <= 100 ? rec.limit : 20;
    const ordered = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      decisions: ordered.slice(0, limit).map((d) => ({
        id: d.id,
        status: d.status,
        proposedTitle: d.proposedTitle,
        createdAt: d.createdAt,
        reason: d.reason,
        // The operator may have corrected the proposal before answering it; a
        // proposer that cannot see that would re-file the version already fixed.
        amended: d.amendedAt !== null,
      })),
    };
  }

  // Everything the grant allows but this task does not project: the database and
  // document tools whose records are already inside the grant.
  if (DATABASE_TOOL_DEFS.some((t) => t.name === name)) {
    return executeDatabaseTool(root, actor, name, rec);
  }
  if (DOCUMENT_TOOL_DEFS.some((t) => t.name === name)) {
    return executeDocumentTool(root, actor, name, rec);
  }
  if (REVIEW_TOOL_DEFS.some((t) => t.name === name)) {
    return executeReviewTool(root, actor, name, rec);
  }
  if (SCRIPT_TOOL_DEFS.some((t) => t.name === name)) {
    return executeScriptTool(root, actor, name, rec);
  }
  if (VIEW_TOOL_DEFS.some((t) => t.name === name)) {
    return executeViewTool(root, actor, name, rec);
  }
  if (METRICS_TOOL_DEFS.some((t) => t.name === name)) {
    return executeMetricsTool(root, actor, name, rec);
  }

  // ── writes, already past the grant's domain check ─────────────────────────
  //
  // From here the call behaves exactly as the companion's would, with the
  // roster agent as the actor. The only difference is where it got here: a
  // write whose domain is outside the assignment never arrives.

  // Capture, undo, and correct apply at once, as they do for the companion.
  if (CAPTURE_TOOL_DEFS.some((t) => t.name === name)) {
    return executeCaptureTool(root, actor, name, rec);
  }

  // A Life-Chain capture and a triage change apply at once, as they do for the
  // companion: a capture adds data and a triage edit works the operator's own
  // inbox, and neither is doctrine. Both signals' domains were checked before
  // this point, so a write outside the grant never arrives.
  if (name === "create_signal" || name === "update_signal") {
    return executeSignalTool(root, actor, name, rec);
  }

  // A goal or project write files a Decision and does not touch goals.json or
  // the project file, exactly as the companion's does.
  const connectedProjectArgError = projectToolArgumentError(name, rec);
  if (connectedProjectArgError) {
    return { error: { code: "MALFORMED", message: connectedProjectArgError } };
  }
  const connectedProjectCmd = commandForProjectTool(name, rec);
  if (connectedProjectCmd) {
    return proposeProjectDecision(root, connectedProjectCmd, actor);
  }
  const connectedGoalCmd = commandForGoalTool(name, rec);
  if (connectedGoalCmd) {
    return proposeGoalDecision(root, connectedGoalCmd, actor);
  }

  // The day-template writes shape the Architecture rather than posting to the
  // week, so they wait for approval exactly as the companion's do. The gate has
  // already required both Schedule and Write for them.
  if (DAY_TEMPLATE_TOOLS.has(name)) {
    const templateCommand = commandForTool(name, rec) as MapCommand | null;
    if (templateCommand) return proposeDayTemplateDecision(root, templateCommand, actor);
  }

  // Everything else the grant allows applies now, matching the companion: task
  // writes, live-week edits, and events. From here the roster agent is the actor
  // and the only thing that got the call this far was the grant above.
  const connectedCommand = commandForTool(name, rec) as MapCommand | null;
  if (connectedCommand) {
    const applied = await applyMapCommand(root, connectedCommand, "agent", undefined, actor);
    if (!applied.ok) {
      const [code, ...rest] = applied.error.split(": ");
      return { error: { code, message: rest.join(": ") } };
    }
    // The applied store is the whole map — About me, the day-type catalogue,
    // every domain's events. Returning it would undo every read projection on
    // the way out of a write, so a connected agent's write answers with the same
    // filtered shape its `get_state` gives.
    return { state: projectConnectedState(applied.value, grant) };
  }

  return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
}

/** The review body headings are domain names, so the name to slug map is needed. */
async function reviewHeadingMap(root: string): Promise<Map<string, string>> {
  const listed = await listDomains(root);
  return reviewHeadingSlugs(listed.ok ? listed.value : []);
}

/**
 * KAR-70: the domain half of the write gate.
 *
 * Write uses the companion's rules inside the assigned domains, so this is
 * where a connected agent's write stops being the companion's write: every
 * domain the arguments name has to be inside the assignment, and a record with
 * no domain has none to check — so it is refused rather than waved through.
 *
 * It runs before the tool body, so a refusal never reaches `createDecision` or
 * `applyMapCommand`. The answer is `FORBIDDEN` in every case: unlike a read,
 * a refused write cannot be hidden as `NOT_FOUND`, because the agent already
 * knows which domain it asked about and a missing domain would tell it whether
 * that domain exists.
 *
 * `null` means the write is inside the grant and the tool body may run.
 */
async function connectedWriteRefusal(
  root: string,
  name: string,
  rec: Record<string, unknown>,
  grant: ConnectedGrant,
): Promise<unknown | null> {
  const allow = (slugs: ReadonlyArray<string | null | undefined>): unknown | null =>
    connectedWriteDomainsAllowed(slugs, grant) ? null : grantRefusal("FORBIDDEN");

  /**
   * The domain an update names, when it names one at all.
   *
   * An update that omits `domainSlug` is not asking to move the record: the
   * record keeps the domain it already has, which is judged separately above.
   * Passing that `undefined` into `allow` would read as a domain nobody is
   * assigned to and refuse a perfectly in-domain title edit.
   *
   * An explicit `null` is different in kind and is kept: that is a move onto no
   * domain, and it stays FORBIDDEN.
   */
  const namedDomain = (): (string | null)[] =>
    rec.domainSlug === undefined ? [] : [rec.domainSlug as string | null];

  // ── the Library ──────────────────────────────────────────────────────────
  //
  // An asset is visible when it is tagged with an assigned area. Adding one
  // names its areas (empty = vault-level, which no grant contains), and editing
  // or tagging one is judged on both the areas it carries and the ones it would
  // pick up, so a re-tag cannot move an asset out of its grant.
  if (name === "create_asset") {
    // A connected agent names bytes or a link; it does not point the app at a
    // local path. `sourcePath` reads any file the app process can read, which a
    // one-area hire could use to copy a credential into the vault. The
    // companion keeps the path door for a file the operator handed it.
    if (typeof rec.sourcePath === "string" && rec.sourcePath.trim()) {
      return grantRefusal("FORBIDDEN");
    }
    const slugs = Array.isArray(rec.areaSlugs) ? (rec.areaSlugs as string[]) : [];
    return allow(slugs);
  }
  if (name === "update_asset") {
    const id = typeof rec.id === "string" ? rec.id : "";
    if (!id) return null; // the tool answers the miss in its own words
    const found = await getAsset(root, id);
    if (!found.ok) return null;
    const current = found.value.areaSlugs;
    if (!current.some((slug) => grant.domainSlugs.includes(slug))) {
      return grantRefusal("FORBIDDEN");
    }
    if (Array.isArray(rec.areaSlugs)) {
      if (!connectedWriteDomainsAllowed(rec.areaSlugs as string[], grant)) {
        return grantRefusal("FORBIDDEN");
      }
      // Replacing the area list drops every slug it leaves out. A shared asset
      // keeps the areas this hire cannot see; removing another area's claim is
      // a write outside the grant. Use `link_area` to add an area instead.
      const requested = rec.areaSlugs as string[];
      const stripsOutsider = current.some(
        (slug) => !grant.domainSlugs.includes(slug) && !requested.includes(slug),
      );
      return stripsOutsider ? grantRefusal("FORBIDDEN") : null;
    }
    return null;
  }
  if (name === "link_area") {
    // Tagging is a move: the asset must already be visible from the grant, and
    // the named area must be in it. Without the first half a hire granted one
    // area adopts another area's asset and then reads it back through the
    // projection.
    const assetId = typeof rec.assetId === "string" ? rec.assetId : "";
    if (assetId) {
      const found = await getAsset(root, assetId);
      if (!found.ok) return null; // the tool answers the miss in its own words
      if (!found.value.areaSlugs.some((slug) => grant.domainSlugs.includes(slug))) {
        return grantRefusal("FORBIDDEN");
      }
    }
    return allow([rec.areaSlug as string | null | undefined]);
  }
  if (name === "delete_asset") {
    // A deletion is proposed, not applied, but the asset still has to be one
    // the grant can see: an agent must not file a Decision about another
    // area's file.
    const assetId = typeof rec.id === "string" ? rec.id : "";
    if (assetId) {
      const found = await getAsset(root, assetId);
      if (!found.ok) return null; // the tool answers the miss in its own words
      if (!found.value.areaSlugs.some((slug) => grant.domainSlugs.includes(slug))) {
        return grantRefusal("FORBIDDEN");
      }
    }
    return null;
  }

  // ── documents ────────────────────────────────────────────────────────────
  if (name === "update_document") {
    const id = rec.id;
    if (typeof id === "string" && id.length > 0) {
      const lib = await libraryGet(root, id);
      // A miss is left to the tool, which answers in its own words: the gate has
      // no domain to judge and must not turn a miss into a grant-shaped answer.
      if (!lib.ok) return null;
      // Re-tagging is a move, and a move touches the area the note leaves as well
      // as the one it enters — the rule `update_event` and `update_goal` already
      // apply below. Checked only when the call names tags at all: without this,
      // an agent assigned one area could add a second area to a note it can see
      // (or strip the tags to none) and have that note's content land in an area
      // it was never assigned. `update_document` sets `domainSlugs` only when the
      // set actually changes, so an omitted argument never reaches this branch.
      // `create_library_document` judges the tags it names the same way.
      if (Array.isArray(rec.domainSlugs)) {
        return connectedLibraryVisible(lib.value.domainSlugs, grant) &&
          connectedWriteDomainsAllowed(rec.domainSlugs as string[], grant)
          ? null
          : grantRefusal("FORBIDDEN");
      }
      return connectedLibraryVisible(lib.value.domainSlugs, grant)
        ? null
        : grantRefusal("FORBIDDEN");
    }
    return allow([rec.domainSlug as string | null | undefined]);
  }

  if (name === "create_library_document") {
    const slugs = Array.isArray(rec.domainSlugs) ? (rec.domainSlugs as string[]) : [];
    return allow(slugs);
  }

  // ── goals ────────────────────────────────────────────────────────────────
  if (name === "create_goal") {
    return allow([rec.domainSlug as string | null | undefined]);
  }

  if (name === "update_goal" || name === "delete_goal") {
    // The goal being changed has to be visible too: renaming a health goal is a
    // write to health even when the arguments name no domain at all.
    const existing = await goalDomain(root, rec.id, grant);
    if (existing === undefined) return null; // no goal to attribute it to
    if (name === "delete_goal") {
      return existing.domainSlug === null
        ? grantRefusal("FORBIDDEN")
        : allow([existing.domainSlug]);
    }
    return allow([existing.domainSlug, ...namedDomain()]);
  }

  // ── projects ─────────────────────────────────────────────────────────────
  if (name === "create_project") {
    return allow([rec.domainSlug as string | null | undefined]);
  }

  if (name === "update_project") {
    // Two domains are in play, like an event update: the project's current
    // domain and any domain the patch moves it to. An unassigned project is
    // refused outright, exactly as close_project refuses one, so a companion-
    // owned project cannot be edited into an agent's grant.
    const id = typeof rec.id === "string" ? rec.id : "";
    const loaded = id ? await projectGet(root, id) : null;
    if (!loaded || !loaded.ok) return null;
    if (!loaded.value.domainSlug) return grantRefusal("FORBIDDEN");
    return allow([loaded.value.domainSlug, ...namedDomain()]);
  }

  if (name === "close_project") {
    const id = typeof rec.id === "string" ? rec.id : "";
    const loaded = id ? await projectGet(root, id) : null;
    if (!loaded || !loaded.ok) return null;
    return loaded.value.domainSlug ? allow([loaded.value.domainSlug]) : grantRefusal("FORBIDDEN");
  }

  // ── databases ────────────────────────────────────────────────────────────
  // Every database tool names its area as `domainSlug`, and a domain tool
  // outside the grant must never reach the engine. create_database and
  // insert_rows are additions and apply at once; the rest change or remove data
  // that exists and file a Decision. delete_database and merge_databases are the
  // same shape as the other Decision writes here: one area named, no second
  // domain argument (a merge is same-area by contract), so the grant check is
  // the one argument.
  if (
    name === "upsert_row" ||
    name === "delete_row" ||
    name === "create_database" ||
    name === "insert_rows" ||
    name === "add_column" ||
    name === "add_column_option" ||
    name === "delete_database" ||
    name === "merge_databases"
  ) {
    return allow([rec.domainSlug as string | null | undefined]);
  }

  // ── reviews ──────────────────────────────────────────────────────────────
  if (name === "mark_review_done") {
    // `scope: "overall"` is the companion's, not the agent's.
    return allow([rec.scope as string | null | undefined]);
  }
  // ── metrics ──────────────────────────────────────────────────────────────
  if (name === "define_metric") {
    // Creating a definition applies immediately (§10.6) and writes inside
    // exactly one area, so the grant must cover it. The per-call check runs
    // before the engine, so a refused write never creates a definition file.
    if (!connectedWriteDomainsAllowed([rec.domainSlug as string | null | undefined], grant)) {
      return grantRefusal("FORBIDDEN");
    }
    // A signals metric with `vault` scope counts EVERY area's captures, and
    // `vault` is that scope's default (signal-metrics.ts, readSignalMetricFilter).
    // A hire's grant is its own areas, so the only scope its definition may ask
    // for is its own: `area`. Refused rather than silently coerced, because a
    // coerced number would be reported to the operator as an all-areas total.
    if (rec.source === "signals" && rec.signalScope !== "area") {
      return {
        error: {
          code: "FORBIDDEN",
          message:
            'A signals metric may only count its own area: pass signalScope: "area". "vault" ' +
            "spans every area's captures, which is outside this grant.",
        },
      };
    }
    return null;
  }
  if (name === "log_metric") {
    // Logging one dated event is adding data, inside exactly one area.
    return allow([rec.domainSlug as string | null | undefined]);
  }
  if (name === "write_review" || name === "unlock_review") {
    // Both act on the whole review file, whose body carries the `overall`
    // preamble and every domain's sections. There is no domain slice of that
    // write to give an agent, so it stays with the companion. Fort-Knox
    // AGENT-10: neither name is in a grant set any more, so `toolAllowed`
    // refuses them before this point and the door does not advertise them; this
    // branch is kept as the second line of defence if a set ever grows one back.
    return grantRefusal("FORBIDDEN");
  }

  // ── events ───────────────────────────────────────────────────────────────
  if (name === "create_event") {
    return allow([rec.domainSlug as string | null | undefined]);
  }

  if (name === "update_event" || name === "delete_event") {
    const existing = await eventDomain(root, rec.year, rec.id);
    if (existing === undefined) return null; // let the tool report the miss
    // Moving a record out of the assignment is the case the spec names: the
    // write touches the domain it leaves as well as the one it enters. So a
    // delete is judged on the event's own domain, and an update on its own
    // domain plus any domain it names. An update that names none keeps the
    // record where it is, which is why `namedDomain` is empty rather than
    // `[undefined]` in that case.
    if (name === "delete_event") return allow([existing.domainSlug]);
    return allow([existing.domainSlug, ...namedDomain()]);
  }

  // ── pages ────────────────────────────────────────────────────────────────
  if (name === "apply_script_block" || name === "create_page" || name === "update_page") {
    return allow([rec.domainSlug as string | null | undefined]);
  }

  // ── agent-built dashboard views ──────────────────────────────────────────
  if (name === "save_view") {
    // Two domains are in play and both have to be inside the grant: the domain
    // that owns the view file being written, and — when the call names one —
    // the board it is pinned on. An omitted boardSlug reads as the Overview
    // board (the tool's own rule for an absent board), so the grant check has
    // to judge it as one: a grant that does not cover Overview refuses, which
    // is the right call, because Overview is everything.
    const board = rec.boardSlug === undefined ? null : (rec.boardSlug as string | null);
    return allow([rec.domainSlug as string | null | undefined, board]);
  }
  if (name === "arrange_dashboard") {
    // A board rewrite touches the board's domain; null (the Overview board) is
    // a real board, so it is judged as a domain name — and a grant that does
    // not cover it refuses, which is the right call: Overview is everything.
    return allow([rec.domainSlug === undefined ? undefined : (rec.domainSlug as string | null)]);
  }

  // ── Notebox ──────────────────────────────────────────────────────────
  if (name === "create_signal") {
    // A capture is a write, and a write names the domain it lands in. An
    // unassigned capture reads as `[undefined]`, which `allow` refuses: a
    // signal with no domain is the operator's own and stays with the companion.
    return allow([rec.domainSlug as string | null | undefined]);
  }

  if (name === "update_signal") {
    // The signal being changed is a write on its current domain even when the
    // arguments name no area: retitling a health capture is a write to health.
    // A change of area touches both sides, so the new slug is judged with it;
    // an explicit null is a move to unassigned and stays FORBIDDEN. A signal
    // with no domain is the companion's and a miss is the tool's answer, so
    // neither reaches `allow`.
    const id = typeof rec.id === "string" ? rec.id : "";
    if (!id) return null;
    const listed = await listSignals(root);
    const existing = listed.ok
      ? listed.value.records.find((signal) => signal.id === id)
      : undefined;
    if (!existing) return null;
    if (!existing.domainSlug) return grantRefusal("FORBIDDEN");
    return allow([existing.domainSlug, ...namedDomain()]);
  }

  // The capture tools name no domain argument; `toolAllowed` has already
  // required `financial` in the assignment for them.
  return null;
}

/**
 * KAR-70: the domain of the goal a write names. `undefined` means there is no
 * such goal, which is the tool's answer to give rather than the gate's.
 */
async function goalDomain(
  root: string,
  rawId: unknown,
  grant: ConnectedGrant,
): Promise<{ domainSlug: string | null } | undefined> {
  if (typeof rawId !== "string" || !rawId) return undefined;
  const loaded = await loadGoals(root);
  if (!loaded.ok) return undefined;
  const goal = loaded.value.find((g) => g.id === rawId);
  if (!goal) return undefined;
  return { domainSlug: goal.domainSlug };
}

/**
 * KAR-70: the same lookup for a map event, read through the map store rather
 * than the agent's projection: the gate has to judge the real record, not the
 * slice the agent is allowed to see.
 */
async function eventDomain(
  root: string,
  rawYear: unknown,
  rawId: unknown,
): Promise<{ domainSlug: string | null } | undefined> {
  if (typeof rawId !== "string" || !rawId) return undefined;
  const snap = await openVault(root);
  if (!snap.ok || !snap.value.map) return undefined;
  const year = typeof rawYear === "number" ? rawYear : Number(rawYear);
  for (const record of snap.value.map.years) {
    if (record.year !== year) continue;
    const event = record.events.find((e) => e.id === rawId);
    if (!event) return undefined;
    return { domainSlug: event.domainSlug };
  }
  return undefined;
}

/** Keep only the scope keys the grant covers, with their states. */
function pickGrantedScopes(
  scopes: Record<string, ReviewScopeState>,
  grant: ConnectedGrant,
): Record<string, ReviewScopeState> {
  const out: Record<string, ReviewScopeState> = {};
  for (const [slug, state] of Object.entries(scopes)) {
    if (grant.domainSlugs.includes(slug)) out[slug] = state;
  }
  return out;
}

/** True for the `{ error: { code } }` shape every tool refusal shares. */
function isGrantError(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const err = (value as { error?: unknown }).error;
  return err !== null && typeof err === "object";
}

/**
 * Fort-Knox AGENT-01: a view result with the board advisory removed.
 *
 * `preview_view` answers with `{ board: { domainSlug, locked, note } }` when the
 * caller names a board to pin on. For a connected agent the only board it can
 * name is one of its own domains, but the *absent* board means Overview, whose
 * lock state spans every domain and is not in any grant. The tool already read
 * it by then; the answer is what must not carry it, and nothing else in the
 * reply depends on the advisory.
 */
function withoutBoardAdvisory(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const { board: _board, ...rest } = value as Record<string, unknown>;
  return rest;
}

/** Agent map tools that write the Architecture day templates and therefore need approval. */
const DAY_TEMPLATE_TOOLS = new Set<string>([
  "create_day_type",
  "update_day_type",
  "delete_day_type",
  "set_default_weekday_type",
  "set_default_weekly_items",
]);

async function proposeGoalDecision(
  root: string,
  command: GoalsCommand,
  actor: VaultActor,
): Promise<unknown> {
  const loaded = await loadGoals(root);
  if (!loaded.ok) return { error: { message: loaded.error } };
  const goalId = "id" in command ? command.id : null;
  const existing = goalId ? loaded.value.find((g) => g.id === goalId) : undefined;
  const proposedTitle =
    "name" in command && typeof command.name === "string" && command.name.trim()
      ? command.name
      : (existing?.name ?? "Goal");
  const domainSlug = "domainSlug" in command ? command.domainSlug : undefined;
  const created = await createDecision(root, {
    target: { type: "goal" },
    proposedTitle,
    proposedBodyMarkdown: JSON.stringify(command),
    previousBodyMarkdown: existing ? JSON.stringify(existing) : null,
    domainSlugs: typeof domainSlug === "string" && domainSlug ? [domainSlug] : [],
    actor,
  });
  if (!created.ok) return { error: { message: created.error } };
  return { decisionId: created.value.id, status: created.value.status };
}

async function proposeProjectDecision(
  root: string,
  command: ProjectCommand,
  actor: VaultActor,
): Promise<unknown> {
  let proposedTitle: string;
  let previousBodyMarkdown: string | null = null;
  const domainSlugs: string[] = [];

  if (command.type === "createProject") {
    // A create that names an already-invalid goal or domain is an error, not a
    // Decision. Both links are optional now: a project may start before it is
    // filed under a goal or a domain.
    if (command.goalId) {
      const goals = await loadGoals(root);
      if (!goals.ok) return { error: { message: goals.error } };
      if (!goals.value.some((g) => g.id === command.goalId)) {
        return { error: { message: `Goal not found: ${command.goalId}` } };
      }
    }
    if (command.domainSlug) {
      const domains = await listDomains(root);
      if (!domains.ok) return { error: { message: domains.error } };
      const live = domains.value.some(
        (d) => d.slug === command.domainSlug && !d.meta.archivedAt,
      );
      if (!live) {
        return {
          error: {
            message: `Domain not found or archived: ${command.domainSlug}`,
          },
        };
      }
      domainSlugs.push(command.domainSlug);
    }
    proposedTitle = command.title;
  } else {
    // An update or a close needs the project to exist; file nothing if it does
    // not. The previous record is the card's before/after and the approve path's
    // only source of truth for what the operator actually saw.
    const loaded = await projectGet(root, command.id);
    if (!loaded.ok) return { error: { message: loaded.error } };
    previousBodyMarkdown = JSON.stringify(loaded.value);
    if (loaded.value.domainSlug) domainSlugs.push(loaded.value.domainSlug);

    if (command.type === "updateProject") {
      const patch = command.patch;
      // A move is checked against the target it names; an omitted link keeps the
      // record where it is, so the existing domain already in `domainSlugs`
      // stands. The goal is re-checked for the same reason it is on create.
      if (patch.goalId) {
        const goals = await loadGoals(root);
        if (!goals.ok) return { error: { message: goals.error } };
        if (!goals.value.some((g) => g.id === patch.goalId)) {
          return { error: { message: `Goal not found: ${patch.goalId}` } };
        }
      }
      if (patch.domainSlug !== undefined && patch.domainSlug !== null) {
        const domains = await listDomains(root);
        if (!domains.ok) return { error: { message: domains.error } };
        const live = domains.value.some(
          (d) => d.slug === patch.domainSlug && !d.meta.archivedAt,
        );
        if (!live) {
          return {
            error: {
              message: `Domain not found or archived: ${patch.domainSlug}`,
            },
          };
        }
        domainSlugs.length = 0;
        domainSlugs.push(patch.domainSlug);
      }
      proposedTitle =
        typeof patch.title === "string" && patch.title.trim()
          ? patch.title.trim()
          : loaded.value.title;
    } else {
      proposedTitle = loaded.value.title;
    }
  }

  const created = await createDecision(root, {
    // The target carries the project id so the Decisions surface, the project
    // page, and get_project can collate a proposal onto its project. A create
    // mints that id here; approve writes the file under it.
    target: { type: "project", id: command.id },
    proposedTitle,
    proposedBodyMarkdown: JSON.stringify(command),
    previousBodyMarkdown,
    domainSlugs,
    actor,
  });
  if (!created.ok) return { error: { message: created.error } };
  return { decisionId: created.value.id, status: created.value.status };
}

async function proposeDayTemplateDecision(
  root: string,
  command: MapCommand,
  actor: VaultActor,
): Promise<unknown> {
  const name = "name" in command && typeof command.name === "string" ? command.name : "";
  const created = await createDecision(root, {
    target: { type: "day-template" },
    proposedTitle: name && name.trim() ? name : "Day template",
    proposedBodyMarkdown: JSON.stringify(command),
    actor,
  });
  if (!created.ok) return { error: { message: created.error } };
  return { decisionId: created.value.id, status: created.value.status };
}
