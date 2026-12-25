import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { openLiveDomain } from "./area-fence.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { assertNoSymlinkLeaf, assertPhysicalContainment } from "./paths.ts";
import {
  DOCUMENT_KINDS,
  type Actor,
  type DocumentKind,
  type DoctrineRevision,
  type Result,
} from "./types.ts";

/** The longest reflection note a revision stores; longer notes are truncated. */
export const DOCTRINE_HISTORY_NOTE_MAX = 500;

export type DoctrineRevisionInput = {
  savedAt: string;
  title: string;
  previousTitle: string;
  bodyMarkdown: string;
  previousBodyMarkdown: string;
  note: string | null;
  source: "save" | "decision";
  actor: Actor;
};

function isDocumentKind(kind: string): kind is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(kind);
}

function normalizeNote(note: string | null | undefined): string | null {
  if (typeof note !== "string") return null;
  const trimmed = note.trim();
  if (!trimmed) return null;
  return trimmed.length > DOCTRINE_HISTORY_NOTE_MAX
    ? trimmed.slice(0, DOCTRINE_HISTORY_NOTE_MAX)
    : trimmed;
}

/**
 * Append one revision snapshot to `domains/<slug>/history/<kind>.jsonl`.
 *
 * The area is opened through the live-domain fence first, so a locked or
 * archived area (or one outside a connected-agent grant) fails closed before a
 * path is ever built. Serialised per-file so two overlapping saves cannot
 * interleave half lines; the write is an append, never a rewrite.
 */
export async function appendDoctrineRevision(
  rootPath: string,
  slug: string,
  kind: DocumentKind,
  input: DoctrineRevisionInput,
): Promise<Result<DoctrineRevision>> {
  try {
    if (!isDocumentKind(kind)) {
      return { ok: false, error: `Invalid document kind: ${String(kind)}` };
    }
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) return { ok: false, error: area.error };

    const revision: DoctrineRevision = {
      id: randomUUID(),
      kind,
      savedAt: input.savedAt,
      title: input.title,
      previousTitle: input.previousTitle,
      bodyMarkdown: input.bodyMarkdown,
      previousBodyMarkdown: input.previousBodyMarkdown,
      note: normalizeNote(input.note),
      source: input.source,
      actor: input.actor,
    };

    const filePath = area.value.paths.documentHistoryJsonl(kind);
    const lock = `${fileLockKey(rootPath)}\u0000doctrine-history\u0000${slug}\u0000${kind}`;
    await withFileLock(lock, async () => {
      await assertPhysicalContainment(rootPath, filePath, "write");
      await assertNoSymlinkLeaf(filePath);
      await fs.mkdir(area.value.paths.historyDir, { recursive: true });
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
function parseRevisionLine(line: string, kind: DocumentKind): DoctrineRevision | null {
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
    typeof record.title !== "string" ||
    typeof record.previousTitle !== "string" ||
    typeof record.bodyMarkdown !== "string" ||
    typeof record.previousBodyMarkdown !== "string" ||
    (record.note !== null && typeof record.note !== "string") ||
    (record.source !== "save" && record.source !== "decision") ||
    !isActor(record.actor)
  ) {
    return null;
  }
  return {
    id: record.id,
    kind,
    savedAt: record.savedAt,
    title: record.title,
    previousTitle: record.previousTitle,
    bodyMarkdown: record.bodyMarkdown,
    previousBodyMarkdown: record.previousBodyMarkdown,
    note: record.note,
    source: record.source,
    actor: record.actor,
  };
}

/**
 * Read the revisions of one doctrine document, newest first.
 *
 * A missing history file is an empty list, not an error: the document simply
 * has not evolved yet. Malformed lines are skipped rather than failing the
 * whole read, so one damaged line never hides the rest of the timeline.
 */
export async function listDoctrineRevisions(
  rootPath: string,
  slug: string,
  kind: DocumentKind,
): Promise<Result<DoctrineRevision[]>> {
  try {
    if (!isDocumentKind(kind)) {
      return { ok: false, error: `Invalid document kind: ${String(kind)}` };
    }
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) return { ok: false, error: area.error };

    const filePath = area.value.paths.documentHistoryJsonl(kind);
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

    const revisions: DoctrineRevision[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const parsed = parseRevisionLine(line, kind);
      if (parsed) revisions.push(parsed);
    }
    // File order is oldest-first; reverse it so ties in `savedAt` stay
    // newest-first, then sort stably on the timestamp.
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
