import type {
  Project,
  ProjectDelegationConfig,
  ProjectRoutingRule,
  ProjectWorkshopConnectorKind,
  ProjectWorkshopMachine,
} from "./types.ts";

/** Safe empty delegation config used when a project file carries none yet. */
export function defaultProjectDelegation(): ProjectDelegationConfig {
  return {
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
}

export function projectDelegationOf(
  project: Pick<Project, "delegation"> | null | undefined,
): ProjectDelegationConfig {
  if (!project?.delegation) return defaultProjectDelegation();
  return {
    ...defaultProjectDelegation(),
    ...project.delegation,
    rules: Array.isArray(project.delegation.rules) ? project.delegation.rules : [],
    runs: Array.isArray(project.delegation.runs) ? project.delegation.runs : [],
  };
}

export type ResolvedTaskRoute = {
  connector: ProjectWorkshopConnectorKind;
  provider: string | null;
  model: string | null;
  machine: ProjectWorkshopMachine;
  rule: ProjectRoutingRule | null;
  reason: string;
  instruction: string | null;
};

/**
 * Split a rule's `match` string into lowercase trigger tokens/phrases.
 * Supports comma-separated phrases ("UI design, architecture, spec") or plain
 * keywords ("bugfix").
 */
function ruleTriggers(match: string): string[] {
  return match
    .split(/[,;|]+/)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}

/**
 * Deterministic project triage: evaluates a project's Playbook routing rules
 * in order against the task's title and notes, falling back to the project's
 * default connector/provider/model.
 */
export function resolveTaskRoute(
  task: { title: string; notes?: string },
  project: Pick<Project, "delegation">,
): ResolvedTaskRoute {
  const cfg = projectDelegationOf(project);
  const haystack = `${task.title} ${task.notes ?? ""}`.toLowerCase();

  for (const rule of cfg.rules) {
    const triggers = ruleTriggers(rule.match);
    const matchedTrigger = triggers.find((trigger) => haystack.includes(trigger));
    if (matchedTrigger) {
      return {
        connector: rule.connector,
        provider: rule.provider ?? cfg.defaultProvider,
        model: rule.model ?? cfg.defaultModel,
        machine: rule.machine ?? cfg.defaultMachine,
        rule,
        reason: `Matched rule "${rule.match}" (${matchedTrigger})`,
        instruction: rule.instruction ?? null,
      };
    }
  }

  return {
    connector: cfg.connector,
    provider: cfg.defaultProvider,
    model: cfg.defaultModel,
    machine: cfg.defaultMachine,
    rule: null,
    reason: "Project default workshop route",
    instruction: null,
  };
}

/**
 * Compose the full workshop kickoff prompt sent to an ADE connector (such as
 * a spawned Cloudroom thread) so the worker agent inherits the task, project
 * context, repositories, and the operator's living Playbook corpus.
 */
export function buildWorkshopPrompt(input: {
  task: { id: string; title: string; notes?: string; column?: string };
  project: Project;
  route: Pick<ResolvedTaskRoute, "reason" | "instruction">;
  extraNote?: string;
}): string {
  const cfg = projectDelegationOf(input.project);
  const lines: string[] = [
    `Delegated from LifeQuest Project HQ: ${input.project.title}`,
    "",
    `## Task`,
    `- Task ID: ${input.task.id}`,
    `- Title: ${input.task.title}`,
    ...(input.task.column ? [`- Column: ${input.task.column}`] : []),
    ...(input.task.notes?.trim() ? [`- Notes: ${input.task.notes.trim()}`] : []),
    "",
    `## Project Context`,
    ...(input.project.summary.trim() ? [`- Summary: ${input.project.summary.trim()}`] : []),
    ...(input.project.stateNote.trim()
      ? [`- Where it stands: ${input.project.stateNote.trim()}`]
      : []),
    ...(input.project.nextAction?.trim()
      ? [`- Next action: ${input.project.nextAction.trim()}`]
      : []),
    ...(input.project.repoUrls.length > 0
      ? [`- Repositories: ${input.project.repoUrls.join(", ")}`]
      : []),
  ];

  if (cfg.managerAgentName) {
    lines.push(`- Assigned Manager: ${cfg.managerAgentName}`);
  }
  lines.push(`- Routing decision: ${input.route.reason}`);

  if (input.route.instruction?.trim()) {
    lines.push("", "## Routing Rule Instruction", input.route.instruction.trim());
  }

  if (cfg.playbookMarkdown.trim()) {
    lines.push("", "## Project Playbook (Operator Preferences)", cfg.playbookMarkdown.trim());
  }

  if (input.project.bodyMarkdown.trim()) {
    const body = input.project.bodyMarkdown.trim();
    lines.push(
      "",
      "## Project Context Document",
      body.length > 3000 ? `${body.slice(0, 2997)}...` : body,
    );
  }

  if (input.extraNote?.trim()) {
    lines.push("", "## Operator Note for This Run", input.extraNote.trim());
  }

  lines.push(
    "",
    "## Report Back",
    "Complete the task cleanly, verify your changes, and end with a concise summary of what changed, what was verified, and any open questions or next steps.",
  );

  return lines.join("\n");
}
