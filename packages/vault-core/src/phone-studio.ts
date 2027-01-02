/**
 * The live work a paired phone may read.
 *
 * Titles and a short excerpt. Document bodies, ledger rows, and database cells
 * stay in the studio. A failure of one list leaves the others; the phone would
 * rather show a partial board than a blank one.
 */
import { listDecisions } from "./decisions.ts";
import { phoneTaskVisible, readPhoneTaskFence } from "./phone-v2.ts";
import { loadGoals } from "./goals.ts";
import { todayLocalIso } from "./map/dates.ts";
import { loadMapState } from "./map/persist.ts";
import {
  evaluateTaskSignals,
  formatInheritedDeadlineLabel,
  formatTaskDueLabel,
} from "./map/task-signals.ts";
import { projectList } from "./projects.ts";
import { PHONE_DECISION_BODY_MAX } from "./phone.ts";
import type { PhoneStudioSnapshot } from "./phone.ts";
import type { DecisionRecord, Goal, Project, Task } from "./types.ts";

const TASK_ORDER = ["today", "in-progress", "this-week", "next-30-days", "backlog"];

function excerptOf(decision: DecisionRecord): string {
  const body = decision.proposedBodyMarkdown.replace(/\s+/g, " ").trim();
  const text = body || decision.proposedTitle || decision.rationale || "";
  return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}

/**
 * What the phone may put on screen for one decision.
 *
 * The row shows the excerpt; opening it shows this. A body past the cap is
 * cut and flagged, and the door refuses to approve it — approving a decision
 * that writes a document the operator never saw is the one mistake this
 * surface must not make available.
 */
function bodyOf(decision: DecisionRecord): { body: string; bodyTruncated: boolean } {
  const raw = decision.proposedBodyMarkdown.trim();
  if (raw.length > PHONE_DECISION_BODY_MAX) {
    return { body: `${raw.slice(0, PHONE_DECISION_BODY_MAX)}…`, bodyTruncated: true };
  }
  const display = raw || decision.proposedTitle || decision.rationale || "";
  return { body: display, bodyTruncated: false };
}

function taskRank(column: string): number {
  const index = TASK_ORDER.indexOf(column);
  return index === -1 ? TASK_ORDER.length : index;
}

export async function readPhoneStudio(
  root: string,
  now = new Date(),
): Promise<PhoneStudioSnapshot> {
  const notes: string[] = [];
  // Locked and archived areas are invisible to the phone, as in the Notebox:
  // a goal, project or task filed to one is not listed, and neither is a
  // pending Decision whose areas are not live — its card carries the proposed
  // body of a document the operator has hidden. A vault whose areas cannot be
  // read hides every scoped row rather than guessing.
  const fence = await readPhoneTaskFence(root);
  const liveSlugs = fence.liveSlugs;
  const inLiveArea = (domainSlug: string | null): boolean =>
    domainSlug === null || liveSlugs.has(domainSlug);
  // Decisions without areas (day templates, review skills, pairing) are
  // vault-level and stay; every area a Decision names must be live.
  const decisionInLiveAreas = (domainSlugs: readonly string[]): boolean =>
    domainSlugs.every((slug) => liveSlugs.has(slug));

  let decisions: PhoneStudioSnapshot["decisions"] = [];
  try {
    const listed = await listDecisions(root);
    if (!listed.ok) notes.push("Decisions could not be read.");
    else {
      decisions = listed.value
        .filter(
          (row) => row.status === "pending" && decisionInLiveAreas(row.domainSlugs),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 20)
        .map((row) => ({
          id: row.id,
          title: row.title || row.proposedTitle || "Decision",
          excerpt: excerptOf(row),
          ...bodyOf(row),
          createdAt: row.createdAt,
        }));
    }
  } catch {
    notes.push("Decisions could not be read.");
  }

  let rawGoals: Goal[] = [];
  let goals: PhoneStudioSnapshot["goals"] = [];
  try {
    const loaded = await loadGoals(root);
    if (!loaded.ok) notes.push("Goals could not be read.");
    else {
      rawGoals = loaded.value;
      goals = loaded.value
        .filter((goal) => goal.status === "open" && inLiveArea(goal.domainSlug))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 20)
        .map((goal) => ({ id: goal.id, name: goal.name }));
    }
  } catch {
    notes.push("Goals could not be read.");
  }

  let rawProjects: Project[] = [];
  let projects: PhoneStudioSnapshot["projects"] = [];
  try {
    const listed = await projectList(root);
    if (!listed.ok) notes.push("Projects could not be read.");
    else {
      rawProjects = listed.value.records;
      projects = listed.value.records
        .filter(
          (project) =>
            project.status !== "done" &&
            project.status !== "closed" &&
            inLiveArea(project.domainSlug),
        )
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, 20)
        .map((project) => ({
          id: project.id,
          title: project.title,
          status: project.status,
          nextAction: project.nextAction,
        }));
    }
  } catch {
    notes.push("Projects could not be read.");
  }

  let tasks: PhoneStudioSnapshot["tasks"] = [];
  try {
    const loaded = await loadMapState(root);
    if (!loaded.ok) {
      if (loaded.error !== "ENOENT") notes.push("Tasks could not be read.");
    } else {
      const today = todayLocalIso(now);
      const goalsById = new Map(rawGoals.map((g) => [g.id, g]));
      const projectsById = new Map(rawProjects.map((p) => [p.id, p]));
      const open = loaded.value.tasks.filter(
        (task: Task) => task.column !== "done" && phoneTaskVisible(task, fence),
      );
      open.sort((a, b) => taskRank(a.column) - taskRank(b.column) || a.title.localeCompare(b.title));
      tasks = open.slice(0, 30).map((task) => {
        const signals = evaluateTaskSignals(task, {
          today,
          project: task.links.projectId
            ? projectsById.get(task.links.projectId) ?? null
            : null,
          goal: task.links.goalId
            ? goalsById.get(task.links.goalId) ?? null
            : null,
        });
        const dueLabel =
          formatTaskDueLabel(signals) ??
          (signals.inheritedDeadline
            ? formatInheritedDeadlineLabel(signals.inheritedDeadline)
            : null);
        return {
          id: task.id,
          title: task.title,
          column: task.column,
          ...(signals.ownPriority !== "normal"
            ? { priority: signals.ownPriority }
            : {}),
          ...(dueLabel ? { dueLabel } : {}),
          ...(signals.urgency !== "none" ? { urgency: signals.urgency } : {}),
          ...(signals.recentMentionCount >= 2
            ? { recentMentions: signals.recentMentionCount }
            : {}),
        };
      });
    }
  } catch {
    notes.push("Tasks could not be read.");
  }

  return {
    readAt: now.toISOString(),
    decisions,
    goals,
    projects,
    tasks,
    unavailable: notes.length > 0 ? notes.join(" ") : null,
  };
}
