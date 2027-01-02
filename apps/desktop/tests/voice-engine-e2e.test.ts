import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;
const REPORT = path.join(desktopRoot, "e2e/artifacts/voice-engine.json");

const SCENARIOS = [
  "real tinyasr wasm instantiates and reports version",
  "wav decoder resamples stereo 48k to 16k mono and refuses corrupt input",
  "model manager downloads from twin, gunzips, and records verified sha256",
  "worker thread refuses invalid model bytes cleanly without crashing",
  "voice settings persist in userData across restarts",
  "removePack deletes model bytes and marks pack uninstalled",
  "speech text strips markdown, code blocks, and URLs and chunks long prose under 1500 chars",
  "loopback hugging face twin enforces bearer token, verifies sha256, rejects tampering, and installs neutts models",
  "out-of-process worker twin streams 24 kHz PCM with telemetry off, cancels, clones a voice, and shuts down",
  "phone audio transcription preserves raw audio and keeps voice models out of vault",
];

type Report = {
  pass: boolean;
  failures: string[];
  scenarios: { name: string; pass: boolean; detail: string | null }[];
};

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/voice-engine.electron.mjs")],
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

describe("voice engine (TinyASR + NeuTTS Mini 1)", { concurrency: false }, () => {
  it("runs real TinyASR WASM, downloads packs from twin, verifies NeuTTS models, and keeps models out of vault", async () => {
    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(
      exitCode,
      0,
      `voice-engine rig exited ${exitCode}: ${report.failures.join("; ")}`,
    );
    assert.equal(
      report.pass,
      true,
      `voice-engine rig failed: ${report.failures.join("; ")}`,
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
  });
});
