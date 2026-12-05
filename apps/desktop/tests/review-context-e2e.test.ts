import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;

/**
 * The review-context rig.
 *
 * A Review cadence page is the one screen the app deliberately keeps out of the
 * interview's context: the interview is about the period, and the page is the
 * report being written. At the same time the composer names the interview's
 * journal, because that is what the pack does carry. The rig mounts the real
 * panel on a real review route with a chat bound by the vault's review index,
 * so both halves are judged where they live.
 *
 * It renders real components, so it needs the Vite dev server. With it down the
 * test skips; the runner brings one up.
 */
function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(name: string): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, `e2e/${name}.electron.mjs`)],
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

type Scenario = { name: string; pass: boolean; detail: string | null };

type Pill = {
  text: string;
  label: string | null;
  kind: string | null;
  state: string | null;
  pressed: string | null;
  aria: string | null;
  title: string | null;
};

type Chip = {
  text: string;
  label: string | null;
  labelFits: boolean;
  aria: string | null;
  expanded: string | null;
  title: string | null;
  truncated: string | null;
} | null;

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    scenarios: Scenario[];
    landing: {
      path: string | null;
      pill: Pill | null;
      chip: Chip;
      inLine: boolean;
      chipInLine: boolean;
      pillAboveField: boolean;
      pageHeading: string | null;
      calls: number;
    };
    offTurn: { hasKey: boolean; quotes: boolean; quotedWeekly: boolean };
    journal: {
      chip: Chip;
      pop: { text: string; days: string[]; note: string | null } | null;
    };
    pageTurn: {
      pageContext: { route: string; label: string; body: string } | null;
      hasBlock: boolean;
      quotedWeekly: boolean;
    };
    defaults: { home: Pill | null; analytics: Pill | null; back: Pill | null };
    chatBinding: {
      daily: Chip;
      other: Chip;
      weeklyAgain: Chip;
      otherPill: Pill | null;
    };
    consoleErrors: string[];
  };
};

describe("review context e2e", () => {
  it("starts a review page out of context and names the interview's journal", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    const driver = "review-context";
    const reportPath = path.join(desktopRoot, `e2e/artifacts/${driver}.json`);
    fs.rmSync(reportPath, { force: true });
    const exitCode = await runDriver(driver);
    assert.equal(fs.existsSync(reportPath), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(reportPath, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    const byName = new Map(report.checks.scenarios.map((s) => [s.name, s]));
    for (const name of [
      "the-review-page-starts-out-of-context",
      "the-interview-names-its-journal",
      "a-review-turn-sent-while-off-quotes-nothing",
      "the-journal-disclosure-names-the-periods-days",
      "the-page-can-be-turned-back-on",
      "an-overridden-turn-carries-the-screen",
      "only-the-cadence-pages-start-out-of-context",
      "the-journal-chip-follows-the-interview-and-no-other-chat",
    ]) {
      const scenario = byName.get(name);
      assert.ok(scenario, `${driver} never ran the scenario ${name}`);
      assert.equal(scenario.pass, true, `${driver} failed ${name}: ${scenario.detail ?? ""}`);
    }

    const landing = report.checks.landing;
    assert.equal(landing.path, "/review/weekly");
    assert.equal(landing.pill?.state, "off");
    assert.equal(landing.pill?.pressed, "false");
    assert.equal(landing.pill?.label, "Weekly");
    assert.match(landing.pill?.aria ?? "", /review pages start out of context/i);
    assert.equal(landing.inLine, true, "the page pill left the context row");
    assert.equal(landing.pillAboveField, true, "the page pill is not above the field");
    assert.equal(landing.chip?.label, "7 journal days");
    assert.equal(landing.chip?.labelFits, true, "the journal count was ellipsized");
    assert.match(landing.chip?.aria ?? "", /in context/i);
    assert.equal(landing.chipInLine, true, "the journal chip left the context row");

    // Off is a real gate, not a skin: no key, no block, no report text.
    assert.equal(report.checks.offTurn.hasKey, false);
    assert.equal(report.checks.offTurn.quotes, false);
    assert.equal(report.checks.offTurn.quotedWeekly, false);

    // The disclosure names the period's days, newest first, and nothing older.
    const pop = report.checks.journal.pop;
    assert.deepEqual(pop?.days, [
      "8 Nov 2026",
      "7 Nov 2026",
      "6 Nov 2026",
      "5 Nov 2026",
      "4 Nov 2026",
      "3 Nov 2026",
      "2 Nov 2026",
    ]);
    assert.match(pop?.text ?? "", /Weekly/i);

    // The override carries the screen the model would otherwise not see.
    assert.equal(report.checks.pageTurn.pageContext?.route, "/review/weekly");
    assert.equal(report.checks.pageTurn.pageContext?.label, "Weekly");
    assert.match(report.checks.pageTurn.pageContext?.body ?? "", /Weekly review/);
    assert.equal(report.checks.pageTurn.quotedWeekly, true);

    // Only the five cadence pages are the exception.
    assert.equal(report.checks.defaults.home?.state, "on");
    assert.equal(report.checks.defaults.analytics?.state, "on");
    assert.equal(report.checks.defaults.back?.state, "off");

    // The chip follows the bound chat, not the route.
    assert.equal(report.checks.chatBinding.daily?.label, "1 journal day");
    assert.equal(report.checks.chatBinding.other, null);
    assert.equal(report.checks.chatBinding.otherPill?.state, "off");
    assert.equal(report.checks.chatBinding.weeklyAgain?.label, "7 journal days");

    assert.deepEqual(report.checks.consoleErrors, []);
  });
});
