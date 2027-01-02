import fs from "node:fs/promises";
import { fileLockKey, withFileLock } from "../file-lock.ts";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { appendAboutRevision } from "../about-history.ts";
import { atomicWriteFile } from "../atomic-write.ts";
import { listDomains } from "../domains.ts";
import { loadGoals } from "../goals.ts";
import { appendLog } from "../log.ts";
import { vaultPaths } from "../paths.ts";
import type { Result } from "../types.ts";
import { isLiveAreaMeta } from "../domain-lens.ts";
import { USER_ACTOR, type Actor } from "../types.ts";
import { applyCommand } from "./commands.ts";
import { emptyState } from "./empty.ts";
import { isRecurrence } from "./recurring.ts";
import {
  isTaskColumn,
  normalizeChatIds,
  normalizeTaskMentions,
  normalizeTaskPriority,
} from "./tasks.ts";
import { isMapEvent } from "./events.ts";
import { mapLogEvent } from "./log-event.ts";
import { isIsoDate, todayLocalIso } from "./dates.ts";
import type { Actor as MapActor, Command, IsoDate, LiveBlock, LiveDay, LiveLeftoverItem, LiveSource, Recurrence, RecurringCompletion, RecurringTask, StoreState, Task, TaskColumn, TaskOrigin, YearRecord } from "./types.ts";
import { ensureCurrentYear, rollover } from "./years.ts";

type MapFile = Omit<StoreState, "aboutMe">;

/**
 * Column names the board has retired.
 *
 * Renaming a column id is a data change, not a label change: a task left under
 * the old id would fall through to Backlog. The two here move to the columns
 * that replaced them, and the normalized map is written back on open.
 */
const LEGACY_TASK_COLUMNS: Record<string, TaskColumn> = {
  "this-month": "next-30-days",
  "this-quarter": "in-progress",
};

function normalizeTaskColumn(value: unknown): TaskColumn {
  if (isTaskColumn(value)) return value;
  if (typeof value === "string" && value in LEGACY_TASK_COLUMNS) {
    return LEGACY_TASK_COLUMNS[value];
  }
  return "backlog";
}

function toFile(state: StoreState): MapFile {
  return {
    dayTypes: state.dayTypes,
    defaultWeek: state.defaultWeek,
    years: state.years,
    tasks: state.tasks,
    recurring: state.recurring ?? [],
    dismissedRecurring: state.dismissedRecurring ?? {},
    liveDays: state.liveDays,
  };
}

function normalizeLinks(links: Record<string, unknown> | undefined): Task["links"] {
  const next: Task["links"] = {};
  if (!links || typeof links !== "object") return next;
  if (typeof links.goalId === "string") next.goalId = links.goalId;
  if (typeof links.projectId === "string") next.projectId = links.projectId;
  if (typeof links.date === "string") next.date = links.date;
  if (links.weekItem && typeof links.weekItem === "object") {
    next.weekItem = links.weekItem as Task["links"]["weekItem"];
  }
  if (typeof links.signalId === "string") next.signalId = links.signalId;
  if (typeof links.domainSlug === "string") next.domainSlug = links.domainSlug;
  if (Array.isArray(links.chatIds)) {
    const chatIds = normalizeChatIds(
      links.chatIds.filter((id): id is string => typeof id === "string"),
    );
    if (chatIds) next.chatIds = chatIds;
  }
  return next;
}

function normalizeYear(raw: Record<string, unknown>): YearRecord {
  const events = Array.isArray(raw.events)
    ? raw.events.filter(isMapEvent)
    : [];
  return {
    year: raw.year as number,
    status: raw.status as YearRecord["status"],
    events,
    months: raw.months as YearRecord["months"],
    detachedWeeks: (raw.detachedWeeks as YearRecord["detachedWeeks"]) ?? {},
    snapshot: raw.snapshot as YearRecord["snapshot"],
  };
}

/**
 * Who a task on disk came from.
 *
 * Only the exact literal `agent` survives; every other value — a hand-typed
 * string, a stale fixture with no origin at all — reads as `operator`, because
 * the board's default claim is that a human added the card.
 */
function normalizeTaskOrigin(value: unknown): TaskOrigin {
  return value === "agent" ? "agent" : "operator";
}

/**
 * One recurring record read from disk, or null when it cannot be drawn.
 *
 * This is the read migration for the feature: a map file written before
 * recurring tasks existed has no `recurring` key and loads as an empty list,
 * and a hand-edited record with an impossible cadence or date is dropped rather
 * than turned into a row that cannot advance. Everything optional is coerced,
 * because the file on disk is not the tool that wrote it.
 */
function normalizeRecurringItem(raw: unknown): RecurringTask | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  if (typeof r.title !== "string" || !r.title.trim()) return null;
  if (!isRecurrence(r.recurrence)) return null;
  if (typeof r.dueDate !== "string" || !isIsoDate(r.dueDate)) return null;

  const history: RecurringCompletion[] = Array.isArray(r.history)
    ? (r.history as unknown[])
        .filter((entry): entry is Record<string, unknown> => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
          const e = entry as Record<string, unknown>;
          return (
            typeof e.due === "string" &&
            isIsoDate(e.due) &&
            typeof e.completedOn === "string" &&
            isIsoDate(e.completedOn)
          );
        })
        .map((entry) => ({ due: entry.due as string, completedOn: entry.completedOn as string }))
    : [];

  const item: RecurringTask = {
    id: r.id,
    title: r.title,
    notes: typeof r.notes === "string" ? r.notes : "",
    recurrence: r.recurrence as Recurrence,
    dueDate: r.dueDate,
    paused: r.paused === true,
    history,
    origin: normalizeTaskOrigin(r.origin),
  };
  if (typeof r.link === "string" && r.link.trim().startsWith("/")) {
    item.link = r.link.trim();
  }
  return item;
}

function normalizeRecurring(raw: unknown): RecurringTask[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizeRecurringItem)
    .filter((item): item is RecurringTask => item !== null);
}

function normalizeDismissed(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof value !== "string" || !isIsoDate(value)) continue;
    out[key] = value;
  }
  return out;
}

function fromFile(file: MapFile, aboutMe: string): StoreState {
  return {
    dayTypes: file.dayTypes,
    defaultWeek: file.defaultWeek,
    years: (file.years as unknown as Record<string, unknown>[]).map(normalizeYear),
    tasks: file.tasks.map((t) => {
      const priority = normalizeTaskPriority(t.priority);
      const mentions = normalizeTaskMentions(t.mentions);
      return {
        id: t.id,
        title: t.title,
        notes: t.notes,
        // A renamed, newer, or hand-edited column must land somewhere the board
        // draws, rather than making its column key undefined.
        column: normalizeTaskColumn(t.column),
        links: normalizeLinks(t.links as unknown as Record<string, unknown>),
        origin: normalizeTaskOrigin(t.origin),
        ...(priority ? { priority } : {}),
        ...(mentions ? { mentions } : {}),
      };
    }),
    recurring: normalizeRecurring((file as unknown as Record<string, unknown>).recurring),
    dismissedRecurring: normalizeDismissed(
      (file as unknown as Record<string, unknown>).dismissedRecurring,
    ),
    liveDays: normalizeLiveDays(file.liveDays),
    aboutMe,
  };
}

function isLiveSource(value: unknown): value is LiveSource {
  if (!value || typeof value !== "object") return false;
  const s = value as LiveSource;
  if (s.type === "ad-hoc") return true;
  if (s.type === "template" && typeof s.dayTypeItemId === "string") return true;
  if (s.type === "task" && typeof s.taskId === "string") return true;
  return false;
}

/**
 * The source a leftover row may carry.
 *
 * `LiveLeftoverItem` excludes task sources by type — a task-sourced row is a
 * block on the day, not something left over — but the file on disk is still a
 * shape this loader has to police, and `isLiveSource` alone accepts all three.
 * Narrowing here keeps the filter reading like the type it produces.
 */
function isLeftoverSource(
  value: unknown,
): value is Exclude<LiveSource, { type: "task" }> {
  return isLiveSource(value) && value.type !== "task";
}

function normalizeLiveDays(raw: unknown): Record<string, LiveDay> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, LiveDay> = {};
  for (const [date, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isIsoDate(date) || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const leftover = Array.isArray(v.leftover) ? v.leftover : [];
    const blocks = Array.isArray(v.blocks) ? v.blocks : [];
    out[date] = {
      date,
      dayTypeId: typeof v.dayTypeId === "string" ? v.dayTypeId : null,
      leftover: leftover.filter((row) => {
        const r = row as LiveLeftoverItem;
        return (
          r &&
          typeof r.id === "string" &&
          typeof r.text === "string" &&
          typeof r.done === "boolean" &&
          isLeftoverSource(r.source)
        );
      }),
      blocks: blocks.filter((row) => {
        const r = row as LiveBlock;
        return (
          r &&
          typeof r.id === "string" &&
          typeof r.text === "string" &&
          typeof r.done === "boolean" &&
          Number.isInteger(r.startMinutes) &&
          Number.isInteger(r.durationMinutes) &&
          isLiveSource(r.source)
        );
      }),
    };
  }
  return out;
}

function isMapFile(value: unknown): value is MapFile {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<MapFile>;
  return (
    Array.isArray(v.dayTypes) &&
    !!v.defaultWeek &&
    Array.isArray(v.years) &&
    Array.isArray(v.tasks)
  );
}

export async function readAboutMe(rootPath: string): Promise<string> {
  try {
    return await fs.readFile(vaultPaths(rootPath).aboutMd, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw e;
  }
}

export async function writeMapState(
  rootPath: string,
  state: StoreState,
): Promise<Result<true>> {
  try {
    const paths = vaultPaths(rootPath);
    await fs.mkdir(paths.lifequestDir, { recursive: true });
    await atomicWriteFile(paths.mapJson, `${JSON.stringify(toFile(state), null, 2)}\n`);
    await atomicWriteFile(paths.aboutMd, state.aboutMe);
    return { ok: true, value: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function readMapFile(rootPath: string): Promise<
  | { ok: true; file: MapFile; aboutMe: string }
  | { ok: false; error: string }
  | { ok: false; error: string; malformed: true }
> {
  const paths = vaultPaths(rootPath);
  try {
    const raw = await fs.readFile(paths.mapJson, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: "Map store is not valid JSON", malformed: true };
    }
    if (!isMapFile(parsed)) {
      return { ok: false, error: "Map store has invalid shape", malformed: true };
    }
    const aboutMe = await readAboutMe(rootPath);
    return { ok: true, file: parsed, aboutMe };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, error: "ENOENT" };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function loadMapState(rootPath: string): Promise<
  Result<StoreState> | { ok: false; error: string; malformed: true }
> {
  const loaded = await readMapFile(rootPath);
  if (!loaded.ok) return loaded;
  return { ok: true, value: fromFile(loaded.file, loaded.aboutMe) };
}

/**
 * One in-process lock per map store.
 *
 * Every map write is a read-modify-write of the whole `map.json`: the command
 * path reads through `ensureMapOnOpen`, applies, then writes the whole file
 * back. The renderer's IPC path serializes behind the vault queue, but an MCP
 * tool call reaches `applyMapCommand` directly, so two writers can overlap and
 * the second rename silently drops the first command. An async mutex keyed by
 * vault root is enough — the engine runs in one Electron main process — and
 * `ensureMapOnOpen` takes the same lock because its normalization can write the
 * file on a read path.
 */
function withMapLock<T>(rootPath: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(`${fileLockKey(rootPath)}\u0000map`, fn);
}

export function ensureMapOnOpen(
  rootPath: string,
  today: string = todayLocalIso(),
): Promise<Result<StoreState>> {
  return withMapLock(rootPath, () => ensureMapOnOpenLocked(rootPath, today));
}

async function ensureMapOnOpenLocked(
  rootPath: string,
  today: string,
): Promise<Result<StoreState>> {
  const loaded = await readMapFile(rootPath);
  if (loaded.ok) {
    const value = fromFile(loaded.file, loaded.aboutMe);
    const next = ensureCurrentYear(rollover(value, today), today);
    const persistNeeded =
      JSON.stringify(toFile(next)) !==
      JSON.stringify({
        dayTypes: loaded.file.dayTypes,
        defaultWeek: loaded.file.defaultWeek,
        years: loaded.file.years,
        tasks: loaded.file.tasks,
        recurring: loaded.file.recurring ?? [],
        dismissedRecurring: (loaded.file as Record<string, unknown>).dismissedRecurring ?? {},
        liveDays: loaded.file.liveDays,
      });
    if (persistNeeded) {
      const saved = await writeMapState(rootPath, next);
      if (!saved.ok) return saved;
    }
    return { ok: true, value: next };
  }
  if ("malformed" in loaded && loaded.malformed) {
    return { ok: false, error: loaded.error };
  }
  const seeded = ensureCurrentYear(rollover(emptyState(), today), today);
  const saved = await writeMapState(rootPath, seeded);
  if (!saved.ok) return saved;
  return { ok: true, value: seeded };
}

export function applyMapCommand(
  rootPath: string,
  command: Command,
  actor: MapActor,
  today: string = todayLocalIso(),
  vaultActor: Actor = USER_ACTOR,
): Promise<Result<StoreState>> {
  return withMapLock(rootPath, () =>
    applyMapCommandLocked(rootPath, command, actor, today, vaultActor),
  );
}

/**
 * The area a map log entry belongs to: the command's own `domainSlug` when it
 * carries one, otherwise the area of the task or event it names. Task
 * commands keep their area on `links.domainSlug` (or only the id), so without
 * this a task created in an area that is later locked logged under `null` —
 * the base area — leaving its title visible in the Log after the lock.
 */
function commandDomainSlug(command: Command, before: StoreState): string | null {
  if ("domainSlug" in command) {
    const slug = (command as { domainSlug?: string | null }).domainSlug;
    if (slug !== undefined) return slug;
  }
  if (command.type === "createTask") return command.links?.domainSlug ?? null;
  if (command.type === "updateTask" && typeof command.links?.domainSlug === "string") {
    return command.links.domainSlug;
  }
  const taskId =
    command.type === "linkTaskChat" || command.type === "unlinkTaskChat"
      ? command.taskId
      : command.type === "updateTask" ||
          command.type === "recordTaskMention" ||
          command.type === "moveTask" ||
          command.type === "deleteTask"
        ? command.id
        : null;
  if (taskId) {
    const task = before.tasks.find((t) => t.id === taskId);
    if (task?.links.domainSlug) return task.links.domainSlug;
  }
  if (command.type === "updateEvent" || command.type === "deleteEvent") {
    for (const year of before.years) {
      const ev = year.events.find((e) => e.id === command.id);
      if (ev?.domainSlug) return ev.domainSlug;
    }
  }
  return null;
}

async function applyMapCommandLocked(
  rootPath: string,
  command: Command,
  actor: MapActor,
  today: string,
  vaultActor: Actor,
): Promise<Result<StoreState>> {
  const ensured = await ensureMapOnOpenLocked(rootPath, today);
  if (!ensured.ok) return ensured;
  const domains = await listDomains(rootPath);
  const live = domains.ok
    ? domains.value.filter((d) => isLiveAreaMeta(d.meta)).map((d) => d.slug)
    : [];
  const goals = await loadGoals(rootPath);
  const goalIds = goals.ok ? goals.value.map((g) => g.id) : [];
  const result = applyCommand(ensured.value, command, {
    actor,
    today,
    id: () => randomUUID(),
    liveDomainSlugs: live,
    goalIds,
  });
  if (!result.ok) {
    return { ok: false, error: `${result.error.code}: ${result.error.message}` };
  }
  // A no-op command returns the original state reference unchanged: skip disk
  // writes and life-log noise (for example archiving or deleting a chat that
  // was not linked to any task).
  if (result.value === ensured.value) {
    return { ok: true, value: result.value };
  }
  const saved = await writeMapState(rootPath, result.value);
  if (!saved.ok) return saved;
  if (command.type === "setAboutMe" && ensured.value.aboutMe !== result.value.aboutMe) {
    // About Me is already persisted; record its evolution without rolling back
    // if the history append fails.
    await appendAboutRevision(rootPath, {
      savedAt: new Date().toISOString(),
      bodyMarkdown: result.value.aboutMe,
      previousBodyMarkdown: ensured.value.aboutMe,
      note: command.note ?? null,
      source: vaultActor.type === "agent" ? "agent" : "save",
      actor: vaultActor,
    }).catch(() => undefined);
  }
  const ev = mapLogEvent(command);
  // Map + about are already persisted. Do not roll them back if the life-log
  // append fails; the map command itself succeeded.
  await appendLog(rootPath, {
    domainSlug: commandDomainSlug(command, ensured.value),
    type: ev.type,
    summary: ev.summary,
    payload: ev.payload,
    actor: vaultActor,
  });
  return { ok: true, value: result.value };
}
