/**
 * Drives the documents deep-link harness and turns the result into
 * `e2e/artifacts/documents-deeplink.{json,png}`.
 *
 *   LIFEQUEST_E2E_URL="http://127.0.0.1:5173/e2e/documents-deeplink.html" \
 *     ../../node_modules/.bin/electron e2e/documents-deeplink.electron.mjs
 *
 * The claim: `/documents?note=<id>` opens that note — the title in the editor and
 * its body on screen — not the first note in the tree and not a blank page.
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
  "http://127.0.0.1:5173/e2e/documents-deeplink.html";
const SIZE = { width: 1280, height: 900 };

const userDataDir = path.join(artifactsDir, "userdata", "documents-deeplink");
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
    console.error("documents-deeplink: timed out after 60s");
    app.exit(1);
  }, 60_000);

  try {
    await win.webContents.session.clearCache();
    await win.loadURL(url);
    await run("window.documentsDeepLinkReady.then(() => true)");
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    await new Promise((resolve) => setTimeout(resolve, 200));

    const sample = await run(`(() => {
      const title = document.querySelector('input[aria-label="Title"]');
      const editor = document.querySelector('[data-testid="doc-editor"]');
      return {
        title: title ? title.value : null,
        editor: editor ? (editor.textContent || "").trim().slice(0, 240) : null,
        calls: window.documentsDeepLinkCalls ?? [],
      };
    })()`);

    check(
      "the named note is the one in the editor",
      sample.title === "Atlas migration notes",
      JSON.stringify(sample.title),
    );
    check(
      "the note's body is on screen",
      (sample.editor ?? "").includes("schema signed off"),
      JSON.stringify((sample.editor ?? "").slice(0, 120)),
    );
    check(
      "the page read the note the address named",
      sample.calls.includes("note-atlas"),
      JSON.stringify(sample.calls),
    );

    const shot = path.join(artifactsDir, "documents-deeplink.png");
    fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());

    const report = { pass: failures.length === 0, failures, sample, shot };
    const reportFile = path.join(artifactsDir, "documents-deeplink.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`report: ${reportFile}`);
    console.log(report.pass ? "documents deeplink: PASS" : "documents deeplink: FAIL");
    for (const failure of failures) console.log(`FAIL ${failure}`);
    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(
      `documents-deeplink: ${error instanceof Error ? error.stack : error}`,
    );
    app.exit(1);
  }
}

app.on("window-all-closed", () => {});
app.whenReady().then(main).catch((error) => {
  console.error(
    `documents-deeplink: ${error instanceof Error ? error.stack : error}`,
  );
  app.exit(1);
});
