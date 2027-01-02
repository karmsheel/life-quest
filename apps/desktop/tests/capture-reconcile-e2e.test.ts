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
const repoRoot = path.resolve(desktopRoot, "..", "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;
const REPORT = path.join(desktopRoot, "e2e/artifacts/capture-reconcile.json");
const SCRATCH_PNG = path.join(repoRoot, ".scratch/capture-reconcile.png");

const SCENARIOS = [
  "Manual captures schema installed with all required columns",
  "ensureManualCapturesDatabase migrates existing finance vaults without a Decision",
  "post_phone_draft writes Manual captures with source phone and nothing in ledger or Decisions",
  "capture_transaction writes Manual captures with source chat and nothing in ledger or Decisions",
  "one-to-one: two Rs95 breakfasts do not collapse onto one statement row",
  "tolerance match keeps original amount untouched and writes matched_amount as truth",
  "date window matches ±1 day settlement and rejects +3d or out-of-tolerance rows",
  "reconcile_captures is idempotent and never double-matches",
  "exact date beats ±1 day regardless of capture order and all matches remain 1-to-1",
  "dashboards read only finance:transactions and refuse mixing both databases",
  "captures and reconciliation file zero Decisions",
  "ui renders Manual captures and runs reconcile",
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
      [path.join(desktopRoot, "e2e/capture-reconcile.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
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

describe("manual captures & reconciliation e2e", { concurrency: false }, () => {
  it("routes phone/chat captures to Manual captures, reconciles 1-to-1 on statement import, and isolates dashboards", async () => {
    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(
      exitCode,
      0,
      `capture-reconcile rig exited ${exitCode}: ${report.failures.join("; ")}`,
    );
    assert.equal(
      report.pass,
      true,
      `rig reported failures: ${report.failures.join("; ")}`,
    );
    assert.equal(fs.existsSync(SCRATCH_PNG), true, "rig wrote no screenshot proof");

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
