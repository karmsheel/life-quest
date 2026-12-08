/**
 * The command palette, end to end: the palette harness page
 * (`e2e/command-palette.html`) driven by `command-palette.electron.mjs`.
 *
 * The rig writes `e2e/artifacts/command-palette.{json,png}`; the assertions below
 * restate the contract from that JSON, so a driver that reports `pass` for an
 * Enter that went nowhere still fails the suite. The index behind the field is
 * proven separately, against a real vault, by `search-engine-e2e.test.ts`.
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
const REPORT = path.join(desktopRoot, "e2e/artifacts/command-palette.json");
let driverTail = "";

type Row = {
  kind: string | null;
  selected: boolean;
  kindLabel: string | null;
  title: string | null;
  area: string | null;
  detail: string | null;
};

type Report = {
  pass: boolean;
  failures: string[];
  atRest: {
    open: boolean;
    focused: boolean;
    calls: { query: string; refresh: boolean }[];
  };
  results: { rows: Row[]; calls: { query: string; refresh: boolean }[] };
  afterEnter: { route: string; open: boolean };
  empty: { rows: Row[] };
  afterClick: { route: string; open: boolean };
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
      [path.join(desktopRoot, "e2e/command-palette.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 240_000,
        env: { ...process.env },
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

describe("command palette", () => {
  it("opens on Mod+K, searches, and opens the picked record", async (t) => {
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

    // ── the field, the refresh and the results ─────────────────────────────
    assert.equal(report.atRest.open, true, "Mod+K did not open the palette");
    assert.equal(report.atRest.focused, true, "the field did not take focus");
    assert.deepEqual(report.atRest.calls[0], { query: "", refresh: true });
    assert.equal(report.results.rows.length, 3, "the atlas query did not find three");
    assert.ok(
      report.results.calls.some((call) => call.query === "atlas"),
      "the typed text never reached the bridge",
    );
    const [note, project, goal] = report.results.rows;
    assert.equal(note.kindLabel, "Note");
    assert.equal(note.area, "Business");
    assert.equal(project.kindLabel, "Project");
    assert.equal(project.detail, "Ship the Atlas migration");
    assert.equal(goal.title, "Ship Atlas this quarter");
    assert.equal(note.selected, true);
    assert.equal(project.selected, false);

    // ── the keyboard opens the second record; Escape goes nowhere ──────────
    assert.equal(report.afterEnter.route, "/projects/project-atlas");
    assert.equal(report.afterEnter.open, false, "Enter left the palette open");
    assert.equal(report.empty.rows.length, 0, "no-match still showed rows");

    // ── a click opens the note's own address ───────────────────────────────
    assert.equal(report.afterClick.route, "/documents?note=note-atlas");
    assert.equal(report.afterClick.open, false, "a pick left the palette open");

    assert.equal(
      fs.existsSync(path.join(desktopRoot, "e2e/artifacts/command-palette.png")),
      true,
      "the rig wrote no screenshot",
    );
  });
});
