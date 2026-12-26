import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Actor, LifeEvent, Result } from "./types.ts";
import { vaultPaths } from "./paths.ts";

const LOG_TAIL_CHUNK_BYTES = 16 * 1024;

function asActor(value: unknown): Actor | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { type?: unknown; id?: unknown; name?: unknown };
  if (v.type === "user") return { type: "user" };
  if (v.type === "agent" && typeof v.id === "string" && typeof v.name === "string") {
    return { type: "agent", id: v.id, name: v.name };
  }
  return null;
}

function parseLogLine(line: string): LifeEvent {
  const parsed = JSON.parse(line) as LifeEvent & { actor?: unknown };
  return { ...parsed, actor: asActor(parsed.actor) };
}

export async function readLog(rootPath: string): Promise<Result<LifeEvent[]>> {
  try {
    const p = vaultPaths(rootPath).logJsonl;
    const raw = await fs.readFile(p, "utf8").catch(() => "");
    const events: LifeEvent[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      events.push(parseLogLine(line));
    }
    return { ok: true, value: events };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The last `limit` events in `.lifequest/log.jsonl`, newest work last.
 *
 * `readLog` parses the whole file, which on a long-lived vault is thousands of
 * lines of history the Recent Log card never shows. This reads backwards from
 * EOF in 16 KB chunks until it has enough non-empty lines, then parses only
 * those — the same events `readLog(rootPath).value.slice(-limit)` returns, in
 * the same chronological order.
 */
export async function readLogTail(
  rootPath: string,
  limit = 50,
): Promise<Result<LifeEvent[]>> {
  if (!Number.isFinite(limit) || limit <= 0) return { ok: true, value: [] };
  const wanted = Math.floor(limit);
  let handle: import("node:fs/promises").FileHandle | null = null;
  try {
    const p = vaultPaths(rootPath).logJsonl;
    try {
      handle = await fs.open(p, "r");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: true, value: [] };
      }
      throw e;
    }
    const { size } = await handle.stat();
    if (size === 0) return { ok: true, value: [] };

    const chunks: Buffer[] = [];
    let end = size;
    let lines: string[] = [];
    while (end > 0) {
      const start = Math.max(0, end - LOG_TAIL_CHUNK_BYTES);
      const length = end - start;
      const chunk = Buffer.alloc(length);
      const { bytesRead } = await handle.read(chunk, 0, length, start);
      if (bytesRead > 0) chunks.unshift(chunk.subarray(0, bytesRead));
      end = start;
      let text = Buffer.concat(chunks).toString("utf8");
      if (start > 0) {
        // The first line is a continuation of a line whose head is before
        // `start`; drop it so a partial fragment never counts toward the limit.
        const firstBreak = text.indexOf("\n");
        text = firstBreak === -1 ? "" : text.slice(firstBreak + 1);
      }
      const collected = text.split("\n");
      lines = [];
      for (const line of collected) {
        if (line.trim()) lines.push(line);
      }
      if (lines.length >= wanted) break;
    }

    const events: LifeEvent[] = [];
    for (const line of lines.slice(-wanted)) events.push(parseLogLine(line));
    return { ok: true, value: events };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

export async function appendLog(
  rootPath: string,
  event: Omit<LifeEvent, "id" | "createdAt" | "actor"> & {
    id?: string;
    createdAt?: string;
    actor?: Actor | null;
  },
): Promise<Result<LifeEvent>> {
  try {
    const full: LifeEvent = {
      id: event.id ?? randomUUID(),
      domainSlug: event.domainSlug,
      type: event.type,
      summary: event.summary,
      payload: event.payload ?? null,
      createdAt: event.createdAt ?? new Date().toISOString(),
      actor: event.actor ?? null,
    };
    const paths = vaultPaths(rootPath);
    await fs.mkdir(paths.lifequestDir, { recursive: true });
    await fs.appendFile(paths.logJsonl, `${JSON.stringify(full)}\n`, "utf8");
    return { ok: true, value: full };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
