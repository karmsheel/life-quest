import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { toolAllowed, type ConnectedGrant } from "@lifequest/vault-core";

/**
 * Agent-initiated chat archiving (`archive_chat`), end to end through the real
 * Electron main process, local MCP door, Pi companion, vault, and renderer.
 *
 * Run via:
 *   /root/.local/bin/lifequest-e2e <checkout> tests/agent-archive-chat-e2e.test.ts
 *
 * Artifacts:
 *   e2e/artifacts/agent-archive-chat.json
 *   e2e/artifacts/agent-archive-chat.png
 */
const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DRIVER = path.join(desktopRoot, "e2e/agent-archive-chat.electron.mjs");
const REPORT = path.join(desktopRoot, "e2e/artifacts/agent-archive-chat.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/agent-archive-chat.png");
const DEV_PORT = 5173;

function portListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

function runElectronDriver(): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      DISPLAY: process.env.DISPLAY || ":99",
    };
    execFile(
      electron,
      ["--no-sandbox", "--disable-gpu", DRIVER],
      { cwd: desktopRoot, env, timeout: 120_000, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as { code?: unknown }).code === "number"
            ? ((error as { code: number }).code)
            : error
              ? 1
              : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

describe("agent archive_chat", () => {
  it("refuses connected agents at the grant policy layer", () => {
    const fullGrant: ConnectedGrant = {
      agentId: "ext-agent-1",
      name: "External Agent",
      access: "write",
      domainSlugs: ["life", "financial"],
      schedule: true,
    };
    assert.equal(toolAllowed("archive_chat", fullGrant), "FORBIDDEN");
  });

  it("archives the active chat, closes its tab, completes linked tasks, and refuses pinned chats", async (t) => {
    if (!(await portListening(DEV_PORT))) {
      t.skip(`Vite dev server is not listening on ${DEV_PORT}; run via lifequest-e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });

    const run = await runElectronDriver();
    assert.ok(
      fs.existsSync(REPORT),
      `driver did not write ${REPORT} (exit ${run.code})\nstderr:\n${run.stderr}`,
    );
    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      ok: boolean;
      error?: string;
      checks?: Array<{ label: string; pass: boolean; detail: string | null }>;
    };

    const failed = (report.checks ?? []).filter((c) => !c.pass);
    assert.equal(
      run.code,
      0,
      `driver exited ${run.code}; failed checks: ${JSON.stringify(failed, null, 2)}\nerror: ${report.error ?? "none"}\nstderr:\n${run.stderr}`,
    );
    assert.equal(report.ok, true, `report not ok: ${JSON.stringify(failed, null, 2)}`);
    assert.ok(fs.existsSync(SHOT), `screenshot missing at ${SHOT}`);
    assert.ok(fs.statSync(SHOT).size > 10 * 1024, "screenshot too small");
  });
});
