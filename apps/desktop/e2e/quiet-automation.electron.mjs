/**
 * Drives the automations harness with a scheduled run whose answer says it found
 * nothing, and turns the result into `e2e/artifacts/quiet-automation.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   LIFEQUEST_E2E_URL="http://127.0.0.1:5173/e2e/automation.html?quiet=1" \
 *     ../../node_modules/.bin/electron e2e/quiet-automation.electron.mjs
 *
 * The claim: a scheduled automation that finds nothing does not leave an unread
 * chat. The run answers with the `lifequest-nothing-to-report` fence, the app
 * archives that chat, records the run as **quiet**, and the shelf's own last-run
 * line says **Nothing to report**. The visible prompt is the operator's text
 * unchanged; the instruction that allows silence rides the hidden context.
 *
 * The ways this can fail, written down before the assertions:
 *
 *  1. The due job does not run, or runs twice.
 *  2. The instruction leaks into the visible prompt, or the prompt is rewritten.
 *  3. The hidden context does not ask for the fence, so silence is luck.
 *  4. The fence is not recognised: the run records `succeeded` instead of quiet.
 *  5. The quiet chat is left unarchived, so the operator gets an unread thread.
 *  6. A normal reply is archived too — silence must be explicit, never guessed.
 *  7. The shelf's last-run line still reads "Quiet" or hides the outcome.
 *  8. The run's chat is opened in the dock.
 *
 * The real scheduler, the real Automations page, the real CSS and the real
 * layout engine are shipping code; only the IPC bridge is stubbed, by the
 * harness page.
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
  "http://127.0.0.1:5173/e2e/automation.html?quiet=1";
const SIZE = { width: 1280, height: 900 };
const PROMPT_HEAD = "Sweep";

const userDataDir = path.join(artifactsDir, "userdata", "quiet-automation");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const SAMPLE = `(() => {
  const text = (el) => (el ? (el.textContent || "").trim() : null);
  const row = document.querySelector('[data-testid="automation-scheduled-sweep"]');
  return {
    route: window.automationRoute ?? location.pathname,
    row: row
      ? {
          name: text(row.querySelector(".automation-row__name")),
          meta: text(row.querySelector(".automation-row__meta")),
        }
      : null,
    markCalls: window.automationMarkCalls ?? [],
    patches: window.automationQuietPatchCalls ?? [],
    sessions: window.automationSessionCalls ?? [],
    chatCalls: window.automationChatCalls ?? [],
  };
})()`;

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  const waitFor = async (expression, label, timeoutMs = 15_000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await run(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    throw new Error(`timed out waiting for ${label}`);
  };

  const timeout = setTimeout(() => {
    console.error("quiet-automation: timed out after 90s");
    app.exit(1);
  }, 90_000);

  try {
    await win.webContents.session.clearCache();
    await win.loadURL(`${url}&v=${Date.now()}`);
    await waitFor("Boolean(window.automationReady)", "the automations harness", 20_000);
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    win.webContents.focus();
    await new Promise((resolve) => setTimeout(resolve, 200));

    // ── a due scheduled job runs once ──────────────────────────────────────
    await run("window.automationSeedScheduled()");
    await waitFor(
      "Array.from(window.automationMarkCalls ?? []).some((call) => call.id === 'scheduled-sweep')",
      "the scheduled run to record itself",
    );
    // The shelf re-reads after the run; wait for its own last-run line.
    await waitFor(
      "document.querySelector('[data-testid=\"automation-scheduled-sweep\"] .automation-row__meta')?.textContent.includes('Nothing to report')",
      "the shelf row to read Nothing to report",
    );

    const sample = await run(SAMPLE);
    const mark = sample.markCalls.find((call) => call.id === "scheduled-sweep");
    const scheduledChat = sample.chatCalls.find((call) =>
      call.input.startsWith(PROMPT_HEAD),
    );
    const sessionId = mark?.patch?.sessionId;
    const patch = sample.patches.find((call) => call.id === sessionId);

    check(
      "the due schedule ran exactly once",
      sample.sessions.length === 1 &&
        sample.chatCalls.filter((call) => call.input.startsWith(PROMPT_HEAD)).length === 1,
      `${sample.sessions.length} session(s), ${sample.chatCalls.length} chat call(s)`,
    );
    check(
      "the visible prompt is the operator's own and carries no instruction",
      Boolean(scheduledChat) &&
        /^Sweep \d{1,2} \w{3} \d{4} and name the three things I should do next\.$/m.test(
          scheduledChat?.input ?? "",
        ) &&
        !(scheduledChat?.input ?? "").includes("lifequest-nothing-to-report"),
      JSON.stringify(scheduledChat?.input?.slice(0, 160)),
    );
    check(
      "the hidden context asks for the quiet fence",
      (scheduledChat?.instructionsContext?.automationContext ?? "").includes(
        "lifequest-nothing-to-report",
      ),
      JSON.stringify(
        (scheduledChat?.instructionsContext?.automationContext ?? "").slice(-160),
      ),
    );
    check(
      "the run is recorded as quiet with its session",
      mark?.patch?.status === "quiet" && typeof sessionId === "string",
      JSON.stringify(mark?.patch),
    );
    check(
      "the quiet run archived the chat it made",
      patch?.patch?.archived === true,
      JSON.stringify(patch),
    );
    check(
      "the shelf's last-run line says nothing to report",
      Boolean(sample.row?.meta?.includes("Nothing to report")) &&
        Boolean(sample.row?.meta?.includes("Last run")),
      JSON.stringify(sample.row?.meta),
    );

    const shot = path.join(artifactsDir, "quiet-automation.png");
    fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());

    const report = {
      pass: failures.length === 0,
      failures,
      atRest: sample,
      prompt: scheduledChat?.input ?? null,
      contextTail: (scheduledChat?.instructionsContext?.automationContext ?? "").slice(-240),
      shot,
    };

    const reportFile = path.join(artifactsDir, "quiet-automation.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

    console.log(`report: ${reportFile}`);
    console.log(`shot: ${shot}`);
    for (const failure of failures) console.log(`FAIL ${failure}`);
    console.log(report.pass ? "quiet automation: PASS" : "quiet automation: FAIL");

    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(
      `quiet-automation: ${error instanceof Error ? error.stack : error}`,
    );
    app.exit(1);
  }
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(
      `quiet-automation: ${error instanceof Error ? error.stack : error}`,
    );
    app.exit(1);
  });
