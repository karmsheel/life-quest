import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * The Dashboard's Today's practices card, rendered by the real page in a real
 * layout engine. The claims live in `e2e/today-practices.electron.mjs`; this file
 * runs that driver and refuses a report that does not hold.
 *
 * This is the pixels half of the feature. It holds the SHIPPED HomePage against
 * the operator's own gesture — a tick on a habit — and against the data model it
 * was built for:
 *
 *   - one row per ACTIVE habit, in attention order (daily, then weekly, then
 *     alphabetical), drawn with the shipped task-row checkbox;
 *   - a tick APPENDS one dated row to the Daily practices database — today's
 *     date, the habit's name, a kind the column offers — and the box reads
 *     checked without a page reload;
 *   - an untick DELETES exactly the row the card read for today, and only that
 *     row: yesterday's and tomorrow's rows survive;
 *   - a locked board draws NO checkbox, counted by the box count and by the
 *     specific testids, so reverting `editable` cannot pass;
 *   - no database, or no active habit, is one soft line rather than an empty
 *     card;
 *   - a refused write prints on the card; two presses in flight write one row;
 *   - the pin carries no table ids or area — the card asks the board's own area
 *     for its databases, so the same board draws the same habits on Overview and
 *     on the Health board.
 *
 * THE WAYS THIS FEATURE COULD FAIL, WRITTEN DOWN BEFORE THE ASSERTIONS
 *
 *   1. The rig silently runs against another checkout's dev server (a stale
 *      branch), or skips because no server is up — a skipped rig proves nothing.
 *   2. A stayed-on card hardcodes this vault's database or column ids, so it
 *      draws nothing in any other vault. The fixture's ids are deliberately not
 *      the vault's.
 *   3. The card is a view in disguise: read-only, no row identity, so the tick
 *      cannot write back. The claim is a dated row in the log store, not a
 *      changed pixel.
 *   4. The tick writes the wrong day (UTC instead of local, or a stale captured
 *      date), the wrong name, or a kind the select does not offer (the write
 *      funnel refuses it).
 *   5. The tick is not idempotent: a second press appends a second row, or the
 *      box reads unchecked because nothing re-read the log.
 *   6. The untick deletes yesterday's row (or every row for the habit) instead of
 *      today's.
 *   7. A locked board still draws ticks, which would let a write happen on a
 *      board the lock says is read-only.
 *   8. A missing database or an unpaused habit list draws an empty card with a
 *      heading and nothing under it.
 *   9. A refused write is swallowed and the box flips as if it had worked.
 *  10. The harness drifts into testing a mock: the pictures must show the real
 *      HomePage card. The driver mounts the real page and captures it with
 *      `capturePage`; the wrapper refuses a report whose PNGs are absent or too
 *      small to be the shipped screen.
 *
 * The rig needs the Vite dev server. With the server down the test skips; run it
 * through `/root/.local/bin/lifequest-e2e <checkout>` so the server is THIS
 * checkout's. `LIFEQUEST_DEV_PORT` lets the rig point at a server other than
 * 5173.
 *
 * The artifact is `e2e/artifacts/today-practices.json` plus the three pictures
 * the driver captures (`today-practices-card.png`, `today-practices-locked.png`,
 * `today-practices-empty.png`): same command, same claims, no eyeballing.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);
const REPORT = path.join(desktopRoot, "e2e/artifacts/today-practices.json");
const SHOTS = [
  path.join(desktopRoot, "e2e/artifacts/today-practices-card.png"),
  path.join(desktopRoot, "e2e/artifacts/today-practices-locked.png"),
  path.join(desktopRoot, "e2e/artifacts/today-practices-empty.png"),
];

/** The contract's scenario order, exactly. */
const SCENARIOS = [
  "card-rows",
  "tick-appends",
  "untick-deletes",
  "locked-read-only",
  "soft-empty",
  "refused-write",
  "one-write-in-flight",
  "board-area",
  "clean",
];

type Scenario = { name: string; pass: boolean; detail: string | null };

type Rect = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
};

type CardRow = {
  id: string;
  testid: string | null;
  done: string | null;
  text: string;
  name: string | null;
  meta: string | null;
  checkbox: {
    testid: string | null;
    label: string | null;
    title: string | null;
    cls: string;
    type: string;
    checked: boolean;
    disabled: boolean;
    tabIndex: number;
  } | null;
  rowBox: Rect;
  boxBox: Rect | null;
  nameBox: Rect | null;
};

type CardSample = {
  present: boolean;
  heading: string | null;
  rowCount: number;
  rows: CardRow[];
  cardBox: Rect | null;
  gridBox: Rect | null;
  headingBox: Rect | null;
  empty: string | null;
  emptyCount: number;
  alert: string | null;
  alertCount: number;
  checkboxCount: number;
  practiceDoneCount: number;
  pausedInDom: boolean;
  pageTitle: string | null;
  route: { home: boolean };
};

type ExpectedRow = {
  habitId: string;
  habit: string;
  frequency: string;
  target: string;
  doneToday: boolean;
  practiceRowId: string | null;
};

type Expectations = {
  today: string;
  yesterday: string;
  tomorrow: string;
  lens: string | null;
  locked: boolean;
  noDatabases: boolean;
  allInactive: boolean;
  refuseWrites: boolean;
  slowWrites: boolean;
  writeError: string;
  databases: {
    habitsId: string;
    habitsName: string;
    logId: string;
    logName: string;
    areaSlug: string;
  };
  habitsColumns: Record<string, string>;
  logColumns: Record<string, string>;
  card: {
    title: string;
    count: number;
    rows: ExpectedRow[];
    paused: { habitId: string; habit: string };
    checkable: { habitId: string; habit: string; kind: string; target: string };
    otherKind: { habitId: string; habit: string; kind: string };
  };
  log: Array<{ id: string; date: string; practice: string; kind: string }>;
};

type Write = {
  method: "dbUpsertRow" | "dbDeleteRow";
  domainSlug: string;
  dbId: string;
  input?: { id?: string; cells: Record<string, unknown> };
  rowId?: string;
};

type Report = {
  pass: boolean;
  failures: string[];
  what: string;
  skin: { name?: string; applied?: string | null };
  scenarioOrder: string[];
  reference: { today: string; yesterday: string; tomorrow: string };
  checks: {
    scenarios: Scenario[];
    expectations: Expectations;
    card: {
      overview: CardSample;
      afterTick: CardSample;
      locked: CardSample;
      noDatabase: CardSample;
      noActiveHabit: CardSample;
      refused: CardSample;
      healthBoard: CardSample;
    };
    tick: {
      writes: Write[];
      lastDoneWrites: Write[];
      appended: Array<{ id: string; cells: Record<string, unknown> }>;
      mountStable: boolean;
    };
    untick: {
      writes: Write[];
      deleted: Write[];
      survivors: string[];
      clearedLastDone: string | null;
      retickWrites: Write[];
      retickRows: Array<{ id: string; cells: Record<string, unknown> }>;
    };
    softEmpty: { noDatabase: string | null; noActiveHabit: string | null };
    refused: { writes: Write[]; alert: string | null };
    oneWriteInFlight: {
      writes: Write[];
      todayRows: Array<{ id: string; cells: Record<string, unknown> }>;
    };
    boardArea: { overviewCalls: Array<string | null>; healthCalls: Array<string | null> };
    bridgeCalls: string[];
    unexpectedBridgeCalls: string[];
    consoleErrors: string[];
  };
};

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
    // A DSH/Electron host exports ELECTRON_RUN_AS_NODE, which would make the
    // spawned `electron` run as plain node and die before opening a window.
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/today-practices.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 240_000,
        stdio: "inherit",
        env: {
          ...env,
          LIFEQUEST_E2E_URL: `http://127.0.0.1:${DEV_PORT}/e2e/today-practices.html`,
        },
      },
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

/** The PNG's own IHDR: a picture, and one big enough to be the shipped screen. */
function pngSize(file: string): { width: number; height: number } {
  const bytes = fs.readFileSync(file);
  assert.deepEqual(
    [...bytes.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    `${path.basename(file)} is not a PNG`,
  );
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe("today's practices card shipped UI e2e", () => {
  it("draws one row per active habit and writes today's row on a tick", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` ` +
          `(or set LIFEQUEST_DEV_PORT) to include this e2e`,
      );
      return;
    }

    const code = await runDriver();
    assert.equal(code, 0, "the today-practices driver reported a failure");
    assert.ok(fs.existsSync(REPORT), `the driver wrote no report at ${REPORT}`);

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(report.pass, true, `the report failed: ${report.failures.join("; ")}`);
    assert.deepEqual(report.failures, []);
    assert.ok(report.what.includes("practices"), "the report does not say what was judged");
    assert.ok(report.skin.name, "the harness painted no skin");
    assert.equal(report.skin.applied, report.skin.name, "the harness painted the wrong skin");

    // ── the claims, in the contract's order, all held ─────────────────────────
    assert.deepEqual(
      report.checks.scenarios.map((scenario) => scenario.name),
      SCENARIOS,
      "the driver's claims moved",
    );
    assert.deepEqual(report.scenarioOrder, SCENARIOS, "the report's own order moved");
    for (const scenario of report.checks.scenarios) {
      assert.equal(scenario.pass, true, `${scenario.name}: ${scenario.detail}`);
    }

    const expectations = report.checks.expectations;
    assert.match(expectations.today, /^\d{4}-\d{2}-\d{2}$/, "the reference day is not an ISO date");
    assert.equal(expectations.card.count, 3, "the fixture no longer has three active habits");

    // ── 1. one row per active habit, in attention order, with a real tick ────
    const card = report.checks.card.overview;
    assert.equal(card.present, true, "the Today's practices card did not render");
    assert.equal(card.route.home, true, "the harness did not land on the Dashboard");
    assert.ok((card.heading ?? "").includes("practices"), `the heading is ${JSON.stringify(card.heading)}`);
    assert.equal(card.rowCount, expectations.card.count, "the card did not draw one row per active habit");
    assert.equal(card.pausedInDom, false, "the paused habit drew a row");
    assert.deepEqual(
      card.rows.map((row) => row.id),
      expectations.card.rows.map((row) => row.habitId),
      "the card's attention order moved (daily, weekly, then alphabetical)",
    );
    for (const [index, want] of expectations.card.rows.entries()) {
      const row = card.rows[index];
      assert.ok(row, `the card is missing ${want.habitId} (${want.habit})`);
      assert.equal(row.name, want.habit, `${want.habitId}: the row's name moved`);
      assert.ok(row.checkbox, `${want.habitId}: the row has no checkbox`);
      assert.equal(
        row.checkbox?.testid,
        `practice-done-${want.habitId}`,
        `${want.habitId}: the checkbox is not the card's own control`,
      );
      assert.ok(
        (row.checkbox?.label ?? "").includes(want.habit),
        `${want.habitId}: the checkbox's label is ${JSON.stringify(row.checkbox?.label)}`,
      );
      assert.equal(row.checkbox?.title, "Mark done", `${want.habitId}: the title moved`);
      assert.ok(
        (row.checkbox?.cls ?? "").split(/\s+/).includes("home-task-row__check"),
        `${want.habitId}: the tick is not the shipped task-row checkbox`,
      );
      assert.equal(row.checkbox?.type, "checkbox", `${want.habitId}: the tick is not a real input`);
      assert.ok((row.checkbox?.tabIndex ?? -1) >= 0, `${want.habitId}: the tick is not in the tab order`);
      assert.equal(
        row.checkbox?.checked,
        want.doneToday,
        `${want.habitId}: the box's state does not match the log (expected ${want.doneToday})`,
      );
      assert.ok(
        (row.meta ?? "").toLowerCase().includes(want.frequency.toLowerCase()),
        `${want.habitId}: the row does not name its frequency`,
      );
    }
    // The habit with only yesterday's and tomorrow's rows must start unchecked.
    const meditated = expectations.card.rows.find((row) => row.habit === "Meditate");
    assert.ok(meditated, "the fixture lost the yesterday/tomorrow-only habit");
    assert.equal(meditated?.doneToday, false, "a row dated yesterday or tomorrow ticked today's box");
    // The house geometry.
    assert.ok(
      (card.headingBox?.bottom ?? Infinity) <= (card.rows[0]?.rowBox.top ?? -Infinity) + 1,
      "the heading is not above the first row",
    );
    for (const [index, row] of card.rows.entries()) {
      if (index > 0) {
        assert.ok(
          row.rowBox.top >= card.rows[index - 1].rowBox.bottom - 1,
          `${row.id}: the rows are not stacked in order`,
        );
      }
      assert.ok(row.boxBox && row.nameBox, `${row.id}: the tick and name were not measured`);
      assert.ok(
        (row.boxBox?.right ?? Infinity) <= (row.nameBox?.left ?? -Infinity) + 1,
        `${row.id}: the tick is not left of the name`,
      );
      assert.ok(
        (row.boxBox?.top ?? Infinity) < (row.nameBox?.bottom ?? -Infinity) &&
          (row.nameBox?.top ?? Infinity) < (row.boxBox?.bottom ?? -Infinity),
        `${row.id}: the tick is not on the name's line`,
      );
      assert.ok(
        (row.rowBox.left ?? -Infinity) >= (card.cardBox?.left ?? Infinity) - 0.5 &&
          (row.rowBox.right ?? Infinity) <= (card.cardBox?.right ?? -Infinity) + 0.5,
        `${row.id}: the row spills out of the card`,
      );
    }
    assert.ok(
      (card.cardBox?.left ?? -Infinity) >= (card.gridBox?.left ?? Infinity) - 1 &&
        (card.cardBox?.right ?? Infinity) <= (card.gridBox?.right ?? -Infinity) + 1,
      "the card spills out of the board",
    );

    // ── 2. a tick appends one dated row, and the box reads checked ────────────
    const tick = report.checks.tick;
    const columns = expectations.logColumns;
    assert.equal(tick.writes.length, 1, `a tick sent ${tick.writes.length} log writes`);
    assert.equal(tick.writes[0]?.dbId, expectations.databases.logId, "the tick wrote the wrong database");
    assert.equal(
      tick.writes[0]?.domainSlug,
      expectations.databases.areaSlug,
      "the tick wrote the wrong area",
    );
    assert.equal(
      tick.writes[0]?.input?.cells[columns.date],
      expectations.today,
      "the tick did not date the row today (local day)",
    );
    assert.equal(
      tick.writes[0]?.input?.cells[columns.practice],
      expectations.card.otherKind.habit,
      "the tick did not write the habit's name",
    );
    assert.equal(
      tick.writes[0]?.input?.cells[columns.kind],
      expectations.card.otherKind.kind,
      "the tick wrote a kind the column does not offer",
    );
    assert.equal(tick.appended.length, 1, "the log does not hold exactly one new row for today");
    assert.equal(
      tick.lastDoneWrites.length,
      1,
      "the convenience last_done write is missing",
    );
    assert.equal(
      tick.lastDoneWrites[0]?.input?.id,
      expectations.card.otherKind.habitId,
      "last_done was written to the wrong habit",
    );
    assert.equal(tick.mountStable, true, "the tick reloaded the page instead of re-reading the card");
    const tickedRow = report.checks.card.afterTick.rows.find(
      (row) => row.id === expectations.card.otherKind.habitId,
    );
    assert.equal(tickedRow?.checkbox?.checked, true, "the box did not read checked after the write");
    assert.equal(
      report.checks.card.afterTick.rowCount,
      expectations.card.count,
      "a ticked habit left the card",
    );

    // ── 3. untick deletes only today's row; a re-tick maps its kind ──────────
    const untick = report.checks.untick;
    assert.equal(untick.deleted.length, 1, `an untick deleted ${untick.deleted.length} rows`);
    assert.equal(
      untick.deleted[0]?.rowId,
      "p-walk-today",
      "the untick did not delete the row the card read for today",
    );
    assert.ok(
      untick.survivors.includes("p-meditate-yesterday"),
      "the untick deleted yesterday's row",
    );
    assert.ok(
      untick.survivors.includes("p-meditate-tomorrow"),
      "the untick deleted a row dated tomorrow",
    );
    assert.equal(
      untick.clearedLastDone,
      null,
      "last_done was left pointing at a deleted row with no earlier history",
    );
    // The re-tick writes the log row and refreshes last_done; the LOG write is
    // the one this claim is about, so it is counted by its database.
    const retickLog = untick.retickWrites.filter(
      (write) =>
        write.method === "dbUpsertRow" && write.dbId === expectations.databases.logId,
    );
    assert.equal(retickLog.length, 1, `the re-tick sent ${retickLog.length} log writes`);
    assert.equal(
      retickLog[0]?.input?.cells[columns.date],
      expectations.today,
      "the re-tick did not date its row today",
    );
    assert.equal(
      retickLog[0]?.input?.cells[columns.practice],
      expectations.card.checkable.habit,
      "the re-tick wrote the wrong practice",
    );
    assert.equal(
      retickLog[0]?.input?.cells[columns.kind],
      expectations.card.checkable.kind,
      "the re-tick did not map the habit's name to a kind the column offers",
    );
    assert.equal(untick.retickRows.length, 1, "the re-tick did not leave exactly one row for today");

    // ── 4. a locked board draws no checkbox at all ───────────────────────────
    const locked = report.checks.card.locked;
    assert.equal(locked.rowCount, expectations.card.count, "the locked card did not list the habits");
    assert.equal(locked.checkboxCount, 0, "a locked board drew a checkbox");
    assert.equal(locked.practiceDoneCount, 0, "a locked board drew a practice-done control");
    assert.ok(
      locked.rows.every((row) => row.name !== null),
      "the locked card lost its habit names",
    );

    // ── 5. no database, or no active habit: one soft line ────────────────────
    const soft = report.checks.softEmpty;
    assert.ok(
      (soft.noDatabase ?? "").includes("No Habits or Daily practices database"),
      `the no-database card says ${JSON.stringify(soft.noDatabase)}`,
    );
    assert.equal(soft.noActiveHabit, "No active habits today.", "the no-active-habit line moved");
    for (const sample of [report.checks.card.noDatabase, report.checks.card.noActiveHabit]) {
      assert.equal(sample.rowCount, 0, "a soft-empty card drew rows");
      assert.equal(sample.emptyCount, 1, "a soft-empty card drew more than one line");
      assert.equal(sample.checkboxCount, 0, "a soft-empty card drew a checkbox");
    }

    // ── 6. a refused write is printed on the card ────────────────────────────
    assert.equal(
      report.checks.refused.writes.length,
      1,
      "the refused mount did not attempt exactly one write",
    );
    assert.ok(
      (report.checks.refused.alert ?? "").includes(expectations.writeError),
      `a refused write printed ${JSON.stringify(report.checks.refused.alert)}`,
    );
    assert.equal(report.checks.card.refused.alertCount, 1, "the card drew more than one error line");

    // ── 7. a second press in flight writes nothing ───────────────────────────
    assert.equal(
      report.checks.oneWriteInFlight.writes.filter((write) => write.method === "dbUpsertRow" && write.dbId === expectations.databases.logId).length,
      1,
      "two presses in flight appended more than one row",
    );
    assert.equal(
      report.checks.oneWriteInFlight.todayRows.length,
      1,
      "the log holds more than one row for the double-pressed habit",
    );

    // ── 8. the tables are resolved from the board's own area ─────────────────
    assert.ok(
      report.checks.boardArea.overviewCalls.length > 0 &&
        report.checks.boardArea.overviewCalls.every((call) => call === null),
      `the Overview board asked dbList(${JSON.stringify(report.checks.boardArea.overviewCalls)})`,
    );
    assert.ok(
      report.checks.boardArea.healthCalls.length > 0 &&
        report.checks.boardArea.healthCalls.every((call) => call === "health"),
      `the Health board asked dbList(${JSON.stringify(report.checks.boardArea.healthCalls)})`,
    );
    assert.ok(
      (report.checks.card.healthBoard.pageTitle ?? "").includes("Health"),
      `the Health board did not render (title ${JSON.stringify(
        report.checks.card.healthBoard.pageTitle,
      )})`,
    );

    // ── 9. nothing stray happened ────────────────────────────────────────────
    assert.deepEqual(
      report.checks.unexpectedBridgeCalls,
      [],
      "the page reached for a bridge method this harness does not model",
    );
    assert.deepEqual(report.checks.consoleErrors, [], "the page logged a console error");

    // ── the artifact: real pictures ──────────────────────────────────────────
    for (const shot of SHOTS) {
      assert.ok(fs.existsSync(shot), `the driver captured no ${path.basename(shot)}`);
      assert.ok(
        fs.statSync(shot).size > 2_000,
        `${path.basename(shot)} is too small to be a picture`,
      );
      const size = pngSize(shot);
      assert.ok(
        size.width >= 800 && size.height >= 500,
        `${path.basename(shot)} is ${size.width}x${size.height}, too small to show the shipped screen`,
      );
    }
  });
});
