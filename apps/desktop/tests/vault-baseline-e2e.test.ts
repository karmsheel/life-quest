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

const REPORT = path.join(desktopRoot, "e2e/artifacts/vault-baseline.json");

type Scenario = { name: string; pass: boolean; detail: string | null };

type Report = {
  pass: boolean;
  failures: string[];
  doctrines: number;
  scenarios: Scenario[];
};

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/vault-baseline.electron.mjs")],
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

/**
 * The baseline rig runs the real main-process modules (bundled, as the app
 * bundles them) over a throwaway vault: no dev server and no window are
 * involved, so nothing here skips.
 */
describe("the vault's changed-on-disk baseline", () => {
  it("reports outside edits, and not the app's own writes", async () => {
    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);
    assert.ok(
      report.doctrines > 0,
      "the rig's vault seeded no doctrine files, so nothing was watched",
    );

    // Restated so the suite names the contract, not only the driver's checks.
    const byName = new Map(report.scenarios.map((row) => [row.name, row]));
    for (const name of [
      "a fresh vault opens with a clean baseline",
      "the agent door's own write is not an outside edit",
      "a genuine outside edit is still reported",
      "re-baselining clears the report",
      "an mtime-only touch is not a change",
      "a deleted doctrine file is reported",
      "deleting an archived area is not an outside edit",
    ]) {
      const scenario = byName.get(name);
      assert.ok(scenario, `the rig never ran "${name}"`);
      assert.equal(scenario.pass, true, `${name}: ${scenario.detail ?? ""}`);
    }
  });
});
