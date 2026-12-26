import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const repoRoot = path.resolve(desktopRoot, "..", "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const rig = path.join(desktopRoot, "e2e/area-lens-modes.electron.mjs");
const REPORT = path.join(repoRoot, ".scratch/area-lens-modes/report.json");

type Report = {
  ranAt: string;
  pass: boolean;
  failures: string[];
  checks: Array<{ label: string; pass: boolean; detail: string | null }>;
  artifacts?: {
    stackTopLeft: string;
    stackBottomRight: string;
    dropdown: string;
    coloredIcons: string;
  };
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

function runRig(world: string): Promise<{ code: number; report: Report | null }> {
  fs.rmSync(REPORT, { force: true });
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [rig],
      {
        cwd: desktopRoot,
        timeout: 180_000,
        env: { ...process.env, LQ_AREA_LENS_WORLD: world },
      },
      (error) => {
        const report = fs.existsSync(REPORT)
          ? (JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report)
          : null;
        if (error && typeof error.code !== "number" && !report) {
          reject(error);
          return;
        }
        resolve({
          code: error && typeof error.code === "number" ? error.code : 0,
          report,
        });
      },
    );
  });
}

describe("area lens modes, locations, area marks, and customizable icons (e2e)", () => {
  it("verifies top-left stack, 6 locations, mutually exclusive dots/icons/colored icons, dropdown, and persistence", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run via lifequest-e2e`,
      );
      return;
    }

    const world = fs.mkdtempSync(path.join(os.tmpdir(), "lq-area-lens-"));
    try {
      const { code, report } = await runRig(world);
      assert.ok(report, "driver wrote no report artifact");
      assert.deepEqual(report.failures, []);
      assert.equal(code, 0, "driver exited non-zero");
      assert.equal(report.pass, true);
      assert.ok(report.artifacts);
      assert.equal(fs.existsSync(report.artifacts.stackTopLeft), true);
      assert.equal(fs.existsSync(report.artifacts.stackBottomRight), true);
      assert.equal(fs.existsSync(report.artifacts.dropdown), true);
      assert.equal(fs.existsSync(report.artifacts.coloredIcons), true);
    } finally {
      fs.rmSync(world, { recursive: true, force: true });
    }
  });
});
