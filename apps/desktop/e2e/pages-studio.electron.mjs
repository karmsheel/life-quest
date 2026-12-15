/**
 * Drives the redesigned pages-studio harness in a real Electron window and
 * writes `e2e/artifacts/pages-studio.{json,png}` plus `.scratch/pages-catalog.png`.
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
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/pages-studio.html";
const WIDE = { width: 1280, height: 900 };

const PARITY_KEYS = ["eyebrow", "title", "lead", "input", "card"];

const SAMPLE = `(() => {
  const g = (el, props) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    const o = {};
    for (const p of props) o[p] = s[p];
    return o;
  };
  const probe = (hostSel, rootSel, cardSel, nameSel, badgeSel, chipSel) => {
    const host = document.querySelector(hostSel);
    if (!host) return { missing: hostSel };
    const q = (s) => host.querySelector(s);
    const cards = Array.from(host.querySelectorAll(cardSel));
    const text = (el) => (el && el.textContent ? el.textContent.trim() : null);
    return {
      hostWidth: host.clientWidth,
      eyebrow: g(q(rootSel + " .wing-eyebrow"), ["fontSize", "fontWeight", "letterSpacing", "textTransform", "color"]),
      title: g(q(rootSel + "__title"), ["fontSize", "fontWeight", "letterSpacing", "lineHeight"]),
      lead: g(q(rootSel + "__lead"), ["fontSize", "lineHeight", "color", "maxWidth"]),
      input: g(q(rootSel + " .input-field"), ["borderTopWidth", "backgroundColor", "paddingTop", "paddingLeft", "lineHeight", "borderTopLeftRadius"]),
      card: g(cards[0], ["borderTopWidth", "borderTopStyle", "backgroundColor", "borderTopLeftRadius", "paddingTop", "paddingLeft"]),
      cardCount: cards.length,
      names: cards.map((c) => text(c.querySelector(nameSel))),
      badges: Array.from(host.querySelectorAll(badgeSel)).map(text),
      chips: Array.from(host.querySelectorAll(chipSel)).map(text),
      areaSections: Array.from(host.querySelectorAll("[data-area-slug]")).filter((el) => el.tagName === "SECTION").map((el) => el.getAttribute("data-area-slug")),
      stripPresent: Boolean(q("[data-testid='pages-strip']")),
      viewMode: q(rootSel)?.getAttribute("data-view-mode") ?? null,
    };
  };
  return {
    pages: probe("#pages-sample", ".pages-studio", ".page-card", ".page-card__name", ".page-card__badge", ".pages-chip"),
    data: probe("#data-sample", ".data-studio", ".database-card", ".database-card__name", ".database-card__badge", ".data-chip"),
  };
})()`;

const errors = [];
const failure = (message) => {
  errors.push(message);
  return message;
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

const setValue = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  return true;
})()`;

const click = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  el.click();
  return true;
})()`;

async function act(win, expression, label, predicate, timeoutMs = 10_000) {
  await win.webContents.executeJavaScript(expression);
  await waitFor(win, predicate, label, timeoutMs);
}

async function flushPaint(win) {
  await win.webContents.executeJavaScript(
    "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))",
  );
}

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: WIDE.width,
    height: WIDE.height,
    show: false,
    backgroundColor: "#0a0a0b",
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setContentSize(WIDE.width, WIDE.height);
  win.showInactive();
  await win.loadURL(url);
  await waitFor(win, "Boolean(window.pagesStudioReady)", "pagesStudioReady");
  await waitFor(
    win,
    'document.querySelectorAll("#pages-sample .page-card").length === 4',
    "pages catalog cards to render",
  );
  await waitFor(
    win,
    'document.querySelectorAll("#data-sample .database-card").length === 2',
    "data catalog cards to render",
  );

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  // Capture clean catalog screenshot before mutating state.
  await flushPaint(win);
  const catalogImage = await win.webContents.capturePage();

  const checks = {};
  const baseline = await win.webContents.executeJavaScript(SAMPLE);
  checks.baselineWidths = { pages: baseline.pages.hostWidth, data: baseline.data.hostWidth };
  if (baseline.pages.hostWidth !== baseline.data.hostWidth) {
    failure(`width mismatch: ${baseline.pages.hostWidth} vs ${baseline.data.hostWidth}`);
  }

  // 1. Parity with Databases card board.
  checks.parity = {};
  for (const key of PARITY_KEYS) {
    const left = baseline.pages[key];
    const right = baseline.data[key];
    const equal = JSON.stringify(left) === JSON.stringify(right);
    checks.parity[key] = { equal, pages: left, data: right };
    if (!equal) {
      failure(`parity ${key} differs — pages ${JSON.stringify(left)} vs data ${JSON.stringify(right)}`);
    }
  }

  // 2. Area grouping, badges, and newest-first order within each section.
  checks.areaSections = baseline.pages.areaSections;
  if (JSON.stringify(baseline.pages.areaSections) !== JSON.stringify(["financial", "health"])) {
    failure(`unexpected area sections: ${JSON.stringify(baseline.pages.areaSections)}`);
  }
  checks.names = baseline.pages.names;
  const expectedNames = ["Cashflow simulator", "Budget", "Ledger", "Training plan"];
  if (JSON.stringify(baseline.pages.names) !== JSON.stringify(expectedNames)) {
    failure(`unexpected card order: ${JSON.stringify(baseline.pages.names)}`);
  }
  if (!baseline.pages.badges.includes("Artifact") || !baseline.pages.badges.includes("Kit")) {
    failure(`missing Artifact/Kit badges: ${JSON.stringify(baseline.pages.badges)}`);
  }

  // 3. Search filter + area chip filter.
  await act(
    win,
    setValue("#pages-sample .pages-studio__filter .input-field", "budget"),
    "filter to narrow to Budget",
    'document.querySelectorAll("#pages-sample .page-card").length === 1',
  );
  await act(
    win,
    setValue("#pages-sample .pages-studio__filter .input-field", ""),
    "filter to clear",
    'document.querySelectorAll("#pages-sample .page-card").length === 4',
  );
  await act(
    win,
    click('#pages-sample [data-area-chip="health"]'),
    "health chip filter",
    'document.querySelectorAll("#pages-sample .page-card").length === 1',
  );
  await act(
    win,
    click('#pages-sample [data-area-chip="all"]'),
    "all chip restore",
    'document.querySelectorAll("#pages-sample .page-card").length === 4',
  );
  checks.filters = true;

  // 4. Pin card -> PINNED strip appears.
  await act(
    win,
    click('#pages-sample [data-page-id="p-cashflow-artifact"] .page-card__pin'),
    "pinned strip to appear",
    'Boolean(document.querySelector("#pages-sample [data-testid=\'pages-strip\']"))',
  );
  checks.pinnedStrip = true;

  // 5. Switch Cards -> List -> Cards.
  await act(
    win,
    click('#pages-sample .pages-toggle__key[data-view="list"]'),
    "list view mode",
    'document.querySelector("#pages-sample .pages-studio")?.getAttribute("data-view-mode") === "list"',
  );
  await act(
    win,
    click('#pages-sample .pages-toggle__key[data-view="cards"]'),
    "cards view mode",
    'document.querySelector("#pages-sample .pages-studio")?.getAttribute("data-view-mode") === "cards"',
  );
  checks.viewModeToggle = true;

  // 6. Create page via modal dialog (+ New page).
  await act(
    win,
    click("#pages-sample .pages-studio__actions button"),
    "new page modal to open",
    'Boolean(document.querySelector(".data-dialog"))',
  );
  await act(
    win,
    setValue('.data-dialog input[type="text"]', "Race plan"),
    "title typed in modal",
    'document.querySelector(".data-dialog .pages-studio__submit")?.disabled === false',
  );
  await act(
    win,
    click(".data-dialog .pages-studio__submit"),
    "domain-less refusal banner",
    '/Select an area to create a page in/.test(document.querySelector(".data-dialog .pages-studio__banner--error")?.textContent || "")',
  );
  await act(
    win,
    setValue(".data-dialog select.input-field", "health"),
    "select health area",
    'document.querySelector(".data-dialog select.input-field")?.value === "health"',
  );
  await act(
    win,
    click(".data-dialog .pages-studio__submit"),
    "created page to appear",
    'document.querySelectorAll("#pages-sample .pages-area .page-card").length === 5',
  );
  checks.created = await win.webContents.executeJavaScript(
    "window.pagesStudioCalls.filter((c) => c.startsWith('pageCreate'))",
  );
  if (JSON.stringify(checks.created) !== JSON.stringify(["pageCreate:health:Race plan"])) {
    failure(`unexpected create calls: ${JSON.stringify(checks.created)}`);
  }

  // 7. Delete page via card button + ConfirmDialog.
  await act(
    win,
    click('#pages-sample [data-page-id="p-training"] .page-card__delete'),
    "delete confirm dialog to open",
    'Boolean(document.querySelector(".confirm-dialog"))',
  );
  await act(
    win,
    click(".confirm-dialog__confirm"),
    "page to be deleted",
    'document.querySelectorAll("#pages-sample .pages-area .page-card").length === 4',
  );
  checks.deleted = await win.webContents.executeJavaScript(
    "window.pagesStudioCalls.filter((c) => c.startsWith('pageDelete'))",
  );
  if (JSON.stringify(checks.deleted) !== JSON.stringify(["pageDelete:health:p-training"])) {
    failure(`unexpected delete calls: ${JSON.stringify(checks.deleted)}`);
  }

  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  const report = {
    pass: errors.length === 0,
    failures: errors,
    viewport: WIDE,
    checks,
    baseline,
  };

  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "pages-studio.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const png = catalogImage.toPNG();
  fs.writeFileSync(path.join(artifactsDir, "pages-studio.png"), png);
  fs.writeFileSync(path.join(scratchDir, "pages-catalog.png"), png);

  console.log(`pages-studio: pass=${report.pass} cards=${baseline.pages.cardCount} failures=${errors.length}`);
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
        path.join(artifactsDir, "pages-studio.json"),
        `${JSON.stringify({ pass: false, failures: [...errors, String(error)], aborted: true }, null, 2)}\n`,
      );
    } catch {}
    app.exit(1);
  });

setTimeout(() => {
  console.error("pages-studio rig timed out");
  app.exit(1);
}, 120_000);
