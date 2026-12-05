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
 * of them is the report being written. So the composer carries one tray whose
 * trigger says how many of the period's journal days the interview has and
 * whether the page is going out, and whose inventory names the review, the
 * days, the cards and the page control. The claims below are the two halves of
 * that sentence and the seam between them.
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
 * The composer's context row, in one pass. The tray is the row's one control on
 * a review chat, and the page pill must be absent there; the sample reads both
 * so a rig that quietly left the old pill behind fails.
 */
const SAMPLE = `(() => {
  const tray = document.querySelector('[data-testid="chat-context-tray"]');
  const trayLabel = tray ? tray.querySelector('.chat-panel__tray-pill-label') : null;
  const trayKind = tray ? tray.querySelector('.chat-panel__tray-pill-kind') : null;
  const pop = document.querySelector('.chat-panel__tray-pop');
  const pagePill = document.querySelector('[data-testid="chat-page-context"]');
  const pageLabel = pagePill ? pagePill.querySelector('[data-testid="chat-page-context-label"]') : null;
  const pageKind = pagePill ? pagePill.querySelector('.chat-panel__page-kind') : null;
  const cardPills = [...document.querySelectorAll('[data-testid="chat-context-pill"]')];
  const action = pop ? pop.querySelector('.chat-panel__tray-action') : null;
  const link = pop ? pop.querySelector('.chat-panel__tray-link') : null;
  const line = document.querySelector('.chat-panel__contexts');
  const field = document.querySelector('.chat-panel__composer-input');
  const root = document.querySelector('[data-page-context-root]');
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const trayBox = box(tray);
  const fieldRect = box(field);
  const heading = root ? root.querySelector('h1, h2') : null;
  return {
    path: window.reviewContextPath ?? null,
    tray: tray ? {
      text: (tray.textContent || '').trim(),
      label: trayLabel ? (trayLabel.textContent || '').trim() : null,
      labelFits: trayLabel ? trayLabel.scrollWidth <= trayLabel.clientWidth + 1 : false,
      kind: trayKind ? (trayKind.textContent || '').trim() : null,
      page: tray.dataset.page ?? null,
      expanded: tray.getAttribute('aria-expanded'),
      aria: tray.getAttribute('aria-label'),
      title: tray.getAttribute('title'),
    } : null,
    pop: pop ? {
      text: (pop.textContent || '').trim(),
      eyebrow: (pop.querySelector('.chat-panel__tray-eyebrow') || {}).textContent ?? null,
      title: (pop.querySelector('.chat-panel__tray-title') || {}).textContent ?? null,
      sub: (pop.querySelector('.chat-panel__tray-sub') || {}).textContent ?? null,
      rows: [...pop.querySelectorAll('.chat-panel__tray-row')].map((row) => (row.textContent || '').trim()),
      days: [...pop.querySelectorAll('.chat-panel__tray-day')].map((el) => (el.textContent || '').trim()),
      cards: [...pop.querySelectorAll('.chat-panel__tray-card-label')].map((el) => (el.textContent || '').trim()),
      action: action ? (action.textContent || '').trim() : null,
      link: link ? (link.textContent || '').trim() : null,
    } : null,
    pagePill: pagePill ? {
      label: pageLabel ? (pageLabel.textContent || '').trim() : null,
      kind: pageKind ? (pageKind.textContent || '').trim() : null,
      state: pagePill.dataset.state ?? null,
      pressed: pagePill.getAttribute('aria-pressed'),
    } : null,
    cardPillCount: cardPills.length,
    inLine: Boolean(tray && line && tray.parentElement?.parentElement === line),
    trayAboveField: Boolean(trayBox && fieldRect && trayBox.bottom <= fieldRect.top + 1),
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

async function closeTray(win) {
  await win.webContents.executeJavaScript(
    `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`,
  );
  await waitFor(
    win,
    "!document.querySelector('.chat-panel__tray-pop')",
    "the tray to close",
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
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="chat-context-tray"]'))`,
    "the context tray",
    15_000,
  );

  const checks = {};

  checks.skin = await win.webContents.executeJavaScript(
    "({ name: window.reviewContextSkin, applied: document.documentElement.dataset.skin ?? null })",
  );
  if (!checks.skin.name || checks.skin.applied !== checks.skin.name) {
    failure(`the harness did not paint in the app's skin: ${JSON.stringify(checks.skin)}`);
  }

  // ── 1. the review page starts out of context, at a glance ────────────────
  const landing = await sample(win);
  checks.landing = landing;
  check(
    "the-review-page-starts-out-of-context",
    landing.path === "/review/weekly" &&
      landing.tray !== null &&
      landing.tray.label === "7 journal days" &&
      landing.tray.labelFits === true &&
      landing.tray.kind === "page off" &&
      landing.tray.page === "off" &&
      landing.tray.expanded === "false" &&
      /page off/i.test(landing.tray.aria ?? "") &&
      landing.pagePill === null &&
      landing.cardPillCount === 0 &&
      landing.inLine === true &&
      landing.trayAboveField === true,
    `on ${landing.path} the row read tray=${JSON.stringify(landing.tray)} ` +
      `pagePill=${JSON.stringify(landing.pagePill)} cards=${landing.cardPillCount} ` +
      `(inLine=${landing.inLine}, aboveField=${landing.trayAboveField})`,
  );

  // ── 2. the tray opens into the interview's sources ───────────────────────
  await click(win, '[data-testid="chat-context-tray"]');
  await waitFor(
    win,
    "Boolean(document.querySelector('.chat-panel__tray-pop'))",
    "the context tray",
  );
  const opened = await sample(win);
  checks.opened = opened;
  const openedText = opened.pop?.text ?? "";
  check(
    "the-tray-opens-into-the-interviews-sources",
    opened.tray?.expanded === "true" &&
      opened.pop !== null &&
      opened.pop.eyebrow === "In context" &&
      opened.pop.title === "Weekly review" &&
      /2-8 Nov '26 \(W45\)/.test(opened.pop.sub ?? "") &&
      /the whole life/.test(opened.pop.sub ?? "") &&
      (opened.pop.rows ?? []).some((row) => /Journal/.test(row) && /7 days/.test(row)) &&
      (opened.pop.rows ?? []).some((row) => /Page/.test(row) && /Weekly/.test(row) && /off/.test(row)) &&
      opened.pop.action === "Send this page" &&
      opened.pop.link === "Show days" &&
      !/Signals \d/.test(openedText),
    `the tray read ${JSON.stringify(opened.pop)}`,
  );

  // ── 3. the journal disclosure names the period's days ────────────────────
  await click(win, ".chat-panel__tray-link");
  await waitFor(
    win,
    "document.querySelectorAll('.chat-panel__tray-day').length > 0",
    "the journal days",
  );
  const days = await sample(win);
  checks.journal = days;
  check(
    "the-journal-disclosure-names-the-periods-days",
    days.pop?.days.length === 7 &&
      days.pop.days[0] === "8 Nov 2026" &&
      days.pop.days[6] === "2 Nov 2026" &&
      !days.pop.days.some((day) => day.includes("30 Oct")) &&
      days.pop.link === "Hide days",
    `the days read ${JSON.stringify(days.pop)}`,
  );
  const trayShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "review-context-tray.png"),
    trayShot.toPNG(),
  );
  await closeTray(win);

  // ── 4. off means the turn quotes nothing ──────────────────────────────────
  const whileOff = await send(win, OFF_TURN);
  const offContext = whileOff?.instructionsContext ?? {};
  const offTurn = {
    hasKey: Object.prototype.hasOwnProperty.call(offContext, "pageContext"),
    quotes: /PAGE CONTEXT/.test(whileOff?.instructions ?? ""),
    quotedWeekly: (whileOff?.instructions ?? "").includes(
      "This page is the report being written.",
    ),
  };
  checks.offTurn = offTurn;
  check(
    "a-review-turn-sent-while-off-quotes-nothing",
    offTurn.hasKey === false && offTurn.quotes === false && offTurn.quotedWeekly === false,
    `the turn carried pageContext=${offTurn.hasKey} and its instruction ` +
      `${offTurn.quotes ? "still quoted the page" : "quoted nothing"}`,
  );

  // ── 5. the page can still be sent on purpose, from the tray ──────────────
  await click(win, '[data-testid="chat-context-tray"]');
  await waitFor(
    win,
    "Boolean(document.querySelector('.chat-panel__tray-action'))",
    "the tray's page action",
  );
  await click(win, ".chat-panel__tray-action");
  await waitFor(
    win,
    `document.querySelector('.chat-panel__tray-action')?.textContent === 'Stop sending'`,
    "the page to turn on",
  );
  const turnedOn = await sample(win);
  check(
    "the-page-can-be-turned-back-on",
    turnedOn.tray?.kind === "page on" &&
      turnedOn.tray?.page === "on" &&
      (turnedOn.pop?.rows ?? []).some(
        (row) => /Page/.test(row) && /Weekly/.test(row) && /in context/.test(row),
      ) &&
      turnedOn.pop?.action === "Stop sending",
    `after the press the tray read ${JSON.stringify(turnedOn.tray)} and ${JSON.stringify(turnedOn.pop?.rows)}`,
  );
  await closeTray(win);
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

  // ── 6. an ordinary chat keeps the pill, and the route defaults hold ──────
  await openTab(win, "session-other");
  await waitFor(
    win,
    "!document.querySelector('[data-testid=\"chat-context-tray\"]') && Boolean(document.querySelector('[data-testid=\"chat-page-context\"]'))",
    "the ordinary chat's page pill",
  );
  await go(win, "/home");
  const home = await sample(win);
  await go(win, "/review/analytics");
  const analytics = await sample(win);
  await go(win, "/review/weekly");
  const back = await sample(win);
  checks.defaults = {
    home: home.pagePill,
    analytics: analytics.pagePill,
    back: back.pagePill,
  };
  check(
    "only-the-cadence-pages-start-out-of-context",
    home.pagePill?.state === "on" &&
      home.pagePill?.label === "Dashboard" &&
      analytics.pagePill?.state === "on" &&
      analytics.pagePill?.label === "Analytics" &&
      back.pagePill?.state === "off" &&
      back.pagePill?.label === "Weekly" &&
      back.tray === null,
    `home=${JSON.stringify(home.pagePill)} analytics=${JSON.stringify(analytics.pagePill)} ` +
      `back=${JSON.stringify(back.pagePill)} tray=${JSON.stringify(back.tray)}`,
  );

  // ── 7. the tray follows the chat, not the route ──────────────────────────
  await openTab(win, "session-weekly");
  await waitFor(
    win,
    `document.querySelector('[data-testid="chat-context-tray"] .chat-panel__tray-pill-label')?.textContent === '7 journal days'`,
    "the weekly interview's tray",
  );
  const weekly = await sample(win);
  await openTab(win, "session-daily");
  await waitFor(
    win,
    `document.querySelector('[data-testid="chat-context-tray"] .chat-panel__tray-pill-label')?.textContent === '1 journal day'`,
    "the daily interview's tray",
  );
  const daily = await sample(win);
  await click(win, '[data-testid="chat-context-tray"]');
  await waitFor(
    win,
    "Boolean(document.querySelector('.chat-panel__tray-pop'))",
    "the daily tray",
  );
  const dailyOpen = await sample(win);
  await closeTray(win);
  await openTab(win, "session-other");
  await waitFor(
    win,
    "!document.querySelector('[data-testid=\"chat-context-tray\"]') && Boolean(document.querySelector('[data-testid=\"chat-page-context\"]'))",
    "the tray to leave the ordinary chat",
  );
  const other = await sample(win);
  await openTab(win, "session-weekly");
  await waitFor(
    win,
    `document.querySelector('[data-testid="chat-context-tray"] .chat-panel__tray-pill-label')?.textContent === '7 journal days'`,
    "the weekly tray to come back",
  );
  const weeklyAgain = await sample(win);
  checks.chatBinding = {
    weekly: weekly.tray,
    daily: daily.tray,
    dailyOpen: dailyOpen.pop,
    other: other.tray,
    otherPill: other.pagePill,
    weeklyAgain: weeklyAgain.tray,
  };
  check(
    "the-tray-follows-the-interview-and-no-other-chat",
    weekly.tray?.label === "7 journal days" &&
      daily.tray?.label === "1 journal day" &&
      dailyOpen.pop?.title === "Daily review" &&
      /4 Nov 2026/.test(dailyOpen.pop?.sub ?? "") &&
      /the day as a whole/.test(dailyOpen.pop?.sub ?? "") &&
      (dailyOpen.pop?.rows ?? []).some((row) => /Journal/.test(row) && /1 day/.test(row)) &&
      other.tray === null &&
      other.pagePill?.state === "off" &&
      weeklyAgain.tray?.label === "7 journal days",
    `weekly=${JSON.stringify(weekly.tray)} daily=${JSON.stringify(daily.tray)} ` +
      `dailyOpen=${JSON.stringify(dailyOpen.pop)} other=${JSON.stringify(other.tray)} ` +
      `otherPill=${JSON.stringify(other.pagePill)}`,
  );

  // ── 8. the cards have a home in the tray, and no pill beside it ──────────
  await click(win, '[data-testid="chat-context-tray"]');
  await waitFor(
    win,
    "Boolean(document.querySelector('.chat-panel__tray-pop'))",
    "the tray",
  );
  await win.webContents.executeJavaScript("window.reviewTrayAddCard?.()");
  await waitFor(
    win,
    "document.querySelectorAll('.chat-panel__tray-card-label').length === 1",
    "the card in the tray",
  );
  const withCard = await sample(win);
  await click(win, ".chat-panel__tray-card-remove");
  await waitFor(
    win,
    "!document.querySelector('.chat-panel__tray-card-label')",
    "the card to leave the tray",
  );
  const withoutCard = await sample(win);
  checks.cards = {
    withCard: withCard.pop,
    cardPillsWhileTray: withCard.cardPillCount,
    afterRemove: withoutCard.pop,
    cardPillsAfter: withoutCard.cardPillCount,
  };
  check(
    "the-trays-cards-are-removable-here",
    withCard.pop?.cards?.[0] === "Weekly expenses" &&
      withCard.cardPillCount === 0 &&
      (withCard.pop?.rows ?? []).some((row) => /Cards/.test(row) && /1 card/.test(row)) &&
      withoutCard.pop?.cards?.length === 0 &&
      withoutCard.cardPillCount === 0,
    `with card: ${JSON.stringify(withCard.pop)} pills=${withCard.cardPillCount}; ` +
      `after: ${JSON.stringify(withoutCard.pop)} pills=${withoutCard.cardPillCount}`,
  );
  await closeTray(win);

  // ── 9. nothing unexpected, nothing on fire ───────────────────────────────
  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  // ── the artifact: the row at rest, the page off, the journal at a glance ─
  await go(win, "/review/weekly");
  await win.webContents.executeJavaScript(`(() => {
    const pop = document.querySelector('.chat-panel__tray-pop');
    if (pop) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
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
    `landing: path=${checks.landing.path} tray=${JSON.stringify(checks.landing.tray?.label)} ` +
      `state=${checks.landing.tray?.kind} pagePill=${checks.landing.pagePill}`,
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
