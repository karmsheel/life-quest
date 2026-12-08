/**
 * A `?note=` address, end to end: the documents harness page
 * (`e2e/documents-deeplink.html`) driven by `documents-deeplink.electron.mjs`.
 *
 * The rig writes `e2e/artifacts/documents-deeplink.{json,png}`; these assertions
 * restate the contract, so a run that lands on a blank editor cannot pass. This
 * is the landing half of a palette result: the palette proves the address it
 * navigates to, and this proves the page opens that record.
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
const REPORT = path.join(desktopRoot, "e2e/artifacts/documents-deeplink.json");
let driverTail = "";

type Report = {
  pass: boolean;
  failures: string[];
  sample: { title: string | null; editor: string | null; calls: string[] };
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
      [path.join(desktopRoot, "e2e/documents-deeplink.electron.mjs")],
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

describe("documents deep link", () => {
  it("opens the note named by ?note=", async (t) => {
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
    assert.equal(report.sample.title, "Atlas migration notes");
    assert.match(report.sample.editor ?? "", /schema signed off/);
    assert.ok(report.sample.calls.includes("note-atlas"));
    assert.equal(fs.existsSync(report.shot), true, "the rig wrote no screenshot");
  });
});
