/**
 * Drives the Dashboard's TODAY'S PRACTICES card in a real Electron window and
 * turns what the shipped page actually renders into
 * `e2e/artifacts/today-practices.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`), or through
 * `/root/.local/bin/lifequest-e2e <checkout> tests/today-practices-card-e2e.test.ts`:
 *
 *   node e2e/today-practices.electron.mjs
 *
 * Exit code 0 = every claim held. The JSON report and the screenshots are the
 * repeatable artifact.
 *
 * The claims, in the contract's order, and what makes each falsifiable:
 *
 *  1. `card-rows`       — the real HomePage draws ONE card for the pin, with one
 *                         row per ACTIVE habit and none for the paused one. The
 *                         rows are in the engine's attention order (daily first,
 *                         then weekly, then alphabetical), each carries the
 *                         shipped `.home-task-row__check` input with an
 *                         aria-label naming its habit and title "Mark done", and
 *                         the box starts CHECKED only for the habit with a
 *                         practice row dated today — the habit whose only rows
 *                         are yesterday's and tomorrow's starts unchecked. The
 *                         measured geometry is the house shape: the heading is
 *                         above the rows, the rows run top-to-bottom in order,
 *                         each checkbox sits left of its name on the same line,
 *                         no row leaves the card's box, and the checkbox is a real
 *                         input that takes focus. The fixture also publishes the
 *                         paused habit, so the claim queries its absence by id.
 *  2. `tick-appends`    — pressing an unchecked box writes EXACTLY ONE
 *                         `dbUpsertRow` to the Daily practices database with
 *                         today's date, the habit's own name and the kind the
 *                         column offers ("other" for this habit), refreshes the
 *                         habit's `last_done` beside it, and the box reads CHECKED
 *                         without a page reload (the mount stamp proves no
 *                         navigation). The row count does not move: a habit is a
 *                         definition, not a card that leaves when done.
 *  3. `untick-deletes`  — pressing the checked box deletes EXACTLY the row the
 *                         card read for today and nothing else: the yesterday and
 *                         tomorrow rows survive, the box reads unchecked, and
 *                         `last_done` clears because no earlier row is left. A
 *                         second tick re-appends one row, dated today, with the
 *                         kind MAPPED from the habit's name ("walk"), and the box
 *                         reads checked again.
 *  4. `locked-read-only`— a locked board draws the same rows with NO checkbox at
 *                         all: the card is a list there. Counted two ways — the
 *                         number of checkboxes inside the card, and the specific
 *                         `practice-done-*` testids — so reverting the flag
 *                         cannot pass.
 *  5. `soft-empty`      — no databases in the area, and an area whose habits are
 *                         all inactive, each draw exactly ONE soft line under the
 *                         heading and no rows and no checkboxes.
 *  6. `refused-write`   — a refused write prints its reason on the card in
 *                         `.form-error[role="alert"]`, the box stays unchecked,
 *                         and the log is unchanged: a failure is visible, never
 *                         a silent success.
 *  7. `one-write-in-flight` — two presses on one box while the first write is
 *                         still in flight leave ONE dated row. The second press
 *                         is ignored, not queued.
 *  8. `board-area`      — the pin carries no table ids and no area. On the
 *                         Overview board the card asks `dbList(null)`; on the
 *                         Health board it asks `dbList("health")`; both draw the
 *                         same habits, because the card resolves its tables per
 *                         board and hardcodes no id.
 *  9. `clean`           — no console error and no unmodelled bridge call.
 *
 * NOT covered here: the engine's own rules (that is
 * `tests/practices-engine-e2e.test.ts`), and the dashboard's card framing
 * (`dashboard-tile` owns the tile grid).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// A hidden window that stops painting stops firing requestAnimationFrame, and a
// rig that waits on a frame then hangs until its watchdog instead of failing.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/today-practices.html";

/** The contract's scenario order. The test wrapper asserts it exactly. */
const SCENARIO_ORDER = [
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

const errors = [];
const scenarios = [];

function failure(message) {
  errors.push(message);
  return message;
}

function check(name, pass, detail) {
  scenarios.push({ name, pass: Boolean(pass), detail: detail ?? null });
  if (!pass) failure(`${name}: ${detail ?? "failed"}`);
  return Boolean(pass);
}

function waitFor(win, expression, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = async () => {
      let value;
      try {
        value = await win.webContents.executeJavaScript(expression);
      } catch {
        value = undefined;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out waiting for ${label}`));
        return;
      }
      setTimeout(poll, 50);
    };
    void poll();
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for a painted frame, with a floor — a hidden window may throttle rAF. */
function settleFrames(win) {
  return win.webContents.executeJavaScript(
    `new Promise((resolve) => {
       let frames = 0;
       const tick = () => { frames += 1; if (frames >= 3) resolve(true); else requestAnimationFrame(tick); };
       requestAnimationFrame(tick);
       setTimeout(() => resolve(false), 400);
     })`,
  );
}

function step(name) {
  console.log(`… ${name}`);
}

/** A real pointer press at the centre of a selector, after proving it is hit-testable. */
async function clickSelector(win, selector) {
  await win.webContents.executeJavaScript(
    `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "nearest", inline: "nearest" })`,
  );
  await settleFrames(win);
  await sleep(60);
  const point = await win.webContents.executeJavaScript(
    `(() => {
       const el = document.querySelector(${JSON.stringify(selector)});
       if (!el) return null;
       const r = el.getBoundingClientRect();
       const x = r.left + r.width / 2;
       const y = r.top + r.height / 2;
       const hit = document.elementFromPoint(x, y);
       return { x, y, lands: Boolean(hit && (hit === el || el.contains(hit))) };
     })()`,
  );
  if (!point) throw new Error(`no element for ${selector}`);
  if (!point.lands) throw new Error(`${selector} is not hit-testable at its centre`);
  win.webContents.sendInputEvent({ type: "mouseDown", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(30);
  win.webContents.sendInputEvent({ type: "mouseUp", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(120);
}

async function sample(win, expression, name) {
  const value = await win.webContents.executeJavaScript(expression);
  if (!value) throw new Error(`${name}: no sample`);
  return value;
}

// ── What the page actually renders ────────────────────────────────────────────
const CARD_SAMPLE = `(() => {
  const text = (el) => (el ? (el.textContent || "").trim() : null);
  const round = (n) => Math.round(n * 10) / 10;
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: round(r.top), bottom: round(r.bottom), left: round(r.left), right: round(r.right), width: round(r.width), height: round(r.height) };
  };
  const card = document.querySelector('[data-testid="today-practices-card"]');
  const rows = [...document.querySelectorAll('[data-testid^="practice-row-"]')].map((row) => {
    const checkbox = row.querySelector('input[type="checkbox"]');
    const name = row.querySelector('.home-practice-row__name');
    const meta = row.querySelector('.home-practice-row__meta');
    return {
      id: row.getAttribute('data-habit-id'),
      testid: row.getAttribute('data-testid'),
      done: row.getAttribute('data-done'),
      text: text(row),
      name: text(name),
      meta: text(meta),
      checkbox: checkbox
        ? {
            testid: checkbox.getAttribute('data-testid'),
            label: checkbox.getAttribute('aria-label'),
            title: checkbox.getAttribute('title'),
            cls: checkbox.className,
            type: checkbox.type,
            checked: checkbox.checked,
            disabled: checkbox.disabled,
            tabIndex: checkbox.tabIndex,
          }
        : null,
      rowBox: box(row),
      boxBox: box(checkbox),
      nameBox: box(name),
    };
  });
  const heading = card?.querySelector('h2');
  const grid = document.querySelector('.home-dashboard__grid');
  return {
    present: Boolean(card),
    heading: text(heading),
    rowCount: rows.length,
    rows,
    cardBox: box(card),
    gridBox: box(grid),
    headingBox: box(heading),
    empty: text(card?.querySelector('[data-testid="today-practices-empty"]')),
    emptyCount: card ? card.querySelectorAll('[data-testid="today-practices-empty"]').length : 0,
    alert: text(card?.querySelector('.form-error[role="alert"]')),
    alertCount: card ? card.querySelectorAll('.form-error[role="alert"]').length : 0,
    checkboxCount: card ? card.querySelectorAll('input[type="checkbox"]').length : 0,
    practiceDoneCount: card ? card.querySelectorAll('[data-testid^="practice-done-"]').length : 0,
    pausedInDom: Boolean(document.querySelector('[data-testid="practice-row-h-plunge"]')),
    pageTitle: text(document.querySelector('.home-dashboard__title')),
    route: { home: Boolean(document.querySelector('.home-dashboard')) },
  };
})()`;

function commands(win, name) {
  return win.webContents.executeJavaScript(`window.${name} ?? []`);
}

const writes = (win) => commands(win, "todayPracticesWrites");
const dbListCalls = (win) => commands(win, "todayPracticesDbListCalls");
const state = (win) => win.webContents.executeJavaScript("window.todayPracticesState()");
const mountStamp = (win) =>
  win.webContents.executeJavaScript("window.todayPracticesMountStamp ?? null");

async function shoot(win, name) {
  fs.mkdirSync(artifactsDir, { recursive: true });
  await settleFrames(win);
  await sleep(200);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, name), image.toPNG());
    return true;
  } catch (error) {
    console.log(`[${name} skipped] ${error}`);
    return false;
  }
}

let loads = 0;

/**
 * A fresh harness mount at `/home`, settled until the card has drawn what this
 * mount expects. `ready` is a page expression the caller needs to be true.
 */
async function loadCard(win, query = "", ready = null) {
  loads += 1;
  await win.loadURL(`${url}?v=${Date.now()}-${loads}${query}`);
  await waitFor(win, "Boolean(window.todayPracticesReady)", "todayPracticesReady");
  await waitFor(
    win,
    `document.querySelector('[data-testid="today-practices-card"]') !== null`,
    "the Today's practices card to render",
  );
  if (ready) await waitFor(win, ready, `the card to settle for ${query || "the Overview mount"}`);
  await settleFrames(win);
  await sleep(180);
  const expected = await win.webContents.executeJavaScript(
    "window.todayPracticesExpectations",
  );
  return expected;
}

const rowOf = (rows, id) => rows.find((row) => row.id === id) ?? null;

/** Filled once the window exists, so a crash can still say what the page logged. */
let activeWindow = null;
const consoleErrors = [];

/**
 * A run that throws mid-way still leaves an artifact: the claims that held, the
 * one that did not, the exception, and the console errors. A rig whose only
 * output on failure is an exit code makes the next run a guess.
 */
async function writeCrashReport(error) {
  const unexpectedBridgeCalls = [];
  if (activeWindow && !activeWindow.isDestroyed()) {
    try {
      const calls = await activeWindow.webContents.executeJavaScript(
        "window.todayPracticesUnexpectedCalls ?? []",
      );
      unexpectedBridgeCalls.push(...calls);
    } catch {
      // The page is gone; the report still records the exception.
    }
  }
  const report = {
    pass: false,
    failures: [...errors, String(error && error.stack ? error.stack : error)],
    what: "the shipped Today's practices card — the driver stopped before every claim had run",
    scenarioOrder: SCENARIO_ORDER,
    error: String(error && error.stack ? error.stack : error),
    checks: { scenarios, unexpectedBridgeCalls, consoleErrors },
    generatedAt: new Date().toISOString(),
  };
  try {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, "today-practices.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
  } catch (writeError) {
    console.error(`could not write the crash report: ${writeError}`);
  }
}

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: 1280,
    height: 1000,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `today-practices-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(1280, 1000);
  win.showInactive();
  activeWindow = win;

  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  // ── 1. the card on the Overview board ──────────────────────────────────────
  step("card-rows");
  const expected = await loadCard(
    win,
    "",
    `document.querySelectorAll('[data-testid^="practice-row-"]').length === window.todayPracticesExpectations.card.count`,
  );
  // Every dbList call the Overview mount made (two under StrictMode's double
  // effect) must ask for "no area", because the pin carries none.
  const overviewListCalls = await dbListCalls(win);
  const skin = await win.webContents.executeJavaScript(
    "({ name: window.todayPracticesSkin, applied: document.documentElement.dataset.skin ?? null })",
  );
  const card = await sample(win, CARD_SAMPLE, "card");
  // The checkbox is a REAL input in the tab order, proven by focusing it.
  const focusWorks = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-testid="practice-done-h-meditate"]');
    if (!el) return false;
    el.focus();
    return document.activeElement === el;
  })()`);
  await shoot(win, "today-practices-card.png");

  const expectedRows = expected.card.rows;
  const rowsMatch =
    card.rowCount === expectedRows.length &&
    expectedRows.every((want, index) => {
      const row = card.rows[index];
      if (!row) return false;
      return (
        row.id === want.habitId &&
        row.name === want.habit &&
        row.checkbox !== null &&
        row.checkbox.testid === `practice-done-${want.habitId}` &&
        (row.checkbox.label ?? "").includes(want.habit) &&
        row.checkbox.title === "Mark done" &&
        row.checkbox.cls.split(/\\s+/).includes("home-task-row__check") &&
        row.checkbox.type === "checkbox" &&
        row.checkbox.checked === want.doneToday &&
        row.checkbox.disabled === false &&
        (row.meta ?? "").toLowerCase().includes(want.frequency.toLowerCase()) &&
        (want.target === "" || (row.meta ?? "").includes(want.target))
      );
    });

  // House-style geometry: heading above rows, rows in order, tick left of the
  // name on the same line, every row inside the card, the card inside the board.
  const cardBox = card.cardBox;
  const geometry = {
    headingAbove:
      card.headingBox !== null && card.rows[0]?.rowBox
        ? card.headingBox.bottom <= card.rows[0].rowBox.top + 1
        : false,
    rowsStacked: card.rows.every(
      (row, index) => index === 0 || row.rowBox.top >= card.rows[index - 1].rowBox.bottom - 1,
    ),
    tickLeftOfName: card.rows.every(
      (row) =>
        row.boxBox !== null &&
        row.nameBox !== null &&
        row.boxBox.right <= row.nameBox.left + 1 &&
        row.boxBox.top < row.nameBox.bottom &&
        row.nameBox.top < row.boxBox.bottom,
    ),
    rowsInsideCard: card.rows.every(
      (row) =>
        cardBox !== null &&
        row.rowBox.left >= cardBox.left - 0.5 &&
        row.rowBox.right <= cardBox.right + 0.5,
    ),
    cardInsideBoard:
      cardBox !== null &&
      card.gridBox !== null &&
      cardBox.left >= card.gridBox.left - 1 &&
      cardBox.right <= card.gridBox.right + 1,
  };
  check(
    "card-rows",
    card.present &&
      card.route.home &&
      rowsMatch &&
      expected.card.paused.habitId !== undefined &&
      card.pausedInDom === false &&
      rowOf(card.rows, expected.card.paused.habitId) === null &&
      focusWorks &&
      Object.values(geometry).every(Boolean),
    `heading ${JSON.stringify(card.heading)} rows ${JSON.stringify(
      card.rows.map((row) => [
        row.id,
        row.name,
        row.meta,
        row.checkbox ? [row.checkbox.checked, row.checkbox.label] : null,
      ]),
    )} expected ${JSON.stringify(expectedRows)}; paused in DOM=${card.pausedInDom}; ` +
      `focus=${focusWorks}; geometry ${JSON.stringify(geometry)}; boxes ` +
      `${JSON.stringify({ card: cardBox, grid: card.gridBox, heading: card.headingBox })}`,
  );

  // ── 2. a tick appends one dated row and the box reads checked ──────────────
  step("tick-appends");
  const tickMount = await loadCard(
    win,
    "",
    `document.querySelectorAll('[data-testid^="practice-row-"]').length === window.todayPracticesExpectations.card.count`,
  );
  const stampBeforeTick = await mountStamp(win);
  const tickWritesBefore = (await writes(win)).length;
  await clickSelector(win, `[data-testid="practice-done-${tickMount.card.otherKind.habitId}"]`);
  const ticked = tickMount.card.otherKind;
  await waitFor(
    win,
    `document.querySelector('[data-testid="practice-done-${ticked.habitId}"]')?.checked === true`,
    "the ticked box to read checked",
  );
  const tickWrites = (await writes(win)).slice(tickWritesBefore);
  const logWrites = tickWrites.filter(
    (write) => write.method === "dbUpsertRow" && write.dbId === tickMount.databases.logId,
  );
  const habitWrites = tickWrites.filter(
    (write) => write.method === "dbUpsertRow" && write.dbId === tickMount.databases.habitsId,
  );
  const stampAfterTick = await mountStamp(win);
  const tickedCard = await sample(win, CARD_SAMPLE, "card-after-tick");
  const tickedStore = await state(win);
  const tickedRow = rowOf(tickedCard.rows, ticked.habitId);
  const columns = tickMount.logColumns;
  const appended = tickedStore.log.filter(
    (row) =>
      row.cells[columns.date] === tickMount.today &&
      row.cells[columns.practice] === ticked.habit,
  );
  const lastDone = (tickedStore.habits.find((row) => row.id === ticked.habitId) ?? {}).cells?.[
    tickMount.habitsColumns.lastDone
  ];
  check(
    "tick-appends",
    logWrites.length === 1 &&
      logWrites[0].domainSlug === tickMount.databases.areaSlug &&
      logWrites[0].input.cells[columns.date] === tickMount.today &&
      logWrites[0].input.cells[columns.practice] === ticked.habit &&
      logWrites[0].input.cells[columns.kind] === ticked.kind &&
      appended.length === 1 &&
      tickedRow?.checkbox?.checked === true &&
      tickedCard.rowCount === tickMount.card.count &&
      stampBeforeTick === stampAfterTick &&
      habitWrites.length === 1 &&
      habitWrites[0].input.id === ticked.habitId &&
      lastDone === tickMount.today,
    `log writes ${JSON.stringify(logWrites)}; appended ${JSON.stringify(appended)}; ` +
      `box ${JSON.stringify(tickedRow?.checkbox)}; rows ${tickedCard.rowCount}/${tickMount.card.count}; ` +
      `mount ${stampBeforeTick}→${stampAfterTick}; last_done writes ${JSON.stringify(habitWrites)}; ` +
      `stored last_done=${JSON.stringify(lastDone)}`,
  );

  // ── 3. untick deletes exactly today's row, then a tick maps its kind ───────
  step("untick-deletes");
  const checkable = tickMount.card.checkable;
  // The row id the card reads for today, from the fixture's own expectations:
  // this is the id the untick must target, and no other.
  const ownTodayRowId =
    tickMount.card.rows.find((row) => row.habitId === checkable.habitId)?.practiceRowId ?? null;
  const untickWritesBefore = (await writes(win)).length;
  await clickSelector(win, `[data-testid="practice-done-${checkable.habitId}"]`);
  await waitFor(
    win,
    `document.querySelector('[data-testid="practice-done-${checkable.habitId}"]')?.checked === false`,
    "the unticked box to read unchecked",
  );
  const untickWrites = (await writes(win)).slice(untickWritesBefore);
  const untickStore = await state(win);
  const deleted = untickWrites.filter((write) => write.method === "dbDeleteRow");
  const survivingIds = untickStore.log.map((row) => row.id);
  const clearedLastDone = (untickStore.habits.find((row) => row.id === checkable.habitId) ?? {})
    .cells?.[tickMount.habitsColumns.lastDone];

  const retickWritesBefore = (await writes(win)).length;
  await clickSelector(win, `[data-testid="practice-done-${checkable.habitId}"]`);
  await waitFor(
    win,
    `document.querySelector('[data-testid="practice-done-${checkable.habitId}"]')?.checked === true`,
    "the re-ticked box to read checked",
  );
  const retickWrites = (await writes(win)).slice(retickWritesBefore);
  const retickLog = retickWrites.filter(
    (write) => write.method === "dbUpsertRow" && write.dbId === tickMount.databases.logId,
  );
  const retickStore = await state(win);
  const retickRows = retickStore.log.filter(
    (row) =>
      row.cells[columns.date] === tickMount.today &&
      row.cells[columns.practice] === checkable.habit,
  );
  const untickClaim = {
    rowId: ownTodayRowId === "p-walk-today",
    oneDelete: deleted.length === 1,
    deletedToday: deleted[0]?.rowId === "p-walk-today",
    yesterdaySurvives: survivingIds.includes("p-meditate-yesterday"),
    tomorrowSurvives: survivingIds.includes("p-meditate-tomorrow"),
    todayGone: !survivingIds.includes("p-walk-today"),
    lastDoneCleared: clearedLastDone === undefined,
    retickOnce: retickLog.length === 1,
    retickDate: retickLog[0]?.input?.cells[columns.date] === tickMount.today,
    retickPractice: retickLog[0]?.input?.cells[columns.practice] === checkable.habit,
    retickKind: retickLog[0]?.input?.cells[columns.kind] === checkable.kind,
    retickOneRow: retickRows.length === 1,
  };
  check(
    "untick-deletes",
    Object.values(untickClaim).every(Boolean),
    `claim ${JSON.stringify(untickClaim)}; deleted ${JSON.stringify(deleted)}; ` +
      `survivors ${JSON.stringify(survivingIds)}; ` +
      `cleared last_done=${JSON.stringify(clearedLastDone)}; retick writes ` +
      `${JSON.stringify(retickLog)}; today's rows ${JSON.stringify(retickRows)}`,
  );

  // ── 4. a locked board draws no checkbox at all ─────────────────────────────
  step("locked-read-only");
  await loadCard(
    win,
    "&locked=1",
    `document.querySelectorAll('[data-testid^="practice-row-"]').length === window.todayPracticesExpectations.card.count`,
  );
  const lockedCard = await sample(win, CARD_SAMPLE, "card-locked");
  await shoot(win, "today-practices-locked.png");
  check(
    "locked-read-only",
    lockedCard.present &&
      lockedCard.rowCount === lockedCard.rows.length &&
      lockedCard.rowCount === expected.card.count &&
      lockedCard.checkboxCount === 0 &&
      lockedCard.practiceDoneCount === 0 &&
      lockedCard.rows.every((row) => row.name !== null) &&
      lockedCard.pageTitle !== null,
    `rows ${lockedCard.rowCount}; checkboxes ${lockedCard.checkboxCount}; ` +
      `practice-done testids ${lockedCard.practiceDoneCount}; ` +
      `rows ${JSON.stringify(lockedCard.rows.map((row) => [row.id, row.name]))}`,
  );

  // ── 5. no database, or no active habit: one soft line ──────────────────────
  step("soft-empty");
  const noDb = await loadCard(
    win,
    "&db=none",
    `document.querySelector('[data-testid="today-practices-empty"]') !== null`,
  );
  const noDbCard = await sample(win, CARD_SAMPLE, "card-no-database");
  await shoot(win, "today-practices-empty.png");
  const inactive = await loadCard(
    win,
    "&habits=inactive",
    `document.querySelector('[data-testid="today-practices-empty"]') !== null`,
  );
  const inactiveCard = await sample(win, CARD_SAMPLE, "card-no-active-habit");
  check(
    "soft-empty",
    noDbCard.present &&
      noDbCard.rowCount === 0 &&
      noDbCard.emptyCount === 1 &&
      (noDbCard.empty ?? "").includes("No Habits or Daily practices database") &&
      noDbCard.checkboxCount === 0 &&
      inactiveCard.present &&
      inactiveCard.rowCount === 0 &&
      inactiveCard.emptyCount === 1 &&
      inactiveCard.empty === "No active habits today." &&
      inactiveCard.checkboxCount === 0,
    `no database: ${JSON.stringify(noDbCard.empty)} (${noDbCard.emptyCount}); ` +
      `no active habit: ${JSON.stringify(inactiveCard.empty)} (${inactiveCard.emptyCount})`,
  );

  // ── 6. a refused write is printed, never swallowed ─────────────────────────
  step("refused-write");
  const refuseMount = await loadCard(
    win,
    "&write=refuse",
    `document.querySelectorAll('[data-testid^="practice-row-"]').length === window.todayPracticesExpectations.card.count`,
  );
  const refuseWritesBefore = (await writes(win)).length;
  const refuseLogBefore = (await state(win)).log.length;
  await clickSelector(win, `[data-testid="practice-done-${refuseMount.card.otherKind.habitId}"]`);
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="today-practices-card"] .form-error[role="alert"]'))`,
    "the refusal line on the card",
  );
  const refusedWrites = (await writes(win)).slice(refuseWritesBefore);
  const refusedCard = await sample(win, CARD_SAMPLE, "card-refused");
  const refuseLogAfter = (await state(win)).log.length;
  const refusedRow = rowOf(refusedCard.rows, refuseMount.card.otherKind.habitId);
  check(
    "refused-write",
    refusedWrites.filter((write) => write.method === "dbUpsertRow").length === 1 &&
      (refusedCard.alert ?? "").includes(refuseMount.writeError) &&
      refusedCard.alertCount === 1 &&
      refusedRow?.checkbox?.checked === false &&
      refuseLogAfter === refuseLogBefore,
    `attempted ${JSON.stringify(refusedWrites)}; alert=${JSON.stringify(refusedCard.alert)}; ` +
      `box ${JSON.stringify(refusedRow?.checkbox)}; log ${refuseLogBefore}→${refuseLogAfter}`,
  );

  // ── 7. a second press while the write is in flight is ignored ──────────────
  step("one-write-in-flight");
  const slowMount = await loadCard(
    win,
    "&write=slow",
    `document.querySelectorAll('[data-testid^="practice-row-"]').length === window.todayPracticesExpectations.card.count`,
  );
  const slowBefore = (await writes(win)).length;
  const slowId = slowMount.card.otherKind.habitId;
  await clickSelector(win, `[data-testid="practice-done-${slowId}"]`);
  // The same box, 80ms later, while the first write is held by the harness.
  await sleep(80);
  await clickSelector(win, `[data-testid="practice-done-${slowId}"]`);
  await waitFor(
    win,
    `document.querySelector('[data-testid="practice-done-${slowId}"]')?.checked === true`,
    "the slow tick to land",
  );
  await settleFrames(win);
  await sleep(400);
  const slowWrites = (await writes(win)).slice(slowBefore);
  const slowStore = await state(win);
  const slowToday = slowStore.log.filter(
    (row) =>
      row.cells[columns.date] === slowMount.today &&
      row.cells[columns.practice] === slowMount.card.otherKind.habit,
  );
  check(
    "one-write-in-flight",
    slowWrites.filter((write) => write.method === "dbUpsertRow" && write.dbId === slowMount.databases.logId)
      .length === 1 &&
      slowToday.length === 1,
    `writes ${JSON.stringify(slowWrites)}; today's rows ${JSON.stringify(slowToday)}`,
  );

  // ── 8. the pin carries no area: the card resolves per board ────────────────
  step("board-area");
  const healthMount = await loadCard(
    win,
    "&lens=health",
    `document.querySelectorAll('[data-testid^="practice-row-"]').length === window.todayPracticesExpectations.card.count`,
  );
  // The harness's call log belongs to the document, so it restarts with this
  // mount: every call it holds was made by the Health board's card.
  const healthCalls = await dbListCalls(win);
  const healthCard = await sample(win, CARD_SAMPLE, "card-health-board");
  check(
    "board-area",
    overviewListCalls.length > 0 &&
      overviewListCalls.every((call) => call === null) &&
      healthCalls.length > 0 &&
      healthCalls.every((call) => call === "health") &&
      (healthCard.pageTitle ?? "").includes("Health") &&
      healthCard.rowCount === expected.card.count &&
      healthCard.rows.every((row, index) => row.id === expected.card.rows[index]?.habitId),
    `overview dbList(${JSON.stringify(overviewListCalls)}); health dbList(${JSON.stringify(
      healthCalls,
    )}); page title ${JSON.stringify(healthCard.pageTitle)}; rows ${JSON.stringify(
      healthCard.rows.map((row) => row.id),
    )}`,
  );

  // ── 9. nothing stray happened ─────────────────────────────────────────────
  step("clean");
  const unexpectedBridgeCalls = await win.webContents.executeJavaScript(
    "window.todayPracticesUnexpectedCalls",
  );
  const bridgeCalls = await win.webContents.executeJavaScript(
    "window.todayPracticesCalls",
  );
  check(
    "clean",
    consoleErrors.length === 0 && unexpectedBridgeCalls.length === 0,
    `console errors ${JSON.stringify(consoleErrors)}; unmodelled bridge calls ${JSON.stringify(
      unexpectedBridgeCalls,
    )}`,
  );

  // ── the artifact ──────────────────────────────────────────────────────────
  const report = {
    pass: errors.length === 0,
    failures: errors,
    what:
      "the shipped Today's practices card: one row per active habit in attention order, the " +
      "shipped task-row checkbox ticking a dated Daily practices row (today, the habit's name, " +
      "a kind the column offers) with last_done refreshed beside it, the box checked without a " +
      "reload, an untick deleting only today's row, a locked board drawing no checkbox, one soft " +
      "line when there is no database or no active habit, a refused write printed on the card, one " +
      "row from a double press, and the tables resolved from the board's own area rather than a pin",
    skin,
    scenarioOrder: SCENARIO_ORDER,
    reference: {
      today: expected.today,
      yesterday: expected.yesterday,
      tomorrow: expected.tomorrow,
      mounts: {
        overview: "",
        locked: "?locked=1",
        noDatabase: "?db=none",
        noActiveHabit: "?habits=inactive",
        refuseWrite: "?write=refuse",
        slowWrite: "?write=slow",
        healthBoard: "?lens=health",
      },
    },
    checks: {
      scenarios,
      expectations: expected,
      card: {
        overview: card,
        afterTick: tickedCard,
        locked: lockedCard,
        noDatabase: noDbCard,
        noActiveHabit: inactiveCard,
        refused: refusedCard,
        healthBoard: healthCard,
      },
      tick: {
        writes: logWrites,
        lastDoneWrites: habitWrites,
        appended,
        mountStable: stampBeforeTick === stampAfterTick,
      },
      untick: {
        writes: untickWrites,
        deleted,
        survivors: survivingIds,
        clearedLastDone: clearedLastDone === undefined ? null : clearedLastDone,
        retickWrites,
        retickRows,
      },
      softEmpty: { noDatabase: noDbCard.empty, noActiveHabit: inactiveCard.empty },
      refused: { writes: refusedWrites, alert: refusedCard.alert },
      oneWriteInFlight: { writes: slowWrites, todayRows: slowToday },
      boardArea: { overviewCalls: overviewListCalls, healthCalls },
      bridgeCalls,
      unexpectedBridgeCalls,
      consoleErrors,
    },
    generatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "today-practices.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  for (const scenario of scenarios) {
    console.log(
      `${scenario.name}: ${scenario.pass ? "PASS" : "FAIL"}${
        scenario.detail ? ` — ${scenario.detail}` : ""
      }`,
    );
  }
  console.log(`failures: ${errors.length === 0 ? "none" : errors.join("; ")}`);

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch(async (error) => {
    console.error(error);
    await writeCrashReport(error);
    app.exit(1);
  });

setTimeout(async () => {
  const error = new Error("today-practices rig timed out");
  console.error(error);
  await writeCrashReport(error);
  app.exit(1);
}, 180_000);
