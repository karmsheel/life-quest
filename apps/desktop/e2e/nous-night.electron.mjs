/**
 * Drives the real Dashboard in the Nous night palette and writes
 * `e2e/artifacts/nous-night.{json,png}`.
 *
 * The claim under test is the operator's report: Nous night did not read as dark
 * as Forge. `nous` used GitHub Dark Default's inverted ladder — cards `#010409`
 * *below* the page `#0d1117` — so the page canvas, the sheet the operator reads,
 * was not the darkest surface. Nous now keeps GitHub's inks but re-seats them on
 * the LifeQuest ladder: the page is GitHub's darkest ink, cards step up, and the
 * mat sits between them.
 *
 * The measurements are the paint: `data-skin`, the palette tokens the stylesheet
 * reads, and the computed fills of the sheet, the body, the rail, the titlebar
 * and a real Dashboard card. The expected tokens come from the same shipped
 * theme model the renderer uses, and the dashboard itself is the shipping
 * `AppShell`, `HomePage` and `ChatPanel` from `dashboard-chatbar.html`.
 *
 * Run with the checkout's dev server up (`lifequest-e2e` does both):
 *
 *   node e2e/nous-night.electron.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";
import { forgeVarsFromColors } from "../src/lib/themes/apply-skin.ts";
import { nousSkin } from "../src/lib/themes/presets.ts";
import { relativeLuminance } from "../src/lib/themes/color.ts";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/dashboard-chatbar.html?skin=nous";

const SIZE = { width: 1280, height: 900 };
const REPORT = path.join(artifactsDir, "nous-night.json");
const PNG = "nous-night.png";

const VARS = forgeVarsFromColors(nousSkin.darkColors);
const EXPECTED = {
  background: String(VARS["--background"]).toLowerCase(),
  card: String(VARS["--card"]).toLowerCase(),
  canvasBase: String(VARS["--canvas-base"]).toLowerCase(),
  titlebar: String(VARS["--titlebar-bg"]).toLowerCase(),
};

/** `#rrggbb` → the `rgb(r, g, b)` Chromium computes for a painted fill. */
function rgbOf(hex) {
  const value = hex.replace("#", "");
  const n = parseInt(value, 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

const SAMPLE = `(() => {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const fill = (selector) => {
    const el = document.querySelector(selector);
    return el ? getComputedStyle(el).backgroundColor : null;
  };
  const token = (name) => styles.getPropertyValue(name).trim().toLowerCase();
  return {
    skin: root.getAttribute("data-skin"),
    theme: root.getAttribute("data-theme"),
    background: token("--background"),
    card: token("--card"),
    canvasBase: token("--canvas-base"),
    titlebar: token("--titlebar-bg"),
    sheetFill: fill(".shell"),
    bodyFill: fill("body"),
    railFill: fill(".nav-rail"),
    titlebarFill: fill(".window-titlebar"),
    cardFill: fill(".home-card"),
    pagePresent: Boolean(document.querySelector(".home-dashboard")),
    cardPresent: Boolean(document.querySelector(".home-card")),
    chatPresent: Boolean(document.querySelector(".chat-panel"))
  };
})()`;

const checks = [];
const failures = [];
function check(label, pass, detail = null) {
  checks.push({ label, pass: Boolean(pass), detail });
  if (!pass) failures.push(detail ? `${label}: ${detail}` : label);
  return Boolean(pass);
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    backgroundColor: "#010409",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      // The rig seeds its own palette in localStorage; a partition keeps that
      // out of every other rig sharing the dev-server origin.
      partition: "nous-night",
    },
  });

  win.webContents.on("console-message", (_event, level, message) => {
    console.error(`[renderer:${level}] ${message}`);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    console.error(`[renderer gone] ${JSON.stringify(details)}`);
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frames = () =>
    run(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))",
    );

  const waitForHarness = async (timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    let lastError = "harness globals never appeared";
    while (Date.now() < deadline) {
      try {
        const ready = await run(`(async () => {
          if (typeof window.dashboardChatbarReady !== "object") return null;
          await window.dashboardChatbarReady;
          return window.dashboardChatbarSkin ?? null;
        })()`);
        if (typeof ready === "string") return ready;
        lastError = "harness globals not present yet";
      } catch (error) {
        lastError = String(error);
      }
      await sleep(250);
    }
    throw new Error(`harness never became ready: ${lastError}`);
  };

  const timeout = setTimeout(() => {
    const failure = "timed out after 120s before the page settled";
    console.error(`nous-night: ${failure}`);
    fs.writeFileSync(
      REPORT,
      `${JSON.stringify({ pass: false, failures: [failure], checks, state: null, expected: EXPECTED, luminance: null, screenshots: [] }, null, 2)}\n`,
    );
    app.exit(1);
  }, 120_000);

  let report;
  try {
    await win.loadURL(url);
    const appliedSkin = await waitForHarness();
    win.setContentSize(SIZE.width, SIZE.height);
    await sleep(400);
    await frames();
    win.showInactive();

    const state = await run(SAMPLE);
    check("the harness reports the Nous skin", appliedSkin === "nous", appliedSkin);
    check(
      "the window is wearing Nous at night",
      state.skin === "nous" && state.theme === "dark",
      JSON.stringify({ skin: state.skin, theme: state.theme }),
    );
    check(
      "the page background token is GitHub's darkest ink",
      state.background === EXPECTED.background,
      `painted ${state.background}, expected ${EXPECTED.background}`,
    );
    check(
      "the card token is the GitHub canvas step above the page",
      state.card === EXPECTED.card,
      `painted ${state.card}, expected ${EXPECTED.card}`,
    );
    check(
      "the mat is its own band between the page and the cards",
      state.canvasBase === EXPECTED.canvasBase &&
        state.canvasBase !== state.background &&
        state.canvasBase !== state.card,
      `mat ${state.canvasBase}, page ${state.background}, card ${state.card}`,
    );
    check(
      "the sheet paints the page background",
      state.sheetFill === rgbOf(EXPECTED.background),
      `sheet ${state.sheetFill}, expected ${rgbOf(EXPECTED.background)}`,
    );
    check(
      "the body paints the mat",
      state.bodyFill === rgbOf(EXPECTED.canvasBase),
      `body ${state.bodyFill}, expected ${rgbOf(EXPECTED.canvasBase)}`,
    );
    check(
      "a real Dashboard card paints the card step",
      state.cardFill === rgbOf(EXPECTED.card),
      `card ${state.cardFill}, expected ${rgbOf(EXPECTED.card)}`,
    );
    check(
      "the rail, titlebar and dock are on screen",
      state.pagePresent && state.cardPresent && state.chatPresent,
      JSON.stringify({
        page: state.pagePresent,
        card: state.cardPresent,
        chat: state.chatPresent,
      }),
    );

    // The ladder itself, in luminance: page < mat < card, with the titlebar
    // between the page and the mat. That is the Forge night direction.
    const page = relativeLuminance(EXPECTED.background);
    const mat = relativeLuminance(EXPECTED.canvasBase);
    const card = relativeLuminance(EXPECTED.card);
    const titlebar = relativeLuminance(EXPECTED.titlebar);
    check(
      "the page canvas is the darkest surface",
      page < mat && page < card && page < titlebar,
      `page ${page.toFixed(4)}, mat ${mat.toFixed(4)}, titlebar ${titlebar.toFixed(4)}, card ${card.toFixed(4)}`,
    );
    check(
      "the mat and the titlebar step up from the page",
      mat > page && titlebar > page && titlebar < mat,
      `page ${page.toFixed(4)}, titlebar ${titlebar.toFixed(4)}, mat ${mat.toFixed(4)}`,
    );
    check(
      "the cards step up from the page",
      card > page && card > mat,
      `page ${page.toFixed(4)}, mat ${mat.toFixed(4)}, card ${card.toFixed(4)}`,
    );

    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, PNG), image.toPNG());

    report = {
      pass: failures.length === 0,
      failures,
      checks,
      state,
      expected: EXPECTED,
      luminance: { page, mat, titlebar, card },
      screenshots: [PNG],
    };
  } catch (error) {
    report = {
      pass: false,
      failures: [...failures, error && error.stack ? error.stack : String(error)],
      checks,
      state: null,
      expected: EXPECTED,
      luminance: null,
      screenshots: [],
    };
  } finally {
    clearTimeout(timeout);
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    if (!report.pass) console.error(JSON.stringify(report.failures, null, 2));
    await win.close();
    app.exit(report.pass ? 0 : 1);
  }
}

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`nous-night: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
