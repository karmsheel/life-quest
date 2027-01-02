import { randomUUID } from "node:crypto";
import { fileLockKey } from "./file-lock.ts";
import { createJsonStore, type JsonStore } from "./json-store.ts";
import {
  AUTOMATION_RUN_STATUSES,
  DEFAULT_ANALYZE_AUTOMATION,
  coerceAutomationTrigger,
  parseAutomationInput,
  type AutomationRecord,
  type AutomationRunPatch,
  type AutomationRunStatus,
} from "./automation-core.ts";
import { vaultPaths } from "./paths.ts";
import type { Result } from "./types.ts";

/**
 * The automation store — one JSON file per vault, beside goals and the map.
 *
 * A missing file is not an empty vault: it means the built-in "Analyze note" has
 * not been edited yet, so the default record is what the page sees. The first
 * write materializes it. An explicit empty array is a vault whose operator
 * deleted every automation, and it stays empty.
 */
function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isIso(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    Number.isFinite(Date.parse(value))
  );
}

function coerceRecord(value: unknown): AutomationRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.name !== "string" ||
    typeof record.description !== "string" ||
    typeof record.prompt !== "string" ||
    typeof record.enabled !== "boolean" ||
    !isIso(record.createdAt) ||
    !isIso(record.updatedAt)
  ) {
    return null;
  }
  if (record.host !== "daily-note" && record.host !== "none") return null;
  const trigger = coerceAutomationTrigger(record.trigger);
  if (!trigger) return null;
  // A quiet run is a run: its status is kept like any other, so the shelf's
  // "Nothing to report" line survives the next read (and the next write, which
  // would otherwise persist the null this used to produce).
  const lastRunStatus =
    record.lastRunStatus === "succeeded" ||
    record.lastRunStatus === "failed" ||
    record.lastRunStatus === "skipped" ||
    record.lastRunStatus === "quiet"
      ? record.lastRunStatus
      : null;
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    prompt: record.prompt,
    host: record.host,
    trigger,
    enabled: record.enabled,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastRunAt:
      record.lastRunAt === undefined || record.lastRunAt === null
        ? null
        : isIso(record.lastRunAt)
          ? record.lastRunAt
          : null,
    lastRunStatus,
    lastRunSessionId:
      record.lastRunSessionId === undefined || record.lastRunSessionId === null
        ? null
        : typeof record.lastRunSessionId === "string"
          ? record.lastRunSessionId
          : null,
    lastError:
      record.lastError === undefined || record.lastError === null
        ? null
        : typeof record.lastError === "string"
          ? record.lastError
          : null,
  };
}

function automationsStore(rootPath: string): JsonStore<AutomationRecord[]> {
  return createJsonStore<AutomationRecord[]>({
    path: vaultPaths(rootPath).automationsJson,
    lockKey: `${fileLockKey(rootPath)}\u0000automations`,
    fallback: () => [{ ...DEFAULT_ANALYZE_AUTOMATION }],
    onCorrupt: (err) => {
      if (err instanceof SyntaxError) {
        throw new Error("The automations store is not valid JSON.");
      }
      throw err;
    },
    parse: (parsed) => {
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !Array.isArray((parsed as { automations?: unknown }).automations)
      ) {
        throw new Error("The automations store has an invalid shape.");
      }
      const coerced = (parsed as { automations: unknown[] }).automations.map(coerceRecord);
      if (coerced.some((record) => record === null)) {
        throw new Error("The automations store holds an invalid record.");
      }
      return coerced as AutomationRecord[];
    },
    serialize: (records) => `${JSON.stringify({ automations: records }, null, 2)}\n`,
  });
}

export async function loadAutomations(
  rootPath: string,
): Promise<Result<AutomationRecord[]>> {
  try {
    return { ok: true, value: await automationsStore(rootPath).read() };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

const MAX_SESSION_ID_LENGTH = 256;
const MAX_ERROR_LENGTH = 2000;

export async function createAutomation(
  rootPath: string,
  input: unknown,
): Promise<Result<AutomationRecord[]>> {
  const parsed = parseAutomationInput(input);
  if (!parsed.ok) return parsed;
  try {
    return await automationsStore(rootPath).transact((current) => {
      const now = new Date().toISOString();
      const record: AutomationRecord = {
        id: randomUUID(),
        ...parsed.value,
        createdAt: now,
        updatedAt: now,
        lastRunAt: null,
        lastRunStatus: null,
        lastRunSessionId: null,
        lastError: null,
      };
      const next = [...current, record];
      return { next, result: { ok: true as const, value: next } };
    });
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

export async function updateAutomation(
  rootPath: string,
  id: string,
  input: unknown,
): Promise<Result<AutomationRecord[]>> {
  const parsed = parseAutomationInput(input);
  if (!parsed.ok) return parsed;
  try {
    return await automationsStore(rootPath).transact<Result<AutomationRecord[]>>((current) => {
      const index = current.findIndex((record) => record.id === id);
      if (index < 0) {
        return { skip: true, result: { ok: false as const, error: "Automation not found." } };
      }
      const existing = current[index]!;
      const now = new Date().toISOString();
      // A changed schedule starts from now rather than instantly replaying an
      // occurrence that passed while the old schedule was in force.
      const scheduleChanged =
        JSON.stringify(existing.trigger) !== JSON.stringify(parsed.value.trigger);
      const updated: AutomationRecord = {
        ...existing,
        ...parsed.value,
        updatedAt: now,
        ...(scheduleChanged
          ? {
              lastRunAt: now,
              lastRunStatus: null,
              lastRunSessionId: null,
              lastError: null,
            }
          : {}),
      };
      const records = current.slice();
      records[index] = updated;
      return { next: records, result: { ok: true as const, value: records } };
    });
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

export async function deleteAutomation(
  rootPath: string,
  id: string,
): Promise<Result<AutomationRecord[]>> {
  try {
    return await automationsStore(rootPath).transact((current) => {
      const records = current.filter((record) => record.id !== id);
      return { next: records, result: { ok: true as const, value: records } };
    });
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

export async function markAutomationRun(
  rootPath: string,
  id: string,
  patch: AutomationRunPatch,
): Promise<Result<AutomationRecord[]>> {
  const rawPatch = patch as unknown;
  if (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch)) {
    return { ok: false, error: "Unknown automation run status." };
  }
  const safePatch = rawPatch as Record<string, unknown>;
  if (
    typeof safePatch.status !== "string" ||
    !AUTOMATION_RUN_STATUSES.includes(safePatch.status as AutomationRunStatus)
  ) {
    return { ok: false, error: "Unknown automation run status." };
  }
  const status = safePatch.status as AutomationRunStatus;

  try {
    return await automationsStore(rootPath).transact<Result<AutomationRecord[]>>((current) => {
      const index = current.findIndex((record) => record.id === id);
      // A run can finish after its automation was deleted. That is not a write, and
      // the scheduler has nothing left to tell.
      if (index < 0) return { skip: true, result: { ok: true as const, value: current } };
      const existing = current[index]!;
      const records = current.slice();
      records[index] = {
        ...existing,
        lastRunAt: isIso(safePatch.at) ? safePatch.at : new Date().toISOString(),
        lastRunStatus: status,
        lastRunSessionId:
          safePatch.sessionId === undefined
            ? existing.lastRunSessionId
            : typeof safePatch.sessionId === "string"
              ? safePatch.sessionId.slice(0, MAX_SESSION_ID_LENGTH)
              : null,
        lastError:
          safePatch.error === undefined
            ? null
            : typeof safePatch.error === "string"
              ? safePatch.error.slice(0, MAX_ERROR_LENGTH)
              : null,
        updatedAt: new Date().toISOString(),
      };
      return { next: records, result: { ok: true as const, value: records } };
    });
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}
