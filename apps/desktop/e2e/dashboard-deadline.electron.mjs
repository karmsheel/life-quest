/**
 * Drives the REAL dashboard over the deadline harness and writes
 * `e2e/artifacts/dashboard-deadline.json` plus two pictures.
 *
 * THE CLAIM, AND HOW IT IS FALSIFIED
 *
 * The operator had to find the Subquadratic Contextmaxxing deadline by hand:
 * there was no surface that showed what was coming. The dashboard's deadline card
 * now lists open goal deadlines AND Life Map events from today forward, soonest
 * first, with the area each one belongs to — and disappears when nothing is due.
 *
 * Four things have to be true at once, and each of them can fail on its own:
 *
 *  1. `rows` — the order IS the claim. The fixture holds a past event, an event
 *     today, a goal in two days and an event in three, so a card that sorts by
 *     insertion, by record type, or not at all draws a different sequence.
 *  2. `window` — the past event and both records nine days out must be absent,
 *     anywhere in the card's text: "what is coming" that includes last Tuesday is
 *     a log, and a card whose horizon is a month is a list nobody finishes.
 *  3. `areas` — each row carries the area it belongs to, and a row with none says
 *     "No area" rather than leaving a blank cell where a column was expected.
 *  4. `empty` — with nothing due, the pin is still on the board (it is the
 *     operator's card) but the surface draws nothing at all: no banner, no empty
 *     list, no header.
 *
 * The card is also read-only: the run asserts zero pin writes and zero map
 * commands, so a card that "showed" the week by re-saving the board fails here.
 *
 * Run through its test (`tests/dashboard-deadline-e2e.test.ts`), which serves this
 * checkout on the dev port and checks the artifact.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig runs hidden beside every other rig, so it
// has to keep painting or it reports only which step it was on.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const REPORT = path.join(artifactsDir, "dashboard-deadline.json");
const SHOT = path.join(artifactsDir, "dashboard-deadline.png");
const SHOT_EMPTY = path.join(artifactsDir, "dashboard-deadline-empty.png");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/dashboard-deadline.html";

const WINDOW = { width: 1100, height: 900 };

const errors = [];
const failure = (message) => {
  errors.push(message);
  return message;
};

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A local calendar date `offset` days from today — the same rule the harness uses. */
function dayOffset(offset) {
  const at = new Date();
  at.setHours(12, 0, 0, 0);
  at.setDate(at.getDate() + offset);
  const year = at.getFullYear();
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `15 Dec`, the app's own compact date label. */
function dayMonth(iso) {
  const [, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTH_SHORT[month - 1]}`;
}

const TODAY = dayOffset(0);
const PAST = dayOffset(-1);
const SOON = dayOffset(2);
const TRIGGER = dayOffset(3);
const LATER = dayOffset(9);

/**
 * The rows the card must draw, in this order. The fixture's past event
 * ("Kickoff retro"), its nine-day-out event ("Next quarter planning") and its
 * nine-day-out goal ("Ship the Q4 deck") appear nowhere: a card that lists them
 * has a broken horizon, not a different layout.
 */
const EXPECTED = [
  { kind: "event", date: TODAY, title: "Design review", area: "Health" },
  { kind: "goal", date: SOON, title: "File the tax return", area: "No area" },
  { kind: "event", date: TRIGGER, title: "Subquadratic Contextmaxxing", area: "Work" },
];
const EXCLUDED_TITLES = ["Kickoff retro", "Next quarter planning", "Ship the Q4 deck"];

function waitFor(win, expression, label, timeoutMs = 25_000) {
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

/**
 * One read of the board as the operator sees it.
 *
 * Self-contained on purpose: it is stringified and evaluated in the renderer, so
 * it may not close over anything in this file. Boxes are rounded here rather than
 * in the claims, so a fractional pixel cannot make two identical columns disagree.
 */
function sampleScript() {
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      right: Math.round(r.right),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };
  const text = (el) => (el && el.textContent ? el.textContent.trim() : null);
  const pin = document.querySelector('.home-pin[data-pin-id="sys:deadline"]');
  const banner = pin ? pin.querySelector(".deadline-banner") : null;
  const items = banner
    ? Array.from(banner.querySelectorAll(".deadline-banner__item"))
    : [];
  const grid = document.querySelector(".home-dashboard__grid");
  return {
    boardPins: grid
      ? Array.from(grid.querySelectorAll(":scope > .home-pin")).map((node) =>
          node.getAttribute("data-pin-id"),
        )
      : [],
    boardText: grid ? grid.textContent : "",
    pin: pin
      ? {
          display: getComputedStyle(pin).display,
          box: rect(pin),
          text: text(pin),
          items: pin.querySelectorAll(".deadline-banner__item").length,
          tables: pin.querySelectorAll("table").length,
        }
      : null,
    banner: banner
      ? {
          box: rect(banner),
          label: text(banner.querySelector(".deadline-banner__label")),
          builtin: Boolean(banner.querySelector(".home-pin__builtin")),
          dismiss: text(banner.querySelector(".deadline-banner__dismiss")),
          background: getComputedStyle(banner).backgroundColor,
          text: text(banner),
        }
      : null,
    rows: items.map((item) => {
      const when = item.querySelector(".deadline-banner__when");
      const title = item.querySelector(".deadline-banner__title");
      const area = item.querySelector(".deadline-banner__area");
      return {
        kind: item.getAttribute("data-kind"),
        date: item.getAttribute("data-date"),
        when: text(when),
        title: text(title),
        area: area ? text(area) : null,
        item: rect(item),
        whenBox: when ? rect(when) : null,
        titleBox: title ? rect(title) : null,
        areaBox: area ? rect(area) : null,
      };
    }),
    goalCardNames: Array.from(document.querySelectorAll(".home-goal-row__name")).map((node) =>
      node.textContent.trim(),
    ),
    skin: document.documentElement.getAttribute("data-theme"),
  };
}

const SAMPLE = `(${sampleScript.toString()})()`;

let shotFailure = null;

async function shot(win, target) {
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(target, image.toPNG());
    const bytes = fs.statSync(target).size;
    // A blank or half-painted frame is a few kilobytes: a picture that small is
    // not evidence, and saying so here keeps it out of the handover.
    if (bytes < 20_000) {
      shotFailure = `${path.basename(target)} is only ${bytes} bytes — the frame looks blank`;
      failure(shotFailure);
    }
    return bytes;
  } catch (error) {
    shotFailure = error instanceof Error ? error.message : String(error);
    failure(`could not capture ${path.basename(target)}: ${shotFailure}`);
    return 0;
  }
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: WINDOW.width,
    height: WINDOW.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `dashboard-deadline-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(WINDOW.width, WINDOW.height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  await win.loadURL(`${url}?v=${Date.now()}`);
  await waitFor(win, "Boolean(window.dashboardDeadlineReady)", "dashboardDeadlineReady");
  await waitFor(
    win,
    "Boolean(document.querySelector('.deadline-banner .deadline-banner__item'))",
    "the deadline card's rows",
  );
  // A commit is React's, not the compositor's: settle by timer before the capture
  // or the picture can hold the frame from before the rows were painted.
  await settle(400);

  const before = await win.webContents.executeJavaScript(SAMPLE);

  // ── 1. the rows, in order ──────────────────────────────────────────────────
  if (!before.banner) {
    failure("the dashboard drew no deadline card at all");
  }
  const drawn = before.rows ?? [];
  if (drawn.length !== EXPECTED.length) {
    failure(`the card drew ${drawn.length} row(s), expected ${EXPECTED.length}`);
  }
  const drawnKeys = drawn.map((row) => `${row.date}|${row.title}`);
  const expectedKeys = EXPECTED.map((row) => `${row.date}|${row.title}`);
  if (JSON.stringify(drawnKeys) !== JSON.stringify(expectedKeys)) {
    failure(
      `the card's rows are ${JSON.stringify(drawnKeys)}, expected soonest-first ${JSON.stringify(
        expectedKeys,
      )}`,
    );
  }
  const drawnSort = drawn.map((row) => row.date);
  const sortedCopy = [...drawnSort].sort();
  if (JSON.stringify(drawnSort) !== JSON.stringify(sortedCopy)) {
    failure(`the card's dates are not ascending: ${JSON.stringify(drawnSort)}`);
  }
  for (const [index, expected] of EXPECTED.entries()) {
    const row = drawn[index];
    if (!row) continue;
    if (row.kind !== expected.kind) {
      failure(`row ${index + 1} is a ${row.kind}, expected a ${expected.kind}`);
    }
    if (row.when !== dayMonth(expected.date)) {
      failure(
        `row ${index + 1} shows the date ${JSON.stringify(row.when)}, expected ${JSON.stringify(
          dayMonth(expected.date),
        )}`,
      );
    }
    if (row.area !== expected.area) {
      failure(
        `row ${index + 1} carries the area ${JSON.stringify(row.area)}, expected ${JSON.stringify(
          expected.area,
        )}`,
      );
    }
  }

  // ── 2. the horizon: what is past, and what is too far out ───────────────────
  const cardText = before.banner ? before.banner.text : "";
  for (const title of EXCLUDED_TITLES) {
    if (cardText.includes(title)) {
      failure(`the card lists ${JSON.stringify(title)}, which is outside today..+7 days`);
    }
  }
  if (!cardText.includes("Deadline pressure")) {
    failure("the card lost its own label, so it no longer says what it is");
  }

  // ── 3. the shape: a list of read-only lines, not a pile of controls ────────
  if (before.banner && before.banner.background === "rgba(0, 0, 0, 0)") {
    failure("the card drew no background, so it is not a card on this board");
  }
  if (!before.banner || !before.banner.builtin) {
    failure("the card lost its built-in marker");
  }
  if (!before.banner || before.banner.dismiss !== "Dismiss") {
    failure("the card lost its Dismiss control");
  }
  // The date column is a column: every row's date starts on the same left edge,
  // and each row sits below the one before it.
  const whenLefts = drawn.map((row) => (row.whenBox ? row.whenBox.left : null));
  const whenTops = drawn.map((row) => row.item.top);
  if (new Set(whenLefts).size > 1) {
    failure(`the date column wanders: ${JSON.stringify(whenLefts)}`);
  }
  for (let index = 1; index < whenTops.length; index += 1) {
    if (!(whenTops[index] > whenTops[index - 1])) {
      failure(`row ${index + 1} is not below row ${index}: ${JSON.stringify(whenTops)}`);
    }
  }
  // Every row inside the card's own frame, and every title inside its row.
  if (before.banner) {
    for (const [index, row] of drawn.entries()) {
      if (row.item.right > before.banner.box.right + 1) {
        failure(`row ${index + 1} paints past the card's right edge`);
      }
      if (row.titleBox && row.titleBox.right > row.item.right + 1) {
        failure(`row ${index + 1}'s title paints past its own row`);
      }
      if (row.areaBox && row.areaBox.right > row.item.right + 1) {
        failure(`row ${index + 1}'s area sits outside its row`);
      }
    }
  }

  const bytes = await shot(win, SHOT);

  // The list runs the card's width. A full-row card whose rows hug the left
  // leaves a dead band between the areas and the heading's Dismiss, which reads
  // as a card that failed to finish drawing.
  if (before.banner && drawn.length > 0) {
    const rowWidth = drawn[0].item.width;
    if (rowWidth < before.banner.box.width * 0.85) {
      failure(
        `the rows are ${rowWidth}px wide inside a ${before.banner.box.width}px card, so the list hugs the left edge`,
      );
    }
    for (const [index, row] of drawn.entries()) {
      if (row.areaBox && row.areaBox.right < row.item.right - 2) {
        failure(
          `row ${index + 1}'s area stops ${row.item.right - row.areaBox.right}px short of its row's right edge`,
        );
      }
    }
  }

  // ── 4. nothing due hides the card, and does not draw an empty one ──────────
  const quieted = await win.webContents.executeJavaScript(
    "window.dashboardDeadlineQuiet ? window.dashboardDeadlineQuiet() : false",
  );
  if (!quieted) failure("the harness could not hand the page a vault with nothing due");
  await waitFor(
    win,
    "!document.querySelector('.home-pin[data-pin-id=\"sys:deadline\"] .deadline-banner')",
    "the card to disappear once nothing is due",
  );
  await settle(300);
  const after = await win.webContents.executeJavaScript(SAMPLE);

  if (after.banner) failure("a card with nothing due still drew a deadline banner");
  if (!after.pin) {
    failure("the deadline pin left the board entirely, so its 3-dot went with it");
  } else {
    if (after.pin.display !== "none") {
      failure(`with nothing due the pin still occupies the board (display ${after.pin.display})`);
    }
    if (after.pin.items !== 0) {
      failure(`with nothing due the pin drew ${after.pin.items} row(s)`);
    }
    if (after.pin.tables !== 0) {
      failure("with nothing due the pin drew an empty table");
    }
    // The pin keeps the board's own chrome (its context toggle), so the claim is
    // about the CARD: no label, no header, no empty line of any kind.
    if (after.pin.text && after.pin.text.includes("Deadline pressure")) {
      failure(`with nothing due the pin still reads ${JSON.stringify(after.pin.text)}`);
    }
  }
  // The control: the rest of the board is unchanged, so "the card went away" is
  // the card's doing and not a page that failed to render.
  if (!after.boardPins.includes("sys:goal-progress")) {
    failure("the goals card left the board too, so this leg proves nothing about the deadline pin");
  }
  if (after.goalCardNames.length !== 1) {
    failure(`the quiet vault drew ${after.goalCardNames.length} goal rows, expected 1`);
  }

  const emptyBytes = await shot(win, SHOT_EMPTY);

  // ── 5. read-only: no pin writes, no map commands, no unmodelled calls ──────
  const calls = await win.webContents.executeJavaScript(
    "({ calls: window.dashboardDeadlineCalls ?? [], unexpected: window.dashboardDeadlineUnexpectedCalls ?? [], writes: (window.dashboardDeadlinePinWrites ?? []).length })",
  );
  if (calls.writes !== 0) failure(`the card wrote the pin board ${calls.writes} time(s)`);
  if (calls.calls.includes("mapApply")) failure("the card called mapApply");
  if (calls.unexpected.length > 0) {
    failure(`unexpected bridge calls: ${calls.unexpected.join(", ")}`);
  }
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  const report = {
    pass: errors.length === 0,
    failures: errors,
    what: "the dashboard's deadline card lists goal deadlines and Life Map events from today forward",
    checks: {
      before,
      after,
      expected: EXPECTED,
      excludedTitles: EXCLUDED_TITLES,
      horizon: { today: TODAY, past: PAST, soon: SOON, trigger: TRIGGER, later: LATER },
      bridgeCalls: calls.calls,
      unexpectedBridgeCalls: calls.unexpected,
      pinWrites: calls.writes,
      consoleErrors,
      screenshots: { busy: { path: SHOT, bytes }, empty: { path: SHOT_EMPTY, bytes: emptyBytes } },
    },
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);

  console.log(
    `rows: ${drawn.map((row) => `${row.date} ${row.title}${row.area ? ` (${row.area})` : ""}`).join(" | ")}`,
  );
  console.log(`quiet: banner ${after.banner ? "drew anyway" : "gone"}, pin display ${after.pin ? after.pin.display : "missing"}`);
  console.log(`pictures: ${bytes}B, ${emptyBytes}B`);
  console.log(`failures: ${errors.length === 0 ? "none" : errors.join("; ")}`);

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

setTimeout(() => {
  console.error("dashboard-deadline rig timed out");
  app.exit(1);
}, 90_000);
