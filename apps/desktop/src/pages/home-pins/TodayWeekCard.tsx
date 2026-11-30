import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { EyeOff, MoreVertical } from "lucide-react";
import {
  todayLocalIso,
  type MapCommand,
  type StoreState,
  type Task,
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
import { useVault } from "@/state/VaultProvider";
import { BuiltInBadge } from "@/components/home/BuiltInBadge";
import {
  patchTaskLinks,
  TaskEditor,
  type TaskAreaOption,
} from "@/components/tasks/TaskBoard";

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
  const [doneBusyId, setDoneBusyId] = useState<string | null>(null);
  const [recurringBusyId, setRecurringBusyId] = useState<string | null>(null);
  const [areaBusyId, setAreaBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [openTask, setOpenTask] = useState<{
    id: string;
    top: number;
    left: number;
  } | null>(null);

  const areas = useMemo<TaskAreaOption[]>(
    () =>
      liveAreas(snapshot?.domains ?? []).map((d) => ({
        slug: d.slug,
        name: d.meta.name,
      })),
    [snapshot?.domains],
  );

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

  const todayTasks = useMemo(
    () => (snapshot?.map?.tasks ?? []).filter((t) => t.column === "today"),
    [snapshot?.map?.tasks],
  );
  const weekTasks = useMemo(
    () => (snapshot?.map?.tasks ?? []).filter((t) => t.column === "this-week"),
    [snapshot?.map?.tasks],
  );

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
  async function applyTaskCommand(command: MapCommand) {
    try {
      const result = await api().mapApply(command);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update task");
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

  function taskList(tasks: Task[], emptyText: string) {
    if (tasks.length === 0) {
      return <p className="muted home-card__empty">{emptyText}</p>;
    }
    return (
      <ul className="home-task-list">
        {tasks.map((task) => {
          const busy = doneBusyId === task.id;
          const currentArea = task.links.domainSlug ?? "";
          const areaInOptions = areas.some((a) => a.slug === currentArea);
          return (
            <li key={task.id} className="home-task-row home-task-row--task">
              <input
                type="checkbox"
                className="home-task-row__check"
                checked={busy}
                disabled={doneBusyId !== null}
                onChange={() => void markDone(task)}
                aria-label={`Mark "${task.title}" done`}
                title="Mark done"
              />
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
              <select
                className="home-task-row__area"
                value={currentArea}
                disabled={areaBusyId !== null}
                aria-label={`Area for ${task.title}`}
                title="Task area"
                data-testid={`task-area-${task.id}`}
                onChange={(event) => void setTaskArea(task, event.target.value)}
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
            </li>
          );
        })}
      </ul>
    );
  }

  const openTaskRecord = openTask
    ? (snapshot?.map?.tasks ?? []).find((t) => t.id === openTask.id)
    : undefined;

  return (
    <section className="home-card home-task-card">
      <h2 className="home-card__title">
        Today &amp; this week
        <BuiltInBadge />
      </h2>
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
        <h3 className="home-task-cols__head">
          Recurring
          <span className="home-task-cols__count">{recurring.length}</span>
        </h3>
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
        <Link
          to="/act?manage=recurring"
          className="home-card__more home-recurring__manage"
          data-testid="today-week-recurring-manage"
        >
          Manage recurring →
        </Link>
      </div>

      <div className="home-task-cols">
        <div>
          <h3 className="home-task-cols__head">
            Today <span className="home-task-cols__count">{todayTasks.length}</span>
          </h3>
          {taskList(todayTasks, "No tasks today.")}
        </div>
        <div>
          <h3 className="home-task-cols__head">
            This week <span className="home-task-cols__count">{weekTasks.length}</span>
          </h3>
          {taskList(weekTasks, "Nothing queued this week.")}
        </div>
      </div>

      <Link to="/act" className="home-card__more">
        Open Act →
      </Link>

      {openTask && openTaskRecord && snapshot?.map ? (
        <TaskDetailPopover
          task={openTaskRecord}
          state={snapshot.map}
          goals={snapshot.goals}
          projects={projects}
          areas={areas}
          top={openTask.top}
          left={openTask.left}
          onCommand={(command) => void applyTaskCommand(command)}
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
  top,
  left,
  onCommand,
  onClose,
}: {
  task: Task;
  state: StoreState;
  goals: Goal[];
  projects: Project[];
  areas: TaskAreaOption[];
  top: number;
  left: number;
  onCommand: (command: MapCommand) => void;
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
        missingWeekItem={Boolean(
          task.links.weekItem &&
            !state.years.some((y) => y.year === task.links.weekItem?.year),
        )}
        onCommand={onCommand}
      />
    </div>,
    document.body,
  );
}
