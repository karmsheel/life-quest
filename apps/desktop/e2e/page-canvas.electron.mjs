/**
 * Drives the Page Canvas + Dashboard HTML artifact embed harness in real Electron
 * and writes `e2e/artifacts/page-canvas.{json,png}` plus `.scratch/page-canvas.png`
 * and `.scratch/page-dashboard-embed.png`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const artifactsDir = path.join(here, "artifacts");
const scratchDir = path.join(repoRoot, ".scratch");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/page-canvas.html";

const errors = [];
const failure = (msg) => {
  errors.push(msg);
  return msg;
};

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

async function flushPaint(win) {
  await win.webContents.executeJavaScript(
    "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))",
  );
}

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: 1280,
    height: 1020,
    show: false,
    backgroundColor: "#0a0a0b",
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setContentSize(1280, 1020);
  win.showInactive();
  await win.loadURL(url);

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") {
      consoleErrors.push(`${event.message} (${event.sourceId}:${event.lineNumber})`);
    }
  });

  await waitFor(win, "Boolean(window.pageCanvasReady)", "pageCanvasReady");
  await waitFor(
    win,
    'Boolean(document.querySelector(".page-head__title")) && Boolean(document.querySelector("[data-testid=\\"html-artifact-frame\\"]")) && Boolean(document.querySelector(".page-chart__bar")) && document.querySelectorAll(".page-block__table tbody tr").length === 3',
    "reading-first page canvas blocks to render",
  );
  // Let the sandboxed iframe finish executing its SQL-fed render script.
  await waitFor(
    win,
    '(document.querySelector(\'[data-testid="html-artifact-frame"]\')?.getAttribute("srcdoc") || "").includes("Housing")',
    "HTML artifact srcdoc to receive live SQL data",
  );
  await new Promise((r) => setTimeout(r, 400));
  await flushPaint(win);

  const subFrames = win.webContents.mainFrame.frames;
  let iframeText = "";
  let iframeHtml = "";
  let iframeBox = null;
  if (subFrames.length > 0) {
    try {
      iframeText = await subFrames[0].executeJavaScript("document.body ? document.body.innerText : ''");
      iframeHtml = await subFrames[0].executeJavaScript("document.body ? document.body.innerHTML.slice(0, 400) : ''");
      iframeBox = await subFrames[0].executeJavaScript(`(() => {
        const root = document.getElementById("artifact-root");
        const r = root ? root.getBoundingClientRect() : null;
        const bs = getComputedStyle(document.body);
        return { w: window.innerWidth, h: window.innerHeight, rootRect: r ? { w: r.width, h: r.height } : null, bodyDisplay: bs.display, bodyColor: bs.color, bodyBg: bs.backgroundColor, primary: getComputedStyle(document.documentElement).getPropertyValue("--primary") };
      })()`);
    } catch (e) {
      iframeText = `ERR:${String(e)}`;
    }
  }
  console.log(`iframe frames=${subFrames.length} box=${JSON.stringify(iframeBox)}`);

  const canvasShot = await win.webContents.capturePage();

  const reading = await win.webContents.executeJavaScript(`(() => {
    const titleEl = document.querySelector(".page-head__title");
    const areaEl = document.querySelector(".page-head__area");
    const mdBlock = document.querySelector('[data-block-kind="markdown"]');
    const rawTextareaInReading = mdBlock ? mdBlock.querySelector("textarea") : null;
    const renderedH2 = mdBlock ? mdBlock.querySelector("h2") : null;
    const bar = document.querySelector(".page-chart__bar");
    const barFill = bar ? getComputedStyle(bar).fill : null;
    const iframe = document.querySelector('[data-testid="html-artifact-frame"]');
    const sandbox = iframe ? iframe.getAttribute("sandbox") : null;
    const srcdoc = iframe ? iframe.getAttribute("srcdoc") || "" : "";
    const tableRows = document.querySelectorAll(".page-block__table tbody tr").length;
    const badge = document.querySelector(".page-head__badge")?.textContent?.trim() ?? null;
    return {
      titleTag: titleEl ? titleEl.tagName : null,
      titleText: titleEl ? titleEl.textContent.trim() : null,
      areaText: areaEl ? areaEl.textContent.trim() : null,
      rawTextareaInReading: Boolean(rawTextareaInReading),
      renderedMarkdownH2: renderedH2 ? renderedH2.textContent.trim() : null,
      barFill,
      sandbox,
      hasCsp: srcdoc.includes("default-src 'none'"),
      hasInjectedSqlData: srcdoc.includes("Housing") && srcdoc.includes("14200"),
      hasInjectedThemeVars: srcdoc.includes("--primary:") && srcdoc.includes("--background:"),
      tableRows,
      badge,
    };
  })()`);

  const checks = { reading, iframeText, iframeHtml, iframeBox };

  if (!iframeText.toLowerCase().includes("housing") || !iframeText.includes("14,200")) {
    failure(`HTML artifact iframe did not render live SQL data: ${JSON.stringify({ iframeText, iframeHtml })}`);
  }

  if (reading.titleTag !== "H1" || reading.titleText !== "Spend Overview") {
    failure(`expected reading-first H1 "Spend Overview", got ${JSON.stringify(reading)}`);
  }
  if (reading.areaText !== "Financial") {
    failure(`expected breadcrumb area "Financial", got ${JSON.stringify(reading.areaText)}`);
  }
  if (reading.rawTextareaInReading) {
    failure("markdown block rendered a raw textarea in reading mode");
  }
  if (reading.renderedMarkdownH2 !== "Monthly check-in") {
    failure(`markdown did not render heading: ${JSON.stringify(reading.renderedMarkdownH2)}`);
  }
  if (!reading.barFill || reading.barFill === "rgb(0, 0, 0)" || reading.barFill === "none") {
    failure(`chart bar did not receive theme fill: ${JSON.stringify(reading.barFill)}`);
  }
  if (reading.sandbox !== "allow-scripts") {
    failure(`HTML artifact iframe sandbox must be strictly "allow-scripts", got ${JSON.stringify(reading.sandbox)}`);
  }
  if (!reading.hasCsp || !reading.hasInjectedSqlData || !reading.hasInjectedThemeVars) {
    failure(`HTML artifact srcdoc missing CSP, live SQL data, or theme vars: ${JSON.stringify(reading)}`);
  }
  if (reading.tableRows !== 3) {
    failure(`expected 3 bound table rows, got ${reading.tableRows}`);
  }
  if (reading.badge !== "Artifact") {
    failure(`expected Artifact badge, got ${JSON.stringify(reading.badge)}`);
  }

  // Test + Add block dialog -> add a Saved view block -> verify view picker works!
  await win.webContents.executeJavaScript('document.querySelector(\'[data-testid="page-add-block"]\').click()');
  await waitFor(win, 'Boolean(document.querySelector(\'[data-add-kind="view-ref"]\'))', "add block dialog");
  await win.webContents.executeJavaScript('document.querySelector(\'[data-add-kind="view-ref"]\').click()');
  await waitFor(
    win,
    'Boolean(document.querySelector(\'[data-block-kind="view-ref"] select option[value="view-top-spend"]\'))',
    "saved view picker option",
  );
  checks.savedViewPickerWorks = true;

  // Test Edit layout -> reorder block -> Save persists via pageUpdate.
  await win.webContents.executeJavaScript('document.querySelector(\'[data-testid="page-edit-toggle"]\').click()');
  await waitFor(win, 'document.querySelector(".page-canvas")?.getAttribute("data-edit-mode") === "true"', "edit mode on");
  await win.webContents.executeJavaScript('document.querySelector(\'[data-testid="page-save"]\').click()');
  await waitFor(
    win,
    'window.pageCanvasCalls.some((c) => c.startsWith("pageUpdate:p-spend-overview:5"))',
    "pageUpdate to save 5 blocks",
  );
  checks.savedWithNewBlock = true;

  // Navigate to Dashboard (/home) and verify the pinned page embeds the live HTML artifact!
  await win.webContents.executeJavaScript('window.pageCanvasGo("/home")');
  await waitFor(
    win,
    'Boolean(document.querySelector(".home-dashboard")) && (document.querySelector(".home-card [data-testid=\\"html-artifact-frame\\"]")?.getAttribute("srcdoc") || "").includes("Housing")',
    "Dashboard page pin with embedded live HTML artifact",
  );
  await new Promise((r) => setTimeout(r, 450));
  await flushPaint(win);
  const dashboardShot = await win.webContents.capturePage();

  const embedCheck = await win.webContents.executeJavaScript(`(() => {
    const card = document.querySelector(".home-card");
    const iframe = card ? card.querySelector('[data-testid="html-artifact-frame"]') : null;
    return {
      title: card?.querySelector(".home-card__title")?.textContent?.trim() ?? null,
      sandbox: iframe?.getAttribute("sandbox") ?? null,
      hasOpenLink: Boolean(card?.querySelector(".home-card__more")),
      hasSqlData: (iframe?.getAttribute("srcdoc") || "").includes("Housing"),
    };
  })()`);
  checks.dashboardEmbed = embedCheck;
  if (
    embedCheck.title !== "Spend Overview" ||
    embedCheck.sandbox !== "allow-scripts" ||
    !embedCheck.hasOpenLink ||
    !embedCheck.hasSqlData
  ) {
    failure(`Dashboard HTML artifact embed failed: ${JSON.stringify(embedCheck)}`);
  }

  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  const report = { pass: errors.length === 0, failures: errors, checks };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "page-canvas.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const canvasPng = canvasShot.toPNG();
  const dashPng = dashboardShot.toPNG();
  fs.writeFileSync(path.join(artifactsDir, "page-canvas.png"), canvasPng);
  fs.writeFileSync(path.join(scratchDir, "page-canvas.png"), canvasPng);
  fs.writeFileSync(path.join(scratchDir, "page-dashboard-embed.png"), dashPng);

  console.log(`page-canvas: pass=${report.pass} failures=${errors.length}`);
  if (errors.length > 0) console.error(errors.join("\n"));

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error);
    try {
      fs.mkdirSync(artifactsDir, { recursive: true });
      fs.writeFileSync(
        path.join(artifactsDir, "page-canvas.json"),
        `${JSON.stringify({ pass: false, failures: [...errors, String(error)], aborted: true }, null, 2)}\n`,
      );
    } catch {}
    app.exit(1);
  });

setTimeout(() => {
  console.error("page-canvas rig timed out");
  app.exit(1);
}, 120_000);
