import { isIsoDate } from "./dates.ts";
import { fail, ok } from "./errors.ts";
import type {
  ApplyContext,
  IsoDate,
  Result,
  StoreState,
  Task,
  TaskColumn,
  TaskLinks,
  TaskMention,
  TaskMentionSource,
  TaskPriority,
} from "./types.ts";

/** Every task column, in board order. The one list validation reads. */
export const TASK_COLUMNS = [
  "done",
  "in-progress",
  "today",
  "this-week",
  "next-30-days",
  "backlog",
] as const satisfies readonly TaskColumn[];

export const TASK_PRIORITIES = [
  "low",
  "normal",
  "high",
] as const satisfies readonly TaskPriority[];

export const TASK_MENTION_SOURCES = [
  "journal",
  "chat",
  "notebox",
  "review",
] as const satisfies readonly TaskMentionSource[];

export const TASK_MENTIONS_MAX = 20;
export const TASK_MENTION_NOTE_MAX = 140;

export function isTaskColumn(value: unknown): value is TaskColumn {
  return (
    typeof value === "string" &&
    (TASK_COLUMNS as readonly string[]).includes(value)
  );
}

export function isTaskPriority(value: unknown): value is TaskPriority {
  return (
    typeof value === "string" &&
    (TASK_PRIORITIES as readonly string[]).includes(value)
  );
}

export function isTaskMentionSource(value: unknown): value is TaskMentionSource {
  return (
    typeof value === "string" &&
    (TASK_MENTION_SOURCES as readonly string[]).includes(value)
  );
}

/**
 * Normalize a persisted or incoming priority. `"normal"` is the silent default,
 * so storing `undefined` keeps `map.json` clean and backwards-compatible.
 */
export function normalizeTaskPriority(value: unknown): TaskPriority | undefined {
  if (value === "high" || value === "low") return value;
  return undefined;
}

function sanitizeMentionNote(note: unknown): string | undefined {
  if (typeof note !== "string") return undefined;
  const single = note.replace(/\s+/g, " ").trim();
  if (!single) return undefined;
  return single.length > TASK_MENTION_NOTE_MAX
    ? single.slice(0, TASK_MENTION_NOTE_MAX).trimEnd()
    : single;
}

/**
 * Normalize persisted mention entries: validate date & source, deduplicate per
 * `(date, source)`, sort chronologically, and cap at `TASK_MENTIONS_MAX`.
 */
export function normalizeTaskMentions(raw: unknown): TaskMention[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const byKey = new Map<string, TaskMention>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.date !== "string" || !isIsoDate(rec.date)) continue;
    if (!isTaskMentionSource(rec.source)) continue;
    const note = sanitizeMentionNote(rec.note);
    const entry: TaskMention = note
      ? { date: rec.date, source: rec.source, note }
      : { date: rec.date, source: rec.source };
    byKey.set(`${entry.date}\u0000${entry.source}`, entry);
  }
  if (byKey.size === 0) return undefined;
  const sorted = Array.from(byKey.values()).sort((a, b) =>
    a.date === b.date ? a.source.localeCompare(b.source) : a.date < b.date ? -1 : 1,
  );
  return sorted.slice(-TASK_MENTIONS_MAX);
}

/**
 * The longest title a task may carry.
 *
 * A card is a line, not a document. The title is agent-writable through
 * `create_task`/`update_task` and is forwarded into the companion's system
 * prompt, so one unbounded title would crowd the prompt out on every later
 * turn. The limit matches the generic tool label cap.
 */
export const TASK_TITLE_MAX = 200;

/** Why a title is refused, or null when it fits. */
function titleLengthError(title: string): string | null {
  const length = title.trim().length;
  return length > TASK_TITLE_MAX
    ? `Task title is ${length} characters; the limit is ${TASK_TITLE_MAX}`
    : null;
}

/**
 * A task's area must name a live area. An absent area is fine — most tasks are
 * unscoped — and a hand-edited task that points at a now-archived area is left
 * alone: the loader keeps the slug, and the picker offers "(missing)" for it.
 */
function assertAreaSlug(
  slug: string | undefined,
  ctx: ApplyContext | undefined,
): Result<void> {
  if (!slug || !ctx) return ok(undefined);
  if (!(ctx.liveDomainSlugs ?? []).includes(slug)) {
    return fail("MALFORMED", "Area is not a live area");
  }
  return ok(undefined);
}

export function normalizeChatIds(
  ids: readonly string[] | undefined,
): string[] | undefined {
  if (!ids || ids.length === 0) return undefined;
  const deduped: string[] = [];
  for (const raw of ids) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) continue;
    const existing = deduped.indexOf(trimmed);
    if (existing >= 0) deduped.splice(existing, 1);
    deduped.push(trimmed);
  }
  return deduped.length > 0 ? deduped : undefined;
}

function sanitizeTaskLinks(links: TaskLinks): TaskLinks {
  if (!("chatIds" in links)) return links;
  const chatIds = normalizeChatIds(links.chatIds);
  if (chatIds) return { ...links, chatIds };
  const next = { ...links };
  delete next.chatIds;
  return next;
}

export function createTask(
  state: StoreState,
  title: string,
  ctx: ApplyContext,
  notes = "",
  column: TaskColumn = "backlog",
  links: TaskLinks = {},
  priority?: TaskPriority,
): Result<StoreState> {
  const trimmed = title.trim();
  if (!trimmed) return fail("MALFORMED", "Task title is required");
  const longTitle = titleLengthError(trimmed);
  if (longTitle) return fail("MALFORMED", longTitle);
  if (!isTaskColumn(column)) return fail("MALFORMED", "Invalid column");
  if (priority !== undefined && !isTaskPriority(priority)) {
    return fail("MALFORMED", "Invalid priority (expected low, normal, or high)");
  }
  const cleanLinks = sanitizeTaskLinks(links);
  const area = assertAreaSlug(cleanLinks.domainSlug, ctx);
  if (!area.ok) return area;
  const normalizedPriority = normalizeTaskPriority(priority);
  const task: Task = {
    id: ctx.id(),
    title: trimmed,
    notes,
    column,
    links: cleanLinks,
    // Provenance is written once, here, from the command that created the task:
    // later updates and moves must carry it untouched, so the board can keep
    // showing who added the card after it has been renamed or dragged.
    origin: ctx.actor === "agent" ? "agent" : "operator",
    ...(normalizedPriority ? { priority: normalizedPriority } : {}),
  };
  return ok({ ...state, tasks: [...state.tasks, task] });
}

export function updateTask(
  state: StoreState,
  id: string,
  patch: Partial<Pick<Task, "title" | "notes" | "column" | "links" | "priority">>,
  ctx?: ApplyContext,
): Result<StoreState> {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return fail("NOT_FOUND", "Task not found");
  if (patch.title !== undefined && !patch.title.trim()) {
    return fail("MALFORMED", "Task title is required");
  }
  if (patch.title !== undefined) {
    const longTitle = titleLengthError(patch.title);
    if (longTitle) return fail("MALFORMED", longTitle);
  }
  if (patch.column && !isTaskColumn(patch.column)) {
    return fail("MALFORMED", "Invalid column");
  }
  if (patch.priority !== undefined && !isTaskPriority(patch.priority)) {
    return fail("MALFORMED", "Invalid priority (expected low, normal, or high)");
  }
  const area = assertAreaSlug(
    patch.links?.domainSlug === state.tasks[idx].links.domainSlug
      ? undefined
      : patch.links?.domainSlug,
    ctx,
  );
  if (!area.ok) return area;
  const tasks = state.tasks.slice();
  const next = { ...tasks[idx], ...patch };
  if (patch.links !== undefined) next.links = sanitizeTaskLinks(patch.links);
  if (patch.title !== undefined) next.title = patch.title.trim();
  if (patch.priority !== undefined) {
    const normalizedPriority = normalizeTaskPriority(patch.priority);
    if (normalizedPriority) {
      next.priority = normalizedPriority;
    } else {
      delete next.priority;
    }
  }
  tasks[idx] = next;
  return ok({ ...state, tasks });
}

export function recordTaskMention(
  state: StoreState,
  id: string,
  source: TaskMentionSource,
  ctx: ApplyContext,
  date?: IsoDate,
  note?: string,
): Result<StoreState> {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return fail("NOT_FOUND", "Task not found");
  if (!isTaskMentionSource(source)) {
    return fail("MALFORMED", "Invalid mention source (expected journal, chat, notebox, or review)");
  }
  const mentionDate = date ?? ctx.today;
  if (!isIsoDate(mentionDate)) {
    return fail("MALFORMED", "Mention date must be YYYY-MM-DD");
  }
  const cleanNote = sanitizeMentionNote(note);
  const task = state.tasks[idx];
  const existing = task.mentions ?? [];
  const nextEntry: TaskMention = cleanNote
    ? { date: mentionDate, source, note: cleanNote }
    : { date: mentionDate, source };

  // Check if an identical (date, source) entry already exists with the same note.
  const sameEntry = existing.find(
    (m) => m.date === nextEntry.date && m.source === nextEntry.source,
  );
  if (sameEntry && sameEntry.note === nextEntry.note) {
    return ok(state);
  }

  const normalized = normalizeTaskMentions([...existing, nextEntry]);
  const tasks = state.tasks.slice();
  tasks[idx] = normalized
    ? { ...task, mentions: normalized }
    : { ...task };
  return ok({ ...state, tasks });
}

/**
 * Move a task to another column, or to another position in its own.
 *
 * `beforeId` names the card the moved one should precede. It only counts when
 * that card is in the target column — a stale id from a board that changed under
 * a drag must not tear the task into a different column's run — and omitting it
 * appends after the target column's last card.
 *
 * The board draws each column in the order the task list already holds, so the
 * position is persisted as array order rather than as a second `order` field:
 * one list, one truth, and no migration for the boards that predate this.
 */
export function moveTask(
  state: StoreState,
  id: string,
  column: TaskColumn,
  beforeId?: string | null,
): Result<StoreState> {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return fail("NOT_FOUND", "Task not found");
  if (!isTaskColumn(column)) return fail("MALFORMED", "Invalid column");

  const without = state.tasks.filter((t) => t.id !== id);
  let insertAt = -1;
  if (beforeId && beforeId !== id) {
    insertAt = without.findIndex(
      (t) => t.id === beforeId && t.column === column,
    );
  }
  if (insertAt < 0) {
    // Append after the column's last card. A column with no cards takes the end
    // of the list: no other column can observe a position it does not draw.
    let last = -1;
    without.forEach((t, index) => {
      if (t.column === column) last = index;
    });
    insertAt = last >= 0 ? last + 1 : without.length;
  }

  const moved: Task = { ...task, column };
  const tasks = [
    ...without.slice(0, insertAt),
    moved,
    ...without.slice(insertAt),
  ];

  // A drop that changes nothing is not a write: the card is already where the
  // hand put it, and the board should not churn the vault for that.
  const unchanged =
    task.column === column &&
    tasks.every((t, index) => t.id === state.tasks[index]?.id);
  if (unchanged) return ok(state);

  return ok({ ...state, tasks });
}

export function deleteTask(state: StoreState, id: string): Result<StoreState> {
  if (!state.tasks.some((t) => t.id === id)) {
    return fail("NOT_FOUND", "Task not found");
  }
  return ok({ ...state, tasks: state.tasks.filter((t) => t.id !== id) });
}

export function linkTaskChat(
  state: StoreState,
  taskId: string,
  chatId: string,
): Result<StoreState> {
  const trimmedChat = chatId.trim();
  if (!trimmedChat) return fail("MALFORMED", "Chat id is required");
  const idx = state.tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return fail("NOT_FOUND", "Task not found");
  const task = state.tasks[idx];
  const prevIds = task.links.chatIds ?? [];
  const nextIds = normalizeChatIds([...prevIds, trimmedChat])!;
  const nextColumn: TaskColumn =
    task.column === "in-progress" || task.column === "done"
      ? task.column
      : "in-progress";
  const sameIds =
    prevIds.length === nextIds.length &&
    prevIds.every((id, i) => id === nextIds[i]);
  if (sameIds && nextColumn === task.column) {
    return ok(state);
  }
  const tasks = state.tasks.slice();
  tasks[idx] = {
    ...task,
    column: nextColumn,
    links: { ...task.links, chatIds: nextIds },
  };
  return ok({ ...state, tasks });
}

export function unlinkTaskChat(
  state: StoreState,
  chatId: string,
  taskId?: string,
): Result<StoreState> {
  const trimmedChat = chatId.trim();
  if (!trimmedChat) return fail("MALFORMED", "Chat id is required");
  let changed = false;
  const tasks = state.tasks.map((task) => {
    if (taskId && task.id !== taskId) return task;
    const prevIds = task.links.chatIds;
    if (!prevIds || !prevIds.includes(trimmedChat)) return task;
    changed = true;
    const remaining = prevIds.filter((id) => id !== trimmedChat);
    const nextLinks: TaskLinks = { ...task.links };
    if (remaining.length > 0) {
      nextLinks.chatIds = remaining;
    } else {
      delete nextLinks.chatIds;
    }
    return { ...task, links: nextLinks };
  });
  return changed ? ok({ ...state, tasks }) : ok(state);
}

export function completeTasksForArchivedChat(
  state: StoreState,
  chatId: string,
  activeChatIds?: readonly string[],
): Result<StoreState> {
  const trimmedChat = chatId.trim();
  if (!trimmedChat) return fail("MALFORMED", "Chat id is required");
  const activeSet =
    activeChatIds !== undefined
      ? new Set(activeChatIds.map((id) => id.trim()).filter(Boolean))
      : null;
  let changed = false;
  const tasks = state.tasks.map((task) => {
    if (task.column === "done") return task;
    const ids = task.links.chatIds;
    if (!ids || !ids.includes(trimmedChat)) return task;
    const hasOtherActive = ids.some(
      (other) =>
        other !== trimmedChat &&
        (activeSet === null ? true : activeSet.has(other)),
    );
    if (hasOtherActive) return task;
    changed = true;
    return { ...task, column: "done" as TaskColumn };
  });
  return changed ? ok({ ...state, tasks }) : ok(state);
}
