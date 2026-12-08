/**
 * A scheduled automation that finds nothing, end to end: the automations
 * harness page (`e2e/automation.{html,tsx}?quiet=1`) driven by
 * `quiet-automation.electron.mjs`.
 *
 * The rig writes `e2e/artifacts/quiet-automation.{json,png}`; the assertions
 * below restate the contract from that JSON, so a driver that reports `pass`
 * for a chat that was never archived still fails the suite. The claim is
 * LQ-UX-04: a loop reports only when something changed, and the shelf still
 * shows that it ran.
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
const REPORT = path.join(desktopRoot, "e2e/artifacts/quiet-automation.json");
let driverTail = "";

type MarkCall = { id: string; patch: { status?: string; sessionId?: string } };
type PatchCall = { id: string; patch: { archived?: boolean } };
type ChatCall = {
  sessionId: string;
  input: string;
  instructionsContext: { automationContext?: string };
};

type Report = {
  pass: boolean;
  failures: string[];
  atRest: {
    row: { name: string | null; meta: string | null } | null;
    markCalls: MarkCall[];
    patches: PatchCall[];
    sessions: { id: string; title: string }[];
    chatCalls: ChatCall[];
  };
  prompt: string | null;
  contextTail: string;
  shot: string;
};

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
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/quiet-automation.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 240_000,
        env: {
          ...process.env,
          LIFEQUEST_E2E_URL:
            "http://127.0.0.1:5173/e2e/automation.html?quiet=1",
        },
      },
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

describe("quiet automation run", () => {
  it("archives the chat when a scheduled run has nothing to report", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(
      fs.existsSync(REPORT),
      true,
      `driver wrote no report artifact${driverTail ? ` — ${driverTail}` : ""}`,
    );

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    const { atRest } = report;

    // ── one due run, its own prompt, no leaked instruction ─────────────────
    assert.equal(atRest.sessions.length, 1, "the due job did not run exactly once");
    const chat = atRest.chatCalls.find((call) => call.input.startsWith("Sweep"));
    assert.ok(chat, "the scheduled job sent no prompt");
    assert.match(chat!.input, /^Sweep \d{1,2} \w{3} \d{4} and name the three things/);
    assert.doesNotMatch(chat!.input, /lifequest-nothing-to-report/);
    assert.match(
      chat!.instructionsContext.automationContext ?? "",
      /lifequest-nothing-to-report/,
    );

    // ── quiet, archived, and visible in the shelf's own line ───────────────
    const mark = atRest.markCalls.find((call) => call.id === "scheduled-sweep");
    assert.equal(mark?.patch.status, "quiet");
    assert.equal(typeof mark?.patch.sessionId, "string");
    const patch = atRest.patches.find(
      (call) => call.id === mark?.patch.sessionId,
    );
    assert.equal(patch?.patch.archived, true, "the quiet chat was not archived");
    assert.match(atRest.row?.meta ?? "", /Last run .* · Nothing to report/);

    assert.equal(fs.existsSync(report.shot), true, "the rig wrote no screenshot");
  });
});
