import fs from "node:fs/promises";
import path from "node:path";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import type { Result } from "./types.ts";
import { listDecisionSummary } from "./decisions.ts";
import {
  assertPhysicalContainment,
  assertSafeSegment,
  vaultPaths,
} from "./paths.ts";
import {
  markCacheReconciled,
  openVaultCache,
  resetVaultCache,
  shouldReconcileCache,
} from "./vault-cache.ts";

/**
 * THE SESSION JOURNAL.
 *
 * A chat is drawn from a transcript the harness owns. That is fine until the
 * harness forgets it: close Hermes, lose its session file, or open the same chat
 * on the phone, and `companionSessionMessages` answers with nothing, which the
 * dock used to paint as a chat that never had messages. This module is the vault's
 * own copy, and the reload prefers it.
 *
 * WHY THIS FILE EXISTS
 *
 * - The three records must stay apart. `log.jsonl` says who changed the vault;
 *   `decisions/` says what is waiting; this file says what the chat did. One
 *   journal for all three is what a coding room does, and it is wrong here: "who
 *   changed my doctrine" and "what did the companion say" are different questions.
 * - It is append-only on purpose. Nothing is edited in place, so a crash can only
 *   ever damage the last line, and the reader can tell a torn tail from a torn
 *   middle. A torn middle is refused instead of guessed at.
 * - A picture is a reference, never base64. The bytes already live in the
 *   attachment store; a journal that copies them stops being a text file.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 * 1. A rig that appends and reads in one process could be testing an in-memory
 *    array. Every read here goes back to disk through `readFile`.
 * 2. A permissive reader would "recover" a corrupt file by skipping the bad line,
 *    so the rig asserts `unavailable`, not a shorter turn list.
 * 3. A torn-tail rule that also hides a torn middle is the same bug as 2; the rig
 *    writes a good line after a bad one and expects a refusal.
 * 4. Two concurrent appends that both vanish into one line would still "round
 *    trip" on a reader that takes the last line. The rig appends two turns at
 *    once and counts two whole lines on disk.
 * 5. A queue receipt that is not idempotent reads as correct until a retry runs
 *    the same prompt twice. The rig replays an id and asserts a refusal.
 */

export const JOURNAL_VERSION = 1 as const;

/**
 * One record is one line. The cap is a paragraph of tool evidence, not a
 * document: a bigger record is refused by name so the caller never believes a
 * save it did not get.
 */
export const MAX_JOURNAL_RECORD_BYTES = 64 * 1024;

/** Which harness produced this chat. A Pi id and a Hermes id never collide. */
export const JOURNAL_HARNESSES = ["hermes", "pi"] as const;
export type JournalHarness = (typeof JOURNAL_HARNESSES)[number];

export type JournalTurnOutcome = "done" | "stopped" | "failed";

/** A picture the operator sent, by reference. Never the bytes. */
export type JournalImageRef = { ref: string; name?: string };

export type JournalToolRow = {
  name: string;
  target?: string;
  isError?: boolean;
};

export type JournalHeader = {
  v: typeof JOURNAL_VERSION;
  kind: "header";
  sessionId: string;
  harness: JournalHarness;
  title: string | null;
  createdAt: number;
};

export type JournalTurn = {
  v: typeof JOURNAL_VERSION;
  kind: "turn";
  turnId: string;
  outcome: JournalTurnOutcome;
  startedAt?: number;
  settledAt: number;
  user: { text: string; images?: JournalImageRef[] };
  answer: { text: string; reasoning?: string } | null;
  tools?: JournalToolRow[];
  steers?: { text: string; at: number }[];
  /** Decisions this turn filed, so the two records stay linkable. */
  decisionIds?: string[];
  usage?: Record<string, unknown> | null;
};

export const JOURNAL_QUEUE_STATES = ["accepted", "started", "done", "deleted"] as const;
export type JournalQueueState = (typeof JOURNAL_QUEUE_STATES)[number];

/** One accepted prompt, or one later fact about it. Last line for an id wins. */
export type JournalQueueLine = {
  v: typeof JOURNAL_VERSION;
  kind: "queue";
  id: string;
  text?: string;
  at: number;
  state: JournalQueueState;
};

export type JournalRecord = JournalHeader | JournalTurn | JournalQueueLine;

/** The preflight answer. `LQ-INF-05`; the composer asks this before it enables. */
export type JournalStatus = "ready" | "empty" | "missing" | "unavailable";

/**
 * Pending Decisions as each chat's session journal records them.
 *
 * The dock's per-chat "Needs you" state asks one question: which Decisions
 * filed by this chat are still waiting for the operator? A turn's journal line
 * carries `decisionIds`, and the vault's Decisions directory says which of
 * those ids are still `pending`. Reading both here keeps the count on the main
 * side, where the vault is open, and leaves the renderer to add only the live
 * turn's ids that have not been flushed to disk yet.
 */
export type PendingDecisionsBySession = {
  /** Every Decision id currently pending in the vault. */
  pendingIds: string[];
  /** Pending Decision ids referenced by each chat's journal, keyed by chat id. */
  bySession: Record<string, string[]>;
  /** How many pending Decisions each chat's journal references (bySession's length). */
  counts: Record<string, number>;
};

/** A queued prompt as the dock and the phone read it, folded from its lines. */
export type JournalQueueReceipt = {
  id: string;
  text: string;
  at: number;
  state: JournalQueueState;
};

export type JournalRead = {
  status: JournalStatus;
  header: JournalHeader | null;
  turns: JournalTurn[];
  queue: JournalQueueReceipt[];
  /** Lines dropped as a torn tail: always 0 or 1. Normal after a crash. */
  droppedTail: number;
  /** Why it is `unavailable`, in the operator's terms. */
  reason?: string;
};

const TERMINAL_QUEUE_STATES: readonly JournalQueueState[] = ["done", "deleted"];

/**
 * One writer per file, in-process.
 *
 * Two surfaces append to the same journal — the studio's dock and the phone's
 * door — and `appendFile` from both at once can interleave inside a line. The
 * chain is keyed by the resolved path and never rejects, so one failed append
 * cannot wedge every later one.
 */
function serialized<T>(filePath: string, work: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(filePath), work);
}

function fail(code: string, detail?: string): { ok: false; error: string } {
  return { ok: false, error: detail ? `${code}: ${detail}` : code };
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeImages(value: unknown): JournalImageRef[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const images: JournalImageRef[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { ref?: unknown; name?: unknown };
    if (typeof record.ref !== "string" || !record.ref) continue;
    images.push(
      typeof record.name === "string" && record.name
        ? { ref: record.ref, name: record.name }
        : { ref: record.ref },
    );
  }
  return images.length > 0 ? images : undefined;
}

function normalizeTools(value: unknown): JournalToolRow[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tools: JournalToolRow[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { name?: unknown; target?: unknown; isError?: unknown };
    if (typeof record.name !== "string" || !record.name) continue;
    tools.push({
      name: record.name,
      ...(typeof record.target === "string" && record.target ? { target: record.target } : {}),
      ...(record.isError === true ? { isError: true } : {}),
    });
  }
  return tools.length > 0 ? tools : undefined;
}

function normalizeSteers(value: unknown): { text: string; at: number }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const steers: { text: string; at: number }[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { text?: unknown; at?: unknown };
    if (typeof record.text !== "string" || !record.text) continue;
    steers.push({ text: record.text, at: optionalNumber(record.at) ?? Date.now() });
  }
  return steers.length > 0 ? steers : undefined;
}

function normalizeDecisionIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value.filter((id): id is string => typeof id === "string" && id.length > 0);
  return ids.length > 0 ? ids : undefined;
}

/** What a caller hands in: the version, the kind, and the fields it owns. */
export type JournalAppendInput =
  | {
      kind: "turn";
      turnId: string;
      outcome: JournalTurnOutcome;
      startedAt?: number;
      settledAt?: number;
      user: { text: string; images?: JournalImageRef[] };
      answer?: { text: string; reasoning?: string } | null;
      tools?: JournalToolRow[];
      steers?: { text: string; at: number }[];
      decisionIds?: string[];
      usage?: Record<string, unknown> | null;
    }
  | {
      kind: "queue";
      id: string;
      text?: string;
      at?: number;
      state: JournalQueueState;
    };

export type JournalAppendOptions = {
  harness: JournalHarness;
  /** Written into the header on the first append; ignored after that. */
  title?: string | null;
};

function turnFromInput(input: Extract<JournalAppendInput, { kind: "turn" }>): JournalTurn {
  const settledAt = input.settledAt ?? Date.now();
  const answer =
    input.answer === null || input.answer === undefined
      ? null
      : { text: asText(input.answer.text), ...(input.answer.reasoning ? { reasoning: input.answer.reasoning } : {}) };
  const images = normalizeImages(input.user.images);
  const tools = normalizeTools(input.tools);
  const steers = normalizeSteers(input.steers);
  const decisionIds = normalizeDecisionIds(input.decisionIds);
  return {
    v: JOURNAL_VERSION,
    kind: "turn",
    turnId: input.turnId,
    outcome: input.outcome,
    ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }),
    settledAt,
    user: { text: asText(input.user.text), ...(images ? { images } : {}) },
    answer,
    ...(tools ? { tools } : {}),
    ...(steers ? { steers } : {}),
    ...(decisionIds ? { decisionIds } : {}),
    ...(input.usage === undefined ? {} : { usage: input.usage }),
  };
}

function queueFromInput(
  input: Extract<JournalAppendInput, { kind: "queue" }>,
): JournalQueueLine {
  return {
    v: JOURNAL_VERSION,
    kind: "queue",
    id: input.id,
    ...(input.text === undefined ? {} : { text: input.text }),
    at: input.at ?? Date.now(),
    state: input.state,
  };
}

function validateRecord(record: JournalRecord): { ok: true } | { ok: false; error: string } {
  switch (record.kind) {
    case "header":
      if (!record.sessionId) return fail("JOURNAL_INVALID", "a header needs a session id");
      if (!JOURNAL_HARNESSES.includes(record.harness)) {
        return fail("JOURNAL_INVALID", `unknown harness ${String(record.harness)}`);
      }
      return { ok: true };
    case "turn":
      if (!record.turnId) return fail("JOURNAL_INVALID", "a turn needs an id");
      if (!["done", "stopped", "failed"].includes(record.outcome)) {
        return fail("JOURNAL_INVALID", `unknown outcome ${String(record.outcome)}`);
      }
      return { ok: true };
    case "queue":
      if (!record.id) return fail("JOURNAL_INVALID", "a queued prompt needs an id");
      if (!JOURNAL_QUEUE_STATES.includes(record.state)) {
        return fail("JOURNAL_INVALID", `unknown queue state ${String(record.state)}`);
      }
      return { ok: true };
    default:
      return fail("JOURNAL_INVALID", `unknown record kind ${String((record as { kind?: unknown }).kind)}`);
  }
}

/**
 * Read every whole line, and say what it found.
 *
 * The status is the whole point: a caller must be able to tell "this chat never
 * existed" from "this chat existed and its file is damaged", because the second
 * one must refuse to send where the first one may start.
 */
export async function readJournal(root: string, sessionId: string): Promise<Result<JournalRead>> {
  let filePath: string;
  try {
    filePath = vaultPaths(root).sessionJournalJsonl(sessionId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "ENOENT") {
      return {
        ok: true,
        value: { status: "missing", header: null, turns: [], queue: [], droppedTail: 0 },
      };
    }
    return {
      ok: true,
      value: {
        status: "unavailable",
        header: null,
        turns: [],
        queue: [],
        droppedTail: 0,
        reason: e instanceof Error ? e.message : String(e),
      },
    };
  }

  try {
    return { ok: true, value: parseJournalContent(raw) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Parse a journal's raw text into its read model (status, header, turns, queue). */
function parseJournalContent(raw: string): JournalRead {
  const lines = raw.split("\n");
  const tornTail = !raw.endsWith("\n") && raw.length > 0;
  // A file that does not end in a newline has a partial final element. It is a
  // crash mid-append, not data: drop it and say so.
  const whole = tornTail ? lines.slice(0, -1) : lines;

  let header: JournalHeader | null = null;
  const turns: JournalTurn[] = [];
  const queueLines: JournalQueueLine[] = [];
  let droppedTail = tornTail ? 1 : 0;

  const refuse = (reason: string): JournalRead => ({
    status: "unavailable",
    header,
    turns,
    queue: foldQueue(queueLines),
    droppedTail,
    reason,
  });

  for (let index = 0; index < whole.length; index += 1) {
    const line = whole[index];
    if (!line.trim()) continue;
    const at = index + 1;
    const parsed = parseJournalLine(line);
    if (parsed.kind === "unsupported") {
      return refuse(`JOURNAL_UNSUPPORTED_VERSION: line ${at} is v${String(parsed.version)}`);
    }
    // A fragment is the shape a crash leaves: text that does not parse, or that
    // parses into a record missing the field which makes it one (a truncated
    // `{"v":1,"kind":"turn"}` is exactly that). Only the LAST line may be one. A
    // fragment before a whole record is damage the reader refuses to paper over.
    if (parsed.kind === "fragment") {
      if (index === whole.length - 1) {
        droppedTail += 1;
        break;
      }
      return refuse(`JOURNAL_CORRUPT: line ${at} is not a record`);
    }

    const record = parsed.record;
    if (record.kind === "header") {
      // The first header wins. A second one means the file was clobbered by a
      // writer that did not check, and mixing two chats is worse than refusing.
      if (header) return refuse(`JOURNAL_CORRUPT: a second header at line ${at}`);
      header = record;
      continue;
    }
    // A turn with no header is a file whose first line was lost. Its session id
    // is unknowable, so the file cannot be trusted to belong to this chat.
    if (!header) return refuse(`JOURNAL_CORRUPT: line ${at} has no header before it`);
    if (record.kind === "turn") {
      turns.push(record);
      continue;
    }
    if (record.kind === "queue") {
      queueLines.push(record);
      continue;
    }
    return refuse(`JOURNAL_CORRUPT: line ${at} has an unknown kind`);
  }

  const status: JournalStatus = !header ? "missing" : turns.length === 0 && queueLines.length === 0 ? "empty" : "ready";
  return {
    status,
    header,
    turns: foldTurns(turns),
    queue: foldQueue(queueLines),
    droppedTail,
  };
}

/**
 * One turn per id, last line winning.
 *
 * A turn can settle twice: the transport closed and the app closed it, then the
 * terminal frame arrived and corrected the outcome. Both lines are true in order,
 * and the later one is the answer — same rule as a queue receipt, so a correction
 * never reads as a second turn.
 */
function foldTurns(turns: JournalTurn[]): JournalTurn[] {
  const byId = new Map<string, JournalTurn>();
  for (const turn of turns) byId.set(turn.turnId, turn);
  return [...byId.values()].sort((a, b) => (a.startedAt ?? a.settledAt) - (b.startedAt ?? b.settledAt));
}

type ParsedLine =
  | { kind: "record"; record: JournalRecord }
  | { kind: "unsupported"; version: unknown }
  | { kind: "fragment" };

/**
 * One line, or why it is not a record.
 *
 * Parsing is not enough: a write cut off mid-buffer can still be legal JSON
 * (`{"v":1,"kind":"turn"}`) and would otherwise be counted as a turn with no
 * text and no id. The same field checks the writer applies are applied here, so
 * "whole record" means the same thing on both sides of the file.
 */
function parseJournalLine(line: string): ParsedLine {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { kind: "fragment" };
  }
  if (!parsed || typeof parsed !== "object") return { kind: "fragment" };
  const candidate = parsed as Record<string, unknown>;
  if (candidate.v !== JOURNAL_VERSION) return { kind: "unsupported", version: candidate.v };

  if (candidate.kind === "header") {
    if (typeof candidate.sessionId !== "string" || !candidate.sessionId) return { kind: "fragment" };
    if (!JOURNAL_HARNESSES.includes(candidate.harness as JournalHarness)) return { kind: "fragment" };
    if (typeof candidate.createdAt !== "number") return { kind: "fragment" };
    return { kind: "record", record: candidate as unknown as JournalHeader };
  }
  if (candidate.kind === "turn") {
    if (typeof candidate.turnId !== "string" || !candidate.turnId) return { kind: "fragment" };
    if (typeof candidate.outcome !== "string") return { kind: "fragment" };
    if (!["done", "stopped", "failed"].includes(candidate.outcome)) return { kind: "fragment" };
    if (!candidate.user || typeof candidate.user !== "object") return { kind: "fragment" };
    return { kind: "record", record: candidate as unknown as JournalTurn };
  }
  if (candidate.kind === "queue") {
    if (typeof candidate.id !== "string" || !candidate.id) return { kind: "fragment" };
    if (!JOURNAL_QUEUE_STATES.includes(candidate.state as JournalQueueState)) return { kind: "fragment" };
    return { kind: "record", record: candidate as unknown as JournalQueueLine };
  }
  return { kind: "fragment" };
}

/** Last line for an id wins; the text comes from the line that carried one. */
function foldQueue(lines: JournalQueueLine[]): JournalQueueReceipt[] {
  const byId = new Map<string, JournalQueueReceipt>();
  for (const line of lines) {
    const previous = byId.get(line.id);
    byId.set(line.id, {
      id: line.id,
      text: line.text ?? previous?.text ?? "",
      at: previous?.at ?? line.at,
      state: line.state,
    });
  }
  return [...byId.values()].sort((a, b) => a.at - b.at);
}

export type JournalWriteOptions = JournalAppendOptions & {
  /** The clock, injectable so a rig can assert the header and the turn agree. */
  now?: () => number;
};

const TORN_TAIL_SCAN_BYTES = 16 * 1024;

/**
 * Cut a torn final line off a journal before appending behind it.
 *
 * A crash mid-append leaves bytes after the last newline. The reader drops them
 * (they are a fragment), but they stay in the file, so a whole record written
 * after them turns the fragment into a middle line and every later read refuses
 * the whole chat (`JOURNAL_CORRUPT`). Truncating to the last newline removes
 * exactly the bytes the reader already discards, and nothing else. A file that
 * already ends in a newline is left untouched. Returns the bytes kept.
 */
async function trimTornTail(filePath: string, size: number): Promise<number> {
  const handle = await fs.open(filePath, "r+");
  try {
    const last = Buffer.alloc(1);
    const probe = await handle.read(last, 0, 1, size - 1);
    if (probe.bytesRead === 1 && last[0] === 0x0a) return size;

    let end = size;
    let keep = 0;
    while (end > 0) {
      const start = Math.max(0, end - TORN_TAIL_SCAN_BYTES);
      const chunk = Buffer.alloc(end - start);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, start);
      const newline = chunk.subarray(0, bytesRead).lastIndexOf(0x0a);
      if (newline !== -1) {
        keep = start + newline + 1;
        break;
      }
      end = start;
    }
    if (keep < size) {
      await handle.truncate(keep);
      await handle.sync();
    }
    return keep;
  } finally {
    await handle.close();
  }
}

/**
 * Append one record, writing the header first when this is the chat's first line.
 *
 * A torn final line left by a crash is trimmed before the write, so the record
 * lands behind a whole line instead of behind a fragment the reader would
 * refuse. Returns `headerWritten` so a caller (and a rig) can see the file was
 * created rather than assume it.
 */
export async function appendJournalRecord(
  root: string,
  sessionId: string,
  input: JournalAppendInput,
  options: JournalWriteOptions,
): Promise<Result<{ record: JournalRecord; headerWritten: boolean }>> {
  if (!JOURNAL_HARNESSES.includes(options.harness)) {
    return fail("JOURNAL_INVALID", `unknown harness ${String(options.harness)}`);
  }

  let filePath: string;
  let dir: string;
  try {
    const paths = vaultPaths(root);
    filePath = paths.sessionJournalJsonl(sessionId);
    dir = paths.sessionsDir;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  const record: JournalRecord = input.kind === "turn" ? turnFromInput(input) : queueFromInput(input);
  const valid = validateRecord(record);
  if (!valid.ok) return { ok: false, error: valid.error };

  const line = `${JSON.stringify(record)}\n`;
  const bytes = Buffer.byteLength(line, "utf8");
  if (bytes > MAX_JOURNAL_RECORD_BYTES) {
    return fail("JOURNAL_RECORD_TOO_LARGE", `${bytes} bytes exceeds ${MAX_JOURNAL_RECORD_BYTES}`);
  }

  return serialized(filePath, async () => {
    try {
      await fs.mkdir(dir, { recursive: true });
      let headerWritten = false;
      // The header is written when the file has no bytes at all. `stat` rather
      // than `access` so a zero-byte file (a crash between create and write) is
      // repaired here instead of producing a headless journal.
      let size = 0;
      try {
        size = (await fs.stat(filePath)).size;
      } catch (e) {
        if ((e as { code?: unknown }).code !== "ENOENT") throw e;
      }
      // A crash can leave a torn final line. The reader drops that fragment,
      // but appending straight after it would make it a middle line the reader
      // refuses, burying the whole chat. Trim it off before writing.
      if (size > 0) size = await trimTornTail(filePath, size);
      if (size === 0) {
        const header: JournalHeader = {
          v: JOURNAL_VERSION,
          kind: "header",
          sessionId,
          harness: options.harness,
          title: options.title ?? null,
          createdAt: (options.now ?? Date.now)(),
        };
        const headerValid = validateRecord(header);
        if (!headerValid.ok) return { ok: false as const, error: headerValid.error };
        const headerLine = `${JSON.stringify(header)}\n`;
        const handle = await fs.open(filePath, "a");
        try {
          await handle.write(headerLine);
          await handle.sync();
        } finally {
          await handle.close();
        }
        headerWritten = true;
      }

      const handle = await fs.open(filePath, "a");
      try {
        await handle.write(line);
        // A journal that is only buffered is not a journal. This is the one cost
        // worth paying per turn, and it is one turn at a time.
        await handle.sync();
      } finally {
        await handle.close();
      }
      await updateSessionIndexOnAppend(root, sessionId, filePath, record);
      return { ok: true as const, value: { record, headerWritten } };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/**
 * Accept a prompt id once. The same id with the same text answers the same
 * receipt and appends nothing; the same id with different text is refused.
 *
 * This is LQ-INF-02: a crash cannot run an accepted prompt twice, and a retry
 * cannot run a different one under an old id.
 */
export async function queueJournalPrompt(
  root: string,
  sessionId: string,
  prompt: { id: string; text: string; at?: number },
  options: JournalWriteOptions,
): Promise<Result<{ receipt: JournalQueueReceipt; appended: boolean }>> {
  if (!prompt.id) return fail("JOURNAL_INVALID", "a queued prompt needs an id");
  const existing = await readJournal(root, sessionId);
  if (!existing.ok) return existing;
  if (existing.value.status === "unavailable") {
    return fail("JOURNAL_UNAVAILABLE", existing.value.reason ?? "the journal cannot be read");
  }
  const found = existing.value.queue.find((receipt) => receipt.id === prompt.id);
  if (found) {
    if (found.text !== prompt.text) {
      return fail("JOURNAL_QUEUE_TEXT_MISMATCH", `prompt ${prompt.id} was accepted with different text`);
    }
    return { ok: true, value: { receipt: found, appended: false } };
  }
  const written = await appendJournalRecord(
    root,
    sessionId,
    { kind: "queue", id: prompt.id, text: prompt.text, at: prompt.at ?? (options.now ?? Date.now)(), state: "accepted" },
    options,
  );
  if (!written.ok) return written;
  const record = written.value.record as JournalQueueLine;
  return {
    ok: true,
    value: {
      receipt: { id: record.id, text: record.text ?? "", at: record.at, state: record.state },
      appended: true,
    },
  };
}

/**
 * Move a queued prompt's state. A terminal state is final: `done` and `deleted`
 * cannot be reopened, because a prompt that ran must never look queued again.
 */
export async function setJournalQueueState(
  root: string,
  sessionId: string,
  id: string,
  state: JournalQueueState,
  options: JournalWriteOptions,
): Promise<Result<JournalQueueReceipt>> {
  if (!JOURNAL_QUEUE_STATES.includes(state)) {
    return fail("JOURNAL_INVALID", `unknown queue state ${String(state)}`);
  }
  const existing = await readJournal(root, sessionId);
  if (!existing.ok) return existing;
  if (existing.value.status === "unavailable") {
    return fail("JOURNAL_UNAVAILABLE", existing.value.reason ?? "the journal cannot be read");
  }
  const found = existing.value.queue.find((receipt) => receipt.id === id);
  if (!found) return fail("JOURNAL_QUEUE_UNKNOWN", `prompt ${id} is not in this chat`);
  if (found.state === state) return { ok: true, value: found };
  if (TERMINAL_QUEUE_STATES.includes(found.state)) {
    return fail("JOURNAL_QUEUE_TERMINAL", `prompt ${id} is already ${found.state}`);
  }
  const written = await appendJournalRecord(
    root,
    sessionId,
    { kind: "queue", id, at: (options.now ?? Date.now)(), state },
    options,
  );
  if (!written.ok) return written;
  return { ok: true, value: { id, text: found.text, at: found.at, state } };
}

/**
 * Incremental `session_meta` / `session_decisions` update after a journal
 * append. A session already marked `unavailable` (damaged) stays unavailable;
 * an unseen session gets its links but no meta stamp, so the next reconcile
 * reads it once and confirms its status.
 */
async function updateSessionIndexOnAppend(
  root: string,
  sessionId: string,
  filePath: string,
  record: JournalRecord,
): Promise<void> {
  try {
    const db = await openVaultCache(root);
    if (!db) return;
    const existing = db
      .prepare("SELECT status FROM session_meta WHERE session_id = ?")
      .get(sessionId) as { status?: string } | undefined;
    const st = await fs.stat(filePath);
    const decisionIds = record.kind === "turn" ? (record.decisionIds ?? []) : [];
    if (existing) {
      const status = existing.status === "unavailable" ? "unavailable" : "ready";
      db.prepare("UPDATE session_meta SET mtime_ms = ?, size = ?, status = ? WHERE session_id = ?").run(
        st.mtimeMs,
        st.size,
        status,
        sessionId,
      );
      if (status !== "unavailable" && decisionIds.length > 0) {
        const insert = db.prepare(
          "INSERT OR IGNORE INTO session_decisions(session_id, decision_id) VALUES(?, ?)",
        );
        for (const id of decisionIds) insert.run(sessionId, id);
      }
      return;
    }
    if (decisionIds.length > 0) {
      const insert = db.prepare(
        "INSERT OR IGNORE INTO session_decisions(session_id, decision_id) VALUES(?, ?)",
      );
      for (const id of decisionIds) insert.run(sessionId, id);
    }
  } catch {
    // Derived index only; reconcile will rebuild it from the journal.
  }
}

function chunkedList<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Bring `session_meta` and `session_decisions` up to date with
 * `.lifequest/sessions/*.jsonl`: stat every journal in chunks of 32 and read
 * only new or modified `(mtime, size)` files.
 */
async function reconcileSessions(
  root: string,
  db: import("node:sqlite").DatabaseSync,
): Promise<void> {
  const sessionsDir = vaultPaths(root).sessionsDir;
  await assertPhysicalContainment(root, sessionsDir, "read");
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(sessionsDir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      db.exec("DELETE FROM session_decisions; DELETE FROM session_meta;");
      return;
    }
    throw e;
  }

  const journals: Array<{ sessionId: string; filePath: string }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    if (entry.isSymbolicLink()) continue;
    const sessionId = entry.name.slice(0, -".jsonl".length);
    if (!sessionId) continue;
    try {
      assertSafeSegment(sessionId, "session id");
    } catch {
      continue;
    }
    journals.push({ sessionId, filePath: path.join(sessionsDir, entry.name) });
  }

  const existing = new Map<string, { mtime_ms: number; size: number }>();
  for (const row of db
    .prepare("SELECT session_id, mtime_ms, size FROM session_meta")
    .all() as Array<{ session_id: string; mtime_ms: number; size: number }>) {
    existing.set(row.session_id, { mtime_ms: row.mtime_ms, size: row.size });
  }
  const currentIds = new Set(journals.map((journal) => journal.sessionId));
  const removed: string[] = [];
  for (const sessionId of existing.keys()) {
    if (!currentIds.has(sessionId)) removed.push(sessionId);
  }

  type Changed = { sessionId: string; filePath: string; mtimeMs: number; size: number };
  const changed: Changed[] = [];
  const failedIds = new Set<string>();
  for (const chunk of chunkedList(journals, 32)) {
    const stats = await Promise.all(
      chunk.map(async (journal) => {
        try {
          const st = await fs.stat(journal.filePath);
          return { ...journal, mtimeMs: st.mtimeMs, size: st.size };
        } catch {
          return null;
        }
      }),
    );
    for (let i = 0; i < chunk.length; i += 1) {
      const stat = stats[i];
      if (!stat) {
        failedIds.add(chunk[i]!.sessionId);
        continue;
      }
      const prior = existing.get(stat.sessionId);
      if (prior && prior.mtime_ms === stat.mtimeMs && prior.size === stat.size) continue;
      changed.push(stat);
    }
  }
  for (const sessionId of failedIds) {
    if (existing.has(sessionId)) removed.push(sessionId);
  }

  type Update = {
    sessionId: string;
    mtimeMs: number;
    size: number;
    status: string;
    decisionIds: string[];
  };
  const updates: Update[] = [];
  for (const chunk of chunkedList(changed, 32)) {
    const parsed = await Promise.all(
      chunk.map(async (journal): Promise<Update> => {
        try {
          const raw = await fs.readFile(journal.filePath, "utf8");
          const read = parseJournalContent(raw);
          const ids =
            read.status === "unavailable"
              ? []
              : [
                  ...new Set(
                    read.turns.flatMap((turn) => turn.decisionIds ?? []),
                  ),
                ];
          return {
            sessionId: journal.sessionId,
            mtimeMs: journal.mtimeMs,
            size: journal.size,
            status: read.status,
            decisionIds: ids,
          };
        } catch {
          return {
            sessionId: journal.sessionId,
            mtimeMs: journal.mtimeMs,
            size: journal.size,
            status: "unavailable",
            decisionIds: [],
          };
        }
      }),
    );
    updates.push(...parsed);
  }

  db.exec("BEGIN;");
  try {
    const delMeta = db.prepare("DELETE FROM session_meta WHERE session_id = ?");
    const delLinks = db.prepare("DELETE FROM session_decisions WHERE session_id = ?");
    for (const sessionId of new Set(removed)) {
      delMeta.run(sessionId);
      delLinks.run(sessionId);
    }
    const upsertMeta = db.prepare(
      "INSERT INTO session_meta(session_id, mtime_ms, size, status) VALUES(?, ?, ?, ?) " +
        "ON CONFLICT(session_id) DO UPDATE SET mtime_ms = excluded.mtime_ms, " +
        "size = excluded.size, status = excluded.status",
    );
    const insertLink = db.prepare(
      "INSERT OR IGNORE INTO session_decisions(session_id, decision_id) VALUES(?, ?)",
    );
    for (const update of updates) {
      delLinks.run(update.sessionId);
      upsertMeta.run(update.sessionId, update.mtimeMs, update.size, update.status);
      for (const id of update.decisionIds) insertLink.run(update.sessionId, id);
    }
    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    throw e;
  }
}

/** Drop one session's indexed rows after its journal is archived. */
async function dropSessionIndex(root: string, sessionId: string): Promise<void> {
  try {
    const db = await openVaultCache(root);
    if (!db) return;
    db.prepare("DELETE FROM session_decisions WHERE session_id = ?").run(sessionId);
    db.prepare("DELETE FROM session_meta WHERE session_id = ?").run(sessionId);
  } catch {
    // Derived index only; reconcile notices the missing file.
  }
}

function queryPendingDecisionsBySession(
  db: import("node:sqlite").DatabaseSync,
  pendingIds: string[],
  pending: ReadonlySet<string>,
): PendingDecisionsBySession {
  const bySessionId = new Map<string, Set<string>>();
  for (const chunk of chunkedList(pendingIds, 500)) {
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT session_id, decision_id FROM session_decisions WHERE decision_id IN (${placeholders})`,
      )
      .all(...chunk) as Array<{ session_id: string; decision_id: string }>;
    for (const row of rows) {
      if (!pending.has(row.decision_id)) continue;
      let set = bySessionId.get(row.session_id);
      if (!set) {
        set = new Set();
        bySessionId.set(row.session_id, set);
      }
      set.add(row.decision_id);
    }
  }
  const bySession: Record<string, string[]> = {};
  const counts: Record<string, number> = {};
  for (const sessionId of [...bySessionId.keys()].sort()) {
    const ordered = [...bySessionId.get(sessionId)!].sort();
    if (ordered.length === 0) continue;
    bySession[sessionId] = ordered;
    counts[sessionId] = ordered.length;
  }
  return { pendingIds, bySession, counts };
}

/**
 * Pending Decisions referenced by each chat's session journal.
 *
 * The session journal is the record of what a chat did — including the
 * Decision ids its turns filed. The Decisions directory is the record of what
 * waits for an answer. This read crosses the two only through those ids, so a
 * chat shows "Needs you" exactly while a Decision it filed is still pending;
 * answering the Decision changes the count with no edit to the journal.
 *
 * A damaged journal is skipped rather than counted: its turns cannot be
 * trusted, and the dock already shows it as `cannot resume`. A missing
 * sessions directory is an empty index, not an error.
 */
export async function pendingDecisionsBySession(
  root: string,
  options?: { pendingIds?: readonly string[] },
): Promise<Result<PendingDecisionsBySession>> {
  let pendingList: string[];
  if (options?.pendingIds) {
    pendingList = [...new Set(options.pendingIds)];
  } else {
    const summary = await listDecisionSummary(root);
    if (!summary.ok) return summary;
    pendingList = summary.value.pendingIds;
  }
  const pending = new Set(pendingList);
  const pendingIds = [...pending].sort();
  const empty: PendingDecisionsBySession = { pendingIds, bySession: {}, counts: {} };
  if (pending.size === 0) return { ok: true, value: empty };

  let db: import("node:sqlite").DatabaseSync | null = null;
  try {
    db = await openVaultCache(root);
    if (db) {
      if (shouldReconcileCache(root, "sessions")) {
        await reconcileSessions(root, db);
        markCacheReconciled(root, "sessions");
      }
      return { ok: true, value: queryPendingDecisionsBySession(db, pendingIds, pending) };
    }
  } catch {
    await resetVaultCache(root);
    db = null;
  }

  let sessionsDir: string;
  try {
    sessionsDir = vaultPaths(root).sessionsDir;
    await assertPhysicalContainment(root, sessionsDir, "read");
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(sessionsDir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: true, value: empty };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  const bySession: Record<string, string[]> = {};
  const counts: Record<string, number> = {};
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    const sessionId = entry.name.slice(0, -".jsonl".length);
    if (!sessionId) continue;
    try {
      assertSafeSegment(sessionId, "session id");
    } catch {
      continue;
    }
    const read = await readJournal(root, sessionId);
    if (!read.ok || read.value.status === "unavailable") continue;
    const ids = new Set<string>();
    for (const turn of read.value.turns) {
      for (const id of turn.decisionIds ?? []) {
        if (pending.has(id)) ids.add(id);
      }
    }
    if (ids.size === 0) continue;
    const ordered = [...ids].sort();
    bySession[sessionId] = ordered;
    counts[sessionId] = ordered.length;
  }
  return { ok: true, value: { pendingIds, bySession, counts } };
}

/** The recovery preflight the composer asks before it enables. */
export async function journalStatus(
  root: string,
  sessionId: string,
): Promise<Result<{ status: JournalStatus; reason?: string }>> {
  const read = await readJournal(root, sessionId);
  if (!read.ok) return read;
  return {
    ok: true,
    value: read.value.reason
      ? { status: read.value.status, reason: read.value.reason }
      : { status: read.value.status },
  };
}

/**
 * Move a damaged journal aside so the chat can be rebuilt.
 *
 * A file the reader refuses cannot be repaired by appending to it: the bad line
 * stays where it is and every later read refuses again. So the operator's
 * **Resume** renames it to `<id>.jsonl.damaged-<stamp>` — kept, never deleted,
 * because it is the only record of turns the gateway may have already lost — and
 * the next append writes a fresh file beside it.
 *
 * Returns null when there is nothing to archive, so a caller can call this
 * without asking first.
 */
export async function archiveDamagedJournal(
  root: string,
  sessionId: string,
  now: () => number = Date.now,
): Promise<Result<{ archivedTo: string } | null>> {
  let filePath: string;
  try {
    filePath = vaultPaths(root).sessionJournalJsonl(sessionId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  return serialized(filePath, async () => {
    const read = await readJournal(root, sessionId);
    if (!read.ok) return read;
    if (read.value.status !== "unavailable") return { ok: true as const, value: null };
    const archivedTo = `${filePath}.damaged-${now()}`;
    try {
      await fs.rename(filePath, archivedTo);
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
    await dropSessionIndex(root, sessionId);
    return { ok: true as const, value: { archivedTo } };
  });
}
