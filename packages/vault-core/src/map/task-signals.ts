/**
 * Pure task signal derivation: importance, calendar-derived urgency,
 * soft Goal/Project inheritance, and rolling mindshare mentions.
 *
 * Shared across the desktop Task Manager, Dashboard, Phone client, and
 * companion task briefs so every surface reports the same operational truth.
 */
import { addDays, diffDays, isIsoDate } from "./dates.ts";
import type {
  IsoDate,
  Task,
  TaskMention,
  TaskMentionSource,
  TaskPriority,
} from "./types.ts";

export const TASK_MENTION_WINDOW_DAYS = 30;
export const TASK_INHERITED_DEADLINE_WINDOW_DAYS = 7;

export type TaskUrgencyLevel =
  | "overdue"
  | "today"
  | "soon"
  | "week"
  | "later"
  | "none";

export type TaskSortMode = "manual" | "priority" | "due" | "mentions";

export type TaskInheritedDeadline = {
  source: "goal" | "project";
  label: string;
  date: IsoDate;
  daysUntil: number;
  level: "overdue" | "today" | "soon";
};

export type TaskSignals = {
  /** Operator-owned priority; defaults to `"normal"` when omitted. */
  ownPriority: TaskPriority;
  /** True when the card is `"normal"` but linked to a `"high"`-priority project. */
  inheritedHigh: boolean;
  /** Linked project title when `inheritedHigh` is true. */
  inheritedProjectTitle: string | null;
  /** Numeric rank for sorting: 3 = high, 2 = inherited high, 1 = normal, 0 = low. */
  effectivePriorityRank: number;
  /** Direct due date (`links.date`) if valid YYYY-MM-DD, else null. */
  dueDate: IsoDate | null;
  /** Whole calendar days from `today` to `dueDate` (negative = overdue). */
  dueDays: number | null;
  /** Urgency state derived from `dueDate` and `today` (`"none"` for done tasks). */
  urgency: TaskUrgencyLevel;
  /** Softly surfaced deadline from linked open Goal or Project within 7 days. */
  inheritedDeadline: TaskInheritedDeadline | null;
  /** Mentions falling inside the rolling window (newest last). */
  recentMentions: TaskMention[];
  recentMentionCount: number;
};

export type TaskSignalContext = {
  today: IsoDate;
  project?: {
    title: string;
    priority?: "low" | "normal" | "high" | null;
    targetDate?: string | null;
  } | null;
  goal?: {
    name: string;
    status?: "open" | "done";
    deadline?: string | null;
  } | null;
  mentionWindowDays?: number;
};

const MENTION_SOURCE_LABELS: Record<TaskMentionSource, string> = {
  journal: "Journal",
  chat: "Chat",
  notebox: "Notebox",
  review: "Review",
};

export function mentionSourceLabel(source: TaskMentionSource): string {
  return MENTION_SOURCE_LABELS[source] ?? source;
}

export function evaluateTaskSignals(
  task: Task,
  ctx: TaskSignalContext,
): TaskSignals {
  const ownPriority: TaskPriority =
    task.priority === "high" || task.priority === "low"
      ? task.priority
      : "normal";

  const isDone = task.column === "done";

  const inheritedHigh =
    !isDone &&
    ownPriority === "normal" &&
    ctx.project?.priority === "high";
  const inheritedProjectTitle = inheritedHigh
    ? (ctx.project?.title ?? null)
    : null;

  const effectivePriorityRank =
    ownPriority === "high"
      ? 3
      : inheritedHigh
        ? 2
        : ownPriority === "normal"
          ? 1
          : 0;

  const rawDate = task.links.date;
  const dueDate = rawDate && isIsoDate(rawDate) ? rawDate : null;
  const dueDays = dueDate ? diffDays(ctx.today, dueDate) : null;

  let urgency: TaskUrgencyLevel = "none";
  if (!isDone && dueDays !== null) {
    if (dueDays < 0) urgency = "overdue";
    else if (dueDays === 0) urgency = "today";
    else if (dueDays <= 3) urgency = "soon";
    else if (dueDays <= 7) urgency = "week";
    else urgency = "later";
  }

  let inheritedDeadline: TaskInheritedDeadline | null = null;
  if (!isDone && !dueDate) {
    const candidates: Array<{
      source: "goal" | "project";
      label: string;
      date: IsoDate;
      daysUntil: number;
    }> = [];
    if (
      ctx.goal &&
      ctx.goal.status !== "done" &&
      ctx.goal.deadline &&
      isIsoDate(ctx.goal.deadline)
    ) {
      candidates.push({
        source: "goal",
        label: ctx.goal.name,
        date: ctx.goal.deadline,
        daysUntil: diffDays(ctx.today, ctx.goal.deadline),
      });
    }
    if (ctx.project?.targetDate && isIsoDate(ctx.project.targetDate)) {
      candidates.push({
        source: "project",
        label: ctx.project.title,
        date: ctx.project.targetDate,
        daysUntil: diffDays(ctx.today, ctx.project.targetDate),
      });
    }
    const approaching = candidates
      .filter((c) => c.daysUntil <= TASK_INHERITED_DEADLINE_WINDOW_DAYS)
      .sort((a, b) => a.daysUntil - b.daysUntil);
    if (approaching.length > 0) {
      const top = approaching[0];
      inheritedDeadline = {
        ...top,
        level:
          top.daysUntil < 0
            ? "overdue"
            : top.daysUntil === 0
              ? "today"
              : "soon",
      };
    }
  }

  const windowDays = ctx.mentionWindowDays ?? TASK_MENTION_WINDOW_DAYS;
  const cutoff = addDays(ctx.today, -(windowDays - 1));
  const recentMentions = (task.mentions ?? []).filter(
    (m) => isIsoDate(m.date) && m.date >= cutoff && m.date <= ctx.today,
  );

  return {
    ownPriority,
    inheritedHigh,
    inheritedProjectTitle,
    effectivePriorityRank,
    dueDate,
    dueDays,
    urgency,
    inheritedDeadline,
    recentMentions,
    recentMentionCount: recentMentions.length,
  };
}

function effectiveDueSortDays(signals: TaskSignals): number {
  if (signals.dueDays !== null) return signals.dueDays;
  if (signals.inheritedDeadline) return signals.inheritedDeadline.daysUntil;
  return Number.POSITIVE_INFINITY;
}

/**
 * Deterministic comparator for Backlog / Next 30 days sort toggles.
 * `"manual"` preserves the existing array order.
 */
export function sortTasksByMode(
  tasks: readonly Task[],
  mode: TaskSortMode,
  signalsById: ReadonlyMap<string, TaskSignals>,
): Task[] {
  if (mode === "manual") return tasks.slice();
  const order = new Map<string, number>();
  tasks.forEach((t, idx) => order.set(t.id, idx));

  return tasks.slice().sort((a, b) => {
    const sa = signalsById.get(a.id);
    const sb = signalsById.get(b.id);
    const manualCmp = (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    if (!sa || !sb) return manualCmp;

    if (mode === "priority") {
      return (
        sb.effectivePriorityRank - sa.effectivePriorityRank ||
        effectiveDueSortDays(sa) - effectiveDueSortDays(sb) ||
        sb.recentMentionCount - sa.recentMentionCount ||
        manualCmp
      );
    }
    if (mode === "due") {
      return (
        effectiveDueSortDays(sa) - effectiveDueSortDays(sb) ||
        sb.effectivePriorityRank - sa.effectivePriorityRank ||
        manualCmp
      );
    }
    if (mode === "mentions") {
      return (
        sb.recentMentionCount - sa.recentMentionCount ||
        sb.effectivePriorityRank - sa.effectivePriorityRank ||
        effectiveDueSortDays(sa) - effectiveDueSortDays(sb) ||
        manualCmp
      );
    }
    return manualCmp;
  });
}

function formatShortIso(iso: IsoDate): string {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

/** Compact chip label for a task's own `links.date`. */
export function formatTaskDueLabel(signals: TaskSignals): string | null {
  if (!signals.dueDate) return null;
  if (signals.urgency === "overdue" && signals.dueDays !== null) {
    const days = Math.abs(signals.dueDays);
    return days === 1 ? "Overdue · 1d" : `Overdue · ${days}d`;
  }
  if (signals.urgency === "today") return "Due today";
  if (signals.urgency === "soon" && signals.dueDays !== null) {
    return `Due in ${signals.dueDays}d`;
  }
  return formatShortIso(signals.dueDate);
}

/** Compact dashed-chip label for an approaching linked Goal or Project deadline. */
export function formatInheritedDeadlineLabel(
  inherited: TaskInheritedDeadline,
): string {
  const prefix = inherited.source === "goal" ? "Goal" : "Project";
  if (inherited.daysUntil < 0) {
    return `${prefix} · overdue`;
  }
  if (inherited.daysUntil === 0) {
    return `${prefix} · today`;
  }
  return `${prefix} · ${inherited.daysUntil}d`;
}

/** Tooltip text naming every recent mention in plain operational truth. */
export function formatTaskMentionTooltip(
  recentMentions: readonly TaskMention[],
  windowDays: number = TASK_MENTION_WINDOW_DAYS,
): string {
  const count = recentMentions.length;
  const parts = recentMentions
    .slice(-5)
    .reverse()
    .map((m) => `${mentionSourceLabel(m.source)} ${formatShortIso(m.date)}`);
  const suffix = count > 5 ? ` +${count - 5} more` : "";
  return `Mentioned ${count}× in last ${windowDays} days (${parts.join(", ")}${suffix})`;
}
