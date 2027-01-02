import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Bot, Check, EyeOff, GripVertical, MessageSquare, MoreVertical, Plus, Trash2 } from "lucide-react";
import {
  evaluateTaskSignals,
  formatInheritedDeadlineLabel,
  formatTaskDueLabel,
  formatTaskMentionTooltip,
  todayLocalIso,
  type MapCommand,
  type StoreState,
  type Task,
  type TaskColumn,
} from "@lifequest/vault-core/map";
import {
  dueRecurringItems,
  liveAreas,
  type Goal,
  type Project,
  type RecurringDueItem,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { dueStateLabel } from "@/lib/recurring-copy";
import { resolveTaskChats } from "@/lib/task-chats";
import {
  sendToAgentContext,
  sendToAgentKickoff,
  sendToAgentTitle,
} from "@/lib/task-send";
import { useVault } from "@/state/VaultProvider";
import { useChatDock } from "@/state/ChatDockProvider";
import { useChatSessionsOptional } from "@/state/ChatSessionsProvider";
import type { HermesSession } from "@/vite-env";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { BuiltInBadge } from "@/components/home/BuiltInBadge";
import {
  COLUMN_LABELS,
  patchTaskLinks,
  TaskEditor,
  TaskPriorityMark,
  type TaskAreaOption,
} from "@/components/tasks/TaskBoard";
import { useTaskDrag } from "@/components/tasks/useTaskDrag";

/**
 * The local calendar day a vault was created on.
 *
 * The review rows are floored at it: a vault that did not exist yet cannot owe
 * an older period's review, so a brand-new vault does not open on a stack of
 * "overdue" rows for weeks before it existed. `undefined` lets the engine skip
 * the floor when the timestamp is unreadable rather than hiding reviews.
 */
function localDayOf(timestamp: string): string | undefined {
  const at = new Date(timestamp);
  if (Number.isNaN(at.getTime())) return undefined;
  return todayLocalIso(at);
}

/**
 * Today and this week, with the actions the card can take for you.
 *
 * The tasks here are the Act board's own cards in their two nearest columns. A
 * tick moves the task to Done — the same `moveTask` command the board's drag
 * writes — so the operator can finish the day without leaving the Dashboard.
 * Choosing a task's title opens its details in a small popover — the same
 * `TaskEditor` the board uses, so the two cannot disagree about a field — and
 * the Area selector files the card under a life area without a trip to Act.
 *
 * The card's schedule half holds due recurring rows. Each has a menu: a tick
 * records an occurrence done, and **Dismiss until next** skips it without
 * claiming the work. A skipped review stays open in its notebook; only this
 * row waits for the next period.
 */
export function TodayWeekCard() {
  const { snapshot, refresh, reloadGeneration } = useVault();
  const chatDock = useChatDock();
  const chatSessions = useChatSessionsOptional();
  const lens = useDomainLens();
  const [doneBusyId, setDoneBusyId] = useState<string | null>(null);
  const [handoverBusyId, setHandoverBusyId] = useState<string | null>(null);
  const [recurringBusyId, setRecurringBusyId] = useState<string | null>(null);
  const [areaBusyId, setAreaBusyId] = useState<string | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [openTask, setOpenTask] = useState<{
    id: string;
    top: number;
    left: number;
  } | null>(null);
  /**
   * The card's own add path: a task that has just come up.
   *
   * `null` is the resting card. Open, it holds the words being typed and the
   * horizon they will land in, so the composer is one object rather than three
   * states that can disagree about where the card goes.
   */
  const [adding, setAdding] = useState<{
    column: TaskColumn;
    title: string;
  } | null>(null);
  const addRef = useRef<HTMLFormElement | null>(null);
  const addOpen = adding !== null;

  const areas = useMemo<TaskAreaOption[]>(
    () =>
      liveAreas(snapshot?.domains ?? []).map((d) => ({
        slug: d.slug,
        name: d.meta.name,
      })),
    [snapshot?.domains],
  );

  /**
   * An area's own colour, for the small mark on a task row.
   *
   * The vault owns this (a domain's `meta.color`), so the Dashboard does not
   * invent a palette: an area painted elsewhere reads the same here, and an
   * area the operator never coloured gets the quiet ink instead of a guess.
   */
  const areaColors = useMemo(() => {
    const bySlug = new Map<string, string>();
    for (const domain of snapshot?.domains ?? []) {
      if (domain.meta.color) bySlug.set(domain.slug, domain.meta.color);
    }
    return bySlug;
  }, [snapshot?.domains]);

  // The detail popover uses the board's own editor, which needs the same small
  // lookup lists the board hands it. Goals ride on the snapshot; projects have
  // their own bridge call.
  useEffect(() => {
    void (async () => {
      try {
        const result = await api().projectsList();
        setProjects(result.ok ? result.value.records : []);
      } catch {
        setProjects([]);
      }
    })();
  }, [reloadGeneration]);

  /**
   * The board's area lens is this card's filter.
   *
   * A task filed under a life area belongs to that area's board, so the card
   * only draws the tasks that are the board's business: unassigned work (no area
   * yet claims it) and work filed under the area being looked at. The Life lens
   * is the whole board, so it draws every task. The filter is read here rather
   * than passed from the page because the card is also handed to the companion
   * and to rigs on its own, and the lens is the same fact either way.
   *
   * The recurring rows are not filtered: a recurring task is a standing schedule,
   * not a board card, and it carries no area of its own.
   */
  const lensSlug = lens.kind === "domain" ? lens.slug : null;
  const visibleTasks = useMemo(() => {
    const tasks = snapshot?.map?.tasks ?? [];
    if (lensSlug === null) return tasks;
    return tasks.filter(
      (task) => !task.links.domainSlug || task.links.domainSlug === lensSlug,
    );
  }, [snapshot?.map?.tasks, lensSlug]);

  const inProgressTasks = useMemo(
    () => visibleTasks.filter((t) => t.column === "in-progress"),
    [visibleTasks],
  );
  const todayTasks = useMemo(
    () => visibleTasks.filter((t) => t.column === "today"),
    [visibleTasks],
  );
  const weekTasks = useMemo(
    () => visibleTasks.filter((t) => t.column === "this-week"),
    [visibleTasks],
  );

  /**
   * The card's own drag between its two horizons.
   *
   * It is the Act board's gesture, not a second one: the same controller that
   * lifts a card there reads this card's rows and lanes by selector, so the
   * drop rule, the insertion line, the drag ghost and the click the browser
   * leaves behind all behave the way the board already taught the operator.
   * The write is also the board's: one `moveTask`, with the card's new column
   * and the row it was dropped before.
   *
   * The Dashboard's arrange gesture must not arm underneath this one, so a press
   * inside a row is stopped before it reaches the board — see the lane box's
   * own `onPointerDown` below.
   */
  const drag = useTaskDrag({
    tasks: snapshot?.map?.tasks ?? [],
    labels: COLUMN_LABELS,
    onMove: (id, column, beforeId) => {
      void applyTaskCommand({
        type: "moveTask",
        id,
        column,
        ...(beforeId ? { beforeId } : {}),
      });
    },
    cardSelector: ".home-task-row[data-task-id]",
    columnSelector: ".home-task-col",
    columnCardsSelector: ".home-task-list > li.home-task-row",
    scrollerSelector: ".home-dashboard__grid",
    handleSelector: ".home-task-row__open",
  });

  /**
   * What comes round and is owed now. The model still names three states —
   * overdue, due today and later this week — because Manage recurring draws
   * them, but this card keeps only the first two: a row due later, even
   * tomorrow in the same week, waits for its own day rather than being dosed a
   * day early. A skipped review is filtered here from the same derived list, so
   * it comes back when its next period opens without anything being written to
   * the review notebook.
   */
  const recurring = useMemo<RecurringDueItem[]>(() => {
    if (!snapshot?.map) return [];
    const since = localDayOf(snapshot.lifequest.createdAt);
    return dueRecurringItems(
      snapshot.map.recurring ?? [],
      snapshot.reviews,
      {
        weekStartDay: snapshot.settings.weekStartDay,
        reviewAvailability: snapshot.settings.reviewAvailability,
        dismissed: snapshot.map.dismissedRecurring,
        ...(since ? { since } : {}),
      },
      new Date(),
    );
  }, [snapshot]);

  async function markDone(task: Task) {
    if (doneBusyId) return;
    setDoneBusyId(task.id);
    setError(null);
    try {
      const result = await api().mapApply({
        type: "moveTask",
        id: task.id,
        column: "done",
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete task");
    } finally {
      setDoneBusyId(null);
    }
  }

  /**
   * Hand one card to the agent — loaded, not sent.
   *
   * The Act board's control speaks for the operator: it starts a chat and the
   * brief is the first turn. This one hands the operator the briefing instead.
   * The chat is created the same way (so the tab and the sidebar carry its own
   * name from the first paint), the dock opens on it, and the brief sits in the
   * composer with the caret in it: add a line of your own, or press Enter to
   * send the words already there. Nothing is spent on a turn, and the card stays
   * where it is until the agent moves it.
   *
   * The brief is the same builder the board uses, plus the project record the
   * row points at: a task filed under a project is a step in that project, and
   * the agent needs the project's own summary and next action to work the step
   * rather than the sentence.
   */
  async function handOverToAgent(task: Task) {
    if (handoverBusyId || !snapshot?.map) return;
    setHandoverBusyId(task.id);
    setError(null);
    try {
      const created = await api().companionSessionCreate(sendToAgentTitle(task));
      if (!created.ok) {
        setError(created.error);
        return;
      }
      const linked = await api().mapApply({
        type: "linkTaskChat",
        taskId: task.id,
        chatId: created.value.id,
      });
      if (linked.ok) await refresh();
      chatDock.requestSession({
        id: created.value.id,
        draft: sendToAgentKickoff(
          task,
          sendToAgentContext(
            snapshot.map,
            task,
            snapshot.goals,
            projects,
            areas,
          ),
        ),
        session: created.value,
        // The tab wears the task mark, exactly as a board handover's does: this
        // chat is a task's work, whoever pressed the control.
        icon: "task",
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to hand the task over",
      );
    } finally {
      setHandoverBusyId(null);
    }
  }

  function openLinkedChat(chatId: string) {
    chatDock.requestSession({ id: chatId });
  }

  /**
   * Tick one occurrence. The record advances its own due date, which is why the
   * row leaves this card rather than moving to a Done column — a recurring task
   * is a schedule, not a card on the board.
   */
  async function markRecurringDone(item: RecurringDueItem) {
    if (recurringBusyId) return;
    setRecurringBusyId(item.id);
    setError(null);
    try {
      const result = await api().mapApply({
        type: "completeRecurring",
        id: item.id,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to complete recurring task",
      );
    } finally {
      setRecurringBusyId(null);
    }
  }

  /** Skip this occurrence without recording it as finished work. */
  async function dismissRecurring(item: RecurringDueItem) {
    if (recurringBusyId) return;
    setRecurringBusyId(item.id);
    setError(null);
    try {
      const result = await api().mapApply({
        type: "dismissRecurring",
        id: item.id,
        occurrence: item.dueDate,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to dismiss recurring task",
      );
    } finally {
      setRecurringBusyId(null);
    }
  }

  /** File one board card under a life area. */
  async function setTaskArea(task: Task, slug: string) {
    if (areaBusyId) return;
    setAreaBusyId(task.id);
    setError(null);
    try {
      const result = await api().mapApply({
        type: "updateTask",
        id: task.id,
        links: patchTaskLinks(task, { domainSlug: slug || undefined }),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set task area");
    } finally {
      setAreaBusyId(null);
    }
  }

  /** Apply a field edit made in the detail popover. */
  async function applyTaskCommand(command: MapCommand): Promise<boolean> {
    try {
      const result = await api().mapApply(command);
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update task");
      return false;
    }
  }

  /**
   * Add the task that has just come up, from the card's own heading.
   *
   * It is the board's `createTask`, with the horizon the composer names — so the
   * new card is a board card from the first paint, no different from one dragged
   * here. On an area's board the task is filed under that area, the same rule
   * the lane filter applies: a card added while looking at Financial belongs to
   * Financial rather than appearing unassigned everywhere.
   *
   * The composer stays open and empties itself after a write, exactly as the Act
   * board's column composer does — three things that came up should not mean
   * finding the button three times. A refused write prints on the card and keeps
   * the words, so a refusal does not eat what was typed.
   */
  async function addTask() {
    if (!adding) return;
    const title = adding.title.trim();
    if (!title) return;
    const column = adding.column;
    const written = await applyTaskCommand({
      type: "createTask",
      title,
      column,
      ...(lensSlug ? { links: { domainSlug: lensSlug } } : {}),
    });
    setAdding((current) =>
      current ? { column, title: written ? "" : current.title } : current,
    );
  }

  /** Close the composer, keeping anything typed out of the next render. */
  function closeAdd() {
    setAdding(null);
  }

  /**
   * Dismiss the composer on a press anywhere outside it.
   *
   * The composer is a small form under the card's heading, and a popup-shaped
   * editor must not stay open when the hand goes elsewhere. The press is read in
   * the capture phase so a press that starts something else both closes this and
   * does its own work; a press inside is left alone, so typing, Add and Cancel
   * behave exactly as they look. Escape closes it too, the way the board's
   * composer does.
   */
  useEffect(() => {
    if (!addOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && addRef.current?.contains(target)) return;
      setAdding(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAdding(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [addOpen]);

  /**
   * Delete the task the detail popover is showing — or the one whose row's own
   * delete was pressed.
   *
   * It is the Act board's own `deleteTask` command, immediate like the board's
   * card menu: a task is a working card, not a record, and the Dashboard is
   * where the operator can already finish one with a tick. The popover closes
   * once the write lands because there is no longer a task to describe; a
   * refusal is printed on the card and leaves the popover open so the words are
   * not lost with it. A row's delete only closes the popover when the popover
   * was describing that same card.
   */
  async function deleteTask(task: Task) {
    if (deleteBusyId) return;
    setDeleteBusyId(task.id);
    setError(null);
    try {
      const result = await api().mapApply({ type: "deleteTask", id: task.id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (openTask?.id === task.id) closeDetails();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete task");
    } finally {
      setDeleteBusyId(null);
    }
  }

  /** Place the popover beside the row, inside the window on either axis. */
  function openDetails(task: Task, trigger: HTMLElement) {
    const rect = trigger.getBoundingClientRect();
    const width = 22 * 16;
    const estimatedHeight = 29 * 16;
    const left = Math.max(
      12,
      Math.min(rect.left, window.innerWidth - width - 12),
    );
    const top =
      rect.bottom + 8 + estimatedHeight < window.innerHeight
        ? rect.bottom + 8
        : Math.max(12, rect.top - estimatedHeight - 8);
    setOpenTask({ id: task.id, top, left });
  }

  /** Blur first so a notes edit commits before the editor unmounts. */
  function closeDetails() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setOpenTask(null);
  }

  /**
   * One horizon's lane: its heading, its rows, and the two marks that make a
   * drop legible while a row is in the air.
   *
   * The lane carries `data-column` because that is what the shared drag reads to
   * name where a row will land; the rows carry `data-task-id` for the same
   * reason. `is-drop-before` and `is-drop-end` are the Act board's own insertion
   * marks, so a drop between two Dashboard rows looks exactly like a drop
   * between two cards.
   */
  function taskList(
    column: "in-progress" | "today" | "this-week",
    tasks: Task[],
    emptyText: string,
  ) {
    const drop = drag.drop;
    const isDropTarget = drop?.column === column;
    const dropsAtEnd = isDropTarget && drop?.beforeId === null;
    const sessions = chatSessions?.sessions ?? [];
    const today = todayLocalIso();
    const goalsList = snapshot?.goals ?? [];
    return (
      <div
        className={`home-task-col${
          column === "in-progress" ? " home-task-col--in-progress" : ""
        }${isDropTarget ? " is-drop-target" : ""}`}
        data-column={column}
        data-testid={`today-week-col-${column}`}
      >
        <h3 className="home-task-cols__head">
          {COLUMN_LABELS[column]}{" "}
          <span className="home-task-cols__count">{tasks.length}</span>
        </h3>
        {tasks.length === 0 ? (
          <p className="muted home-card__empty">
            {isDropTarget ? "Drop here" : emptyText}
          </p>
        ) : (
          <ul
            className={`home-task-list${dropsAtEnd ? " is-drop-end" : ""}`}
          >
            {tasks.map((task) => {
              const busy = doneBusyId === task.id;
              const currentArea = task.links.domainSlug ?? "";
              const areaInOptions = areas.some((a) => a.slug === currentArea);
              const dotColor = currentArea ? areaColors.get(currentArea) : undefined;
              const dropBefore =
                isDropTarget && drop?.beforeId === task.id;
              const linkedProject = task.links.projectId
                ? projects.find((p) => p.id === task.links.projectId) ?? null
                : null;
              const linkedGoal = task.links.goalId
                ? goalsList.find((g) => g.id === task.links.goalId) ?? null
                : null;
              const signals = evaluateTaskSignals(task, {
                today,
                project: linkedProject,
                goal: linkedGoal,
              });
              const urgentDueLabel =
                signals.urgency === "overdue" ||
                signals.urgency === "today" ||
                signals.urgency === "soon"
                  ? formatTaskDueLabel(signals)
                  : null;
              return (
                <li
                  key={task.id}
                  data-task-id={task.id}
                  data-priority={signals.ownPriority}
                  data-urgency={signals.urgency}
                  className={`home-task-row home-task-row--task${
                    signals.ownPriority === "high"
                      ? " home-task-row--high"
                      : signals.inheritedHigh
                        ? " home-task-row--inherited-high"
                        : signals.ownPriority === "low"
                          ? " home-task-row--low"
                          : ""
                  }${dropBefore ? " is-drop-before" : ""}${
                    drag.drag?.id === task.id ? " is-dragging" : ""
                  }`}
                >
                  {/* Two lines: the words across the full width, then the
                      decisions underneath. Delete lives in the detail popover
                      opened from the title so the row stays uncluttered. */}
                  <div className="home-task-row__body">
                    <div className="home-task-row__head">
                      <TaskPriorityMark priority={signals.ownPriority} size={10} />
                      <button
                        type="button"
                        className="home-task-row__title home-task-row__open"
                        onClick={(event) => openDetails(task, event.currentTarget)}
                        aria-expanded={openTask?.id === task.id}
                        data-testid={`task-detail-${task.id}`}
                        title="Open task details"
                      >
                        {task.title}
                      </button>
                    </div>
                    <div className="home-task-row__meta">
                      {urgentDueLabel ? (
                        <span
                          className={`task-chip${
                            signals.urgency === "overdue"
                              ? " task-chip--danger"
                              : " task-chip--amber"
                          }`}
                          title={`Due ${signals.dueDate}`}
                        >
                          {urgentDueLabel}
                        </span>
                      ) : signals.inheritedDeadline ? (
                        <span
                          className="task-chip task-chip--soft-deadline"
                          title={`Approaching ${signals.inheritedDeadline.source} deadline: ${signals.inheritedDeadline.label} (${signals.inheritedDeadline.date})`}
                        >
                          {formatInheritedDeadlineLabel(signals.inheritedDeadline)}
                        </span>
                      ) : null}
                      {signals.recentMentionCount >= 2 ? (
                        <span
                          className="task-chip task-chip--mention"
                          title={formatTaskMentionTooltip(signals.recentMentions)}
                        >
                          <span className="task-chip__mention-dot" aria-hidden />
                          {signals.recentMentionCount}×
                        </span>
                      ) : null}
                      {/* The area's own colour mark, shown only when the
                          selected area has a custom colour set in the vault. */}
                      {dotColor ? (
                        <span
                          className="home-task-row__dot"
                          style={{ background: dotColor }}
                          aria-hidden
                        />
                      ) : null}
                      <select
                        className="home-task-row__area"
                        value={currentArea}
                        disabled={areaBusyId !== null}
                        aria-label={`Area for ${task.title}`}
                        title="Task area"
                        data-testid={`task-area-${task.id}`}
                        onChange={(event) =>
                          void setTaskArea(task, event.target.value)
                        }
                      >
                        <option value="">—</option>
                        {currentArea && !areaInOptions ? (
                          <option value={currentArea}>{currentArea} (missing)</option>
                        ) : null}
                        {areas.map((area) => (
                          <option key={area.slug} value={area.slug}>
                            {area.name}
                          </option>
                        ))}
                      </select>
                      <span className="home-task-row__actions">
                        {/* Both of the row's moves, right-aligned on the meta
                            line: compact labels with their icons on the right
                            so the row saves horizontal room. A task with an
                            active linked chat offers Resume instead of spawning
                            a duplicate conversation. */}
                        {(() => {
                          const taskChats = resolveTaskChats(task, sessions);
                          if (taskChats.primary) {
                            return (
                              <button
                                type="button"
                                className="home-task-row__chat"
                                aria-label={`Resume chat for ${task.title}: ${taskChats.primary.title}`}
                                title={`Resume chat: ${taskChats.primary.title}`}
                                data-testid={`task-resume-chat-${task.id}`}
                                data-chat-id={taskChats.primary.id}
                                onClick={() => openLinkedChat(taskChats.primary!.id)}
                              >
                                <MessageSquare size={11} aria-hidden />
                                {taskChats.active.length > 1
                                  ? `Chat · ${taskChats.active.length}`
                                  : "Chat"}
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              className="home-task-row__send"
                              disabled={handoverBusyId !== null}
                              aria-busy={handoverBusyId === task.id || undefined}
                              aria-label={`Send to agent: ${task.title}`}
                              title="Send to agent"
                              data-testid={`task-handover-${task.id}`}
                              onClick={() => void handOverToAgent(task)}
                            >
                              Send to
                              <Bot size={11} aria-hidden />
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          className="home-task-row__done"
                          disabled={doneBusyId !== null}
                          aria-busy={busy || undefined}
                          aria-label={`Mark "${task.title}" done`}
                          title="Mark done"
                          data-testid={`task-done-${task.id}`}
                          onClick={() => void markDone(task)}
                        >
                          Mark
                          <Check size={11} aria-hidden />
                        </button>
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  const openTaskRecord = openTask
    ? (snapshot?.map?.tasks ?? []).find((t) => t.id === openTask.id)
    : undefined;

  return (
    <section className="home-card home-task-card">
      {/* The card's heading row: its name, the built-in marker, and the one
          control the card offers at the far end — adding the task that has just
          come up without a trip to Act. The control lives IN the heading, so the
          heading stays the card's first row (the marker's own rule) and a card
          that came up needs no separate toolbar line. */}
      <h2 className="home-card__title">
        Today &amp; this week
        <BuiltInBadge />
        <button
          type="button"
          className={`home-task-card__add${addOpen ? " is-open" : ""}`}
          aria-expanded={addOpen}
          aria-controls="today-week-add-form"
          title="Add a task"
          data-testid="today-week-add"
          onClick={() =>
            setAdding((open) =>
              open ? null : { column: "today", title: "" },
            )
          }
        >
          <Plus size={12} aria-hidden />
          Add task
        </button>
      </h2>
      {adding ? (
        <form
          id="today-week-add-form"
          ref={addRef}
          className="home-task-quick-add"
          data-testid="today-week-add-form"
          onSubmit={(event) => {
            event.preventDefault();
            void addTask();
          }}
        >
          <input
            autoFocus
            value={adding.title}
            onChange={(event) =>
              setAdding({ column: adding.column, title: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key === "Escape") closeAdd();
            }}
            aria-label="New task title"
            placeholder="What just came up…"
            autoComplete="off"
            data-testid="today-week-add-input"
          />
          <select
            className="home-task-quick-add__column"
            value={adding.column}
            aria-label="Column for the new task"
            title="Where the task lands"
            data-testid="today-week-add-column"
            onChange={(event) =>
              setAdding({
                column: event.target.value as TaskColumn,
                title: adding.title,
              })
            }
          >
            <option value="today">{COLUMN_LABELS.today}</option>
            <option value="this-week">{COLUMN_LABELS["this-week"]}</option>
          </select>
          <button
            type="submit"
            className="home-task-quick-add__add"
            disabled={!adding.title.trim()}
            data-testid="today-week-add-submit"
          >
            Add
          </button>
          <button
            type="button"
            className="home-task-quick-add__cancel"
            onClick={closeAdd}
          >
            Cancel
          </button>
        </form>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {/* The card's schedule half: what comes round, ABOVE the board's own two
          horizons, because a due or overdue occurrence is the one thing the card
          can lose by being scrolled past. A review row carries no tick — its
          page is the truth, so the row clears when the review is done there — but
          every row has a menu so an occurrence can be dismissed. */}
      <div className="home-recurring">
        {/* The count rides the heading in square brackets and the manage link
            sits at the far end of the same line: the block's own footer row said
            the same thing one line lower, and the card is sized by its content. */}
        <div className="home-recurring__head">
          <h3 className="home-task-cols__head home-recurring__title">
            Recurring
            <span className="home-task-cols__count home-recurring__count">
              {recurring.length}
            </span>
          </h3>
          <Link
            to="/act?manage=recurring"
            className="home-recurring__manage"
            data-testid="today-week-recurring-manage"
          >
            Manage recurring →
          </Link>
        </div>
        {recurring.length === 0 ? (
          <p className="muted home-card__empty">Nothing recurring due.</p>
        ) : (
          <ul className="home-recurring-list">
            {recurring.map((item) => {
              const busy = recurringBusyId === item.id;
              return (
                <li
                  key={item.id}
                  className="home-task-row home-recurring-row"
                  data-testid={`recurring-row-${item.id}`}
                  data-state={item.state}
                >
                  {item.completable ? (
                    <input
                      type="checkbox"
                      className="home-task-row__check"
                      checked={busy}
                      disabled={recurringBusyId !== null}
                      onChange={() => void markRecurringDone(item)}
                      aria-label={`Mark "${item.title}" done`}
                      data-testid={`recurring-done-${item.id}`}
                      title="Mark done"
                    />
                  ) : null}
                  <span className="home-task-row__title home-recurring-row__title">
                    {item.link ? (
                      <Link
                        to={item.link}
                        className="home-recurring-row__link"
                      >
                        {item.title}
                      </Link>
                    ) : (
                      item.title
                    )}
                  </span>
                  <span
                    className={`home-recurring-row__state home-recurring-row__state--${item.state}`}
                  >
                    {dueStateLabel(item.state)}
                  </span>
                  <RecurringRowMenu
                    item={item}
                    busy={busy}
                    onDismiss={() => void dismissRecurring(item)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {inProgressTasks.length > 0 ? (
        <div
          className="home-task-in-progress"
          onPointerDown={(event) => {
            const target = event.target as Element | null;
            if (target?.closest("[data-task-id]")) event.stopPropagation();
            drag.onPointerDown(event);
          }}
        >
          {taskList("in-progress", inProgressTasks, "Nothing in progress.")}
        </div>
      ) : null}

      {/* Today and this week side by side, each a drop target for the other.
          The press handler is what keeps the Dashboard's whole-card arrange
          gesture from arming under a row: a press that starts on a task is the
          task's, not the board's. */}
      <div
        className="home-task-cols"
        onPointerDown={(event) => {
          const target = event.target as Element | null;
          if (target?.closest("[data-task-id]")) event.stopPropagation();
          drag.onPointerDown(event);
        }}
      >
        {taskList("today", todayTasks, "No tasks today.")}
        {taskList("this-week", weekTasks, "Nothing queued this week.")}
      </div>

      {drag.drag ? (
        <div
          ref={drag.ghostRef}
          className="task-drag-ghost home-task-drag-ghost"
          style={{ width: drag.drag.width }}
          aria-hidden
        >
          <div className="task-drag-ghost__row">
            <span className="task-drag-ghost__grip">
              <GripVertical size={13} aria-hidden />
            </span>
            <span className="task-drag-ghost__title">{drag.drag.title}</span>
          </div>
          {drag.drop ? (
            <span className="task-drag-ghost__column">
              {COLUMN_LABELS[drag.drop.column]}
            </span>
          ) : null}
        </div>
      ) : null}

      <p className="visually-hidden" role="status" aria-live="polite">
        {drag.announce}
      </p>

      <Link to="/act" className="home-card__more home-task-card__more">
        Manage Kanban →
      </Link>

      {openTask && openTaskRecord && snapshot?.map ? (
        <TaskDetailPopover
          task={openTaskRecord}
          state={snapshot.map}
          goals={snapshot.goals}
          projects={projects}
          areas={areas}
          chatSessions={chatSessions?.sessions ?? []}
          onOpenChat={(chatId) => {
            closeDetails();
            openLinkedChat(chatId);
          }}
          top={openTask.top}
          left={openTask.left}
          deleting={deleteBusyId === openTaskRecord.id}
          onCommand={(command) => void applyTaskCommand(command)}
          onDelete={() => void deleteTask(openTaskRecord)}
          onClose={closeDetails}
        />
      ) : null}
    </section>
  );
}

/**
 * One recurring row's 3-dot menu.
 *
 * Dismissal is separate from a tick: a tick says the work happened and writes
 * to history, a dismissal says "not this time" and leaves the schedule's story
 * alone. The control lives behind a menu so the row keeps its reading shape,
 * and it is offered on review rows too, which have no tick of their own.
 */
function RecurringRowMenu({
  item,
  busy,
  onDismiss,
}: {
  item: RecurringDueItem;
  busy: boolean;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        wrapRef.current?.contains(event.target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      className="task-card__actions home-recurring-row__actions"
      ref={wrapRef}
      data-testid={`recurring-actions-${item.id}`}
    >
      <button
        type="button"
        ref={triggerRef}
        className="task-card__menu-btn"
        aria-label={`${item.title} actions`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Recurring actions"
        data-testid={`recurring-menu-${item.id}`}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreVertical size={14} aria-hidden />
      </button>
      {open ? (
        <div className="task-card__menu" role="menu">
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid={`recurring-dismiss-${item.id}`}
            onClick={() => {
              setOpen(false);
              onDismiss();
            }}
          >
            <EyeOff size={13} aria-hidden />
            Dismiss until next
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A task's details, opened from the Dashboard row.
 *
 * It is the board's own `TaskEditor` in a floating card, not a second definition
 * of "notes" or "goal" that could drift: whatever the operator can edit on Act
 * they can edit here. The card is portalled to `body` so the Dashboard's own
 * overflow and transforms cannot clip it, and it closes on an outside press or
 * Escape after blurring the active field so a pending notes edit is saved.
 */
function TaskDetailPopover({
  task,
  state,
  goals,
  projects,
  areas,
  chatSessions = [],
  onOpenChat,
  top,
  left,
  deleting,
  onCommand,
  onDelete,
  onClose,
}: {
  task: Task;
  state: StoreState;
  goals: Goal[];
  projects: Project[];
  areas: TaskAreaOption[];
  chatSessions?: readonly HermesSession[];
  onOpenChat?: (chatId: string) => void;
  top: number;
  left: number;
  /** The delete is in flight: the control says so and cannot be pressed again. */
  deleting: boolean;
  onCommand: (command: MapCommand) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        cardRef.current?.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return createPortal(
    <div
      className="home-task-detail"
      role="dialog"
      aria-label={`${task.title} details`}
      data-testid={`task-detail-card-${task.id}`}
      ref={cardRef}
      style={{ top, left }}
    >
      <div className="home-task-detail__head">
        <span className="home-task-detail__title">{task.title}</span>
        <button
          type="button"
          className="home-task-detail__close"
          aria-label="Close task details"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <TaskEditor
        task={task}
        state={state}
        goals={goals}
        projects={projects}
        areas={areas}
        chatSessions={chatSessions}
        onOpenChat={onOpenChat}
        missingWeekItem={Boolean(
          task.links.weekItem &&
            !state.years.some((y) => y.year === task.links.weekItem?.year),
        )}
        onCommand={onCommand}
      />
      {/* The card's one destructive action, at the foot of its own details.
          It is the Act board's `deleteTask` and, like the board's card menu,
          immediate: a task is a working card, and the operator got here on
          purpose. The label says what leaves, not just "Delete". */}
      <div className="home-task-detail__foot">
        <button
          type="button"
          className="home-task-detail__delete"
          data-testid={`task-delete-${task.id}`}
          disabled={deleting}
          onClick={onDelete}
        >
          <Trash2 size={13} aria-hidden />
          {deleting ? "Deleting…" : "Delete task"}
        </button>
      </div>
    </div>,
    document.body,
  );
}
