import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderKanban,
  GripVertical,
  Columns3,
  Layers,
  List,
  MessageSquare,
  MoreVertical,
  PencilLine,
  Plus,
  Send,
  Target,
  Trash2,
} from "lucide-react";
import { weekOptions } from "../blueprints/weekList";
import type {
  MapCommand,
  StoreState,
  Task,
  TaskColumn,
  TaskLinks,
  TaskPriority,
  TaskSignals,
  TaskSortMode,
} from "@lifequest/vault-core/map";
import {
  evaluateTaskSignals,
  formatInheritedDeadlineLabel,
  formatTaskDueLabel,
  formatTaskMentionTooltip,
  mentionSourceLabel,
  recurringState,
  resolveWeek,
  sortTasksByMode,
  todayLocalIso,
} from "@lifequest/vault-core/map";
import type {
  Goal,
  Project,
  ProjectWorkshopRun,
  WeekStartDay,
} from "@lifequest/vault-core/pure";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/useConfirm";
import { dueStateLabel, recurrenceLabel } from "@/lib/recurring-copy";
import { resolveTaskChats } from "@/lib/task-chats";
import type { HermesSession } from "@/vite-env";
import { groupTasks } from "./groupTasks";
import { useTaskDrag } from "./useTaskDrag";

export type SendToAgentResult = { ok: true } | { ok: false; error: string };
export type TaskAreaOption = { slug: string; name: string };
export type TaskBoardView = "triage" | "ledger";
type SupplyTab = "backlog" | "next-30-days" | "done" | "recurring";

type Props = {
  state: StoreState;
  goals: Goal[];
  projects: Project[];
  areas?: TaskAreaOption[];
  weekStartDay?: WeekStartDay;
  onCommand: (command: MapCommand) => void;
  onSendToAgent?: (task: Task) => Promise<SendToAgentResult>;
  chatSessions?: readonly HermesSession[];
  onOpenChat?: (chatId: string) => void;
  initialOpenId?: string | null;
  /** Lock the board to a single project: filters tasks and auto-links newly created tasks. */
  lockedProjectId?: string;
  /** Default domain slug stamped onto tasks created on a locked project board. */
  defaultDomainSlug?: string | null;
  /** Hide the Recurring supply tab (recurring schedules are not project-linked). */
  hideRecurring?: boolean;
  /** Optional ADE Workshop delegation handler (used on Project HQ). */
  onDelegateTask?: (task: Task) => void;
  /** Latest workshop run per task id, rendered as a live status badge on cards. */
  workshopRunsByTaskId?: ReadonlyMap<string, ProjectWorkshopRun>;
  /** Click handler when the operator clicks a card's live workshop run badge. */
  onOpenWorkshopRun?: (run: ProjectWorkshopRun) => void;
};

const COLUMNS: { id: TaskColumn; label: string; hint: string }[] = [
  { id: "in-progress", label: "In-progress", hint: "Work actively underway" },
  { id: "today", label: "Today", hint: "Work for today" },
  { id: "this-week", label: "This week", hint: "Work to finish this week" },
  { id: "next-30-days", label: "Next 30 days", hint: "Rolling 30-day horizon" },
  { id: "backlog", label: "Backlog", hint: "Unscheduled work" },
  { id: "done", label: "Done", hint: "Finished work" },
];

const ACTIVE_COLUMNS: readonly TaskColumn[] = [
  "in-progress",
  "today",
  "this-week",
];

const COLUMN_BY_ID = Object.fromEntries(
  COLUMNS.map((col) => [col.id, col]),
) as Record<TaskColumn, { id: TaskColumn; label: string; hint: string }>;

export const COLUMN_LABELS = Object.fromEntries(
  COLUMNS.map((column) => [column.id, column.label]),
) as Record<TaskColumn, string>;

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
};

const SUPPLY_SORT_OPTIONS: readonly { id: TaskSortMode; label: string }[] = [
  { id: "manual", label: "Manual" },
  { id: "priority", label: "Priority" },
  { id: "due", label: "Due" },
  { id: "mentions", label: "Mindshare" },
];

/**
 * Quiet 3-bar signal glyph for explicit task priority.
 * Normal renders nothing so the board stays calm.
 */
export function TaskPriorityMark({
  priority,
  size = 11,
}: {
  priority: TaskPriority;
  size?: number;
}) {
  if (priority === "normal") return null;
  const isHigh = priority === "high";
  const label = isHigh ? "High priority" : "Low priority";
  return (
    <span
      className={`task-prio-mark task-prio-mark--${priority}`}
      role="img"
      aria-label={label}
      title={label}
      data-testid={`task-priority-${priority}`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden
      >
        <rect
          x="1"
          y="7"
          width="2.2"
          height="4"
          rx="0.6"
          fill={isHigh ? "var(--primary)" : "var(--muted-foreground)"}
        />
        <rect
          x="4.9"
          y="4.5"
          width="2.2"
          height="6.5"
          rx="0.6"
          fill={isHigh ? "var(--primary)" : "var(--border)"}
        />
        <rect
          x="8.8"
          y="1.5"
          width="2.2"
          height="9.5"
          rx="0.6"
          fill={isHigh ? "var(--primary)" : "var(--border)"}
        />
      </svg>
    </span>
  );
}

function openGoals(goals: Goal[]): Goal[] {
  return goals.filter((g) => g.status === "open");
}

function goalPickerOptions(
  goals: Goal[],
  currentId: string | undefined,
): { id: string; label: string }[] {
  const options = openGoals(goals).map((g) => ({ id: g.id, label: g.name }));
  if (!currentId) return options;
  if (options.some((g) => g.id === currentId)) return options;
  const found = goals.find((g) => g.id === currentId);
  if (!found) {
    options.push({ id: currentId, label: `${currentId} (missing)` });
  } else if (found.status === "done") {
    options.push({ id: found.id, label: `${found.name} (done)` });
  }
  return options;
}

function projectPickerOptions(
  projects: Project[],
  currentId: string | undefined,
): { id: string; label: string }[] {
  const options = projects.map((p) => ({ id: p.id, label: p.title }));
  if (!currentId) return options;
  if (options.some((p) => p.id === currentId)) return options;
  options.push({ id: currentId, label: `${currentId} (missing)` });
  return options;
}

function weekHasLinkedItem(
  state: StoreState,
  link: { year: number; monday: string; itemId: string },
): boolean {
  if (!state.years.some((y) => y.year === link.year)) return false;
  const week = resolveWeek(state, link.year, link.monday);
  return (
    week.days.some((day) => day.some((i) => i.id === link.itemId)) ||
    week.weeklyItems.some((i) => i.id === link.itemId)
  );
}

function resolvedWeekItems(
  state: StoreState,
  year: number,
  monday: string,
): { id: string; label: string }[] {
  if (!monday || !state.years.some((y) => y.year === year)) return [];
  const week = resolveWeek(state, year, monday);
  return [
    ...week.days.flatMap((items) =>
      items.map((i) => ({ id: i.id, label: i.text })),
    ),
    ...week.weeklyItems.map((i) => ({
      id: i.id,
      label: `${i.text} (weekly)`,
    })),
  ];
}

function formatTaskDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatClockStart(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function weekItemText(
  state: StoreState,
  link: { year: number; monday: string; itemId: string },
): string | null {
  const label =
    resolvedWeekItems(state, link.year, link.monday).find(
      (item) => item.id === link.itemId,
    )?.label ?? null;
  return label?.replace(/\s*\(weekly\)$/, "") ?? null;
}

export function patchTaskLinks(task: Task, patch: TaskLinks): TaskLinks {
  const next: TaskLinks = { ...task.links, ...patch };
  if ("goalId" in patch && !patch.goalId) delete next.goalId;
  if ("projectId" in patch && !patch.projectId) delete next.projectId;
  if ("domainSlug" in patch && !patch.domainSlug) delete next.domainSlug;
  if ("date" in patch && !patch.date) delete next.date;
  if ("weekItem" in patch && !patch.weekItem) delete next.weekItem;
  return next;
}

export function TaskBoard({
  state,
  goals,
  projects,
  areas = [],
  weekStartDay = "monday",
  onCommand,
  onSendToAgent,
  chatSessions = [],
  onOpenChat,
  initialOpenId = null,
  lockedProjectId,
  defaultDomainSlug = null,
  hideRecurring = false,
  onDelegateTask,
  workshopRunsByTaskId,
  onOpenWorkshopRun,
}: Props) {
  const today = todayLocalIso();
  const [view, setView] = useState<TaskBoardView>("triage");
  const [supplyTab, setSupplyTab] = useState<SupplyTab>("backlog");
  const [areaFilter, setAreaFilter] = useState<string>("");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [originFilter, setOriginFilter] = useState<"" | "operator" | "agent">("");
  const [priorityFilter, setPriorityFilter] = useState<"" | TaskPriority>("");
  const [supplySort, setSupplySort] = useState<TaskSortMode>("manual");
  const activeProjectFilter = lockedProjectId ?? projectFilter;
  const [collapsedLanes, setCollapsedLanes] = useState<Record<string, boolean>>({
    done: true,
    backlog: false,
  });

  const [title, setTitle] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [composer, setComposer] = useState<{
    column: TaskColumn;
    title: string;
  } | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLFormElement | null>(null);
  const composerOpen = composer !== null;
  const confirm = useConfirm();

  const goalsById = useMemo(
    () => new Map(goals.map((g) => [g.id, g])),
    [goals],
  );
  const projectsById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  const signalsById = useMemo(() => {
    const map = new Map<string, TaskSignals>();
    for (const task of state.tasks) {
      map.set(
        task.id,
        evaluateTaskSignals(task, {
          today,
          project: task.links.projectId
            ? projectsById.get(task.links.projectId) ?? null
            : null,
          goal: task.links.goalId ? goalsById.get(task.links.goalId) ?? null : null,
        }),
      );
    }
    return map;
  }, [state.tasks, today, projectsById, goalsById]);

  const filteredTasks = useMemo(() => {
    return state.tasks.filter((t) => {
      if (areaFilter && t.links.domainSlug !== areaFilter) return false;
      if (activeProjectFilter && t.links.projectId !== activeProjectFilter) return false;
      if (originFilter && (t.origin ?? "operator") !== originFilter) return false;
      if (priorityFilter) {
        const own = signalsById.get(t.id)?.ownPriority ?? "normal";
        if (own !== priorityFilter) return false;
      }
      return true;
    });
  }, [
    state.tasks,
    areaFilter,
    activeProjectFilter,
    originFilter,
    priorityFilter,
    signalsById,
  ]);

  const grouped = useMemo(() => groupTasks(filteredTasks), [filteredTasks]);

  // Scheduled clock times for today's tasks (from liveDays[today].blocks).
  const clockStartByTaskId = useMemo(() => {
    const map = new Map<string, number>();
    const liveDay = state.liveDays[today];
    if (!liveDay) return map;
    for (const block of liveDay.blocks) {
      if (block.source.type === "task") {
        map.set(block.source.taskId, block.startMinutes);
      }
    }
    return map;
  }, [state.liveDays, today]);

  // Read-only due recurring summary for the Supply Rail footer (LAWS/RECURRING.md).
  const dueRecurring = useMemo(() => {
    return (state.recurring ?? [])
      .filter((item) => !item.paused)
      .map((item) => ({
        item,
        dueState: recurringState(item, today, weekStartDay),
      }))
      .filter(
        (row): row is { item: typeof row.item; dueState: "overdue" | "today" } =>
          row.dueState === "overdue" || row.dueState === "today",
      );
  }, [state.recurring, today, weekStartDay]);

  const drag = useTaskDrag({
    tasks: state.tasks,
    labels: COLUMN_LABELS,
    onMove: (id, column, beforeId) => {
      onCommand({
        type: "moveTask",
        id,
        column,
        ...(beforeId ? { beforeId } : {}),
      });
    },
  });

  useEffect(() => {
    if (!initialOpenId) return;
    const target = state.tasks.find((t) => t.id === initialOpenId);
    if (!target) return;
    setOpenId(initialOpenId);
    if (
      target.column === "backlog" ||
      target.column === "next-30-days" ||
      target.column === "done"
    ) {
      setSupplyTab(target.column);
    }
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-task-id="${initialOpenId}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  }, [initialOpenId, state.tasks]);

  // Keep a valid selected task in Ledger view when tasks exist.
  const selectedLedgerTask = useMemo(() => {
    if (openId) {
      const found = filteredTasks.find((t) => t.id === openId);
      if (found) return found;
    }
    return (
      grouped["today"][0] ??
      grouped["in-progress"][0] ??
      grouped["this-week"][0] ??
      filteredTasks[0] ??
      null
    );
  }, [openId, filteredTasks, grouped]);

  function buildCreateLinks(): TaskLinks | undefined {
    const domain = areaFilter || (lockedProjectId ? defaultDomainSlug ?? "" : "");
    const project = activeProjectFilter;
    if (!domain && !project) return undefined;
    return {
      ...(domain ? { domainSlug: domain } : {}),
      ...(project ? { projectId: project } : {}),
    };
  }

  function create() {
    const trimmed = title.trim();
    if (!trimmed) return;
    const links = buildCreateLinks();
    onCommand({
      type: "createTask",
      title: trimmed,
      column: "backlog",
      ...(links ? { links } : {}),
    });
    setSupplyTab("backlog");
    setTitle("");
  }

  function createInColumn(column: TaskColumn) {
    if (!composer) return;
    const trimmed = composer.title.trim();
    if (!trimmed) return;
    const links = buildCreateLinks();
    onCommand({
      type: "createTask",
      title: trimmed,
      column,
      ...(links ? { links } : {}),
    });
    setComposer({ column, title: "" });
  }

  useEffect(() => {
    if (!composerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && composerRef.current?.contains(target)) return;
      setComposer(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setComposer(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [composerOpen]);

  async function sendToAgent(task: Task) {
    if (!onSendToAgent || sendingId) return;
    setSendError(null);
    setSendingId(task.id);
    try {
      const result = await onSendToAgent(task);
      if (!result.ok) setSendError(result.error);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : "Could not send the task to an agent",
      );
    } finally {
      setSendingId(null);
    }
  }

  function requestSendToAgent(task: Task) {
    if (!onSendToAgent || sendingId) return;
    confirm.ask({
      title: "Send to agent",
      message:
        "This starts a new session, hands this card's context to the agent, and lets it start working. The task stays on the board until the agent moves it to Done.",
      confirmLabel: "Send to agent",
      run: () => void sendToAgent(task),
    });
  }

  const total = filteredTasks.length;
  const draggingId = drag.drag?.id ?? null;
  const drop = drag.drop;

  function renderColumn(colId: TaskColumn, options?: { isSupply?: boolean }) {
    const col = COLUMN_BY_ID[colId];
    const isSupply = options?.isSupply === true;
    const sortableSupply =
      isSupply && (colId === "backlog" || colId === "next-30-days");
    const tasks =
      sortableSupply && supplySort !== "manual"
        ? sortTasksByMode(grouped[colId], supplySort, signalsById)
        : grouped[colId];
    const isDropTarget = drop?.column === colId;
    const isOrigin = drag.drag?.from === colId;
    const dropsAtEnd = isDropTarget && drop?.beforeId === null;

    return (
      <section
        key={col.id}
        className={`task-column${isSupply ? " task-column--supply" : ""}${
          isDropTarget ? " is-drop-target" : ""
        }${isOrigin ? " is-drag-origin" : ""}`}
        data-column={col.id}
        title={col.hint}
        aria-label={`${col.label}, ${tasks.length} task${tasks.length === 1 ? "" : "s"}`}
      >
        {!isSupply ? (
          <header className="task-column__head">
            <span className="task-column__dot" aria-hidden />
            <h3 className="task-column__title">{col.label}</h3>
            <span className="task-column__count">{tasks.length}</span>
          </header>
        ) : null}

        {tasks.length === 0 ? (
          <p className={`task-empty${isDropTarget ? " task-empty--drop" : ""}`}>
            {isDropTarget ? "Drop here" : "No tasks"}
          </p>
        ) : (
          <ul className={`task-list${dropsAtEnd ? " is-drop-end" : ""}`}>
            {tasks.map((task) => (
              <li
                key={task.id}
                className={
                  isDropTarget && drop?.beforeId === task.id
                    ? "is-drop-before"
                    : undefined
                }
              >
                <TaskCard
                  task={task}
                  signals={
                    signalsById.get(task.id) ??
                    evaluateTaskSignals(task, { today })
                  }
                  open={openId === task.id}
                  dragging={draggingId === task.id}
                  goals={goals}
                  projects={projects}
                  areas={areas}
                  clockStart={clockStartByTaskId.get(task.id) ?? null}
                  isSupply={isSupply}
                  missingGoal={
                    Boolean(task.links.goalId) &&
                    !goals.some((g) => g.id === task.links.goalId)
                  }
                  missingWeekItem={
                    Boolean(task.links.weekItem) &&
                    !weekHasLinkedItem(state, task.links.weekItem!)
                  }
                  state={state}
                  onToggle={() =>
                    setOpenId((id) => (id === task.id ? null : task.id))
                  }
                  onCommand={onCommand}
                  onSendToAgent={
                    onSendToAgent ? () => requestSendToAgent(task) : undefined
                  }
                  onDelegateTask={
                    onDelegateTask ? () => onDelegateTask(task) : undefined
                  }
                  workshopRun={workshopRunsByTaskId?.get(task.id) ?? null}
                  onOpenWorkshopRun={onOpenWorkshopRun}
                  chatSessions={chatSessions}
                  onOpenChat={onOpenChat}
                  sendBusy={sendingId === task.id}
                  sendBlocked={sendingId !== null}
                />
              </li>
            ))}
          </ul>
        )}

        {composer?.column === col.id ? (
          <form
            ref={composerRef}
            className="task-composer"
            data-testid="task-composer"
            onSubmit={(event) => {
              event.preventDefault();
              createInColumn(col.id);
            }}
          >
            <input
              autoFocus
              value={composer.title}
              onChange={(event) =>
                setComposer({ column: col.id, title: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === "Escape") setComposer(null);
              }}
              aria-label={`New task in ${col.label}`}
              placeholder={`Add to ${col.label}…`}
              autoComplete="off"
            />
            <div className="task-composer__actions">
              <Button
                type="submit"
                variant="primary"
                className="task-composer__add"
                disabled={!composer.title.trim()}
              >
                Add
              </Button>
              <button
                type="button"
                className="task-composer__cancel"
                onClick={() => setComposer(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="task-column__add"
            onClick={() => setComposer({ column: col.id, title: "" })}
            aria-label={`Add a task to ${col.label}`}
            title={`Add a task to ${col.label}`}
          >
            <Plus size={13} aria-hidden /> Add a task
          </button>
        )}
      </section>
    );
  }

  return (
    <section
      className={`task-board task-board--${view}${drag.drag ? " is-dragging" : ""}`}
      aria-labelledby="task-board-title"
      data-view={view}
    >
      <div className="task-board__head">
        <div className="task-board__heading">
          <h2 id="task-board-title">Tasks</h2>
          <span
            className="task-board__count"
            title={`${total} task${total === 1 ? "" : "s"}`}
          >
            {total}
          </span>
          <div
            className="ui-segmented task-board__view-toggle"
            role="radiogroup"
            aria-label="Task Manager view"
          >
            <button
              type="button"
              role="radio"
              aria-checked={view === "triage"}
              className={`ui-segmented__option${view === "triage" ? " is-active" : ""}`}
              onClick={() => setView("triage")}
              data-testid="task-view-triage"
            >
              <Columns3 size={13} aria-hidden /> Triage Split
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={view === "ledger"}
              className={`ui-segmented__option${view === "ledger" ? " is-active" : ""}`}
              onClick={() => setView("ledger")}
              data-testid="task-view-ledger"
            >
              <List size={13} aria-hidden /> Horizon Ledger
            </button>
          </div>
        </div>

        <form
          className="task-create"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="New task title"
            placeholder="Add a task to Backlog…"
            autoComplete="off"
          />
          <Button
            type="submit"
            variant="primary"
            className="task-create__add"
            disabled={!title.trim()}
          >
            <Plus size={15} aria-hidden /> Add task
          </Button>
        </form>
      </div>

      {/* Filters bar */}
      <div className="task-board__filters" data-testid="task-board-filters">
        {!lockedProjectId && areas.length > 0 ? (
          <label className="task-filter">
            <span>Area</span>
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              aria-label="Filter tasks by area"
              data-testid="task-filter-area"
            >
              <option value="">All areas</option>
              {areas.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {!lockedProjectId && projects.length > 0 ? (
          <label className="task-filter">
            <span>Project</span>
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              aria-label="Filter tasks by project"
              data-testid="task-filter-project"
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="task-filter">
          <span>Priority</span>
          <select
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value as "" | TaskPriority)
            }
            aria-label="Filter tasks by priority"
            data-testid="task-filter-priority"
          >
            <option value="">All</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label className="task-filter">
          <span>Origin</span>
          <select
            value={originFilter}
            onChange={(e) =>
              setOriginFilter(e.target.value as "" | "operator" | "agent")
            }
            aria-label="Filter tasks by origin"
            data-testid="task-filter-origin"
          >
            <option value="">All</option>
            <option value="operator">Operator</option>
            <option value="agent">Agent</option>
          </select>
        </label>
        {areaFilter || projectFilter || originFilter || priorityFilter ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setAreaFilter("");
              setProjectFilter("");
              setOriginFilter("");
              setPriorityFilter("");
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      {sendError ? (
        <p className="form-error task-board__error" role="alert" data-testid="send-agent-error">
          {sendError}
        </p>
      ) : null}

      {confirm.dialog}

      <p className="visually-hidden" id="task-board-drag-hint">
        Drag a card to move it between columns. Open a card&apos;s menu and choose
        Edit details to change its column with the keyboard.
      </p>

      {view === "triage" ? (
        /* Option C: Command Triage Split */
        <div
          className="task-board__viewport task-triage"
          ref={viewportRef}
          onPointerDown={drag.onPointerDown}
          aria-describedby="task-board-drag-hint"
          data-testid="task-triage-view"
        >
          <div className="task-columns task-triage__active">
            {ACTIVE_COLUMNS.map((colId) => renderColumn(colId))}
          </div>

          <aside className="task-supply studio-panel" data-testid="task-supply-rail">
            <div
              className="ui-segmented task-supply__tabs"
              role="tablist"
              aria-label="Supply horizons"
            >
              {(
                [
                  ["backlog", `Backlog (${grouped["backlog"].length})`],
                  ["next-30-days", `30d (${grouped["next-30-days"].length})`],
                  ["done", `Done (${grouped["done"].length})`],
                  ...(!hideRecurring
                    ? ([["recurring", `Recurring (${(state.recurring ?? []).length})`]] as const)
                    : []),
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={supplyTab === tabId}
                  className={`ui-segmented__option${supplyTab === tabId ? " is-active" : ""}`}
                  onClick={() => setSupplyTab(tabId)}
                  data-testid={`task-supply-tab-${tabId}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {supplyTab === "backlog" || supplyTab === "next-30-days" ? (
              <div
                className="task-supply__sort"
                role="radiogroup"
                aria-label="Sort supply tasks"
                data-testid="task-supply-sort"
              >
                <span className="task-supply__sort-label">Sort</span>
                <div className="task-supply__sort-opts">
                  {SUPPLY_SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={supplySort === opt.id}
                      className={`task-supply__sort-btn${
                        supplySort === opt.id ? " is-active" : ""
                      }`}
                      data-testid={`task-supply-sort-${opt.id}`}
                      onClick={() => setSupplySort(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="task-supply__body">
              {supplyTab === "recurring" ? (
                <div className="task-supply__recurring" data-testid="task-supply-recurring">
                  {(state.recurring ?? []).length === 0 ? (
                    <p className="muted task-empty">
                      No recurring tasks yet. Add standing schedules below.
                    </p>
                  ) : (
                    <ul className="task-supply__rec-list">
                      {(state.recurring ?? []).map((rec) => {
                        const st = recurringState(rec, today, weekStartDay);
                        return (
                          <li key={rec.id} className="task-supply__rec-row">
                            <div className="task-supply__rec-main">
                              <span className="task-supply__rec-title">{rec.title}</span>
                              <span className="muted task-supply__rec-meta">
                                {recurrenceLabel(rec.recurrence)} · Next {rec.dueDate}
                              </span>
                            </div>
                            {rec.paused ? (
                              <span className="recurring-badge recurring-badge--paused">
                                Paused
                              </span>
                            ) : st === "overdue" || st === "today" ? (
                              <span className={`recurring-badge recurring-badge--${st}`}>
                                {dueStateLabel(st)}
                              </span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <p className="muted task-supply__rec-note">
                    Standing schedules live in Recurring tasks below — never as board cards.
                  </p>
                </div>
              ) : (
                renderColumn(supplyTab, { isSupply: true })
              )}
            </div>

            {!hideRecurring && dueRecurring.length > 0 ? (
              <div className="task-supply__due" data-testid="task-supply-due-recurring">
                <span className="task-supply__due-label">Due recurring today</span>
                <ul className="task-supply__due-list">
                  {dueRecurring.slice(0, 3).map(({ item, dueState }) => (
                    <li key={item.id} className="task-supply__due-row">
                      <span>{item.title}</span>
                      <span className={`recurring-badge recurring-badge--${dueState}`}>
                        {dueStateLabel(dueState)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </aside>
        </div>
      ) : (
        /* Option B: Horizon Lanes Ledger + Persistent Inspector */
        <div className="task-ledger" data-testid="task-ledger-view">
          <div className="task-ledger__lanes studio-panel">
            {COLUMNS.map((col) => {
              const laneTasks = grouped[col.id];
              const isCollapsed = collapsedLanes[col.id] === true;
              return (
                <section
                  key={col.id}
                  className="task-lane"
                  data-lane={col.id}
                >
                  <button
                    type="button"
                    className="task-lane__head"
                    onClick={() =>
                      setCollapsedLanes((prev) => ({
                        ...prev,
                        [col.id]: !prev[col.id],
                      }))
                    }
                    aria-expanded={!isCollapsed}
                  >
                    {isCollapsed ? (
                      <ChevronRight size={13} aria-hidden />
                    ) : (
                      <ChevronDown size={13} aria-hidden />
                    )}
                    <span
                      className={`task-lane__dot task-lane__dot--${col.id}`}
                      aria-hidden
                    />
                    <span className="task-lane__title">{col.label}</span>
                    <span className="task-lane__count">{laneTasks.length}</span>
                    {col.id === "today" ? (
                      <span className="task-lane__hint muted">
                        Synced with Daily Schedule
                      </span>
                    ) : null}
                  </button>

                  {!isCollapsed ? (
                    laneTasks.length === 0 ? (
                      <p className="muted task-lane__empty">No tasks</p>
                    ) : (
                      <ul className="task-lane__list">
                        {laneTasks.map((task) => {
                          const isSelected = selectedLedgerTask?.id === task.id;
                          const signals =
                            signalsById.get(task.id) ??
                            evaluateTaskSignals(task, { today });
                          const dueLabel = formatTaskDueLabel(signals);
                          const clockStart = clockStartByTaskId.get(task.id) ?? null;
                          const project = task.links.projectId
                            ? projects.find((p) => p.id === task.links.projectId)
                            : undefined;
                          const areaName = task.links.domainSlug
                            ? areas.find((a) => a.slug === task.links.domainSlug)?.name
                            : undefined;
                          return (
                            <li
                              key={task.id}
                              className={`task-lane__row${isSelected ? " is-selected" : ""}${
                                signals.ownPriority === "high"
                                  ? " task-lane__row--high"
                                  : signals.inheritedHigh
                                    ? " task-lane__row--inherited-high"
                                    : signals.ownPriority === "low"
                                      ? " task-lane__row--low"
                                      : ""
                              }`}
                              data-testid="task-ledger-row"
                              data-task-id={task.id}
                              data-priority={signals.ownPriority}
                            >
                              <button
                                type="button"
                                className={`task-lane__check${
                                  task.column === "done" ? " is-done" : ""
                                }`}
                                aria-label={
                                  task.column === "done"
                                    ? `Reopen ${task.title}`
                                    : `Mark ${task.title} done`
                                }
                                onClick={() =>
                                  onCommand({
                                    type: "moveTask",
                                    id: task.id,
                                    column: task.column === "done" ? "today" : "done",
                                  })
                                }
                              >
                                {task.column === "done" ? <Check size={11} aria-hidden /> : null}
                              </button>

                              <button
                                type="button"
                                className="task-lane__select"
                                onClick={() => setOpenId(task.id)}
                              >
                                <TaskPriorityMark priority={signals.ownPriority} size={11} />
                                <span className="task-lane__name">{task.title}</span>
                                {task.origin === "agent" ? (
                                  <span className="task-chip" title="Added by agent">
                                    <Bot size={10} aria-hidden /> Agent
                                  </span>
                                ) : null}
                              </button>

                              <div className="task-lane__meta">
                                {dueLabel ? (
                                  <span
                                    className={`task-chip${
                                      signals.urgency === "overdue"
                                        ? " task-chip--danger"
                                        : signals.urgency === "today" ||
                                            signals.urgency === "soon"
                                          ? " task-chip--amber"
                                          : ""
                                    }`}
                                    title={`Due ${signals.dueDate}`}
                                  >
                                    {dueLabel}
                                  </span>
                                ) : signals.inheritedDeadline ? (
                                  <span
                                    className="task-chip task-chip--soft-deadline"
                                    title={`Approaching ${signals.inheritedDeadline.source} deadline: ${signals.inheritedDeadline.label} (${signals.inheritedDeadline.date})`}
                                  >
                                    {formatInheritedDeadlineLabel(
                                      signals.inheritedDeadline,
                                    )}
                                  </span>
                                ) : null}
                                {signals.recentMentionCount >= 2 ? (
                                  <span
                                    className="task-chip task-chip--mention"
                                    title={formatTaskMentionTooltip(
                                      signals.recentMentions,
                                    )}
                                  >
                                    <span className="task-chip__mention-dot" aria-hidden />
                                    {signals.recentMentionCount}×
                                  </span>
                                ) : null}
                                {(() => {
                                  const taskChats = resolveTaskChats(task, chatSessions);
                                  if (!taskChats.primary || !onOpenChat) return null;
                                  return (
                                    <button
                                      type="button"
                                      className="task-card__chat-pill task-card__chat-pill--ledger"
                                      data-testid="task-resume-chat"
                                      data-chat-id={taskChats.primary.id}
                                      title={`Resume chat: ${taskChats.primary.title}`}
                                      onClick={() => onOpenChat(taskChats.primary!.id)}
                                    >
                                      <MessageSquare size={10} aria-hidden />
                                      <span>{taskChats.primary.title}</span>
                                      {taskChats.active.length > 1 ? (
                                        <span className="task-card__chat-count">
                                          +{taskChats.active.length - 1}
                                        </span>
                                      ) : null}
                                    </button>
                                  );
                                })()}
                                {clockStart !== null ? (
                                  <Link
                                    to="/daily"
                                    className="task-chip task-chip--clock"
                                    title="Scheduled on today's clock"
                                  >
                                    <Clock size={10} aria-hidden /> {formatClockStart(clockStart)}
                                  </Link>
                                ) : null}
                                {project ? (
                                  <span className="task-chip">{project.title}</span>
                                ) : areaName ? (
                                  <span className="task-chip">{areaName}</span>
                                ) : null}
                                {task.column !== "today" && task.column !== "done" ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    className="task-lane__move"
                                    onClick={() =>
                                      onCommand({
                                        type: "moveTask",
                                        id: task.id,
                                        column: "today",
                                      })
                                    }
                                  >
                                    → Today
                                  </Button>
                                ) : task.column === "today" && clockStart === null ? (
                                  <Link
                                    to={`/daily?placeTask=${encodeURIComponent(task.id)}`}
                                    className="task-lane__clock-link"
                                  >
                                    + Clock
                                  </Link>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )
                  ) : null}
                </section>
              );
            })}
          </div>

          <aside
            className="task-ledger__inspector studio-panel"
            data-testid="task-ledger-inspector"
          >
            {selectedLedgerTask ? (
              <>
                <div className="studio-panel__head">
                  <h2>Selected Task</h2>
                  <span className="task-chip">
                    {COLUMN_LABELS[selectedLedgerTask.column]}
                  </span>
                </div>
                <h3 className="task-ledger__inspector-title">
                  {selectedLedgerTask.title}
                </h3>
                <TaskEditor
                  task={selectedLedgerTask}
                  goals={goals}
                  projects={projects}
                  areas={areas}
                  missingWeekItem={
                    Boolean(selectedLedgerTask.links.weekItem) &&
                    !weekHasLinkedItem(state, selectedLedgerTask.links.weekItem!)
                  }
                  state={state}
                  chatSessions={chatSessions}
                  onOpenChat={onOpenChat}
                  onCommand={onCommand}
                />
                <div className="task-ledger__inspector-actions">
                  {onSendToAgent ? (
                    <Button
                      variant="raised"
                      className="task-ledger__send"
                      data-testid="task-send-agent"
                      aria-label={`Send to agent: ${selectedLedgerTask.title}`}
                      aria-busy={sendingId === selectedLedgerTask.id || undefined}
                      disabled={sendingId !== null}
                      onClick={() => requestSendToAgent(selectedLedgerTask)}
                    >
                      <Send size={13} aria-hidden />
                      Send to agent
                    </Button>
                  ) : null}
                  <div className="task-ledger__inspector-row">
                    <Button
                      type="button"
                      variant="outline"
                      to={`/daily?placeTask=${encodeURIComponent(selectedLedgerTask.id)}`}
                    >
                      <Clock size={13} aria-hidden /> Schedule on Clock
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() =>
                        onCommand({
                          type: "moveTask",
                          id: selectedLedgerTask.id,
                          column:
                            selectedLedgerTask.column === "done" ? "today" : "done",
                        })
                      }
                    >
                      {selectedLedgerTask.column === "done" ? "Reopen" : "Mark Done"}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      onCommand({ type: "deleteTask", id: selectedLedgerTask.id })
                    }
                  >
                    <Trash2 size={13} aria-hidden /> Delete task
                  </Button>
                </div>
              </>
            ) : (
              <p className="muted">Select a task to inspect details or hand it to an agent.</p>
            )}
          </aside>
        </div>
      )}

      {drag.drag
        ? createPortal(
            <div
              ref={drag.ghostRef}
              className="task-drag-ghost"
              style={{ width: drag.drag.width }}
              aria-hidden
            >
              <div className="task-drag-ghost__row">
                <span className="task-drag-ghost__grip">
                  <GripVertical size={13} />
                </span>
                <span className="task-drag-ghost__title">{drag.drag.title}</span>
              </div>
              {drop ? (
                <span className="task-drag-ghost__column">
                  {COLUMN_LABELS[drop.column]}
                </span>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      <p className="visually-hidden" role="status" aria-live="polite">
        {drag.announce}
      </p>
    </section>
  );
}

function TaskCard({
  task,
  signals,
  open,
  dragging,
  goals,
  projects,
  areas,
  clockStart,
  isSupply,
  missingGoal,
  missingWeekItem,
  state,
  onToggle,
  onCommand,
  onSendToAgent,
  onDelegateTask,
  workshopRun = null,
  onOpenWorkshopRun,
  chatSessions = [],
  onOpenChat,
  sendBusy,
  sendBlocked,
}: {
  task: Task;
  signals: TaskSignals;
  open: boolean;
  dragging: boolean;
  goals: Goal[];
  projects: Project[];
  areas: TaskAreaOption[];
  clockStart: number | null;
  isSupply: boolean;
  missingGoal: boolean;
  missingWeekItem: boolean;
  state: StoreState;
  onToggle: () => void;
  onCommand: (command: MapCommand) => void;
  onSendToAgent?: () => void;
  onDelegateTask?: () => void;
  workshopRun?: ProjectWorkshopRun | null;
  onOpenWorkshopRun?: (run: ProjectWorkshopRun) => void;
  chatSessions?: readonly HermesSession[];
  onOpenChat?: (chatId: string) => void;
  sendBusy: boolean;
  sendBlocked: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const taskChats = resolveTaskChats(task, chatSessions);
  const goal = task.links.goalId
    ? goals.find((g) => g.id === task.links.goalId)
    : undefined;
  const project = task.links.projectId
    ? projects.find((p) => p.id === task.links.projectId)
    : undefined;
  const areaName = task.links.domainSlug
    ? (areas.find((a) => a.slug === task.links.domainSlug)?.name ?? null)
    : null;
  const missingProject = Boolean(task.links.projectId) && !project;
  const weekText = task.links.weekItem
    ? weekItemText(state, task.links.weekItem)
    : null;
  const notes = task.notes.trim();
  const dueLabel = formatTaskDueLabel(signals);
  const showMeta = Boolean(
    task.links.goalId ||
      task.links.projectId ||
      task.links.domainSlug ||
      task.links.date ||
      task.links.weekItem ||
      signals.inheritedDeadline ||
      signals.recentMentionCount >= 2,
  );

  return (
    <article
      className={`task-card${open ? " is-open" : ""}${
        menuOpen ? " is-menu-open" : ""
      }${dragging ? " is-dragging" : ""}${
        signals.ownPriority === "high"
          ? " task-card--high"
          : signals.inheritedHigh
            ? " task-card--inherited-high"
            : signals.ownPriority === "low"
              ? " task-card--low"
              : ""
      }`}
      data-task-id={task.id}
      data-priority={signals.ownPriority}
      data-urgency={signals.urgency}
    >
      <div className="task-card__head">
        <span className="task-card__grip" aria-hidden title="Drag to move">
          <GripVertical size={13} />
        </span>
        <TaskPriorityMark priority={signals.ownPriority} />
        <button
          type="button"
          className="task-card__title"
          onClick={onToggle}
          aria-expanded={open}
        >
          {task.title}
        </button>
        {task.origin === "agent" ? (
          <span
            className="task-card__agent"
            data-testid="task-card-agent"
            role="img"
            aria-label="Added by agent"
            title="Added by agent"
          >
            <Bot size={11} aria-hidden />
          </span>
        ) : null}
        <TaskCardMenu
          task={task}
          priority={signals.ownPriority}
          open={menuOpen}
          detailsOpen={open}
          onToggle={() => setMenuOpen((value) => !value)}
          onClose={() => setMenuOpen(false)}
          onEdit={onToggle}
          onPriority={(priority) =>
            onCommand({ type: "updateTask", id: task.id, priority })
          }
          onDelete={() => onCommand({ type: "deleteTask", id: task.id })}
        />
      </div>

      {showMeta ? (
        <div className="task-card__meta">
          {task.links.date ? (
            <TaskChip
              icon={<CalendarDays size={11} aria-hidden />}
              label={dueLabel ?? formatTaskDate(task.links.date)}
              tone={
                signals.urgency === "overdue"
                  ? "danger"
                  : signals.urgency === "today" || signals.urgency === "soon"
                    ? "amber"
                    : "default"
              }
              testId="task-due-chip"
              title={
                signals.urgency === "overdue"
                  ? `Overdue · due ${task.links.date}`
                  : `Due ${task.links.date}`
              }
            />
          ) : signals.inheritedDeadline ? (
            <TaskChip
              icon={<CalendarDays size={11} aria-hidden />}
              label={formatInheritedDeadlineLabel(signals.inheritedDeadline)}
              tone="soft-deadline"
              testId="task-inherited-deadline-chip"
              title={`Approaching ${signals.inheritedDeadline.source} deadline: ${signals.inheritedDeadline.label} (${signals.inheritedDeadline.date})`}
            />
          ) : null}
          {signals.recentMentionCount >= 2 ? (
            <span
              className="task-chip task-chip--mention"
              data-testid="task-mention-chip"
              title={formatTaskMentionTooltip(signals.recentMentions)}
            >
              <span className="task-chip__mention-dot" aria-hidden />
              <span className="task-chip__label">
                {signals.recentMentionCount}×
              </span>
            </span>
          ) : null}
          {task.links.goalId ? (
            <TaskChip
              icon={<Target size={11} aria-hidden />}
              label={goal?.name ?? "Missing goal"}
              danger={missingGoal}
              title={
                missingGoal
                  ? "This task points at a goal that no longer exists"
                  : "Linked goal"
              }
            />
          ) : null}
          {task.links.projectId ? (
            <TaskChip
              icon={<FolderKanban size={11} aria-hidden />}
              label={
                project
                  ? signals.inheritedHigh
                    ? `${project.title} · High`
                    : project.title
                  : "Missing project"
              }
              danger={missingProject}
              tone={signals.inheritedHigh ? "proj-high" : "default"}
              title={
                missingProject
                  ? "This task points at a project that no longer exists"
                  : signals.inheritedHigh
                    ? `Linked high-priority project: ${project?.title ?? ""}`
                    : "Linked project"
              }
            />
          ) : null}
          {task.links.domainSlug ? (
            <TaskChip
              icon={<Layers size={11} aria-hidden />}
              label={areaName ?? `${task.links.domainSlug} (missing)`}
              danger={!areaName}
              title={
                areaName
                  ? "Task area"
                  : "This task points at an area that is no longer live"
              }
            />
          ) : null}
          {task.links.weekItem ? (
            <TaskChip
              icon={<CalendarRange size={11} aria-hidden />}
              label={weekText ?? "Week item"}
              danger={missingWeekItem}
              title={
                missingWeekItem
                  ? "This task points at a week item that no longer exists"
                  : "Linked week item"
              }
            />
          ) : null}
        </div>
      ) : null}

      {!open && notes ? <p className="task-card__notes">{notes}</p> : null}

      <div className="task-card__foot task-card__foot--compact">
        <div className="task-card__quick">
          {isSupply && task.column !== "done" ? (
            <button
              type="button"
              className="task-card__action-link"
              onClick={() =>
                onCommand({ type: "moveTask", id: task.id, column: "today" })
              }
              data-testid="task-pull-today"
              title="Pull into Today"
            >
              <ArrowLeft size={11} aria-hidden /> Pull
            </button>
          ) : task.column === "today" ? (
            clockStart !== null ? (
              <Link
                to="/daily"
                className="task-card__clock-badge"
                title="Scheduled on today's clock"
              >
                <Clock size={11} aria-hidden /> {formatClockStart(clockStart)}
              </Link>
            ) : (
              <Link
                to={`/daily?placeTask=${encodeURIComponent(task.id)}`}
                className="task-card__action-link"
                title="Place on today's Daily Schedule clock"
              >
                <Clock size={11} aria-hidden /> + Clock
              </Link>
            )
          ) : task.column === "this-week" ? (
            <button
              type="button"
              className="task-card__action-link"
              onClick={() =>
                onCommand({ type: "moveTask", id: task.id, column: "today" })
              }
              title="Move to Today"
            >
              <ArrowLeft size={11} aria-hidden /> Today
            </button>
          ) : task.column === "in-progress" ? (
            <button
              type="button"
              className="task-card__action-link task-card__action-link--done"
              onClick={() =>
                onCommand({ type: "moveTask", id: task.id, column: "done" })
              }
              title="Mark done"
            >
              <Check size={11} aria-hidden /> Done
            </button>
          ) : null}
        </div>

        {workshopRun ? (
          <button
            type="button"
            className="task-card__chat-pill"
            data-testid="task-workshop-badge"
            title={`${workshopRun.connector} · ${workshopRun.externalId} (${workshopRun.status})`}
            onClick={() => onOpenWorkshopRun?.(workshopRun)}
          >
            <Bot size={11} aria-hidden />
            <span className="task-card__chat-label">
              {workshopRun.model ?? workshopRun.connector} ·{" "}
              {workshopRun.status === "idle" ? "Report ready" : workshopRun.status}
            </span>
          </button>
        ) : onDelegateTask ? (
          <Button
            variant="ghost"
            className="task-card__send-compact"
            data-testid="task-delegate-btn"
            title="Delegate task to Workshop / Agent"
            aria-label={`Delegate ${task.title}`}
            onClick={onDelegateTask}
          >
            <Bot size={11} aria-hidden />
            <span className="task-card__send-agent-label">Delegate</span>
          </Button>
        ) : taskChats.primary && onOpenChat ? (
          <button
            type="button"
            className="task-card__chat-pill"
            data-testid="task-resume-chat"
            data-chat-id={taskChats.primary.id}
            title={`Resume chat: ${taskChats.primary.title}`}
            aria-label={`Resume chat for ${task.title}: ${taskChats.primary.title}`}
            onClick={() => onOpenChat(taskChats.primary!.id)}
          >
            <MessageSquare size={11} aria-hidden />
            <span className="task-card__chat-label">{taskChats.primary.title}</span>
            {taskChats.active.length > 1 ? (
              <span className="task-card__chat-count">
                +{taskChats.active.length - 1}
              </span>
            ) : null}
          </button>
        ) : onSendToAgent ? (
          <Button
            variant="ghost"
            className="task-card__send-compact"
            data-testid="task-send-agent"
            title="Send to agent"
            aria-label={`Send to agent: ${task.title}`}
            aria-busy={sendBusy || undefined}
            disabled={sendBlocked}
            onClick={onSendToAgent}
          >
            <Send size={11} aria-hidden />
            <span className="task-card__send-agent-label">Send to agent</span>
          </Button>
        ) : null}
      </div>

      {open ? (
        <TaskEditor
          task={task}
          goals={goals}
          projects={projects}
          areas={areas}
          missingWeekItem={missingWeekItem}
          state={state}
          chatSessions={chatSessions}
          onOpenChat={onOpenChat}
          onCommand={onCommand}
        />
      ) : null}
    </article>
  );
}

function TaskChip({
  icon,
  label,
  danger = false,
  tone = "default",
  testId,
  title,
}: {
  icon: ReactNode;
  label: string;
  danger?: boolean;
  tone?: "default" | "danger" | "amber" | "soft-deadline" | "proj-high";
  testId?: string;
  title: string;
}) {
  const effectiveTone = danger ? "danger" : tone;
  return (
    <span
      className={`task-chip${
        effectiveTone !== "default" ? ` task-chip--${effectiveTone}` : ""
      }`}
      data-testid={testId}
      title={title}
    >
      {danger ? <AlertTriangle size={11} aria-hidden /> : icon}
      <span className="task-chip__label">{label}</span>
    </span>
  );
}

function TaskCardMenu({
  task,
  priority,
  open,
  detailsOpen,
  onToggle,
  onClose,
  onEdit,
  onPriority,
  onDelete,
}: {
  task: Task;
  priority: TaskPriority;
  open: boolean;
  detailsOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onEdit: () => void;
  onPriority: (priority: TaskPriority) => void;
  onDelete: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && wrapRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    if (triggerRef.current?.matches(":focus-visible")) {
      menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  function run(action: () => void) {
    onClose();
    action();
  }

  return (
    <div className="task-card__actions" ref={wrapRef} data-task-actions>
      <button
        type="button"
        ref={triggerRef}
        className="task-card__menu-btn"
        aria-label={`${task.title} actions`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Task actions"
        data-testid="task-menu-toggle"
        onClick={onToggle}
      >
        <MoreVertical size={15} aria-hidden />
      </button>
      {open ? (
        <div
          className="task-card__menu"
          role="menu"
          ref={menuRef}
          data-testid="task-menu"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="task-menu-edit"
            onClick={() => run(onEdit)}
          >
            <PencilLine size={13} aria-hidden />
            {detailsOpen ? "Hide details" : "Edit details"}
          </button>
          <div
            className="task-card__menu-priority"
            role="group"
            aria-label="Priority"
            data-testid="task-menu-priority"
          >
            <span className="task-card__menu-priority-label">Priority</span>
            <div className="task-card__menu-priority-opts" role="radiogroup" aria-label="Set priority">
              {(["low", "normal", "high"] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  role="radio"
                  aria-checked={priority === level}
                  className={`task-card__menu-priority-btn${
                    priority === level ? " is-active" : ""
                  }`}
                  data-testid={`task-menu-priority-${level}`}
                  onClick={() => run(() => onPriority(level))}
                >
                  {PRIORITY_LABELS[level]}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            className="task-card__menu-danger"
            data-testid="task-menu-delete"
            onClick={() => run(onDelete)}
          >
            <Trash2 size={13} aria-hidden />
            Delete
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function TaskEditor({
  task,
  goals,
  projects,
  areas = [],
  missingWeekItem,
  state,
  chatSessions = [],
  onOpenChat,
  onCommand,
}: {
  task: Task;
  goals: Goal[];
  projects: Project[];
  areas?: TaskAreaOption[];
  missingWeekItem: boolean;
  state: StoreState;
  chatSessions?: readonly HermesSession[];
  onOpenChat?: (chatId: string) => void;
  onCommand: (command: MapCommand) => void;
}) {
  const linkedChats = useMemo(
    () => resolveTaskChats(task, chatSessions),
    [chatSessions, task],
  );
  const [notes, setNotes] = useState(task.notes);
  const [date, setDate] = useState(task.links.date ?? "");
  const [weekYear, setWeekYear] = useState(
    task.links.weekItem ? String(task.links.weekItem.year) : "",
  );
  const [monday, setMonday] = useState(task.links.weekItem?.monday ?? "");
  const [itemId, setItemId] = useState(task.links.weekItem?.itemId ?? "");

  useEffect(() => {
    setNotes(task.notes);
    setDate(task.links.date ?? "");
    setWeekYear(task.links.weekItem ? String(task.links.weekItem.year) : "");
    setMonday(task.links.weekItem?.monday ?? "");
    setItemId(task.links.weekItem?.itemId ?? "");
  }, [task]);

  function commitNotes() {
    if (notes !== task.notes) {
      onCommand({ type: "updateTask", id: task.id, notes });
    }
  }

  function commitDate() {
    if (date !== (task.links.date ?? "")) {
      onCommand({
        type: "updateTask",
        id: task.id,
        links: patchTaskLinks(task, { date: date || undefined }),
      });
    }
  }

  function commitWeekItem(nextYear: string, nextMonday: string, nextItem: string) {
    setWeekYear(nextYear);
    setMonday(nextMonday);
    setItemId(nextItem);
    const year = Number(nextYear);
    const next =
      nextYear && nextMonday && nextItem && Number.isFinite(year)
        ? { year, monday: nextMonday, itemId: nextItem }
        : undefined;
    const prev = task.links.weekItem;
    const same =
      (!next && !prev) ||
      (next &&
        prev &&
        next.year === prev.year &&
        next.monday === prev.monday &&
        next.itemId === prev.itemId);
    if (!same) {
      onCommand({
        type: "updateTask",
        id: task.id,
        links: patchTaskLinks(task, { weekItem: next }),
      });
    }
  }

  const yearChoices = useMemo(
    () => [...state.years].sort((a, b) => a.year - b.year).map((y) => y.year),
    [state.years],
  );
  const mondayChoices = useMemo(() => {
    const y = Number(weekYear);
    return weekYear && Number.isFinite(y) ? weekOptions(y) : [];
  }, [weekYear]);
  const itemChoices = useMemo(() => {
    const y = Number(weekYear);
    if (!weekYear || !monday || !Number.isFinite(y)) return [];
    return resolvedWeekItems(state, y, monday);
  }, [state, weekYear, monday]);
  const mondayInPicker = mondayChoices.some((o) => o.monday === monday);
  const itemInPicker = itemChoices.some((i) => i.id === itemId);

  const selectedGoal = task.links.goalId ?? "";
  const pickerGoals = goalPickerOptions(goals, task.links.goalId);
  const selectedProject = task.links.projectId ?? "";
  const pickerProjects = projectPickerOptions(projects, task.links.projectId);
  const selectedArea = task.links.domainSlug ?? "";
  const areaInPicker = areas.some((a) => a.slug === selectedArea);

  return (
    <div className="task-editor">
      {linkedChats.all.length > 0 ? (
        <div
          className="task-editor__chats task-editor__field--wide"
          data-testid="task-linked-chats"
        >
          <span className="task-editor__chats-label">Linked chats</span>
          <ul className="task-editor__chats-list">
            {linkedChats.all.map((chat) => (
              <li key={chat.id} className="task-editor__chat-row">
                {chat.active && onOpenChat ? (
                  <button
                    type="button"
                    className="task-editor__chat-link"
                    data-testid="task-linked-chat-open"
                    data-chat-id={chat.id}
                    onClick={() => onOpenChat(chat.id)}
                  >
                    <MessageSquare size={11} aria-hidden />
                    <span>{chat.title}</span>
                  </button>
                ) : (
                  <span className="task-editor__chat-archived">
                    <MessageSquare size={11} aria-hidden />
                    <span>{chat.title}</span>
                    <span className="task-editor__chat-state">Archived</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <label className="task-editor__field task-editor__field--wide">
        Notes
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={commitNotes}
          aria-label={`${task.title} notes`}
        />
      </label>
      <label className="task-editor__field">
        Column
        <select
          value={task.column}
          aria-label={`${task.title} column`}
          onChange={(e) => {
            const column = e.target.value as TaskColumn;
            if (column !== task.column) {
              onCommand({ type: "updateTask", id: task.id, column });
            }
          }}
        >
          {COLUMNS.map((col) => (
            <option key={col.id} value={col.id}>
              {col.label}
            </option>
          ))}
        </select>
      </label>
      <label className="task-editor__field">
        Priority
        <select
          value={task.priority ?? "normal"}
          aria-label={`${task.title} priority`}
          data-testid="task-priority-select"
          onChange={(e) => {
            const priority = e.target.value as TaskPriority;
            if (priority !== (task.priority ?? "normal")) {
              onCommand({ type: "updateTask", id: task.id, priority });
            }
          }}
        >
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
        </select>
      </label>
      <label className="task-editor__field">
        Goal
        <select
          value={selectedGoal}
          aria-label={`${task.title} goal`}
          onChange={(e) => {
            const goalId = e.target.value || undefined;
            onCommand({
              type: "updateTask",
              id: task.id,
              links: patchTaskLinks(task, { goalId }),
            });
          }}
        >
          <option value="">None</option>
          {pickerGoals.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </label>
      <label className="task-editor__field">
        Project
        <select
          value={selectedProject}
          aria-label={`${task.title} project`}
          onChange={(e) => {
            const projectId = e.target.value || undefined;
            onCommand({
              type: "updateTask",
              id: task.id,
              links: patchTaskLinks(task, { projectId }),
            });
          }}
        >
          <option value="">None</option>
          {pickerProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="task-editor__field">
        Area
        <select
          value={selectedArea}
          aria-label={`${task.title} area`}
          data-testid="task-area-select"
          onChange={(e) => {
            const domainSlug = e.target.value || undefined;
            onCommand({
              type: "updateTask",
              id: task.id,
              links: patchTaskLinks(task, { domainSlug }),
            });
          }}
        >
          <option value="">No area</option>
          {selectedArea && !areaInPicker ? (
            <option value={selectedArea}>{selectedArea} (missing)</option>
          ) : null}
          {areas.map((a) => (
            <option key={a.slug} value={a.slug}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="task-editor__field">
        Due date
        <input
          type="date"
          value={date}
          aria-label={`${task.title} due date`}
          onChange={(e) => setDate(e.target.value)}
          onBlur={commitDate}
        />
      </label>
      {task.mentions && task.mentions.length > 0 ? (
        <div
          className="task-editor__mentions task-editor__field--wide"
          data-testid="task-mentions-list"
        >
          <span className="task-editor__mentions-label">
            Mentions ({task.mentions.length})
          </span>
          <ul className="task-editor__mentions-items">
            {task.mentions
              .slice()
              .reverse()
              .map((mention) => (
                <li
                  key={`${mention.date}-${mention.source}`}
                  className="task-editor__mention-row"
                >
                  <span className="task-editor__mention-meta">
                    {mentionSourceLabel(mention.source)} ·{" "}
                    {formatTaskDate(mention.date)}
                  </span>
                  {mention.note ? (
                    <span className="task-editor__mention-note">
                      {mention.note}
                    </span>
                  ) : null}
                </li>
              ))}
          </ul>
        </div>
      ) : null}
      <fieldset className="task-week-item">
        <legend>Week item</legend>
        <label className="task-editor__field">
          Year
          <select
            value={weekYear}
            aria-label={`${task.title} week year`}
            onChange={(e) => commitWeekItem(e.target.value, "", "")}
          >
            <option value="">None</option>
            {missingWeekItem && weekYear && !yearChoices.includes(Number(weekYear)) && (
              <option value={weekYear}>missing link</option>
            )}
            {yearChoices.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label className="task-editor__field">
          Monday
          <select
            value={monday}
            aria-label={`${task.title} week Monday`}
            disabled={!weekYear}
            onChange={(e) => commitWeekItem(weekYear, e.target.value, "")}
          >
            <option value="">None</option>
            {missingWeekItem && monday && !mondayInPicker && (
              <option value={monday}>missing link</option>
            )}
            {mondayChoices.map((o) => (
              <option key={o.monday} value={o.monday}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="task-editor__field">
          Item
          <select
            value={itemId}
            aria-label={`${task.title} week item`}
            disabled={!weekYear || !monday}
            onChange={(e) => commitWeekItem(weekYear, monday, e.target.value)}
          >
            <option value="">None</option>
            {missingWeekItem && itemId && !itemInPicker && (
              <option value={itemId}>missing link</option>
            )}
            {itemChoices.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </select>
        </label>
      </fieldset>
    </div>
  );
}
