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

const DEV_SERVER = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";
const DEV_HOST = new URL(DEV_SERVER).hostname;
const DEV_PORT = Number(new URL(DEV_SERVER).port || 80);
const REPORT = path.join(desktopRoot, "e2e/artifacts/voice-ui.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/voice-settings.png");

const SCENARIOS = [
  "settings renders 15 tabs with Voice active and both TinyASR and NeuTTS sections",
  "dictation without a model surfaces Settings → Voice prompt",
  "installing a TinyASR pack marks it active and enables language selection",
  "phone transcription mode selector updates voice settings",
  "saving and clearing the Hugging Face token updates stored state without echoing it",
  "downloading NeuTTS Mini 1 models installs stock voices and enables cloning",
  "picking a voice, toggling auto-speak, and testing speech update the controls",
  "read aloud button toggles state on an assistant turn and dictation stops speech",
  "screenshot captures Settings → Voice panel with TinyASR and NeuTTS Mini 1 live",
  "settings search finds Voice via tinyasr keyword",
];

type Report = {
  pass: boolean;
  failures: string[];
  scenarios: { name: string; pass: boolean; detail: string | null }[];
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: DEV_HOST });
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
      [path.join(desktopRoot, "e2e/voice-ui.electron.mjs")],
      { cwd: desktopRoot, timeout: 120_000 },
      (error, _stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(new Error(`${error.message}\n${stderr}`));
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("voice ui (Settings → Voice & dictation)", { concurrency: false }, () => {
  it("renders Settings → Voice, installs packs, and surfaces missing-model dictation notice", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(
      exitCode,
      0,
      `voice-ui rig exited ${exitCode}: ${report.failures.join("; ")}`,
    );
    assert.equal(
      report.pass,
      true,
      `voice-ui rig failed: ${report.failures.join("; ")}`,
    );

    const byName = new Map(report.scenarios.map((s) => [s.name, s]));
    for (const name of SCENARIOS) {
      const scenario = byName.get(name);
      assert.ok(scenario, `rig reported no scenario named "${name}"`);
      assert.equal(
        scenario.pass,
        true,
        `"${name}" failed: ${scenario.detail ?? "no detail"}`,
      );
    }

    assert.equal(fs.existsSync(SHOT), true, "rig wrote no screenshot");
    assert.ok(fs.statSync(SHOT).size > 10_000, "screenshot is too small");
  });
});
