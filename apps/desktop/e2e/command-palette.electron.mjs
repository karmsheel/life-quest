/**
 * Drives the command palette harness in a real Electron window and turns the
 * result into `e2e/artifacts/command-palette.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   LIFEQUEST_E2E_URL="http://127.0.0.1:5173/e2e/command-palette.html" \
 *     ../../node_modules/.bin/electron e2e/command-palette.electron.mjs
 *
 * The claim: `Mod+K` opens one field over the app, a query reaches the vault's
 * title index, every result says its kind and area, the arrow keys move and
 * Enter opens the record, Escape closes without going anywhere, and a query
 * with no match says so instead of showing stale rows.
 *
 * The ways this can fail, written down before the assertions:
 *
 *  1. The chord does nothing, or it opens without focusing the field.
 *  2. The first query does not refresh the index (a renamed note would be found
 *     under its old title until the cache expired).
 *  3. A keystroke does not reach the bridge, or the bridge is asked for the
 *     wrong text.
 *  4. A result loses its kind, area or title.
 *  5. ArrowDown does not move the selection, or Enter opens the wrong record.
 *  6. Escape does not close, or closing still navigates.
 *  7. A click does not open the record.
 *  8. No-match still shows rows.
 *
 * The real palette, the real CSS and the real layout engine are shipping code;
 * the vault read is stubbed by the harness, because the index itself is proven
 * against a real vault by `tests/search-engine-e2e.test.ts`.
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
  "http://127.0.0.1:5173/e2e/command-palette.html";
const SIZE = { width: 1280, height: 900 };

const userDataDir = path.join(artifactsDir, "userdata", "command-palette");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const SAMPLE = `(() => {
  const input = document.querySelector('[data-testid="command-palette-input"]');
  const rows = Array.from(
    document.querySelectorAll('[data-testid="command-palette-hit"]'),
  );
  const text = (el) => (el ? (el.textContent || "").trim() : null);
  return {
    open: Boolean(document.querySelector(".command-palette")),
    focused: document.activeElement === input,
    note: text(document.querySelector(".command-palette__note")),
    placeholder: input ? input.getAttribute("placeholder") : null,
    value: input ? input.value : null,
    rows: rows.map((row) => ({
      kind: row.getAttribute("data-kind"),
      selected: row.getAttribute("aria-selected") === "true",
      kindLabel: text(row.querySelector(".command-palette__hitKind")),
      title: text(row.querySelector(".command-palette__hitTitle")),
      area: text(row.querySelector(".command-palette__hitArea")),
      detail: text(row.querySelector(".command-palette__hitDetail")),
    })),
    calls: window.paletteCalls,
    route: window.paletteRoute,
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
  const waitFor = async (expression, label, timeoutMs = 8_000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await run(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`timed out waiting for ${label}`);
  };
  const open = () =>
    run(
      `window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))`,
    );
  const type = (value) =>
    run(`(() => {
      const input = document.querySelector('[data-testid="command-palette-input"]');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
  const press = (key) =>
    run(`(() => {
      const input = document.querySelector('[data-testid="command-palette-input"]');
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true }),
      );
      return true;
    })()`);

  const timeout = setTimeout(() => {
    console.error("command-palette: timed out after 90s");
    app.exit(1);
  }, 90_000);

  try {
    await win.webContents.session.clearCache();
    await win.loadURL(url);
    await waitFor("Boolean(window.paletteReady)", "the palette harness");
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    win.webContents.focus();
    await new Promise((resolve) => setTimeout(resolve, 150));

    // ── the chord opens one focused field ──────────────────────────────────
    await open();
    await waitFor(
      "Boolean(document.querySelector('[data-testid=\"command-palette-input\"]'))",
      "the palette to open",
    );
    const atRest = await run(SAMPLE);
    check("Mod+K opens the palette", atRest.open, JSON.stringify(atRest));
    check(
      "the field takes the keyboard",
      atRest.focused === true,
      `focused ${atRest.focused}`,
    );
    check(
      "opening refreshes the index once",
      atRest.calls?.[0]?.query === "" && atRest.calls?.[0]?.refresh === true,
      JSON.stringify(atRest.calls),
    );

    // ── a query reaches the index and rows name their kind and area ────────
    await type("atlas");
    await waitFor(
      "document.querySelectorAll('[data-testid=\"command-palette-hit\"]').length === 3",
      "the three atlas results",
    );
    const results = await run(SAMPLE);
    check(
      "the typed text reaches the bridge",
      results.calls?.some((call) => call.query === "atlas"),
      JSON.stringify(results.calls),
    );
    check(
      "every result carries its kind",
      results.rows.every((row) => Boolean(row.kindLabel)),
      JSON.stringify(results.rows),
    );
    check(
      "a result carries its area and detail",
      results.rows[0]?.area === "Business" &&
        results.rows[1]?.detail === "Ship the Atlas migration",
      JSON.stringify(results.rows),
    );
    check(
      "the first result is active",
      results.rows[0]?.selected === true &&
        results.rows.slice(1).every((row) => row.selected === false),
      JSON.stringify(results.rows.map((row) => row.selected)),
    );

    const shotOpen = path.join(artifactsDir, "command-palette.png");
    fs.writeFileSync(shotOpen, (await win.webContents.capturePage()).toPNG());

    // ── the arrow keys move, Enter opens the selected record ───────────────
    await press("ArrowDown");
    await waitFor(
      "document.querySelectorAll('[data-testid=\"command-palette-hit\"]')[1]?.getAttribute('aria-selected') === 'true'",
      "the second row to become active",
    );
    await press("Enter");
    await waitFor("window.paletteRoute === '/projects/project-atlas'", "the project route");
    const afterEnter = await run(SAMPLE);
    check("Enter closes the palette", !afterEnter.open, JSON.stringify(afterEnter.open));
    check(
      "Enter opens the selected record",
      afterEnter.route === "/projects/project-atlas",
      JSON.stringify(afterEnter.route),
    );

    // ── no match says so; Escape closes without navigating ─────────────────
    await open();
    await waitFor("Boolean(document.querySelector('[data-testid=\"command-palette-input\"]'))", "the palette to reopen");
    await type("zzzz");
    await waitFor(
      "Boolean(document.querySelector('.command-palette__note')?.textContent.includes('Nothing matched'))",
      "the no-match line",
    );
    const empty = await run(SAMPLE);
    check(
      "a query with no match shows no rows",
      empty.rows.length === 0,
      JSON.stringify(empty.rows),
    );
    await press("Escape");
    await waitFor("!document.querySelector('.command-palette')", "Escape to close");
    const afterEscape = await run(SAMPLE);
    check(
      "Escape navigates nowhere",
      afterEscape.route === "/projects/project-atlas",
      JSON.stringify(afterEscape.route),
    );

    // ── a click opens the record ───────────────────────────────────────────
    await open();
    await waitFor("Boolean(document.querySelector('[data-testid=\"command-palette-input\"]'))", "the palette to reopen");
    await type("atlas");
    await waitFor(
      "document.querySelectorAll('[data-testid=\"command-palette-hit\"]').length === 3",
      "the results again",
    );
    await run(
      `document.querySelectorAll('[data-testid="command-palette-hit"]')[0].click()`,
    );
    await waitFor("window.paletteRoute === '/documents?note=note-atlas'", "the note route");
    const afterClick = await run(SAMPLE);
    check(
      "a click opens the note's address",
      afterClick.route === "/documents?note=note-atlas" && !afterClick.open,
      JSON.stringify({ route: afterClick.route, open: afterClick.open }),
    );

    const report = {
      pass: failures.length === 0,
      failures,
      atRest,
      results,
      afterEnter: { route: afterEnter.route, open: afterEnter.open },
      empty,
      afterClick: { route: afterClick.route, open: afterClick.open },
      shots: { open: shotOpen },
    };
    const reportFile = path.join(artifactsDir, "command-palette.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

    console.log(`report: ${reportFile}`);
    console.log(`shot: ${shotOpen}`);
    for (const failure of failures) console.log(`FAIL ${failure}`);
    console.log(report.pass ? "command palette: PASS" : "command palette: FAIL");

    clearTimeout(timeout);
    app.exit(report.pass ? 0 : 1);
  } catch (error) {
    clearTimeout(timeout);
    console.error(
      `command-palette: ${error instanceof Error ? error.stack : error}`,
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
      `command-palette: ${error instanceof Error ? error.stack : error}`,
    );
    app.exit(1);
  });
