/**
 * Drives the chat panel harness through a live turn and turns the composer's two
 * answers to it into `e2e/artifacts/composer-steer-queue.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   npx electron e2e/composer-steer-queue.electron.mjs
 *
 * Exit code 0 = every invariant held.
 *
 * The failure modes this rig exists to expose, written down before the assertions:
 *
 *  1. THE SEND KEY QUEUES. A prompt typed at a live turn is the next question far
 *     more often than it is a correction, and injecting it destroys the answer the
 *     agent was mid-way through writing. So the configured send gesture — Ctrl+Enter
 *     on this page's default — must land the message in the queue, and must reach
 *     `companionRunSteer` zero times. A regression that steers on the keystroke is
 *     the original complaint this feature answers.
 *  2. STEERING IS AN EXPLICIT ACT. The **Steer** control must call
 *     `companionRunSteer` with the field's text and clear the field, so an operator
 *     who means to interrupt gets the turn changed as immediately as the transport
 *     allows. The queue must not also receive that message: one press, one outcome.
 *  3. THE QUEUE IS NAMED AND REMOVABLE. Each queued message is one row carrying the
 *     word **Queued**, its text, and a remove control; the count in the dock's
 *     status line matches the rows. A queue that only lives in a render is a
 *     message the operator cannot see and cannot take back.
 *
 * The picture is `capturePage` of the shipped composer: a live turn, the two
 * controls, and two queued lines under the field.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/chat-panel.html";

const userDataDir = path.join(artifactsDir, "userdata", "composer-steer-queue");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const SIZE = { width: 1280, height: 900 };
const WATCHDOG_MS = 90_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Open the first chat and hold a turn open, so the composer is in its live state. */
const START_LIVE_TURN = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  window.__lqChatDelay = 600000;
  const field = document.querySelector(".chat-panel__composer-input");
  if (!field) return { started: false, reason: "no composer" };
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(field, "Start the long answer");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(80);
  document.querySelector(".chat-panel__send").click();
  await wait(200);
  // The run's id arrives on the wire, and the Steer control is disabled without
  // one: a turn the panel has no handle on cannot be steered.
  window.__lqEmit?.({ type: "run.started", runId: "run_harness_steer" });
  await wait(220);
  return { started: true, sending: Boolean(document.querySelector(".chat-panel__send-stop")) };
})()`;

/** Type into the composer without sending. */
const TYPE = (text) => `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const field = document.querySelector(".chat-panel__composer-input");
  if (!field) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(field, ${JSON.stringify(text)});
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(90);
  return true;
})()`;

/** The page's configured send gesture, as a keyboard press on the field. */
const PRESS_SEND_KEY = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const field = document.querySelector(".chat-panel__composer-input");
  if (!field) return false;
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  await wait(220);
  return true;
})()`;

const CLICK_STEER = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const button = document.querySelector('[data-testid="chat-steer-button"]');
  if (!button || button.disabled) return { clicked: false, disabled: Boolean(button?.disabled) };
  button.click();
  await wait(220);
  return { clicked: true };
})()`;

const CLICK_QUEUE = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const button = document.querySelector('[data-testid="chat-queue-button"]');
  if (!button) return false;
  button.click();
  await wait(220);
  return true;
})()`;

const READ_STATE = `(() => {
  const rows = [...document.querySelectorAll('[data-testid="chat-queued-row"]')].map((row) => ({
    label: (row.querySelector(".chat-panel__queued-label")?.textContent ?? "").trim(),
    text: (row.querySelector(".chat-panel__queued-text")?.textContent ?? "").trim(),
    removable: Boolean(row.querySelector(".chat-panel__queued-remove")),
  }));
  const status = document.querySelector('[data-testid="chat-status-line"]');
  return {
    rows,
    status: status ? (status.textContent ?? "").replace(/\\s+/g, " ").trim() : null,
    steerCalls: (window.__lqSteerCalls ?? []).map((call) => call.text),
    draft: document.querySelector(".chat-panel__composer-input")?.value ?? null,
    steerDisabled: document.querySelector('[data-testid="chat-steer-button"]')?.disabled ?? null,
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

  win.webContents.on("console-message", (event) => {
    const message =
      event && typeof event === "object" && "message" in event ? String(event.message) : String(event);
    if (message.includes("[vite]") || message.includes("DevTools")) return;
    console.log(`[renderer] ${message}`);
  });

  const openPage = async (query) => {
    await win.loadURL(`${url}${query}`);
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

  const timeout = setTimeout(() => {
    console.error("composer-steer-queue: watchdog");
    app.exit(2);
  }, WATCHDOG_MS);

  try {
    await openPage("");
    const live = await run(START_LIVE_TURN);
    check("a turn is live", live.started === true && live.sending === true, JSON.stringify(live));

    // 1. the send key queues
    await run(TYPE("What changed in the budget?"));
    await run(PRESS_SEND_KEY);
    const afterKey = await run(READ_STATE);
    check(
      "the send key queues the message",
      afterKey.rows.length === 1 && afterKey.rows[0].text === "What changed in the budget?",
      JSON.stringify(afterKey.rows),
    );
    check("the send key never steers", afterKey.steerCalls.length === 0, JSON.stringify(afterKey.steerCalls));
    check("the field is cleared once queued", afterKey.draft === "", JSON.stringify(afterKey.draft));
    check(
      "the queued row says Queued and can be removed",
      afterKey.rows[0]?.label === "Queued" && afterKey.rows[0]?.removable === true,
      JSON.stringify(afterKey.rows[0]),
    );
    check(
      "the status line counts the queue",
      (afterKey.status ?? "").includes("1 queued"),
      JSON.stringify(afterKey.status),
    );

    // 2. steering is the explicit control
    await run(TYPE("Stop, use the other account"));
    const steer = await run(CLICK_STEER);
    const afterSteer = await run(READ_STATE);
    check("the Steer control is pressable", steer.clicked === true, JSON.stringify(steer));
    check(
      "Steer injects the words into the live turn",
      afterSteer.steerCalls.length === 1 && afterSteer.steerCalls[0] === "Stop, use the other account",
      JSON.stringify(afterSteer.steerCalls),
    );
    check(
      "Steer does not also queue the message",
      afterSteer.rows.length === 1,
      JSON.stringify(afterSteer.rows),
    );
    check("the field is cleared once steered", afterSteer.draft === "", JSON.stringify(afterSteer.draft));

    // 3. the named Queue control is the mouse's version of the same act
    await run(TYPE("And log the fuel"));
    const queuedClick = await run(CLICK_QUEUE);
    const afterQueue = await run(READ_STATE);
    check("the Queue control was pressable", queuedClick === true, String(queuedClick));
    check(
      "the Queue control adds a second line",
      afterQueue.rows.length === 2 && afterQueue.rows[1].text === "And log the fuel",
      JSON.stringify(afterQueue.rows),
    );
    check(
      "the status line counts both",
      (afterQueue.status ?? "").includes("2 queued"),
      JSON.stringify(afterQueue.status),
    );
    check(
      "steering still happened exactly once",
      afterQueue.steerCalls.length === 1,
      JSON.stringify(afterQueue.steerCalls),
    );

    // A hidden window stops compositing, so the frame Electron hands back can be
    // the one painted before the last state change. Showing it without focus for
    // two frames and invalidating makes the capture the screen the operator sees.
    win.showInactive();
    win.webContents.invalidate();
    await sleep(400);
    const file = path.join(artifactsDir, "composer-steer-queue.png");
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    win.hide();
    screenshots.push(path.basename(file));

    report.state = { live, afterKey, afterSteer, afterQueue };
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
    console.error(`composer-steer-queue: step failed — ${error instanceof Error ? error.stack : error}`);
    report.checks = checks;
    report.screenshots = screenshots;
    report.counts = { checks: checks.length, passed: checks.filter((entry) => entry.pass).length, failed: failures.length };
    report.failures = [...failures, `threw: ${error instanceof Error ? error.message : String(error)}`];
    report.pass = false;
  } finally {
    clearTimeout(timeout);
  }

  const reportFile = path.join(artifactsDir, "composer-steer-queue.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`checks: ${report.counts?.passed ?? 0}/${report.counts?.checks ?? 0}`);
  console.log(`screenshots: ${JSON.stringify(report.screenshots ?? [])}`);
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "composer steer/queue: PASS" : "composer steer/queue: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`composer-steer-queue: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
