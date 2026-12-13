/**
 * Drives the Data page's card board in a real Electron window and writes
 * `e2e/artifacts/databases-grid.{json,png}`.
 *
 * Run with the dev server up:
 *
 *   node e2e/databases-grid.electron.mjs
 *
 * Exit code 0 = every claim held. The JSON report is the repeatable artifact;
 * the PNG is what the shipped page actually looks like.
 *
 * What this rig claims, in the order it claims it:
 *
 *  1. The catalogue is an Area-grouped card grid: two sections (Financial,
 *     Health) in `liveAreas` order, a count pill each, and 3+ columns at 1280.
 *  2. Every card carries a 16×16 pixel glyph (`shapeRendering="crispEdges"`,
 *     `<rect>` primitives, `currentColor`), its `rows · cols` shape, a short
 *     date, and a source badge only when it is not local.
 *  3. Search narrows the grid by name/area and hides the pin strip; clearing it
 *     restores every card.
 *  4. An Area chip filters the grid and drops the (now redundant) section heads.
 *  5. Folding a section hides its cards and the fold survives a reload.
 *  6. Pinning puts the database in the PINNED strip, and the pin survives a
 *     reload.
 *  7. Picking a glyph writes it through `dbSetIcon`, redraws the card, and the
 *     override is read back from stored state after a reload; "Reset to auto"
 *     returns the name-matched glyph.
 *  8. `Cards` / `List` changes the reading and the choice survives a reload.
 *  9. The three header dialogs open as modals with their real contents: `New
 *     database` (and its `+ New in <Area>` pre-target), `Import CSV / PDF`, and
 *     `Data settings` (the finance install panel without the kit, the capture
 *     account and FX panel with it).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const REPORT = path.join(artifactsDir, "databases-grid.json");
const SHOT = path.join(artifactsDir, "databases-grid.png");
const SETTINGS_SHOT = path.join(artifactsDir, "databases-grid-settings.png");
const BASE = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/databases-grid.html";

const WIDE = { width: 1280, height: 900 };
const KIT = { width: 1280, height: 900 };

const errors = [];
const failure = (message) => {
  errors.push(message);
  return message;
};

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function waitFor(win, expression, label, timeoutMs = 15_000) {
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

const click = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  el.click();
  return true;
})()`;

const setValue = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  return true;
})()`;

const pressEscape = `(() => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return true;
})()`;

/** Everything the page draws, as one read of the DOM. */
const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent ? el.textContent.replace(/\\s+/g, " ").trim() : null);
  const card = (el) => {
    const svg = el.querySelector("svg.database-glyph");
    return {
      key: el.getAttribute("data-database-key"),
      id: el.getAttribute("data-database-id"),
      area: el.getAttribute("data-area-slug"),
      glyph: el.getAttribute("data-glyph"),
      name: text(el.querySelector(".database-card__name")),
      count: text(el.querySelector(".database-card__count")),
      date: text(el.querySelector(".database-card__date")),
      badge: text(el.querySelector(".database-card__badge")),
      pinned: el.querySelector(".database-card__pin")?.getAttribute("aria-pressed") === "true",
      row: el.classList.contains("database-card--row"),
      rects: svg ? svg.querySelectorAll("rect").length : 0,
      crisp: svg ? svg.getAttribute("shape-rendering") : null,
      fill: svg ? svg.getAttribute("fill") : null,
      top: Math.round(el.getBoundingClientRect().top),
    };
  };
  const sections = Array.from(document.querySelectorAll(".data-area")).map((section) => {
    const grid = section.querySelector(".database-grid");
    const style = grid ? getComputedStyle(grid) : null;
    return {
      slug: section.getAttribute("data-area-slug"),
      name: text(section.querySelector(".data-area__name")),
      count: text(section.querySelector(".data-area__count")),
      collapsed: section.getAttribute("data-collapsed") === "true",
      gridColumns: style ? style.gridTemplateColumns : null,
      columnGap: style ? style.columnGap : null,
      rowGap: style ? style.rowGap : null,
      cards: grid ? Array.from(grid.querySelectorAll(".database-card")).map(card) : [],
      newIn: text(section.querySelector(".data-area__new")),
    };
  });
  const strip = document.querySelector(".data-strip");
  const dialog = document.querySelector(".data-dialog");
  const chips = Array.from(document.querySelectorAll(".data-chip")).map((chip) => ({
    slug: chip.getAttribute("data-area-chip"),
    label: text(chip),
    pressed: chip.getAttribute("aria-pressed") === "true",
  }));
  return {
    root: (() => {
      const el = document.querySelector(".data-studio");
      if (!el) return null;
      const style = getComputedStyle(el);
      const host = el.parentElement;
      const hostStyle = host ? getComputedStyle(host) : null;
      return {
        viewMode: el.getAttribute("data-view-mode"),
        gap: style.rowGap,
        width: Math.round(el.getBoundingClientRect().width),
        hostWidth: host ? host.clientWidth : null,
        hostContentWidth: host && hostStyle
          ? Math.round(
              host.clientWidth -
                Number.parseFloat(hostStyle.paddingLeft || "0") -
                Number.parseFloat(hostStyle.paddingRight || "0"),
            )
          : null,
      };
    })(),
    subtitle: text(document.querySelector(".data-studio__lead")),
    actions: Array.from(document.querySelectorAll(".data-studio__actions button")).map(text),
    search: (() => {
      const el = document.querySelector(".data-toolbar__search input");
      return el ? { placeholder: el.getAttribute("placeholder"), value: el.value } : null;
    })(),
    sort: (() => {
      const el = document.querySelector(".data-toolbar__sort select");
      return el ? { value: el.value, options: Array.from(el.options).map((o) => o.textContent.trim()) } : null;
    })(),
    view: Array.from(document.querySelectorAll(".data-toggle__key")).map((key) => ({
      view: key.getAttribute("data-view"),
      pressed: key.getAttribute("aria-pressed") === "true",
    })),
    chips,
    gridCards: document.querySelectorAll(".database-grid .database-card").length,
    sections,
    strip: strip
      ? {
          title: text(strip.querySelector(".data-strip__title")),
          cards: Array.from(strip.querySelectorAll(".database-card")).map(card),
        }
      : null,
    empty: text(document.querySelector(".data-studio__empty")),
    pageErrors: (window.databasesGridErrors ?? []).slice(),
    dialog: dialog
      ? {
          role: dialog.getAttribute("role"),
          modal: dialog.getAttribute("aria-modal"),
          title: text(dialog.querySelector(".data-dialog__title")),
          fields: Array.from(dialog.querySelectorAll(".data-field__label")).map(text),
          buttons: Array.from(dialog.querySelectorAll("button")).map(text),
          hasDropZone: Boolean(dialog.querySelector(".drop-zone")),
          hasFx: Boolean(dialog.querySelector('[data-testid="fx-settings"]')),
          selectValues: Array.from(dialog.querySelectorAll("select")).map((s) => s.value),
          install: Boolean(
            Array.from(dialog.querySelectorAll("button")).some((b) =>
              /Install Finance kit/.test(b.textContent || ""),
            ),
          ),
        }
      : null,
  };
})()`;

const allCards = (n) =>
  `document.querySelectorAll(".data-area .database-card").length === ${n}`;

async function shotOf(win) {
  await win.webContents.executeJavaScript(
    "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))",
  );
  await settle(150);
  return win.webContents.capturePage();
}

async function open(width, height, query, partition) {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `${partition}-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(width, height);
  win.showInactive();
  const sep = query ? "&" : "?";
  await win.loadURL(`${BASE}${query}${sep}v=${Date.now()}`);
  await waitFor(win, "Boolean(window.databasesGridReady)", "databasesGridReady");
  await waitFor(win, allCards(6), "the six fixture databases");
  await settle(150);
  return win;
}

async function reload(win, expectation, label) {
  await win.webContents.reload();
  await waitFor(win, "Boolean(window.databasesGridReady)", "databasesGridReady after reload");
  await waitFor(win, expectation, label);
  await settle(150);
}

async function sample(win) {
  return win.webContents.executeJavaScript(SAMPLE);
}

async function act(win, expression, predicate, label) {
  const did = await win.webContents.executeJavaScript(expression);
  if (!did) failure(`${label}: the control was not found`);
  await waitFor(win, predicate, label);
  await settle(100);
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const checks = {};

  const win = await open(WIDE.width, WIDE.height, "?kit=0", "dbgrid");
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") {
      errors.push(
        `console: ${event.message} (${event.sourceId ?? "?"}:${event.lineNumber ?? "?"})`,
      );
    }
  });

  const baseline = await sample(win);
  checks.baseline = baseline;

  // ── 1. the header and the toolbar ────────────────────────────────────────
  if (!baseline.root) failure("the page did not render a .data-studio root");
  if (baseline.root && baseline.root.width !== baseline.root.hostContentWidth) {
    failure(
      `the board drew ${baseline.root.width}px inside a ${baseline.root.hostContentWidth}px content box — it is not reclaiming the width`,
    );
  }
  if (baseline.root && baseline.root.width < 1000) {
    failure(`the board is only ${baseline.root.width}px wide at a ${WIDE.width}px window`);
  }
  const actions = baseline.actions ?? [];
  for (const label of ["Refresh linked", "Data settings", "Import CSV / PDF", "+ New database"]) {
    if (!actions.includes(label)) failure(`the header is missing the ${label} action`);
  }
  if (!/6 books across 2 areas/.test(baseline.subtitle ?? "")) {
    failure(`the subtitle read ${JSON.stringify(baseline.subtitle)}`);
  }
  if (!baseline.search || baseline.search.placeholder !== "Filter 6 databases…") {
    failure(`the search placeholder read ${JSON.stringify(baseline.search)}`);
  }
  const sortOptions = (baseline.sort?.options ?? []).join("|");
  if (sortOptions !== "Recently updated|A–Z|Most rows") {
    failure(`the sort options read ${JSON.stringify(sortOptions)}`);
  }
  checks.sortDefault = baseline.sort?.value;
  if (baseline.sort?.value !== "recent") failure(`the default sort is ${baseline.sort?.value}`);

  // ── 2. Area grouping and the card grid ──────────────────────────────────
  const sectionNames = baseline.sections.map((s) => s.name);
  if (JSON.stringify(sectionNames) !== JSON.stringify(["Financial", "Health"])) {
    failure(`the area sections are ${JSON.stringify(sectionNames)}`);
  }
  checks.sections = baseline.sections.map((s) => ({
    slug: s.slug,
    name: s.name,
    count: s.count,
    cards: s.cards.length,
    newIn: s.newIn,
  }));
  if (baseline.sections[0]?.cards.length !== 4) {
    failure(`Financial drew ${baseline.sections[0]?.cards.length} cards, expected 4`);
  }
  if (baseline.sections[1]?.cards.length !== 2) {
    failure(`Health drew ${baseline.sections[1]?.cards.length} cards, expected 2`);
  }
  if (baseline.sections[0]?.newIn !== "+ New in Financial") {
    failure(`the section's add button read ${JSON.stringify(baseline.sections[0]?.newIn)}`);
  }
  const tracks = (baseline.sections[0]?.gridColumns ?? "").trim().split(/\s+/).filter(Boolean).length;
  checks.gridTracks = tracks;
  if (tracks < 3) {
    failure(`the grid resolved to ${tracks} column(s) at ${WIDE.width}px: ${baseline.sections[0]?.gridColumns}`);
  }
  if (baseline.sections[0]?.columnGap !== "12px" || baseline.sections[0]?.rowGap !== "12px") {
    failure(
      `the card gap is ${baseline.sections[0]?.rowGap}/${baseline.sections[0]?.columnGap}, expected 12px`,
    );
  }
  const firstRowTops = baseline.sections[0]?.cards.slice(0, 3).map((c) => c.top) ?? [];
  checks.firstRow = firstRowTops;
  if (new Set(firstRowTops).size !== 1) {
    failure(`the first three cards do not share a row: ${JSON.stringify(firstRowTops)}`);
  }
  // Area chip counts.
  checks.chips = baseline.chips.map((c) => ({ slug: c.slug, label: c.label, pressed: c.pressed }));
  const chipLabels = baseline.chips.map((c) => c.label);
  if (JSON.stringify(chipLabels) !== JSON.stringify(["All 6", "Financial 4", "Health 2"])) {
    failure(`the area chips read ${JSON.stringify(chipLabels)}`);
  }

  // ── 3. card anatomy: glyph, name, shape, date, badges ───────────────────
  const cards = baseline.sections.flatMap((s) => s.cards);
  checks.cards = cards.map((c) => ({
    id: c.id,
    name: c.name,
    glyph: c.glyph,
    count: c.count,
    date: c.date,
    badge: c.badge,
  }));
  for (const card of cards) {
    if (!card.rects || card.rects < 3) {
      failure(`${card.name} drew ${card.rects} pixel rect(s)`);
    }
    if (card.crisp !== "crispEdges") {
      failure(`${card.name}'s glyph is not drawn crispEdges (${card.crisp})`);
    }
    if (card.fill !== "currentColor") {
      failure(`${card.name}'s glyph is not currentColor (${card.fill})`);
    }
    if (!/^\d+ rows? · \d+ cols?$/.test(card.count ?? "")) {
      failure(`${card.name} printed ${JSON.stringify(card.count)}`);
    }
    if (!/^[A-Z][a-z]{2} \d{2}$/.test(card.date ?? "")) {
      failure(`${card.name} printed the date ${JSON.stringify(card.date)}`);
    }
  }
  const byId = new Map(cards.map((c) => [c.id, c]));
  checks.metadata = {
    transactions: byId.get("finance:transactions")?.count,
    accounts: byId.get("finance:accounts")?.count,
    holdings: byId.get("db-holdings")?.count,
    budget: byId.get("db-budget")?.count,
  };
  if (byId.get("finance:transactions")?.count !== "12 rows · 8 cols") {
    failure(`Transactions printed ${JSON.stringify(byId.get("finance:transactions")?.count)}`);
  }
  if (byId.get("finance:accounts")?.count !== "0 rows · 6 cols") {
    failure(`Accounts printed ${JSON.stringify(byId.get("finance:accounts")?.count)}`);
  }
  if (byId.get("db-holdings")?.count !== "1 row · 5 cols") {
    failure(`a one-row database printed ${JSON.stringify(byId.get("db-holdings")?.count)}`);
  }
  // Badges exist only where the database is not local, and mean what they say.
  checks.badges = {
    accounts: byId.get("finance:accounts")?.badge,
    holdings: byId.get("db-holdings")?.badge,
    budget: byId.get("db-budget")?.badge,
    sleep: byId.get("db-sleep")?.badge,
  };
  if (byId.get("finance:accounts")?.badge !== "Kit") {
    failure(`a finance-kit database is badged ${JSON.stringify(byId.get("finance:accounts")?.badge)}`);
  }
  if (byId.get("db-holdings")?.badge !== "Linked") {
    failure(`a linked database is badged ${JSON.stringify(byId.get("db-holdings")?.badge)}`);
  }
  if (byId.get("db-budget")?.badge !== "Mirror") {
    failure(`a mirror database is badged ${JSON.stringify(byId.get("db-budget")?.badge)}`);
  }
  if (byId.get("db-sleep")?.badge !== null) {
    failure(`a local database is badged ${JSON.stringify(byId.get("db-sleep")?.badge)}`);
  }
  // The auto-matcher is doing real work, not drawing the fallback everywhere.
  checks.glyphs = cards.map((c) => `${c.name}=${c.glyph}`);
  if (byId.get("db-sleep")?.glyph === "table") failure("the sleep log fell back to the table glyph");
  if (byId.get("finance:accounts")?.glyph !== "bank") {
    failure(`accounts drew the ${byId.get("finance:accounts")?.glyph} glyph`);
  }

  // The baseline picture is the shipped page.
  const baselineShot = await shotOf(win);
  fs.writeFileSync(SHOT, baselineShot.toPNG());

  // ── 4. search ────────────────────────────────────────────────────────────
  await act(win, setValue(".data-toolbar__search input", "sleep"), allCards(1), "search narrowing");
  const searched = await sample(win);
  checks.search = {
    cards: searched.sections.flatMap((s) => s.cards).map((c) => c.name),
    strip: searched.strip,
  };
  if (checks.search.cards.join(",") !== "Sleep log") {
    failure(`searching "sleep" left ${JSON.stringify(checks.search.cards)}`);
  }
  if (searched.strip !== null) failure("the pin strip stayed up while searching");

  await act(win, setValue(".data-toolbar__search input", "zzz"), 'document.querySelector(".data-studio__empty") !== null', "the no-match state");
  const noMatch = await sample(win);
  checks.noMatch = noMatch.empty;
  if (!/No databases match/.test(noMatch.empty ?? "")) {
    failure(`a query with no matches said ${JSON.stringify(noMatch.empty)}`);
  }
  await act(win, setValue(".data-toolbar__search input", ""), allCards(6), "clearing the search");

  // ── 5. area chips ────────────────────────────────────────────────────────
  await act(
    win,
    click('[data-area-chip="financial"]'),
    'document.querySelectorAll(".database-grid .database-card").length === 4 && document.querySelectorAll(".data-area").length === 0',
    "the Financial chip",
  );
  const chips = await sample(win);
  checks.chipFilter = {
    cards: chips.gridCards,
    areas: chips.sections.length,
    pressed: chips.chips.filter((c) => c.pressed).map((c) => c.slug),
  };
  if (checks.chipFilter.pressed.join(",") !== "financial") {
    failure(`the active chip is ${JSON.stringify(checks.chipFilter.pressed)}`);
  }
  await act(win, click('[data-area-chip="all"]'), allCards(6), "the All chip");
  const restored = await sample(win);
  if (restored.sections.length !== 2) failure("the area sections did not return");

  // ── 6. folding a section, and the fold surviving a reload ───────────────
  await act(
    win,
    click('[data-area-slug="health"] .data-area__toggle'),
    'document.querySelector(\'[data-area-slug="health"]\')?.getAttribute("data-collapsed") === "true"',
    "collapsing Health",
  );
  const folded = await sample(win);
  checks.collapsed = folded.sections.map((s) => ({ slug: s.slug, collapsed: s.collapsed, cards: s.cards.length }));
  if (folded.sections.find((s) => s.slug === "health")?.cards.length !== 0) {
    failure("the collapsed section still drew its cards");
  }
  await reload(win, allCards(4), "the folded section after a reload");
  const afterFoldReload = await sample(win);
  checks.collapsedAfterReload = afterFoldReload.sections.map((s) => ({
    slug: s.slug,
    collapsed: s.collapsed,
  }));
  if (!afterFoldReload.sections.find((s) => s.slug === "health")?.collapsed) {
    failure("the fold did not survive the reload");
  }
  // Unfold again so the pin checks see the whole catalogue.
  await act(
    win,
    click('[data-area-slug="health"] .data-area__toggle'),
    allCards(6),
    "unfolding Health",
  );

  // ── 7. pin, and the pin surviving a reload ──────────────────────────────
  await act(
    win,
    click('[data-database-id="db-sleep"] .database-card__pin'),
    'document.querySelector(\'.data-strip .database-card[data-database-id="db-sleep"]\') !== null',
    "pinning Sleep log",
  );
  const pinned = await sample(win);
  checks.pinned = {
    title: pinned.strip?.title,
    cards: pinned.strip?.cards.map((c) => c.name),
  };
  if (pinned.strip?.title !== "PINNED") failure(`the strip is titled ${JSON.stringify(pinned.strip?.title)}`);
  if (pinned.strip?.cards.length !== 1) failure("the pinned strip does not hold the pinned database");
  await reload(
    win,
    'document.querySelector(\'.data-strip .database-card[data-database-id="db-sleep"]\') !== null',
    "the pin after a reload",
  );
  const pinnedReload = await sample(win);
  checks.pinnedAfterReload = pinnedReload.strip?.cards.map((c) => c.name);

  // ── 8. overriding the glyph, and the override surviving a reload ────────
  const autoGlyph = (await sample(win)).sections
    .flatMap((s) => s.cards)
    .find((c) => c.id === "db-sleep")?.glyph;
  checks.autoGlyph = autoGlyph;
  await act(
    win,
    click('[data-database-id="db-sleep"] [data-glyph-trigger]'),
    'document.querySelector(\'[data-testid="database-glyph-picker"]\') !== null',
    "the glyph picker",
  );
  const picker = await win.webContents.executeJavaScript(`(() => {
    const pop = document.querySelector('[data-testid="database-glyph-picker"]');
    return {
      options: pop ? pop.querySelectorAll("[data-glyph-option]").length : 0,
      resetDisabled: pop ? pop.querySelector('[data-testid="database-glyph-reset"]').disabled : null,
    };
  })()`);
  checks.picker = picker;
  if (picker.options !== 28) failure(`the picker drew ${picker.options} glyphs, expected 28`);
  if (picker.resetDisabled !== true) {
    failure("Reset to auto is offered on a database with no override");
  }
  await act(
    win,
    click('[data-glyph-id="flame"]'),
    'document.querySelector(\'[data-database-id="db-sleep"]\')?.getAttribute("data-glyph") === "flame"',
    "the flame glyph",
  );
  const calls = await win.webContents.executeJavaScript("window.databasesGridCalls.slice()");
  checks.glyphCall = calls.filter((c) => c.startsWith("dbSetIcon"));
  if (!checks.glyphCall.includes("dbSetIcon:health:db-sleep:flame")) {
    failure(`the glyph pick sent ${JSON.stringify(checks.glyphCall)}`);
  }
  await reload(
    win,
    'document.querySelector(\'[data-database-id="db-sleep"]\')?.getAttribute("data-glyph") === "flame"',
    "the glyph override after a reload",
  );
  const glyphReload = await sample(win);
  checks.glyphAfterReload = glyphReload.sections
    .flatMap((s) => s.cards)
    .find((c) => c.id === "db-sleep")?.glyph;

  // Reset hands the choice back to the name.
  await act(
    win,
    click('[data-database-id="db-sleep"] [data-glyph-trigger]'),
    'document.querySelector(\'[data-testid="database-glyph-picker"]\') !== null',
    "the glyph picker again",
  );
  await act(
    win,
    click('[data-testid="database-glyph-reset"]'),
    `document.querySelector('[data-database-id="db-sleep"]')?.getAttribute("data-glyph") === ${JSON.stringify(autoGlyph)}`,
    "Resetting to auto",
  );
  checks.glyphAfterReset = autoGlyph;

  // ── 9. the view toggle, and the choice surviving a reload ───────────────
  await act(
    win,
    click('[data-view="list"]'),
    'document.querySelectorAll(".database-card--row").length >= 6',
    "list mode",
  );
  const listed = await sample(win);
  checks.listMode = {
    view: listed.root?.viewMode,
    rows: listed.sections.flatMap((s) => s.cards).filter((c) => c.row).length,
  };
  if (listed.root?.viewMode !== "list") failure(`the page is in ${listed.root?.viewMode} mode`);
  await reload(win, 'document.querySelectorAll(".database-card--row").length >= 6', "list mode after a reload");
  const listReload = await sample(win);
  checks.listAfterReload = listReload.root?.viewMode;
  await act(win, click('[data-view="cards"]'), 'document.querySelectorAll(".database-card--row").length === 0', "cards mode");

  // ── 10. the three header dialogs ────────────────────────────────────────
  await act(
    win,
    click('.data-studio__actions button:nth-of-type(4)'),
    'document.querySelector(".data-dialog") !== null',
    "New database",
  );
  const newDialog = (await sample(win)).dialog;
  checks.newDialog = newDialog;
  if (newDialog?.role !== "dialog" || newDialog?.modal !== "true") {
    failure(`the New database dialog is ${newDialog?.role}/aria-modal=${newDialog?.modal}`);
  }
  if (newDialog?.title !== "New database") {
    failure(`the New database dialog is titled ${JSON.stringify(newDialog?.title)}`);
  }
  if (!newDialog?.fields.includes("Name")) failure("the New database dialog has no Name field");
  await win.webContents.executeJavaScript(pressEscape);
  await waitFor(win, 'document.querySelector(".data-dialog") === null', "Escape to close the dialog");

  // The section's own add button opens the same dialog pre-targeted.
  await act(
    win,
    click('[data-new-in="health"]'),
    'document.querySelector(".data-dialog") !== null',
    "New in Health",
  );
  const newInHealth = (await sample(win)).dialog;
  checks.newInHealth = newInHealth;
  if (!newInHealth?.fields.includes("Area")) {
    failure("a section's add button did not offer the area selector");
  }
  if (newInHealth?.selectValues[0] !== "health") {
    failure(`the pre-targeted area read ${JSON.stringify(newInHealth?.selectValues)}`);
  }
  await win.webContents.executeJavaScript(pressEscape);
  await waitFor(win, 'document.querySelector(".data-dialog") === null', "Escape to close the area dialog");

  await act(
    win,
    click('.data-studio__actions button:nth-of-type(3)'),
    'document.querySelector(".data-dialog") !== null',
    "Import CSV / PDF",
  );
  const importDialog = (await sample(win)).dialog;
  checks.importDialog = importDialog;
  if (importDialog?.title !== "Import CSV / PDF") {
    failure(`the import dialog is titled ${JSON.stringify(importDialog?.title)}`);
  }
  if (!importDialog?.hasDropZone) failure("the import dialog drew no drop zone");
  if (!importDialog?.fields.includes("Target database")) {
    failure("the import dialog has no target database selector");
  }
  await win.webContents.executeJavaScript(pressEscape);
  await waitFor(win, 'document.querySelector(".data-dialog") === null', "Escape to close the import dialog");

  await act(
    win,
    click('.data-studio__actions button:nth-of-type(2)'),
    'document.querySelector(".data-dialog") !== null',
    "Data settings",
  );
  const settingsNoKit = (await sample(win)).dialog;
  checks.settingsNoKit = settingsNoKit;
  if (settingsNoKit?.title !== "Data settings") {
    failure(`the settings dialog is titled ${JSON.stringify(settingsNoKit?.title)}`);
  }
  if (!settingsNoKit?.install) failure("the settings dialog does not offer the finance kit install");
  if (settingsNoKit?.hasFx) failure("the FX panel is drawn without the finance kit installed");
  const settingsShot = await shotOf(win);
  fs.writeFileSync(SETTINGS_SHOT, settingsShot.toPNG());
  await win.webContents.executeJavaScript(pressEscape);
  await waitFor(win, 'document.querySelector(".data-dialog") === null', "Escape to close the settings dialog");

  // ── 11. with the finance kit installed ──────────────────────────────────
  const kitWin = await open(KIT.width, KIT.height, "?kit=1", "dbgrid-kit");
  await act(
    kitWin,
    click('.data-studio__actions button:nth-of-type(2)'),
    'document.querySelector(".data-dialog") !== null',
    "Data settings with the kit",
  );
  const settingsKit = await kitWin.webContents.executeJavaScript(`(() => {
    const dialog = document.querySelector(".data-dialog");
    if (!dialog) return null;
    const capture = dialog.querySelector(".data-rail__capture-account select");
    return {
      title: (dialog.querySelector(".data-dialog__title") || {}).textContent ?? null,
      capture: capture ? { value: capture.value, options: Array.from(capture.options).map((o) => o.textContent.trim()) } : null,
      hasFx: Boolean(dialog.querySelector('[data-testid="fx-settings"]')),
      install: Array.from(dialog.querySelectorAll("button")).some((b) => /Install Finance kit/.test(b.textContent || "")),
    };
  })()`);
  checks.settingsWithKit = settingsKit;
  if (!settingsKit?.capture) failure("the capture account selector is missing with the kit installed");
  if (settingsKit?.capture?.value !== "acc-cheque") {
    failure(`the capture account read ${JSON.stringify(settingsKit?.capture?.value)}`);
  }
  if (settingsKit?.capture?.options.join(",") !== "Ask each time,Cheque,Credit card") {
    failure(`the capture account options read ${JSON.stringify(settingsKit?.capture?.options)}`);
  }
  if (!settingsKit?.hasFx) failure("the FX panel is missing with the kit installed");
  if (settingsKit?.install) failure("the install panel is still offered with the kit installed");
  const kitErrors = await kitWin.webContents.executeJavaScript(
    "(window.databasesGridErrors ?? []).slice()",
  );
  kitWin.destroy();

  // What the page itself threw. A console error is a failed render somewhere,
  // even when every measured claim above happened to hold.
  const pageErrors = Array.from(
    new Set([...(await sample(win)).pageErrors, ...(kitErrors ?? [])]),
  );
  checks.pageErrors = pageErrors;
  if (pageErrors.length > 0) failure(`page errors: ${pageErrors.join(" | ")}`);

  const report = {
    pass: errors.length === 0,
    failures: errors,
    what: "the Data page's Area card grid: grouping, glyphs, rows · cols, search, chips, folds, pins, the glyph override, list mode, and the three header dialogs",
    checks,
    screenshots: {
      grid: path.basename(SHOT),
      settings: path.basename(SETTINGS_SHOT),
    },
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`sections: ${checks.sections.map((s) => `${s.name} ${s.count}`).join(", ")}`);
  console.log(`glyphs:   ${checks.glyphs.join(", ")}`);
  console.log(`failures: ${errors.length === 0 ? "none" : errors.join("; ")}`);

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

setTimeout(() => {
  console.error("databases-grid rig timed out");
  app.exit(1);
}, 120_000);
