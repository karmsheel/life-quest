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
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const rig = path.join(desktopRoot, "e2e/extensions-catalog.electron.mjs");
const REPORT = path.join(desktopRoot, "e2e/artifacts/extensions-catalog.json");

type Check = { label: string; pass: boolean; detail: unknown };
type Report = {
  ranAt: string;
  pass: boolean;
  checks: Check[];
  failures: string[];
  artifacts: {
    homeCard: string;
    updateAvailable: string;
    autoUpdated: string;
  };
};

async function devServerUp(): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const listening = await new Promise<boolean>((resolve) => {
      const done = (up: boolean) => {
        socket.destroy();
        resolve(up);
      };
      socket.on("connect", () => done(true));
      socket.on("error", () => done(false));
    });
    if (listening) {
      try {
        const response = await fetch(`http://127.0.0.1:${DEV_PORT}/`);
        if (response.ok) return true;
      } catch {
        /* still starting */
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

function runRig(world: string): Promise<{ code: number; report: Report | null; stderr: string }> {
  fs.rmSync(REPORT, { force: true });
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [rig],
      {
        cwd: desktopRoot,
        timeout: 180_000,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: undefined,
          LQ_EXT_WORLD: world,
        } as NodeJS.ProcessEnv,
      },
      (error, _stdout, stderr) => {
        const code = error && typeof error.code === "number" ? error.code : 0;
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        const report = fs.existsSync(REPORT)
          ? (JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report)
          : null;
        resolve({ code, report, stderr });
      },
    );
  });
}

describe("extensions catalog and sandboxed dashboard cards", () => {
  it("installs into vault, sandboxes cards, respects per-item auto-update default, and rolls back cleanly", async (t) => {
    if (!(await devServerUp())) {
      t.skip("dev server not up — run through lifequest-e2e");
      return;
    }

    const world = fs.mkdtempSync(path.join(os.tmpdir(), "lq-ext-e2e-"));
    try {
      const { code, report, stderr } = await runRig(world);
      assert.ok(report, `rig produced no report (exit ${code}): ${stderr}`);
      assert.equal(code, 0, `rig failed: ${report.failures.join("; ")}\n${stderr}`);
      assert.equal(report.pass, true, `checks failed: ${report.failures.join("; ")}`);
      assert.ok(fs.existsSync(report.artifacts.homeCard), "home card screenshot missing");
      assert.ok(
        fs.existsSync(report.artifacts.updateAvailable),
        "update-available screenshot missing",
      );
      assert.ok(fs.existsSync(report.artifacts.autoUpdated), "auto-updated screenshot missing");
    } finally {
      fs.rmSync(world, { recursive: true, force: true });
    }
  });
});
