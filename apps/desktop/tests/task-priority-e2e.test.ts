import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);
const REPORT = path.join(desktopRoot, "e2e/artifacts/task-priority.json");
const SHOTS = [
  path.join(desktopRoot, "e2e/artifacts/task-priority.png"),
  path.join(desktopRoot, "e2e/artifacts/task-priority-day.png"),
  path.join(desktopRoot, "e2e/artifacts/task-priority-dashboard.png"),
];

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    scenarios: { name: string; pass: boolean; detail: string | null }[];
    consoleErrors: string[];
  };
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/task-priority.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 120_000,
        stdio: "inherit",
        env: {
          ...process.env,
          LIFEQUEST_E2E_URL: `http://127.0.0.1:${DEV_PORT}/e2e/task-priority.html`,
        },
      },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("Task priority, urgency & mindshare e2e", () => {
  it("renders priority, derived urgency, soft inheritance, mentions, and Backlog sorting", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`lifequest-e2e\` to execute this rig`,
      );
      return;
    }

    const code = await runDriver();
    assert.equal(code, 0, "task-priority driver failed");
    assert.ok(fs.existsSync(REPORT), `missing report at ${REPORT}`);

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(
      report.pass,
      true,
      `task-priority failed: ${report.failures.join("; ")}`,
    );
    assert.deepEqual(report.failures, []);
    for (const scenario of report.checks.scenarios) {
      assert.equal(scenario.pass, true, `${scenario.name}: ${scenario.detail}`);
    }
    for (const shot of SHOTS) {
      assert.ok(fs.existsSync(shot), `missing screenshot artifact ${shot}`);
      assert.ok(fs.statSync(shot).size > 2_000, `empty screenshot ${shot}`);
    }
  });
});
