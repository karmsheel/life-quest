/**
 * The session journal's per-chat "Needs you" state, end to end.
 *
 * The rig (`e2e/session-journal.electron.mjs`) drives the shared chat-panel
 * harness (`e2e/chat-panel.{html,tsx}?journal=turns&needsyou=1`) in a real
 * Electron window: the real ChatPanel, the real ChatsSidebar, the real
 * ChatSessionsProvider, the real CSS, and a stubbed bridge whose Decisions and
 * per-session pending index are mutable. This wrapper proves the rig ran on
 * this checkout and asserts the artifact it wrote.
 *
 * The claims this file exists to make:
 *  - A chat with a pending Decision says "Needs you" on the dock status line
 *    and on its rail row, including an inactive chat's row.
 *  - Approving the Decision from the turn card clears the active chat's mark
 *    live, while the other chat keeps its own pending mark.
 *  - Rejecting the Decision clears it the same way.
 *  - The captured PNG shows the shipped screen with Needs you visible.
 *
 * Needs the Vite dev server; the bench runner (`lifequest-e2e`) provides it.
 */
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

const DEV_PORT = 5173;
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const REPORT = path.join(ARTIFACTS, "session-journal.json");
const SHOTS = [
  "session-journal.png",
  "session-journal-refused.png",
  "session-journal-needs-you.png",
];

type RowState = {
  label: string;
  needsYou: string | null;
  pending: string | null;
  stateKind: string | null;
  stateText: string | null;
};

type NeedsState = {
  statusState: string | null;
  statusText: string | null;
  pendingAttr: string | null;
  verdictText: string | null;
  rows: RowState[];
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: { name: string; pass: boolean; detail?: string }[];
  screenshots: string[];
  needsYou: {
    before: NeedsState;
    approved: {
      result: { clicked: boolean; verdict: string | null };
      after: NeedsState;
    };
    rejected: {
      result: { clicked: boolean; verdict: string | null };
      after: NeedsState;
    };
  };
};

let driverTail = "";

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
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
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    env.ELECTRON_DISABLE_SANDBOX = env.ELECTRON_DISABLE_SANDBOX ?? "1";
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/session-journal.electron.mjs")],
      { cwd: desktopRoot, timeout: 240_000, env },
      (error, _stdout, stderr) => {
        driverTail = String(stderr ?? "").trim().split("\n").slice(-4).join(" | ");
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("session journal needs-you state", () => {
  it("marks pending Decisions per chat and clears them on approve and reject", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.mkdirSync(ARTIFACTS, { recursive: true });
    fs.rmSync(REPORT, { force: true });
    for (const name of SHOTS) fs.rmSync(path.join(ARTIFACTS, name), { force: true });

    const exitCode = await runDriver();
    assert.equal(
      fs.existsSync(REPORT),
      true,
      `driver wrote no report artifact${driverTail ? ` — ${driverTail}` : ""}`,
    );
    for (const name of SHOTS) {
      const shot = path.join(ARTIFACTS, name);
      assert.equal(fs.existsSync(shot), true, `the rig wrote no ${name}`);
      assert.ok(
        fs.statSync(shot).size > 20_000,
        `${name} is too small to be the shipped window: ${fs.statSync(shot).size} bytes`,
      );
    }

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    assert.equal(report.needsYou.before.statusState, "needs-you");
    assert.match(report.needsYou.before.statusText ?? "", /Needs you/);
    assert.equal(report.needsYou.before.verdictText, "Needs you");
    assert.equal(report.needsYou.before.pendingAttr, "1");

    const active = report.needsYou.before.rows.find((row) => row.label === "Harness");
    const inactive = report.needsYou.before.rows.find((row) => row.label === "Second chat");
    assert.ok(active, "the active chat row was not drawn");
    assert.equal(active.needsYou, "true", "the active chat row lacks data-needs-you");
    assert.equal(active.stateKind, "needs-you");
    assert.match(active.stateText ?? "", /Needs you/);
    assert.ok(inactive, "the inactive chat row was not drawn");
    assert.equal(inactive.needsYou, "true", "the inactive chat row lacks data-needs-you");
    assert.equal(inactive.stateKind, "needs-you");
    assert.match(inactive.stateText ?? "", /Needs you/);

    const approved = report.needsYou.approved;
    assert.equal(approved.result.clicked, true);
    assert.equal(approved.result.verdict, "Approved");
    assert.equal(approved.after.statusState, "ready");
    assert.equal(approved.after.verdictText, null);
    assert.equal(
      approved.after.rows.find((row) => row.label === "Harness")?.needsYou ?? null,
      null,
    );
    assert.equal(
      approved.after.rows.find((row) => row.label === "Second chat")?.needsYou,
      "true",
      "the other chat's pending mark was cleared with the active chat's",
    );

    const rejected = report.needsYou.rejected;
    assert.equal(rejected.result.verdict, "Rejected");
    assert.equal(rejected.after.statusState, "ready");
    assert.equal(rejected.after.verdictText, null);
    assert.equal(
      rejected.after.rows.find((row) => row.label === "Harness")?.needsYou ?? null,
      null,
    );

    assert.equal(report.screenshots.includes("session-journal-needs-you.png"), true);
  });
});
