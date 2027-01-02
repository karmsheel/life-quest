/**
 * Drives the Digital Mentors kit end-to-end in a real Electron window backed
 * by a real temporary vault on disk (real vault-core SQLite + registry + page
 * files, real Electron preload bridge, real DataPage and PageCanvasPage).
 *
 * Writes:
 *   - e2e/artifacts/mentors-kit.json
 *   - e2e/artifacts/mentors-kit-data.png
 *   - e2e/artifacts/mentors-kit.png
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain, nativeTheme } from "electron";
import { build } from "esbuild";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const repoRoot = path.resolve(desktopRoot, "..", "..");
const artifactsDir = path.join(here, "artifacts");
fs.mkdirSync(artifactsDir, { recursive: true });

const userDataDir = path.join(artifactsDir, "userdata", "mentors-kit");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const BUNDLE = path.join(artifactsDir, ".mentors-kit.bundle.mjs");
const PRELOAD = path.join(desktopRoot, "dist-electron", "preload.js");
const REPORT = path.join(artifactsDir, "mentors-kit.json");
const DATA_SHOT = path.join(artifactsDir, "mentors-kit-data.png");
const PAGE_SHOT = path.join(artifactsDir, "mentors-kit.png");
const BASE = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/mentors-kit.html";

const VAULT = path.join(userDataDir, `vault-${process.pid}-${Date.now().toString(36)}`);
const SIZE = { width: 1360, height: 960 };

const errors = [];
const fail = (msg) => {
  errors.push(msg);
  return msg;
};

const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const flushPaint = async (win) => {
  await win.webContents.executeJavaScript(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150))))`,
  );
};

function waitFor(win, expression, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = async () => {
      let val;
      try {
        val = await win.webContents.executeJavaScript(expression);
      } catch {
        val = undefined;
      }
      if (val) {
        resolve(val);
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

async function loadVaultCore() {
  await build({
    entryPoints: [path.join(repoRoot, "packages/vault-core/src/index.ts")],
    outfile: BUNDLE,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["electron"],
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    logLevel: "silent",
  });
  return import(`${pathToFileURL(BUNDLE).href}?t=${Date.now()}`);
}

async function run() {
  nativeTheme.themeSource = "dark";
  const vc = await loadVaultCore();

  const created = await vc.createVault(VAULT);
  if (!created.ok) throw new Error(`createVault failed: ${created.error}`);

  // Wire the real IPC channels used by DataPage, DatabasePage, PageCanvasPage,
  // VaultProvider, LiveDataProvider, and ChatDockProvider to the real vault on disk.
  ipcMain.handle("vault:getSnapshot", () => vc.openVault(VAULT));
  ipcMain.handle("vault:listRecent", () => []);
  ipcMain.handle("domain:getActive", () => null);
  ipcMain.handle("domain:setActive", () => ({ ok: true, value: undefined }));
  ipcMain.handle("data:revision", () => ({ ok: true, value: 1 }));
  ipcMain.handle("companion:status", () => ({
    ok: true,
    value: { state: "idle", harness: "pi", ready: false },
  }));
  ipcMain.handle("fx:refresh", () => ({ ok: true, value: null }));
  ipcMain.handle("pins:list", (_e, slug) => vc.listPins(VAULT, slug ?? null));
  ipcMain.handle("view:list", (_e, slug) => vc.listViews(VAULT, slug));

  ipcMain.handle("db:list", (_e, slug) => vc.listDatabases(VAULT, slug ?? undefined));
  ipcMain.handle("db:get", (_e, slug, dbId) => vc.getDatabase(VAULT, slug, dbId));
  ipcMain.handle("db:listRows", (_e, slug, dbId) => vc.listRows(VAULT, slug, dbId));
  ipcMain.handle("db:upsertRow", (_e, slug, dbId, input) => vc.upsertRow(VAULT, slug, dbId, input));
  ipcMain.handle("db:deleteRow", (_e, slug, dbId, rowId) => vc.deleteRow(VAULT, slug, dbId, rowId));
  ipcMain.handle("kit:list", (_e, slug) => vc.listInstalledKits(VAULT, slug));
  ipcMain.handle("kit:installMentors", () => vc.installMentorsKit(VAULT, vc.USER_ACTOR));
  ipcMain.handle("kit:installFinance", () => vc.installFinanceKit(VAULT, vc.USER_ACTOR));
  ipcMain.handle("kit:financeSettings", () => vc.getFinanceKitSettings(VAULT));
  ipcMain.handle("page:get", (_e, slug, pageId) => vc.getPage(VAULT, slug, pageId));
  ipcMain.handle("page:list", (_e, slug) => vc.listPages(VAULT, slug ?? undefined));
  ipcMain.handle("page:update", (_e, slug, pageId, input) =>
    vc.updatePage(VAULT, slug, pageId, input, vc.USER_ACTOR),
  );

  if (!fs.existsSync(PRELOAD)) {
    throw new Error(`preload bundle missing at ${PRELOAD}`);
  }

  const win = new BrowserWindow({
    width: SIZE.width,
    height: SIZE.height,
    show: false,
    backgroundColor: "#0a0a0b",
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const consoleErrors = [];
  win.webContents.on("console-message", (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });

  await win.loadURL(BASE);
  await waitFor(win, `Boolean(document.querySelector(".data-studio"))`, "DataPage mount");
  await settle(250);

  // 1. Open Data settings dialog and verify Digital Mentors CTA appears.
  const openedSettings = await win.webContents.executeJavaScript(`(() => {
    const btn = Array.from(document.querySelectorAll(".data-studio__actions button"))
      .find((b) => (b.textContent || "").includes("Data settings"));
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (!openedSettings) fail("could not open Data settings dialog");

  await waitFor(
    win,
    `Boolean(document.querySelector(".data-rail__mentors-cta button"))`,
    "Install Digital Mentors kit button",
  );

  const installBtnLabel = await win.webContents.executeJavaScript(
    `(document.querySelector(".data-rail__mentors-cta button")?.textContent || "").trim()`,
  );
  if (installBtnLabel !== "Install Digital Mentors kit") {
    fail(`expected Install Digital Mentors kit button, got ${JSON.stringify(installBtnLabel)}`);
  }

  // 2. Click Install Digital Mentors kit.
  await win.webContents.executeJavaScript(
    `document.querySelector(".data-rail__mentors-cta button")?.click()`,
  );

  await waitFor(
    win,
    `(document.querySelector(".data-rail__mentors-cta button")?.textContent || "").includes("Open Digital Mentors page")`,
    "Open Digital Mentors page button after install",
  );

  // Close dialog to inspect and capture the Databases board with the two Kit cards.
  await win.webContents.executeJavaScript(
    `window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
  );
  await waitFor(
    win,
    `document.querySelectorAll('.database-card[data-database-id^="mentors:"]').length === 2`,
    "two mentors:* kit cards on DataPage",
  );
  await flushPaint(win);

  const cards = await win.webContents.executeJavaScript(`(() => {
    return Array.from(document.querySelectorAll('.database-card[data-database-id^="mentors:"]')).map((el) => ({
      id: el.getAttribute("data-database-id"),
      area: el.getAttribute("data-area-slug"),
      name: (el.querySelector(".database-card__name")?.textContent || "").trim(),
      badge: (el.querySelector(".database-card__badge")?.textContent || "").trim(),
      count: (el.querySelector(".database-card__count")?.textContent || "").trim(),
    }));
  })()`);

  const byId = new Map(cards.map((c) => [c.id, c]));
  if (byId.get("mentors:mentors")?.badge !== "Kit") {
    fail(`mentors:mentors badge was ${JSON.stringify(byId.get("mentors:mentors")?.badge)}`);
  }
  if (byId.get("mentors:resources")?.badge !== "Kit") {
    fail(`mentors:resources badge was ${JSON.stringify(byId.get("mentors:resources")?.badge)}`);
  }

  const dataShot = await win.webContents.capturePage();
  fs.writeFileSync(DATA_SHOT, dataShot.toPNG());

  // 3. Seed real mentor + attributed prompt & strategy rows into the SQLite book.
  const mentorRow = await vc.upsertRow(VAULT, "life", "mentors:mentors", {
    cells: {
      name: "Andrej Karpathy",
      handle: "@karpathy",
      focus: "AI engineering, LLM workflows, systems",
      why_follow: "Clear first-principles mental models for building with LLMs",
      notes: "Revisit before major architecture reviews",
    },
  });
  if (!mentorRow.ok) throw new Error(`insert mentor failed: ${mentorRow.error}`);

  const promptRow = await vc.upsertRow(VAULT, "life", "mentors:resources", {
    cells: {
      title: "First-principles architecture review prompt",
      kind: "prompt",
      mentor: mentorRow.value.id,
      when_to_use: "Before coding a complex subsystem or during sprint lookbacks",
      content: "List the 3 simplest abstractions that cover 90% of cases and name every assumption that could break in production.",
      source_url: "https://x.com/karpathy",
      status: "active",
      tags: "architecture, review, prompting",
      date_added: "2026-12-25",
      review_notes: "Caught over-engineering early in Q4 planning.",
    },
  });
  if (!promptRow.ok) throw new Error(`insert prompt failed: ${promptRow.error}`);

  const strategyRow = await vc.upsertRow(VAULT, "life", "mentors:resources", {
    cells: {
      title: "LLM OS mental model",
      kind: "strategy",
      mentor: mentorRow.value.id,
      when_to_use: "When deciding what belongs in context vs tools vs disk",
      content: "Treat the context window as RAM and disk/SQLite as durable storage.",
      source_url: "https://x.com/karpathy",
      status: "core",
      tags: "systems, agents",
      date_added: "2026-12-25",
      review_notes: "",
    },
  });
  if (!strategyRow.ok) throw new Error(`insert strategy failed: ${strategyRow.error}`);

  // 4. Open Data settings again and click "Open Digital Mentors page".
  await win.webContents.executeJavaScript(`(() => {
    const btn = Array.from(document.querySelectorAll(".data-studio__actions button"))
      .find((b) => (b.textContent || "").includes("Data settings"));
    btn?.click();
  })()`);
  await waitFor(
    win,
    `(document.querySelector(".data-rail__mentors-cta button")?.textContent || "").includes("Open Digital Mentors page")`,
    "Open Digital Mentors page button",
  );
  await win.webContents.executeJavaScript(
    `document.querySelector(".data-rail__mentors-cta button")?.click()`,
  );

  await waitFor(
    win,
    `window.mentorsRigPath === "/pages/life/mentors-page-directory" && (document.body.textContent || "").includes("Andrej Karpathy") && (document.body.textContent || "").includes("First-principles architecture review prompt")`,
    "Digital Mentors page rendered with mentor and attributed prompt",
  );
  await flushPaint(win);

  const pageText = await win.webContents.executeJavaScript(`document.body.textContent || ""`);
  if (!pageText.includes("Digital Mentors")) fail("starter page title missing");
  if (!pageText.includes("Andrej Karpathy")) fail("mentor row not rendered on starter page");
  if (!pageText.includes("First-principles architecture review prompt")) {
    fail("prompt row not rendered on starter page");
  }
  if (!pageText.includes("LLM OS mental model")) {
    fail("strategy row not rendered on starter page");
  }

  const pageShot = await win.webContents.capturePage();
  fs.writeFileSync(PAGE_SHOT, pageShot.toPNG());

  if (consoleErrors.length > 0) {
    fail(`console errors: ${consoleErrors.join(" | ")}`);
  }

  const report = {
    pass: errors.length === 0,
    failures: errors,
    checks: {
      cards,
      routeAfterOpen: "/pages/life/mentors-page-directory",
      mentorRendered: pageText.includes("Andrej Karpathy"),
      promptRendered: pageText.includes("First-principles architecture review prompt"),
      strategyRendered: pageText.includes("LLM OS mental model"),
    },
    artifacts: {
      dataShot: DATA_SHOT,
      pageShot: PAGE_SHOT,
    },
  };

  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  win.destroy();

  if (!report.pass) {
    console.error("mentors-kit rig failed:", errors);
    app.exit(1);
    return;
  }
  console.log("mentors-kit rig passed:", REPORT);
  app.exit(0);
}

app.whenReady().then(run).catch((err) => {
  console.error("mentors-kit rig crashed:", err);
  app.exit(1);
});
