/**
 * Drives the journal deep-link harness and writes
 * `e2e/artifacts/journal-deeplink.{json,png}`.
 *
 *   LIFEQUEST_E2E_URL="http://127.0.0.1:5173/e2e/journal-deeplink.html" \
 *     ../../node_modules/.bin/electron e2e/journal-deeplink.electron.mjs
 *
 * The claim: `/documents/daily-journal?date=<day>` loads that day — the heading's
 * own date and the day's prose — and does not land on today.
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
  "http://127.0.0.1:5173/e2e/journal-deeplink.html";
const SIZE = { width: 1280, height: 900 };

const userDataDir = path.join(artifactsDir, "userdata", "journal-deeplink");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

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
  const timeout = setTimeout(() => {
    console.error("journal-deeplink: timed out after 60s");
    app.exit(1);
  }, 60_000);

  try {
    await win.webContents.session.clearCache();
    await win.loadURL(url);
    await run("window.journalDeepLinkReady.then(() => true)");
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    await new Promise((resolve) => setTimeout(resolve, 200));

    const sample = await run(`(() => {
      const day = document.querySelector('[data-testid="daily-note-day"]');
      const editor = document.querySelector('[data-testid="daily-note-editor"]');
      return {
        date: day ? day.getAttribute("data-date") : null,
        heading: day ? (day.textContent || "").trim() : null,
        editor: editor ? (editor.textContent || "").trim().slice(0, 240) : null,
        reads: window.journalDeepLinkReads ?? [],
      };
    })()`);

    check(
      "the named day is the one on screen",
      sample.date === "2026-12-03",
      JSON.stringify(sample.date),
    );
    check(
      "the heading names that day",
      (sample.heading ?? "").includes("3 Dec"),
      JSON.stringify(sample.heading),
    );
    check(
      "the day's prose is in the editor",
      (sample.editor ?? "").includes("Walked at lunch"),
      JSON.stringify((sample.editor ?? "").slice(0, 120)),
    );
    check(
      "the page read only the named day",
      sample.reads.length > 0 && sample.reads.every((date) => date === "2026-12-03"),
      JSON.stringify(sample.reads),
    );

    const shot = path.join(artifactsDir, "journal-deeplink.png");
    fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
    const report = { pass: failures.length === 0, failures, sample, shot };
    const reportFile = path.join(artifactsDir, "journal-deeplink.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`report: ${reportFile}`);
    for (const failure of failures) console.log(`FAIL ${failure}`);
    console.log(report.pass ? "journal deeplink: PASS" : "journal deeplink: FAIL");
    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(`journal-deeplink: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  }
}

app.on("window-all-closed", () => {});
app.whenReady().then(main).catch((error) => {
  console.error(`journal-deeplink: ${error instanceof Error ? error.stack : error}`);
  app.exit(1);
});
