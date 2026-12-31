import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ProjectWorkshopRunStatus, Result } from "@lifequest/vault-core";
import { getCloudroomCliE2eOverride } from "../e2e-overrides.ts";
import type {
  WorkshopCheckResult,
  WorkshopConnector,
  WorkshopConnectorInfo,
  WorkshopSpawnInput,
  WorkshopSpawnResult,
  WorkshopWorkspaceOption,
} from "./types.ts";

const CLI_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

function resolveCliCommand(): { exe: string; prefixArgs: string[] } {
  const override = getCloudroomCliE2eOverride();
  if (override) {
    return { exe: override.exe, prefixArgs: override.args ?? [] };
  }
  const envCmd = process.env.ROOM_CLI_CMD?.trim();
  if (envCmd) {
    return { exe: envCmd, prefixArgs: [] };
  }
  return { exe: "room-cli", prefixArgs: [] };
}

function runCli(args: string[]): Promise<Result<string>> {
  const { exe, prefixArgs } = resolveCliCommand();
  return new Promise((resolve) => {
    execFile(
      exe,
      [...prefixArgs, ...args],
      {
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr?.trim() || err.message || "room-cli failed";
          resolve({ ok: false, error: detail });
          return;
        }
        resolve({ ok: true, value: stdout });
      },
    );
  });
}

function parseJsonSafe(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Some CLI builds print a progress line before the JSON payload; try the last JSON block.
    const brace = trimmed.indexOf("{");
    const bracket = trimmed.indexOf("[");
    const start =
      brace === -1 ? bracket : bracket === -1 ? brace : Math.min(brace, bracket);
    if (start >= 0) {
      try {
        return JSON.parse(trimmed.slice(start));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function mapCloudroomStatus(raw: unknown): ProjectWorkshopRunStatus {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "running" || s === "active" || s === "working" || s === "in_progress") {
    return "running";
  }
  if (s === "failed" || s === "error" || s === "errored") {
    return "failed";
  }
  if (s === "completed" || s === "done" || s === "archived") {
    return "done";
  }
  if (s === "idle" || s === "ready" || s === "waiting") {
    return "idle";
  }
  return "running";
}

function extractThreadId(parsed: unknown, rawText: string): string | null {
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>;
    if (typeof rec.id === "string" && rec.id.trim()) return rec.id.trim();
    const thread = rec.thread as Record<string, unknown> | undefined;
    if (thread && typeof thread.id === "string" && thread.id.trim()) {
      return thread.id.trim();
    }
    if (typeof rec.threadId === "string" && rec.threadId.trim()) {
      return rec.threadId.trim();
    }
  }
  const match = /\b(thr_[A-Za-z0-9_-]+)\b/.exec(rawText);
  return match?.[1] ?? null;
}

/**
 * Cloudroom ADE Workshop Connector.
 *
 * Drives the installed `room-cli` binary (no shell interpolation, UTF-8 prompt
 * file for multiline briefs) to list Cloudroom projects, spawn model-routed
 * worker threads, and pull status + completion reports back to LifeQuest.
 */
export const cloudroomConnector: WorkshopConnector = {
  id: "cloudroom",
  label: "Cloudroom ADE",

  async status(): Promise<WorkshopConnectorInfo> {
    const res = await runCli(["status", "--json"]);
    if (!res.ok) {
      return {
        id: "cloudroom",
        label: "Cloudroom ADE",
        available: false,
        detail: res.error,
        serverUrl: null,
      };
    }
    const parsed = parseJsonSafe(res.value) as Record<string, unknown> | null;
    const serverUrl =
      typeof parsed?.serverUrl === "string"
        ? parsed.serverUrl
        : typeof parsed?.url === "string"
          ? parsed.url
          : null;
    return {
      id: "cloudroom",
      label: "Cloudroom ADE",
      available: true,
      detail: serverUrl ? `Connected (${serverUrl})` : "Cloudroom CLI ready",
      serverUrl,
    };
  },

  async listWorkspaces(): Promise<Result<WorkshopWorkspaceOption[]>> {
    const res = await runCli(["project", "list", "--json"]);
    if (!res.ok) return res;
    const parsed = parseJsonSafe(res.value);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { projects?: unknown[] } | null)?.projects)
        ? (parsed as { projects: unknown[] }).projects
        : [];
    const options: WorkshopWorkspaceOption[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (!id) continue;
      const name =
        typeof rec.name === "string" && rec.name.trim()
          ? rec.name.trim()
          : typeof rec.title === "string" && rec.title.trim()
            ? rec.title.trim()
            : id;
      const wsPath =
        typeof rec.path === "string"
          ? rec.path
          : typeof rec.directory === "string"
            ? rec.directory
            : null;
      options.push({ id, name, path: wsPath });
    }
    return { ok: true, value: options };
  },

  async spawnRun(input: WorkshopSpawnInput): Promise<Result<WorkshopSpawnResult>> {
    const projectId = input.workspaceRef.trim();
    if (!projectId) {
      return {
        ok: false,
        error: "Select or enter a Cloudroom project before delegating.",
      };
    }

    const tmpFile = path.join(os.tmpdir(), `lifequest-workshop-${randomUUID()}.md`);
    try {
      await fs.writeFile(tmpFile, input.prompt, "utf8");
      const args = [
        "thread",
        "spawn",
        "--project",
        projectId,
        "--machine",
        input.machine,
        "--request-id",
        `lq-${randomUUID()}`,
        "--prompt-file",
        tmpFile,
        "--json",
      ];
      if (input.provider?.trim()) {
        args.push("--provider", input.provider.trim());
      }
      if (input.model?.trim()) {
        args.push("--model", input.model.trim());
      }
      const res = await runCli(args);
      if (!res.ok) return res;
      const parsed = parseJsonSafe(res.value);
      const threadId = extractThreadId(parsed, res.value);
      if (!threadId) {
        return {
          ok: false,
          error: "Cloudroom spawned a thread but returned no thread id.",
        };
      }
      return {
        ok: true,
        value: {
          externalId: threadId,
          status: "running",
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      await fs.unlink(tmpFile).catch(() => undefined);
    }
  },

  async checkRun(externalId: string): Promise<Result<WorkshopCheckResult>> {
    const id = externalId.trim();
    if (!id) return { ok: false, error: "Thread id is required" };
    const showRes = await runCli(["thread", "show", id, "--json"]);
    if (!showRes.ok) return showRes;
    const parsed = parseJsonSafe(showRes.value) as Record<string, unknown> | null;
    const thread =
      parsed?.thread && typeof parsed.thread === "object"
        ? (parsed.thread as Record<string, unknown>)
        : parsed;
    const status = mapCloudroomStatus(thread?.status);

    let report: string | null = null;
    const outRes = await runCli(["thread", "output", id]);
    if (outRes.ok && outRes.value.trim()) {
      report = outRes.value.trim().slice(0, 6000);
    }
    return {
      ok: true,
      value: { status, report },
    };
  },
};
