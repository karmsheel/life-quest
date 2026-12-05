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
 * report being written. The composer answers with one tray — the journal count
 * and the page's state at a glance, the review, days, cards and page control
 * inside. The rig mounts the real panel on a real review route with a chat
 * bound by the vault's review index, so both halves are judged where they live.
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

type Tray = {
  text: string;
  label: string | null;
  labelFits: boolean;
  kind: string | null;
  page: string | null;
  expanded: string | null;
  aria: string | null;
  title: string | null;
};

type TrayPop = {
  text: string;
  eyebrow: string | null;
  title: string | null;
  sub: string | null;
  rows: string[];
  days: string[];
  cards: string[];
  action: string | null;
  link: string | null;
};

type PagePill = {
  label: string | null;
  kind: string | null;
  state: string | null;
  pressed: string | null;
} | null;

type Sample = {
  path: string | null;
  tray: Tray | null;
  pop: TrayPop | null;
  pagePill: PagePill;
  cardPillCount: number;
  inLine: boolean;
  trayAboveField: boolean;
  pageHeading: string | null;
  calls: number;
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    scenarios: Scenario[];
    landing: Sample;
    opened: Sample;
    journal: Sample;
    offTurn: { hasKey: boolean; quotes: boolean; quotedWeekly: boolean };
    pageTurn: {
      pageContext: { route: string; label: string; body: string } | null;
      hasBlock: boolean;
      quotedWeekly: boolean;
    };
    defaults: { home: PagePill; analytics: PagePill; back: PagePill };
    chatBinding: {
      weekly: Tray | null;
      daily: Tray | null;
      dailyOpen: TrayPop | null;
      other: Tray | null;
      otherPill: PagePill;
      weeklyAgain: Tray | null;
    };
    cards: {
      withCard: TrayPop | null;
      cardPillsWhileTray: number;
      afterRemove: TrayPop | null;
      cardPillsAfter: number;
    };
    consoleErrors: string[];
  };
};

describe("review context e2e", () => {
  it("starts a review page out of context and opens the interview's sources", async (t) => {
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
      "the-tray-opens-into-the-interviews-sources",
      "the-journal-disclosure-names-the-periods-days",
      "a-review-turn-sent-while-off-quotes-nothing",
      "the-page-can-be-turned-back-on",
      "an-overridden-turn-carries-the-screen",
      "only-the-cadence-pages-start-out-of-context",
      "the-tray-follows-the-interview-and-no-other-chat",
      "the-trays-cards-are-removable-here",
    ]) {
      const scenario = byName.get(name);
      assert.ok(scenario, `${driver} never ran the scenario ${name}`);
      assert.equal(scenario.pass, true, `${driver} failed ${name}: ${scenario.detail ?? ""}`);
    }

    // The row: one tray, no loose page pill, the count and page state at a glance.
    const landing = report.checks.landing;
    assert.equal(landing.path, "/review/weekly");
    assert.equal(landing.tray?.label, "7 journal days");
    assert.equal(landing.tray?.labelFits, true, "the journal count was ellipsized");
    assert.equal(landing.tray?.kind, "page off");
    assert.equal(landing.tray?.page, "off");
    assert.match(landing.tray?.aria ?? "", /page off/i);
    assert.equal(landing.pagePill, null, "the page pill survived beside the tray");
    assert.equal(landing.cardPillCount, 0);
    assert.equal(landing.inLine, true, "the tray left the context row");
    assert.equal(landing.trayAboveField, true, "the tray is not above the field");

    // The inventory: the review, the journal, the page, and no invented counts.
    const opened = report.checks.opened.pop;
    assert.equal(opened?.eyebrow, "In context");
    assert.equal(opened?.title, "Weekly review");
    assert.match(opened?.sub ?? "", /2-8 Nov '26 \(W45\)/);
    assert.match(opened?.sub ?? "", /the whole life/);
    assert.equal(
      (opened?.rows ?? []).some((row) => /Journal/.test(row) && /7 days/.test(row)),
      true,
    );
    assert.equal(
      (opened?.rows ?? []).some(
        (row) => /Page/.test(row) && /Weekly/.test(row) && /off/.test(row),
      ),
      true,
    );
    assert.equal(opened?.action, "Send this page");

    // The days, newest first, inside the period.
    assert.deepEqual(report.checks.journal.pop?.days, [
      "8 Nov 2026",
      "7 Nov 2026",
      "6 Nov 2026",
      "5 Nov 2026",
      "4 Nov 2026",
      "3 Nov 2026",
      "2 Nov 2026",
    ]);

    // Off is a real gate, not a skin: no key, no block, no report text.
    assert.equal(report.checks.offTurn.hasKey, false);
    assert.equal(report.checks.offTurn.quotes, false);
    assert.equal(report.checks.offTurn.quotedWeekly, false);

    // The override carries the screen the model would otherwise not see.
    assert.equal(report.checks.pageTurn.pageContext?.route, "/review/weekly");
    assert.equal(report.checks.pageTurn.pageContext?.label, "Weekly");
    assert.match(report.checks.pageTurn.pageContext?.body ?? "", /Weekly review/);
    assert.equal(report.checks.pageTurn.quotedWeekly, true);

    // An ordinary chat keeps the pill, and only cadence pages default off.
    assert.equal(report.checks.defaults.home?.state, "on");
    assert.equal(report.checks.defaults.analytics?.state, "on");
    assert.equal(report.checks.defaults.back?.state, "off");

    // The tray follows the bound chat, not the route.
    assert.equal(report.checks.chatBinding.weekly?.label, "7 journal days");
    assert.equal(report.checks.chatBinding.daily?.label, "1 journal day");
    assert.equal(report.checks.chatBinding.dailyOpen?.title, "Daily review");
    assert.match(report.checks.chatBinding.dailyOpen?.sub ?? "", /the day as a whole/);
    assert.equal(report.checks.chatBinding.other, null);
    assert.equal(report.checks.chatBinding.otherPill?.state, "off");
    assert.equal(report.checks.chatBinding.weeklyAgain?.label, "7 journal days");

    // The tray's cards have a home and a remove, and no pills beside it.
    assert.equal(report.checks.cards.withCard?.cards?.[0], "Weekly expenses");
    assert.equal(report.checks.cards.cardPillsWhileTray, 0);
    assert.equal(report.checks.cards.afterRemove?.cards?.length, 0);
    assert.equal(report.checks.cards.cardPillsAfter, 0);

    assert.deepEqual(report.checks.consoleErrors, []);
  });
});
