import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { openLiveDomain } from "./area-fence.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { assertNoSymlinkLeaf, assertPhysicalContainment } from "./paths.ts";
import {
  DOCUMENT_KINDS,
  REVIEW_CADENCES,
  type Actor,
  type DocumentKind,
  type DoctrineRevision,
  type DoctrineSourceRef,
  type Result,
  type ReviewCadence,
} from "./types.ts";

/** The longest reflection note a revision stores; longer notes are truncated. */
export const DOCTRINE_HISTORY_NOTE_MAX = 500;
const DOCTRINE_SOURCE_LABEL_MAX = 120;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DoctrineRevisionInput = {
  savedAt: string;
  title: string;
  previousTitle: string;
  bodyMarkdown: string;
  previousBodyMarkdown: string;
  note: string | null;
  source: "save" | "decision";
  actor: Actor;
  sourceRef?: DoctrineSourceRef | null;
};

function isDocumentKind(kind: string): kind is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(kind);
}

function isReviewCadence(value: unknown): value is ReviewCadence {
  return (
    typeof value === "string" &&
    (REVIEW_CADENCES as readonly string[]).includes(value)
  );
}

function normalizeLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > DOCTRINE_SOURCE_LABEL_MAX
    ? trimmed.slice(0, DOCTRINE_SOURCE_LABEL_MAX)
    : trimmed;
}

function normalizeSourceRef(value: unknown): DoctrineSourceRef | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.type === "daily-note") {
    if (typeof raw.date !== "string" || !ISO_DATE_RE.test(raw.date.trim())) {
      return null;
    }
    const label = normalizeLabel(raw.label);
    return label
      ? { type: "daily-note", date: raw.date.trim(), label }
      : { type: "daily-note", date: raw.date.trim() };
  }
  if (raw.type === "review") {
    if (!isReviewCadence(raw.cadence)) return null;
    if (typeof raw.period !== "string") return null;
    const period = raw.period.trim();
    if (!period || period.length > 40) return null;
    const scope =
      typeof raw.scope === "string" && raw.scope.trim().length > 0 && raw.scope.trim().length <= 80
        ? raw.scope.trim()
        : undefined;
    const label = normalizeLabel(raw.label);
    return {
      type: "review",
      cadence: raw.cadence,
      period,
      ...(scope ? { scope } : {}),
      ...(label ? { label } : {}),
    };
  }
  return null;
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

    const normalizedSourceRef = normalizeSourceRef(input.sourceRef);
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
      ...(normalizedSourceRef ? { sourceRef: normalizedSourceRef } : {}),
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
  const sourceRef = normalizeSourceRef(record.sourceRef);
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
    ...(sourceRef ? { sourceRef } : {}),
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
