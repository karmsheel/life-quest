import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * The companion at boot, end to end against the real app.
 *
 * `e2e/companion-boot.electron.mjs` boots the product's own main process,
 * preload and renderer against a throwaway profile and vault, on a machine with
 * no Hermes CLI. It records two states:
 *
 *   A. a fresh profile with no Pi endpoint — the studio must open anyway, with
 *      the rail naming the missing model and no companion gate on screen;
 *   B. the same vault bound to Hermes, reloaded — the studio must open on Pi,
 *      ready, with the refused CLI's sentence in the rail, and Hermes still
 *      bound to the vault for a later connection.
 *
 * This file restates the artifact's important facts by name, so a regression
 * fails here rather than in a picture nobody re-opens.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 *   1. The screenshot is a mock or another branch's app. It is neither: the
 *      driver imports `../dist-electron/main.js` and boots THE app the bench
 *      wrapper just put on this checkout, and every assertion below reads the
 *      real window.
 *   2. The app never had an unavailable Hermes to fall back from. State B is
 *      reached by binding a fresh Hermes agent to the vault and switching to it
 *      (which answers `needs_install`), then reloading; the artifact records
 *      that answer, so a world that quietly stayed on Pi cannot look green.
 *   3. The dashboard is painted but the companion is broken. Both states read
 *      `companionStatus()` through the real bridge; A requires Pi's
 *      `needs_setup`, B requires Pi `ready` with `fallback.harness === "hermes"`.
 *   4. The fallback is silent. B reads the rail's own text, not just the status
 *      object: the operator sees "Pi is answering" and the CLI's sentence.
 *   5. The fallback discards the Hermes agent. B reads the vault's binding and
 *      the harness list: Pi is active and Hermes is still offered.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/companion-boot.json");
const UNCONFIGURED_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/companion-boot-unconfigured.png",
);
const FALLBACK_SHOT = path.join(desktopRoot, "e2e/artifacts/companion-boot-fallback.png");

type HarnessRow = { id: string; active: boolean };

type Screen = {
  hash: string;
  dashboard: boolean;
  welcomeCard: boolean;
  setupHeading: string;
  recheck: string;
  railNotes: string[];
  railFallback: string | null;
  chatsRail: boolean;
};

type Status = {
  kind: string;
  harness?: string;
  message?: string;
  fallback?: { harness: string; message: string };
};

type Report = {
  pass: boolean;
  failures: string[];
  states: {
    unconfigured: { screen: Screen; status: Status; harnesses: HarnessRow[]; screenshot: string };
    prepared: {
      saved: string | null;
      added: boolean;
      addedError: string | null;
      boundProfile: string | null;
      switched: string | null;
    };
    fallback: {
      screen: Screen;
      status: Status;
      harnesses: HarnessRow[];
      binding: { harness: string; hermesProfile: string | null } | null;
      screenshot: string;
    };
  };
  screenshots: string[];
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/companion-boot.electron.mjs")],
      { cwd: desktopRoot, timeout: 210_000 },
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

describe("companion boot", () => {
  it("opens the studio without waiting, and falls back to Pi when Hermes cannot start", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "the driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(report.pass, true, `the driver's own verdict failed: ${report.failures.join("; ")}`);
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "the driver exited non-zero");

    // ── A. no Pi configured, and the studio opens anyway ────────────────────
    const unconfigured = report.states.unconfigured;
    assert.equal(unconfigured.screen.dashboard, true, "the studio did not open");
    assert.notEqual(
      unconfigured.screen.setupHeading,
      "LifeQuest companion",
      "the companion gate is still the boot surface",
    );
    assert.notEqual(unconfigured.screen.recheck, "Recheck", "the gate's Recheck is on screen");
    assert.equal(
      unconfigured.status.kind,
      "needs_setup",
      `Pi is ${JSON.stringify(unconfigured.status.kind)}, not awaiting setup`,
    );
    assert.ok(
      unconfigured.screen.railNotes.some((line) => /model/i.test(line)),
      `the rail does not name the missing model: ${JSON.stringify(unconfigured.screen.railNotes)}`,
    );
    assert.ok(
      unconfigured.harnesses.some((row) => row.id === "pi" && row.active),
      `Pi is not the active agent: ${JSON.stringify(unconfigured.harnesses)}`,
    );

    // ── B. a Hermes-bound vault boots on Pi ─────────────────────────────────
    const prepared = report.states.prepared;
    assert.equal(prepared.saved, "ready", "the fake endpoint did not bring Pi up");
    assert.equal(prepared.added, true, `the vault refused a Hermes agent: ${prepared.addedError}`);
    assert.equal(
      prepared.switched,
      "needs_install",
      `switching to Hermes answered ${JSON.stringify(prepared.switched)} — the world is not the reported one`,
    );

    const fallback = report.states.fallback;
    assert.equal(fallback.screen.dashboard, true, "the studio did not open after the fallback");
    assert.notEqual(
      fallback.screen.setupHeading,
      "LifeQuest companion",
      "the companion gate replaced the studio after the fallback",
    );
    assert.notEqual(fallback.screen.recheck, "Recheck", "the gate's Recheck is on screen");
    assert.equal(
      fallback.status.kind,
      "ready",
      `the answering agent is not ready: ${JSON.stringify(fallback.status)}`,
    );
    assert.equal(fallback.status.harness, "pi", "the answering agent is not Pi");
    assert.equal(
      fallback.status.fallback?.harness,
      "hermes",
      "the fallback does not name the agent that failed",
    );
    assert.match(
      fallback.status.fallback?.message ?? "",
      /Hermes CLI/,
      "the fallback lost the CLI's own sentence",
    );
    assert.match(
      fallback.screen.railFallback ?? "",
      /Pi is answering/,
      "the rail does not tell the operator who is answering",
    );
    assert.match(
      fallback.screen.railFallback ?? "",
      /Hermes CLI/,
      "the rail does not carry the failed CLI's sentence",
    );
    assert.ok(
      fallback.harnesses.some((row) => row.id === "pi" && row.active),
      "Pi is not the active agent after the fallback",
    );
    assert.ok(
      fallback.harnesses.some((row) => row.id === "hermes" && !row.active),
      "Hermes is no longer offered after the fallback",
    );
    assert.equal(fallback.binding?.harness, "pi", "the vault's binding is not Pi");
    assert.ok(
      fallback.binding?.hermesProfile,
      "the fallback dropped the vault's Hermes agent instead of leaving it bound",
    );

    // The pictures are the operator's evidence, and they must exist.
    for (const file of [UNCONFIGURED_SHOT, FALLBACK_SHOT]) {
      assert.equal(fs.existsSync(file), true, `the driver wrote no screenshot ${file}`);
    }
    assert.equal(report.screenshots.length, 2, "the report does not name both screenshots");
  });
});
