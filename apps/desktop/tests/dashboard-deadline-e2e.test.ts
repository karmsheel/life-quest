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
const REPORT = path.join(desktopRoot, "e2e/artifacts/dashboard-deadline.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/dashboard-deadline.png");
const SHOT_EMPTY = path.join(desktopRoot, "e2e/artifacts/dashboard-deadline-empty.png");

/**
 * The card that answers "what is coming?", end to end on the real dashboard.
 *
 * The operator's trigger: the Subquadratic Contextmaxxing deadline had to be found
 * by hand, because nothing on the dashboard listed Life Map events. This rig
 * proves the surface now exists, that it is a forward reading — a past event and a
 * nine-days-out record are both absent — that it is ordered soonest-first with the
 * area on every row that has one, and that a week with nothing due draws no card at
 * all rather than an empty one.
 *
 * The plan the claims rest on: the harness holds a year of Life Map events (one
 * yesterday, one today, one in three days, one in nine) and two open goals (one in
 * two days with no area, one in nine). So "3 rows, in this order" can only hold if
 * the past is excluded, the horizon is the week, and the two record kinds are
 * sorted together.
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

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/dashboard-deadline.electron.mjs")],
      { cwd: desktopRoot, timeout: 150_000 },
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

type DrawnRow = {
  kind: string | null;
  date: string | null;
  when: string | null;
  title: string | null;
  area: string | null;
  item: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  whenBox: { left: number; right: number } | null;
  titleBox: { left: number; right: number } | null;
  areaBox: { left: number; right: number } | null;
};

type Sample = {
  boardPins: string[];
  boardText: string;
  pin: {
    display: string;
    box: { left: number; right: number; top: number; bottom: number; width: number; height: number };
    text: string | null;
    items: number;
    tables: number;
  } | null;
  banner: {
    box: { left: number; right: number; top: number; bottom: number; width: number; height: number };
    label: string | null;
    builtin: boolean;
    dismiss: string | null;
    background: string;
    text: string | null;
  } | null;
  rows: DrawnRow[];
  goalCardNames: string[];
  skin: string | null;
};

type Report = {
  pass: boolean;
  failures: string[];
  what: string;
  checks: {
    before: Sample;
    after: Sample;
    expected: { kind: string; date: string; title: string; area: string | null }[];
    excludedTitles: string[];
    horizon: { today: string; past: string; soon: string; trigger: string; later: string };
    bridgeCalls: string[];
    unexpectedBridgeCalls: string[];
    pinWrites: number;
    consoleErrors: string[];
    screenshots: Record<string, { path: string; bytes: number }>;
  };
};

describe("dashboard deadline card e2e", () => {
  it("lists what is coming from today forward, and draws nothing when nothing is due", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    const { before, after, horizon } = report.checks;

    // ── The card is on the board, with its own name and controls ──────────────
    assert.ok(before.banner, "the dashboard drew no deadline card");
    assert.equal(before.banner?.label, "Deadline pressure", "the card lost its label");
    assert.equal(before.banner?.builtin, true, "the card lost its built-in marker");
    assert.equal(before.banner?.dismiss, "Dismiss", "the card lost its Dismiss control");
    assert.notEqual(
      before.banner?.background,
      "rgba(0, 0, 0, 0)",
      "the card paints no background",
    );

    // ── Soonest first, goals and Life Map events in one list ──────────────────
    assert.deepEqual(
      before.rows.map((row) => row.date),
      [horizon.today, horizon.soon, horizon.trigger],
      "the rows are not today, then the goal in two days, then the event in three",
    );
    assert.deepEqual(
      before.rows.map((row) => row.title),
      ["Design review", "File the tax return", "Subquadratic Contextmaxxing"],
      "the rows are not in soonest-first order",
    );
    assert.deepEqual(
      before.rows.map((row) => row.kind),
      ["event", "goal", "event"],
      "the card did not merge a goal deadline between the two events",
    );

    // ── The horizon: yesterday is not "coming", and neither is day nine ──────
    const cardText = before.banner?.text ?? "";
    for (const title of report.checks.excludedTitles) {
      assert.equal(
        cardText.includes(title),
        false,
        `the card lists "${title}", which is outside today..+7 days`,
      );
    }

    // ── Each row carries a date and the area it belongs to ───────────────────
    assert.equal(before.rows[0]?.when, dayMonth(horizon.today), "today's row shows no date");
    assert.equal(before.rows[0]?.area, "Health", "the review's area is missing");
    assert.equal(
      before.rows[1]?.area,
      "No area",
      "a goal with no area left a blank cell instead of naming the absence",
    );
    assert.equal(before.rows[2]?.area, "Work", "the operator's deadline carries no area");

    // A list, not a pile: the dates line up in one column and the rows stack.
    const whenLefts = before.rows.map((row) => row.whenBox?.left ?? null);
    assert.equal(new Set(whenLefts).size, 1, `the date column wanders: ${JSON.stringify(whenLefts)}`);
    for (let index = 1; index < before.rows.length; index += 1) {
      assert.ok(
        before.rows[index]!.item.top > before.rows[index - 1]!.item.top,
        `row ${index + 1} is not below row ${index}`,
      );
    }
    for (const [index, row] of before.rows.entries()) {
      assert.ok(
        row.item.right <= (before.banner?.box.right ?? 0) + 1,
        `row ${index + 1} paints past the card's right edge`,
      );
    }
    // The list uses the card it is given: rows run its width, and each area sits
    // on its row's right edge, so the areas form one column at the card's edge
    // instead of a band of empty card beside them.
    assert.ok(
      (before.rows[0]?.item.width ?? 0) >= (before.banner?.box.width ?? 0) * 0.85,
      `the rows are ${before.rows[0]?.item.width}px wide inside a ${before.banner?.box.width}px card — the list hugs the left edge`,
    );
    for (const [index, row] of before.rows.entries()) {
      assert.ok(
        (row.areaBox?.right ?? 0) >= row.item.right - 2,
        `row ${index + 1}'s area stops short of its row's right edge`,
      );
    }

    // ── Nothing due is no card, not an empty one ─────────────────────────────
    assert.equal(after.banner, null, "a week with nothing due still drew a deadline banner");
    assert.ok(after.pin, "the deadline pin left the board entirely");
    assert.equal(
      after.pin?.display,
      "none",
      "with nothing due the pin still occupies the board",
    );
    assert.equal(after.pin?.items, 0, "with nothing due the card drew rows");
    assert.equal(after.pin?.tables, 0, "with nothing due the card drew an empty table");
    assert.equal(
      (after.pin?.text ?? "").includes("Deadline pressure"),
      false,
      "with nothing due the pin still draws the card's heading",
    );
    assert.ok(
      after.boardPins.includes("sys:goal-progress"),
      "the rest of the board went with it, so this leg proves nothing",
    );

    // ── Read-only: drawing the week never writes to the vault ────────────────
    assert.equal(report.checks.pinWrites, 0, "the card wrote the pin board");
    assert.equal(
      report.checks.bridgeCalls.includes("mapApply"),
      false,
      "the card called mapApply",
    );
    assert.deepEqual(report.checks.unexpectedBridgeCalls, []);
    assert.deepEqual(report.checks.consoleErrors, []);

    // ── Pictures, not just a report ──────────────────────────────────────────
    for (const [name, shot] of Object.entries(report.checks.screenshots)) {
      const file = path.resolve(shot.path);
      assert.equal(fs.existsSync(file), true, `the ${name} screenshot is missing`);
      const bytes = fs.statSync(file).size;
      assert.ok(bytes > 20_000, `the ${name} screenshot is ${bytes} bytes — a blank frame`);
    }
    assert.ok(fs.existsSync(SHOT), "the shipped card was not captured");
    assert.ok(fs.existsSync(SHOT_EMPTY), "the empty board was not captured");
  });
});

/** `15 Dec`, the label the card draws. */
function dayMonth(iso: string): string {
  const MONTH_SHORT = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const [, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTH_SHORT[month - 1]}`;
}
