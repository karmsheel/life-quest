import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * A gateway that stops answering, end to end, against the real companion module.
 *
 * `e2e/gateway-silent.electron.mjs` runs inside Electron, imports the ship code
 * (`electron/companion.ts`, bundled the way the app bundles it), attaches to a
 * loopback port it has already closed, and calls a real endpoint. This file only
 * decides whether the artifact says what the fix claims: that the module moved
 * itself out of `ready` AND told the listener the renderer subscribes through.
 *
 * WHY THIS RIG EXISTS
 *
 * `noteGatewaySilent` drops a host that did not answer, so the next ensure
 * re-probes. It used to assign `current` directly instead of calling `publish`,
 * so the status changed only inside main: every window — the chat rail, Settings
 * — kept drawing "Ready" for a gateway that had already gone. The operator's
 * first sign of trouble was a chat that failed; the status bar agreed with
 * nothing.
 *
 * The fix is one call, and the rig is written to fail without it: before the
 * fix the event list is empty even though the status has moved.
 *
 * THE WAYS THIS COULD FAIL, WRITTEN DOWN BEFORE THE CODE
 *
 *  1. THE RUN NEVER TAKES THE TRANSPORT PATH. "Disconnected" would then be true
 *     of a status this rig set itself, and the event would prove nothing. The
 *     artifact must carry the app's own "not answering" sentence from a call
 *     against a port this run closed, so the path is named, not assumed.
 *  2. THE MODULE STARTS DISCONNECTED. Then `after` passes for the wrong reason;
 *     `before` must read back `ready` from the module after the attach.
 *  3. THE EVENT COMES FROM SOMEWHERE ELSE. The listener is registered through
 *     `onCompanionStatusChanged` — the function main forwards to the renderer —
 *     and the artifact records the ordered list it saw.
 *  4. THE ARTIFACT IS STALE. It is removed before the run, and its mtime must be
 *     after the run started, so a green file from an earlier run cannot be read
 *     as this one's.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DRIVER = path.join(desktopRoot, "e2e/gateway-silent.electron.mjs");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/gateway-silent.json");
const require = createRequire(import.meta.url);

type Check = { name: string; pass: boolean; detail: string };
type Report = {
  pass: boolean;
  port: number;
  before: string;
  after: string;
  events: string[];
  error: string;
  checks: Check[];
  generatedAt: string;
};

function runDriver(): Promise<{ code: number; stdout: string; stderr: string }> {
  const electron = require("electron") as unknown as string;
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    execFile(
      electron,
      [DRIVER],
      { cwd: desktopRoot, timeout: 120_000, env, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve({ code: error ? (error.code as number) : 0, stdout, stderr });
      },
    );
  });
}

describe("gateway silent e2e", () => {
  it("tells the renderer the gateway stopped answering, not just itself", async () => {
    fs.rmSync(ARTIFACT, { force: true });
    const startedAt = Date.now();
    const run = await runDriver();

    assert.equal(fs.existsSync(ARTIFACT), true, `the driver wrote no artifact: ${run.stderr.slice(-2000)}`);
    assert.ok(
      fs.statSync(ARTIFACT).mtimeMs >= startedAt,
      "the artifact predates this run, so it is not this run's verdict",
    );
    const report = JSON.parse(fs.readFileSync(ARTIFACT, "utf8")) as Report;

    // ── the run was real ────────────────────────────────────────────────────
    assert.deepEqual(
      report.checks.filter((check) => !check.pass).map((check) => check.name),
      [],
      "the artifact carries a failing check",
    );
    assert.equal(report.pass, true, "the driver's own verdict failed");
    assert.equal(run.code, 0, `the driver exited ${run.code}`);
    assert.ok(report.port > 0, "the run never bound and closed its own loopback port");

    // ── the path that ran is the transport path ─────────────────────────────
    assert.equal(report.before, "ready", "the module was not in ready when the call was made");
    assert.match(
      report.error,
      /not answering/,
      `the call did not fall through to the app's "not answering" sentence: ${JSON.stringify(report.error)}`,
    );
    assert.equal(report.after, "disconnected", "the module kept a dead host as ready");

    // ── and the renderer was told ───────────────────────────────────────────
    //
    // This is the assertion that fails without the fix: `current` moved but no
    // listener heard it, so the screen kept saying Ready.
    assert.ok(
      report.events.includes("disconnected"),
      `no disconnected status reached onCompanionStatusChanged: ${JSON.stringify(report.events)}`,
    );
  });
});
