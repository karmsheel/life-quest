import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { assertNoSymlinkLeaf, assertPhysicalContainment, vaultPaths } from "./paths.ts";
import type { AboutRevision, Actor, Result } from "./types.ts";

/** The longest change note an About Me revision stores; longer notes are truncated. */
export const ABOUT_HISTORY_NOTE_MAX = 500;

export type AboutRevisionInput = {
  savedAt: string;
  bodyMarkdown: string;
  previousBodyMarkdown: string;
  note: string | null;
  source: "save" | "agent";
  actor: Actor;
};

function normalizeNote(note: string | null | undefined): string | null {
  if (typeof note !== "string") return null;
  const trimmed = note.trim();
  if (!trimmed) return null;
  return trimmed.length > ABOUT_HISTORY_NOTE_MAX
    ? trimmed.slice(0, ABOUT_HISTORY_NOTE_MAX)
    : trimmed;
}

/**
 * Append one revision snapshot to `.lifequest/about-history.jsonl`.
 *
 * About Me is the special agent-owned context document that evolves over time
 * as the operator adds vault data or the companion updates it. Serialised per
 * vault so concurrent saves cannot interleave partial JSONL lines.
 */
export async function appendAboutRevision(
  rootPath: string,
  input: AboutRevisionInput,
): Promise<Result<AboutRevision>> {
  try {
    const paths = vaultPaths(rootPath);
    const revision: AboutRevision = {
      id: randomUUID(),
      savedAt: input.savedAt,
      bodyMarkdown: input.bodyMarkdown,
      previousBodyMarkdown: input.previousBodyMarkdown,
      note: normalizeNote(input.note),
      source: input.source,
      actor: input.actor,
    };

    const filePath = paths.aboutHistoryJsonl;
    const lock = `${fileLockKey(rootPath)}\u0000about-history`;
    await withFileLock(lock, async () => {
      await assertPhysicalContainment(rootPath, filePath, "write");
      await assertNoSymlinkLeaf(filePath);
      await fs.mkdir(paths.lifequestDir, { recursive: true });
      await fs.appendFile(filePath, `${JSON.stringify(revision)}\n`, "utf8");
    });
    return { ok: true, value: revision };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function isActor(value: unknown): value is Actor {
  if (!value || typeof value !== "object") return false;
  const actor = value as { type?: unknown; id?: unknown; name?: unknown };
  if (actor.type === "user") return true;
  return (
    actor.type === "agent" &&
    typeof actor.id === "string" &&
    typeof actor.name === "string"
  );
}

/** Defensive parse of one JSONL line; null for anything malformed. */
function parseRevisionLine(line: string): AboutRevision | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.savedAt !== "string" ||
    typeof record.bodyMarkdown !== "string" ||
    typeof record.previousBodyMarkdown !== "string" ||
    (record.note !== null && typeof record.note !== "string") ||
    (record.source !== "save" && record.source !== "agent") ||
    !isActor(record.actor)
  ) {
    return null;
  }
  return {
    id: record.id,
    savedAt: record.savedAt,
    bodyMarkdown: record.bodyMarkdown,
    previousBodyMarkdown: record.previousBodyMarkdown,
    note: record.note,
    source: record.source,
    actor: record.actor,
  };
}

/**
 * Read the evolution history of `.lifequest/about.md`, newest first.
 *
 * A missing history file is an empty list, not an error. Malformed lines are
 * skipped so one damaged line never hides the rest of the timeline.
 */
export async function listAboutRevisions(
  rootPath: string,
): Promise<Result<AboutRevision[]>> {
  try {
    const filePath = vaultPaths(rootPath).aboutHistoryJsonl;
    await assertPhysicalContainment(rootPath, filePath, "read");
    await assertNoSymlinkLeaf(filePath);

    let raw: string;
    try {
      raw = await fs.readFile(filePath, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: true, value: [] };
      }
      throw e;
    }

    const revisions: AboutRevision[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const parsed = parseRevisionLine(line);
      if (parsed) revisions.push(parsed);
    }
    revisions.reverse();
    revisions.sort((a, b) => {
      const ta = Date.parse(a.savedAt);
      const tb = Date.parse(b.savedAt);
      if (Number.isNaN(ta) || Number.isNaN(tb) || ta === tb) return 0;
      return tb - ta;
    });
    return { ok: true, value: revisions };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
