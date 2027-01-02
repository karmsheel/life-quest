/**
 * Runtime shape check for a map command before the engine dispatches it.
 *
 * The `Command` union types every field, so inside TypeScript every handler
 * trusts `command.title` to be a string and `command.items` to be an array.
 * That holds for the renderer and for the engine's own tests, but the command
 * can also come from JSON: the MCP tool door casts model-supplied tool
 * arguments into a command (`commandForTool`), an approved day-template
 * Decision is parsed out of `proposedBodyMarkdown`, and the phone door builds
 * one from request bodies. A model that omits `title` or sends `items: "oops"`
 * used to reach those handlers and either throw a TypeError out of the call or
 * — for the week writers — persist a value the loader does not normalize, so
 * `map.json` stayed unreadable for that week.
 *
 * This check sits in `applyCommand`, the one place every door's command passes
 * through, and answers MALFORMED before a handler runs. It only validates the
 * fields a handler reads; value rules (a colour id, a date range, a task
 * column) stay with the handlers that own them.
 */
import type { Command } from "./types.ts";

type Check = (value: unknown) => boolean;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const isString: Check = (value) => typeof value === "string";
const isNumber: Check = (value) => typeof value === "number" && Number.isFinite(value);
const isBoolean: Check = (value) => typeof value === "boolean";
const isStringOrNull: Check = (value) => value === null || typeof value === "string";

const PRIORITIES = new Set(["required", "semi-optional", "optional"]);

/** `{ id, text }` rows — the day-type checklist items and the default week. */
const isChecklistItems: Check = (value) =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      isPlainObject(item) &&
      typeof item.id === "string" &&
      typeof item.text === "string",
  );

/**
 * `{ id, text, priority }` rows — a detached week's days and weekly items.
 * `priority` is optional in the tool schema, so an absent one is left to the
 * editor's own default; a present one has to be one of the three the UI draws.
 */
const isWeekItems: Check = (value) =>
  Array.isArray(value) &&
  value.every(
    (item) =>
      isPlainObject(item) &&
      typeof item.id === "string" &&
      typeof item.text === "string" &&
      (item.priority === undefined || (typeof item.priority === "string" && PRIORITIES.has(item.priority))),
  );

const isStringArray: Check = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** The link fields a task can carry; dangling ids are allowed, wrong types are not. */
const isTaskLinks: Check = (value) => {
  if (!isPlainObject(value)) return false;
  for (const key of ["goalId", "projectId", "domainSlug", "date", "signalId"]) {
    const field = value[key];
    if (field !== undefined && field !== null && typeof field !== "string") return false;
  }
  const weekItem = value.weekItem;
  if (weekItem !== undefined && weekItem !== null) {
    if (!isPlainObject(weekItem)) return false;
    if (!isNumber(weekItem.year)) return false;
    if (typeof weekItem.monday !== "string") return false;
    if (typeof weekItem.itemId !== "string") return false;
  }
  const chatIds = value.chatIds;
  if (chatIds !== undefined && chatIds !== null) {
    if (!isStringArray(chatIds)) return false;
  }
  return true;
};

/** The grid-block fields `assertGridBlock` reads; the ranges stay with it. */
const isGridBlock: Check = (value) =>
  isPlainObject(value) &&
  typeof value.itemId === "string" &&
  isNumber(value.weekday) &&
  isNumber(value.startMinutes) &&
  isNumber(value.durationMinutes);

type CommandSpec = {
  required: Record<string, Check>;
  optional?: Record<string, Check>;
};

const WEEK_DAY: CommandSpec = {
  required: { year: isNumber, monday: isString, weekday: isNumber },
};

const WEEK_DAY_TYPE: CommandSpec = {
  required: { ...WEEK_DAY.required, dayTypeId: isStringOrNull },
};

const EVENT_PATCH: Record<string, Check> = {
  title: isString,
  date: isString,
  notes: isString,
  domainSlug: isStringOrNull,
  goalId: isStringOrNull,
};

const LIVE_DATE: Record<string, Check> = { date: isString };

/**
 * Keyed by the `Command` union's own type names, so a command added to the
 * union without a row here fails to type check rather than silently skipping
 * validation.
 */
const COMMAND_SPECS: Record<Command["type"], CommandSpec> = {
  createYear: { required: { year: isNumber } },
  deleteYear: { required: { year: isNumber } },
  createEvent: {
    required: { year: isNumber, title: isString, date: isString },
    optional: { notes: isString, domainSlug: isStringOrNull, goalId: isStringOrNull },
  },
  updateEvent: {
    required: { year: isNumber, id: isString },
    optional: EVENT_PATCH,
  },
  deleteEvent: { required: { year: isNumber, id: isString } },
  setMonthDay: {
    required: { year: isNumber, month: isNumber, day: isNumber, text: isString },
  },
  setMonthObjectives: { required: { year: isNumber, month: isNumber, text: isString } },
  setMonthNotes: { required: { year: isNumber, month: isNumber, text: isString } },
  createDayType: { required: { name: isString, color: isString } },
  updateDayType: {
    required: { id: isString },
    optional: { name: isString, color: isString, items: isChecklistItems },
  },
  deleteDayType: {
    required: { id: isString },
    optional: { replacementId: isString },
  },
  setDefaultWeekdayType: {
    required: { weekday: isNumber, dayTypeId: isStringOrNull },
  },
  setDefaultWeeklyItems: { required: { items: isChecklistItems } },
  setWeekDayType: WEEK_DAY_TYPE,
  setWeekDayItems: { required: { ...WEEK_DAY.required, items: isWeekItems } },
  setWeekWeeklyItems: {
    required: { year: isNumber, monday: isString, items: isWeekItems },
  },
  placeGridBlock: {
    required: { year: isNumber, monday: isString, block: isGridBlock },
  },
  clearGridBlock: {
    required: { year: isNumber, monday: isString, itemId: isString, weekday: isNumber },
  },
  resetWeek: { required: { year: isNumber, monday: isString } },
  createTask: {
    required: { title: isString },
    optional: {
      notes: isString,
      column: isString,
      links: isTaskLinks,
      priority: isString,
    },
  },
  updateTask: {
    required: { id: isString },
    optional: {
      title: isString,
      notes: isString,
      column: isString,
      links: isTaskLinks,
      priority: isString,
    },
  },
  recordTaskMention: {
    required: { id: isString, source: isString },
    optional: { date: isString, note: isString },
  },
  moveTask: {
    required: { id: isString, column: isString },
    optional: { beforeId: isStringOrNull },
  },
  deleteTask: { required: { id: isString } },
  linkTaskChat: { required: { taskId: isString, chatId: isString } },
  unlinkTaskChat: {
    required: { chatId: isString },
    optional: { taskId: isString },
  },
  completeTasksForArchivedChat: {
    required: { chatId: isString },
    optional: { activeChatIds: isStringArray },
  },
  // `recurrence` is deliberately unchecked here: the recurring engine already
  // answers any non-cadence value with its own MALFORMED refusal.
  createRecurring: {
    required: { title: isString },
    optional: { notes: isString, dueDate: isString, link: isString },
  },
  updateRecurring: {
    required: { id: isString },
    optional: { title: isString, notes: isString, dueDate: isString, link: isString, paused: isBoolean },
  },
  deleteRecurring: { required: { id: isString } },
  completeRecurring: { required: { id: isString } },
  dismissRecurring: { required: { id: isString, occurrence: isString } },
  setAboutMe: { required: { text: isString }, optional: { note: isString } },
  ensureLiveDay: { required: LIVE_DATE },
  setLiveDayType: { required: { ...LIVE_DATE, dayTypeId: isStringOrNull } },
  addLiveAdHoc: { required: { ...LIVE_DATE, text: isString } },
  placeLiveBlock: {
    required: { ...LIVE_DATE, startMinutes: isNumber, durationMinutes: isNumber },
    optional: { leftoverId: isString, taskId: isString, anchors: Array.isArray },
  },
  updateLiveBlock: {
    required: { ...LIVE_DATE, blockId: isString },
    optional: { startMinutes: isNumber, durationMinutes: isNumber, anchors: Array.isArray },
  },
  unplaceLiveBlock: { required: { ...LIVE_DATE, blockId: isString } },
  completeLiveLeftover: { required: { ...LIVE_DATE, leftoverId: isString } },
  completeLiveBlock: { required: { ...LIVE_DATE, blockId: isString } },
  deleteLiveAdHoc: { required: { ...LIVE_DATE, leftoverId: isString } },
};

/** Every command type the table knows; a new Command member must be added here. */
export const SHAPED_COMMAND_TYPES: readonly string[] = Object.keys(COMMAND_SPECS);

/**
 * The first field of `command` that is missing or the wrong type, or null when
 * the command is well formed. The message names the command and the field so
 * the tool door can pass it to the model as-is.
 */
export function commandShapeError(command: unknown): string | null {
  if (!isPlainObject(command)) return "A map command must be an object";
  const type = command.type;
  if (typeof type !== "string") return "A map command needs a type";
  const spec = COMMAND_SPECS[type as Command["type"]] as CommandSpec | undefined;
  if (!spec) return `Unknown map command: ${type}`;
  for (const [field, check] of Object.entries(spec.required)) {
    if (!check(command[field])) {
      return `${type}: ${field} is missing or has the wrong type`;
    }
  }
  for (const [field, check] of Object.entries(spec.optional ?? {})) {
    const value = command[field];
    if (value !== undefined && !check(value)) {
      return `${type}: ${field} has the wrong type`;
    }
  }
  return null;
}
