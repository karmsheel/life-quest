/**
 * Phone Door v2 vault-core operations: idempotency ledger, audio transcription
 * tracking, Notebox reads/prompts, Today & this week board reads, practice
 * toggles, and task handover brief builders.
 *
 * All vault writes stay atomic and schema-v1-compatible (no vault schema bump).
 * State specific to the phone door's sync/transcription bookkeeping lives under
 * `.lifequest/phone/`, beside `devices.json` and `drafts/`.
 */
import fs from "node:fs/promises";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWriteFile } from "./atomic-write.ts";
import { todayLocalIso } from "./calendar-date.ts";
import { deleteRow, insertRows, listDatabases, listRows, upsertRow } from "./domain-databases.ts";
import { isDomainLive, liveAreaSlugs } from "./area-fence.ts";
import { liveDomainSlugs, unlockedAreas } from "./domain-lens.ts";
import { loadGoals } from "./goals.ts";
import { loadMapState } from "./map/persist.ts";
import type { TaskColumn } from "./map/public.ts";
import { openVault } from "./open-vault.ts";
import { phonePaths } from "./phone-queue.ts";
import {
  PHONE_NOTEBOX_DEFAULT_LIMIT,
  PHONE_NOTEBOX_MAX_LIMIT,
  type PhoneAreaOption,
  type PhoneNoteboxAttachment,
  type PhoneNoteboxItem,
  type PhoneNoteboxProcessIntent,
  type PhoneNoteboxSnapshot,
  type PhoneProjectOption,
  type PhoneTodayPractice,
  type PhoneTodayRecurring,
  type PhoneTodaySnapshot,
  type PhoneTodayTask,
  type PhoneTranscriptionStatus,
} from "./phone.ts";
import {
  findPracticeDatabases,
  practiceColumn,
  practiceKindFor,
  todayPractices,
  type PracticeHabit,
  type PracticeLogRow,
} from "./practices.ts";
import { projectList } from "./projects.ts";
import { dueRecurringItems } from "./recurrence.ts";
import { listSignals } from "./signal-chain.ts";
import type {
  Result,
  SignalAttachment,
  SignalRecord,
  Task,
} from "./types.ts";

// ── File helpers & per-file serialization ───────────────────────────────────

const MAX_IDEMPOTENCY_ENTRIES = 500;
const MAX_TRANSCRIPTION_ENTRIES = 500;

function serialisedIdempotency<T>(root: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(idempotencyFile(root)), fn);
}

function serialisedTranscription<T>(root: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(transcriptionsFile(root)), fn);
}

async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function idempotencyFile(root: string): string {
  return path.join(phonePaths(root).dir, "idempotency.json");
}

function transcriptionsFile(root: string): string {
  return path.join(phonePaths(root).dir, "transcriptions.json");
}

// ── Idempotency ledger ──────────────────────────────────────────────────────

export type PhoneIdempotencyRecord = {
  key: string;
  resourceId: string;
  createdAt: string;
};

type IdempotencyFileShape = {
  schemaVersion: 1;
  records: PhoneIdempotencyRecord[];
};

async function readIdempotencyRecords(root: string): Promise<PhoneIdempotencyRecord[]> {
  const parsed = await readJson<Partial<IdempotencyFileShape>>(idempotencyFile(root));
  if (!Array.isArray(parsed?.records)) return [];
  return parsed.records.filter(
    (row): row is PhoneIdempotencyRecord =>
      !!row &&
      typeof row.key === "string" &&
      typeof row.resourceId === "string" &&
      typeof row.createdAt === "string",
  );
}

export async function lookupPhoneIdempotency(
  root: string,
  scope: string,
  clientId: string,
): Promise<PhoneIdempotencyRecord | null> {
  const key = `${scope}:${clientId}`;
  const records = await readIdempotencyRecords(root);
  return records.find((row) => row.key === key) ?? null;
}

export async function recordPhoneIdempotency(
  root: string,
  scope: string,
  clientId: string,
  resourceId: string,
): Promise<PhoneIdempotencyRecord> {
  const key = `${scope}:${clientId}`;
  return serialisedIdempotency(root, async () => {
    const records = await readIdempotencyRecords(root);
    const existing = records.find((row) => row.key === key);
    if (existing) return existing;
    const entry: PhoneIdempotencyRecord = {
      key,
      resourceId,
      createdAt: new Date().toISOString(),
    };
    const next = [entry, ...records].slice(0, MAX_IDEMPOTENCY_ENTRIES);
    await atomicWriteFile(
      idempotencyFile(root),
      `${JSON.stringify({ schemaVersion: 1, records: next }, null, 2)}\n`,
    );
    return entry;
  });
}

// ── Transcription status ledger ─────────────────────────────────────────────

export type PhoneTranscriptionRecord = {
  signalId: string;
  status: PhoneTranscriptionStatus;
  error: string | null;
  updatedAt: string;
};

type TranscriptionsFileShape = {
  schemaVersion: 1;
  records: PhoneTranscriptionRecord[];
};

async function readTranscriptionRecords(root: string): Promise<PhoneTranscriptionRecord[]> {
  const parsed = await readJson<Partial<TranscriptionsFileShape>>(transcriptionsFile(root));
  if (!Array.isArray(parsed?.records)) return [];
  return parsed.records.filter(
    (row): row is PhoneTranscriptionRecord =>
      !!row &&
      typeof row.signalId === "string" &&
      (row.status === "none" ||
        row.status === "pending" ||
        row.status === "done" ||
        row.status === "failed") &&
      (row.error === null || typeof row.error === "string") &&
      typeof row.updatedAt === "string",
  );
}

export async function readPhoneTranscriptionMap(
  root: string,
): Promise<Map<string, PhoneTranscriptionRecord>> {
  const records = await readTranscriptionRecords(root);
  return new Map(records.map((row) => [row.signalId, row]));
}

export async function setPhoneTranscriptionState(
  root: string,
  signalId: string,
  status: PhoneTranscriptionStatus,
  error: string | null = null,
): Promise<PhoneTranscriptionRecord> {
  return serialisedTranscription(root, async () => {
    const records = await readTranscriptionRecords(root);
    const entry: PhoneTranscriptionRecord = {
      signalId,
      status,
      error,
      updatedAt: new Date().toISOString(),
    };
    const next = [entry, ...records.filter((row) => row.signalId !== signalId)].slice(
      0,
      MAX_TRANSCRIPTION_ENTRIES,
    );
    await atomicWriteFile(
      transcriptionsFile(root),
      `${JSON.stringify({ schemaVersion: 1, records: next }, null, 2)}\n`,
    );
    return entry;
  });
}

// ── Shared helpers ──────────────────────────────────────────────────────────

function isAudioAttachment(name: string, mime: string): boolean {
  const m = mime.toLowerCase();
  if (m.startsWith("audio/")) return true;
  const ext = path.extname(name).slice(1).toLowerCase();
  return ext === "m4a" || ext === "mp3" || ext === "wav" || ext === "ogg" || ext === "aac" || ext === "opus" || ext === "webm";
}

export function formatPhoneNoteboxAttachment(
  attachment: SignalAttachment | null,
): PhoneNoteboxAttachment | null {
  if (!attachment) return null;
  if (attachment.kind === "link") {
    return { kind: "link", url: attachment.url };
  }
  if (attachment.kind === "image") {
    return {
      kind: "image",
      relPath: attachment.relPath,
      name: attachment.name,
      mime: attachment.mime,
    };
  }
  return {
    kind: "file",
    relPath: attachment.relPath,
    name: attachment.name,
    mime: attachment.mime,
    size: attachment.size,
    isAudio: isAudioAttachment(attachment.name, attachment.mime),
  };
}

export function toPhoneNoteboxItem(
  signal: SignalRecord,
  transcription?: PhoneTranscriptionRecord | null,
): PhoneNoteboxItem {
  return {
    id: signal.id,
    createdAt: signal.createdAt,
    updatedAt: signal.updatedAt,
    type: signal.type,
    status: signal.status ?? "inbox",
    priority: signal.priority ?? null,
    domainSlug: signal.domainSlug,
    projectId: signal.projectId ?? null,
    title: signal.title,
    body: signal.body,
    capturedFrom: signal.capturedFrom ?? null,
    attachment: formatPhoneNoteboxAttachment(signal.attachment),
    transcriptionStatus: transcription?.status ?? "none",
    transcriptionError: transcription?.error ?? null,
  };
}

async function readAreasAndProjects(
  root: string,
): Promise<{
  areas: PhoneAreaOption[];
  projects: PhoneProjectOption[];
  /** Every live area slug, the base area included. Empty when the vault cannot be read. */
  liveSlugs: ReadonlySet<string>;
}> {
  const areas: PhoneAreaOption[] = [];
  const liveSlugs = new Set<string>();
  const snap = await openVault(root);
  if (snap.ok) {
    for (const slug of liveDomainSlugs(snap.value.domains)) liveSlugs.add(slug);
    for (const domain of unlockedAreas(snap.value.domains)) {
      areas.push({ slug: domain.slug, name: domain.meta.name });
    }
  }
  const projects: PhoneProjectOption[] = [];
  const listed = await projectList(root);
  if (listed.ok) {
    for (const project of listed.value.records) {
      if (project.status === "done" || project.status === "closed") continue;
      // A locked or archived area is invisible to the phone: a project filed
      // to one (before the area was locked) is not offered in any picker.
      if (project.domainSlug !== null && !liveSlugs.has(project.domainSlug)) continue;
      projects.push({
        id: project.id,
        title: project.title,
        status: project.status,
      });
    }
  }
  return { areas, projects, liveSlugs };
}

// ── Notebox read & promote helpers ──────────────────────────────────────────

export type PhoneNoteboxFilter = {
  status?: string | null;
  domainSlug?: string | null;
  projectId?: string | null;
  limit?: number;
};

export async function readPhoneNotebox(
  root: string,
  filter: PhoneNoteboxFilter = {},
  now: Date = new Date(),
): Promise<Result<PhoneNoteboxSnapshot>> {
  const listed = await listSignals(root);
  if (!listed.ok) return listed;
  const transcriptions = await readPhoneTranscriptionMap(root);
  const { areas, projects, liveSlugs } = await readAreasAndProjects(root);

  const rawLimit =
    typeof filter.limit === "number" && Number.isFinite(filter.limit)
      ? Math.floor(filter.limit)
      : PHONE_NOTEBOX_DEFAULT_LIMIT;
  const limit = Math.max(1, Math.min(PHONE_NOTEBOX_MAX_LIMIT, rawLimit));

  const items = listed.value.records
    .filter((row) => !row.deletedAt)
    // Locked and archived areas are invisible to the phone: an item filed to
    // one (by a direct vault edit, or by an older build that did not refuse
    // the slug) is absent from the list, as no phone read reaches that area.
    .filter((row) => row.domainSlug === null || liveSlugs.has(row.domainSlug))
    .filter((row) => !filter.status || filter.status === "all" || row.status === filter.status)
    .filter((row) => {
      if (!filter.domainSlug || filter.domainSlug === "all") return true;
      if (filter.domainSlug === "none") return row.domainSlug === null;
      return row.domainSlug === filter.domainSlug;
    })
    .filter((row) => !filter.projectId || filter.projectId === "all" || row.projectId === filter.projectId)
    .slice(0, limit)
    .map((row) => toPhoneNoteboxItem(row, transcriptions.get(row.id) ?? null));

  return {
    ok: true,
    value: {
      readAt: now.toISOString(),
      items,
      areas,
      projects,
    },
  };
}

function capTaskTitle(title: string): string {
  return title.length > 80 ? `${title.slice(0, 80)}...` : title;
}

export function deriveTaskFromSignal(signal: SignalRecord): {
  title: string;
  notes: string;
} {
  const body = signal.body.trim();
  if (body) {
    let title = "";
    for (const line of body.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) {
        title = trimmed;
        break;
      }
    }
    return { title: capTaskTitle(title || "Notebox capture"), notes: body };
  }
  const attachment = signal.attachment;
  if (attachment?.kind === "link") {
    let host = attachment.url;
    try {
      host = new URL(attachment.url).hostname.replace(/^www\./i, "");
    } catch {
      // keep raw URL
    }
    return { title: capTaskTitle(`Link: ${host}`), notes: attachment.url };
  }
  if (attachment?.kind === "image") {
    return { title: capTaskTitle(`Image: ${attachment.name}`), notes: attachment.name };
  }
  if (attachment?.kind === "file") {
    return { title: capTaskTitle(`File: ${attachment.name}`), notes: attachment.name };
  }
  return { title: "Notebox capture", notes: "" };
}

export async function buildPhoneNoteboxCompanionPrompt(
  root: string,
  signal: SignalRecord,
  intent: PhoneNoteboxProcessIntent,
  instruction?: string | null,
): Promise<{ title: string; prompt: string }> {
  const { areas, projects } = await readAreasAndProjects(root);
  const areaName = signal.domainSlug
    ? areas.find((a) => a.slug === signal.domainSlug)?.name ?? signal.domainSlug
    : "Life (general)";
  const projectTitle = signal.projectId
    ? projects.find((p) => p.id === signal.projectId)?.title ?? signal.projectId
    : null;

  const headline = deriveTaskFromSignal(signal).title;
  const title = `Notebox · ${headline.slice(0, 60)}`;
  const lines: string[] = [
    `Process this Notebox capture (id: ${signal.id}) into ${intent}.`,
    `Area: ${areaName}`,
  ];
  if (projectTitle) lines.push(`Project: ${projectTitle}`);
  if (signal.priority) lines.push(`Priority: ${signal.priority}`);
  if (signal.attachment) {
    if (signal.attachment.kind === "link") {
      lines.push(`Link: ${signal.attachment.url}`);
    } else {
      lines.push(`Attachment: ${signal.attachment.name} (${signal.attachment.mime})`);
    }
  }
  if (signal.body.trim()) {
    lines.push("", "Capture:", signal.body.trim());
  }
  if (instruction && instruction.trim()) {
    lines.push("", `Operator note: ${instruction.trim()}`);
  }
  lines.push(
    "",
    intent === "action"
      ? "Turn this into concrete task(s) on the Act board and update the signal status when done."
      : intent === "knowledge"
        ? "Distill this into a clear Library note or doctrine update (locked documents and library writes go through Decisions for approval)."
        : "Organize this reference information into the right area/project or suggest next steps without overwriting locked documents.",
  );
  return { title, prompt: lines.join("\n") };
}

// ── Today & this week board ─────────────────────────────────────────────────

function textCell(cells: Record<string, unknown>, columnId: string | undefined): string {
  if (!columnId) return "";
  const value = cells[columnId];
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function isChecked(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const word = value.trim().toLocaleLowerCase("en");
    return word === "true" || word === "yes" || word === "1";
  }
  return false;
}

async function readPracticesForArea(
  root: string,
  areaSlug: string,
  now: Date,
): Promise<PhoneTodayPractice[]> {
  const listed = await listDatabases(root, areaSlug);
  if (!listed.ok) return [];
  const found = findPracticeDatabases(
    listed.value.map((entry) => ({ domainSlug: areaSlug, database: entry.database })),
  );
  if (!found.habits || !found.log) return [];

  const habitsDb = found.habits.database;
  const logDb = found.log.database;
  const habitsRes = await listRows(root, areaSlug, habitsDb.id);
  const logRes = await listRows(root, areaSlug, logDb.id);
  if (!habitsRes.ok || !logRes.ok) return [];

  const habitCol = practiceColumn(habitsDb, "habit");
  const freqCol = practiceColumn(habitsDb, "frequency");
  const targetCol = practiceColumn(habitsDb, "target");
  const unitCol = practiceColumn(habitsDb, "unit");
  const activeCol = practiceColumn(habitsDb, "active");
  const practiceCol = practiceColumn(logDb, "practice");
  const dateCol = practiceColumn(logDb, "date");
  if (!habitCol || !practiceCol || !dateCol) return [];

  const habits: PracticeHabit[] = habitsRes.value.map((row) => {
    const targetVal = textCell(row.cells, targetCol?.id);
    const unitVal = textCell(row.cells, unitCol?.id);
    return {
      id: row.id,
      habit: textCell(row.cells, habitCol.id),
      frequency: textCell(row.cells, freqCol?.id),
      target: [targetVal, unitVal].filter(Boolean).join(" "),
      active: activeCol ? isChecked(row.cells[activeCol.id]) : true,
    };
  });

  const logRows: PracticeLogRow[] = logRes.value.map((row) => ({
    id: row.id,
    practice: textCell(row.cells, practiceCol.id),
    date: textCell(row.cells, dateCol.id),
  }));

  return todayPractices(habits, logRows, now).map((row) => ({
    areaSlug,
    habitId: row.habitId,
    habit: row.habit,
    frequency: row.frequency,
    target: row.target,
    doneToday: row.doneToday,
    ...(row.practiceRowId ? { practiceRowId: row.practiceRowId } : {}),
  }));
}

export async function togglePhonePractice(
  root: string,
  areaSlug: string,
  habitId: string,
  now: Date = new Date(),
): Promise<Result<PhoneTodayPractice>> {
  // The phone reaches only an area it can see: a locked or archived area's
  // practice tables are refused before they are read or written.
  if (!(await isDomainLive(root, areaSlug))) {
    return { ok: false, error: `No Habits / Daily practices tables in ${areaSlug}` };
  }
  const listed = await listDatabases(root, areaSlug);
  if (!listed.ok) return listed;
  const found = findPracticeDatabases(
    listed.value.map((entry) => ({ domainSlug: areaSlug, database: entry.database })),
  );
  if (!found.habits || !found.log) {
    return { ok: false, error: `No Habits / Daily practices tables in ${areaSlug}` };
  }

  const habitsDb = found.habits.database;
  const logDb = found.log.database;
  const habitsRes = await listRows(root, areaSlug, habitsDb.id);
  const logRes = await listRows(root, areaSlug, logDb.id);
  if (!habitsRes.ok) return habitsRes;
  if (!logRes.ok) return logRes;

  const habitCol = practiceColumn(habitsDb, "habit");
  const freqCol = practiceColumn(habitsDb, "frequency");
  const targetCol = practiceColumn(habitsDb, "target");
  const unitCol = practiceColumn(habitsDb, "unit");
  const activeCol = practiceColumn(habitsDb, "active");
  const lastDoneCol = practiceColumn(habitsDb, "last_done");
  const practiceCol = practiceColumn(logDb, "practice");
  const dateCol = practiceColumn(logDb, "date");
  const kindCol = practiceColumn(logDb, "kind");
  if (!habitCol || !practiceCol || !dateCol) {
    return { ok: false, error: "Practice tables are missing required columns" };
  }

  const habits: PracticeHabit[] = habitsRes.value.map((row) => {
    const targetVal = textCell(row.cells, targetCol?.id);
    const unitVal = textCell(row.cells, unitCol?.id);
    return {
      id: row.id,
      habit: textCell(row.cells, habitCol.id),
      frequency: textCell(row.cells, freqCol?.id),
      target: [targetVal, unitVal].filter(Boolean).join(" "),
      active: activeCol ? isChecked(row.cells[activeCol.id]) : true,
    };
  });
  const logRows: PracticeLogRow[] = logRes.value.map((row) => ({
    id: row.id,
    practice: textCell(row.cells, practiceCol.id),
    date: textCell(row.cells, dateCol.id),
  }));

  const current = todayPractices(habits, logRows, now).find((row) => row.habitId === habitId);
  if (!current) {
    return { ok: false, error: "Practice not found" };
  }

  const today = todayLocalIso(now);
  if (current.doneToday && current.practiceRowId) {
    const deleted = await deleteRow(root, areaSlug, logDb.id, current.practiceRowId);
    if (!deleted.ok) return deleted;
    return {
      ok: true,
      value: {
        areaSlug,
        habitId: current.habitId,
        habit: current.habit,
        frequency: current.frequency,
        target: current.target,
        doneToday: false,
      },
    };
  }

  const cells: Record<string, unknown> = {
    [practiceCol.id]: current.habit,
    [dateCol.id]: today,
  };
  if (kindCol) {
    const kind = practiceKindFor(current.habit, kindCol.options);
    if (kind) cells[kindCol.id] = kind;
  }
  const newRowId = randomUUID();
  const inserted = await insertRows(root, areaSlug, logDb.id, [{ id: newRowId, cells }]);
  if (!inserted.ok) return inserted;
  const createdRowId = inserted.value.ids[0] ?? newRowId;

  if (lastDoneCol) {
    const habitRow = habitsRes.value.find((row) => row.id === habitId);
    if (habitRow) {
      await upsertRow(root, areaSlug, habitsDb.id, {
        id: habitId,
        cells: { ...habitRow.cells, [lastDoneCol.id]: today },
      }).catch(() => undefined);
    }
  }

  return {
    ok: true,
    value: {
      areaSlug,
      habitId: current.habitId,
      habit: current.habit,
      frequency: current.frequency,
      target: current.target,
      doneToday: true,
      ...(createdRowId ? { practiceRowId: createdRowId } : {}),
    },
  };
}

function toPhoneTodayTask(task: Task): PhoneTodayTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    column: task.column as "today" | "in-progress" | "this-week",
    domainSlug: task.links.domainSlug ?? null,
    projectId: task.links.projectId ?? null,
    goalId: task.links.goalId ?? null,
  };
}

/**
 * The area fence the phone applies to a map task.
 *
 * A task is the phone's only when the area it names — and the area of the
 * project or goal it points at — is live (unlocked, unarchived). Locking an
 * area hides its projects and goals from the phone; without this fence its
 * task lists and its handover brief still carried a card filed to that area
 * and the summary of a project filed to it.
 */
export type PhoneTaskFence = {
  liveSlugs: ReadonlySet<string>;
  /** Projects and goals whose own area is locked or archived. */
  hiddenProjectIds: ReadonlySet<string>;
  hiddenGoalIds: ReadonlySet<string>;
};

export async function readPhoneTaskFence(root: string): Promise<PhoneTaskFence> {
  const liveSlugs = await liveAreaSlugs(root);
  const hiddenProjectIds = new Set<string>();
  const hiddenGoalIds = new Set<string>();
  const projects = await projectList(root);
  if (projects.ok) {
    for (const project of projects.value.records) {
      if (project.domainSlug !== null && !liveSlugs.has(project.domainSlug)) {
        hiddenProjectIds.add(project.id);
      }
    }
  }
  const goals = await loadGoals(root);
  if (goals.ok) {
    for (const goal of goals.value) {
      if (goal.domainSlug !== null && !liveSlugs.has(goal.domainSlug)) {
        hiddenGoalIds.add(goal.id);
      }
    }
  }
  return { liveSlugs, hiddenProjectIds, hiddenGoalIds };
}

/** Whether one map task is inside the phone's live-area fence. */
export function phoneTaskVisible(
  task: Pick<Task, "links">,
  fence: PhoneTaskFence,
): boolean {
  const slug = task.links.domainSlug;
  if (slug !== undefined && slug !== null && !fence.liveSlugs.has(slug)) return false;
  if (task.links.projectId && fence.hiddenProjectIds.has(task.links.projectId)) return false;
  if (task.links.goalId && fence.hiddenGoalIds.has(task.links.goalId)) return false;
  return true;
}

export async function readPhoneToday(
  root: string,
  now: Date = new Date(),
): Promise<Result<PhoneTodaySnapshot>> {
  const snap = await openVault(root);
  if (!snap.ok) return snap;

  const todayDate = todayLocalIso(now);
  const { areas, projects } = await readAreasAndProjects(root);
  const taskFence = await readPhoneTaskFence(root);
  const map = snap.value.map;

  const recurringDue: PhoneTodayRecurring[] = [];
  const todayTasks: PhoneTodayTask[] = [];
  const thisWeekTasks: PhoneTodayTask[] = [];

  if (map) {
    const since =
      typeof snap.value.lifequest.createdAt === "string" &&
      snap.value.lifequest.createdAt.length >= 10
        ? snap.value.lifequest.createdAt.slice(0, 10)
        : undefined;
    const due = dueRecurringItems(
      map.recurring ?? [],
      snap.value.reviews ?? [],
      {
        weekStartDay: snap.value.settings.weekStartDay,
        reviewAvailability: snap.value.settings.reviewAvailability,
        dismissed: map.dismissedRecurring,
        ...(since ? { since } : {}),
      },
      now,
    );
    for (const item of due) {
      if (item.state !== "overdue" && item.state !== "today") continue;
      recurringDue.push({
        id: item.id,
        title: item.title,
        state: item.state,
        dueDate: item.dueDate,
        domainSlug: null,
        kind: item.kind,
      });
    }

    for (const task of map.tasks) {
      // Locked and archived areas are invisible to the phone: a task filed to
      // one (or pointing at its project or goal) is not a card the phone sees.
      if (!phoneTaskVisible(task, taskFence)) continue;
      if (task.column === "today" || task.column === "in-progress") {
        todayTasks.push(toPhoneTodayTask(task));
      } else if (task.column === "this-week") {
        thisWeekTasks.push(toPhoneTodayTask(task));
      }
    }
  }

  const practices: PhoneTodayPractice[] = [];
  for (const area of areas) {
    try {
      const areaPractices = await readPracticesForArea(root, area.slug, now);
      practices.push(...areaPractices);
    } catch {
      // One unreadable area must not break the Today card.
    }
  }

  return {
    ok: true,
    value: {
      readAt: now.toISOString(),
      todayDate,
      recurringDue,
      todayTasks,
      thisWeekTasks,
      practices,
      areas,
      projects,
    },
  };
}

const COLUMN_LABEL_MAP: Record<TaskColumn, string> = {
  today: "Today",
  "in-progress": "In progress",
  "this-week": "This week",
  "next-30-days": "Next 30 days",
  backlog: "Backlog",
  done: "Done",
};

/**
 * Build the desktop-equivalent handover title and brief for one Act board task.
 * Carries the task's notes plus its linked area, goal, and project context.
 */
export async function buildPhoneTaskHandover(
  root: string,
  taskId: string,
): Promise<Result<{ task: Task; title: string; brief: string }>> {
  const loaded = await loadMapState(root);
  if (!loaded.ok) return loaded;
  const task = loaded.value.tasks.find((row) => row.id === taskId);
  if (!task) return { ok: false, error: "Task not found" };
  // A task filed to a locked or archived area — or pointing at a project or
  // goal in one — is not the phone's to hand to the companion.
  if (!phoneTaskVisible(task, await readPhoneTaskFence(root))) {
    return { ok: false, error: "Task not found" };
  }

  const [goalsRes, projectsRes, snap] = await Promise.all([
    loadGoals(root),
    projectList(root),
    openVault(root),
  ]);

  const goal =
    task.links.goalId && goalsRes.ok
      ? goalsRes.value.find((g) => g.id === task.links.goalId) ?? null
      : null;
  const project =
    task.links.projectId && projectsRes.ok
      ? projectsRes.value.records.find((p) => p.id === task.links.projectId) ?? null
      : null;
  const area =
    task.links.domainSlug && snap.ok
      ? snap.value.domains.find((d) => d.slug === task.links.domainSlug) ?? null
      : null;

  const lines: string[] = [
    `Take this task from the Act board (id: ${task.id}):`,
    `Title: ${task.title}`,
    `Column: ${COLUMN_LABEL_MAP[task.column] ?? task.column}`,
  ];
  if (area) lines.push(`Area: ${area.meta.name} (${area.slug})`);
  else if (task.links.domainSlug) lines.push(`Area: ${task.links.domainSlug}`);
  if (goal) lines.push(`Goal: ${goal.name}`);
  if (project) {
    lines.push(`Project: ${project.title} (${project.status})`);
    if (project.summary) lines.push(`Project summary: ${project.summary}`);
    if (project.stateNote) lines.push(`Current state: ${project.stateNote}`);
    if (project.nextAction) lines.push(`Next action: ${project.nextAction}`);
  }
  if (task.notes.trim()) {
    lines.push("", "Task notes:", task.notes.trim());
  }
  lines.push(
    "",
    "Work through this task using vault tools. Move the task card or report back what you finished and any decision that needs my approval.",
  );

  return {
    ok: true,
    value: {
      task,
      title: `Task · ${task.title}`,
      brief: lines.join("\n"),
    },
  };
}
