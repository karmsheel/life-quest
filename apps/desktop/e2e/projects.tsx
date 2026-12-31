/**
 * E2E harness page for Projects on the Execute wing (`pages/ProjectsPage`,
 * `pages/ProjectPage`) inside the real shell.
 *
 * The page under test is the real page, not a copy: `ProjectsPage` and
 * `ProjectPage` are mounted on their real routes under the real `AppShell` —
 * real `NavRail` with its wing switcher, real `WindowTitleBar` with its domain
 * tab, real `WingProvider`/`wingForPath`,
 * real CSS and real layout engine. The rail claim ("Projects is under Execute,
 * not Plan") is only meaningful in the shipped shell, so the harness renders the
 * shell the app renders.
 *
 * The vault behind it is a recording stub. Every write the page can make is
 * applied to the fixture and recorded (`window.projectsHarnessCalls`); a method
 * nothing models answers `ok(null)` and is named in
 * `window.projectsHarnessUnmodelled`. Nothing here writes a real vault.
 *
 * The fixture is deliberately uneven: four projects across the statuses (one
 * active with a two-entry timeline, one paused and unassigned, one closed, one
 * open), two linked tasks, two signals reached through those tasks, two
 * Decisions against the active project's id, and two life-log lines. A register
 * of identical rows would prove nothing about the row's own attributes, and a
 * detail page with no collated work would pass every "it rendered" check.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type {
  ConnectedAgent,
  DecisionRecord,
  DomainRecord,
  DocumentKind,
  Goal,
  LifeEvent,
  MapStoreState,
  Project,
  ProjectDelegationConfig,
  ProjectUpdate,
  ProjectWorkshopRun,
  SignalRecord,
  VaultSnapshot,
} from "@lifequest/vault-core";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import ProjectPage from "@/pages/ProjectPage";
import ProjectsPage from "@/pages/ProjectsPage";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { VaultProvider } from "@/state/VaultProvider";
import "@/styles/global.css";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Promise<Result<T>> => Promise.resolve({ ok: true as const, value });

const NOW = "2026-10-22T08:00:00.000Z";
const EARLIER = "2026-10-18T09:15:00.000Z";
const LATER = "2026-10-22T09:30:00.000Z";
const USER = { type: "user" as const };
const HERMES = { type: "agent" as const, id: "companion", name: "Hermes" };

// ── the fixture vault ────────────────────────────────────────────────────────

function doc(
  kind: DocumentKind,
  title: string,
  bodyMarkdown: string,
): DomainRecord["documents"][DocumentKind] {
  return { kind, title, locked: false, bodyMarkdown, updatedAt: NOW, mtimeMs: 0 };
}

const DOMAINS: DomainRecord[] = [
  {
    slug: "health",
    meta: {
      name: "Health",
      description: null,
      color: null,
      sortOrder: 0,
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    documents: {
      premise: doc("premise", "Beliefs & Premise", "Slow is smooth; smooth is fast."),
      principles: doc("principles", "Principles", "Never trade sleep for a workout."),
      what: doc("what", "Vision & Desire", "A calm, strong body at 60."),
      why: doc("why", "Purpose", "Make the work that only I can make."),
      how: doc("how", "Strategy (How)", "Protect the mornings; batch the admin."),
    },
  },
  {
    slug: "financial",
    meta: {
      name: "Financial",
      description: null,
      color: null,
      sortOrder: 1,
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    documents: {
      premise: doc("premise", "Beliefs & Premise", "Spend on what compounds."),
      principles: doc("principles", "Principles", "Never carry consumer debt."),
      what: doc("what", "Vision & Desire", "Nine months of runway."),
      why: doc("why", "Purpose", "Buy back my own time."),
      how: doc("how", "Strategy (How)", "One spreadsheet, no surprises."),
    },
  },
];

const GOALS: Goal[] = [
  {
    id: "g-exec",
    name: "Ship a calmer operating system",
    notes: "",
    status: "open",
    domainSlug: "health",
    deadline: "2026-12-31",
    metric: null,
    target: null,
    definitionOfDone: null,
    current: null,
  },
  {
    id: "g-money",
    name: "Rebuild the runway",
    notes: "",
    status: "open",
    domainSlug: "financial",
    deadline: null,
    metric: "months",
    target: 9,
    definitionOfDone: null,
    current: 6,
  },
];

function update(
  id: string,
  at: string,
  note: string,
  progress: number | null,
  actorName: string | null,
): ProjectUpdate {
  return { id, at, note, progress, actorName };
}

const PROJECTS: Project[] = [
  {
    id: "p-exec",
    title: "Ship the Execute wing",
    summary: "Move Projects to Execute and make it agent-readable",
    projectType: "Desktop/web",
    source: "Hermes",
    sourceUrl: "https://example.com/execute-wing",
    repoUrls: [
      "https://github.com/karmsheel/life-quest",
      "https://gitlab.com/karmsheel/vault-core",
    ],
    stateNote: "Tools landed; the wing is in progress.",
    bodyMarkdown:
      "## Context\n\nThe project's own document. The companion reads it with `get_project`.",
    goalId: "g-exec",
    domainSlug: "health",
    status: "active",
    priority: "high",
    startDate: "2026-10-01",
    targetDate: "2026-12-31",
    progress: 60,
    nextAction: "Wire the rail and ship the rig",
    delegation: {
      managerAgentId: "connected:ca-hermes",
      managerAgentName: "Hermes",
      connector: "cloudroom",
      workspaceRef: "proj_lifequest",
      defaultMachine: "local",
      defaultProvider: "opencode-go",
      defaultModel: "opencode-go:deepseek-v4.1-flash",
      playbookMarkdown:
        "Always run the E2E rig before merging.\nPrefer small, verifiable changes.",
      rules: [
        {
          id: "rule-mcp",
          match: "door, mcp",
          connector: "cloudroom",
          provider: "google",
          model: "Gemini Neon",
          machine: "cloud",
          instruction: "Prove it through the real door.",
        },
      ],
      runs: [],
    },
    updates: [
      update("u-1", EARLIER, "Kickoff and the schema landed", 25, "Hermes"),
      update("u-2", NOW, "Companion tools landed", 60, "Hermes"),
    ],
    createdAt: EARLIER,
    updatedAt: NOW,
  },
  {
    id: "p-paused",
    title: "Renew the studio lease",
    summary: "",
    projectType: "Service",
    source: null,
    sourceUrl: null,
    repoUrls: [],
    stateNote: "Waiting on the landlord's counter-offer.",
    bodyMarkdown: "",
    goalId: null,
    domainSlug: null,
    status: "paused",
    priority: "normal",
    startDate: null,
    targetDate: null,
    progress: 20,
    nextAction: null,
    updates: [],
    createdAt: EARLIER,
    updatedAt: NOW,
  },
  {
    id: "p-closed",
    title: "Retire the old CRM",
    summary: "",
    projectType: "Mobile App",
    source: "An old CRM export",
    sourceUrl: null,
    repoUrls: [],
    stateNote: "",
    bodyMarkdown: "",
    goalId: "g-money",
    domainSlug: "financial",
    status: "closed",
    priority: null,
    startDate: "2026-09-01",
    targetDate: null,
    progress: 100,
    nextAction: null,
    updates: [],
    createdAt: EARLIER,
    updatedAt: NOW,
  },
  {
    id: "p-trip",
    title: "Plan the winter trip",
    summary: "",
    projectType: "Physical product",
    source: "A travel blog",
    sourceUrl: "https://example.com/winter-trip",
    repoUrls: [],
    stateNote: "Shortlist three places by the end of the month.",
    bodyMarkdown: "",
    goalId: null,
    domainSlug: "health",
    status: "open",
    priority: "low",
    startDate: null,
    targetDate: "2027-01-15",
    progress: 0,
    nextAction: "Ask the others for dates",
    updates: [],
    createdAt: EARLIER,
    updatedAt: NOW,
  },
];

const SIGNALS: SignalRecord[] = [
  {
    id: "s-direct",
    createdAt: nowOffset(0),
    updatedAt: nowOffset(0),
    deletedAt: null,
    type: "idea",
    source: "manual",
    sourceRef: null,
    title: "Direct project note",
    body: "Tag raw captures directly to a project and promote them onto the board.",
    domainSlug: "health",
    projectId: "p-exec",
    attachment: null,
  },
  {
    id: "s-collate",
    createdAt: nowOffset(-2),
    updatedAt: nowOffset(-2),
    deletedAt: null,
    type: "idea",
    source: "manual",
    sourceRef: null,
    title: "Projects should collate",
    body: "A project page is where the work around it is read from.",
    domainSlug: "health",
    attachment: null,
  },
  {
    id: "s-rail",
    createdAt: nowOffset(-1),
    updatedAt: nowOffset(-1),
    deletedAt: null,
    type: "notice",
    source: "manual",
    sourceRef: null,
    title: null,
    body: "The rail reads Execute now.",
    domainSlug: null,
    attachment: null,
  },
];

function nowOffset(hours: number): string {
  return new Date(Date.parse(NOW) + hours * 60 * 60 * 1000).toISOString();
}

function decision(
  id: string,
  title: string,
  status: DecisionRecord["status"],
  targetId: string,
  rationale: string | null,
): DecisionRecord {
  return {
    id,
    target: { type: "project", id: targetId },
    domainSlugs: ["health"],
    status,
    title,
    rationale,
    proposedTitle: title,
    previousTitle: null,
    proposedBodyMarkdown: JSON.stringify({ type: "updateProject", id: targetId, patch: {} }),
    previousBodyMarkdown: null,
    actor: HERMES,
    createdAt: EARLIER,
    resolvedAt: status === "pending" ? null : NOW,
    reason: null,
  };
}

const DECISIONS: DecisionRecord[] = [
  decision("d-create", "Create project: Ship the Execute wing", "approved", "p-exec", null),
  decision("d-update", "Log 60% on Ship the Execute wing", "pending", "p-exec", "The tools landed."),
  // A Decision against another project must not be collated onto p-exec.
  decision("d-other", "Pause Renew the studio lease", "approved", "p-paused", null),
];

/** The tasks whose `links.projectId` is on the active project. */
function initialState(tasks: MapStoreState["tasks"]): MapStoreState {
  return {
    dayTypes: [],
    defaultWeek: {
      dayTypeByWeekday: [null, null, null, null, null, null, null],
      weeklyItems: [{ id: "w-review", text: "Weekly review" }],
    },
    years: [
      {
        year: 2026,
        status: "live",
        events: [],
        months: [],
        detachedWeeks: {},
      },
    ],
    tasks,
    liveDays: {},
    aboutMe: "",
  };
}

const TASKS: MapStoreState["tasks"] = [
  {
    id: "t-door",
    title: "Write the MCP door test",
    notes: "",
    column: "today",
    links: { projectId: "p-exec", signalId: "s-collate" },
  },
  {
    id: "t-rail",
    title: "Move Projects into the Execute rail",
    notes: "",
    column: "in-progress",
    links: { projectId: "p-exec", signalId: "s-rail" },
  },
  {
    id: "t-lease",
    title: "Chase the lease counter-offer",
    notes: "",
    column: "backlog",
    links: { projectId: "p-paused" },
  },
  {
    id: "t-unlinked",
    title: "Book the dentist",
    notes: "",
    column: "backlog",
    links: {},
  },
];

const LOG: LifeEvent[] = [
  {
    id: "e-created",
    domainSlug: "health",
    type: "project.created",
    summary: "Hermes created Ship the Execute wing",
    payload: { id: "p-exec", title: "Ship the Execute wing" },
    createdAt: EARLIER,
    actor: HERMES,
  },
  {
    id: "e-updated",
    domainSlug: "health",
    type: "project.updated",
    summary: "Hermes updated Ship the Execute wing",
    payload: { id: "p-exec", title: "Ship the Execute wing", status: "active" },
    createdAt: NOW,
    actor: HERMES,
  },
  {
    id: "e-other",
    domainSlug: null,
    type: "project.updated",
    summary: "Renew the studio lease was paused",
    payload: { id: "p-paused" },
    createdAt: NOW,
    actor: USER,
  },
];

/** Live state the bridge mutates, so a page write is observable on the next read. */
let projectsState: Project[] = structuredClone(PROJECTS);
let signalsState: SignalRecord[] = structuredClone(SIGNALS);
let tasksState: MapStoreState["tasks"] = structuredClone(TASKS);
let updateNumber = 100;
let taskNumber = 100;
let signalNumber = 100;
let runNumber = 1;

const EMPTY_DELEGATION: ProjectDelegationConfig = {
  managerAgentId: null,
  managerAgentName: null,
  connector: "cloudroom",
  workspaceRef: null,
  defaultMachine: "local",
  defaultProvider: null,
  defaultModel: null,
  playbookMarkdown: "",
  rules: [],
  runs: [],
};

const CONNECTED_AGENTS: ConnectedAgent[] = [
  {
    id: "ca-hermes",
    name: "Hermes",
    fingerprint: "sha256:harness",
    status: "active",
    access: "write",
    domainSlugs: [],
    schedule: false,
    door: "local",
    createdAt: EARLIER,
    decidedAt: EARLIER,
  },
];

function currentSnapshot(): VaultSnapshot {
  return {
    ...SNAPSHOT,
    map: initialState(clone(tasksState)),
  };
}

const SNAPSHOT: VaultSnapshot = {
  rootPath: "C:/projects-harness-vault",
  lifequest: {
    schemaVersion: 1,
    id: "projects-harness-vault",
    name: "Projects Harness",
    createdAt: NOW,
  },
  settings: {
    hermesBaseUrl: "http://127.0.0.1:1",
    theme: "dark",
    weekStartDay: "monday",
    autoApproveInserts: [],
    chatQuestions: [],
  },
  domains: DOMAINS,
  agents: [],
  decisions: DECISIONS,
  log: LOG,
  map: initialState(TASKS),
  mapError: null,
  goals: GOALS,
  goalsError: null,
  reviews: [],
  planning: [],
  weeklyFileCount: 0,
};

const SESSION = {
  id: "projects-harness-session",
  title: "Projects harness",
  preview: "Projects on the Execute wing",
  lastActive: 1_700_000_000,
};

// ── the recording bridge ─────────────────────────────────────────────────────

type Call = { method: string; args: unknown[] };

const calls: Call[] = [];
const unmodelled: string[] = [];

/**
 * Search args are JSON-cloned on the way into the transcript: some bridge
 * methods take callbacks (`onVaultDataChanged(fn)`), and a live function in the
 * transcript cannot cross `executeJavaScript` back to the driver.
 */
const jsonSafe = (value: unknown): unknown => {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch {
    return String(value);
  }
};

const record = (method: string, args: unknown[]): void => {
  calls.push({ method, args: args.map(jsonSafe) });
};

const clone = <T,>(value: T): T => structuredClone(value);

/** Apply the page's own `projectsUpdate` patch to the fixture, as the vault would. */
function applyPatch(id: string, patch: Record<string, unknown>): Project | null {
  const project = projectsState.find((entry) => entry.id === id);
  if (!project) return null;
  const fields = [
    "title",
    "summary",
    "projectType",
    "source",
    "sourceUrl",
    "repoUrls",
    "stateNote",
    "bodyMarkdown",
    "goalId",
    "domainSlug",
    "status",
    "priority",
    "startDate",
    "targetDate",
    "progress",
    "nextAction",
    "pinned",
    "sections",
    "delegation",
  ] as const;
  for (const field of fields) {
    if (patch[field] !== undefined) {
      (project as unknown as Record<string, unknown>)[field] = patch[field];
    }
  }
  const addUpdate = patch.addUpdate as { note?: string; progress?: number | null } | undefined;
  if (addUpdate && typeof addUpdate.note === "string") {
    project.updates.push({
      id: `u-${updateNumber++}`,
      at: LATER,
      note: addUpdate.note,
      progress: addUpdate.progress ?? null,
      actorName: null,
    });
  }
  project.updatedAt = LATER;
  return project;
}

const bridge: Record<string, unknown> = {
  vaultGetSnapshot: () => ok(clone(currentSnapshot())),
  vaultListRecent: () => Promise.resolve([]),
  onVaultFileChanged: () => () => undefined,
  onVaultDataChanged: () => () => undefined,
  domainGetActive: () => Promise.resolve(null),
  domainSetActive: (slug: unknown) => ok(slug ?? null),
  projectsList: () => ok({ records: clone(projectsState), skipped: 0 }),
  projectsGet: (id: unknown) => {
    const project = projectsState.find((entry) => entry.id === id);
    return project
      ? ok(clone(project))
      : Promise.resolve({ ok: false as const, error: `Project not found: ${String(id)}` });
  },
  projectsCreate: (input: unknown) => {
    const typed = input as Partial<Project>;
    const created: Project = {
      id: `p-new-${projectsState.length + 1}`,
      title: String(typed.title ?? ""),
      summary: String(typed.summary ?? ""),
      projectType: (typed.projectType as string | null) ?? null,
      source: (typed.source as string | null) ?? null,
      sourceUrl: (typed.sourceUrl as string | null) ?? null,
      repoUrls: Array.isArray(typed.repoUrls)
        ? (typed.repoUrls as string[]).filter((url) => typeof url === "string")
        : [],
      stateNote: String(typed.stateNote ?? ""),
      bodyMarkdown: String(typed.bodyMarkdown ?? ""),
      goalId: (typed.goalId as string | null) ?? null,
      domainSlug: (typed.domainSlug as string | null) ?? null,
      status: typed.status ?? "open",
      priority: (typed.priority as Project["priority"]) ?? null,
      startDate: (typed.startDate as string | null) ?? null,
      targetDate: (typed.targetDate as string | null) ?? null,
      progress: 0,
      nextAction: (typed.nextAction as string | null) ?? null,
      pinned: Boolean(typed.pinned ?? false),
      sections: Array.isArray(typed.sections) ? typed.sections : [],
      updates: [],
      createdAt: LATER,
      updatedAt: LATER,
    };
    projectsState = [created, ...projectsState];
    return ok(clone(created));
  },
  projectsUpdate: (id: unknown, patch: unknown) => {
    const updated = applyPatch(String(id), (patch ?? {}) as Record<string, unknown>);
    return updated
      ? ok(clone(updated))
      : Promise.resolve({ ok: false as const, error: `Project not found: ${String(id)}` });
  },
  mapApply: (command: unknown) => {
    const cmd = (command ?? {}) as Record<string, unknown>;
    if (cmd.type === "createTask" && typeof cmd.title === "string") {
      tasksState = [
        ...tasksState,
        {
          id: `t-new-${taskNumber++}`,
          title: cmd.title,
          notes: typeof cmd.notes === "string" ? cmd.notes : "",
          column: (cmd.column as MapStoreState["tasks"][number]["column"]) ?? "backlog",
          links: (cmd.links as MapStoreState["tasks"][number]["links"]) ?? {},
        },
      ];
    } else if (cmd.type === "moveTask" && typeof cmd.id === "string") {
      tasksState = tasksState.map((t) =>
        t.id === cmd.id
          ? { ...t, column: cmd.column as MapStoreState["tasks"][number]["column"] }
          : t,
      );
    }
    return ok(clone(currentSnapshot()));
  },
  signalChainList: () => ok({ records: clone(signalsState), skipped: 0 }),
  signalChainCreate: (input: unknown) => {
    const raw = (input ?? {}) as Record<string, unknown>;
    const created: SignalRecord = {
      id: `s-new-${signalNumber++}`,
      createdAt: LATER,
      updatedAt: LATER,
      deletedAt: null,
      type: (raw.type as SignalRecord["type"]) ?? "idea",
      source: "manual",
      sourceRef: null,
      title: typeof raw.title === "string" ? raw.title : null,
      body: typeof raw.body === "string" ? raw.body : "",
      domainSlug: typeof raw.domainSlug === "string" ? raw.domainSlug : null,
      projectId: typeof raw.projectId === "string" ? raw.projectId : null,
      attachment: null,
    };
    signalsState = [created, ...signalsState];
    return ok(clone(created));
  },
  assetsList: () => ok([]),
  // ── Phase 2: Manager agent, Playbook routing, and ADE Workshop ───────────
  connectedAgentsList: () => ok(clone(CONNECTED_AGENTS)),
  workshopConnectors: () =>
    ok([
      {
        id: "cloudroom" as const,
        label: "Cloudroom ADE",
        available: true,
        detail: "Connected (https://cloudroom.example)",
        serverUrl: "https://cloudroom.example",
      },
      {
        id: "companion" as const,
        label: "Built-in Companion",
        available: true,
        detail: "Companion chat dock ready",
        serverUrl: null,
      },
    ]),
  workshopWorkspaces: () =>
    ok([{ id: "proj_lifequest", name: "life-quest", path: "/work/life-quest" }]),
  workshopDelegate: (input: unknown) => {
    const raw = (input ?? {}) as Record<string, unknown>;
    const project = projectsState.find((entry) => entry.id === String(raw.projectId));
    if (!project) {
      return Promise.resolve({ ok: false as const, error: "Project not found" });
    }
    const task = tasksState.find((entry) => entry.id === String(raw.taskId));
    if (!task) return Promise.resolve({ ok: false as const, error: "Task not found" });
    const cfg = project.delegation ?? EMPTY_DELEGATION;
    const saveAsRule = raw.saveAsRule as
      | { match?: string; instruction?: string | null }
      | null
      | undefined;
    const savedRule =
      saveAsRule && typeof saveAsRule.match === "string" && saveAsRule.match.trim()
        ? {
            id: `rule-${runNumber}-saved`,
            match: saveAsRule.match.trim(),
            connector: (raw.connector as ProjectDelegationConfig["connector"]) ?? "cloudroom",
            provider: (raw.provider as string | null) ?? null,
            model: (raw.model as string | null) ?? null,
            machine: (raw.machine as ProjectDelegationConfig["defaultMachine"]) ?? "local",
            instruction: saveAsRule.instruction ?? null,
          }
        : null;
    const run: ProjectWorkshopRun = {
      id: `run-${runNumber}`,
      taskId: task.id,
      taskTitle: task.title,
      connector: (raw.connector as ProjectDelegationConfig["connector"]) ?? "cloudroom",
      externalId: `thr_workshop_${runNumber}`,
      provider: (raw.provider as string | null) ?? null,
      model: (raw.model as string | null) ?? null,
      machine: (raw.machine as ProjectDelegationConfig["defaultMachine"]) ?? "local",
      ruleId: savedRule ? savedRule.id : "rule-mcp",
      ruleSummary: savedRule ? savedRule.match : "door, mcp",
      status: "running",
      report: null,
      startedAt: LATER,
      updatedAt: LATER,
    };
    runNumber += 1;
    project.delegation = {
      ...cfg,
      workspaceRef: (raw.workspaceRef as string | null) ?? cfg.workspaceRef,
      rules: savedRule ? [savedRule, ...cfg.rules] : cfg.rules,
      runs: [run, ...cfg.runs],
    };
    tasksState = tasksState.map((entry) =>
      entry.id === task.id ? { ...entry, column: "in-progress" } : entry,
    );
    project.updatedAt = LATER;
    return ok(clone({ project, run }));
  },
  workshopSyncRun: (projectId: unknown, runId: unknown) => {
    const project = projectsState.find((entry) => entry.id === String(projectId));
    const run = project?.delegation?.runs.find((r) => r.id === String(runId));
    if (!project || !project.delegation || !run) {
      return Promise.resolve({ ok: false as const, error: "Run not found" });
    }
    const synced: ProjectWorkshopRun = {
      ...run,
      status: "idle",
      report:
        "Workshop report: added the MCP door test to apps/desktop/tests and the rig is green.",
      updatedAt: LATER,
    };
    project.delegation = {
      ...project.delegation,
      runs: project.delegation.runs.map((r) => (r.id === run.id ? synced : r)),
    };
    return ok(clone({ project, run: synced }));
  },
  workshopApplyReport: (input: unknown) => {
    const raw = (input ?? {}) as Record<string, unknown>;
    const project = projectsState.find((entry) => entry.id === String(raw.projectId));
    const run = project?.delegation?.runs.find((r) => r.id === String(raw.runId));
    if (!project || !project.delegation || !run) {
      return Promise.resolve({ ok: false as const, error: "Run not found" });
    }
    const done: ProjectWorkshopRun = { ...run, status: "done", updatedAt: LATER };
    project.delegation = {
      ...project.delegation,
      runs: project.delegation.runs.map((r) => (r.id === run.id ? done : r)),
    };
    if (raw.markTaskDone) {
      tasksState = tasksState.map((entry) =>
        entry.id === run.taskId ? { ...entry, column: "done" } : entry,
      );
    }
    project.updates.push({
      id: `u-${updateNumber++}`,
      at: LATER,
      note: `Workshop completed "${run.taskTitle}" (${run.externalId})`,
      progress: null,
      actorName: null,
    });
    project.updatedAt = LATER;
    return ok(clone({ project, run: done }));
  },
  // The shell's own reads: the rail's Decisions badge, the chat dock's
  // page-context board lock, and the model inventory its control row would show.
  // All are unrelated to Projects; they are modelled so a clean run really means
  // "nothing unexpected".
  decisionList: () => ok(clone(DECISIONS)),
  pinsList: () => ok({ pins: [], locked: false }),
  companionModelOptions: () =>
    ok({ providers: [], current: { model: "harness", provider: "harness" } }),
  companionSessionsList: () => ok([SESSION]),
  companionSessionCreate: () => ok(SESSION),
  companionSessionMessages: () => ok([]),
  onCompanionStream: () => () => undefined,
  onCompanionStatusChanged: () => () => undefined,
  // ThemeProvider reads the profile's theme files at mount and subscribes for
  // writes from the companion. The generic fallback below is wrong for all
  // three: `themesList` is iterated, and `onThemesChanged` hands back an
  // unsubscribe the effect calls on cleanup.
  themesList: () => ok([]),
  themeGetState: () => ok({ keptFile: null }),
  themeSyncLive: () => ok(null),
  onThemesChanged: () => () => undefined,
  receiptReady: () => ok(null),
  sessionPendingDecisions: () => ok([]),
  sessionJournalRead: () => ok({ events: [] }),
  windowChrome: {
    get: () => Promise.resolve({ overlay: true, platform: "win32" }),
    setTitleBarOverlay: () => Promise.resolve(),
    minimize: () => undefined,
    toggleMaximize: () => undefined,
    close: () => undefined,
    isMaximized: () => Promise.resolve(false),
    onMaximizeChange: () => () => undefined,
  },
};

const stubbed = new Proxy(bridge, {
  get(target, prop) {
    if (typeof prop !== "string") return undefined;
    const found = target[prop];
    if (found === undefined) {
      return (...args: unknown[]) => {
        unmodelled.push(prop);
        record(prop, args);
        return ok(null);
      };
    }
    // Only functions are wrapped for the transcript; a nested object (the
    // window-chrome bridge) has to reach the shell whole, or its methods are
    // unreachable.
    if (typeof found !== "function") return found;
    return (...args: unknown[]) => {
      record(prop, args);
      return (found as (...inner: unknown[]) => unknown)(...args);
    };
  },
  has: () => true,
});

const harness = window as unknown as {
  lifequest: unknown;
  projectsHarnessRoute?: string;
  projectsHarnessCalls?: Call[];
  projectsHarnessUnmodelled?: string[];
  projectsHarnessReady?: Promise<void>;
};
harness.lifequest = stubbed;
harness.projectsHarnessCalls = calls;
harness.projectsHarnessUnmodelled = unmodelled;

/** The page the router is on, published from an effect so it never runs ahead of the commit. */
function RouteProbe() {
  const { pathname } = useLocation();
  useEffect(() => {
    harness.projectsHarnessRoute = pathname;
  }, [pathname]);
  return null;
}

// The rig must judge the app's own palette, not a preference another harness
// left in this origin's storage: a stored light theme would repaint the page
// under the dark capture this rig is judged by.
window.localStorage.removeItem("lifequest-theme");
window.localStorage.removeItem("lifequest-skin");

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from projects.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/projects"]}>
      <RouteProbe />
      <ThemeProvider>
        <VaultProvider>
          <LiveDataProvider>
            <ChatDockProvider>
              <NavDockProvider>
                <div className="app-root">
                  <WindowTitleBar />
                  <div className="app-root__body">
                    <Routes>
                      <Route element={<AppShell />}>
                        <Route path="/projects" element={<ProjectsPage />} />
                        <Route path="/projects/:id" element={<ProjectPage />} />
                        <Route
                          path="/goals"
                          element={
                            <div className="stub-page">
                              <h1 className="stub-page__title">Goals</h1>
                            </div>
                          }
                        />
                      </Route>
                    </Routes>
                  </div>
                </div>
              </NavDockProvider>
            </ChatDockProvider>
          </LiveDataProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

/**
 * Ready means the shell AND the entry page committed: a rail that rendered
 * before the router had a page would let the first sample read an empty sheet.
 */
let settle: () => void = () => undefined;
const ready = new Promise<void>((resolve) => {
  settle = resolve;
});

const waitForShell = (): void => {
  const rail = document.querySelector(".nav-rail");
  const tabs = document.querySelector(".nav-rail__wings");
  const page = document.querySelector("[data-page-context-root] > *");
  if (!rail || !tabs || !page) {
    requestAnimationFrame(waitForShell);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => settle()));
};
requestAnimationFrame(waitForShell);

window.addEventListener("error", (event) => {
  unmodelled.push(`window error: ${String(event.message)}`);
});
window.addEventListener("unhandledrejection", (event) => {
  unmodelled.push(`unhandled rejection: ${String(event.reason)}`);
});

harness.projectsHarnessReady = ready;
