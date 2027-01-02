/**
 * Drives the Task Priority, Derived Urgency, Soft Inheritance, Mindshare
 * Mentions, and Backlog Sorting rig in a real Electron window and writes
 * `e2e/artifacts/task-priority.{json,png}` plus day & dashboard shots.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const baseUrl =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/task-priority.html";

const userDataDir = path.join(artifactsDir, "userdata", "task-priority");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const errors = [];
const scenarios = [];
const consoleErrors = [];
const consoleLog = [];
let activeWin = null;

function check(name, pass, detail) {
  scenarios.push({ name, pass: Boolean(pass), detail: detail ?? null });
  if (!pass) errors.push(`${name}: ${detail ?? "failed"}`);
  return Boolean(pass);
}

async function waitFor(win, expr, label, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await win.webContents.executeJavaScript(`Boolean(${expr})`);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function setSelectValue(win, selector, value) {
  await win.webContents.executeJavaScript(`(() => {
    const sel = document.querySelector(${JSON.stringify(selector)});
    if (!sel) throw new Error("Missing select: " + ${JSON.stringify(selector)});
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLSelectElement.prototype,
      "value",
    ).set;
    setter.call(sel, ${JSON.stringify(value)});
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

async function capture(win, filename) {
  await win.webContents.executeJavaScript(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))`,
  );
  await new Promise((r) => setTimeout(r, 120));
  fs.mkdirSync(artifactsDir, { recursive: true });
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(artifactsDir, filename), img.toPNG());
}

async function sampleBoard(win) {
  return win.webContents.executeJavaScript(`(() => {
    const cards = [...document.querySelectorAll('.task-card[data-task-id]')].map((el) => ({
      id: el.getAttribute('data-task-id'),
      priority: el.getAttribute('data-priority'),
      urgency: el.getAttribute('data-urgency'),
      classes: [...el.classList],
      hasHighMark: Boolean(el.querySelector('[data-testid="task-priority-high"]')),
      hasLowMark: Boolean(el.querySelector('[data-testid="task-priority-low"]')),
      dueChip: el.querySelector('[data-testid="task-due-chip"]')?.textContent?.trim() ?? null,
      dueDanger: Boolean(el.querySelector('[data-testid="task-due-chip"].task-chip--danger')),
      dueAmber: Boolean(el.querySelector('[data-testid="task-due-chip"].task-chip--amber')),
      inheritedChip: el.querySelector('[data-testid="task-inherited-deadline-chip"]')?.textContent?.trim() ?? null,
      mentionChip: el.querySelector('[data-testid="task-mention-chip"]')?.textContent?.trim() ?? null,
      mentionTitle: el.querySelector('[data-testid="task-mention-chip"]')?.getAttribute('title') ?? null,
      chips: [...el.querySelectorAll('.task-chip')].map((c) => c.textContent?.trim() ?? ''),
    }));
    const backlogIds = [...document.querySelectorAll('[data-column="backlog"] .task-card[data-task-id]')]
      .map((el) => el.getAttribute('data-task-id'));
    return { cards, backlogIds };
  })()`);
}

async function run() {
  const win = new BrowserWindow({
    width: 1280,
    height: 920,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false },
  });
  activeWin = win;
  win.webContents.on("console-message", (_event, level, message) => {
    consoleLog.push(`[L${level}] ${message}`);
    if (level >= 3) consoleErrors.push(message);
  });
  win.webContents.on("did-fail-load", (_event, code, desc, url) => {
    consoleErrors.push(`did-fail-load ${code} ${desc} (${url})`);
  });

  await win.loadURL(baseUrl);
  await waitFor(
    win,
    `document.querySelectorAll('.task-card[data-task-id]').length >= 9`,
    "initial board cards to render",
  );

  // 1. Initial card visual & semantic states
  const initial = await sampleBoard(win);
  const byId = (sample, id) => sample.cards.find((c) => c.id === id);

  const tax = byId(initial, "t-tax");
  check(
    "explicit-high-overdue-mentions",
    tax?.priority === "high" &&
      tax?.urgency === "overdue" &&
      tax?.classes.includes("task-card--high") &&
      tax?.hasHighMark &&
      tax?.dueChip === "Overdue · 1d" &&
      tax?.dueDanger &&
      tax?.mentionChip === "3×" &&
      (tax?.mentionTitle ?? "").includes("Journal") &&
      (tax?.mentionTitle ?? "").includes("Chat"),
    `t-tax=${JSON.stringify(tax)}`,
  );

  const copy = byId(initial, "t-copy");
  check(
    "soft-inheritance",
    copy?.priority === "normal" &&
      !copy?.hasHighMark &&
      copy?.classes.includes("task-card--inherited-high") &&
      copy?.inheritedChip === "Goal · 3d" &&
      copy?.chips.includes("Launch v1 · High"),
    `t-copy=${JSON.stringify(copy)}`,
  );

  const gasket = byId(initial, "t-gasket");
  check(
    "normal-card-calm",
    gasket?.priority === "normal" &&
      gasket?.urgency === "none" &&
      !gasket?.hasHighMark &&
      !gasket?.hasLowMark &&
      !gasket?.classes.includes("task-card--high") &&
      !gasket?.classes.includes("task-card--inherited-high") &&
      gasket?.dueChip === null &&
      gasket?.inheritedChip === null &&
      gasket?.mentionChip === null,
    `t-gasket=${JSON.stringify(gasket)}`,
  );

  const dentist = byId(initial, "t-dentist");
  check(
    "mentions-rolling-window",
    dentist?.mentionChip === "2×" &&
      dentist?.urgency === "later" &&
      !dentist?.dueDanger &&
      !dentist?.dueAmber,
    `t-dentist=${JSON.stringify(dentist)}`,
  );

  const insurance = byId(initial, "t-insurance");
  check(
    "due-soon-amber",
    insurance?.priority === "high" &&
      insurance?.urgency === "soon" &&
      insurance?.dueChip === "Due in 2d" &&
      insurance?.dueAmber,
    `t-insurance=${JSON.stringify(insurance)}`,
  );

  const photos = byId(initial, "t-photos");
  check(
    "low-priority-style",
    photos?.priority === "low" &&
      photos?.hasLowMark &&
      photos?.classes.includes("task-card--low"),
    `t-photos=${JSON.stringify(photos)}`,
  );

  // Capture Forge Night overview screenshot
  await capture(win, "task-priority.png");

  // 2. Done cards show no urgency even with past due date
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="task-supply-tab-done"]')?.click()`,
  );
  await waitFor(
    win,
    `document.querySelector('.task-card[data-task-id="t-done-late"]') !== null`,
    "Done tab to render t-done-late",
  );
  const doneSample = await sampleBoard(win);
  const doneLate = byId(doneSample, "t-done-late");
  check(
    "done-no-urgency",
    doneLate?.urgency === "none" && !doneLate?.dueDanger && !doneLate?.dueAmber,
    `t-done-late=${JSON.stringify(doneLate)}`,
  );

  // Switch back to Backlog tab
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="task-supply-tab-backlog"]')?.click()`,
  );
  await waitFor(
    win,
    `document.querySelector('[data-testid="task-supply-sort"]') !== null`,
    "Backlog sort bar to appear",
  );

  // 3. Backlog sort toggles: Manual -> Priority -> Due -> Mindshare -> Manual
  const manualOrder = (await sampleBoard(win)).backlogIds;
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="task-supply-sort-priority"]')?.click()`,
  );
  const prioOrder = (await sampleBoard(win)).backlogIds;

  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="task-supply-sort-due"]')?.click()`,
  );
  const dueOrder = (await sampleBoard(win)).backlogIds;

  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="task-supply-sort-mentions"]')?.click()`,
  );
  const mentionOrder = (await sampleBoard(win)).backlogIds;

  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="task-supply-sort-manual"]')?.click()`,
  );
  const restoredOrder = (await sampleBoard(win)).backlogIds;

  check(
    "backlog-sort-modes",
    JSON.stringify(manualOrder) ===
      JSON.stringify(["t-sleep", "t-insurance", "t-photos", "t-dentist"]) &&
      prioOrder[0] === "t-insurance" &&
      prioOrder[prioOrder.length - 1] === "t-photos" &&
      dueOrder[0] === "t-insurance" &&
      dueOrder[1] === "t-dentist" &&
      mentionOrder[0] === "t-sleep" &&
      mentionOrder[1] === "t-dentist" &&
      JSON.stringify(restoredOrder) === JSON.stringify(manualOrder),
    `manual=${JSON.stringify(manualOrder)} prio=${JSON.stringify(prioOrder)} due=${JSON.stringify(dueOrder)} mentions=${JSON.stringify(mentionOrder)}`,
  );

  // 4. Priority filter
  await setSelectValue(win, '[data-testid="task-filter-priority"]', "high");
  await waitFor(
    win,
    `document.querySelectorAll('.task-card[data-task-id]').length === 2`,
    "priority filter to narrow to high cards",
  );
  const filteredHigh = await sampleBoard(win);
  check(
    "priority-filter",
    filteredHigh.cards.every((c) => c.priority === "high") &&
      filteredHigh.cards.map((c) => c.id).sort().join(",") === "t-insurance,t-tax",
    `filteredHigh=${JSON.stringify(filteredHigh.cards.map((c) => c.id))}`,
  );
  await setSelectValue(win, '[data-testid="task-filter-priority"]', "");
  await waitFor(
    win,
    `document.querySelectorAll('.task-card[data-task-id]').length >= 9`,
    "clearing priority filter",
  );

  // 5. Card 3-dot menu preserves Edit details & Delete as role=menuitem AND sets priority
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-task-id="t-gasket"] [data-testid="task-menu-toggle"]')?.click()`,
  );
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-gasket"] [data-testid="task-menu"]') !== null`,
    "t-gasket menu to open",
  );
  const menuInfo = await win.webContents.executeJavaScript(`(() => {
    const menu = document.querySelector('[data-task-id="t-gasket"] [data-testid="task-menu"]');
    return {
      menuItems: [...menu.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim()),
      hasPriorityGroup: Boolean(menu.querySelector('[data-testid="task-menu-priority"]')),
    };
  })()`);
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-task-id="t-gasket"] [data-testid="task-menu-priority-high"]')?.click()`,
  );
  await waitFor(
    win,
    `document.querySelector('.task-card[data-task-id="t-gasket"]')?.getAttribute('data-priority') === 'high'`,
    "t-gasket priority to flip to high",
  );
  const afterMenuPrio = byId(await sampleBoard(win), "t-gasket");
  check(
    "menu-quick-priority",
    JSON.stringify(menuInfo.menuItems) === JSON.stringify(["Edit details", "Delete"]) &&
      menuInfo.hasPriorityGroup &&
      afterMenuPrio?.priority === "high" &&
      afterMenuPrio?.hasHighMark,
    `menu=${JSON.stringify(menuInfo)} after=${JSON.stringify(afterMenuPrio)}`,
  );

  // Restore t-gasket back to normal via editor Priority select
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-task-id="t-gasket"] .task-card__title')?.click()`,
  );
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-gasket"] [data-testid="task-priority-select"]') !== null`,
    "t-gasket editor to open",
  );
  await setSelectValue(
    win,
    '[data-task-id="t-gasket"] [data-testid="task-priority-select"]',
    "normal",
  );
  await waitFor(
    win,
    `document.querySelector('.task-card[data-task-id="t-gasket"]')?.getAttribute('data-priority') === 'normal'`,
    "t-gasket priority to return to normal",
  );
  const restoredGasket = byId(await sampleBoard(win), "t-gasket");
  check(
    "editor-priority-select",
    restoredGasket?.priority === "normal" && !restoredGasket?.hasHighMark,
    `restoredGasket=${JSON.stringify(restoredGasket)}`,
  );

  // 6. Expanded editor displays mentions history
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-task-id="t-tax"] .task-card__title')?.click()`,
  );
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-tax"] [data-testid="task-mentions-list"]') !== null`,
    "t-tax mentions list to render",
  );
  const mentionsPanel = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-task-id="t-tax"] [data-testid="task-mentions-list"]');
    return {
      text: el?.textContent?.trim() ?? '',
      rows: el?.querySelectorAll('.task-editor__mention-row').length ?? 0,
    };
  })()`);
  check(
    "editor-mentions-list",
    mentionsPanel.rows === 3 &&
      mentionsPanel.text.includes("Journal") &&
      mentionsPanel.text.includes("Chat"),
    `mentionsPanel=${JSON.stringify(mentionsPanel)}`,
  );

  // 7. recordTaskMention command increments recent mindshare & deduplicates same (date, source)
  await win.webContents.executeJavaScript(`(async () => {
    await window.lifequest.mapApply({
      type: 'recordTaskMention',
      id: 't-dentist',
      source: 'chat',
      note: 'Need to call Dr. Patel this week',
    });
    await window.lifequest.mapApply({
      type: 'recordTaskMention',
      id: 't-dentist',
      source: 'chat',
      note: 'Need to call Dr. Patel this week',
    });
  })()`);
  // Trigger vault refresh via a harmless update or directly reload route
  const mentionResult = await win.webContents.executeJavaScript(`(() => {
    const st = window.__taskPriorityState();
    const d = st.tasks.find((t) => t.id === 't-dentist');
    return { priority: d?.priority ?? 'normal', count: d?.mentions?.length ?? 0 };
  })()`);
  check(
    "record-task-mention-engine",
    mentionResult.priority === "normal" && mentionResult.count === 4,
    `mentionResult=${JSON.stringify(mentionResult)}`,
  );

  // 8. Dashboard TodayWeekCard surfaces quiet cues
  await win.webContents.executeJavaScript(`window.__taskPriorityGo('/home')`);
  await waitFor(
    win,
    `document.querySelector('.home-task-row[data-task-id="t-tax"]') !== null`,
    "Dashboard TodayWeekCard rows to render",
  );
  const dash = await win.webContents.executeJavaScript(`(() => {
    const row = (id) => {
      const el = document.querySelector('.home-task-row[data-task-id="' + id + '"]');
      return el ? {
        priority: el.getAttribute('data-priority'),
        urgency: el.getAttribute('data-urgency'),
        classes: [...el.classList],
        text: el.textContent?.trim() ?? '',
      } : null;
    };
    return { tax: row('t-tax'), copy: row('t-copy'), gasket: row('t-gasket') };
  })()`);
  check(
    "dashboard-cues",
    dash.tax?.classes.includes("home-task-row--high") &&
      dash.tax?.text.includes("Overdue · 1d") &&
      dash.tax?.text.includes("3×") &&
      dash.copy?.classes.includes("home-task-row--inherited-high") &&
      dash.copy?.text.includes("Goal · 3d") &&
      dash.gasket?.priority === "normal" &&
      !dash.gasket?.classes.includes("home-task-row--high"),
    `dash=${JSON.stringify(dash)}`,
  );
  await capture(win, "task-priority-dashboard.png");

  // 9. Forge Day visual capture
  await win.loadURL(`${baseUrl}?mode=light`);
  await waitFor(
    win,
    `document.querySelectorAll('.task-card[data-task-id]').length >= 9`,
    "light mode board to render",
  );
  await capture(win, "task-priority-day.png");

  check("console-clean", consoleErrors.length === 0, JSON.stringify(consoleErrors));

  const report = {
    pass: errors.length === 0,
    failures: errors,
    what: "Task priority, calendar-derived urgency, soft Goal/Project inheritance, mindshare mentions, and Backlog sorting",
    checks: { scenarios, consoleErrors },
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "task-priority.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  win.destroy();
  app.exit(report.pass ? 0 : 1);
}

app.whenReady().then(run).catch(async (err) => {
  console.error("[task-priority.electron.mjs]", err);
  let bodySnippet = null;
  try {
    if (activeWin && !activeWin.isDestroyed()) {
      bodySnippet = await activeWin.webContents.executeJavaScript(
        `document.body?.innerText?.slice(0, 600) ?? null`,
      );
    }
  } catch {
    // ignore
  }
  try {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, "task-priority.json"),
      `${JSON.stringify({ pass: false, failures: [String(err)], bodySnippet, consoleErrors, consoleLog, checks: { scenarios } }, null, 2)}\n`,
    );
  } catch {
    // ignore write failure on fatal exit
  }
  app.exit(1);
});
