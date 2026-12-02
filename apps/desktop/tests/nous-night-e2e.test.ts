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
const REPORT = path.join(desktopRoot, "e2e/artifacts/nous-night.json");

type NousNightState = {
  skin: string | null;
  theme: string | null;
  background: string;
  card: string;
  canvasBase: string;
  titlebar: string;
  sheetFill: string | null;
  bodyFill: string | null;
  cardFill: string | null;
  pagePresent: boolean;
  cardPresent: boolean;
  chatPresent: boolean;
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: { label: string; pass: boolean; detail: string | null }[];
  state: NousNightState | null;
  expected: { background: string; card: string; canvasBase: string; titlebar: string };
  luminance: { page: number; mat: number; titlebar: number; card: number } | null;
  screenshots: string[];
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

const PAGE_URL = `http://127.0.0.1:${DEV_PORT}/e2e/dashboard-chatbar.html?skin=nous`;

/** Let Vite transform the page before Electron asks for it; a cold worktree's
 *  first request can take longer than a hidden window's load watchdog. */
async function warmPage(timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(PAGE_URL);
      if (response.ok) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`the harness page never served: ${last}`);
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/nous-night.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
      (error, _stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        if (error) console.error(`driver stderr:\n${stderr}`);
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("Nous night reads as dark as Forge", () => {
  it("puts the darkest ink on the page and steps the cards up from it", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    await warmPage();
    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;

    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);
    assert.ok(report.state, "the report carries no measured state");

    const state = report.state;

    // —— 1. The window is the real Dashboard in Nous at night.
    assert.equal(state.skin, "nous");
    assert.equal(state.theme, "dark");
    assert.equal(state.pagePresent, true, "the Dashboard board did not render");
    assert.equal(state.cardPresent, true, "no real Dashboard card was on screen");
    assert.equal(state.chatPresent, true, "the dock did not render");
    assert.equal(state.sheetFill, "rgb(1, 4, 9)", `sheet fill is ${state.sheetFill}`);
    assert.equal(state.bodyFill, "rgb(5, 9, 14)", `body fill is ${state.bodyFill}`);
    assert.equal(state.cardFill, "rgb(13, 17, 23)", `card fill is ${state.cardFill}`);

    // —— 2. The page is GitHub's darkest ink, the card its canvas default, and
    //       the mat the documented blend between them.
    assert.equal(state.background, "#010409");
    assert.equal(state.card, "#0d1117");
    assert.equal(state.canvasBase, "#05090e");

    // —— 3. The ladder in luminance, not just in tokens: page < titlebar < mat
    //       < card, the direction every first-party night palette runs.
    assert.ok(report.luminance, "the report carries no luminance");
    const { page, mat, titlebar, card } = report.luminance;
    assert.ok(page < titlebar, `page ${page} is not darker than titlebar ${titlebar}`);
    assert.ok(titlebar < mat, `titlebar ${titlebar} is not darker than mat ${mat}`);
    assert.ok(mat < card, `mat ${mat} is not darker than card ${card}`);

    for (const file of report.screenshots) {
      assert.equal(
        fs.existsSync(path.join(desktopRoot, "e2e/artifacts", file)),
        true,
        `driver wrote no screenshot ${file}`,
      );
    }
  });
});
