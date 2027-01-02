import type { GoalStatus, GoalsCommand } from "../types.ts";
import {
  TASK_COLUMNS,
  TASK_MENTION_NOTE_MAX,
  TASK_MENTION_SOURCES,
  TASK_PRIORITIES,
  TASK_TITLE_MAX,
} from "./tasks.ts";
import type {
  ChecklistItem,
  ColorId,
  Command,
  GridBlock,
  Recurrence,
  TaskColumn,
  TaskLinks,
  TaskMentionSource,
  TaskPriority,
  Weekday,
  WeekItem,
} from "./types.ts";

export type MapToolDef = {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
};

const COLORS = ["gold", "red", "blue", "green", "orange", "purple", "teal", "pink"];

const STRING = { type: "string" };
const STRING_OR_NULL = { type: ["string", "null"] };
const NUMBER = { type: "number" };

const WEEKDAY_ENUM = { type: "number", enum: [0, 1, 2, 3, 4, 5, 6] };
const TASK_COLUMN_ENUM = {
  type: "string",
  enum: [...TASK_COLUMNS],
};
const TASK_PRIORITY_ENUM = {
  type: "string",
  enum: [...TASK_PRIORITIES],
  description: "Operator-owned importance: low, normal (default), or high.",
};
const TASK_MENTION_SOURCE_ENUM = {
  type: "string",
  enum: [...TASK_MENTION_SOURCES],
  description: "Where the existing task was referenced: journal, chat, notebox, or review.",
};
const TASK_MENTION_NOTE = {
  type: "string",
  maxLength: TASK_MENTION_NOTE_MAX,
  description: "Optional short excerpt or context (at most 140 characters).",
};
const TASK_TITLE = { type: "string", maxLength: TASK_TITLE_MAX };
const RECURRENCE_UNIT_ENUM = {
  type: "string",
  enum: ["daily", "weekly", "monthly", "yearly"],
  description:
    "daily / weekly / monthly / yearly. weekly also needs weekday (0 = Monday … 6 = Sunday); monthly needs dayOfMonth (1-31); yearly needs month (1-12) and day.",
};
const PRIORITY_ENUM = {
  type: "string",
  enum: ["required", "semi-optional", "optional"],
};
const COLOR_ENUM = { type: "string", enum: COLORS };

const CHECKLIST_ITEM = {
  type: "object",
  properties: {
    id: STRING,
    text: STRING,
  },
};

const WEEK_ITEM = {
  type: "object",
  properties: {
    id: STRING,
    text: STRING,
    priority: PRIORITY_ENUM,
  },
};

const GRID_BLOCK = {
  type: "object",
  properties: {
    itemId: STRING,
    weekday: WEEKDAY_ENUM,
    startMinutes: NUMBER,
    durationMinutes: NUMBER,
  },
};

const TASK_LINKS = {
  type: "object",
  properties: {
    goalId: STRING,
    projectId: STRING,
    domainSlug: STRING,
    date: STRING,
    weekItem: {
      type: "object",
      properties: {
        year: NUMBER,
        monday: STRING,
        itemId: STRING,
      },
    },
    chatIds: {
      type: "array",
      items: STRING,
      description: "Companion chat session ids working this task.",
    },
  },
};

export const MAP_TOOL_DEFS: MapToolDef[] = [
  {
    name: "get_state",
    description: "Read the full Life Map store",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "create_year",
    description: "Create a live year",
    parameters: {
      type: "object",
      properties: { year: NUMBER },
      required: ["year"],
    },
  },
  {
    name: "delete_year",
    description: "Delete a year",
    parameters: {
      type: "object",
      properties: { year: NUMBER },
      required: ["year"],
    },
  },
  {
    name: "create_event",
    description: "Create a single-date Life Map event / deadline",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        title: STRING,
        date: STRING,
        notes: STRING,
        domainSlug: STRING_OR_NULL,
        goalId: STRING_OR_NULL,
      },
      required: ["year", "title", "date"],
    },
  },
  {
    name: "update_event",
    description: "Update a single-date Life Map event / deadline",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        id: STRING,
        title: STRING,
        date: STRING,
        notes: STRING,
        domainSlug: STRING_OR_NULL,
        goalId: STRING_OR_NULL,
      },
      required: ["year", "id"],
    },
  },
  {
    name: "delete_event",
    description: "Delete a Life Map event / deadline",
    parameters: {
      type: "object",
      properties: { year: NUMBER, id: STRING },
      required: ["year", "id"],
    },
  },
  {
    name: "set_month_day",
    description: "Set a month day cell",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        month: NUMBER,
        day: NUMBER,
        text: STRING,
      },
      required: ["year", "month", "day", "text"],
    },
  },
  {
    name: "set_month_objectives",
    description: "Set month Main Objectives",
    parameters: {
      type: "object",
      properties: { year: NUMBER, month: NUMBER, text: STRING },
      required: ["year", "month", "text"],
    },
  },
  {
    name: "set_month_notes",
    description: "Set month Notes",
    parameters: {
      type: "object",
      properties: { year: NUMBER, month: NUMBER, text: STRING },
      required: ["year", "month", "text"],
    },
  },
  {
    name: "create_day_type",
    description: "Create a day type",
    parameters: {
      type: "object",
      properties: { name: STRING, color: COLOR_ENUM },
      required: ["name", "color"],
    },
  },
  {
    name: "update_day_type",
    description: "Update a day type",
    parameters: {
      type: "object",
      properties: {
        id: STRING,
        name: STRING,
        color: COLOR_ENUM,
        items: { type: "array", items: CHECKLIST_ITEM },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_day_type",
    description: "Delete a day type",
    parameters: {
      type: "object",
      properties: { id: STRING, replacementId: STRING },
      required: ["id"],
    },
  },
  {
    name: "set_default_weekday_type",
    description: "Assign a day type on the default week",
    parameters: {
      type: "object",
      properties: {
        weekday: WEEKDAY_ENUM,
        dayTypeId: { type: ["string", "null"] },
      },
      required: ["weekday", "dayTypeId"],
    },
  },
  {
    name: "set_default_weekly_items",
    description: "Set default weekly-only items",
    parameters: {
      type: "object",
      properties: { items: { type: "array", items: CHECKLIST_ITEM } },
      required: ["items"],
    },
  },
  {
    name: "get_week",
    description: "Resolve a real week",
    parameters: {
      type: "object",
      properties: { year: NUMBER, monday: STRING },
      required: ["year", "monday"],
    },
  },
  {
    name: "set_week_day_type",
    description: "Set a real week's day type",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        monday: STRING,
        weekday: WEEKDAY_ENUM,
        dayTypeId: { type: ["string", "null"] },
      },
      required: ["year", "monday", "weekday", "dayTypeId"],
    },
  },
  {
    name: "set_week_day_items",
    description: "Set a real week's day items",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        monday: STRING,
        weekday: WEEKDAY_ENUM,
        items: { type: "array", items: WEEK_ITEM },
      },
      required: ["year", "monday", "weekday", "items"],
    },
  },
  {
    name: "set_week_weekly_items",
    description: "Set a real week's weekly-only items",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        monday: STRING,
        items: { type: "array", items: WEEK_ITEM },
      },
      required: ["year", "monday", "items"],
    },
  },
  {
    name: "place_grid_block",
    description: "Place a grid block on a real week",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        monday: STRING,
        block: GRID_BLOCK,
      },
      required: ["year", "monday", "block"],
    },
  },
  {
    name: "clear_grid_block",
    description: "Clear a grid block from a real week",
    parameters: {
      type: "object",
      properties: {
        year: NUMBER,
        monday: STRING,
        itemId: STRING,
        weekday: WEEKDAY_ENUM,
      },
      required: ["year", "monday", "itemId", "weekday"],
    },
  },
  {
    name: "reset_week",
    description: "Reset a real week to the default",
    parameters: {
      type: "object",
      properties: { year: NUMBER, monday: STRING },
      required: ["year", "monday"],
    },
  },
  {
    name: "create_task",
    description:
      "Create a task. When the operator explicitly asks to start or record a task in this chat, set column to 'in-progress' and include links.chatIds with the current chat id. Use links.date (YYYY-MM-DD) when there is a due date, and optional priority ('low' | 'normal' | 'high').",
    parameters: {
      type: "object",
      properties: {
        title: TASK_TITLE,
        notes: STRING,
        column: TASK_COLUMN_ENUM,
        links: TASK_LINKS,
        priority: TASK_PRIORITY_ENUM,
      },
      required: ["title"],
    },
  },
  {
    name: "link_task_chat",
    description:
      "Link an existing task to a companion chat session and move it to 'in-progress' (unless already 'in-progress' or 'done'). Use when the operator explicitly asks to track or link an existing task in this chat.",
    parameters: {
      type: "object",
      properties: {
        taskId: STRING,
        chatId: STRING,
      },
      required: ["taskId", "chatId"],
    },
  },
  {
    name: "update_task",
    description: "Update a task (title, notes, column, links including due date links.date, or priority)",
    parameters: {
      type: "object",
      properties: {
        id: STRING,
        title: TASK_TITLE,
        notes: STRING,
        column: TASK_COLUMN_ENUM,
        links: TASK_LINKS,
        priority: TASK_PRIORITY_ENUM,
      },
      required: ["id"],
    },
  },
  {
    name: "record_task_mention",
    description:
      "Record that an existing task came up again in the operator's Daily Journal, chat, Notebox, or review. Use this instead of creating a duplicate card when the operator mentions an already-tracked task. Deduplicates per (date, source) and never changes manual priority.",
    parameters: {
      type: "object",
      properties: {
        id: STRING,
        source: TASK_MENTION_SOURCE_ENUM,
        date: STRING,
        note: TASK_MENTION_NOTE,
      },
      required: ["id", "source"],
    },
  },
  {
    name: "move_task",
    description:
      "Move a task to a column, optionally directly before another task in that column",
    parameters: {
      type: "object",
      properties: {
        id: STRING,
        column: TASK_COLUMN_ENUM,
        beforeId: STRING,
      },
      required: ["id", "column"],
    },
  },
  {
    name: "delete_task",
    description: "Delete a task",
    parameters: {
      type: "object",
      properties: { id: STRING },
      required: ["id"],
    },
  },
  {
    name: "create_recurring_task",
    description:
      "Create a recurring task. It is a standing record beside the task board and appears on the Dashboard's Today & this week card when it is due. cadence is daily, weekly, monthly or yearly; weekly also needs weekday (0 = Monday … 6 = Sunday), monthly needs dayOfMonth (1-31), yearly needs month (1-12) and day. dueDate (YYYY-MM-DD) defaults to the next occurrence; link is an optional in-app route such as /review/weekly.",
    parameters: {
      type: "object",
      properties: {
        title: STRING,
        notes: STRING,
        cadence: RECURRENCE_UNIT_ENUM,
        weekday: WEEKDAY_ENUM,
        dayOfMonth: NUMBER,
        month: NUMBER,
        day: NUMBER,
        dueDate: STRING,
        link: STRING,
      },
      required: ["title", "cadence"],
    },
  },
  {
    name: "update_recurring_task",
    description:
      "Update a recurring task. Changing cadence re-anchors the due date to the next occurrence on or after today unless dueDate is given. paused stops it appearing as due.",
    parameters: {
      type: "object",
      properties: {
        id: STRING,
        title: STRING,
        notes: STRING,
        cadence: RECURRENCE_UNIT_ENUM,
        weekday: WEEKDAY_ENUM,
        dayOfMonth: NUMBER,
        month: NUMBER,
        day: NUMBER,
        dueDate: STRING,
        link: STRING,
        paused: { type: "boolean" },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_recurring_task",
    description: "Delete a recurring task",
    parameters: {
      type: "object",
      properties: { id: STRING },
      required: ["id"],
    },
  },
  {
    name: "complete_recurring_task",
    description:
      "Complete the current occurrence of a recurring task. It records the completion and advances the next due date; an overdue item moves to the next occurrence after today.",
    parameters: {
      type: "object",
      properties: { id: STRING },
      required: ["id"],
    },
  },
  {
    name: "set_about_me",
    description:
      "Update the agent-owned About Me context document (.lifequest/about.md). Use this to keep operator context current over time; pass an optional note explaining what changed for its evolution history.",
    parameters: {
      type: "object",
      properties: { text: STRING, note: STRING },
      required: ["text"],
    },
  },
  {
    name: "get_about_me_history",
    description:
      "Read the append-only evolution history of the About Me context document, newest first.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "get_doctrine",
    description: "Read Premise / Vision / Purpose / Strategy (How) for a domain (default: active domain)",
    parameters: {
      type: "object",
      properties: { domainSlug: STRING },
    },
  },
];

/**
 * Map a tool name + args to a Map command. Read-only tools (get_state,
 * get_week, get_doctrine) and unknown tools return null — the Electron
 * planner loop handles reads directly and rejects unknown tools.
 */
function omitUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value;
  }
  return out as T;
}

/**
 * The cadence the flat tool arguments describe.
 *
 * Tools speak one flat object, while a recurrence is a small tagged union, so
 * this is where the fields are gathered. The advertised vocabulary is
 * daily/weekly/monthly/yearly because that is what a person reads in the
 * editor; the stored unit is the shorter day/week/month/year. The internal
 * names are accepted too, so a caller that read them off `get_state` is not
 * punished for it. An unknown cadence is handed to the engine as-is (not
 * silently guessed at) so the refusal names the four units the caller may use
 * instead of inventing a monthly task out of stray fields.
 */
function recurrenceFromArgs(args: Record<string, unknown>): Recurrence {
  const cadence = args.cadence;
  if (cadence === "daily" || cadence === "day") return { unit: "day" };
  if (cadence === "weekly" || cadence === "week") {
    return { unit: "week", weekday: args.weekday as Weekday };
  }
  if (cadence === "monthly" || cadence === "month") {
    return { unit: "month", dayOfMonth: args.dayOfMonth as number };
  }
  if (cadence === "yearly" || cadence === "year") {
    return { unit: "year", month: args.month as number, day: args.day as number };
  }
  return { unit: cadence } as unknown as Recurrence;
}

export function commandForTool(
  name: string,
  args: Record<string, unknown>,
): Command | null {
  let command: Command | null = null;
  switch (name) {
    case "create_year":
      command = { type: "createYear", year: args.year as number };
      break;
    case "delete_year":
      command = { type: "deleteYear", year: args.year as number };
      break;
    case "create_event":
      command = {
        type: "createEvent",
        year: args.year as number,
        title: args.title as string,
        date: args.date as string,
        notes: args.notes as string | undefined,
        domainSlug: args.domainSlug as string | null | undefined,
        goalId: args.goalId as string | null | undefined,
      };
      break;
    case "update_event":
      command = {
        type: "updateEvent",
        year: args.year as number,
        id: args.id as string,
        title: args.title as string | undefined,
        date: args.date as string | undefined,
        notes: args.notes as string | undefined,
        domainSlug: args.domainSlug as string | null | undefined,
        goalId: args.goalId as string | null | undefined,
      };
      break;
    case "delete_event":
      command = { type: "deleteEvent", year: args.year as number, id: args.id as string };
      break;
    case "set_month_day":
      command = {
        type: "setMonthDay",
        year: args.year as number,
        month: args.month as number,
        day: args.day as number,
        text: args.text as string,
      };
      break;
    case "set_month_objectives":
      command = {
        type: "setMonthObjectives",
        year: args.year as number,
        month: args.month as number,
        text: args.text as string,
      };
      break;
    case "set_month_notes":
      command = {
        type: "setMonthNotes",
        year: args.year as number,
        month: args.month as number,
        text: args.text as string,
      };
      break;
    case "create_day_type":
      command = {
        type: "createDayType",
        name: args.name as string,
        color: args.color as ColorId,
      };
      break;
    case "update_day_type":
      command = {
        type: "updateDayType",
        id: args.id as string,
        name: args.name as string | undefined,
        color: args.color as ColorId | undefined,
        items: args.items as ChecklistItem[] | undefined,
      };
      break;
    case "delete_day_type":
      command = {
        type: "deleteDayType",
        id: args.id as string,
        replacementId: args.replacementId as string | undefined,
      };
      break;
    case "set_default_weekday_type":
      command = {
        type: "setDefaultWeekdayType",
        weekday: args.weekday as Weekday,
        dayTypeId: args.dayTypeId as string | null,
      };
      break;
    case "set_default_weekly_items":
      command = {
        type: "setDefaultWeeklyItems",
        items: args.items as ChecklistItem[],
      };
      break;
    case "set_week_day_type":
      command = {
        type: "setWeekDayType",
        year: args.year as number,
        monday: args.monday as string,
        weekday: args.weekday as Weekday,
        dayTypeId: args.dayTypeId as string | null,
      };
      break;
    case "set_week_day_items":
      command = {
        type: "setWeekDayItems",
        year: args.year as number,
        monday: args.monday as string,
        weekday: args.weekday as Weekday,
        items: args.items as WeekItem[],
      };
      break;
    case "set_week_weekly_items":
      command = {
        type: "setWeekWeeklyItems",
        year: args.year as number,
        monday: args.monday as string,
        items: args.items as WeekItem[],
      };
      break;
    case "place_grid_block":
      command = {
        type: "placeGridBlock",
        year: args.year as number,
        monday: args.monday as string,
        block: args.block as GridBlock,
      };
      break;
    case "clear_grid_block":
      command = {
        type: "clearGridBlock",
        year: args.year as number,
        monday: args.monday as string,
        itemId: args.itemId as string,
        weekday: args.weekday as Weekday,
      };
      break;
    case "reset_week":
      command = { type: "resetWeek", year: args.year as number, monday: args.monday as string };
      break;
    case "create_task":
      command = {
        type: "createTask",
        title: args.title as string,
        notes: args.notes as string | undefined,
        column: args.column as TaskColumn | undefined,
        links: args.links as TaskLinks | undefined,
        priority: args.priority as TaskPriority | undefined,
      };
      break;
    case "link_task_chat":
      command = {
        type: "linkTaskChat",
        taskId: args.taskId as string,
        chatId: args.chatId as string,
      };
      break;
    case "update_task":
      command = {
        type: "updateTask",
        id: args.id as string,
        title: args.title as string | undefined,
        notes: args.notes as string | undefined,
        column: args.column as TaskColumn | undefined,
        links: args.links as TaskLinks | undefined,
        priority: args.priority as TaskPriority | undefined,
      };
      break;
    case "record_task_mention":
      command = {
        type: "recordTaskMention",
        id: args.id as string,
        source: args.source as TaskMentionSource,
        date: args.date as string | undefined,
        note: args.note as string | undefined,
      };
      break;
    case "move_task":
      command = {
        type: "moveTask",
        id: args.id as string,
        column: args.column as TaskColumn,
        beforeId: args.beforeId as string | undefined,
      };
      break;
    case "delete_task":
      command = { type: "deleteTask", id: args.id as string };
      break;
    case "create_recurring_task":
      command = {
        type: "createRecurring",
        title: args.title as string,
        notes: args.notes as string | undefined,
        recurrence: recurrenceFromArgs(args),
        dueDate: args.dueDate as string | undefined,
        link: args.link as string | undefined,
      };
      break;
    case "update_recurring_task":
      command = {
        type: "updateRecurring",
        id: args.id as string,
        title: args.title as string | undefined,
        notes: args.notes as string | undefined,
        // No cadence means "leave the rhythm alone"; only an explicit cadence
        // builds a new union, so a stray weekday cannot rewrite a monthly task.
        recurrence:
          args.cadence === undefined ? undefined : recurrenceFromArgs(args),
        dueDate: args.dueDate as string | undefined,
        link: args.link as string | undefined,
        paused: args.paused as boolean | undefined,
      };
      break;
    case "delete_recurring_task":
      command = { type: "deleteRecurring", id: args.id as string };
      break;
    case "complete_recurring_task":
      command = { type: "completeRecurring", id: args.id as string };
      break;
    case "set_about_me":
      command = {
        type: "setAboutMe",
        text: args.text as string,
        note: args.note as string | undefined,
      };
      break;
    default:
      command = null;
  }
  return command === null ? null : omitUndefined(command);
}

export const GOALS_TOOL_DEFS: MapToolDef[] = [
  { name: "list_goals", description: "List vault-wide Goals", parameters: { type: "object", properties: {} } },
  {
    name: "create_goal",
    description: "Create a vault-wide Goal outcome",
    parameters: {
      type: "object",
      properties: {
        name: STRING,
        notes: STRING,
        domainSlug: STRING_OR_NULL,
        deadline: STRING_OR_NULL,
        metric: STRING_OR_NULL,
        target: { type: ["number", "null"] },
        current: { type: ["number", "null"] },
        definitionOfDone: STRING_OR_NULL,
      },
      required: ["name"],
    },
  },
  {
    name: "update_goal",
    description: "Update a Goal",
    parameters: {
      type: "object",
      properties: {
        id: STRING,
        name: STRING,
        notes: STRING,
        status: { type: "string", enum: ["open", "done"] },
        domainSlug: STRING_OR_NULL,
        deadline: STRING_OR_NULL,
        metric: STRING_OR_NULL,
        target: { type: ["number", "null"] },
        current: { type: ["number", "null"] },
        definitionOfDone: STRING_OR_NULL,
      },
      required: ["id"],
    },
  },
  {
    name: "delete_goal",
    description: "Delete a Goal",
    parameters: { type: "object", properties: { id: STRING }, required: ["id"] },
  },
];

/**
 * Map a goal tool name + args to a Goals command. list_goals and unknown
 * tools return null — the Electron planner loop handles the read.
 */
export function commandForGoalTool(
  name: string,
  args: Record<string, unknown>,
): GoalsCommand | null {
  let command: GoalsCommand | null = null;
  switch (name) {
    case "create_goal":
      command = {
        type: "createGoal",
        name: args.name as string,
        notes: args.notes as string | undefined,
        domainSlug: args.domainSlug as string | null | undefined,
        deadline: args.deadline as string | null | undefined,
        metric: args.metric as string | null | undefined,
        target: args.target as number | null | undefined,
        current: args.current as number | null | undefined,
        definitionOfDone: args.definitionOfDone as string | null | undefined,
      };
      break;
    case "update_goal":
      command = {
        type: "updateGoal",
        id: args.id as string,
        name: args.name as string | undefined,
        notes: args.notes as string | undefined,
        status: args.status as GoalStatus | undefined,
        domainSlug: args.domainSlug as string | null | undefined,
        deadline: args.deadline as string | null | undefined,
        metric: args.metric as string | null | undefined,
        target: args.target as number | null | undefined,
        current: args.current as number | null | undefined,
        definitionOfDone: args.definitionOfDone as string | null | undefined,
      };
      break;
    case "delete_goal":
      command = { type: "deleteGoal", id: args.id as string };
      break;
    default:
      command = null;
  }
  return command === null ? null : omitUndefined(command);
}
