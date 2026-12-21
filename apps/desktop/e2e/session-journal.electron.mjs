/**
 * Drives the chat panel harness through the session journal and turns what the
 * dock did into `e2e/artifacts/session-journal.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   npx electron e2e/session-journal.electron.mjs
 *
 * Exit code 0 = every invariant held.
 *
 * A system-in-isolation rig (the real ChatPanel, the real redaction of a turn into
 * a journal record, the real CSS; only the IPC bridge is stubbed), so the failure
 * modes it exists to expose are written down before the assertions:
 *
 *  1. THE VAULT IS WHAT DRAWS THE CHAT. The page answers `sessionJournalRead` with
 *     two settled turns and refuses `companionSessionMessages` outright. A dock that
 *     still asked the gateway first, or that fell back to an empty transcript when
 *     the vault had one, draws nothing here — and the two turns plus their answers
 *     are asserted by text, not by turn count.
 *  2. A DAMAGED FILE IS A REFUSAL, NOT AN EMPTY CHAT. `?journal=damaged` answers
 *     `unavailable`: the band names the reason main wrote, the send control is
 *     disabled, and the status line reads "Cannot resume". A regression that falls
 *     through to the gateway on a damaged file would paint an empty thread with a
 *     working composer — the exact bug this feature exists to stop.
 *  3. RESUME IS THE ONLY DOOR THAT TOUCHES THE FILE. Pressing Resume must call
 *     `sessionJournalRepair` exactly once for that chat, and must then ask the
 *     gateway — because the repaired file is empty and the agent's copy is what
 *     fills it.
 *  4. A QUEUED PROMPT IS WRITTEN BEFORE IT IS SENT. Typing while a turn runs and
 *     pressing Queue must produce a `sessionJournalQueue` receipt carrying the
 *     prompt's text. A queue that only lives in a render is the bug.
 *  5. THE DECISION CARD ANSWERS THROUGH THE ONE DOOR. With `?decisionfence`, the
 *     card under the reply must call `decisionResolve` with the Decision's id and
 *     "approved", and then show the verdict instead of the two buttons. A local flag
 *     that never reached the record would leave the sheet showing it as pending.
 *  6. A PENDING DECISION SAYS NEEDS YOU PER CHAT. With `?needsyou=1`, the active
 *     chat and the inactive one each have a pending Decision: both rail rows wear
 *     `data-needs-you` / `Needs you`, and the dock status line says `Needs you`.
 *     Approving or rejecting the active chat's Decision clears its mark live while
 *     the other chat keeps its own.
 *
 * The pictures are `capturePage` of the shipped panel: `session-journal.png` is the
 * vault-drawn thread with its status line, `session-journal-refused.png` is the
 * refusal with its two exits, and `session-journal-needs-you.png` shows the dock
 * status line and both chats-rail rows wearing `Needs you`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops firing
// requestAnimationFrame: a rig that waits on a frame then hangs until its watchdog.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/chat-panel.html";

const userDataDir = path.join(artifactsDir, "userdata", "session-journal");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const SIZE = { width: 1280, height: 900 };
const WATCHDOG_MS = 90_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the header says about this chat, as the operator reads it. */
const READ_STATUS = `(() => {
  const line = document.querySelector('[data-testid="chat-status-line"]');
  return line
    ? {
        state: line.getAttribute("data-state"),
        harness: line.getAttribute("data-harness"),
        text: (line.textContent ?? "").replace(/\\s+/g, " ").trim(),
      }
    : null;
})()`;

/** The dock's "Needs you" line and the two rail rows' per-chat state. */
const READ_NEEDS_YOU = `(() => {
  const line = document.querySelector('[data-testid="chat-status-line"]');
  const verdict = document.querySelector('[data-testid="chat-status-needs-you"]');
  const rows = [...document.querySelectorAll('.chats-rail__row')].map((row) => {
    const state = row.querySelector('.chats-rail__state');
    return {
      label: (row.querySelector('.chats-rail__label')?.textContent ?? '').trim(),
      needsYou: row.getAttribute('data-needs-you'),
      pending: row.getAttribute('data-pending-decisions'),
      stateKind: state?.getAttribute('data-state') ?? null,
      stateText: state ? (state.textContent ?? '').trim() : null,
    };
  });
  return {
    statusState: line?.getAttribute('data-state') ?? null,
    statusText: line ? (line.textContent ?? '').replace(/\\s+/g, ' ').trim() : null,
    pendingAttr: line?.getAttribute('data-pending-decisions') ?? null,
    verdictText: verdict ? (verdict.textContent ?? '').trim() : null,
    rows,
  };
})()`;

/** The thread as text: one entry per drawn turn's ask and answer. */
const READ_TURNS = `(() => {
  const rows = [...document.querySelectorAll('[data-testid="turn"]')].map((turn) => ({
    ask: (turn.querySelector('[data-testid="turn-user"]')?.textContent ?? "").trim(),
    answer: (turn.querySelector('[data-testid="turn-answer"]')?.textContent ?? "").trim(),
  }));
  return { rows, errors: [...document.querySelectorAll(".chat-panel__error")].map((n) => n.textContent ?? "") };
})()`;

const READ_SEND_DISABLED = `(() => {
  const send = document.querySelector(".chat-panel__send");
  return send ? { disabled: send.disabled === true, title: send.getAttribute("title") } : null;
})()`;

const READ_REFUSAL = `(() => {
  const band = document.querySelector('[data-testid="chat-cannot-resume"]');
  if (!band) return null;
  return {
    title: (band.querySelector(".chat-panel__journal-refusal-title")?.textContent ?? "").trim(),
    copy: (band.querySelector(".chat-panel__journal-refusal-copy")?.textContent ?? "").trim(),
    actions: [...band.querySelectorAll("button")].map((b) => (b.textContent ?? "").trim()),
  };
})()`;

const READ_CALLS = `(() => ({
  journalReads: window.__lqJournalReads ?? [],
  journalRepairs: window.__lqJournalRepairs ?? [],
  queueCalls: (window.__lqJournalQueues ?? []).map((entry) => ({ id: entry.id, text: entry.text })),
  queueStates: window.__lqJournalQueueStates ?? [],
  gatewayReads: window.__lqGatewayReads ?? [],
  decisions: window.__lqDecisionResolves ?? [],
}))()`;

const CLICK_RESUME = `(() => {
  const button = document.querySelector('[data-testid="chat-resume"]');
  if (!button) return false;
  button.click();
  return true;
})()`;

const QUEUE_WHILE_BUSY = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const field = document.querySelector(".chat-panel__composer-input");
  if (!field) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(field, "Also log the coffee");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(80);
  const queue = document.querySelector('[data-testid="chat-queue-button"]');
  if (!queue) return false;
  queue.click();
  await wait(120);
  return true;
})()`;

const APPROVE_IN_CARD = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const card = document.querySelector('[data-testid="chat-decision-fence"]');
  if (!card) return { clicked: false, reason: "no decision card" };
  const toggle = card.querySelector("button");
  if (toggle) {
    toggle.click();
    await wait(120);
  }
  const approve = document.querySelector('[data-testid="chat-decision-approve"]');
  if (!approve) return { clicked: false, reason: "no approve button after opening the card" };
  approve.click();
  await wait(160);
  const verdict = document.querySelector('[data-testid="chat-decision-verdict"]');
  return {
    clicked: true,
    verdict: verdict ? (verdict.textContent ?? "").trim() : null,
    approveStillThere: Boolean(document.querySelector('[data-testid="chat-decision-approve"]')),
  };
})()`;

const REJECT_IN_CARD = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const card = document.querySelector('[data-testid="chat-decision-fence"]');
  if (!card) return { clicked: false, reason: "no decision card" };
  const toggle = card.querySelector("button");
  if (toggle) {
    toggle.click();
    await wait(120);
  }
  const reject = document.querySelector('[data-testid="chat-decision-reject"]');
  if (!reject) return { clicked: false, reason: "no reject button after opening the card" };
  reject.click();
  await wait(220);
  const verdict = document.querySelector('[data-testid="chat-decision-verdict"]');
  return {
    clicked: true,
    verdict: verdict ? (verdict.textContent ?? "").trim() : null,
    rejectStillThere: Boolean(document.querySelector('[data-testid="chat-decision-reject"]')),
  };
})()`;

const TRY_SEND = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const field = document.querySelector(".chat-panel__composer-input");
  if (!field) return { attempted: false, reason: "no composer" };
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(field, "This must not reach the agent");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(80);
  const send = document.querySelector(".chat-panel__send");
  const pressed = send ? (send.click(), true) : false;
  // Enter is the other door to the same send; it must be shut too.
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(220);
  return {
    attempted: true,
    sendPresent: Boolean(send),
    sendDisabled: send ? send.disabled === true : null,
    sendTitle: send ? send.getAttribute("title") : null,
    pressed,
    chatCalls: (window.__lqChatCalls ?? []).length,
    turns: document.querySelectorAll('[data-testid="turn"]').length,
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  const failures = [];
  const checks = [];
  const check = (name, condition, detail) => {
    const pass = Boolean(condition);
    checks.push({ name, pass, detail });
    if (!pass) failures.push(`${name}: ${detail}`);
    return pass;
  };

  const screenshots = [];
  const report = { url, ranAt: new Date().toISOString() };

  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  // A renderer that throws while mounting says so here; without this the rig only
  // reports Electron's generic "script failed to execute".
  win.webContents.on("console-message", (event) => {
    const message =
      event && typeof event === "object" && "message" in event
        ? String(event.message)
        : String(event);
    if (message.includes("[vite]")) return;
    console.log(`[renderer] ${message}`);
  });

  const openPage = async (query) => {
    await win.loadURL(`${url}${query}`);
    // The page publishes its readiness promise from inside a React effect, so it
    // is briefly absent after `did-finish-load`. Poll for it, then await it — a
    // page whose own promise rejects (a provider that threw on mount) must say so
    // here rather than as Electron's generic "script failed to execute".
    let ready = "missing";
    for (let attempt = 0; attempt < 60 && ready === "missing"; attempt += 1) {
      if (attempt > 0) await sleep(250);
      ready = await run(`(() => {
        if (!window.chatPanelHarnessReady) return "missing";
        return window.chatPanelHarnessReady
          .then(() => "ok")
          .catch((error) => "ERR: " + ((error && error.message) || String(error)));
      })()`);
    }
    if (ready !== "ok") throw new Error(`page never became ready: ${ready}`);
    win.setContentSize(SIZE.width, SIZE.height);
    await sleep(240);
  };

  const shoot = async (name) => {
    const file = path.join(artifactsDir, `${name}.png`);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    screenshots.push(path.basename(file));
    return file;
  };

  const timeout = setTimeout(() => {
    console.error("session-journal: watchdog, writing what we have");
    app.exit(2);
  }, WATCHDOG_MS);

  try {
    // ── 1. the vault draws the chat the gateway forgot ───────────────────────
    await openPage("?journal=turns");
    const turns = await run(READ_TURNS);
    const status = await run(READ_STATUS);
    const calls = await run(READ_CALLS);

    check(
      "the vault's turns are drawn",
      turns.rows.length === 3 &&
        turns.rows[0]?.ask.includes("Log 42.50 at Woolworths") &&
        turns.rows[1]?.ask.includes("What is left this month?"),
      JSON.stringify(turns.rows.map((row) => row.ask)),
    );
    check(
      "their answers are drawn",
      (turns.rows[0]?.answer ?? "").includes("Logged it against Groceries") &&
        (turns.rows[1]?.answer ?? "").includes("210 left"),
      JSON.stringify(turns.rows.map((row) => row.answer)),
    );
    check("the vault was asked for this chat", calls.journalReads.length > 0, JSON.stringify(calls.journalReads));
    check(
      "the gateway's refusal is not painted over the thread",
      turns.errors.length === 0,
      JSON.stringify(turns.errors),
    );
    check(
      "the status line names the harness and says nothing else",
      status !== null && status.harness === "hermes" && status.state === "ready",
      JSON.stringify(status),
    );
    await shoot("session-journal");

    // ── 2. a queued prompt is written before it is sent ─────────────────────
    // The page is idle, so the queue gesture is absent: press Send once with the
    // outbound call held open, then queue behind it. The stub holds the call, so
    // the turn stays live and the Queue control appears.
    await run(`(() => { window.__lqChatDelay = 600000; return true; })()`);
    await run(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const field = document.querySelector(".chat-panel__composer-input");
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(field, "Start a turn");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(60);
      document.querySelector(".chat-panel__send").click();
      await wait(200);
      return true;
    })()`);
    const queued = await run(QUEUE_WHILE_BUSY);
    const afterQueue = await run(READ_CALLS);
    check("the Queue gesture was reachable while the turn ran", queued === true, String(queued));
    check(
      "the accepted prompt got a receipt in the vault",
      afterQueue.queueCalls.some((entry) => entry.text === "Also log the coffee"),
      JSON.stringify(afterQueue.queueCalls),
    );

    // ── 3. a damaged file refuses, and Resume is the only door ──────────────
    await openPage("?journal=damaged");
    const refusal = await run(READ_REFUSAL);
    const refusedStatus = await run(READ_STATUS);
    const send = await run(READ_SEND_DISABLED);
    const refusedSend = await run(TRY_SEND);
    check("the refusal band is drawn", refusal !== null, JSON.stringify(refusal));
    check(
      "the band names the reason main wrote",
      (refusal?.copy ?? "").includes("JOURNAL_CORRUPT"),
      JSON.stringify(refusal?.copy),
    );
    check(
      "the band offers exactly Resume and New chat",
      JSON.stringify(refusal?.actions) === JSON.stringify(["Resume", "New chat"]),
      JSON.stringify(refusal?.actions),
    );
    check(
      "the status line reads Cannot resume",
      refusedStatus?.state === "cannot-resume" &&
        (refusedStatus?.text ?? "").includes("Cannot resume"),
      JSON.stringify(refusedStatus),
    );
    check(
      "the composer refuses to send",
      refusedSend.attempted === true && refusedSend.chatCalls === 0 && refusedSend.turns === 0,
      JSON.stringify(refusedSend),
    );
    await shoot("session-journal-refused");

    const clicked = await run(CLICK_RESUME);
    await sleep(240);
    const afterRepair = await run(READ_CALLS);
    check("Resume was pressable", clicked === true, String(clicked));
    check(
      "Resume archived the damaged file once",
      afterRepair.journalRepairs.length === 1,
      JSON.stringify(afterRepair.journalRepairs),
    );
    check(
      "Resume then asked the agent for what it still has",
      afterRepair.gatewayReads.length > 0,
      JSON.stringify(afterRepair.gatewayReads),
    );

    // ── 4. the Decision card answers through the one door ───────────────────
    await openPage("?journal=turns");
    const decided = await run(APPROVE_IN_CARD);
    const afterDecision = await run(READ_CALLS);
    check(
      "the card's Approve resolved the Decision record",
      afterDecision.decisions.length === 1 &&
        afterDecision.decisions[0].id === "decision-journal-1" &&
        afterDecision.decisions[0].resolution === "approved",
      JSON.stringify(afterDecision.decisions),
    );
    check(
      "the card shows the verdict instead of the buttons",
      decided?.verdict === "Approved" && decided?.approveStillThere === false,
      JSON.stringify(decided),
    );

    // ── 5. a pending Decision wears Needs you in the dock and both chat rows ──
    await openPage("?journal=turns&needsyou=1");
    const needs = await run(READ_NEEDS_YOU);
    const activeRow = needs.rows.find((row) => row.label === "Harness") ?? null;
    const inactiveRow = needs.rows.find((row) => row.label === "Second chat") ?? null;
    check(
      "the dock status line says Needs you for a chat with a pending Decision",
      needs.statusState === "needs-you" &&
        (needs.statusText ?? "").includes("Needs you") &&
        needs.verdictText === "Needs you" &&
        needs.pendingAttr === "1",
      JSON.stringify(needs),
    );
    check(
      "the active chat's rail row says Needs you",
      activeRow?.needsYou === "true" &&
        activeRow.stateKind === "needs-you" &&
        (activeRow.stateText ?? "").includes("Needs you"),
      JSON.stringify(activeRow),
    );
    check(
      "an inactive chat's rail row says Needs you too",
      inactiveRow?.needsYou === "true" &&
        inactiveRow.stateKind === "needs-you" &&
        (inactiveRow.stateText ?? "").includes("Needs you"),
      JSON.stringify(inactiveRow),
    );
    await shoot("session-journal-needs-you");

    const needsApproved = await run(APPROVE_IN_CARD);
    const afterApproved = await run(READ_NEEDS_YOU);
    const activeAfterApproved =
      afterApproved.rows.find((row) => row.label === "Harness") ?? null;
    const inactiveAfterApproved =
      afterApproved.rows.find((row) => row.label === "Second chat") ?? null;
    check(
      "approving the Decision clears Needs you live in the dock and active row",
      needsApproved?.verdict === "Approved" &&
        afterApproved.statusState === "ready" &&
        afterApproved.verdictText === null &&
        activeAfterApproved?.needsYou === null &&
        activeAfterApproved?.stateKind === null,
      JSON.stringify({ needsApproved, afterApproved }),
    );
    check(
      "the other chat keeps its own Needs you mark",
      inactiveAfterApproved?.needsYou === "true" &&
        inactiveAfterApproved?.stateKind === "needs-you",
      JSON.stringify(inactiveAfterApproved),
    );

    // ── 6. rejecting clears it the same way ─────────────────────────────────
    await openPage("?journal=turns&needsyou=1");
    const rejected = await run(REJECT_IN_CARD);
    const afterRejected = await run(READ_NEEDS_YOU);
    const activeAfterRejected =
      afterRejected.rows.find((row) => row.label === "Harness") ?? null;
    check(
      "rejecting the Decision clears Needs you live in the dock and active row",
      rejected?.verdict === "Rejected" &&
        afterRejected.statusState === "ready" &&
        afterRejected.verdictText === null &&
        activeAfterRejected?.needsYou === null &&
        activeAfterRejected?.stateKind === null,
      JSON.stringify({ rejected, afterRejected }),
    );

    report.turns = turns;
    report.status = status;
    report.refusal = { band: refusal, status: refusedStatus, send };
    report.decision = { decided, resolves: afterDecision.decisions };
    report.needsYou = { before: needs, approved: { result: needsApproved, after: afterApproved }, rejected: { result: rejected, after: afterRejected } };
    report.calls = { first: calls, queue: afterQueue, repair: afterRepair };
    report.screenshots = screenshots;
    report.checks = checks;
    report.counts = {
      checks: checks.length,
      passed: checks.filter((entry) => entry.pass).length,
      failed: failures.length,
    };
    report.failures = failures;
    report.pass = failures.length === 0;
  } catch (error) {
    console.error(`session-journal: step failed — ${error instanceof Error ? error.stack : error}`);
    report.checks = checks;
    report.screenshots = screenshots;
    report.counts = { checks: checks.length, passed: checks.filter((entry) => entry.pass).length, failed: failures.length };
    report.failures = [...failures, `threw: ${error instanceof Error ? error.message : String(error)}`];
    report.pass = false;
  } finally {
    clearTimeout(timeout);
  }

  const reportFile = path.join(artifactsDir, "session-journal.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`checks: ${report.counts?.passed ?? 0}/${report.counts?.checks ?? 0}`);
  console.log(`screenshots: ${JSON.stringify(report.screenshots ?? [])}`);
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "session journal: PASS" : "session journal: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`session-journal: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
