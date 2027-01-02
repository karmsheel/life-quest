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
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const REPORT = path.join(ARTIFACTS, "layouts.json");
const REQUIRED_SHOTS = [
  "layouts.png",
  "layouts-zoom.png",
  "layouts-page-max-agent.png",
  "layouts-max-agent-page.png",
  "layouts-agent-page.png",
];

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
      [path.join(desktopRoot, "e2e/layouts.electron.mjs")],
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

describe("workspace layouts", () => {
  it("renders single-row 4-layout picker, side-by-side page/chat zoom, max-agent width, and draggable divider", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT}`);
      return;
    }

    const startedAt = Date.now();
    fs.rmSync(REPORT, { force: true });
    for (const name of REQUIRED_SHOTS) {
      fs.rmSync(path.join(ARTIFACTS, name), { force: true });
    }

    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");
    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      pass?: boolean;
      failures?: string[];
      screenshots?: string[];
    };

    assert.deepEqual(report.failures ?? [], []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    for (const name of REQUIRED_SHOTS) {
      const file = path.join(ARTIFACTS, name);
      assert.equal(fs.existsSync(file), true, `missing screenshot ${name}`);
      const stat = fs.statSync(file);
      assert.ok(stat.size >= 5_000, `screenshot ${name} too small`);
      assert.ok(stat.mtimeMs >= startedAt - 5_000, `screenshot ${name} is stale`);
    }
  });
});
