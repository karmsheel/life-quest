import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const REPORT = path.join(ARTIFACTS, "act-wing-redesign.json");
const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);

const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: Boolean(pass), detail });
}

async function waitFor(win, expr, label, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await win.webContents.executeJavaScript(`Boolean(${expr})`);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function capture(win, filename) {
  await win.webContents.executeJavaScript(
    `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`,
  );
  await new Promise((r) => setTimeout(r, 200));
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const img = await win.webContents.capturePage();
  const out = path.join(ARTIFACTS, filename);
  fs.writeFileSync(out, img.toPNG());
  return out;
}

async function loadRoute(win, route) {
  const url = `http://127.0.0.1:${DEV_PORT}/e2e/act-wing-redesign.html?route=${encodeURIComponent(route)}`;
  await win.loadURL(url);
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });

  try {
    // ── 1. Daily Schedule Option A (Time-Axis Desk) ─────────────────────────
    await loadRoute(win, "/daily");
    await waitFor(win, `document.querySelector('[data-testid="daily-schedule-page"]')`, "daily page");
    await waitFor(win, `document.querySelectorAll('[data-testid="schedule-ext-block"]').length === 2`, "2 external anchors");
    await waitFor(win, `document.querySelectorAll('[data-testid="schedule-block"]').length === 3`, "3 scheduled blocks");

    const initialSchedule = await win.webContents.executeJavaScript(`({
      extCount: document.querySelectorAll('[data-testid="schedule-ext-block"]').length,
      blockCount: document.querySelectorAll('[data-testid="schedule-block"]').length,
      poolCount: document.querySelectorAll('[data-testid="schedule-pool-item"]').length,
      hasAllDay: Boolean(document.querySelector('[data-testid="schedule-allday-strip"]')),
      syncPill: document.querySelector('[data-testid="schedule-calendars-toggle"]')?.textContent?.trim(),
    })`);
    check(
      "daily-time-axis-anchors",
      initialSchedule.extCount === 2 &&
        initialSchedule.blockCount === 3 &&
        initialSchedule.hasAllDay &&
        initialSchedule.syncPill === "2 calendars",
      initialSchedule,
    );

    // Click blk-focus-1 (10:00-11:30) and nudge +30m (two +15m presses) so blk-focus-2 (11:30-12:00)
    // cascades cleanly AROUND the Dentist external anchor (12:00-12:50) -> 12:50!
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-block-id="blk-focus-1"]')?.click()`,
    );
    await waitFor(win, `document.querySelector('[data-testid="schedule-nudge-plus"]')`, "block editor");
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="schedule-nudge-plus"]')?.click()`,
    );
    await new Promise((r) => setTimeout(r, 150));
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="schedule-nudge-plus"]')?.click()`,
    );
    await waitFor(
      win,
      `document.querySelector('[data-block-id="blk-focus-2"]')?.textContent?.includes("12:50")`,
      "cascade around external anchor to 12:50",
    );
    check("daily-cascade-around-anchor", true, "blk-focus-2 cascaded past 12:00-12:50 anchor to 12:50");

    // Capture Daily Schedule screenshot
    await capture(win, "act-wing-daily-schedule.png");

    // Step to next day and back
    const headingBefore = await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="schedule-date-heading"]')?.textContent`,
    );
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="schedule-next-day"]')?.click()`,
    );
    await waitFor(
      win,
      `document.querySelector('[data-testid="schedule-date-heading"]')?.textContent !== ${JSON.stringify(headingBefore)}`,
      "next day heading",
    );
    check("daily-date-navigation", true, { headingBefore });

    // ── 2. Projects Option B + Active Briefs ────────────────────────────────
    await loadRoute(win, "/projects");
    await waitFor(win, `document.querySelector('[data-testid="project-active-briefs"]')`, "active briefs");

    const projInitial = await win.webContents.executeJavaScript(`({
      briefCount: document.querySelectorAll('[data-testid="project-brief-card"]').length,
      rowCount: document.querySelectorAll('[data-testid="project-row"]').length,
      hasSearch: Boolean(document.querySelector('[data-testid="project-search"]')),
      hasGroupStatus: Boolean(document.querySelector('[data-testid="project-group-status"]')),
    })`);
    check(
      "projects-briefs-and-ledger",
      projInitial.briefCount === 3 &&
        projInitial.rowCount === 3 &&
        projInitial.hasSearch &&
        projInitial.hasGroupStatus,
      projInitial,
    );

    // Inline quick progress log on first project row
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="project-quick-log"]')?.click()`,
    );
    await waitFor(win, `document.querySelector('[data-testid="project-quick-log-form"]')`, "quick log form");
    await capture(win, "act-wing-projects.png");

    // ── 3. Task Manager Option C + Option B Ledger Toggle ───────────────────
    await loadRoute(win, "/act");
    await waitFor(win, `document.querySelector('[data-testid="task-triage-view"]')`, "triage split view");
    await waitFor(win, `document.querySelectorAll('.task-card').length >= 4`, "hydrated task cards");

    const triageState = await win.webContents.executeJavaScript(`({
      activeCols: [...document.querySelectorAll('.task-triage__active .task-column')].map(c => c.dataset.column),
      hasSupplyRail: Boolean(document.querySelector('[data-testid="task-supply-rail"]')),
      hasDueRecurring: Boolean(document.querySelector('[data-testid="task-supply-due-recurring"]')),
      hasFilters: Boolean(document.querySelector('[data-testid="task-board-filters"]')),
    })`);
    check(
      "tasks-triage-split",
      JSON.stringify(triageState.activeCols) === JSON.stringify(["in-progress", "today", "this-week"]) &&
        triageState.hasSupplyRail &&
        triageState.hasDueRecurring &&
        triageState.hasFilters,
      triageState,
    );
    await capture(win, "act-wing-tasks-triage.png");

    // Toggle to Option B: Horizon Lanes Ledger
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="task-view-ledger"]')?.click()`,
    );
    await waitFor(win, `document.querySelector('[data-testid="task-ledger-view"]')`, "horizon ledger view");
    const ledgerState = await win.webContents.executeJavaScript(`({
      rowCount: document.querySelectorAll('[data-testid="task-ledger-row"]').length,
      hasInspector: Boolean(document.querySelector('[data-testid="task-ledger-inspector"]')),
    })`);
    check("tasks-horizon-ledger-toggle", ledgerState.rowCount >= 4 && ledgerState.hasInspector, ledgerState);
    await capture(win, "act-wing-tasks-ledger.png");

    // ── 4. Life Map Connected Calendars ─────────────────────────────────────
    await loadRoute(win, "/chart");
    await waitFor(win, `document.querySelector('[data-testid="lifemap-calendars-toggle"]')`, "lifemap calendars toggle");
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-testid="lifemap-calendars-toggle"]')?.click()`,
    );
    await waitFor(win, `document.querySelector('[data-testid="calendar-sync-panel"]')`, "calendar sync panel");
    await waitFor(win, `document.querySelectorAll('[data-testid="calendar-sync-row"]').length === 2`, "2 calendar rows");
    const calUi = await win.webContents.executeJavaScript(`({
      calRows: document.querySelectorAll('[data-testid="calendar-sync-row"]').length,
      hasSyncedList: Boolean(document.querySelector('[data-testid="lifemap-synced-events"]')),
    })`);
    check("lifemap-connected-calendars", calUi.calRows === 2 && calUi.hasSyncedList, calUi);
    await capture(win, "act-wing-lifemap-calendars.png");

    check("no-console-errors", consoleErrors.length === 0, consoleErrors);

    const pass = checks.every((c) => c.pass);
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify({ pass, checks }, null, 2)}\n`);
    process.exitCode = pass ? 0 : 1;
  } catch (err) {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    fs.writeFileSync(
      REPORT,
      `${JSON.stringify({ pass: false, error: err instanceof Error ? err.message : String(err), checks }, null, 2)}\n`,
    );
    process.exitCode = 1;
  } finally {
    app.quit();
  }
});
