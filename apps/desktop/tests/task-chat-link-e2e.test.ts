import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  applyMapCommand,
  commandForTool,
  createVault,
  loadMapState,
} from "@lifequest/vault-core";
import { buildInstructions } from "../electron/companion-client.ts";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);
const REPORT = path.join(desktopRoot, "e2e/artifacts/task-chat-link.json");
const BOARD_SHOT = path.join(desktopRoot, "e2e/artifacts/task-chat-link-board.png");
const DASH_SHOT = path.join(desktopRoot, "e2e/artifacts/task-chat-link-dashboard.png");

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

function runElectronDriver(
  script: string,
  env: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      ["--no-sandbox", script],
      { env, timeout: 120_000 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`${err.message}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

describe("Task ↔ Chat links — real vault & instructions engine", () => {
  it("persists many-to-many chatIds, moves to In-progress on link, completes on last-chat archive, and unlinks on delete", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "lq-task-chat-link-"));
    try {
      const createdVault = await createVault(tmp, "Task Chat Link Proof");
      assert.equal(createdVault.ok, true);

      // 1. Create an open task in Today.
      const createCmd = commandForTool("create_task", {
        title: "NVIDIA application",
        column: "today",
      });
      assert.ok(createCmd);
      const created = await applyMapCommand(tmp, createCmd, "user");
      assert.equal(created.ok, true);
      const nvidiaId = created.value.tasks[0]?.id;
      assert.ok(nvidiaId);

      // 2. Link chat-1 via MCP tool -> moves to in-progress and stores chatIds.
      const link1 = commandForTool("link_task_chat", {
        taskId: nvidiaId,
        chatId: "chat-1",
      });
      assert.ok(link1);
      const afterLink1 = await applyMapCommand(tmp, link1, "agent");
      assert.equal(afterLink1.ok, true);
      assert.equal(afterLink1.value.tasks[0]?.column, "in-progress");
      assert.deepEqual(afterLink1.value.tasks[0]?.links.chatIds, ["chat-1"]);

      // 3. Link chat-2 -> many-to-many order preserved on disk.
      const link2 = commandForTool("link_task_chat", {
        taskId: nvidiaId,
        chatId: "chat-2",
      });
      assert.ok(link2);
      const afterLink2 = await applyMapCommand(tmp, link2, "agent");
      assert.equal(afterLink2.ok, true);
      const reloaded = await loadMapState(tmp);
      assert.equal(reloaded.ok, true);
      assert.deepEqual(reloaded.value.tasks[0]?.links.chatIds, ["chat-1", "chat-2"]);

      // 4. Archive chat-1 while chat-2 is still active -> stays in-progress.
      const arch1 = await applyMapCommand(
        tmp,
        {
          type: "completeTasksForArchivedChat",
          chatId: "chat-1",
          activeChatIds: ["chat-2"],
        },
        "user",
      );
      assert.equal(arch1.ok, true);
      assert.equal(arch1.value.tasks[0]?.column, "in-progress");

      // 5. Archive chat-2 (no other active chat) -> moves to done, keeps history.
      const arch2 = await applyMapCommand(
        tmp,
        {
          type: "completeTasksForArchivedChat",
          chatId: "chat-2",
          activeChatIds: [],
        },
        "user",
      );
      assert.equal(arch2.ok, true);
      assert.equal(arch2.value.tasks[0]?.column, "done");
      assert.deepEqual(arch2.value.tasks[0]?.links.chatIds, ["chat-1", "chat-2"]);

      // 6. Explicit agent creation with chatIds + delete chat -> unlinks WITHOUT done.
      const directCreate = commandForTool("create_task", {
        title: "Cover letter",
        column: "in-progress",
        links: { chatIds: ["chat-3"] },
      });
      assert.ok(directCreate);
      const afterDirect = await applyMapCommand(tmp, directCreate, "agent");
      assert.equal(afterDirect.ok, true);
      const cover = afterDirect.value.tasks.find((t) => t.title === "Cover letter");
      assert.ok(cover);
      assert.deepEqual(cover.links.chatIds, ["chat-3"]);

      const afterDelete = await applyMapCommand(
        tmp,
        { type: "unlinkTaskChat", chatId: "chat-3" },
        "user",
      );
      assert.equal(afterDelete.ok, true);
      const coverAfterDelete = afterDelete.value.tasks.find((t) => t.id === cover.id);
      assert.equal(coverAfterDelete?.column, "in-progress");
      assert.equal(coverAfterDelete?.links.chatIds, undefined);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  it("injects chat id, linked tasks, and open tasks into ordinary turns, and omits them for reviews and automations", () => {
    const ordinary = buildInstructions(
      {
        domainName: "Career",
        domainSlug: "career",
        aboutMe: "",
        locked: false,
        vaultOpen: true,
        chatSessionId: "chat-abc",
        linkedTasks: [{ id: "t-1", title: "NVIDIA application", column: "in-progress" }],
        openTasks: [{ id: "t-2", title: "Update resume", column: "today", domainSlug: "career" }],
      },
      "pi",
    );
    assert.ok(ordinary.includes("Current chat id: chat-abc"));
    assert.ok(ordinary.includes("NVIDIA application"));
    assert.ok(ordinary.includes("Update resume"));
    assert.ok(ordinary.includes("lifequest-task-link"));
    assert.ok(ordinary.includes("link_task_chat"));

    const reviewTurn = buildInstructions(
      {
        domainName: "Life",
        domainSlug: null,
        aboutMe: "",
        locked: false,
        vaultOpen: true,
        chatSessionId: "chat-review",
        reviewContext: "Weekly review pack",
      },
      "pi",
    );
    assert.equal(reviewTurn.includes("lifequest-task-link"), false);

    const automationTurn = buildInstructions(
      {
        domainName: "Life",
        domainSlug: null,
        aboutMe: "",
        locked: false,
        vaultOpen: true,
        chatSessionId: "chat-auto",
        automationContext: "Scheduled morning sweep",
      },
      "pi",
    );
    assert.equal(automationTurn.includes("lifequest-task-link"), false);
  });
});

describe("Task ↔ Chat links — shipped UI rig (ActPage, TodayWeekCard, ChatPanel)", () => {
  it("proves inline proposals, linked pills, Kanban/Dashboard resume, archive-to-done, and delete-to-unlink", async (t) => {
    if (!(await portOpen(DEV_PORT))) {
      t.skip(`Vite dev server is not listening on 127.0.0.1:${DEV_PORT}`);
      return;
    }

    const script = path.join(desktopRoot, "e2e/task-chat-link.electron.mjs");
    await runElectronDriver(script, {
      ...process.env,
      DISPLAY: process.env.DISPLAY || ":99",
      LIFEQUEST_E2E_URL: `http://127.0.0.1:${DEV_PORT}/e2e/task-chat-link.html`,
    });

    assert.ok(fs.existsSync(REPORT), `missing report ${REPORT}`);
    assert.ok(fs.existsSync(BOARD_SHOT), `missing board screenshot ${BOARD_SHOT}`);
    assert.ok(fs.existsSync(DASH_SHOT), `missing dashboard screenshot ${DASH_SHOT}`);

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      ok: boolean;
      failures: string[];
      checks: Record<string, { passed: boolean; detail: string }>;
    };
    assert.deepEqual(report.failures, [], `rig failures: ${report.failures.join("; ")}`);
    assert.equal(report.ok, true);

    for (const key of [
      "inline-proposal-render",
      "proposals-link-create-dismiss",
      "kanban-resume-chat",
      "dashboard-in-progress-and-resume",
      "archive-respects-many-to-many",
      "archive-last-chat-marks-done",
      "delete-unlinks-without-done",
    ]) {
      assert.equal(
        report.checks[key]?.passed,
        true,
        `expected ${key} to pass (${report.checks[key]?.detail})`,
      );
    }
  });
});
