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
const REPORT = path.join(desktopRoot, "e2e/artifacts/pages-studio.json");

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
      [path.join(desktopRoot, "e2e/pages-studio.electron.mjs")],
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

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    parity: Record<string, { equal: boolean }>;
    areaSections: string[];
    names: string[];
    filters: boolean;
    pinnedStrip: boolean;
    viewModeToggle: boolean;
    created: string[];
    deleted: string[];
    baselineWidths: { pages: number; data: number };
  };
};

describe("pages catalog card board matches Databases", () => {
  it("renders Area-grouped page cards with parity, filters, pins, modal create, and delete", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    assert.equal(
      report.checks.baselineWidths.pages,
      report.checks.baselineWidths.data,
      "pages and databases were measured at different widths",
    );
    for (const [key, cell] of Object.entries(report.checks.parity)) {
      assert.equal(cell.equal, true, `pages ${key} does not match Databases`);
    }
    assert.deepEqual(report.checks.areaSections, ["financial", "health"]);
    assert.equal(report.checks.filters, true);
    assert.equal(report.checks.pinnedStrip, true);
    assert.equal(report.checks.viewModeToggle, true);
    assert.deepEqual(report.checks.created, ["pageCreate:health:Race plan"]);
    assert.deepEqual(report.checks.deleted, ["pageDelete:health:p-training"]);
  });
});
