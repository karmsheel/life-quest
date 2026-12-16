/**
 * The phone's chat bridge, run by the studio.
 *
 * The phone never holds a companion token and never dials the companion's
 * port. This process does, through the active harness facade (Pi or Hermes),
 * and records every settled turn in the vault's shared session journal
 * (`.lifequest/sessions/<id>.jsonl`) so desktop and mobile always read the
 * same transcript.
 *
 * A repeated `clientId` returns the reply already given (or the in-flight run
 * state), so a phone that lost the response cannot send the turn twice.
 */
import fs from "node:fs/promises";
import {
  PHONE_DECISION_BODY_MAX,
  appendJournalRecord,
  atomicWriteFile,
  listDecisions,
  listPhoneDrafts,
  loadMapState,
  phonePaths,
  queueJournalPrompt,
  readJournal,
  setJournalQueueState,
  type JournalToolRow,
  type PhoneChatMessage,
  type PhoneChatRunState,
  type PhoneChatSummary,
  type PhoneChatThread,
  type PhoneChatTurn,
  type PhoneStudioSnapshot,
  type Result,
} from "@lifequest/vault-core";
import type { PhoneChatSendResult } from "./phone-door.ts";

export type PhoneChatStreamEvent =
  | { type: "accepted"; clientId: string; sessionId: string }
  | { type: "delta"; text: string }
  | { type: "tool"; name: string; target?: string; isError?: boolean }
  | { type: "done"; reply: string; decisionIds: string[] }
  | { type: "error"; error: string; code?: string };

type ChatFile = {
  schemaVersion: 1;
  sessionId: string | null;
  recent: Array<{
    clientId: string;
    sessionId?: string;
    reply: string;
    decisionIds?: string[];
    at: string;
  }>;
};

const EMPTY: ChatFile = { schemaVersion: 1, sessionId: null, recent: [] };
const busySessions = new Set<string>();
const runStates = new Map<string, PhoneChatRunState>();
const MAX_RUN_STATES = 100;

function runKey(sessionId: string, clientId: string): string {
  return `${sessionId}:${clientId}`;
}

function rememberRun(state: PhoneChatRunState): void {
  const key = runKey(state.sessionId, state.clientId);
  runStates.delete(key);
  runStates.set(key, state);
  if (runStates.size > MAX_RUN_STATES) {
    const oldest = runStates.keys().next().value;
    if (oldest) runStates.delete(oldest);
  }
}

export function getPhoneChatRun(
  sessionId: string,
  clientId: string,
): PhoneChatRunState | null {
  return runStates.get(runKey(sessionId, clientId)) ?? null;
}

async function readLog(root: string): Promise<ChatFile> {
  try {
    const parsed = JSON.parse(
      await fs.readFile(phonePaths(root).chatJson, "utf8"),
    ) as Partial<ChatFile>;
    return {
      schemaVersion: 1,
      sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : null,
      recent: Array.isArray(parsed.recent)
        ? parsed.recent.filter(
            (row): row is ChatFile["recent"][number] =>
              !!row &&
              typeof row.clientId === "string" &&
              typeof row.reply === "string" &&
              typeof row.at === "string",
          )
        : [],
    };
  } catch {
    return { ...EMPTY, recent: [] };
  }
}

async function writeLog(root: string, log: ChatFile): Promise<void> {
  const recent = log.recent.slice(-80);
  await atomicWriteFile(
    phonePaths(root).chatJson,
    `${JSON.stringify({ ...log, recent }, null, 2)}\n`,
  );
}

async function ensureDefaultSession(
  root: string,
  log: ChatFile,
): Promise<{ ok: true; id: string; log: ChatFile } | { ok: false; error: string }> {
  const facade = await import("./harness/facade.js");
  const opened = await facade.harnessSessionsOpen();
  if (!opened.ok) return { ok: false, error: opened.error };
  if (log.sessionId) return { ok: true, id: log.sessionId, log };
  const created = await facade.harnessSessionCreate("LifeQuest · Phone");
  if (!created.ok) return { ok: false, error: created.error };
  const next: ChatFile = { ...log, sessionId: created.value.id };
  await writeLog(root, next);
  return { ok: true, id: created.value.id, log: next };
}

function toPhoneDecisionRow(row: {
  id: string;
  title?: string | null;
  proposedTitle?: string | null;
  proposedBodyMarkdown: string;
  rationale?: string | null;
  createdAt: string;
}): PhoneStudioSnapshot["decisions"][number] {
  const raw = row.proposedBodyMarkdown.trim();
  const bodyTruncated = raw.length > PHONE_DECISION_BODY_MAX;
  const body = bodyTruncated
    ? `${raw.slice(0, PHONE_DECISION_BODY_MAX)}…`
    : raw || row.proposedTitle || row.rationale || "";
  const flat = raw.replace(/\s+/g, " ").trim() || row.proposedTitle || row.rationale || "";
  const excerpt = flat.length > 180 ? `${flat.slice(0, 177)}…` : flat;
  return {
    id: row.id,
    title: row.title || row.proposedTitle || "Decision",
    excerpt,
    body,
    bodyTruncated,
    createdAt: row.createdAt,
  };
}

function turnsToMessages(turns: PhoneChatTurn[]): PhoneChatMessage[] {
  const messages: PhoneChatMessage[] = [];
  for (const turn of turns) {
    if (turn.userText.trim()) {
      messages.push({ role: "user", text: turn.userText.slice(0, 4_000), at: turn.settledAt });
    }
    if (turn.answerText && turn.answerText.trim()) {
      messages.push({
        role: "assistant",
        text: turn.answerText.slice(0, 4_000),
        at: turn.settledAt,
      });
    }
  }
  return messages.slice(-60);
}

/** List open studio chats for Phone Door v2. */
export async function listPhoneChats(
  root: string,
): Promise<Result<PhoneChatSummary[]>> {
  const facade = await import("./harness/facade.js");
  const opened = await facade.harnessSessionsOpen();
  if (!opened.ok) return { ok: false, error: opened.error };

  const listed = await facade.harnessSessionsList({ includeArchived: false });
  if (!listed.ok) return { ok: false, error: listed.error };

  const pendingDecisions = await listDecisions(root);
  const pendingIds = new Set(
    pendingDecisions.ok
      ? pendingDecisions.value.filter((d) => d.status === "pending").map((d) => d.id)
      : [],
  );
  const activeHarness = facade.activeHarnessId();

  const summaries: PhoneChatSummary[] = [];
  for (const session of listed.value.slice(0, 50)) {
    let lastPreview: string | null = null;
    let pendingDecisionCount = 0;
    let harness: "hermes" | "pi" = activeHarness;
    const journal = await readJournal(root, session.id);
    if (journal.ok && journal.value.status === "ready") {
      if (journal.value.header?.harness) harness = journal.value.header.harness;
      const lastTurn = journal.value.turns[journal.value.turns.length - 1];
      if (lastTurn) {
        const snippet = (lastTurn.answer?.text || lastTurn.user.text || "").trim();
        lastPreview = snippet.length > 140 ? `${snippet.slice(0, 137)}…` : snippet || null;
      }
      for (const turn of journal.value.turns) {
        for (const id of turn.decisionIds ?? []) {
          if (pendingIds.has(id)) pendingDecisionCount += 1;
        }
      }
    }
    const updatedAt =
      typeof session.lastActive === "number" && Number.isFinite(session.lastActive)
        ? new Date(session.lastActive * 1000).toISOString()
        : null;
    summaries.push({
      id: session.id,
      title: session.title || "Untitled chat",
      updatedAt,
      harness,
      pendingDecisionCount,
      lastPreview: lastPreview ?? session.preview ?? null,
    });
  }
  return { ok: true, value: summaries };
}

/** Create a new studio chat session from the phone. */
export async function createPhoneChat(
  _root: string,
  title?: string | null,
): Promise<Result<{ id: string; title: string; harness: "hermes" | "pi" }>> {
  const facade = await import("./harness/facade.js");
  const opened = await facade.harnessSessionsOpen();
  if (!opened.ok) return { ok: false, error: opened.error };
  const label = (title ?? "").trim() || "New chat";
  const created = await facade.harnessSessionCreate(label);
  if (!created.ok) return { ok: false, error: created.error };
  return {
    ok: true,
    value: {
      id: created.value.id,
      title: created.value.title || label,
      harness: facade.activeHarnessId(),
    },
  };
}

/** Read one chat's transcript — session journal first, harness messages fallback. */
export async function readPhoneChatThread(
  root: string,
  sessionId: string,
): Promise<Result<PhoneChatThread>> {
  const journal = await readJournal(root, sessionId);
  const allDecisions = await listDecisions(root);
  const pendingById = new Map(
    allDecisions.ok
      ? allDecisions.value
          .filter((d) => d.status === "pending")
          .map((d) => [d.id, toPhoneDecisionRow(d)])
      : [],
  );

  if (journal.ok && journal.value.status === "ready" && journal.value.turns.length > 0) {
    const turns: PhoneChatTurn[] = journal.value.turns.slice(-40).map((turn) => ({
      turnId: turn.turnId,
      outcome: turn.outcome,
      settledAt: new Date(turn.settledAt).toISOString(),
      userText: turn.user.text,
      answerText: turn.answer?.text ?? null,
      ...(turn.tools && turn.tools.length > 0 ? { tools: turn.tools } : {}),
      ...(turn.decisionIds && turn.decisionIds.length > 0
        ? { decisionIds: turn.decisionIds }
        : {}),
    }));
    const threadDecisionIds = new Set<string>();
    for (const turn of turns) {
      for (const id of turn.decisionIds ?? []) threadDecisionIds.add(id);
    }
    const pendingDecisions = [...threadDecisionIds]
      .map((id) => pendingById.get(id))
      .filter((row): row is PhoneStudioSnapshot["decisions"][number] => Boolean(row));
    return {
      ok: true,
      value: {
        sessionId,
        title: journal.value.header?.title ?? null,
        harness: journal.value.header?.harness ?? null,
        status: "ready",
        turns,
        messages: turnsToMessages(turns),
        pendingDecisions,
      },
    };
  }

  if (journal.ok && journal.value.status === "unavailable") {
    return {
      ok: true,
      value: {
        sessionId,
        title: journal.value.header?.title ?? null,
        harness: journal.value.header?.harness ?? null,
        status: "unavailable",
        turns: [],
        messages: [],
        pendingDecisions: [],
      },
    };
  }

  const facade = await import("./harness/facade.js");
  const loaded = await facade.harnessSessionMessages(sessionId);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const messages: PhoneChatMessage[] = loaded.value
    .filter((row) => row.role === "user" || row.role === "assistant")
    .filter((row) => row.content.trim().length > 0)
    .slice(-40)
    .map((row) => ({
      role: row.role as "user" | "assistant",
      text: row.content.slice(0, 4_000),
      at: typeof row.at === "number" ? new Date(row.at).toISOString() : null,
    }));
  return {
    ok: true,
    value: {
      sessionId,
      title: journal.ok ? (journal.value.header?.title ?? null) : null,
      harness: journal.ok
        ? (journal.value.header?.harness ?? facade.activeHarnessId())
        : facade.activeHarnessId(),
      status: messages.length > 0 ? "ready" : "empty",
      turns: [],
      messages,
      pendingDecisions: [],
    },
  };
}

/**
 * Send one turn into `sessionId`, streaming events as they arrive and
 * persisting the settled turn into `.lifequest/sessions/<id>.jsonl`.
 */
export async function sendPhoneChatTurn(
  root: string,
  sessionId: string,
  input: { clientId: string; text: string },
  onStream?: (event: PhoneChatStreamEvent) => void,
): Promise<PhoneChatSendResult & { decisionIds?: string[] }> {
  const log = await readLog(root);
  const prior = log.recent.find((row) => row.clientId === input.clientId);
  if (prior) {
    onStream?.({
      type: "done",
      reply: prior.reply,
      decisionIds: prior.decisionIds ?? [],
    });
    return { ok: true, reply: prior.reply, decisionIds: prior.decisionIds ?? [] };
  }

  const existingRun = getPhoneChatRun(sessionId, input.clientId);
  if (existingRun) {
    if (existingRun.status === "done" && existingRun.reply !== null) {
      onStream?.({
        type: "done",
        reply: existingRun.reply,
        decisionIds: existingRun.decisionIds,
      });
      return { ok: true, reply: existingRun.reply, decisionIds: existingRun.decisionIds };
    }
    if (existingRun.status === "running") {
      return {
        ok: false,
        error: "That message is already running.",
        status: 409,
        code: "busy",
      };
    }
  }

  if (busySessions.has(sessionId)) {
    return {
      ok: false,
      error: "The companion is still answering in this chat.",
      status: 409,
      code: "busy",
    };
  }

  busySessions.add(sessionId);
  const startedAt = Date.now();
  rememberRun({
    clientId: input.clientId,
    sessionId,
    status: "running",
    reply: null,
    error: null,
    decisionIds: [],
    updatedAt: new Date(startedAt).toISOString(),
  });

  try {
    const facade = await import("./harness/facade.js");
    const opened = await facade.harnessSessionsOpen();
    if (!opened.ok) {
      rememberRun({
        clientId: input.clientId,
        sessionId,
        status: "error",
        reply: null,
        error: opened.error,
        decisionIds: [],
        updatedAt: new Date().toISOString(),
      });
      onStream?.({ type: "error", error: opened.error, code: "companion_unavailable" });
      return { ok: false, error: opened.error, status: 503, code: "companion_unavailable" };
    }

    const harness = facade.activeHarnessId();
    // Write the durable queue receipt before invoking the harness so a restart
    // never drops or duplicates the turn.
    await queueJournalPrompt(
      root,
      sessionId,
      { id: input.clientId, text: input.text },
      { harness },
    ).catch(() => undefined);
    await setJournalQueueState(root, sessionId, input.clientId, "started", { harness }).catch(
      () => undefined,
    );
    onStream?.({ type: "accepted", clientId: input.clientId, sessionId });

    // Snapshot pending decision ids before the turn so any newly filed
    // decisions are linked onto the settled journal turn.
    const beforeDecisions = await listDecisions(root);
    const beforeIds = new Set(
      beforeDecisions.ok ? beforeDecisions.value.map((d) => d.id) : [],
    );

    const pending = await listPhoneDrafts(root, { status: "pending" });
    const map = await loadMapState(root);
    const vault = await import("./vault-service.js");
    let streamed = "";
    let finalText: string | null = null;
    let snapshot = "";
    const tools: JournalToolRow[] = [];

    const outcome = await vault.companionChatStreamWithPack(
      sessionId,
      input.text,
      {
        domainName: null,
        domainSlug: null,
        aboutMe: map.ok ? map.value.aboutMe : "",
        locked: false,
        vaultOpen: true,
        vaultRoot: root,
        phoneDrafts: pending.ok
          ? pending.value.drafts.slice(0, 10).map((draft) => ({
              clientId: draft.clientId,
              text: draft.text,
              captureDate: draft.captureDate,
            }))
          : [],
      },
      (event) => {
        if (event.type === "assistant.delta") {
          streamed += event.text;
          onStream?.({ type: "delta", text: event.text });
        }
        if (event.type === "assistant.final") {
          finalText = event.text;
        }
        if (event.type === "tool.completed") {
          const row: JournalToolRow = {
            name: event.name,
            ...(event.isError ? { isError: true } : {}),
          };
          tools.push(row);
          onStream?.({ type: "tool", name: event.name, isError: event.isError });
        }
        if (
          (event.type === "run.incomplete" || event.type === "run.stopped") &&
          event.snapshot
        ) {
          const last = [...event.snapshot]
            .reverse()
            .find((row) => row.role === "assistant" && row.content.trim());
          if (last) snapshot = last.content;
        }
      },
    );

    const afterDecisions = await listDecisions(root);
    const decisionIds = afterDecisions.ok
      ? afterDecisions.value.filter((d) => !beforeIds.has(d.id)).map((d) => d.id)
      : [];

    const reply = (finalText ?? (streamed.trim() || snapshot)).trim();
    if (!outcome.ok && !reply) {
      await setJournalQueueState(root, sessionId, input.clientId, "done", { harness }).catch(
        () => undefined,
      );
      await appendJournalRecord(
        root,
        sessionId,
        {
          kind: "turn",
          turnId: input.clientId,
          outcome: "failed",
          startedAt,
          settledAt: Date.now(),
          user: { text: input.text },
          answer: null,
          ...(tools.length > 0 ? { tools } : {}),
          ...(decisionIds.length > 0 ? { decisionIds } : {}),
        },
        { harness },
      ).catch(() => undefined);
      rememberRun({
        clientId: input.clientId,
        sessionId,
        status: "error",
        reply: null,
        error: outcome.error,
        decisionIds,
        updatedAt: new Date().toISOString(),
      });
      onStream?.({ type: "error", error: outcome.error, code: "companion_unavailable" });
      return { ok: false, error: outcome.error, status: 503, code: "companion_unavailable" };
    }

    const text = reply || "The companion finished without a reply.";
    const settledAt = Date.now();
    await appendJournalRecord(
      root,
      sessionId,
      {
        kind: "turn",
        turnId: input.clientId,
        outcome: "done",
        startedAt,
        settledAt,
        user: { text: input.text },
        answer: { text },
        ...(tools.length > 0 ? { tools } : {}),
        ...(decisionIds.length > 0 ? { decisionIds } : {}),
      },
      { harness },
    ).catch(() => undefined);
    await setJournalQueueState(root, sessionId, input.clientId, "done", { harness }).catch(
      () => undefined,
    );

    const fresh = await readLog(root);
    fresh.recent.push({
      clientId: input.clientId,
      sessionId,
      reply: text,
      decisionIds,
      at: new Date(settledAt).toISOString(),
    });
    await writeLog(root, fresh);

    rememberRun({
      clientId: input.clientId,
      sessionId,
      status: "done",
      reply: text,
      error: null,
      decisionIds,
      updatedAt: new Date(settledAt).toISOString(),
    });
    onStream?.({ type: "done", reply: text, decisionIds });
    return { ok: true, reply: text, decisionIds };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The companion could not answer.";
    rememberRun({
      clientId: input.clientId,
      sessionId,
      status: "error",
      reply: null,
      error: message,
      decisionIds: [],
      updatedAt: new Date().toISOString(),
    });
    onStream?.({ type: "error", error: message, code: "companion_unavailable" });
    return {
      ok: false,
      error: message,
      status: 503,
      code: "companion_unavailable",
    };
  } finally {
    busySessions.delete(sessionId);
  }
}

/** Legacy v1 endpoint: reads the default phone session's messages. */
export async function readPhoneChat(
  root: string,
): Promise<{ ok: true; messages: PhoneChatMessage[] } | { ok: false; error: string }> {
  const log = await readLog(root);
  if (!log.sessionId) return { ok: true, messages: [] };
  const thread = await readPhoneChatThread(root, log.sessionId);
  if (!thread.ok) return thread;
  return { ok: true, messages: thread.value.messages };
}

/** Legacy v1 endpoint: sends into the default phone session. */
export async function sendPhoneChat(
  root: string,
  input: { clientId: string; text: string },
): Promise<PhoneChatSendResult> {
  const log = await readLog(root);
  const prior = log.recent.find((row) => row.clientId === input.clientId);
  if (prior) return { ok: true, reply: prior.reply };
  const session = await ensureDefaultSession(root, log);
  if (!session.ok) {
    return { ok: false, error: session.error, status: 503, code: "companion_unavailable" };
  }
  const sent = await sendPhoneChatTurn(root, session.id, input);
  return sent.ok ? { ok: true, reply: sent.reply } : sent;
}
