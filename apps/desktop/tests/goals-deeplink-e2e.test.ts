/**
 * A `?goal=` address, end to end: the goals harness page
 * (`e2e/goals-deeplink.html`) driven by `goals-deeplink.electron.mjs`.
 *
 * The rig writes `e2e/artifacts/goals-deeplink.{json,png}`; the assertions
 * restate the contract. The fixture lists another goal first, so a page that
 * ignored the address would open the wrong record.
 */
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
const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/goals-deeplink.json");
let driverTail = "";

type Report = {
  pass: boolean;
  failures: string[];
  sample: { composerName: string | null; selectedRow: string | null; rows: string[] };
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
      [path.join(desktopRoot, "e2e/goals-deeplink.electron.mjs")],
      { cwd: desktopRoot, timeout: 240_000, env: { ...process.env } },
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

describe("goals deep link", () => {
  it("opens the goal named by ?goal=", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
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
    assert.equal(report.sample.composerName, "Ship Atlas this quarter");
    assert.equal(report.sample.selectedRow, "Ship Atlas this quarter");
    assert.ok(report.sample.rows.includes("Read four books"));
    assert.equal(fs.existsSync(report.shot), true, "the rig wrote no screenshot");
  });
});
