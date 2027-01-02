import {
  ALL_TOOL_DEFS,
  ASSET_TOOL_DEFS,
  CAPTURE_TOOL_DEFS,
  COMPANION_BRIEF_TOOL_DEFS,
  DAILY_NOTE_TOOL_DEFS,
  DATABASE_TOOL_DEFS,
  DEFINE_TOOL_DEFS,
  DOCUMENT_TOOL_DEFS,
  GOALS_TOOL_DEFS,
  MAP_TOOL_DEFS,
  METRICS_TOOL_DEFS,
  ONBOARDING_TOOL_DEFS,
  PAGE_TOOL_DEFS,
  PHONE_TOOL_DEFS,
  PROJECT_TOOL_DEFS,
  REVIEW_TOOL_DEFS,
  SCRIPT_TOOL_DEFS,
  SIGNAL_TOOL_DEFS,
  VIEW_TOOL_DEFS,
  applyMapCommand,
  commandForGoalTool,
  commandForProjectTool,
  commandForTool,
  connectedBoardAllowed,
  connectedDecisionVisible,
  connectedGoalVisible,
  connectedLibraryVisible,
  connectedReviewVisible,
  connectedSignalVisible,
  connectedWriteDomainsAllowed,
  createDecision,
  executeAssetTool,
  executeCaptureTool,
  executeCompanionBriefTool,
  executeDailyNoteTool,
  executeDatabaseTool,
  executeDefineTool,
  executeDocumentTool,
  executeMetricsTool,
  executeOnboardingTool,
  executePageTool,
  executePhoneTool,
  executeProjectReadTool,
  executeReviewTool,
  executeScriptTool,
  executeSignalTool,
  executeViewTool,
  getAsset,
  isLiveAreaMeta,
  libraryGet,
  liveAreaSlugs,
  listAboutRevisions,
  listDecisions,
  listDomains,
  listSignals,
  loadGoals,
  openVault,
  projectConnectedAsset,
  projectConnectedPack,
  projectConnectedProjectRead,
  projectConnectedReview,
  projectConnectedState,
  projectGet,
  projectToolArgumentError,
  resolveWeekForArgs,
  reviewHeadingSlugs,
  type Actor as VaultActor,
  type Asset,
  type ConnectedGrant,
  type GoalsCommand,
  type MapCommand,
  type MapStoreState,
  type MapToolDef,
  type PeriodPack,
  type ProjectCommand,
  type Result,
  type ReviewIndexEntry,
  type ReviewRecord,
  type ReviewScopeState,
  type SignalRecord,
} from "@lifequest/vault-core";
import {
  noteDataChanged,
  toolChangeTopics,
  toolInvalidatesDecisionList,
  toolResultFiledDecision,
} from "./data-revision.ts";
import { invalidateDecisionList } from "./decision-list-cache.ts";
import { hermesChatWithTools } from "./hermes-proxy.ts";
import { CHAT_TOOL_DEFS, executeChatTool } from "./chat-tools.ts";
import { THEME_TOOL_DEFS, executeThemeTool } from "./theme-tools.ts";
import {
  grantRefusal,
  isToolError,
  runToolPipeline,
  type ConnectedGateContext,
  type ToolAccess,
  type ToolContext,
  type ToolSpec,
} from "./tool-pipeline.ts";

const AGENT_ACTOR = { type: "agent", id: "companion", name: "Hermes" } as const;

const SYSTEM = `You are the LifeQuest planner. Use tools to read and change the map and tasks. Recurring tasks are standing records beside the board (create_recurring_task / update_recurring_task / complete_recurring_task / delete_recurring_task); they show on the Dashboard's Today & this week card when due and are not the same thing as a task card. About me is lifestyle context, not a command surface. You may propose updates to Premise, Principles, Vision, Purpose, Strategy (How), and library notes with update_document / create_library_document; an agent edit to doctrine always files a pending Decision for operator approval (whether or not the document is locked), so nothing is written until they approve. You cannot lock or unlock documents. Read the Vision board with get_vision_board, and the operator's Ideal State documents with list_ideal_states and get_ideal_state. Goals are vault-wide outcomes in goals.json; Life Map events are single-date deadlines that may link to a Goal.`;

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
  const openaiTools = [...ALL_TOOL_DEFS, ...THEME_TOOL_DEFS, ...CHAT_TOOL_DEFS].map((t) => ({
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
 * Move the changed-on-disk baseline past a write this door just made.
 *
 * The stat-and-digest work lives in `vault-service`, which already imports this
 * module for the planner loop — so importing it back at module scope would be a
 * cycle. Loaded on first write instead, and never after that.
 */
let baselineMover: Promise<typeof import("./vault-service.ts")> | null = null;
async function moveVaultBaseline(): Promise<void> {
  try {
    baselineMover ??= import("./vault-service.ts");
    const { rebaselineVaultFiles } = await baselineMover;
    rebaselineVaultFiles();
  } catch {
    // A vault mid-close, or a module load that failed: the next focus check
    // may prompt once. That is cheaper than failing a write that succeeded.
  }
}

/**
 * One tool call, as the door serves it.
 *
 * Every MCP caller — companion or paired connected agent — runs through the
 * single declarative 4-stage pipeline in `tool-pipeline.ts`:
 *   1. Connected authz gate (`toolAllowed` + `spec.connectedGate`)
 *   2. Declarative JSON Schema validation (`spec.def.parameters`)
 *   3. Single shared handler inside `withVaultRead` / `withVaultWrite`
 *   4. Connected output projection + write invalidation/rebaseline
 */
export async function executeTool(
  root: string,
  activeSlug: string | null,
  name: string,
  args: unknown,
  actor: VaultActor = AGENT_ACTOR,
  grant?: ConnectedGrant,
): Promise<unknown> {
  return runToolPipeline(TOOL_REGISTRY, {
    root,
    activeSlug,
    name,
    args,
    actor,
    ...(grant ? { grant } : {}),
    onExecutedWrite: async (result) => {
      const filedDecision = toolResultFiledDecision(result);
      if (filedDecision || toolInvalidatesDecisionList(name)) {
        invalidateDecisionList();
      }
      const baseTopics = toolChangeTopics(name);
      const topics =
        baseTopics.length === 0
          ? (["all"] as const)
          : filedDecision &&
              !baseTopics.includes("decisions") &&
              !baseTopics.includes("all")
            ? [...baseTopics, "decisions" as const]
            : baseTopics;
      noteDataChanged(topics);
      await moveVaultBaseline();
    },
  });
}

// ── Shared helpers for declarative ToolSpec entries ──────────────────────────

function isGranted(slug: unknown, grant: ConnectedGrant): boolean {
  return typeof slug === "string" && grant.domainSlugs.includes(slug);
}

function allowWriteDomains(
  slugs: ReadonlyArray<string | null | undefined>,
  grant: ConnectedGrant,
): unknown | null {
  return connectedWriteDomainsAllowed(slugs, grant) ? null : grantRefusal("FORBIDDEN");
}

/**
 * The domain an update names, when it names one at all.
 * Omitted `domainSlug` keeps the record's current domain; explicit `null` is a
 * move onto no domain and stays FORBIDDEN.
 */
function namedDomain(args: Record<string, unknown>): (string | null)[] {
  return args.domainSlug === undefined ? [] : [args.domainSlug as string | null];
}

function requireGrantedDomainRead({ args, grant }: ConnectedGateContext): unknown | null {
  return isGranted(args.domainSlug, grant) ? null : grantRefusal("NOT_FOUND");
}

function requireOptionalGrantedDomainRead({ args, grant }: ConnectedGateContext): unknown | null {
  if (args.domainSlug !== undefined && args.domainSlug !== null && !isGranted(args.domainSlug, grant)) {
    return grantRefusal("NOT_FOUND");
  }
  return null;
}

function requireGrantedDomainWrite({ args, grant }: ConnectedGateContext): unknown | null {
  return allowWriteDomains([args.domainSlug as string | null | undefined], grant);
}

function normalizeNotFound(result: unknown): unknown | null {
  if (!isToolError(result)) return null;
  const code = (result as { error?: { code?: string } }).error?.code;
  return code === "NOT_FOUND" ? grantRefusal("NOT_FOUND") : result;
}

function weekAnswer(map: MapStoreState, rec: Record<string, unknown>): unknown {
  const week = resolveWeekForArgs(map, rec.year, rec.monday);
  return week.ok
    ? { week: week.value }
    : { error: { code: week.error.code, message: week.error.message } };
}

async function reviewHeadingMap(root: string): Promise<Map<string, string>> {
  const listed = await listDomains(root);
  return reviewHeadingSlugs(listed.ok ? listed.value : []);
}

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

function withoutBoardAdvisory(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const { board: _board, ...rest } = value as Record<string, unknown>;
  return rest;
}

async function goalDomain(
  root: string,
  rawId: unknown,
): Promise<{ domainSlug: string | null } | undefined> {
  if (typeof rawId !== "string" || !rawId) return undefined;
  const loaded = await loadGoals(root);
  if (!loaded.ok) return undefined;
  const goal = loaded.value.find((g) => g.id === rawId);
  if (!goal) return undefined;
  return { domainSlug: goal.domainSlug };
}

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

/**
 * The area a task is filed to, or `undefined` when no task holds that id (the
 * tool reports the miss itself). The task counterpart of `eventDomain`.
 */
async function taskDomain(
  root: string,
  rawId: unknown,
): Promise<{ domainSlug: string | null } | undefined> {
  if (typeof rawId !== "string" || !rawId) return undefined;
  const snap = await openVault(root);
  if (!snap.ok || !snap.value.map) return undefined;
  const task = snap.value.map.tasks.find((t) => t.id === rawId);
  if (!task) return undefined;
  return { domainSlug: task.links?.domainSlug ?? null };
}

/** The `links` record a task write supplies, when it supplies one at all. */
function taskLinksRecord(args: Record<string, unknown>): Record<string, unknown> | null {
  const links = args.links;
  return links !== null && typeof links === "object" && !Array.isArray(links)
    ? (links as Record<string, unknown>)
    : null;
}

/**
 * The area fence for a connected agent's task writes.
 *
 * A card filed to an area is that area's record: a Schedule+Write agent may
 * only edit, move, delete or chat-link it when the area is inside its grant,
 * and may not file a card into an area outside the grant — or strip a filed
 * card's area, because `links` replaces the whole record and an unscoped card
 * is visible to every Schedule agent. An unscoped card is the board's own work
 * and stays writable. The same rule `update_event` applies to events.
 */
async function taskConnectedGate(
  name: string,
  { root, args, grant }: ConnectedGateContext,
): Promise<unknown | null> {
  if (name === "create_task") {
    const rec = taskLinksRecord(args);
    const slug = rec ? rec.domainSlug : undefined;
    return typeof slug === "string" ? allowWriteDomains([slug], grant) : null;
  }
  const existing = await taskDomain(root, name === "link_task_chat" ? args.taskId : args.id);
  if (existing === undefined) return null; // let the tool report the miss
  if (existing.domainSlug !== null && !isGranted(existing.domainSlug, grant)) {
    return grantRefusal("FORBIDDEN");
  }
  if (name === "update_task") {
    const rec = taskLinksRecord(args);
    if (rec) {
      const slug = rec.domainSlug;
      if (typeof slug === "string") return allowWriteDomains([slug], grant);
      if (slug !== null && slug !== undefined) return null; // wrong type: shape check refuses
      if (existing.domainSlug !== null) return grantRefusal("FORBIDDEN");
    }
  }
  return null;
}

const TASK_AREA_TOOLS: ReadonlySet<string> = new Set([
  "create_task",
  "link_task_chat",
  "update_task",
  "record_task_mention",
  "move_task",
  "delete_task",
]);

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
    const loaded = await projectGet(root, command.id);
    if (!loaded.ok) return { error: { message: loaded.error } };
    previousBodyMarkdown = JSON.stringify(loaded.value);
    if (loaded.value.domainSlug) domainSlugs.push(loaded.value.domainSlug);

    if (command.type === "updateProject") {
      const patch = command.patch;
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

// ── Single declarative tool registry ─────────────────────────────────────────

const DEF_BY_NAME = new Map<string, MapToolDef>();
for (const def of [...ALL_TOOL_DEFS, ...THEME_TOOL_DEFS, ...CHAT_TOOL_DEFS]) {
  if (DEF_BY_NAME.has(def.name)) {
    throw new Error(`Duplicate MCP tool definition: ${def.name}`);
  }
  DEF_BY_NAME.set(def.name, def);
}

function spec(
  name: string,
  config: Omit<ToolSpec, "name" | "def">,
): ToolSpec {
  const def = DEF_BY_NAME.get(name);
  if (!def) throw new Error(`ToolSpec references unknown tool definition: ${name}`);
  return { name, def, ...config };
}

async function runMapMutation(ctx: ToolContext, name: string): Promise<unknown> {
  const command = commandForTool(name, ctx.args) as MapCommand | null;
  if (!command) return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
  if (DAY_TEMPLATE_TOOLS.has(name)) {
    return proposeDayTemplateDecision(ctx.root, command, ctx.actor);
  }
  const applied = await applyMapCommand(ctx.root, command, "agent", undefined, ctx.actor);
  if (!applied.ok) {
    const [code, ...rest] = applied.error.split(": ");
    return { error: { code, message: rest.join(": ") } };
  }
  return { state: applied.value };
}

function projectMapState(result: unknown, { grant }: { grant: ConnectedGrant }): unknown {
  if (isToolError(result)) return result;
  const state = (result as { state?: MapStoreState | null }).state;
  if (!state) return result;
  return { state: projectConnectedState(state, grant) };
}

function buildToolSpecs(): ToolSpec[] {
  const specs: ToolSpec[] = [];

  // ── Theme tools (app-profile state, no vault required) ────────────────────
  for (const def of THEME_TOOL_DEFS) {
    const access: ToolAccess =
      def.name === "get_theme" || def.name === "validate_theme" ? "read" : "write";
    specs.push(
      spec(def.name, {
        access,
        needsVault: false,
        run: (ctx) => executeThemeTool(def.name, ctx.args, ctx.root),
      }),
    );
  }

  // ── Chat-management tools (companion-only, works with or without a vault) ─
  for (const def of CHAT_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: "write",
        needsVault: false,
        run: (ctx) => executeChatTool(def.name, ctx.args, ctx.root, ctx.actor),
      }),
    );
  }

  // ── Map & Schedule tools ──────────────────────────────────────────────────
  for (const def of MAP_TOOL_DEFS) {
    const name = def.name;
    if (name === "get_state") {
      specs.push(
        spec(name, {
          access: "read",
          run: async (ctx) => {
            const snap = await ctx.openVault();
            if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
            if (ctx.grant && !snap.value.map) {
              return { error: { code: "NOT_FOUND", message: snap.value.mapError } };
            }
            return { state: snap.value.map };
          },
          projectConnected: projectMapState,
        }),
      );
      continue;
    }

    if (name === "get_doctrine") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireOptionalGrantedDomainRead,
          run: async (ctx) => {
            const snap = await ctx.openVault();
            if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
            const live = snap.value.domains.filter((d) => isLiveAreaMeta(d.meta));
            const pick = (domain: (typeof live)[number]) => ({
              slug: domain.slug,
              name: domain.meta.name,
              why: domain.documents.why,
              what: domain.documents.what,
              how: domain.documents.how,
              premise: domain.documents.premise,
              principles: domain.documents.principles,
            });
            const requested = ctx.args.domainSlug as string | undefined;
            if (requested) {
              const domain = live.find((d) => d.slug === requested);
              if (!domain) return { error: { code: "NOT_FOUND", message: "Domain not found" } };
              return pick(domain);
            }
            if (ctx.activeSlug) {
              const domain = live.find((d) => d.slug === ctx.activeSlug);
              if (!domain) return { error: { code: "NOT_FOUND", message: "Domain not found" } };
              return pick(domain);
            }
            return { domains: live.map(pick) };
          },
          projectConnected: (result, { grant }) => {
            const err = normalizeNotFound(result);
            if (err) return err;
            const listed = result as { domains?: Array<{ slug: string }> };
            if (Array.isArray(listed.domains)) {
              return { domains: listed.domains.filter((d) => isGranted(d.slug, grant)) };
            }
            return result;
          },
        }),
      );
      continue;
    }

    if (name === "get_about_me_history") {
      specs.push(
        spec(name, {
          access: "read",
          run: async (ctx) => {
            const history = await listAboutRevisions(ctx.root);
            if (!history.ok) {
              return { error: { code: "NOT_FOUND", message: history.error } };
            }
            return { revisions: history.value };
          },
        }),
      );
      continue;
    }

    if (name === "get_week") {
      specs.push(
        spec(name, {
          access: "read",
          run: async (ctx) => {
            const snap = await ctx.openVault();
            if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
            if (!snap.value.map) {
              return { error: { code: "NOT_FOUND", message: snap.value.mapError } };
            }
            return weekAnswer(snap.value.map, ctx.args);
          },
        }),
      );
      continue;
    }

    if (name === "create_event") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: requireGrantedDomainWrite,
          run: (ctx) => runMapMutation(ctx, name),
          projectConnected: projectMapState,
        }),
      );
      continue;
    }

    if (name === "update_event" || name === "delete_event") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: async ({ root, args, grant }) => {
            const existing = await eventDomain(root, args.year, args.id);
            if (existing === undefined) return null; // let the tool report the miss
            if (name === "delete_event") return allowWriteDomains([existing.domainSlug], grant);
            return allowWriteDomains([existing.domainSlug, ...namedDomain(args)], grant);
          },
          run: (ctx) => runMapMutation(ctx, name),
          projectConnected: projectMapState,
        }),
      );
      continue;
    }

    // Task writes: a card filed to an area is that area's record, so the
    // connected gate judges the card's own area before the write runs.
    if (TASK_AREA_TOOLS.has(name)) {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: (ctx) => taskConnectedGate(name, ctx),
          run: (ctx) => runMapMutation(ctx, name),
          projectConnected: projectMapState,
        }),
      );
      continue;
    }

    // Day templates, schedule writes, years, month cells, about-me
    specs.push(
      spec(name, {
        access: "write",
        run: (ctx) => runMapMutation(ctx, name),
        ...(DAY_TEMPLATE_TOOLS.has(name) ? {} : { projectConnected: projectMapState }),
      }),
    );
  }

  // ── Goals tools ───────────────────────────────────────────────────────────
  for (const def of GOALS_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_goals") {
      specs.push(
        spec(name, {
          access: "read",
          run: async (ctx) => {
            const snap = await ctx.openVault();
            if (!snap.ok) return { error: { code: "NOT_FOUND", message: snap.error } };
            return { goals: snap.value.goals, goalsError: snap.value.goalsError };
          },
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const listed = result as { goals: Parameters<typeof connectedGoalVisible>[0][]; goalsError?: unknown };
            return {
              goals: listed.goals.filter((g) => connectedGoalVisible(g, grant)),
              goalsError: listed.goalsError,
            };
          },
        }),
      );
      continue;
    }

    specs.push(
      spec(name, {
        access: "write",
        connectedGate:
          name === "create_goal"
            ? requireGrantedDomainWrite
            : async ({ root, args, grant }) => {
                const existing = await goalDomain(root, args.id);
                if (existing === undefined) return null;
                if (name === "delete_goal") {
                  return existing.domainSlug === null
                    ? grantRefusal("FORBIDDEN")
                    : allowWriteDomains([existing.domainSlug], grant);
                }
                return allowWriteDomains([existing.domainSlug, ...namedDomain(args)], grant);
              },
        run: async (ctx) => {
          const cmd = commandForGoalTool(name, ctx.args);
          if (!cmd) return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
          return proposeGoalDecision(ctx.root, cmd, ctx.actor);
        },
      }),
    );
  }

  // ── Document & Library note tools ─────────────────────────────────────────
  for (const def of DOCUMENT_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_documents") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeDocumentTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const { records } = result as { records: Array<Record<string, unknown>> };
            return {
              records: records.filter((record) =>
                record.type === "doctrine"
                  ? isGranted(record.domainSlug, grant)
                  : connectedLibraryVisible((record.domainSlugs as string[]) ?? [], grant),
              ),
            };
          },
        }),
      );
      continue;
    }

    if (name === "get_document") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: async ({ root, args, grant }) => {
            const id = args.id;
            if (typeof id === "string" && id.length > 0) {
              const lib = await libraryGet(root, id);
              if (!lib.ok || !connectedLibraryVisible(lib.value.domainSlugs, grant)) {
                return grantRefusal("NOT_FOUND");
              }
            } else if (args.domainSlug !== undefined && args.domainSlug !== null) {
              if (!isGranted(args.domainSlug, grant)) return grantRefusal("NOT_FOUND");
            }
            return null;
          },
          run: (ctx) => executeDocumentTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    if (name === "get_doctrine_history") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireGrantedDomainRead,
          run: (ctx) => executeDocumentTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    if (name === "create_library_document") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: ({ args, grant }) => {
            const slugs = Array.isArray(args.domainSlugs) ? (args.domainSlugs as string[]) : [];
            return allowWriteDomains(slugs, grant);
          },
          run: (ctx) => executeDocumentTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    // update_document
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: async ({ root, args, grant }) => {
          const id = args.id;
          if (typeof id === "string" && id.length > 0) {
            const lib = await libraryGet(root, id);
            if (!lib.ok) return null;
            if (Array.isArray(args.domainSlugs)) {
              return connectedLibraryVisible(lib.value.domainSlugs, grant) &&
                connectedWriteDomainsAllowed(args.domainSlugs as string[], grant)
                ? null
                : grantRefusal("FORBIDDEN");
            }
            return connectedLibraryVisible(lib.value.domainSlugs, grant)
              ? null
              : grantRefusal("FORBIDDEN");
          }
          return allowWriteDomains([args.domainSlug as string | null | undefined], grant);
        },
        run: (ctx) => executeDocumentTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── Review tools ──────────────────────────────────────────────────────────
  for (const def of REVIEW_TOOL_DEFS) {
    const name = def.name;
    if (name === "get_review") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeReviewTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: async (result, { root, args, grant }) => {
            const err = normalizeNotFound(result);
            if (err) return err;
            const review = (result as { review: ReviewRecord }).review;
            if (!connectedReviewVisible(review.scopes, grant)) return grantRefusal("NOT_FOUND");
            const scope = typeof args.scope === "string" ? args.scope : null;
            if (scope !== null && !isGranted(scope, grant)) return grantRefusal("NOT_FOUND");
            const headings = await reviewHeadingMap(root);
            const projected = projectConnectedReview(review, grant, headings);
            if (scope === null) return { review: projected };
            const page = (result as { page?: unknown }).page;
            if (page === undefined) return grantRefusal("NOT_FOUND");
            return { review: projected, page };
          },
        }),
      );
      continue;
    }

    if (name === "list_reviews") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeReviewTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            const err = normalizeNotFound(result);
            if (err) return err;
            const { reviews } = result as { reviews: ReviewIndexEntry[] };
            return {
              reviews: reviews
                .filter((entry) => connectedReviewVisible(entry.scopes, grant))
                .map((entry) => {
                  const scopes = pickGrantedScopes(entry.scopes, grant);
                  return {
                    ...entry,
                    scopes,
                    pageCount: Object.keys(scopes).length,
                    doneCount: Object.values(scopes).filter((s) => s.status === "done").length,
                  };
                }),
            };
          },
        }),
      );
      continue;
    }

    if (name === "mark_review_done") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: ({ args, grant }) =>
            allowWriteDomains([args.scope as string | null | undefined], grant),
          run: (ctx) => executeReviewTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: async (result, { root, grant }) => {
            const review = (result as { review?: ReviewRecord }).review;
            if (!review || !connectedReviewVisible(review.scopes, grant)) {
              return grantRefusal("NOT_FOUND");
            }
            const headings = await reviewHeadingMap(root);
            return { review: projectConnectedReview(review, grant, headings) };
          },
        }),
      );
      continue;
    }

    if (name === "get_period_pack") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: ({ args, grant }) => {
            const scope = typeof args.scope === "string" ? args.scope : "overall";
            return isGranted(scope, grant) ? null : grantRefusal("FORBIDDEN");
          },
          run: (ctx) => executeReviewTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const pack = (result as { pack: PeriodPack }).pack;
            return { pack: projectConnectedPack(pack, grant) };
          },
        }),
      );
      continue;
    }

    if (name === "write_review") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: ({ args, grant }) =>
            allowWriteDomains([args.scope as string | null | undefined], grant),
          run: (ctx) => executeReviewTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: async (result, { root, grant }) => {
            if (isToolError(result)) return result;
            const out = result as {
              review?: ReviewRecord | null;
              page?: unknown;
              scope?: unknown;
            };
            if (!out.review) return result;
            if (!connectedReviewVisible(out.review.scopes, grant)) {
              return grantRefusal("NOT_FOUND");
            }
            const headings = await reviewHeadingMap(root);
            return {
              ...out,
              review: projectConnectedReview(out.review, grant, headings),
            };
          },
        }),
      );
      continue;
    }

    // Companion-only review tools: unlock_review, get/write review skill/template
    const isRead = name === "get_review_skill" || name === "get_review_template";
    specs.push(
      spec(name, {
        access: isRead ? "read" : "write",
        ...(name === "unlock_review"
          ? { connectedGate: () => grantRefusal("FORBIDDEN") }
          : {}),
        run: (ctx) => executeReviewTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── Metrics tools ─────────────────────────────────────────────────────────
  for (const def of METRICS_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_metrics") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireOptionalGrantedDomainRead,
          run: (ctx) => executeMetricsTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const listed = result as {
              metrics: Array<{ domainSlug: string }>;
              problems: Array<{ file?: string }>;
            };
            return {
              metrics: listed.metrics.filter((m) => isGranted(m.domainSlug, grant)),
              problems: listed.problems.filter((problem) => {
                const match = /^domains\/([^/]+)\//.exec(problem.file ?? "");
                return match ? isGranted(match[1], grant) : false;
              }),
            };
          },
        }),
      );
      continue;
    }

    if (name === "get_metrics_summary") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireGrantedDomainRead,
          run: (ctx) =>
            executeMetricsTool(
              ctx.root,
              ctx.actor,
              name,
              ctx.args,
              ctx.grant ? { areaScopedSignals: true } : undefined,
            ),
        }),
      );
      continue;
    }

    if (name === "define_metric") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: ({ args, grant }) => {
            if (!connectedWriteDomainsAllowed([args.domainSlug as string | null | undefined], grant)) {
              return grantRefusal("FORBIDDEN");
            }
            if (args.source === "signals" && args.signalScope !== "area") {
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
          },
          run: (ctx) => executeMetricsTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    // log_metric
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: requireGrantedDomainWrite,
        run: (ctx) => executeMetricsTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── Capture tools ─────────────────────────────────────────────────────────
  for (const def of CAPTURE_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: "write",
        run: (ctx) => executeCaptureTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  // ── Script block tools ────────────────────────────────────────────────────
  for (const def of SCRIPT_TOOL_DEFS) {
    const isRead = def.name === "run_script_block";
    specs.push(
      spec(def.name, {
        access: isRead ? "read" : "write",
        connectedGate: isRead ? requireGrantedDomainRead : requireGrantedDomainWrite,
        run: (ctx) => executeScriptTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  // ── Project tools ─────────────────────────────────────────────────────────
  for (const def of PROJECT_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_projects") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireOptionalGrantedDomainRead,
          run: (ctx) => executeProjectReadTool(ctx.root, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const { projects } = result as { projects: Array<Record<string, unknown>> };
            const visible = projects.filter(
              (project) => typeof project.domainSlug === "string" && isGranted(project.domainSlug, grant),
            );
            return { projects: visible, total: visible.length };
          },
        }),
      );
      continue;
    }

    if (name === "get_project") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeProjectReadTool(ctx.root, name, ctx.args),
          projectConnected: (result, { grant }) => {
            const err = normalizeNotFound(result);
            if (err) return err;
            const projected = projectConnectedProjectRead(result as Record<string, unknown>, grant);
            return projected ?? grantRefusal("NOT_FOUND");
          },
        }),
      );
      continue;
    }

    // create_project, update_project, close_project
    specs.push(
      spec(name, {
        access: "write",
        connectedGate:
          name === "create_project"
            ? requireGrantedDomainWrite
            : async ({ root, args, grant }) => {
                const id = typeof args.id === "string" ? args.id : "";
                const loaded = id ? await projectGet(root, id) : null;
                if (!loaded || !loaded.ok) return null;
                if (!loaded.value.domainSlug) return grantRefusal("FORBIDDEN");
                if (name === "close_project") {
                  return allowWriteDomains([loaded.value.domainSlug], grant);
                }
                return allowWriteDomains([loaded.value.domainSlug, ...namedDomain(args)], grant);
              },
        run: async (ctx) => {
          const argErr = projectToolArgumentError(name, ctx.args);
          if (argErr) return { error: { code: "MALFORMED", message: argErr } };
          const cmd = commandForProjectTool(name, ctx.args);
          if (!cmd) return { error: { code: "MALFORMED", message: `Unknown tool ${name}` } };
          return proposeProjectDecision(ctx.root, cmd, ctx.actor);
        },
      }),
    );
  }

  // ── Database & Decision list tools ────────────────────────────────────────
  for (const def of DATABASE_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_databases") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireOptionalGrantedDomainRead,
          run: (ctx) => executeDatabaseTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const { kits, databases } = result as {
              kits: Array<{ domainSlug: string }>;
              databases: Array<{ domainSlug: string }>;
            };
            return {
              kits: kits.filter((k) => isGranted(k.domainSlug, grant)),
              databases: databases.filter((d) => isGranted(d.domainSlug, grant)),
            };
          },
        }),
      );
      continue;
    }

    if (name === "get_database" || name === "list_rows" || name === "get_row") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireGrantedDomainRead,
          run: (ctx) => executeDatabaseTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    if (name === "list_decisions") {
      specs.push(
        spec(name, {
          access: "read",
          run: async (ctx) => {
            if (!ctx.grant) {
              return executeDatabaseTool(ctx.root, ctx.actor, name, ctx.args);
            }
            const listed = await listDecisions(ctx.root);
            if (!listed.ok) return { error: { code: "FAILED", message: listed.error } };
            // A Decision in an area the operator locked or archived after
            // pairing is no longer the agent's to read, even though the grant
            // still names the area; the same fence the read tools apply.
            const liveSlugs = await liveAreaSlugs(ctx.root);
            let items = listed.value.filter(
              (d) =>
                connectedDecisionVisible(d, ctx.grant!) &&
                d.domainSlugs.every((slug) => liveSlugs.has(slug)),
            );
            if (typeof ctx.args.status === "string") {
              items = items.filter((d) => d.status === ctx.args.status);
            }
            const limit =
              typeof ctx.args.limit === "number" && ctx.args.limit >= 1 && ctx.args.limit <= 100
                ? ctx.args.limit
                : 20;
            const ordered = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
            return {
              decisions: ordered.slice(0, limit).map((d) => ({
                id: d.id,
                status: d.status,
                proposedTitle: d.proposedTitle,
                createdAt: d.createdAt,
                reason: d.reason,
                amended: d.amendedAt !== null,
              })),
            };
          },
        }),
      );
      continue;
    }

    // All database writes: upsert_row, insert_rows, delete_row, create_database,
    // add_column, add_column_option, delete_database, merge_databases
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: requireGrantedDomainWrite,
        run: (ctx) => executeDatabaseTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── View & Dashboard tools ────────────────────────────────────────────────
  for (const def of VIEW_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_views") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireGrantedDomainRead,
          run: (ctx) => executeViewTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    if (name === "preview_view") {
      specs.push(
        spec(name, {
          access: "read",
          acceptStringifiedObjectFields: ["spec"],
          connectedGate: ({ args, grant }) => {
            if (!isGranted(args.domainSlug, grant)) return grantRefusal("NOT_FOUND");
            const board = args.boardSlug as string | null | undefined;
            const overview = board === undefined || board === null || board === "null";
            if (!overview && !connectedBoardAllowed(board, grant)) return grantRefusal("NOT_FOUND");
            return null;
          },
          run: (ctx) => executeViewTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { args }) => {
            const board = args.boardSlug as string | null | undefined;
            const overview = board === undefined || board === null || board === "null";
            return overview ? withoutBoardAdvisory(result) : result;
          },
        }),
      );
      continue;
    }

    if (name === "get_dashboard") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: ({ args, grant }) => {
            const board = args.domainSlug as string | null | undefined;
            if (!connectedBoardAllowed(board, grant)) {
              return board === undefined || board === null || board === "null"
                ? grantRefusal("FORBIDDEN")
                : grantRefusal("NOT_FOUND");
            }
            return null;
          },
          run: (ctx) => executeViewTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    if (name === "get_view") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeViewTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    if (name === "save_view") {
      specs.push(
        spec(name, {
          access: "write",
          acceptStringifiedObjectFields: ["spec"],
          connectedGate: ({ args, grant }) => {
            const board = args.boardSlug === undefined ? null : (args.boardSlug as string | null);
            return allowWriteDomains([args.domainSlug as string | null | undefined, board], grant);
          },
          run: (ctx) => executeViewTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    // arrange_dashboard
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: ({ args, grant }) =>
          allowWriteDomains(
            [args.domainSlug === undefined ? undefined : (args.domainSlug as string | null)],
            grant,
          ),
        run: (ctx) => executeViewTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── Daily note tools (companion-only, read-only) ──────────────────────────
  for (const def of DAILY_NOTE_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: "read",
        run: (ctx) => executeDailyNoteTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  // ── Page tools ────────────────────────────────────────────────────────────
  for (const def of PAGE_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_pages") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireOptionalGrantedDomainRead,
          run: (ctx) => executePageTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const { pages } = result as { pages: Array<{ domainSlug: string }> };
            const visible = pages.filter((entry) => isGranted(entry.domainSlug, grant));
            return { pages: visible, total: visible.length };
          },
        }),
      );
      continue;
    }

    if (name === "get_page") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireGrantedDomainRead,
          run: (ctx) => executePageTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    // create_page, update_page
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: requireGrantedDomainWrite,
        run: (ctx) => executePageTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── Signal / Notebox tools ────────────────────────────────────────────────
  for (const def of SIGNAL_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_signals") {
      specs.push(
        spec(name, {
          access: "read",
          connectedGate: requireOptionalGrantedDomainRead,
          run: (ctx) => executeSignalTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const listed = result as {
              signals: SignalRecord[];
              total: number;
              skipped?: number;
            };
            const visible = listed.signals.filter((s) => connectedSignalVisible(s, grant));
            return { signals: visible, total: visible.length, skipped: listed.skipped ?? 0 };
          },
        }),
      );
      continue;
    }

    if (name === "get_signal") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeSignalTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            const err = normalizeNotFound(result);
            if (err) return err;
            const signal = (result as { signal?: SignalRecord }).signal;
            return signal && connectedSignalVisible(signal, grant)
              ? { signal }
              : grantRefusal("NOT_FOUND");
          },
        }),
      );
      continue;
    }

    if (name === "create_signal") {
      specs.push(
        spec(name, {
          access: "write",
          connectedGate: requireGrantedDomainWrite,
          run: (ctx) => executeSignalTool(ctx.root, ctx.actor, name, ctx.args),
        }),
      );
      continue;
    }

    // update_signal
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: async ({ root, args, grant }) => {
          const id = typeof args.id === "string" ? args.id : "";
          if (!id) return null;
          const listed = await listSignals(root);
          const existing = listed.ok
            ? listed.value.records.find((signal) => signal.id === id)
            : undefined;
          if (!existing) return null;
          if (!existing.domainSlug) return grantRefusal("FORBIDDEN");
          return allowWriteDomains([existing.domainSlug, ...namedDomain(args)], grant);
        },
        run: (ctx) => executeSignalTool(ctx.root, ctx.actor, name, ctx.args),
      }),
    );
  }

  // ── Asset / Library tools ─────────────────────────────────────────────────
  for (const def of ASSET_TOOL_DEFS) {
    const name = def.name;
    if (name === "list_assets") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeAssetTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            if (isToolError(result)) return result;
            const listed = result as { assets: Asset[] };
            return {
              assets: listed.assets
                .map((asset) => projectConnectedAsset(asset, grant))
                .filter((asset): asset is Record<string, unknown> => asset !== null),
            };
          },
        }),
      );
      continue;
    }

    if (name === "get_asset") {
      specs.push(
        spec(name, {
          access: "read",
          run: (ctx) => executeAssetTool(ctx.root, ctx.actor, name, ctx.args),
          projectConnected: (result, { grant }) => {
            const err = normalizeNotFound(result);
            if (err) return err;
            const asset = (result as { asset?: Asset }).asset;
            if (!asset) return grantRefusal("NOT_FOUND");
            const projected = projectConnectedAsset(asset, grant);
            return projected ? { asset: projected } : grantRefusal("NOT_FOUND");
          },
        }),
      );
      continue;
    }

    // create_asset, update_asset, link_area, delete_asset
    specs.push(
      spec(name, {
        access: "write",
        connectedGate: async ({ root, args, grant }) => {
          if (name === "create_asset") {
            if (typeof args.sourcePath === "string" && args.sourcePath.trim()) {
              return grantRefusal("FORBIDDEN");
            }
            const slugs = Array.isArray(args.areaSlugs) ? (args.areaSlugs as string[]) : [];
            return allowWriteDomains(slugs, grant);
          }
          if (name === "update_asset") {
            const id = typeof args.id === "string" ? args.id : "";
            if (!id) return null;
            const found = await getAsset(root, id);
            if (!found.ok) return null;
            const current = found.value.areaSlugs;
            if (!current.some((slug) => grant.domainSlugs.includes(slug))) {
              return grantRefusal("FORBIDDEN");
            }
            if (Array.isArray(args.areaSlugs)) {
              if (!connectedWriteDomainsAllowed(args.areaSlugs as string[], grant)) {
                return grantRefusal("FORBIDDEN");
              }
              const requested = args.areaSlugs as string[];
              const stripsOutsider = current.some(
                (slug) => !grant.domainSlugs.includes(slug) && !requested.includes(slug),
              );
              return stripsOutsider ? grantRefusal("FORBIDDEN") : null;
            }
            return null;
          }
          if (name === "link_area") {
            const assetId = typeof args.assetId === "string" ? args.assetId : "";
            if (assetId) {
              const found = await getAsset(root, assetId);
              if (!found.ok) return null;
              if (!found.value.areaSlugs.some((slug) => grant.domainSlugs.includes(slug))) {
                return grantRefusal("FORBIDDEN");
              }
            }
            return allowWriteDomains([args.areaSlug as string | null | undefined], grant);
          }
          // delete_asset
          const assetId = typeof args.id === "string" ? args.id : "";
          if (assetId) {
            const found = await getAsset(root, assetId);
            if (!found.ok) return null;
            if (!found.value.areaSlugs.some((slug) => grant.domainSlugs.includes(slug))) {
              return grantRefusal("FORBIDDEN");
            }
          }
          return null;
        },
        run: (ctx) =>
          executeAssetTool(
            ctx.root,
            ctx.actor,
            name,
            ctx.args,
            ctx.grant ? { dedupeWithin: ctx.grant.domainSlugs } : undefined,
          ),
        projectConnected: (result, { grant }) => {
          const written = (result as { asset?: unknown }).asset;
          if (written && typeof written === "object") {
            const projected = projectConnectedAsset(written as Asset, grant);
            if (!projected) return grantRefusal("FORBIDDEN");
            return { ...(result as Record<string, unknown>), asset: projected };
          }
          return result;
        },
      }),
    );
  }

  // ── Companion brief tools (companion-only) ────────────────────────────────
  for (const def of COMPANION_BRIEF_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: def.name === "get_companion_brief" ? "read" : "write",
        run: (ctx) => executeCompanionBriefTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  // ── Define wing tools (companion-only) ────────────────────────────────────
  for (const def of DEFINE_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: "read",
        run: (ctx) => executeDefineTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  // ── Onboarding tools (companion-only) ─────────────────────────────────────
  for (const def of ONBOARDING_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: "write",
        run: (ctx) => executeOnboardingTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  // ── Phone queue tools (companion-only) ────────────────────────────────────
  for (const def of PHONE_TOOL_DEFS) {
    specs.push(
      spec(def.name, {
        access: def.name === "list_phone_drafts" ? "read" : "write",
        run: (ctx) => executePhoneTool(ctx.root, ctx.actor, def.name, ctx.args),
      }),
    );
  }

  return specs;
}

/**
 * Single authoritative registry of every MCP tool the app serves.
 * Enforces completeness at load time: every tool in `ALL_TOOL_DEFS` +
 * `THEME_TOOL_DEFS` MUST have exactly one `ToolSpec`.
 */
export const TOOL_REGISTRY: ReadonlyMap<string, ToolSpec> = (() => {
  const map = new Map<string, ToolSpec>();
  for (const entry of buildToolSpecs()) {
    if (map.has(entry.name)) {
      throw new Error(`Duplicate ToolSpec registered: ${entry.name}`);
    }
    map.set(entry.name, entry);
  }
  const missing = [...DEF_BY_NAME.keys()].filter((name) => !map.has(name));
  if (missing.length > 0) {
    throw new Error(`Unregistered MCP tools: ${missing.join(", ")}`);
  }
  return map;
})();
