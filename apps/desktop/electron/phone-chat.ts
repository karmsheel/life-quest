/**
 * The phone's chat, run by the studio.
 *
 * The phone never holds a companion token and never dials the companion's
 * port. This process does, the same way the desktop composer does, and only
 * after the operator has paired. A repeated `clientId` returns the reply
 * already given, so a phone that lost the response cannot send the turn twice.
 */
import {
  atomicWriteFile,
  listPhoneDrafts,
  loadMapState,
  phonePaths,
  type PhoneChatMessage,
} from "@lifequest/vault-core";
import fs from "node:fs/promises";
import type { PhoneChatSendResult } from "./phone-door.ts";

type ChatFile = {
  schemaVersion: 1;
  sessionId: string | null;
  recent: Array<{ clientId: string; reply: string; at: string }>;
};

const EMPTY: ChatFile = { schemaVersion: 1, sessionId: null, recent: [] };
let busy = false;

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
  const recent = log.recent.slice(-40);
  await atomicWriteFile(
    phonePaths(root).chatJson,
    `${JSON.stringify({ ...log, recent }, null, 2)}\n`,
  );
}

async function ensureSession(
  root: string,
  log: ChatFile,
): Promise<{ ok: true; id: string; log: ChatFile } | { ok: false; error: string }> {
  const companion = await import("./companion.js");
  const opened = await companion.companionSessionsOpen();
  if (!opened.ok) return { ok: false, error: opened.error };
  if (log.sessionId) return { ok: true, id: log.sessionId, log };
  const created = await companion.companionSessionCreate("LifeQuest · Phone");
  if (!created.ok) return { ok: false, error: created.error };
  const next: ChatFile = { ...log, sessionId: created.value.id };
  await writeLog(root, next);
  return { ok: true, id: created.value.id, log: next };
}

export async function readPhoneChat(
  root: string,
): Promise<{ ok: true; messages: PhoneChatMessage[] } | { ok: false; error: string }> {
  const log = await readLog(root);
  if (!log.sessionId) return { ok: true, messages: [] };
  const companion = await import("./companion.js");
  const loaded = await companion.companionSessionMessages(log.sessionId);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const messages = loaded.value
    .filter((row) => row.role === "user" || row.role === "assistant")
    .filter((row) => row.content.trim().length > 0)
    .slice(-40)
    .map((row) => ({
      role: row.role as "user" | "assistant",
      text: row.content.slice(0, 4_000),
      at: typeof row.at === "number" ? new Date(row.at).toISOString() : null,
    }));
  return { ok: true, messages };
}

export async function sendPhoneChat(
  root: string,
  input: { clientId: string; text: string },
): Promise<PhoneChatSendResult> {
  const log = await readLog(root);
  const prior = log.recent.find((row) => row.clientId === input.clientId);
  if (prior) return { ok: true, reply: prior.reply };
  if (busy) {
    return {
      ok: false,
      error: "The companion is still answering.",
      status: 409,
      code: "busy",
    };
  }
  busy = true;
  try {
    const session = await ensureSession(root, log);
    if (!session.ok) {
      return { ok: false, error: session.error, status: 503, code: "companion_unavailable" };
    }
    const pending = await listPhoneDrafts(root, { status: "pending" });
    const map = await loadMapState(root);
    const vault = await import("./vault-service.js");
    let streamed = "";
    let finalText: string | null = null;
    let snapshot = "";
    const outcome = await vault.companionChatStreamWithPack(
      session.id,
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
        if (event.type === "assistant.delta") streamed += event.text;
        if (event.type === "assistant.final") finalText = event.text;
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
    const reply = (finalText ?? (streamed.trim() || snapshot)).trim();
    if (!outcome.ok && !reply) {
      return { ok: false, error: outcome.error, status: 503, code: "companion_unavailable" };
    }
    const text = reply || "The companion finished without a reply.";
    const fresh = await readLog(root);
    fresh.recent.push({ clientId: input.clientId, reply: text, at: new Date().toISOString() });
    await writeLog(root, fresh);
    return { ok: true, reply: text };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "The companion could not answer.",
      status: 503,
      code: "companion_unavailable",
    };
  } finally {
    busy = false;
  }
}
