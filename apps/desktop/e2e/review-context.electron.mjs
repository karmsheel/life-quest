/**
 * Drives the review-context rig and turns what the composer actually does into
 * `e2e/artifacts/review-context.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/review-context.electron.mjs
 *
 * Exit code 0 = every claim held. The JSON report is the repeatable artifact:
 * same command, same claims, no eyeballing the app required.
 *
 * WHAT THIS RIG IS ABOUT
 *
 * A review interview is about the period the operator lived; the page in front
 * of them is the report being written. So the five Review cadence pages start
 * with the screen out of context, and the composer says how many of the
 * period's journal days the interview already carries. The claims below are the
 * two halves of that sentence and the seam between them.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting and then stops firing animation frames.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/review-context.html";
const DEFAULT_SIZE = { width: 1280, height: 1000 };

const OFF_TURN = "What did I read this week?";
const ON_TURN = "What does this page say?";

/**
 * The composer's context line, in one pass. `pill` is the page control; `chip`
 * is the review's journal. Both are read by their own test ids so a class
 * rename cannot quietly make the claim pass.
 */
const SAMPLE = `(() => {
  const pill = document.querySelector('[data-testid="chat-page-context"]');
  const label = pill ? pill.querySelector('[data-testid="chat-page-context-label"]') : null;
  const kind = pill ? pill.querySelector('.chat-panel__page-kind') : null;
  const chip = document.querySelector('[data-testid="chat-journal-context"]');
  const chipLabel = chip ? chip.querySelector('.chat-panel__journal-label') : null;
  const pop = document.querySelector('.chat-panel__journal-pop');
  const line = document.querySelector('.chat-panel__contexts');
  const composerBox = document.querySelector('.chat-panel__composer-box');
  const field = document.querySelector('.chat-panel__composer-input');
  const root = document.querySelector('[data-page-context-root]');
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const pillBox = box(pill);
  const fieldRect = box(field);
  const heading = root ? root.querySelector('h1, h2') : null;
  return {
    path: window.reviewContextPath ?? null,
    pill: pill ? {
      text: (pill.textContent || '').trim(),
      label: label ? (label.textContent || '').trim() : null,
      kind: kind ? (kind.textContent || '').trim() : null,
      state: pill.dataset.state ?? null,
      pressed: pill.getAttribute('aria-pressed'),
      aria: pill.getAttribute('aria-label'),
      title: pill.getAttribute('title'),
    } : null,
    chip: chip ? {
      text: (chip.textContent || '').trim(),
      label: chipLabel ? (chipLabel.textContent || '').trim() : null,
      // The count must be fully drawn, not ellipsized to "7 journal …" when the
      // page pill shares the line.
      labelFits: chipLabel ? chipLabel.scrollWidth <= chipLabel.clientWidth + 1 : false,
      aria: chip.getAttribute('aria-label'),
      expanded: chip.getAttribute('aria-expanded'),
      title: chip.getAttribute('title'),
      truncated: chip.dataset.truncated ?? null,
    } : null,
    pop: pop ? {
      text: (pop.textContent || '').trim(),
      days: [...pop.querySelectorAll('.chat-panel__journal-day')].map((el) => (el.textContent || '').trim()),
      note: (pop.querySelector('.chat-panel__journal-note') || {}).textContent ?? null,
    } : null,
    inLine: Boolean(pill && line && pill.parentElement === line),
    chipInLine: Boolean(chip && line && chip.parentElement?.parentElement === line),
    pillAboveField: Boolean(pillBox && fieldRect && pillBox.bottom <= fieldRect.top + 1),
    pageHeading: heading ? (heading.textContent || '').trim() : null,
    calls: (window.__reviewContextCalls ?? []).length,
  };
})()`;

const errors = [];
const scenarios = [];

function failure(message) {
  errors.push(message);
  return message;
}

function check(name, pass, detail) {
  scenarios.push({
    name,
    pass: Boolean(pass),
    detail: pass ? null : (detail ?? "failed"),
  });
  if (!pass) failure(`${name}: ${detail ?? "failed"}`);
  return Boolean(pass);
}

function waitFor(win, expression, label, timeoutMs = 10_000) {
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
const sample = (win) => win.webContents.executeJavaScript(SAMPLE);
const calls = (win) =>
  win.webContents.executeJavaScript("window.__reviewContextCalls ?? []");

async function go(win, route) {
  await win.webContents.executeJavaScript(
    `window.reviewContextGo(${JSON.stringify(route)})`,
  );
  await waitFor(
    win,
    `window.reviewContextPath === ${JSON.stringify(route)}`,
    `the ${route} route`,
  );
  await sleep(80);
}

async function click(win, selector) {
  const clicked = await win.webContents.executeJavaScript(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`,
  );
  if (!clicked) throw new Error(`no element for ${selector}`);
  await sleep(80);
}

async function send(win, text) {
  await waitFor(
    win,
    `(() => { const el = document.querySelector('.chat-panel__composer-input'); return Boolean(el) && !el.disabled; })()`,
    "the composer to be usable",
  );
  const before = (await calls(win)).length;
  await win.webContents.executeJavaScript(`(async () => {
    const el = document.querySelector('.chat-panel__composer-input');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(text)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const send = document.querySelector('.chat-panel__send');
    if (!send) return false;
    send.click();
    return true;
  })()`);
  await waitFor(
    win,
    `(window.__reviewContextCalls ?? []).length > ${before}`,
    "the turn to be sent",
  );
  return (await calls(win))[before];
}

async function closePopover(win) {
  await win.webContents.executeJavaScript(
    `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`,
  );
  await waitFor(
    win,
    "!document.querySelector('.chat-panel__journal-pop')",
    "the journal popover to close",
  );
}

async function openTab(win, id) {
  await click(win, `[data-tab-id="${id}"] .chat-panel__tab-main`);
  await waitFor(
    win,
    `document.querySelector('[data-tab-id="${id}"]')?.querySelector('[role="tab"]')?.getAttribute('aria-selected') === 'true'`,
    `the ${id} tab`,
  );
}

async function main() {
  const sessionPartition = `review-context-${Date.now()}`;
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: sessionPartition,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  await win.loadURL(`${url}?v=${Date.now()}`);
  await win.webContents.executeJavaScript("window.reviewContextReady");
  await waitFor(
    win,
    `(() => { const el = document.querySelector('.chat-panel__composer-input'); return Boolean(el) && !el.disabled; })()`,
    "the composer to be usable",
  );
  // The chip reads the journal index after the vault lands; wait for the
  // binding rather than a fixed pause.
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="chat-journal-context"]'))`,
    "the journal chip",
    15_000,
  );

  const checks = {};

  checks.skin = await win.webContents.executeJavaScript(
    "({ name: window.reviewContextSkin, applied: document.documentElement.dataset.skin ?? null })",
  );
  if (!checks.skin.name || checks.skin.applied !== checks.skin.name) {
    failure(`the harness did not paint in the app's skin: ${JSON.stringify(checks.skin)}`);
  }

  // ── 1. the review page starts out of context, and says so ────────────────
  const landing = await sample(win);
  checks.landing = landing;
  check(
    "the-review-page-starts-out-of-context",
    landing.path === "/review/weekly" &&
      landing.pill !== null &&
      landing.pill.state === "off" &&
      landing.pill.pressed === "false" &&
      landing.pill.label === "Weekly" &&
      /^off$/i.test(landing.pill.kind ?? "") &&
      /review pages start out of context/i.test(landing.pill.aria ?? "") &&
      /review pages start out of context/i.test(landing.pill.title ?? "") &&
      landing.inLine === true &&
      landing.pillAboveField === true,
    `on ${landing.path} the pill read ${JSON.stringify(landing.pill)} ` +
      `(inLine=${landing.inLine}, aboveField=${landing.pillAboveField})`,
  );

  // ── 2. the interview's journal is named, with the period's days ──────────
  check(
    "the-interview-names-its-journal",
    landing.chip !== null &&
      landing.chip.label === "7 journal days" &&
      landing.chip.labelFits === true &&
      /in context/i.test(landing.chip.title ?? "") &&
      landing.chip.expanded === "false" &&
      landing.chipInLine === true,
    `the journal chip read ${JSON.stringify(landing.chip)} ` +
      `(inLine=${landing.chipInLine})`,
  );

  // ── 3. off means the turn quotes nothing ──────────────────────────────────
  const whileOff = await send(win, OFF_TURN);
  const offContext = whileOff?.instructionsContext ?? {};
  const offTurn = {
    hasKey: Object.prototype.hasOwnProperty.call(offContext, "pageContext"),
    quotes: /PAGE CONTEXT/.test(whileOff?.instructions ?? ""),
    quotedWeekly: (whileOff?.instructions ?? "").includes("This page is the report being written."),
  };
  checks.offTurn = offTurn;
  check(
    "a-review-turn-sent-while-off-quotes-nothing",
    offTurn.hasKey === false && offTurn.quotes === false && offTurn.quotedWeekly === false,
    `the turn carried pageContext=${offTurn.hasKey} and its instruction ` +
      `${offTurn.quotes ? "still quoted the page" : "quoted nothing"}`,
  );

  // ── 4. the journal disclosure is readable, and only this period's days ───
  await click(win, '[data-testid="chat-journal-context"]');
  await waitFor(
    win,
    "Boolean(document.querySelector('.chat-panel__journal-pop'))",
    "the journal popover",
  );
  const open = await sample(win);
  checks.journal = open;
  check(
    "the-journal-disclosure-names-the-periods-days",
    open.chip?.expanded === "true" &&
      open.pop !== null &&
      open.pop.days.length === 7 &&
      open.pop.days[0] === "8 Nov 2026" &&
      open.pop.days[6] === "2 Nov 2026" &&
      !open.pop.days.some((day) => day.includes("30 Oct")) &&
      /weekly|week/i.test(open.pop.text) &&
      /ride every turn|most recent/i.test(open.pop.note ?? ""),
    `the popover read ${JSON.stringify(open.pop)}`,
  );
  const journalShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "review-context-journal.png"),
    journalShot.toPNG(),
  );
  await closePopover(win);

  // ── 5. the operator can still send the page on purpose ───────────────────
  await click(win, '[data-testid="chat-page-context"]');
  const turnedOn = await sample(win);
  check(
    "the-page-can-be-turned-back-on",
    turnedOn.pill?.state === "on" &&
      turnedOn.pill?.pressed === "true" &&
      turnedOn.pill?.label === "Weekly",
    `the pill read ${JSON.stringify(turnedOn.pill)}`,
  );
  const pageTurn = await send(win, ON_TURN);
  const pageContext = pageTurn?.instructionsContext?.pageContext ?? null;
  checks.pageTurn = {
    pageContext,
    hasBlock: /PAGE CONTEXT/.test(pageTurn?.instructions ?? ""),
    quotedWeekly: (pageTurn?.instructions ?? "").includes(
      "This page is the report being written.",
    ),
  };
  check(
    "an-overridden-turn-carries-the-screen",
    pageContext?.route === "/review/weekly" &&
      pageContext?.label === "Weekly" &&
      (pageContext?.body ?? "").includes("Weekly review") &&
      checks.pageTurn.hasBlock === true &&
      checks.pageTurn.quotedWeekly === true,
    `the turn carried ${JSON.stringify(pageContext)}; markers=${checks.pageTurn.hasBlock}, ` +
      `quoted=${checks.pageTurn.quotedWeekly}`,
  );
  const onShot = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "review-context-on.png"),
    onShot.toPNG(),
  );

  // ── 6. walking away uses the next page's own default ─────────────────────
  await go(win, "/home");
  const home = await sample(win);
  await go(win, "/review/analytics");
  const analytics = await sample(win);
  await go(win, "/review/weekly");
  const back = await sample(win);
  checks.defaults = {
    home: home.pill,
    analytics: analytics.pill,
    back: back.pill,
  };
  check(
    "only-the-cadence-pages-start-out-of-context",
    home.pill?.state === "on" &&
      home.pill?.label === "Dashboard" &&
      analytics.pill?.state === "on" &&
      analytics.pill?.label === "Analytics" &&
      back.pill?.state === "off" &&
      back.pill?.label === "Weekly",
    `home=${JSON.stringify(home.pill)} analytics=${JSON.stringify(analytics.pill)} ` +
      `back=${JSON.stringify(back.pill)}`,
  );

  // ── 7. the chip follows the CHAT, not the route ──────────────────────────
  await openTab(win, "session-daily");
  await waitFor(
    win,
    `document.querySelector('[data-testid="chat-journal-context"] .chat-panel__journal-label')?.textContent === '1 journal day'`,
    "the daily interview's single journal day",
  );
  const daily = await sample(win);
  await openTab(win, "session-other");
  await waitFor(
    win,
    `!document.querySelector('[data-testid="chat-journal-context"]')`,
    "the chip to leave the normal chat",
  );
  const other = await sample(win);
  await openTab(win, "session-weekly");
  await waitFor(
    win,
    `document.querySelector('[data-testid="chat-journal-context"] .chat-panel__journal-label')?.textContent === '7 journal days'`,
    "the weekly interview's journal to come back",
  );
  const weeklyAgain = await sample(win);
  checks.chatBinding = {
    daily: daily.chip,
    other: other.chip,
    weeklyAgain: weeklyAgain.chip,
    otherPill: other.pill,
  };
  check(
    "the-journal-chip-follows-the-interview-and-no-other-chat",
    daily.chip?.label === "1 journal day" &&
      other.chip === null &&
      other.pill?.state === "off" &&
      weeklyAgain.chip?.label === "7 journal days",
    `daily=${JSON.stringify(daily.chip)} other=${JSON.stringify(other.chip)} ` +
      `weekly=${JSON.stringify(weeklyAgain.chip)} otherPill=${JSON.stringify(other.pill)}`,
  );

  // ── 8. nothing unexpected, nothing on fire ───────────────────────────────
  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  // ── the artifact: the landing state, both controls in one frame ──────────
  await go(win, "/review/weekly");
  await win.webContents.executeJavaScript(`(() => {
    const pill = document.querySelector('[data-testid="chat-page-context"]');
    if (pill && pill.dataset.state === 'on') pill.click();
    return true;
  })()`);
  await sleep(120);
  const offShot = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "review-context-off.png"),
    offShot.toPNG(),
  );

  const report = {
    pass: errors.length === 0,
    failures: errors,
    checks: { ...checks, scenarios },
  };
  fs.writeFileSync(
    path.join(artifactsDir, "review-context.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  console.log(
    `landing: path=${checks.landing.path} pill=${checks.landing.pill?.state} ` +
      `journal=${JSON.stringify(checks.landing.chip?.label)}`,
  );
  console.log(
    `turns: off-carried-page=${checks.offTurn.hasKey} on-carried-page=${checks.pageTurn.pageContext?.route ?? "none"} ` +
      `defaults home=${checks.defaults.home?.state} analytics=${checks.defaults.analytics?.state} review=${checks.defaults.back?.state}`,
  );
  console.log(
    `binding: daily=${JSON.stringify(checks.chatBinding.daily?.label)} ` +
      `other=${JSON.stringify(checks.chatBinding.other)} weekly=${JSON.stringify(checks.chatBinding.weeklyAgain?.label)}`,
  );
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
  console.error("review-context rig timed out");
  app.exit(1);
}, 90_000);
