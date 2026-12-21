// The journal IPC surface: what main answers for a chat's saved history.
//
// The engine lives in `@lifequest/vault-core` and knows nothing about Electron.
// This file adds the two facts main owns — which vault is open, and which harness
// is answering — and validates what arrives over IPC, because a session id and a
// record body both arrive from the renderer.
//
// WHY main WRITES AND THE RENDERER DOES NOT
//
// The renderer reduces stream frames into a turn and knows the outcome, the usage
// and the Decision ids; main relayed those frames but never accumulated a turn.
// So the renderer builds the record and asks main to append it. One writer, one
// file, one fsync — the engine's per-file chain makes the two surfaces (dock and
// phone door) take turns.
import type {
  JournalAppendInput,
  JournalImageRef,
  JournalQueueState,
  JournalRead,
  JournalQueueReceipt,
  JournalStatus,
  JournalToolRow,
  JournalTurnOutcome,
  PendingDecisionsBySession,
} from "@lifequest/vault-core";
import {
  appendJournalRecord,
  archiveDamagedJournal,
  journalStatus as engineJournalStatus,
  pendingDecisionsBySession as enginePendingDecisionsBySession,
  queueJournalPrompt,
  readJournal as engineReadJournal,
  setJournalQueueState,
} from "@lifequest/vault-core";
import type { Result } from "@lifequest/vault-core";
import { activeHarnessId } from "./harness/facade.js";
import { decisionList, getCurrentRoot } from "./vault-service.js";

function noVault<T>(): Result<T> {
  return { ok: false, error: "Open a vault to keep a chat's history." };
}

function badRequest<T>(message: string): Result<T> {
  return { ok: false, error: message };
}

function requireId(id: unknown): string | null {
  return typeof id === "string" && id.trim().length > 0 ? id : null;
}

/**
 * What the operator asked, narrowed.
 *
 * A picture is a ref and a name; the bytes already live in the attachment store.
 * Anything else on the wire is dropped rather than written, so a journal can never
 * grow a base64 copy of a receipt by accident.
 */
function userRecord(value: unknown): { text: string; images?: JournalImageRef[] } | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { text?: unknown; images?: unknown };
  if (typeof record.text !== "string") return null;
  const images: JournalImageRef[] = [];
  if (Array.isArray(record.images)) {
    for (const item of record.images) {
      if (!item || typeof item !== "object") continue;
      const image = item as { ref?: unknown; name?: unknown };
      if (typeof image.ref !== "string" || !image.ref) continue;
      images.push(
        typeof image.name === "string" && image.name
          ? { ref: image.ref, name: image.name }
          : { ref: image.ref },
      );
    }
  }
  return images.length > 0 ? { text: record.text, images } : { text: record.text };
}

/**
 * The harness a journal belongs to.
 *
 * A chat's file records the harness that produced it. If the operator has since
 * switched, the record still says what produced those turns — reading it back
 * under a different name would be a lie the UI would then repeat.
 */
function harnessForNewRecords(): ReturnType<typeof activeHarnessId> {
  return activeHarnessId();
}

export function sessionJournalRead(id: unknown): Promise<Result<JournalRead>> {
  const sessionId = requireId(id);
  const root = getCurrentRoot();
  if (!sessionId) return Promise.resolve(badRequest("A chat id is required."));
  if (!root) return Promise.resolve(noVault());
  return engineReadJournal(root, sessionId);
}

export function sessionJournalStatus(id: unknown): Promise<Result<{ status: JournalStatus; reason?: string }>> {
  const sessionId = requireId(id);
  const root = getCurrentRoot();
  if (!sessionId) return Promise.resolve(badRequest("A chat id is required."));
  if (!root) return Promise.resolve(noVault());
  return engineJournalStatus(root, sessionId);
}

/**
 * Move a damaged journal aside so the chat can be built again.
 *
 * The operator's **Resume** calls this, then re-reads the gateway: the damaged
 * file keeps its turns under `.damaged-<stamp>`, and the adoption that follows
 * writes a fresh one. Nothing is deleted.
 */
export function sessionJournalRepair(id: unknown): Promise<Result<{ archivedTo: string } | null>> {
  const sessionId = requireId(id);
  const root = getCurrentRoot();
  if (!sessionId) return Promise.resolve(badRequest("A chat id is required."));
  if (!root) return Promise.resolve(noVault());
  return archiveDamagedJournal(root, sessionId);
}

/**
 * Pending Decisions each chat's session journal filed, plus every pending
 * Decision id in the vault. The renderer combines this with a live turn's own
 * decision ids that have not been written to the journal yet.
 */
export async function sessionPendingDecisions(): Promise<Result<PendingDecisionsBySession>> {
  const root = getCurrentRoot();
  if (!root) return noVault();
  // Use main's cached, labeled decision list rather than re-reading every
  // Decision file: this answer refreshes on every vault write signal, and the
  // cache is already invalidated/patched by the same writes.
  const listed = await decisionList();
  if (!listed.ok) return listed;
  const pendingIds = listed.value
    .filter((decision) => decision.status === "pending")
    .map((decision) => decision.id);
  return enginePendingDecisionsBySession(root, { pendingIds });
}

const TURN_OUTCOMES: readonly JournalTurnOutcome[] = ["done", "stopped", "failed"];

/**
 * Append one record for a chat.
 *
 * The body is narrowed field by field rather than trusted: a turn with no id or
 * an unknown outcome would otherwise be written and then read back as a
 * fragment, which is a corrupt journal produced by our own renderer.
 */
export function sessionJournalAppend(
  id: unknown,
  body: unknown,
  options?: { title?: unknown },
): Promise<Result<{ headerWritten: boolean }>> {
  const sessionId = requireId(id);
  const root = getCurrentRoot();
  if (!sessionId) return Promise.resolve(badRequest("A chat id is required."));
  if (!root) return Promise.resolve(noVault());
  if (!body || typeof body !== "object") return Promise.resolve(badRequest("A journal record is required."));

  const candidate = body as Record<string, unknown>;
  let input: JournalAppendInput;

  if (candidate.kind === "turn") {
    if (typeof candidate.turnId !== "string" || !candidate.turnId) {
      return Promise.resolve(badRequest("A turn needs an id."));
    }
    if (typeof candidate.outcome !== "string" || !TURN_OUTCOMES.includes(candidate.outcome as JournalTurnOutcome)) {
      return Promise.resolve(badRequest("A turn needs a known outcome."));
    }
    const user = userRecord(candidate.user);
    if (!user) return Promise.resolve(badRequest("A turn needs what was asked."));
    input = {
      kind: "turn",
      turnId: candidate.turnId,
      outcome: candidate.outcome as JournalTurnOutcome,
      ...(typeof candidate.startedAt === "number" ? { startedAt: candidate.startedAt } : {}),
      ...(typeof candidate.settledAt === "number" ? { settledAt: candidate.settledAt } : {}),
      user,
      ...(candidate.answer === null || typeof candidate.answer === "object"
        ? { answer: candidate.answer as { text: string; reasoning?: string } | null }
        : {}),
      ...(Array.isArray(candidate.tools) ? { tools: candidate.tools as JournalToolRow[] } : {}),
      ...(Array.isArray(candidate.steers) ? { steers: candidate.steers as { text: string; at: number }[] } : {}),
      ...(Array.isArray(candidate.decisionIds)
        ? { decisionIds: candidate.decisionIds.filter((value): value is string => typeof value === "string") }
        : {}),
      ...(candidate.usage === null || typeof candidate.usage === "object"
        ? { usage: candidate.usage as Record<string, unknown> | null }
        : {}),
    };
  } else if (candidate.kind === "queue") {
    if (typeof candidate.id !== "string" || !candidate.id) {
      return Promise.resolve(badRequest("A queued prompt needs an id."));
    }
    if (typeof candidate.state !== "string") return Promise.resolve(badRequest("A queued prompt needs a state."));
    input = {
      kind: "queue",
      id: candidate.id,
      ...(typeof candidate.text === "string" ? { text: candidate.text } : {}),
      ...(typeof candidate.at === "number" ? { at: candidate.at } : {}),
      state: candidate.state as JournalQueueState,
    };
  } else {
    return Promise.resolve(badRequest("Only a turn or a queued prompt can be appended."));
  }

  const title = typeof options?.title === "string" ? options.title : null;
  return appendJournalRecord(root, sessionId, input, { harness: harnessForNewRecords(), title }).then((result) =>
    result.ok ? { ok: true as const, value: { headerWritten: result.value.headerWritten } } : result,
  );
}

/** Accept a prompt id once; the same id answers the same receipt. */
export function sessionJournalQueue(
  id: unknown,
  prompt: unknown,
): Promise<Result<{ receipt: JournalQueueReceipt; appended: boolean }>> {
  const sessionId = requireId(id);
  const root = getCurrentRoot();
  if (!sessionId) return Promise.resolve(badRequest("A chat id is required."));
  if (!root) return Promise.resolve(noVault());
  if (!prompt || typeof prompt !== "object") return Promise.resolve(badRequest("A prompt is required."));
  const record = prompt as { id?: unknown; text?: unknown };
  if (typeof record.id !== "string" || !record.id) return Promise.resolve(badRequest("A prompt needs an id."));
  if (typeof record.text !== "string" || !record.text.trim()) {
    return Promise.resolve(badRequest("A prompt needs text."));
  }
  return queueJournalPrompt(root, sessionId, { id: record.id, text: record.text }, { harness: harnessForNewRecords() });
}

/** Move an accepted prompt forward. A terminal state is final. */
export function sessionJournalQueueState(
  id: unknown,
  promptId: unknown,
  state: unknown,
): Promise<Result<JournalQueueReceipt>> {
  const sessionId = requireId(id);
  const root = getCurrentRoot();
  if (!sessionId) return Promise.resolve(badRequest("A chat id is required."));
  if (!root) return Promise.resolve(noVault());
  if (typeof promptId !== "string" || !promptId) return Promise.resolve(badRequest("A prompt id is required."));
  if (typeof state !== "string") return Promise.resolve(badRequest("A queue state is required."));
  return setJournalQueueState(root, sessionId, promptId, state as JournalQueueState, {
    harness: harnessForNewRecords(),
  });
}
