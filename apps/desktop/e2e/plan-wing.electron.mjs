/**
 * Drives the Plan wing redesign harness (`e2e/plan-wing.html`) and writes
 * `e2e/artifacts/plan-wing.json` plus real `capturePage` screenshots for:
 *  - Life Map: Year Wall, Quarter Focus, Timeline Spine, Month Sheet
 *  - Blueprints: Weekly rhythm (Strategy absent), Day types, This week
 *  - Goals: Read-first list (composer hidden) + on-demand inspector
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/plan-wing.html";
const SIZE = { width: 1360, height: 860 };

const userDataDir = path.join(artifactsDir, "userdata", "plan-wing");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    backgroundColor: "#0a0a0b",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const run = (expr) => win.webContents.executeJavaScript(expr, true);
  const shoot = async (name) => {
    await sleep(160);
    const out = path.join(artifactsDir, `plan-wing-${name}.png`);
    fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
    return out;
  };
  const timeout = setTimeout(() => {
    console.error("plan-wing: timed out after 90s");
    app.exit(1);
  }, 90_000);

  const shots = {};
  const checks = {};

  try {
    await win.webContents.session.clearCache();
    await win.loadURL(url);
    await run("window.planWingReady.then(() => true)");
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    await sleep(200);

    // 1. Life Map — Year Wall + Peek Inspector
    const lmYear = await run(`(() => {
      const months = document.querySelectorAll(".life-map .quarters .quarter").length;
      const expandedForms = document.querySelectorAll(".life-map .event-editor").length;
      const heading = document.querySelector(".life-map h1")?.textContent?.trim();
      const views = Array.from(document.querySelectorAll('.life-map [role="tab"]')).map((el) => el.textContent?.trim());
      return { months, expandedForms, heading, views };
    })()`);
    checks.lifeMapYear = lmYear;
    check("Life Map renders 12 months in Year wall", lmYear.months === 12, JSON.stringify(lmYear));
    check("Life Map heading is Life Map", lmYear.heading === "Life Map", JSON.stringify(lmYear));
    check("Life Map has Year / Quarter / Timeline tabs", JSON.stringify(lmYear.views) === JSON.stringify(["Year", "Quarter", "Timeline"]), JSON.stringify(lmYear.views));
    check("Life Map events are read-first (no always-open forms)", lmYear.expandedForms === 0, JSON.stringify(lmYear));
    shots.lifeMapYear = await shoot("lifemap-year");

    // 2. Life Map — Quarter Focus view
    await run(`(() => {
      const tab = Array.from(document.querySelectorAll('.life-map [role="tab"]')).find((el) => el.textContent?.trim() === "Quarter");
      tab?.click();
    })()`);
    await sleep(150);
    const lmQuarter = await run(`(() => ({
      scrubberMonths: document.querySelectorAll(".lm-scrubber__month").length,
      quarterCards: document.querySelectorAll(".lm-qmonth").length,
    }))()`);
    checks.lifeMapQuarter = lmQuarter;
    check("Quarter view renders 12-month scrubber and 3 month cards", lmQuarter.scrubberMonths === 12 && lmQuarter.quarterCards === 3, JSON.stringify(lmQuarter));
    shots.lifeMapQuarter = await shoot("lifemap-quarter");

    // 3. Life Map — Timeline view
    await run(`(() => {
      const tab = Array.from(document.querySelectorAll('.life-map [role="tab"]')).find((el) => el.textContent?.trim() === "Timeline");
      tab?.click();
    })()`);
    await sleep(150);
    const lmTimeline = await run(`(() => ({
      ribbons: document.querySelectorAll(".lm-spine__row").length,
    }))()`);
    checks.lifeMapTimeline = lmTimeline;
    check("Timeline view renders 12 monthly ribbons", lmTimeline.ribbons === 12, JSON.stringify(lmTimeline));
    shots.lifeMapTimeline = await shoot("lifemap-timeline");

    // 4. Life Map — Month sheet (open November)
    await run(`(() => {
      const nov = Array.from(document.querySelectorAll(".life-map button")).find((b) => /^Nov/i.test(b.textContent?.trim() || ""));
      nov?.click();
    })()`);
    await sleep(150);
    const lmMonth = await run(`(() => ({
      hasMonthPage: Boolean(document.querySelector(".life-map .lm-sheet")),
      heading: document.querySelector(".life-map .lm-sheet__title")?.textContent?.trim() ?? null,
    }))()`);
    checks.lifeMapMonth = lmMonth;
    check("Month sheet opens cleanly", lmMonth.hasMonthPage && /November 2026/i.test(lmMonth.heading || ""), JSON.stringify(lmMonth));
    shots.lifeMapMonth = await shoot("lifemap-month");

    // 5. Blueprints — Weekly rhythm (default tab, NO Strategy)
    await run(`window.planWingGo("/blueprints")`);
    await sleep(220);
    const bpRhythm = await run(`(() => ({
      heading: document.querySelector(".blueprints h1")?.textContent?.trim(),
      hasDoctrineIndex: Boolean(document.querySelector(".doctrine-index")),
      hasStrategyText: /Strategy/i.test(document.querySelector(".blueprints")?.textContent || ""),
      tabs: Array.from(document.querySelectorAll('.blueprints [role="tab"]')).map((el) => el.textContent?.replace(/\\s+/g, " ").trim()),
      dayCards: document.querySelectorAll(".blueprints .bp-day-card").length,
      nativeSelects: document.querySelectorAll(".blueprints select").length,
    }))()`);
    checks.blueprintsRhythm = bpRhythm;
    check("Blueprints removes Strategy completely", !bpRhythm.hasDoctrineIndex && !bpRhythm.hasStrategyText, JSON.stringify(bpRhythm));
    check("Blueprints renders 7 weekday cards on Weekly rhythm", bpRhythm.dayCards === 7, JSON.stringify(bpRhythm));
    check("Blueprints Weekly rhythm uses popover pickers (no native selects)", bpRhythm.nativeSelects === 0, JSON.stringify(bpRhythm));
    shots.blueprintsRhythm = await shoot("blueprints-rhythm");

    // 6. Blueprints — Day types tab
    await run(`(() => {
      const tab = document.getElementById("bp-tab-day-types");
      tab?.click();
    })()`);
    await sleep(150);
    const bpTypes = await run(`(() => ({
      typeCards: document.querySelectorAll(".blueprints .arch-type-card").length,
      upButtons: Array.from(document.querySelectorAll(".blueprints button")).filter((b) => b.textContent?.trim() === "Up").length,
    }))()`);
    checks.blueprintsDayTypes = bpTypes;
    check("Day types tab renders 3 cards with zero Up/Down spam", bpTypes.typeCards === 3 && bpTypes.upButtons === 0, JSON.stringify(bpTypes));
    shots.blueprintsDayTypes = await shoot("blueprints-day-types");

    // 7. Blueprints — This week tab
    await run(`(() => {
      const tab = document.getElementById("bp-tab-this-week");
      tab?.click();
    })()`);
    await sleep(150);
    const bpWeek = await run(`(() => ({
      dayCols: document.querySelectorAll(".blueprints .bp-day-card").length,
      gridHiddenByDefault: !document.querySelector(".blueprints .bp-grid"),
    }))()`);
    checks.blueprintsThisWeek = bpWeek;
    check("This week renders 7 columns and hides hourly grid until Time blocks selected", bpWeek.dayCols === 7 && bpWeek.gridHiddenByDefault, JSON.stringify(bpWeek));
    shots.blueprintsThisWeek = await shoot("blueprints-this-week");

    // 8. Goals — Read-first at rest + on-demand inspector
    await run(`window.planWingGo("/goals")`);
    await sleep(220);
    const goalsAtRest = await run(`(() => ({
      heading: document.querySelector(".goals-page h1")?.textContent?.trim(),
      rows: document.querySelectorAll(".goals-page__row").length,
      composerAtRest: Boolean(document.querySelector(".goals-page__composer")),
      hasProgressBar: Boolean(document.querySelector(".goals-page [role='progressbar']")),
    }))()`);
    checks.goalsAtRest = goalsAtRest;
    check("Goals is read-first at rest (composer hidden)", goalsAtRest.rows === 2 && !goalsAtRest.composerAtRest && goalsAtRest.hasProgressBar, JSON.stringify(goalsAtRest));
    shots.goalsReadFirst = await shoot("goals-read-first");

    // Click first goal to verify on-demand inspector opens
    await run(`document.querySelector(".goals-page__row")?.click()`);
    await sleep(150);
    const goalsInspector = await run(`(() => ({
      composerOpen: Boolean(document.querySelector(".goals-page__composer")),
      nameVal: document.querySelector(".goals-page__composer input")?.value ?? null,
    }))()`);
    checks.goalsInspector = goalsInspector;
    check("Clicking a goal opens the inspector populated with its name", goalsInspector.composerOpen && goalsInspector.nameVal === "Run 500 km this year", JSON.stringify(goalsInspector));
    shots.goalsInspector = await shoot("goals-inspector");

    const report = { pass: failures.length === 0, failures, checks, shots };
    const reportFile = path.join(artifactsDir, "plan-wing.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`report: ${reportFile}`);
    for (const f of failures) console.log(`FAIL ${f}`);
    console.log(report.pass ? "plan-wing: PASS" : "plan-wing: FAIL");
    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(`plan-wing: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  }
}

app.on("window-all-closed", () => {});
app.whenReady().then(main).catch((error) => {
  console.error(`plan-wing: ${error instanceof Error ? error.stack : error}`);
  app.exit(1);
});
