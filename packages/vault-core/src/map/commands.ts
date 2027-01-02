import { setAboutMe } from "./about.ts";
import {
  createDayType,
  deleteDayType,
  updateDayType,
} from "./day-types.ts";
import {
  setDefaultWeekdayType,
  setDefaultWeeklyItems,
} from "./default-week.ts";
import { commandShapeError } from "./command-shape.ts";
import { fail } from "./errors.ts";
import { createEvent, deleteEvent, updateEvent } from "./events.ts";
import {
  setMonthDay,
  setMonthNotes,
  setMonthObjectives,
} from "./months.ts";
import {
  addLiveAdHoc,
  completeLiveBlock,
  completeLiveLeftover,
  deleteLiveAdHoc,
  ensureLiveDay,
  placeLiveBlock,
  setLiveDayType,
  unplaceLiveBlock,
  updateLiveBlock,
} from "./live-days.ts";
import {
  completeTasksForArchivedChat,
  createTask,
  deleteTask,
  linkTaskChat,
  moveTask,
  recordTaskMention,
  unlinkTaskChat,
  updateTask,
} from "./tasks.ts";
import {
  completeRecurring,
  createRecurring,
  deleteRecurring,
  dismissRecurring,
  updateRecurring,
} from "./recurring.ts";
import type {
  ApplyContext,
  Command,
  DayType,
  MapEvent,
  RecurringTask,
  Result,
  StoreState,
  Task,
} from "./types.ts";
import {
  clearGridBlock,
  placeGridBlock,
  resetWeek,
  setWeekDayItems,
  setWeekDayType,
  setWeekWeeklyItems,
} from "./weeks.ts";
import { createLiveYear, deleteYear, ensureCurrentYear } from "./years.ts";

export function applyCommand(
  state: StoreState,
  command: Command,
  ctx: ApplyContext,
): Result<StoreState> {
  // Every door's command passes through here, including the JSON ones cast by
  // `commandForTool` and approved day-template Decisions; refuse a wrong-typed
  // field with MALFORMED before a handler reads it (see command-shape.ts).
  const shapeError = commandShapeError(command);
  if (shapeError) return fail("MALFORMED", shapeError);
  switch (command.type) {
    case "createYear":
      return createLiveYear(ensureCurrentYear(state, ctx.today), command.year, ctx.today);
    case "deleteYear":
      return deleteYear(state, command.year, ctx.today);
    case "createEvent":
      return createEvent(
        state,
        command.year,
        command.title,
        command.date,
        ctx,
        command.notes,
        command.domainSlug,
        command.goalId,
      );
    case "updateEvent": {
      const patch: Partial<
        Pick<MapEvent, "title" | "date" | "notes" | "domainSlug" | "goalId">
      > = {};
      if (command.title !== undefined) patch.title = command.title;
      if (command.date !== undefined) patch.date = command.date;
      if (command.notes !== undefined) patch.notes = command.notes;
      if (command.domainSlug !== undefined) patch.domainSlug = command.domainSlug;
      if (command.goalId !== undefined) patch.goalId = command.goalId;
      return updateEvent(state, command.year, command.id, patch, ctx);
    }
    case "deleteEvent":
      return deleteEvent(state, command.year, command.id);
    case "setMonthDay":
      return setMonthDay(
        state,
        command.year,
        command.month,
        command.day,
        command.text,
      );
    case "setMonthObjectives":
      return setMonthObjectives(state, command.year, command.month, command.text);
    case "setMonthNotes":
      return setMonthNotes(state, command.year, command.month, command.text);
    case "createDayType":
      return createDayType(state, command.name, command.color, ctx);
    case "updateDayType": {
      const patch: Partial<Pick<DayType, "name" | "color" | "items">> = {};
      if (command.name !== undefined) patch.name = command.name;
      if (command.color !== undefined) patch.color = command.color;
      if (command.items !== undefined) patch.items = command.items;
      return updateDayType(state, command.id, patch);
    }
    case "deleteDayType":
      return deleteDayType(state, command.id, command.replacementId);
    case "setDefaultWeekdayType":
      return setDefaultWeekdayType(state, command.weekday, command.dayTypeId);
    case "setDefaultWeeklyItems":
      return setDefaultWeeklyItems(state, command.items);
    case "setWeekDayType":
      return setWeekDayType(
        state,
        command.year,
        command.monday,
        command.weekday,
        command.dayTypeId,
      );
    case "setWeekDayItems":
      return setWeekDayItems(
        state,
        command.year,
        command.monday,
        command.weekday,
        command.items,
      );
    case "setWeekWeeklyItems":
      return setWeekWeeklyItems(
        state,
        command.year,
        command.monday,
        command.items,
      );
    case "placeGridBlock":
      return placeGridBlock(state, command.year, command.monday, command.block);
    case "clearGridBlock":
      return clearGridBlock(
        state,
        command.year,
        command.monday,
        command.itemId,
        command.weekday,
      );
    case "resetWeek":
      return resetWeek(state, command.year, command.monday);
    case "createTask":
      return createTask(
        state,
        command.title,
        ctx,
        command.notes,
        command.column,
        command.links,
        command.priority,
      );
    case "updateTask": {
      const patch: Partial<
        Pick<Task, "title" | "notes" | "column" | "links" | "priority">
      > = {};
      if (command.title !== undefined) patch.title = command.title;
      if (command.notes !== undefined) patch.notes = command.notes;
      if (command.column !== undefined) patch.column = command.column;
      if (command.links !== undefined) patch.links = command.links;
      if (command.priority !== undefined) patch.priority = command.priority;
      return updateTask(state, command.id, patch, ctx);
    }
    case "recordTaskMention":
      return recordTaskMention(
        state,
        command.id,
        command.source,
        ctx,
        command.date,
        command.note,
      );
    case "moveTask":
      return moveTask(state, command.id, command.column, command.beforeId);
    case "deleteTask":
      return deleteTask(state, command.id);
    case "linkTaskChat":
      return linkTaskChat(state, command.taskId, command.chatId);
    case "unlinkTaskChat":
      return unlinkTaskChat(state, command.chatId, command.taskId);
    case "completeTasksForArchivedChat":
      return completeTasksForArchivedChat(
        state,
        command.chatId,
        command.activeChatIds,
      );
    case "createRecurring":
      return createRecurring(
        state,
        command.title,
        command.recurrence,
        ctx,
        command.notes,
        command.dueDate,
        command.link,
      );
    case "updateRecurring": {
      const patch: Partial<
        Pick<RecurringTask, "title" | "notes" | "recurrence" | "dueDate" | "link" | "paused">
      > = {};
      if (command.title !== undefined) patch.title = command.title;
      if (command.notes !== undefined) patch.notes = command.notes;
      if (command.recurrence !== undefined) patch.recurrence = command.recurrence;
      if (command.dueDate !== undefined) patch.dueDate = command.dueDate;
      if (command.link !== undefined) patch.link = command.link;
      if (command.paused !== undefined) patch.paused = command.paused;
      return updateRecurring(state, command.id, patch, ctx);
    }
    case "deleteRecurring":
      return deleteRecurring(state, command.id);
    case "completeRecurring":
      return completeRecurring(state, command.id, ctx);
    case "dismissRecurring":
      return dismissRecurring(state, command.id, command.occurrence, ctx);
    case "setAboutMe":
      return setAboutMe(state, command.text);
    case "ensureLiveDay":
      return ensureLiveDay(state, command.date, ctx);
    case "setLiveDayType":
      return setLiveDayType(state, command.date, command.dayTypeId, ctx);
    case "addLiveAdHoc":
      return addLiveAdHoc(state, command.date, command.text, ctx);
    case "placeLiveBlock":
      return placeLiveBlock(
        state,
        command.date,
        {
          leftoverId: command.leftoverId,
          taskId: command.taskId,
          startMinutes: command.startMinutes,
          durationMinutes: command.durationMinutes,
          anchors: command.anchors,
        },
        ctx,
      );
    case "updateLiveBlock":
      return updateLiveBlock(state, command.date, command.blockId, {
        startMinutes: command.startMinutes,
        durationMinutes: command.durationMinutes,
        anchors: command.anchors,
      });
    case "unplaceLiveBlock":
      return unplaceLiveBlock(state, command.date, command.blockId);
    case "completeLiveLeftover":
      return completeLiveLeftover(state, command.date, command.leftoverId);
    case "completeLiveBlock":
      return completeLiveBlock(state, command.date, command.blockId);
    case "deleteLiveAdHoc":
      return deleteLiveAdHoc(state, command.date, command.leftoverId);
    default: {
      const _exhaustive: never = command;
      return fail("MALFORMED", `Unhandled command ${JSON.stringify(_exhaustive)}`);
    }
  }
}
