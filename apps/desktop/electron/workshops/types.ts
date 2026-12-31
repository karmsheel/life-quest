import type {
  Project,
  ProjectWorkshopConnectorKind,
  ProjectWorkshopMachine,
  ProjectWorkshopRun,
  ProjectWorkshopRunStatus,
  Result,
} from "@lifequest/vault-core";

export type WorkshopConnectorInfo = {
  id: ProjectWorkshopConnectorKind;
  label: string;
  available: boolean;
  detail: string;
  serverUrl?: string | null;
};

export type WorkshopWorkspaceOption = {
  id: string;
  name: string;
  path?: string | null;
};

export type WorkshopSpawnInput = {
  workspaceRef: string;
  machine: ProjectWorkshopMachine;
  provider: string | null;
  model: string | null;
  title: string;
  prompt: string;
};

export type WorkshopSpawnResult = {
  externalId: string;
  status: ProjectWorkshopRunStatus;
};

export type WorkshopCheckResult = {
  status: ProjectWorkshopRunStatus;
  report: string | null;
};

/**
 * Pluggable ADE Workshop Connector contract.
 *
 * Cloudroom is Connector #1; future ADE adapters (Cursor, Codex, Claude Code,
 * custom runners) implement this exact four-method seam without touching
 * Project HQ or the triage playbook.
 */
export interface WorkshopConnector {
  readonly id: ProjectWorkshopConnectorKind;
  readonly label: string;
  status(): Promise<WorkshopConnectorInfo>;
  listWorkspaces(): Promise<Result<WorkshopWorkspaceOption[]>>;
  spawnRun(input: WorkshopSpawnInput): Promise<Result<WorkshopSpawnResult>>;
  checkRun(externalId: string): Promise<Result<WorkshopCheckResult>>;
}

export type WorkshopDelegateInput = {
  projectId: string;
  taskId: string;
  connector?: ProjectWorkshopConnectorKind;
  workspaceRef?: string | null;
  machine?: ProjectWorkshopMachine;
  provider?: string | null;
  model?: string | null;
  extraNote?: string;
  /** Optional: save this choice as a new rule in the project's Playbook corpus. */
  saveAsRule?: {
    match: string;
    instruction?: string | null;
  } | null;
};

export type WorkshopDelegateResult = {
  project: Project;
  run: ProjectWorkshopRun;
};

export type WorkshopApplyReportInput = {
  projectId: string;
  runId: string;
  markTaskDone?: boolean;
  progress?: number | null;
  note?: string;
};
