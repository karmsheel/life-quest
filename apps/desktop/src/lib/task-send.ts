import type { Goal, Project } from "@lifequest/vault-core/pure";
import {
  evaluateTaskSignals,
  formatInheritedDeadlineLabel,
  formatTaskDueLabel,
  resolveWeek,
  todayLocalIso,
  type StoreState,
  type Task,
  type TaskLinks,
  type TaskSignals,
} from "@lifequest/vault-core/map";
import { COLUMN_LABELS } from "@/components/tasks/TaskBoard";
import {
  formatProjectDay,
  PROJECT_PRIORITY_LABELS,
  PROJECT_STATUS_LABELS,
} from "@/lib/projects";

/** An area (a life domain) as the row's picker offers it: the slug, and its name. */
export type TaskAreaName = { slug: string; name: string };

/**
 * What the Act board knows about a task that the companion does not.
 *
 * The kickoff is composed here rather than inside the page so the prompt has one
 * shape no matter who hands a task over: the labels are the board's own words
 * ("In-progress", the goal's name, the week item's text), which is what the
 * agent needs to find the same card again, and the ids stay out of the prose
 * except where a tool call needs one.
 */
export type SendToAgentContext = {
  columnLabel: string;
  goalName: string | null;
  /** The project's title, as printed on the card. */
  projectName: string | null;
  /**
   * The project record itself, when the task points at one that still exists.
   * The handover brief is the one place a project is described to the agent
   * besides the project's own page, so it carries the operator's own words
   * rather than the title alone.
   */
  project: Project | null;
  areaName: string | null;
  weekItemLabel: string | null;
  signals?: TaskSignals;
};

/** The new companion session's name: the task's title, marked as a task. */
export function sendToAgentTitle(task: Task): string {
  return `Task · ${task.title}`;
}

/**
 * The week item a task points at, by its own text.
 *
 * Deliberately the same resolution TaskBoard's card uses: a day item is known by
 * its text, and a weekly item is marked with " (weekly)" while the picker offers
 * it and then stripped again for display. A link whose week or item is gone has
 * no text to show, so it resolves to null rather than a fabricated label.
 */
function weekItemLabel(
  state: StoreState,
  link: NonNullable<TaskLinks["weekItem"]>,
): string | null {
  if (!link.monday || !state.years.some((y) => y.year === link.year)) {
    return null;
  }
  const week = resolveWeek(state, link.year, link.monday);
  const dayItem = week.days.flat().find((item) => item.id === link.itemId);
  const weeklyItem = week.weeklyItems.find((item) => item.id === link.itemId);
  const label = dayItem
    ? dayItem.text
    : weeklyItem
      ? `${weeklyItem.text} (weekly)`
      : null;
  return label?.replace(/\s*\(weekly\)$/, "") ?? null;
}

/**
 * Resolve a task's links against the board's live data.
 *
 * A dangling goal keeps the "(missing)" mark the board's pickers use, so the
 * agent is told the link is broken instead of being given a bare id that looks
 * like a name. A dangling project falls back to its id, matching the contract
 * the project picker already states.
 */
export function sendToAgentContext(
  state: StoreState,
  task: Task,
  goals: Goal[],
  projects: Project[],
  areas: TaskAreaName[] = [],
): SendToAgentContext {
  const goalId = task.links.goalId;
  const goal = goalId ? goals.find((g) => g.id === goalId) : undefined;
  const projectId = task.links.projectId;
  const project = projectId
    ? projects.find((p) => p.id === projectId)
    : undefined;
  const domainSlug = task.links.domainSlug;
  const area = domainSlug
    ? areas.find((option) => option.slug === domainSlug)
    : undefined;

  const signals = evaluateTaskSignals(task, {
    today: todayLocalIso(),
    project: project ?? null,
    goal: goal ?? null,
  });

  return {
    // A column can only be a known one through the app's own writes, but a
    // hand-edited vault may hold anything; fall back to the raw id rather than
    // printing "undefined" at the agent.
    columnLabel: COLUMN_LABELS[task.column] ?? task.column,
    goalName: goalId ? (goal?.name ?? `${goalId} (missing)`) : null,
    projectName: projectId ? (project?.title ?? projectId) : null,
    project: project ?? null,
    // The area's name needs the vault's domains, which the board holds as
    // options rather than in the map state; a caller that did not hand them
    // over gets the slug, which is still the thing the agent's tools match on.
    areaName: area?.name ?? domainSlug ?? null,
    weekItemLabel: task.links.weekItem
      ? weekItemLabel(state, task.links.weekItem)
      : null,
    signals,
  };
}

/**
 * The project a handover brief describes, in the operator's own words.
 *
 * Only the fields that say something are printed: an empty summary or a project
 * with no next action adds nothing the agent can use, and a wall of "none" lines
 * buries the ones that matter.
 */
function projectLines(project: Project): string[] {
  const summary = project.summary.trim();
  const state = project.stateNote.trim();
  const next = (project.nextAction ?? "").trim();
  // A project may hold no priority; the status is always there.
  const standing = [
    PROJECT_STATUS_LABELS[project.status],
    project.priority ? PROJECT_PRIORITY_LABELS[project.priority] : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
  const lines = [
    "",
    `Project: ${project.title} — ${standing}`,
    summary ? `Project summary: ${summary}` : null,
    state ? `Where it stands: ${state}` : null,
    next ? `Project next action: ${next}` : null,
    project.targetDate
      ? `Project target: ${formatProjectDay(project.targetDate)}`
      : null,
  ];
  return lines.filter((line): line is string => line !== null);
}

/**
 * The brief a task handover carries: the card, its links, and the project it
 * belongs to.
 *
 * One builder for both doors. The Act board *sends* it as the chat's first turn;
 * the Dashboard card *prefills* the composer with the same words and lets the
 * operator add to it or press Enter. The text has to be the same either way —
 * the agent's picture of the task should not depend on which control handed it
 * over — so this function owns the shape and the delivery is the caller's.
 *
 * It carries the four things the agent cannot read off the board from its own
 * side — the id its tool calls need, the title, the notes and the column — then
 * the identity of the links, so the card it moves is the one the operator
 * pressed. A task filed under a project also brings that project's own summary,
 * standing and next action: the work is a step in the project, and the brief is
 * where the agent learns what the step is for. The last paragraph is the
 * completion gate: the board is the operator's picture of what is actually
 * finished, so `move_task` is written as a reward for genuine completion rather
 * than a step in the workflow, and a blocked agent is told to leave the card
 * where it is.
 */
export function sendToAgentKickoff(task: Task, ctx: SendToAgentContext): string {
  const notes = task.notes.trim();
  const signals =
    ctx.signals ??
    evaluateTaskSignals(task, {
      today: todayLocalIso(),
      project: ctx.project ?? null,
    });
  const priorityLine =
    signals.ownPriority !== "normal"
      ? `Priority: ${signals.ownPriority}`
      : signals.inheritedHigh && signals.inheritedProjectTitle
        ? `Priority: normal (inherited high from project ${signals.inheritedProjectTitle})`
        : null;
  const dueLabel = formatTaskDueLabel(signals);
  const dueLine = signals.dueDate
    ? `Due date: ${signals.dueDate}${dueLabel && dueLabel !== signals.dueDate ? ` (${dueLabel})` : ""}`
    : signals.inheritedDeadline
      ? `Approaching ${signals.inheritedDeadline.source} deadline: ${signals.inheritedDeadline.date} (${formatInheritedDeadlineLabel(signals.inheritedDeadline)})`
      : null;
  const mentionsLine =
    signals.recentMentionCount >= 2
      ? `Mindshare: mentioned ${signals.recentMentionCount}× in the last 30 days`
      : null;

  const linkLines = [
    priorityLine,
    dueLine,
    mentionsLine,
    ctx.areaName ? `Area: ${ctx.areaName}` : null,
    ctx.goalName ? `Goal: ${ctx.goalName}` : null,
    // The project is named once: either here, when its record is gone and the id
    // is all the board has, or by the brief's own project paragraph below.
    ctx.projectName && !ctx.project ? `Project: ${ctx.projectName}` : null,
    ctx.weekItemLabel ? `Week item: ${ctx.weekItemLabel}` : null,
  ].filter((line): line is string => line !== null);

  const lines = [
    "The operator handed this task to you. Work it as your own.",
    "",
    `Task id: ${task.id}`,
    `Title: ${task.title}`,
    `Notes: ${notes || "(none)"}`,
    `Column: ${ctx.columnLabel}`,
    ...linkLines,
    ...(ctx.project ? projectLines(ctx.project) : []),
    "",
    "Do the work the task describes, in the vault as well as in your reply. If the task is vague, make the smallest sensible version of it real rather than asking what it means.",
    "",
    `When — and only when — the task is genuinely complete, call the map tool \`move_task\` with \`id: "${task.id}"\` and \`column: "done"\` so the card moves to Done. Do not call it before the work is actually finished: the board is the operator's view of reality, and an early move misreports it. If you are blocked, leave the task where it is and say what blocked you.`,
  ];
  return lines.join("\n");
}
