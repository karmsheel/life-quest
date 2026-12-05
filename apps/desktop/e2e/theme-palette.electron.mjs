/**
 * The palette rig: prove the shipped Forge and Nous day palettes are the ones
 * this change intends, and that the shell paints them at the right depth.
 *
 * Run with the dev server up (`lifequest-e2e` does that):
 *
 *   node e2e/theme-palette.electron.mjs
 *
 * Writes `e2e/artifacts/theme-palette.json` and one PNG per palette. The
 * harness is the shipping Daily note page over the real shell and stylesheet;
 * only the IPC bridge is stubbed. `?skin=`/`?mode=` select the palette, and the
 * harness writes both preferences before its first render so ThemeProvider
 * agrees with what `applySkin` painted.
 *
 * ── How this can fail (written before the assertions) ────────────────────────
 *
 *  1. A palette value drifts. Forge's ladder or ember, or Nous's re-seated day
 *     greys, move without this rig being updated — the report names the token
 *     and both values, so a redesign is a deliberate edit rather than a quiet
 *     regression.
 *  2. The skin does not reach the window. `data-skin`/`data-theme` disagree
 *     with the request, or a token still holds a `color-mix()`/shipped default
 *     because `applySkin` never ran.
 *  3. A text pair stops being readable. Every pair this rig measures must clear
 *     WCAG AA (4.5:1) in Forge both modes and in Nous day; the failing pair and
 *     its ratio are named.
 *  4. The night ladder inverts. Forge night must run page < mat < card <
 *     popover; a card or the mat below the page is the old inverted mistake.
 *  5. The day ladder flattens. Forge day and Nous day must keep the mat under
 *     the sheet, and the titlebar on the mat.
 *  6. Nous day drifts pale again. Its mat, quiet fill, hairline and accent fill
 *     are asserted against Forge day's measured luminance/contrast band, with
 *     a tolerance — the re-seat is about depth, not an exact hue.
 *  7. The screenshots are blank or identical. Each capture must exist and carry
 *     a distinct digest, so the artifact is a real per-palette picture.
 *
 * NOT covered here: the theme quick menu's day/night switch (its own rig), a
 * theme file's palette (the theme-file contract), or the phone's palette.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const reportFile = path.join(artifactsDir, "theme-palette.json");
const url =
  process.env.LIFEQUEST_E2E_URL ??
  "http://127.0.0.1:5173/e2e/daily-note.html";
const SIZE = { width: 1440, height: 960 };

const PROSE = [
  "A cooling forge: steel, ash, and a low ember under the work.",
  "The page is the dark; the cards step up.",
  "One highlight — the ember — and nothing else shouting.",
].join("\n\n");

/** The tokens the palettes own and the shell paints text on. */
const TOKENS = [
  "--background",
  "--canvas-base",
  "--titlebar-bg",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--foreground",
  "--muted-surface",
  "--muted-foreground",
  "--border",
  "--sidebar-border",
  "--ring",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--destructive",
  "--destructive-foreground",
  "--composer-bg",
  "--composer-border",
];

/** The exact values this branch ships. */
const EXPECTED = {
  "forge-night": {
    "--background": "#0a0a0b",
    "--canvas-base": "#101012",
    "--titlebar-bg": "#0d0d0f",
    "--card": "#141416",
    "--popover": "#1b1b1e",
    "--border": "#36353a",
    "--sidebar-border": "#36353a",
    "--ring": "#ffa45c",
    "--primary": "#ffa45c",
    "--primary-foreground": "#241307",
    "--secondary": "#33200f",
    "--secondary-foreground": "#ffc78e",
    "--muted-surface": "#101012",
    "--muted-foreground": "#918d88",
    "--composer-bg": "#2a160a",
  },
  "forge-day": {
    "--background": "#fbfaf8",
    "--canvas-base": "#f0ede7",
    "--titlebar-bg": "#f0ede7",
    "--card": "#fbfaf8",
    "--popover": "#ffffff",
    "--border": "#d8d0c6",
    "--sidebar-border": "#d8d0c6",
    "--ring": "#c2531f",
    "--primary": "#b4471f",
    "--primary-foreground": "#ffffff",
    "--secondary": "#fbe7d9",
    "--secondary-foreground": "#7a3415",
    "--muted-surface": "#f2f0ec",
    "--muted-foreground": "#6b6660",
    "--composer-bg": "#ffffff",
  },
  "nous-day": {
    "--background": "#ffffff",
    "--canvas-base": "#eaedf2",
    "--titlebar-bg": "#eaedf2",
    "--card": "#ffffff",
    "--popover": "#ffffff",
    "--border": "#c9d1d9",
    "--sidebar-border": "#c9d1d9",
    "--ring": "#0053fd",
    "--primary": "#0053fd",
    "--primary-foreground": "#ffffff",
    "--secondary": "#deeaff",
    "--secondary-foreground": "#1f2328",
    "--muted-surface": "#edf0f4",
    "--muted-foreground": "#5f6771",
    "--composer-bg": "#dae7fd",
  },
};

const CASES = [
  { key: "forge-night", skin: "forge", mode: "dark", contrast: true },
  { key: "forge-day", skin: "forge", mode: "light", contrast: true },
  { key: "nous-day", skin: "nous", mode: "light", contrast: true },
];

const failures = [];
const failure = (message) => failures.push(message);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function luminance(hex) {
  const clean = String(hex).trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  const channels = [0, 2, 4].map((i) => {
    const channel = parseInt(clean.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

async function waitFor(win, expression, label, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if (await win.webContents.executeJavaScript(expression)) return;
    } catch {
      /* page still swapping */
    }
    await wait(120);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function clickOn(win, selector) {
  const point = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);
  if (!point) throw new Error(`no element for ${selector}`);
  win.webContents.sendInputEvent({
    type: "mouseDown",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
  win.webContents.sendInputEvent({
    type: "mouseUp",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
}

/** The Daily Note opens empty on purpose; give every palette the same prose. */
async function seedToday(win) {
  const today = await win.webContents.executeJavaScript("window.dailyNoteToday");
  await win.webContents.executeJavaScript(
    `window.dailyNoteSeed(${JSON.stringify(today)}, ${JSON.stringify(PROSE)})`,
  );
  await clickOn(win, '[data-testid="daily-note-prev"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") !== ${JSON.stringify(today)}`,
    "a previous day",
  );
  await clickOn(win, '[data-testid="daily-note-today"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-editor"]')?.textContent?.includes("cooling forge")`,
    "the seeded day",
  );
}

function readTokens(win) {
  return win.webContents.executeJavaScript(`(() => {
    const style = getComputedStyle(document.documentElement);
    const names = ${JSON.stringify(TOKENS)};
    return {
      tokens: Object.fromEntries(
        names.map((name) => [name, style.getPropertyValue(name).trim().toLowerCase()]),
      ),
      skin: document.documentElement.dataset.skin ?? null,
      theme: document.documentElement.dataset.theme ?? null,
    };
  })()`);
}

async function capture(win, testCase) {
  await win.loadURL(
    `${url}?v=${Date.now()}-${testCase.key}&skin=${testCase.skin}&mode=${testCase.mode}`,
  );
  await waitFor(win, "Boolean(window.dailyNoteReady)", testCase.key);
  await seedToday(win);
  await wait(400);

  const measured = await readTokens(win);
  const state = {
    key: testCase.key,
    skin: testCase.skin,
    mode: testCase.mode,
    appliedSkin: measured.skin,
    appliedTheme: measured.theme,
    tokens: measured.tokens,
    luminance: {},
    contrast: {},
    screenshot: `theme-palette-${testCase.key}.png`,
  };

  if (measured.skin !== testCase.skin) {
    failure(`${testCase.key}: asked for ${testCase.skin}, painted ${JSON.stringify(measured.skin)}`);
  }
  if (measured.theme !== testCase.mode) {
    failure(`${testCase.key}: asked for ${testCase.mode}, painted ${JSON.stringify(measured.theme)}`);
  }
  for (const [token, expected] of Object.entries(EXPECTED[testCase.key])) {
    const actual = measured.tokens[token];
    if (actual !== expected) {
      failure(`${testCase.key}: ${token} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    }
  }
  for (const token of TOKENS) {
    if (!measured.tokens[token]) failure(`${testCase.key}: ${token} was not written`);
  }

  for (const [name, token] of [
    ["page", "--background"],
    ["mat", "--canvas-base"],
    ["titlebar", "--titlebar-bg"],
    ["card", "--card"],
    ["popover", "--popover"],
  ]) {
    state.luminance[name] = luminance(measured.tokens[token]);
  }

  if (testCase.contrast) {
    const pairs = [
      ["--background", "--foreground"],
      ["--card", "--card-foreground"],
      ["--muted-surface", "--muted-foreground"],
      ["--popover", "--popover-foreground"],
      ["--primary", "--primary-foreground"],
      ["--secondary", "--secondary-foreground"],
      ["--destructive", "--destructive-foreground"],
    ];
    for (const [surface, ink] of pairs) {
      const ratio = contrast(measured.tokens[surface], measured.tokens[ink]);
      state.contrast[`${surface}/${ink}`] = ratio;
      if (ratio === null || ratio < 4.5) {
        failure(
          `${testCase.key}: ${surface}/${ink} is ${ratio === null ? "unreadable" : ratio.toFixed(2)}:1, below AA 4.5:1`,
        );
      }
    }
  }

  const image = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  const file = path.join(artifactsDir, state.screenshot);
  fs.writeFileSync(file, image.toPNG());
  state.bytes = fs.statSync(file).size;
  state.sha256 = crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
  if (state.bytes < 20_000) failure(`${testCase.key}: ${state.screenshot} is blank (${state.bytes} bytes)`);

  return state;
}

/** The night ladder: page < mat < card < popover. */
function assertNightLadder(state) {
  const { page, mat, card, popover } = state.luminance;
  if (!(page < mat && mat < card && card < popover)) {
    failure(
      `forge-night: night ladder is not page < mat < card < popover (${JSON.stringify(state.luminance)})`,
    );
  }
  return { page, mat, card, popover };
}

/** The day ladder: mat under the sheet, titlebar on the mat. */
function assertDayLadder(state) {
  const { page, mat, titlebar, card } = state.luminance;
  if (!(mat < page && mat < card)) {
    failure(
      `${state.key}: day ladder does not sink the mat below the sheet (${JSON.stringify(state.luminance)})`,
    );
  }
  if (titlebar !== mat) {
    failure(`${state.key}: day titlebar is not the mat (${titlebar} vs ${mat})`);
  }
  return { page, mat, titlebar, card };
}

/** Nous day must sit in Forge day's depth band, not its hue. */
function assertDayDepth(forgeDay, nousDay) {
  const forgeMat = forgeDay.luminance.mat;
  const nousMat = nousDay.luminance.mat;
  const forgeMuted = luminance(forgeDay.tokens["--muted-surface"]);
  const nousMuted = luminance(nousDay.tokens["--muted-surface"]);
  const forgeHairline = contrast(forgeDay.tokens["--border"], forgeDay.tokens["--card"]);
  const nousHairline = contrast(nousDay.tokens["--border"], nousDay.tokens["--card"]);
  const check = {
    forgeMat,
    nousMat,
    matDelta: Math.abs(forgeMat - nousMat),
    forgeMuted,
    nousMuted,
    mutedDelta: Math.abs(forgeMuted - nousMuted),
    forgeHairline,
    nousHairline,
    hairlineDelta: Math.abs(forgeHairline - nousHairline),
  };
  if (check.matDelta > 0.01) {
    failure(`nous-day: mat depth ${nousMat.toFixed(4)} is not Forge day's ${forgeMat.toFixed(4)} (±0.01)`);
  }
  if (check.mutedDelta > 0.01) {
    failure(`nous-day: quiet fill depth ${nousMuted.toFixed(4)} is not Forge day's ${forgeMuted.toFixed(4)} (±0.01)`);
  }
  // The two sheets are not the same white (Forge is `#FBFAF8`, Nous `#FFFFFF`),
  // so a perfect contrast match is not the point. The tolerance allows that
  // difference while still catching a paler Nous hairline.
  if (check.hairlineDelta > 0.1) {
    failure(
      `nous-day: hairline/card contrast ${nousHairline.toFixed(2)} is not Forge day's ${forgeHairline.toFixed(2)} (±0.1)`,
    );
  }
  return check;
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: SIZE.width,
    height: SIZE.height,
    show: false,
    backgroundColor: "#0a0a0b",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(SIZE.width, SIZE.height);
  win.showInactive();

  const report = {
    pass: false,
    failures,
    capturedAt: new Date().toISOString(),
    states: {},
    checks: {},
    screenshots: [],
  };

  try {
    for (const testCase of CASES) {
      report.states[testCase.key] = await capture(win, testCase);
      report.screenshots.push(report.states[testCase.key].screenshot);
    }

    report.checks.nightLadder = assertNightLadder(report.states["forge-night"]);
    report.checks.forgeDayLadder = assertDayLadder(report.states["forge-day"]);
    report.checks.nousDayLadder = assertDayLadder(report.states["nous-day"]);
    report.checks.dayDepth = assertDayDepth(
      report.states["forge-day"],
      report.states["nous-day"],
    );

    const shots = Object.values(report.states).map((state) => state.sha256);
    if (new Set(shots).size !== report.screenshots.length) {
      failure("the per-palette screenshots are not all distinct");
    }

    report.pass = failures.length === 0;
  } catch (error) {
    failure(`rig crashed: ${error instanceof Error ? error.message : String(error)}`);
    report.pass = false;
  } finally {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    win.destroy();
    app.exit(report.pass ? 0 : 1);
  }
});
