/**
 * Drives the goals deep-link harness and writes
 * `e2e/artifacts/goals-deeplink.{json,png}`.
 *
 *   LIFEQUEST_E2E_URL="http://127.0.0.1:5173/e2e/goals-deeplink.html" \
 *     ../../node_modules/.bin/electron e2e/goals-deeplink.electron.mjs
 *
 * The claim: `/goals?goal=<id>` opens that goal in the page's own composer and
 * marks its row, not the first row in the list.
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
  "http://127.0.0.1:5173/e2e/goals-deeplink.html";
const SIZE = { width: 1280, height: 900 };

const userDataDir = path.join(artifactsDir, "userdata", "goals-deeplink");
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
    console.error("goals-deeplink: timed out after 60s");
    app.exit(1);
  }, 60_000);

  try {
    await win.webContents.session.clearCache();
    await win.loadURL(url);
    await run("window.goalsDeepLinkReady.then(() => true)");
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    await new Promise((resolve) => setTimeout(resolve, 200));

    const sample = await run(`(() => {
      const name = document.querySelector('.goals-page__composer input');
      const selected = document.querySelector('.goals-page__row.is-selected .goals-page__row-name');
      return {
        composerName: name ? name.value : null,
        selectedRow: selected ? (selected.textContent || "").trim() : null,
        rows: Array.from(document.querySelectorAll('.goals-page__row-name')).map(
          (el) => (el.textContent || "").trim(),
        ),
      };
    })()`);

    check(
      "the named goal is the one in the composer",
      sample.composerName === "Ship Atlas this quarter",
      JSON.stringify(sample.composerName),
    );
    check(
      "its row is marked as the one open",
      sample.selectedRow === "Ship Atlas this quarter",
      JSON.stringify(sample.selectedRow),
    );
    check(
      "the other goal is still listed and was not opened",
      sample.rows.includes("Read four books"),
      JSON.stringify(sample.rows),
    );

    const shot = path.join(artifactsDir, "goals-deeplink.png");
    fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
    const report = { pass: failures.length === 0, failures, sample, shot };
    const reportFile = path.join(artifactsDir, "goals-deeplink.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`report: ${reportFile}`);
    for (const failure of failures) console.log(`FAIL ${failure}`);
    console.log(report.pass ? "goals deeplink: PASS" : "goals deeplink: FAIL");
    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(`goals-deeplink: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  }
}

app.on("window-all-closed", () => {});
app.whenReady().then(main).catch((error) => {
  console.error(`goals-deeplink: ${error instanceof Error ? error.stack : error}`);
  app.exit(1);
});
