import fs from "node:fs/promises";
import { atomicWriteFile } from "./atomic-write.ts";
import { parseFrontmatter, serializeFrontmatter } from "./frontmatter.ts";
import { vaultPaths } from "./paths.ts";
import { isValidLocalIsoDate, todayLocalIso } from "./period.ts";
import type { DailyNote, DailyNoteIndexEntry, Result } from "./types.ts";
import {
  markCacheReconciled,
  openVaultCache,
  resetVaultCache,
  shouldReconcileCache,
} from "./vault-cache.ts";

/**
 * Daily notes — the operator's journal, one markdown file per local date.
 *
 * The vault is the source of truth, so a note is a plain file at
 * `notes/daily/{YYYY-MM-DD}.md`, git-friendly like the reviews beside it. The
 * date is the identity twice over: it is the filename *and* the frontmatter
 * `date`, so "one note for the day" is structural rather than a rule the writer
 * has to remember. A second write to the same date edits that one file; it never
 * creates a sibling.
 *
 * The filename wins on read. A hand-edited `date:` that disagrees with its own
 * filename cannot make the note claim another day's window in a review pack.
 *
 * Failures are `Result`s and reads never create anything: a missing note is
 * "Daily note not found", which every caller reads as an empty day rather than
 * as an I/O problem. A note that cannot be parsed is still readable as a body —
 * `createdAt` falls back — because losing the operator's prose to a frontmatter
 * typo would be the worst outcome this module could produce. Writing is atomic.
 */

/** The one filename shape a daily note may have. */
export const DAILY_NOTE_FILE = /^(\d{4}-\d{2}-\d{2})\.md$/;

function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException).code === "ENOENT";
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function parseDailyNote(raw: string, date: string): DailyNote {
  const { data, body } = parseFrontmatter(raw);
  const updatedAt =
    typeof data.updatedAt === "string" && data.updatedAt
      ? data.updatedAt
      : new Date().toISOString();
  const createdAt =
    typeof data.createdAt === "string" && data.createdAt ? data.createdAt : updatedAt;
  return { date, createdAt, updatedAt, bodyMarkdown: body };
}

function serializeDailyNote(note: DailyNote): string {
  return serializeFrontmatter(
    {
      date: note.date,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    },
    note.bodyMarkdown,
  );
}

/**
 * A body in the one form the file holds it: no CRLF, no trailing blank space,
 * and — when there is prose — exactly one closing newline. A write reports the
 * body in this form, so the writer's answer and the next read's answer are the
 * same string rather than two spellings of one note.
 */
function canonicalBody(body: string): string {
  const trimmed = body.replace(/\r\n/g, "\n").replace(/\s+$/, "");
  return trimmed === "" ? "" : `${trimmed}\n`;
}

/**
 * First readable line of a note's markdown body, stripped of common markup and
 * trimmed to a single-line preview for the journal companion.
 */
function excerptFromBody(body: string): string | undefined {
  for (const rawLine of body.split(/\r?\n/)) {
    const cleaned = rawLine
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s+/, "")
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) {
      return cleaned.length > 120 ? `${cleaned.slice(0, 119).trimEnd()}…` : cleaned;
    }
  }
  return undefined;
}

/** Read one day's note. A date with no file is `Daily note not found`. */
export async function getDailyNote(
  rootPath: string,
  date: string,
): Promise<Result<DailyNote>> {
  if (!isValidLocalIsoDate(date)) {
    return { ok: false, error: `Invalid daily note date: ${date}` };
  }
  try {
    const raw = await fs.readFile(vaultPaths(rootPath).dailyNoteMd(date), "utf8");
    return { ok: true, value: parseDailyNote(raw, date) };
  } catch (e) {
    if (isMissing(e)) return { ok: false, error: "Daily note not found" };
    return { ok: false, error: message(e) };
  }
}

/**
 * Write the note for `date`, creating it or editing the one file that day
 * already has. The first write stamps `createdAt`; every later write keeps it.
 *
 * Two rules the write path enforces, so neither a review nor the agent ever has
 * to interpret a strange day:
 *
 * - A note must have something written in it. An empty body is refused rather
 *   than stored, so a day has exactly two states — a note with the operator's
 *   prose, or no note. Removing a day is done by deleting its file, as it is for
 *   a review.
 * - A note cannot be written for a day that has not happened. A journal is
 *   written, not scheduled, and a review must never read a day in its future.
 *   Backfilling a past day is welcome; tomorrow is not.
 */
export async function writeDailyNote(
  rootPath: string,
  input: { date: string; bodyMarkdown: string },
): Promise<Result<DailyNote>> {
  if (!isValidLocalIsoDate(input.date)) {
    return { ok: false, error: `Invalid daily note date: ${input.date}` };
  }
  const today = todayLocalIso();
  if (input.date > today) {
    return {
      ok: false,
      error: `A daily note cannot be written for a future day: ${input.date}`,
    };
  }
  const body = canonicalBody(input.bodyMarkdown);
  if (body.trim() === "") {
    return {
      ok: false,
      error: "A daily note needs something written in it",
    };
  }
  try {
    const previous = await getDailyNote(rootPath, input.date);
    const now = new Date().toISOString();
    const note: DailyNote = {
      date: input.date,
      createdAt: previous.ok ? previous.value.createdAt : now,
      updatedAt: now,
      bodyMarkdown: body,
    };
    await atomicWriteFile(
      vaultPaths(rootPath).dailyNoteMd(note.date),
      serializeDailyNote(note),
    );
    await upsertDailyNoteIndex(rootPath, note).catch(() => undefined);
    return { ok: true, value: note };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** Write one note's index row, with the file's current stat. Never throws. */
async function upsertDailyNoteIndex(rootPath: string, note: DailyNote): Promise<void> {
  try {
    const db = await openVaultCache(rootPath);
    if (!db) return;
    const st = await fs.stat(vaultPaths(rootPath).dailyNoteMd(note.date));
    db.prepare(
      "INSERT INTO daily_notes_idx(date, updated_at, excerpt, error, mtime_ms, size) " +
        "VALUES(?, ?, ?, NULL, ?, ?) " +
        "ON CONFLICT(date) DO UPDATE SET updated_at = excluded.updated_at, " +
        "excerpt = excluded.excerpt, error = NULL, mtime_ms = excluded.mtime_ms, size = excluded.size",
    ).run(
      note.date,
      note.updatedAt,
      excerptFromBody(note.bodyMarkdown) ?? null,
      st.mtimeMs,
      st.size,
    );
  } catch {
    // The index is derived; a failed upsert only leaves the row for reconcile.
  }
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type DailyFileRow = {
  date: string;
  updated_at: string | null;
  excerpt: string | null;
  error: string | null;
};

/**
 * Bring `daily_notes_idx` up to date with `notes/daily/`: stat every matching
 * file in parallel chunks of 32 and read only added or changed `(mtime, size)`
 * entries, deleting rows whose file disappeared.
 */
async function reconcileDailyNotes(
  rootPath: string,
  db: import("node:sqlite").DatabaseSync,
): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(vaultPaths(rootPath).dailyNotesDir, { withFileTypes: true });
  } catch (e) {
    if (isMissing(e)) {
      db.exec("DELETE FROM daily_notes_idx;");
      return;
    }
    throw e;
  }
  const names = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const dates = names
    .map((name) => DAILY_NOTE_FILE.exec(name)?.[1])
    .filter((date): date is string => typeof date === "string")
    .sort();

  const existing = new Map<string, { mtime_ms: number; size: number }>();
  for (const row of db
    .prepare("SELECT date, mtime_ms, size FROM daily_notes_idx")
    .all() as Array<{ date: string; mtime_ms: number; size: number }>) {
    existing.set(row.date, { mtime_ms: row.mtime_ms, size: row.size });
  }

  type StatRow = { date: string; filePath: string; mtimeMs: number; size: number } | null;
  const stats: (StatRow)[] = [];
  for (const chunk of chunked(dates, 32)) {
    const part = await Promise.all(
      chunk.map(async (date): Promise<StatRow> => {
        const filePath = vaultPaths(rootPath).dailyNoteMd(date);
        try {
          const st = await fs.stat(filePath);
          return { date, filePath, mtimeMs: st.mtimeMs, size: st.size };
        } catch {
          return { date, filePath, mtimeMs: -1, size: -1 };
        }
      }),
    );
    stats.push(...part);
  }
  const current = new Set(dates);
  const toDelete: string[] = [];
  for (const date of existing.keys()) {
    if (!current.has(date)) toDelete.push(date);
  }

  const toWrite: Array<{
    date: string;
    updatedAt: string | null;
    excerpt: string | null;
    error: string | null;
    mtimeMs: number;
    size: number;
  }> = [];
  const changed: Array<{ date: string; filePath: string; mtimeMs: number; size: number }> = [];
  for (const row of stats) {
    if (!row) continue;
    const prior = existing.get(row.date);
    if (
      prior &&
      prior.mtime_ms === row.mtimeMs &&
      prior.size === row.size
    ) {
      continue;
    }
    changed.push(row);
  }
  for (const chunk of chunked(changed, 32)) {
    const parsed = await Promise.all(
      chunk.map(async (row) => {
        if (!isValidLocalIsoDate(row.date)) {
          return {
            date: row.date,
            updatedAt: null as string | null,
            excerpt: null as string | null,
            error: `Invalid daily note date: ${row.date}`,
            mtimeMs: row.mtimeMs,
            size: row.size,
          };
        }
        try {
          const raw = await fs.readFile(row.filePath, "utf8");
          const note = parseDailyNote(raw, row.date);
          return {
            date: row.date,
            updatedAt: note.updatedAt,
            excerpt: excerptFromBody(note.bodyMarkdown) ?? null,
            error: null as string | null,
            mtimeMs: row.mtimeMs,
            size: row.size,
          };
        } catch (e) {
          return {
            date: row.date,
            updatedAt: null as string | null,
            excerpt: null as string | null,
            error: message(e),
            mtimeMs: row.mtimeMs,
            size: row.size,
          };
        }
      }),
    );
    toWrite.push(...parsed);
  }
  // A directory listing entry whose stat failed still yields an error row,
  // matching the disk reader that reports a path it cannot read.
  for (const row of stats) {
    if (!row || row.mtimeMs >= 0) continue;
    const prior = existing.get(row.date);
    if (prior) continue;
    toWrite.push({
      date: row.date,
      updatedAt: null,
      excerpt: null,
      error: `ENOENT: no such file or directory, open '${row.filePath}'`,
      mtimeMs: row.mtimeMs,
      size: row.size,
    });
  }

  db.exec("BEGIN;");
  try {
    const del = db.prepare("DELETE FROM daily_notes_idx WHERE date = ?");
    for (const date of toDelete) del.run(date);
    const upsert = db.prepare(
      "INSERT INTO daily_notes_idx(date, updated_at, excerpt, error, mtime_ms, size) " +
        "VALUES(?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(date) DO UPDATE SET updated_at = excluded.updated_at, " +
        "excerpt = excluded.excerpt, error = excluded.error, " +
        "mtime_ms = excluded.mtime_ms, size = excluded.size",
    );
    for (const row of toWrite) {
      upsert.run(
        row.date,
        row.updatedAt,
        row.excerpt,
        row.error,
        row.mtimeMs,
        row.size,
      );
    }
    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    throw e;
  }
}

/** The cache-backed listing, or null when the cache is unavailable. */
async function listDailyNotesCached(
  rootPath: string,
): Promise<Result<DailyNoteIndexEntry[]> | null> {
  let db: import("node:sqlite").DatabaseSync | null = null;
  try {
    db = await openVaultCache(rootPath);
    if (!db) return null;
    if (shouldReconcileCache(rootPath, "daily-notes")) {
      await reconcileDailyNotes(rootPath, db);
      markCacheReconciled(rootPath, "daily-notes");
    }
    const rows = db
      .prepare("SELECT date, updated_at, excerpt, error FROM daily_notes_idx ORDER BY date ASC")
      .all() as DailyFileRow[];
    const index: DailyNoteIndexEntry[] = rows.map((row) =>
      row.error !== null
        ? { date: row.date, updatedAt: null, error: row.error }
        : {
            date: row.date,
            updatedAt: row.updated_at,
            excerpt: row.excerpt ?? undefined,
          },
    );
    return { ok: true, value: index };
  } catch {
    await resetVaultCache(rootPath);
    return null;
  }
}

/** Disk fallback when the derived cache cannot be used. */
async function listDailyNotesFromDisk(
  rootPath: string,
): Promise<Result<DailyNoteIndexEntry[]>> {
  let names: string[];
  try {
    const entries = await fs.readdir(vaultPaths(rootPath).dailyNotesDir, {
      withFileTypes: true,
    });
    names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch (e) {
    if (isMissing(e)) return { ok: true, value: [] };
    return { ok: false, error: message(e) };
  }

  const dates = names
    .map((name) => DAILY_NOTE_FILE.exec(name)?.[1])
    .filter((date): date is string => typeof date === "string")
    .sort();

  const index: DailyNoteIndexEntry[] = [];
  for (const chunk of chunked(dates, 32)) {
    const part = await Promise.all(
      chunk.map(async (date): Promise<DailyNoteIndexEntry> => {
        const note = await getDailyNote(rootPath, date);
        return note.ok
          ? {
              date,
              updatedAt: note.value.updatedAt,
              excerpt: excerptFromBody(note.value.bodyMarkdown),
            }
          : { date, updatedAt: null, error: note.error };
      }),
    );
    index.push(...part);
  }
  return { ok: true, value: index };
}

/**
 * The dates that hold a note, oldest first. Missing `notes/daily/` is an empty
 * index, not a failure; a file that cannot be read is an index row with an
 * `error`, and is never overwritten on read.
 */
export async function listDailyNotes(
  rootPath: string,
): Promise<Result<DailyNoteIndexEntry[]>> {
  const cached = await listDailyNotesCached(rootPath);
  if (cached) return cached;
  return listDailyNotesFromDisk(rootPath);
}

/**
 * The notes inside an inclusive date window, oldest first — the query a review
 * period makes. Only the days in the window are read, so a yearly review costs
 * its own year and not the whole journal.
 *
 * Two days are on disk but not in a review, because neither is a day the operator
 * wrote about:
 *
 * - A day whose body holds no prose. The write path refuses an empty body, so
 *   this is the hand-edited case.
 * - A day that has not happened. A period may be reviewed before it ends, and a
 *   review must never be handed a day in its own future.
 */
export async function dailyNotesInWindow(
  rootPath: string,
  window: { start: string; end: string },
): Promise<Result<DailyNote[]>> {
  if (!isValidLocalIsoDate(window.start) || !isValidLocalIsoDate(window.end)) {
    return {
      ok: false,
      error: `Invalid daily note window: ${window.start}…${window.end}`,
    };
  }
  const dir = vaultPaths(rootPath).dailyNotesDir;
  let names: string[];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch (e) {
    if (isMissing(e)) return { ok: true, value: [] };
    return { ok: false, error: message(e) };
  }

  const today = todayLocalIso();
  const dates = names
    .map((name) => DAILY_NOTE_FILE.exec(name)?.[1])
    .filter((date): date is string => typeof date === "string")
    .filter((date) => date >= window.start && date <= window.end && date <= today)
    .sort();

  const notes: DailyNote[] = [];
  for (const chunk of chunked(dates, 16)) {
    const part = await Promise.all(
      chunk.map(async (date): Promise<DailyNote | null> => {
        try {
          const raw = await fs.readFile(vaultPaths(rootPath).dailyNoteMd(date), "utf8");
          const note = parseDailyNote(raw, date);
          return note.bodyMarkdown.trim() !== "" ? note : null;
        } catch {
          return null;
        }
      }),
    );
    for (const note of part) if (note) notes.push(note);
  }
  return { ok: true, value: notes };
}
