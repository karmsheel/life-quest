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
const REPORT = path.join(desktopRoot, "e2e/artifacts/theme-palette.json");
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");

/** The exact palette this branch ships. The driver measures the same set; this
 *  copy is the test's independent expectation, so a driver edit cannot quietly
 *  move the goalposts. */
const EXPECTED: Record<string, Record<string, string>> = {
  "forge-night": {
    "--background": "#0a0a0b",
    "--canvas-base": "#101012",
    "--card": "#141416",
    "--popover": "#1b1b1e",
    "--border": "#36353a",
    "--primary": "#ffa45c",
    "--primary-foreground": "#241307",
    "--secondary": "#33200f",
    "--secondary-foreground": "#ffc78e",
    "--muted-surface": "#101012",
    "--composer-bg": "#2a160a",
  },
  "forge-day": {
    "--background": "#fbfaf8",
    "--canvas-base": "#f0ede7",
    "--border": "#d8d0c6",
    "--primary": "#b4471f",
    "--primary-foreground": "#ffffff",
    "--secondary": "#fbe7d9",
    "--muted-surface": "#f2f0ec",
    "--composer-bg": "#ffffff",
  },
  "nous-day": {
    "--background": "#ffffff",
    "--canvas-base": "#eaedf2",
    "--border": "#c9d1d9",
    "--primary": "#0053fd",
    "--primary-foreground": "#ffffff",
    "--secondary": "#deeaff",
    "--muted-surface": "#edf0f4",
    "--muted-foreground": "#5f6771",
    "--composer-bg": "#dae7fd",
  },
};

type State = {
  key: string;
  skin: string;
  mode: string;
  appliedSkin: string | null;
  appliedTheme: string | null;
  tokens: Record<string, string>;
  luminance: Record<string, number>;
  contrast: Record<string, number | null>;
  screenshot: string;
  bytes: number;
  sha256: string;
};

type Report = {
  pass: boolean;
  failures: string[];
  states: Record<string, State>;
  checks: {
    nightLadder?: { page: number; mat: number; card: number; popover: number };
    forgeDayLadder?: { page: number; mat: number; titlebar: number; card: number };
    nousDayLadder?: { page: number; mat: number; titlebar: number; card: number };
    dayDepth?: {
      forgeMat: number;
      nousMat: number;
      matDelta: number;
      forgeMuted: number;
      nousMuted: number;
      mutedDelta: number;
      forgeHairline: number;
      nousHairline: number;
      hairlineDelta: number;
    };
  };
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

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/theme-palette.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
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

describe("shipped theme palettes", () => {
  it("paints Forge night/day and the re-seated Nous day at the intended depths", async (t) => {
    if (!(await devServerUp())) {
      t.skip("dev server not listening on 5173 — run through lifequest-e2e");
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    // — 1. The exact palette, measured off the rendered window.
    for (const [key, expected] of Object.entries(EXPECTED)) {
      const state = report.states[key];
      assert.ok(state, `the report carries no "${key}" state`);
      assert.equal(state.appliedSkin, state.skin, `${key}: the skin did not reach the window`);
      assert.equal(state.appliedTheme, state.mode, `${key}: the mode did not reach the window`);
      for (const [token, value] of Object.entries(expected)) {
        assert.equal(state.tokens[token], value, `${key}: ${token}`);
      }
    }

    // — 2. The ember is the primary in night, and the text on it is the coal.
    assert.equal(report.states["forge-night"]!.tokens["--primary"], "#ffa45c");
    assert.equal(report.states["forge-night"]!.tokens["--primary-foreground"], "#241307");

    // — 3. The night ladder runs page < mat < card < popover.
    const night = report.checks.nightLadder!;
    assert.ok(night.page < night.mat, "night: the mat is not above the page");
    assert.ok(night.mat < night.card, "night: the cards are not above the mat");
    assert.ok(night.card < night.popover, "night: the popover is not above the cards");

    // — 4. Both day palettes sink the mat below the sheet and keep the
    //      titlebar on the mat.
    for (const key of ["forgeDayLadder", "nousDayLadder"] as const) {
      const day = report.checks[key]!;
      assert.ok(day.mat < day.page, `${key}: the mat is not below the sheet`);
      assert.ok(day.mat < day.card, `${key}: the mat is not below the cards`);
      assert.equal(day.titlebar, day.mat, `${key}: the titlebar left the mat`);
    }

    // — 5. Nous day sits in Forge day's depth band (not its hue).
    const depth = report.checks.dayDepth!;
    assert.ok(depth.matDelta <= 0.01, `mat depth delta ${depth.matDelta}`);
    assert.ok(depth.mutedDelta <= 0.01, `quiet-fill depth delta ${depth.mutedDelta}`);
    assert.ok(depth.hairlineDelta <= 0.1, `hairline contrast delta ${depth.hairlineDelta}`);

    // — 6. Every measured text pair clears AA.
    for (const state of Object.values(report.states)) {
      for (const [pair, ratio] of Object.entries(state.contrast)) {
        assert.ok(
          ratio !== null && ratio >= 4.5,
          `${state.key}: ${pair} is ${ratio}:1, below AA`,
        );
      }
    }

    // — 7. Each palette has a real, distinct picture.
    assert.equal(report.screenshots.length, 3);
    assert.equal(new Set(Object.values(report.states).map((state) => state.sha256)).size, 3);
    for (const name of report.screenshots) {
      const file = path.join(ARTIFACTS, name);
      assert.equal(fs.existsSync(file), true, `missing ${name}`);
      assert.ok(fs.statSync(file).size > 20_000, `${name} is blank`);
    }
  });
});
