import { randomUUID } from "node:crypto";
import {
  buildWorkshopPrompt,
  projectDelegationOf,
  resolveTaskRoute,
  type MapCommand,
  type Project,
  type ProjectRoutingRule,
  type ProjectUpdatePatch,
  type ProjectWorkshopConnectorKind,
  type ProjectWorkshopRun,
  type Result,
  type Task,
} from "@lifequest/vault-core";
import { cloudroomConnector } from "./cloudroom-connector.ts";
import type {
  WorkshopApplyReportInput,
  WorkshopConnector,
  WorkshopConnectorInfo,
  WorkshopDelegateInput,
  WorkshopDelegateResult,
  WorkshopWorkspaceOption,
} from "./types.ts";

const connectors = new Map<ProjectWorkshopConnectorKind, WorkshopConnector>([
  [cloudroomConnector.id, cloudroomConnector],
]);

/** Register an additional ADE workshop connector plugin at runtime. */
export function registerWorkshopConnector(connector: WorkshopConnector): void {
  connectors.set(connector.id, connector);
}

export function getWorkshopConnector(
  id: ProjectWorkshopConnectorKind,
): WorkshopConnector | null {
  return connectors.get(id) ?? null;
}

export async function listWorkshopConnectors(): Promise<WorkshopConnectorInfo[]> {
  const infos: WorkshopConnectorInfo[] = [];
  for (const connector of connectors.values()) {
    infos.push(await connector.status());
  }
  return infos;
}

export async function listWorkshopWorkspaces(
  connectorId: ProjectWorkshopConnectorKind,
): Promise<Result<WorkshopWorkspaceOption[]>> {
  const connector = getWorkshopConnector(connectorId);
  if (!connector) {
    return { ok: false, error: `Unknown workshop connector: ${connectorId}` };
  }
  return connector.listWorkspaces();
}

export type WorkshopVaultBridge = {
  getProject: (id: string) => Promise<Result<Project>>;
  updateProject: (id: string, patch: ProjectUpdatePatch) => Promise<Result<Project>>;
  getTasks: () => Promise<Result<Task[]>>;
  applyMapCommand: (command: MapCommand) => Promise<Result<unknown>>;
};

/**
 * Resolve routing via the project's Playbook rules (or operator overrides),
 * spawn the task in the selected ADE workshop connector, persist the run record
 * on the project file, and move the task card to In-progress.
 */
export async function delegateTaskToWorkshop(
  bridge: WorkshopVaultBridge,
  input: WorkshopDelegateInput,
): Promise<Result<WorkshopDelegateResult>> {
  const loaded = await bridge.getProject(input.projectId);
  if (!loaded.ok) return loaded;
  const project = loaded.value;

  const tasksRes = await bridge.getTasks();
  if (!tasksRes.ok) return tasksRes;
  const task = tasksRes.value.find((t) => t.id === input.taskId);
  if (!task) return { ok: false, error: `Task not found: ${input.taskId}` };

  const cfg = projectDelegationOf(project);
  const autoRoute = resolveTaskRoute(task, project);

  const connectorId = input.connector ?? autoRoute.connector;
  const connector = getWorkshopConnector(connectorId);
  if (!connector) {
    return {
      ok: false,
      error: `Workshop connector "${connectorId}" is not installed.`,
    };
  }

  const workspaceRef = (input.workspaceRef ?? cfg.workspaceRef ?? "").trim();
  const machine = input.machine ?? autoRoute.machine;
  const provider =
    input.provider !== undefined ? input.provider : autoRoute.provider;
  const model = input.model !== undefined ? input.model : autoRoute.model;

  const prompt = buildWorkshopPrompt({
    task,
    project,
    route: {
      reason: autoRoute.reason,
      instruction: input.saveAsRule?.instruction ?? autoRoute.instruction,
    },
    extraNote: input.extraNote,
  });

  const spawned = await connector.spawnRun({
    workspaceRef,
    machine,
    provider,
    model,
    title: `${project.title} · ${task.title}`,
    prompt,
  });
  if (!spawned.ok) return spawned;

  const now = new Date().toISOString();
  let nextRules: ProjectRoutingRule[] = cfg.rules;
  let savedRuleId: string | null = autoRoute.rule?.id ?? null;
  let savedRuleSummary: string | null = autoRoute.rule?.match ?? null;

  if (input.saveAsRule && input.saveAsRule.match.trim()) {
    const newRule: ProjectRoutingRule = {
      id: `rule-${randomUUID().slice(0, 8)}`,
      match: input.saveAsRule.match.trim(),
      connector: connectorId,
      provider: provider?.trim() || null,
      model: model?.trim() || null,
      machine,
      instruction: input.saveAsRule.instruction?.trim() || null,
    };
    nextRules = [newRule, ...cfg.rules];
    savedRuleId = newRule.id;
    savedRuleSummary = newRule.match;
  }

  const run: ProjectWorkshopRun = {
    id: `run-${randomUUID().slice(0, 8)}`,
    taskId: task.id,
    taskTitle: task.title,
    connector: connectorId,
    externalId: spawned.value.externalId,
    provider: provider?.trim() || null,
    model: model?.trim() || null,
    machine,
    ruleId: savedRuleId,
    ruleSummary: savedRuleSummary,
    status: spawned.value.status,
    report: null,
    startedAt: now,
    updatedAt: now,
  };

  const nextDelegation = {
    ...cfg,
    ...(workspaceRef && !cfg.workspaceRef ? { workspaceRef } : {}),
    rules: nextRules,
    runs: [run, ...cfg.runs].slice(0, 50),
  };

  const updated = await bridge.updateProject(project.id, {
    delegation: nextDelegation,
  });
  if (!updated.ok) return updated;

  // Move the Kanban card to In-progress so the board reflects live workshop work.
  if (task.column !== "in-progress" && task.column !== "done") {
    await bridge.applyMapCommand({
      type: "moveTask",
      id: task.id,
      column: "in-progress",
    });
  }

  return { ok: true, value: { project: updated.value, run } };
}

/** Poll the ADE connector for an existing run's status + latest report and save it. */
export async function syncWorkshopRun(
  bridge: WorkshopVaultBridge,
  projectId: string,
  runId: string,
): Promise<Result<WorkshopDelegateResult>> {
  const loaded = await bridge.getProject(projectId);
  if (!loaded.ok) return loaded;
  const project = loaded.value;
  const cfg = projectDelegationOf(project);
  const existing = cfg.runs.find((r) => r.id === runId);
  if (!existing) return { ok: false, error: `Workshop run not found: ${runId}` };

  const connector = getWorkshopConnector(existing.connector);
  if (!connector) {
    return {
      ok: false,
      error: `Workshop connector "${existing.connector}" is not installed.`,
    };
  }

  const checked = await connector.checkRun(existing.externalId);
  if (!checked.ok) return checked;

  const updatedRun: ProjectWorkshopRun = {
    ...existing,
    status: checked.value.status,
    report: checked.value.report ?? existing.report,
    updatedAt: new Date().toISOString(),
  };

  const updated = await bridge.updateProject(project.id, {
    delegation: {
      ...cfg,
      runs: cfg.runs.map((r) => (r.id === runId ? updatedRun : r)),
    },
  });
  if (!updated.ok) return updated;
  return { ok: true, value: { project: updated.value, run: updatedRun } };
}

/**
 * Operator reviews a workshop report, marks the run Done, logs the summary to
 * the project's progress timeline, and optionally moves the task to Done.
 */
export async function applyWorkshopReport(
  bridge: WorkshopVaultBridge,
  input: WorkshopApplyReportInput,
): Promise<Result<WorkshopDelegateResult>> {
  const loaded = await bridge.getProject(input.projectId);
  if (!loaded.ok) return loaded;
  const project = loaded.value;
  const cfg = projectDelegationOf(project);
  const existing = cfg.runs.find((r) => r.id === input.runId);
  if (!existing) return { ok: false, error: `Workshop run not found: ${input.runId}` };

  const updatedRun: ProjectWorkshopRun = {
    ...existing,
    status: "done",
    updatedAt: new Date().toISOString(),
  };
  const summaryNote =
    input.note?.trim() ||
    `Workshop completed "${existing.taskTitle}" (${existing.externalId})${
      existing.report ? `: ${existing.report.slice(0, 220)}` : ""
    }`;

  const updated = await bridge.updateProject(project.id, {
    delegation: {
      ...cfg,
      runs: cfg.runs.map((r) => (r.id === input.runId ? updatedRun : r)),
    },
    ...(input.progress !== undefined && input.progress !== null
      ? { progress: input.progress }
      : {}),
    addUpdate: {
      note: summaryNote,
      progress: input.progress ?? null,
    },
  });
  if (!updated.ok) return updated;

  if (input.markTaskDone) {
    await bridge.applyMapCommand({
      type: "moveTask",
      id: existing.taskId,
      column: "done",
    });
  }

  return { ok: true, value: { project: updated.value, run: updatedRun } };
}
