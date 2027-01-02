import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);
const REPORT = path.join(desktopRoot, "e2e/artifacts/act-wing-redesign.json");
const SHOTS = [
  path.join(desktopRoot, "e2e/artifacts/act-wing-daily-schedule.png"),
  path.join(desktopRoot, "e2e/artifacts/act-wing-projects.png"),
  path.join(desktopRoot, "e2e/artifacts/act-wing-tasks-triage.png"),
  path.join(desktopRoot, "e2e/artifacts/act-wing-tasks-ledger.png"),
  path.join(desktopRoot, "e2e/artifacts/act-wing-lifemap-calendars.png"),
];

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
  });
}

describe("Act Wing redesign + Life Map connected calendars (Electron rig)", () => {
  it("renders Daily Schedule A, Projects B+Briefs, Task Manager C+Ledger, and Life Map calendars", async (t) => {
    if (!(await portOpen(DEV_PORT))) {
      t.skip(`Dev server not listening on 127.0.0.1:${DEV_PORT}; run via /root/.local/bin/lifequest-e2e`);
      return;
    }

    const driver = path.join(desktopRoot, "e2e/act-wing-redesign.electron.mjs");
    await new Promise<void>((resolve, reject) => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      execFile(
        electron,
        [driver],
        { cwd: desktopRoot, env, timeout: 90_000 },
        (err, _stdout, stderr) => {
          if (err) reject(new Error(`${err.message}\n${stderr}`));
          else resolve();
        },
      );
    });

    assert.ok(fs.existsSync(REPORT), `Missing report artifact: ${REPORT}`);
    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      pass: boolean;
      checks: Array<{ name: string; pass: boolean; detail: unknown }>;
    };
    const failed = report.checks.filter((c) => !c.pass);
    assert.equal(
      report.pass,
      true,
      `Failed checks: ${JSON.stringify(failed, null, 2)}`,
    );

    for (const shot of SHOTS) {
      assert.ok(fs.existsSync(shot) && fs.statSync(shot).size > 5_000, `Missing screenshot: ${shot}`);
    }
  });
});
