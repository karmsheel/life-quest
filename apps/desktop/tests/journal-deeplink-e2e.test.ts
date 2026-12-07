/**
 * A `?date=` address, end to end: the journal harness page
 * (`e2e/journal-deeplink.html`) driven by `journal-deeplink.electron.mjs`.
 *
 * The rig writes `e2e/artifacts/journal-deeplink.{json,png}`; the assertions
 * restate the contract. An empty journal for today would fail the prose check,
 * and a page that ignored the address would fail on the date.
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
const REPORT = path.join(desktopRoot, "e2e/artifacts/journal-deeplink.json");
let driverTail = "";

type Report = {
  pass: boolean;
  failures: string[];
  sample: { date: string | null; heading: string | null; editor: string | null; reads: string[] };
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
      [path.join(desktopRoot, "e2e/journal-deeplink.electron.mjs")],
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

describe("journal deep link", () => {
  it("opens the day named by ?date=", async (t) => {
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
    assert.equal(report.sample.date, "2026-12-03");
    assert.match(report.sample.heading ?? "", /3 Dec/);
    assert.match(report.sample.editor ?? "", /Walked at lunch/);
    assert.ok(report.sample.reads.every((date) => date === "2026-12-03"));
    assert.equal(fs.existsSync(report.shot), true, "the rig wrote no screenshot");
  });
});
