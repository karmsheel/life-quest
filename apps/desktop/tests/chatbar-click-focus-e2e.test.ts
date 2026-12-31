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
const REPORT = path.join(ARTIFACTS, "chatbar-click-focus.json");
const SHOT = path.join(ARTIFACTS, "chatbar-click-focus.png");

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
      [path.join(desktopRoot, "e2e/chatbar-click-focus.electron.mjs")],
      { cwd: desktopRoot, timeout: 120_000 },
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

describe("chatbar click-to-focus composer", () => {
  it("focuses the composer from anywhere in the chatbar without stealing controls or text selections", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`/root/.local/bin/lifequest-e2e\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");
    assert.equal(fs.existsSync(SHOT), true, "driver wrote no screenshot artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      pass: boolean;
      failures: string[];
    };
    assert.equal(
      exitCode,
      0,
      `chatbar-click-focus driver failed:\n${report.failures.join("\n")}`,
    );
    assert.equal(
      report.pass,
      true,
      `chatbar-click-focus invariants failed:\n${report.failures.join("\n")}`,
    );
  });
});
