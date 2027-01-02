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
const rig = path.join(desktopRoot, "e2e/theme-showcase-upgrade.electron.mjs");
const REPORT = path.join(desktopRoot, "e2e/artifacts/theme-showcase-upgrade.json");
const REMOVAL_REPORT = path.join(
  desktopRoot,
  "e2e/artifacts/theme-showcase-upgrade-removal.json",
);
const OBSERVATORY_PNG = path.join(
  desktopRoot,
  "e2e/artifacts/theme-showcase-upgrade-observatory.png",
);
const HELIOS_PNG = path.join(
  desktopRoot,
  "e2e/artifacts/theme-showcase-upgrade-helios.png",
);

type Check = { label: string; pass: boolean; detail: string | null };
type PhaseReport = {
  ranAt: string;
  phase: string;
  checks: Check[];
  failures: string[];
  pass: boolean;
  artifacts?: { observatory?: string | null; helios?: string | null };
};

/** The checks that carry the upgrade behaviours, so a skipped rig cannot pass. */
const REQUIRED_LABELS = [
  "all-bundled-and-retired-themes-avoid-polar-orbit-and-parse-cleanly",
  "the-legacy-observatory-fixture-is-the-shipped-legacy-revision",
  "the-legacy-helios-fixture-is-the-shipped-legacy-revision",
  "the-legacy-night-shift-fixture-is-the-shipped-legacy-revision",
  "the-untouched-legacy-observatory-was-upgraded",
  "the-upgraded-observatory-hash-is-recorded",
  "the-untouched-legacy-helios-was-upgraded",
  "the-untouched-legacy-night-shift-was-upgraded",
  "the-live-window-wears-the-upgraded-observatory",
  "the-upgraded-observatory-picture-was-captured",
  "the-live-window-wears-the-upgraded-helios",
  "the-upgraded-helios-picture-was-captured",
  "a-hash-tracked-preset-upgrades-when-its-recorded-hash-matches",
  "a-preset-the-operator-edited-is-left-alone",
  "a-removed-preset-is-not-resurrected",
  "a-removed-retired-preset-is-not-resurrected",
  "an-edited-retired-preset-is-left-alone",
  "a-current-preset-on-disk-is-recorded-without-being-rewritten",
  "a-current-preset-with-a-matching-hash-is-not-rewritten",
];

/**
 * Whether the dev server is serving — not merely listening.
 *
 * A port that accepts a connection while Vite is still starting answers the
 * window's first navigation with `ERR_CONNECTION_RESET`, which reads as a rig
 * failure rather than as "the bench was not ready". So this waits for a page.
 */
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

function runRig(
  world: string,
  phase: "upgrade" | "removal",
  reportPath: string,
): Promise<{ code: number; report: PhaseReport | null }> {
  fs.rmSync(reportPath, { force: true });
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
          LQ_UPGRADE_WORLD: world,
          LQ_UPGRADE_PHASE: phase,
        } as NodeJS.ProcessEnv,
      },
      (error) => {
        const code = error && typeof error.code === "number" ? error.code : 0;
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        const report = fs.existsSync(reportPath)
          ? (JSON.parse(fs.readFileSync(reportPath, "utf8")) as PhaseReport)
          : null;
        resolve({ code, report });
      },
    );
  });
}

/**
 * Bundled showcase presets refresh themselves when a newer release changes
 * them, and only when the operator never touched them.
 *
 * Two throwaway profiles, one boot each, against the real app:
 *
 * - `upgrade` — a profile carrying the pre-hash legacy Observatory (the polar
 *   layout with six `page.orbit` widgets), an earlier hash-tracked Paper Trail,
 *   and a hand-edited Control Room. After boot the Observatory is the current
 *   stack/titlebar-left preset, its digest is recorded, Paper Trail upgraded to
 *   the current bundled bytes, and the edited Control Room is untouched. The
 *   live window wears the upgraded Observatory with zero polar orbit nodes and
 *   the titlebar-left telemetry region; its picture is
 *   `e2e/artifacts/theme-showcase-upgrade-observatory.png`.
 * - `removal` — a profile whose Control Room `.json` was deleted while its name
 *   stays in `seededShowcase`, and whose other presets are already current.
 *   After boot the removed preset is still gone, and neither current file was
 *   rewritten (their mtimes are unchanged).
 *
 * The merged report is `e2e/artifacts/theme-showcase-upgrade.json`; the removal
 * phase keeps its own `theme-showcase-upgrade-removal.json`.
 *
 * With the dev server down the test skips: the rig boots the product's main
 * process and renderer from this checkout's dev server, and a bare `npm test`
 * cannot promise which checkout is serving.
 */
describe("theme showcase upgrade", () => {
  it("upgrades untouched bundled presets and leaves edited or removed ones alone", async (t) => {
    if (!(await devServerUp())) {
      t.skip("dev server not up — run through lifequest-e2e");
      return;
    }
    for (const needed of ["dist-electron/main.js", "dist/index.html"]) {
      if (!fs.existsSync(path.join(desktopRoot, needed))) {
        t.skip(`no build at ${needed} — run \`npm run build\``);
        return;
      }
    }

    const upgradeWorld = fs.mkdtempSync(path.join(os.tmpdir(), "lq-upgrade-a-"));
    const removalWorld = fs.mkdtempSync(path.join(os.tmpdir(), "lq-upgrade-b-"));
    try {
      const upgrade = await runRig(upgradeWorld, "upgrade", REPORT);
      assert.ok(upgrade.report, "the upgrade rig wrote no report");
      assert.equal(upgrade.code, 0, `upgrade rig exited ${upgrade.code}`);
      for (const check of upgrade.report.checks) {
        assert.ok(check.pass, `${check.label}: ${check.detail ?? ""}`);
      }
      assert.deepEqual(upgrade.report.failures, []);
      assert.equal(upgrade.report.pass, true);
      assert.ok(
        fs.existsSync(OBSERVATORY_PNG) && fs.statSync(OBSERVATORY_PNG).size > 0,
        "missing the Observatory picture",
      );
      assert.ok(
        fs.existsSync(HELIOS_PNG) && fs.statSync(HELIOS_PNG).size > 0,
        "missing the Helios picture",
      );

      const removal = await runRig(removalWorld, "removal", REMOVAL_REPORT);
      assert.ok(removal.report, "the removal rig wrote no report");
      assert.equal(removal.code, 0, `removal rig exited ${removal.code}`);
      for (const check of removal.report.checks) {
        assert.ok(check.pass, `${check.label}: ${check.detail ?? ""}`);
      }
      assert.deepEqual(removal.report.failures, []);
      assert.equal(removal.report.pass, true);

      const merged = {
        ranAt: new Date().toISOString(),
        pass: upgrade.report.pass && removal.report.pass,
        failures: [...upgrade.report.failures, ...removal.report.failures],
        checks: [
          ...upgrade.report.checks.map((check) => ({ phase: "upgrade", ...check })),
          ...removal.report.checks.map((check) => ({ phase: "removal", ...check })),
        ],
        artifacts: {
          observatory: path.relative(desktopRoot, OBSERVATORY_PNG),
          helios: path.relative(desktopRoot, HELIOS_PNG),
          removalReport: path.relative(desktopRoot, REMOVAL_REPORT),
        },
        phases: { upgrade: upgrade.report, removal: removal.report },
      };
      fs.writeFileSync(REPORT, `${JSON.stringify(merged, null, 2)}\n`);

      for (const label of REQUIRED_LABELS) {
        const found = merged.checks.find((check) => check.label === label);
        assert.ok(found, `missing check ${label}`);
        assert.ok(found.pass, `${label}: ${found.detail ?? ""}`);
      }
      assert.equal(merged.pass, true);
    } finally {
      fs.rmSync(upgradeWorld, { recursive: true, force: true });
      fs.rmSync(removalWorld, { recursive: true, force: true });
    }
  });
});
