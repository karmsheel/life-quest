/**
 * Drives the opened database (`/data/:slug/:dbId`) in a real Electron window and
 * writes `e2e/artifacts/database-detail.{json,png}`.
 *
 * Run with the dev server up:
 *
 *   node e2e/database-detail.electron.mjs
 *
 * Exit code 0 = every claim held. The JSON report is the repeatable artifact; the
 * PNG is what the shipped sheet actually looks like.
 *
 * What this rig claims, in the order it claims it:
 *
 *  1. The page opens as a sheet, not an admin screen: a `← Databases / Finance`
 *     breadcrumb, no adapter or column form anywhere on it at rest, and Row 1
 *     under a slim toolbar rather than under two panels.
 *  2. The header carries continuity with `/data`: a 38×38 pixel glyph (clickable
 *     — it opens the glyph picker), the database's name, its `Linked` badge, the
 *     `rows · cols` subtitle, and the four actions.
 *  3. The sheet's header names every column in its own type marker (`Aa`, `#`,
 *     `◷`, `▾`, `☑`, `⊞`, `↗`) and ends in the `+` column key; the rows carry a
 *     quiet index, their cells read as text, and the delete key is invisible until
 *     the row is hovered.
 *  4. Search narrows the drawn rows without narrowing the read.
 *  5. A header click sorts the sheet asc → desc → none, names the sort in a chip,
 *     and `aria-sort` follows.
 *  6. A cell edits where it is read, and commits ONCE on Enter — no write per
 *     keystroke. Escape cancels; a blur with no change writes nothing; a blur with
 *     a change commits once.
 *  7. A `select` cell is a pill at rest and a `<select>` of its own options when
 *     opened, and the choice reaches the vault.
 *  8. A checkbox toggles in one click; numbers are right-aligned in tabular
 *     figures; dates are monospace.
 *  9. The delete key deletes — and only appears on hover.
 * 10. `+ New row` appends a row and puts the caret in its first cell.
 * 11. `+ Column` opens a dialog, adds the column to the sheet, and leaves no form
 *     behind.
 * 12. The ingest section is not drawn when nothing is staged.
 * 13. A local database wears no badge and offers no `Sync`, and its
 *     `Link & sync` dialog is the adapter form that used to sit on the page;
 *     linking writes and the badge becomes `Linked`.
 * 14. A `finance:` database wears `Kit`.
 * 15. Zero columns is the sheet's own empty state, with its own action.
 * 16. No console error, and no bridge call this rig does not model.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const REPORT = path.join(artifactsDir, "database-detail.json");
const SHOT = path.join(artifactsDir, "database-detail.png");
const EDIT_SHOT = path.join(artifactsDir, "database-detail-edit.png");
const BASE = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/database-detail.html";

/**
 * Wide enough that the seven-column fixture, the row index and the delete key all
 * fit beside the dock — the shot is the handover, and a sheet cut at its third
 * column would not show what shipped.
 */
const SIZE = { width: 1760, height: 1000 };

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

const js = (win, expression) => win.webContents.executeJavaScript(expression);

const frames = (win) =>
  js(win, "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");

/** Everything this driver reads off the page, in one sample. */
const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent !== undefined ? el.textContent.trim() : null);
  const tid = (id) => document.querySelector('[data-testid="' + id + '"]');
  const page = document.querySelector(".database-page");
  const sheet = page ? page.querySelector("table.db-sheet") : null;
  const card = page ? page.querySelector(".db-sheet-card") : null;
  const scrollBox = page ? page.querySelector(".db-sheet__scroll") : null;
  const content = document.querySelector(".shell__content");
  const cardBox = card ? card.getBoundingClientRect() : null;
  const contentBox = content ? content.getBoundingClientRect() : null;
  const contentPadBottom = content ? parseFloat(getComputedStyle(content).paddingBottom) : 0;
  const headCells = sheet ? Array.from(sheet.querySelectorAll("thead th[data-column-id]")) : [];
  const rowEls = sheet ? Array.from(sheet.querySelectorAll("tbody tr[data-row-id]")) : [];
  const glyph = page ? page.querySelector(".db-head__glyph") : null;
  const glyphBox = glyph ? glyph.getBoundingClientRect() : null;
  const firstDelete = rowEls[0] ? rowEls[0].querySelector(".db-sheet__delete") : null;
  const amountCell = rowEls[0] ? rowEls[0].querySelector('td[data-column-id="amount"] .db-cell') : null;
  const dateCell = rowEls[0] ? rowEls[0].querySelector('td[data-column-id="date"] .db-cell') : null;
  const statusPill = rowEls[0] ? rowEls[0].querySelector('td[data-column-id="status"] .db-pill') : null;
  const dialog = document.querySelector(".data-dialog[role=\\"dialog\\"]");
  const active = document.activeElement;
  return {
    caseName: window.databaseDetailCase ?? null,
    skin: window.databaseDetailSkin ?? null,
    location: window.databaseDetailLocation ?? null,
    page: Boolean(page),
    crumbs: text(page && page.querySelector(".db-head__crumbs")),
    back: text(page && page.querySelector(".db-head__back")),
    area: text(page && page.querySelector(".db-head__area")),
    title: text(page && page.querySelector(".db-head__name")),
    badge: text(page && page.querySelector(".db-head__badge")),
    subtitle: text(page && page.querySelector(".db-head__sub")),
    glyph: glyph ? {
      width: Math.round(glyphBox.width),
      height: Math.round(glyphBox.height),
      rects: glyph.querySelectorAll("rect").length,
      crispEdges: glyph.querySelector("svg") ? glyph.querySelector("svg").getAttribute("shape-rendering") : null,
      picker: Boolean(page.querySelector(".database-glyph-popover")),
    } : null,
    actions: page
      ? Array.from(page.querySelectorAll(".db-head__actions button")).map((el) => text(el))
      : [],
    formsAtRest: page ? page.querySelectorAll(".data-new-form").length : -1,
    panelsAtRest: page ? page.querySelectorAll(".data-studio__panel").length : -1,
    ingest: Boolean(tid("db-ingest")),
    ingestText: page && page.textContent ? page.textContent.includes("No ingest rows.") : false,
    searchPlaceholder: tid("db-row-search") ? tid("db-row-search").placeholder : null,
    rowCount: text(tid("db-row-count")),
    sortChip: text(tid("db-sort-chip")),
    headers: headCells.map((th) => ({
      name: text(th.querySelector(".db-sheet__col-name")),
      type: th.getAttribute("data-column-type"),
      marker: text(th.querySelector(".db-sheet__type")),
      sort: th.getAttribute("aria-sort"),
    })),
    addColumnKey: Boolean(sheet && sheet.querySelector(".db-sheet__add-key")),
    indexCells: rowEls.map((tr) => text(tr.querySelector(".db-sheet__index"))),
    rows: rowEls.map((tr) => {
      const cells = {};
      for (const td of Array.from(tr.querySelectorAll("td.db-sheet__cell"))) {
        cells[td.getAttribute("data-column-id")] = text(td);
      }
      return { id: tr.getAttribute("data-row-id"), cells };
    }),
    deleteKeys: rowEls.map((tr) => {
      const key = tr.querySelector(".db-sheet__delete");
      if (!key) return null;
      return {
        label: key.getAttribute("aria-label"),
        opacity: getComputedStyle(key).opacity,
      };
    }),
    foot: page ? text(page.querySelector(".db-sheet__foot")) : null,
    layout: cardBox && contentBox ? {
      cardTop: Math.round(cardBox.top),
      cardBottom: Math.round(cardBox.bottom),
      contentTop: Math.round(contentBox.top),
      contentBottom: Math.round(contentBox.bottom),
      contentPadBottom: Math.round(contentPadBottom),
      // The lowest pixel a card may legally reach: the content box minus its
      // own bottom gutter.
      availableBottom: Math.round(contentBox.bottom - contentPadBottom),
      scrollClientHeight: scrollBox ? scrollBox.clientHeight : 0,
      scrollHeight: scrollBox ? scrollBox.scrollHeight : 0,
    } : null,
    emptyState: page ? text(page.querySelector(".db-sheet__empty")) : null,
    number: amountCell ? {
      align: getComputedStyle(amountCell).textAlign,
      numeric: getComputedStyle(amountCell).fontVariantNumeric,
    } : null,
    dateFont: dateCell ? getComputedStyle(dateCell).fontFamily : null,
    statusPill: statusPill ? { text: text(statusPill), tone: statusPill.className } : null,
    editing: page ? {
      input: Boolean(page.querySelector(".db-cell__input")),
      tag: active ? active.tagName : null,
      inSheet: Boolean(active && active.closest(".db-sheet")),
      value: page.querySelector(".db-cell__input") ? page.querySelector(".db-cell__input").value : null,
      ring: page.querySelector(".db-cell__input")
        ? getComputedStyle(page.querySelector(".db-cell__input")).boxShadow
        : null,
    } : null,
    dialog: dialog ? {
      role: dialog.getAttribute("role"),
      modal: dialog.getAttribute("aria-modal"),
      title: text(dialog.querySelector(".data-dialog__title")),
      fields: Array.from(dialog.querySelectorAll(".data-field__label")).map((el) => text(el)),
      selects: Array.from(dialog.querySelectorAll("select")).map((el) =>
        Array.from(el.options).map((option) => text(option)),
      ),
      linkedSummary: text(dialog.querySelector(".db-dialog__linked")),
      submit: Array.from(dialog.querySelectorAll("button[type=\\"submit\\"]")).map((el) => text(el)),
    } : null,
    rowsServed: window.databaseDetailRowsServed ?? 0,
    loads: window.databaseDetailLoads ?? 0,
    writes: window.databaseDetailWrites ?? [],
    calls: window.databaseDetailCalls ?? [],
    unexpectedCalls: window.databaseDetailUnexpectedCalls ?? [],
  };
})()`;

const sample = (win) => js(win, SAMPLE);

/**
 * Open one cell for editing, the way an operator does — and prove it opened.
 * Escape first: a cell whose editor is already up has no button to click, and a
 * run that clicked nothing would read the stale editor as the page's behaviour.
 */
async function openCell(win, selector) {
  await pressKey(win, "Escape");
  await frames(win);
  await settle(60);
  const clicked = await click(win, selector);
  await frames(win);
  await settle(120);
  const open = await js(win, 'Boolean(document.querySelector(".db-cell__input"))');
  return Boolean(clicked && open);
}

/** A real click through the DOM, so React's own handlers run. */
function click(win, selector) {
  return js(
    win,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.click();
      return true;
    })()`,
  );
}

function clickTestId(win, testId) {
  return click(win, `[data-testid="${testId}"]`);
}

/**
 * Type into a React-controlled field the way a keyboard does: through the native
 * value setter and one `input` event per call, so the page's own `onChange` runs.
 */
function setFieldValue(win, selector, value) {
  return js(
    win,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );
}

/** One key, sent at the focused element — which is the cell being edited. */
function pressKey(win, key) {
  return js(
    win,
    `(() => {
      const el = document.activeElement;
      if (!el) return false;
      const event = new KeyboardEvent("keydown", {
        key: ${JSON.stringify(key)},
        code: ${JSON.stringify(key === "Enter" ? "Enter" : key === "Escape" ? "Escape" : key)},
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(event);
      return true;
    })()`,
  );
}

/**
 * Blur whatever is focused by focusing another real control — the page's own row
 * search. Calling `blur()` on an editor is not the same thing: a window that is
 * only showing-inactive can hold an active element it will not blur, while a
 * focus move always walks the ordinary focusout path React listens on.
 */
function blurActive(win) {
  return js(
    win,
    `(() => {
      const editor = document.querySelector(".db-cell__input");
      const search = document.querySelector('[data-testid="db-row-search"]');
      if (editor) {
        editor.dispatchEvent(new FocusEvent("blur", { bubbles: false, relatedTarget: search }));
        editor.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: search }));
      }
      if (search) search.focus();
      return true;
    })()`,
  );
}

/**
 * A real mouse move through Chromium's input pipeline, so `:hover` updates.
 * `sendInputEvent` alone can leave the hover state alone on a window that is not
 * active, which would make the delete key's opacity proof meaningless.
 */
async function hoverAt(win, x, y) {
  const dbg = win.webContents.debugger;
  const attached = dbg.isAttached();
  if (!attached) dbg.attach("1.3");
  try {
    await dbg.sendCommand("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "none",
      buttons: 0,
      clickCount: 0,
    });
  } finally {
    if (!attached) dbg.detach();
  }
}

async function shot(win, name) {
  // Two paint frames: the page must have committed and painted before a capture of
  // it can be called evidence of what it looks like.
  await frames(win);
  await frames(win);
  fs.mkdirSync(artifactsDir, { recursive: true });
  const image = await win.webContents.capturePage();
  const file = path.join(artifactsDir, name);
  fs.writeFileSync(file, image.toPNG());
  return file;
}

/* ── the run ────────────────────────────────────────────────────────────────── */

const checks = {};

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: SIZE.width,
    height: SIZE.height,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `database-detail-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(SIZE.width, SIZE.height);
  win.showInactive();
  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  /**
   * Vite re-optimises dependencies the first time a new import appears and reloads
   * the page when it does, which clears the harness globals mid-wait — so poll
   * for the ready promise instead of assuming the module ran once.
   */
  const waitForHarness = async (label, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    let last = "harness globals never appeared";
    while (Date.now() < deadline) {
      try {
        const ready = await js(
          win,
          "Boolean(window.databaseDetailReady) ? window.databaseDetailReady.then(() => true) : false",
        );
        if (ready === true) return true;
        last = "harness globals not present yet";
      } catch (error) {
        last = String(error);
      }
      await settle(100);
    }
    throw new Error(`harness never became ready for ${label}: ${last}`);
  };

  const open = async (query, label) => {
    await win.loadURL(`${BASE}${query}`);
    await waitForHarness(label);
    await frames(win);
    await settle(120);
    return sample(win);
  };

  // ── 1/2/3. the sheet, its header, and the quiet row chrome ────────────────
  const linked = await open("", "the linked database");
  checks.linked = {
    crumbs: linked.crumbs,
    back: linked.back,
    area: linked.area,
    title: linked.title,
    badge: linked.badge,
    subtitle: linked.subtitle,
    glyph: linked.glyph,
    actions: linked.actions,
    formsAtRest: linked.formsAtRest,
    panelsAtRest: linked.panelsAtRest,
    ingest: linked.ingest,
    ingestText: linked.ingestText,
    searchPlaceholder: linked.searchPlaceholder,
    rowCount: linked.rowCount,
    headers: linked.headers,
    addColumnKey: linked.addColumnKey,
    indexCells: linked.indexCells,
    rows: linked.rows,
    deleteKeys: linked.deleteKeys,
    foot: linked.foot,
    layout: linked.layout,
    number: linked.number,
    dateFont: linked.dateFont,
    statusPill: linked.statusPill,
    rowsServed: linked.rowsServed,
    unexpectedCalls: linked.unexpectedCalls,
  };

  if (!linked.page) failure("the database page did not render");
  if (linked.crumbs !== "← Databases/Finance" && linked.crumbs !== "← Databases / Finance") {
    failure(`the breadcrumb reads ${JSON.stringify(linked.crumbs)}, expected "← Databases / Finance"`);
  }
  if (linked.back !== "← Databases") {
    failure(`the back control reads ${JSON.stringify(linked.back)}, expected "← Databases"`);
  }
  if (linked.title !== "Transactions") {
    failure(`the header title reads ${JSON.stringify(linked.title)}, expected "Transactions"`);
  }
  if (linked.badge !== "Linked") {
    failure(`the status badge reads ${JSON.stringify(linked.badge)}, expected "Linked"`);
  }
  if (!linked.subtitle?.startsWith("5 rows · 7 columns")) {
    failure(`the subtitle reads ${JSON.stringify(linked.subtitle)}, expected "5 rows · 7 columns"`);
  }
  if (!linked.glyph || linked.glyph.width !== 38 || linked.glyph.height !== 38) {
    failure(`the glyph tile is ${JSON.stringify(linked.glyph)}, expected a 38×38 pixel mark`);
  }
  if (linked.glyph && linked.glyph.rects < 1) failure("the glyph is not drawn from pixel rects");
  if (linked.glyph && linked.glyph.crispEdges !== "crispEdges") {
    failure(`the glyph's svg is ${JSON.stringify(linked.glyph.crispEdges)}, expected "crispEdges"`);
  }
  for (const action of ["Sync", "Link & sync", "+ Column", "+ New row"]) {
    if (!linked.actions.includes(action)) {
      failure(`the action bar is missing ${JSON.stringify(action)}: ${JSON.stringify(linked.actions)}`);
    }
  }
  if (linked.formsAtRest !== 0) {
    failure(`${linked.formsAtRest} form(s) are still drawn on the page at rest`);
  }
  if (linked.ingest) failure("the ingest section is drawn with nothing staged");
  if (linked.ingestText) failure('the page still says "No ingest rows."');
  if (linked.searchPlaceholder !== "Search 5 rows…") {
    failure(`the search placeholder reads ${JSON.stringify(linked.searchPlaceholder)}, expected "Search 5 rows…"`);
  }
  if (linked.rowCount !== "5 rows") {
    failure(`the row count reads ${JSON.stringify(linked.rowCount)}, expected "5 rows"`);
  }
  const expectedHeaders = [
    ["Date", "date", "◷"],
    ["Payee", "text", "Aa"],
    ["Amount", "number", "#"],
    ["Status", "select", "▾"],
    ["Billable", "checkbox", "☑"],
    ["Receipt", "file", "⊞"],
    ["Project", "relation", "↗"],
  ];
  if (linked.headers.length !== expectedHeaders.length) {
    failure(`the sheet draws ${linked.headers.length} columns, expected ${expectedHeaders.length}`);
  }
  expectedHeaders.forEach(([name, type, marker], index) => {
    const drawn = linked.headers[index];
    if (!drawn || drawn.name !== name || drawn.type !== type || drawn.marker !== marker) {
      failure(
        `column ${index} is ${JSON.stringify(drawn)}, expected ${JSON.stringify({ name, type, marker })}`,
      );
    }
  });
  if (!linked.addColumnKey) failure("the header's trailing + column key is missing");
  if (linked.rows.length !== 5) failure(`the sheet draws ${linked.rows.length} rows, expected 5`);
  if (linked.rowsServed !== 5) failure(`the bridge served ${linked.rowsServed} rows, expected 5`);
  if (JSON.stringify(linked.indexCells) !== JSON.stringify(["1", "2", "3", "4", "5"])) {
    failure(`the row index reads ${JSON.stringify(linked.indexCells)}, expected 1…5`);
  }
  for (const key of linked.deleteKeys) {
    if (!key) {
      failure("a row has no delete key");
      continue;
    }
    if (key.label !== "Delete row") {
      failure(`the delete key is labelled ${JSON.stringify(key.label)}, expected "Delete row"`);
    }
    if (key.opacity !== "0") {
      failure(`the delete key is drawn at rest (opacity ${key.opacity}) instead of on hover`);
    }
  }
  if (linked.number && linked.number.align !== "right") {
    failure(`a number cell is ${JSON.stringify(linked.number.align)}-aligned, expected right`);
  }
  if (linked.number && linked.number.numeric !== "tabular-nums") {
    failure(`a number cell's figures are ${JSON.stringify(linked.number.numeric)}, expected tabular-nums`);
  }
  if (!linked.dateFont || !/monospace|Mono|Menlo|Consolas/i.test(linked.dateFont)) {
    failure(`a date cell's font is ${JSON.stringify(linked.dateFont)}, expected a monospace face`);
  }
  // Five rows on a 1000px pane: the card stops at its last row and leaves the
  // rest of the page empty, with no inner scroll to hide them.
  if (linked.layout) {
    if (linked.layout.scrollHeight > linked.layout.scrollClientHeight + 1) {
      failure(`five rows scroll inside the card (${linked.layout.scrollHeight}px in ${linked.layout.scrollClientHeight}px)`);
    }
    if (linked.layout.cardBottom > linked.layout.availableBottom - 50) {
      failure(
        `a five-row table stretches to ${linked.layout.cardBottom}px (page bottom ${linked.layout.availableBottom}px) instead of stopping at its rows`,
      );
    }
  } else {
    failure("the sheet card's geometry could not be measured");
  }

  // The page's own picture, at rest.
  const restShot = await shot(win, "database-detail.png");

  // ── the glyph is clickable and opens the picker ──────────────────────────
  await click(win, ".database-page .db-head__glyph");
  const picker = await sample(win);
  checks.picker = { open: Boolean(picker.glyph && picker.glyph.picker) };
  if (!picker.glyph || !picker.glyph.picker) failure("the glyph tile did not open the glyph picker");
  await pressKey(win, "Escape");
  await click(win, ".database-page .db-head__title");

  // ── 4. the row search ────────────────────────────────────────────────────
  await setFieldValue(win, '[data-testid="db-row-search"]', "figma");
  await frames(win);
  await settle(80);
  const searched = await sample(win);
  checks.search = {
    rows: searched.rows.length,
    payees: searched.rows.map((row) => row.cells.payee),
    count: searched.rowCount,
    rowsServed: searched.rowsServed,
  };
  if (searched.rows.length !== 1) {
    failure(`searching "figma" drew ${searched.rows.length} rows, expected 1`);
  }
  if (searched.rows[0] && searched.rows[0].cells.payee !== "Figma") {
    failure(`searching "figma" drew ${JSON.stringify(searched.rows[0].cells.payee)}`);
  }
  if (searched.rowCount !== "Showing 1 of 5 rows") {
    failure(`the count under search reads ${JSON.stringify(searched.rowCount)}`);
  }
  if (searched.rowsServed !== 5) failure("search narrowed the read instead of the drawing");

  // Nothing matching is its own empty state, with its own way out.
  await setFieldValue(win, '[data-testid="db-row-search"]', "zzz-nothing");
  await frames(win);
  await settle(80);
  const noMatch = await sample(win);
  checks.noMatch = { rows: noMatch.rows.length, empty: noMatch.emptyState };
  if (noMatch.rows.length !== 0) failure("a search with no match still drew rows");
  if (!noMatch.emptyState || !/No rows match/.test(noMatch.emptyState)) {
    failure(`the no-match state reads ${JSON.stringify(noMatch.emptyState)}`);
  }
  await setFieldValue(win, '[data-testid="db-row-search"]', "");
  await frames(win);
  await settle(80);

  // ── 5. the sort cycle ────────────────────────────────────────────────────
  await click(win, 'th[data-column-id="payee"] .db-sheet__sort');
  await frames(win);
  await settle(80);
  const asc = await sample(win);
  checks.sortAsc = {
    payees: asc.rows.map((row) => row.cells.payee),
    aria: asc.headers[1] && asc.headers[1].sort,
    chip: asc.sortChip,
  };
  if (asc.rows[0] && asc.rows[0].cells.payee !== asc.rows.map((r) => r.cells.payee).slice().sort()[0]) {
    failure(`sorting by Payee ascending starts at ${JSON.stringify(asc.rows[0].cells.payee)}`);
  }
  if (!asc.headers[1] || asc.headers[1].sort !== "ascending") {
    failure(`the sorted header's aria-sort is ${JSON.stringify(asc.headers[1] && asc.headers[1].sort)}`);
  }
  if (!asc.sortChip || !/Payee/.test(asc.sortChip) || !/↑/.test(asc.sortChip)) {
    failure(`the sort chip reads ${JSON.stringify(asc.sortChip)}`);
  }

  await click(win, 'th[data-column-id="payee"] .db-sheet__sort');
  await frames(win);
  await settle(80);
  const desc = await sample(win);
  checks.sortDesc = {
    payees: desc.rows.map((row) => row.cells.payee),
    aria: desc.headers[1] && desc.headers[1].sort,
  };
  if (desc.headers[1] && desc.headers[1].sort !== "descending") {
    failure(`the second click's aria-sort is ${JSON.stringify(desc.headers[1].sort)}`);
  }
  if (JSON.stringify(desc.rows.map((r) => r.cells.payee)) === JSON.stringify(asc.rows.map((r) => r.cells.payee))) {
    failure("the second header click did not reverse the order");
  }

  await click(win, 'th[data-column-id="payee"] .db-sheet__sort');
  await frames(win);
  await settle(80);
  const unsorted = await sample(win);
  checks.sortNone = {
    first: unsorted.rows[0] && unsorted.rows[0].cells.payee,
    chip: unsorted.sortChip,
    aria: unsorted.headers[1] && unsorted.headers[1].sort,
  };
  if (unsorted.rows[0] && unsorted.rows[0].cells.payee !== "Notion") {
    failure(`the third header click left the sheet sorted (first ${JSON.stringify(unsorted.rows[0].cells.payee)})`);
  }
  if (unsorted.sortChip !== null) failure("the sort chip stayed up after the sort was cleared");

  // ── 6. one edit, one write ───────────────────────────────────────────────
  if (!(await openCell(win, 'tr[data-row-id="r1"] td[data-column-id="payee"] .db-cell'))) {
    failure("clicking a text cell did not open an editor");
  }
  const editing = await sample(win);
  checks.editOpen = {
    input: editing.editing && editing.editing.input,
    tag: editing.editing && editing.editing.tag,
    inSheet: editing.editing && editing.editing.inSheet,
    ring: editing.editing && editing.editing.ring,
  };
  if (!editing.editing || !editing.editing.input) failure("clicking a cell did not open an input");
  if (editing.editing && !editing.editing.inSheet) failure("the open editor is not inside the sheet");
  if (editing.editing && !/rgb|inset/.test(String(editing.editing.ring))) {
    failure(`the open editor has no ring (${JSON.stringify(editing.editing.ring)})`);
  }

  // The edit-mode picture, taken here on purpose: this is the state that changed.
  const editShot = await shot(win, "database-detail-edit.png");

  const writesBeforeTyping = editing.writes.length;
  for (const partial of ["Noti", "Notio", "Notion L", "Notion Labs"]) {
    await setFieldValue(win, ".db-cell__input", partial);
    await frames(win);
  }
  const typed = await sample(win);
  checks.editTyping = { writes: typed.writes.length - writesBeforeTyping, value: typed.editing && typed.editing.value };
  if (typed.writes.length !== writesBeforeTyping) {
    failure(
      `typing wrote ${typed.writes.length - writesBeforeTyping} time(s) before the commit — the sheet writes per keystroke`,
    );
  }

  await pressKey(win, "Enter");
  await frames(win);
  await settle(150);
  const committed = await sample(win);
  checks.editCommit = {
    writes: committed.writes.slice(writesBeforeTyping),
    payee: committed.rows.find((row) => row.id === "r1")?.cells.payee,
    editorOpen: Boolean(committed.editing && committed.editing.input),
  };
  const commitWrites = committed.writes.slice(writesBeforeTyping);
  if (commitWrites.length !== 1) {
    failure(`Enter committed ${commitWrites.length} writes, expected exactly 1`);
  }
  if (commitWrites[0] && commitWrites[0].cells && commitWrites[0].cells.payee !== "Notion Labs") {
    failure(`the commit wrote ${JSON.stringify(commitWrites[0].cells.payee)}, expected "Notion Labs"`);
  }
  if (committed.rows.find((row) => row.id === "r1")?.cells.payee !== "Notion Labs") {
    failure("the sheet did not redraw with the committed value");
  }
  if (committed.editing && committed.editing.input) failure("the editor stayed open after Enter");

  // Escape puts the old value back and writes nothing.
  const beforeEscape = committed.writes.length;
  if (!(await openCell(win, 'tr[data-row-id="r2"] td[data-column-id="payee"] .db-cell'))) {
    failure("the r2 payee cell did not open for the Escape leg");
  }
  await setFieldValue(win, ".db-cell__input", "Figmaz");
  await pressKey(win, "Escape");
  await frames(win);
  await settle(120);
  const escaped = await sample(win);
  checks.editEscape = {
    writes: escaped.writes.length - beforeEscape,
    payee: escaped.rows.find((row) => row.id === "r2")?.cells.payee,
  };
  if (escaped.writes.length !== beforeEscape) failure("Escape still wrote the cell");
  if (escaped.rows.find((row) => row.id === "r2")?.cells.payee !== "Figma") {
    failure("Escape did not put the old value back");
  }

  // A blur with no change writes nothing; a blur with a change commits once.
  const beforeBlur = escaped.writes.length;
  if (!(await openCell(win, 'tr[data-row-id="r3"] td[data-column-id="payee"] .db-cell'))) {
    failure("the r3 payee cell did not open for the blur leg");
  }
  await blurActive(win);
  await frames(win);
  await settle(120);
  const blurredSame = await sample(win);
  checks.editBlurSame = {
    writes: blurredSame.writes.length - beforeBlur,
    editorOpen: Boolean(blurredSame.editing && blurredSame.editing.input),
  };
  if (blurredSame.writes.length !== beforeBlur) {
    failure("blurring an unchanged cell wrote it");
  }
  if (blurredSame.editing && blurredSame.editing.input) {
    failure("blurring an unchanged cell left its editor open");
  }

  if (!(await openCell(win, 'tr[data-row-id="r3"] td[data-column-id="payee"] .db-cell'))) {
    failure("the r3 payee cell did not reopen for the changed blur leg");
  }
  await setFieldValue(win, ".db-cell__input", "Grocers");
  await frames(win);
  await blurActive(win);
  await frames(win);
  await settle(200);
  const blurredChanged = await sample(win);
  checks.editBlur = {
    writes: blurredChanged.writes.length - beforeBlur,
    payee: blurredChanged.rows.find((row) => row.id === "r3")?.cells.payee,
    editorOpen: Boolean(blurredChanged.editing && blurredChanged.editing.input),
  };
  if (blurredChanged.writes.length - beforeBlur !== 1) {
    failure(`blurring a changed cell wrote ${blurredChanged.writes.length - beforeBlur} times, expected 1`);
  }
  if (blurredChanged.editing && blurredChanged.editing.input) {
    failure("blurring a changed cell left its editor open");
  }
  if (blurredChanged.rows.find((row) => row.id === "r3")?.cells.payee !== "Grocers") {
    failure(
      `the blurred change left the cell as ${JSON.stringify(blurredChanged.rows.find((row) => row.id === "r3")?.cells.payee)}`,
    );
  }

  // ── 7. the select pill and its dropdown ──────────────────────────────────
  const readsPill = blurredChanged.statusPill;
  checks.selectPill = readsPill;
  if (!readsPill || readsPill.text !== "done" || !/db-pill--green/.test(readsPill.tone)) {
    failure(`the status pill reads ${JSON.stringify(readsPill)}, expected a green "done"`);
  }

  const beforeSelect = blurredChanged.writes.length;
  await pressKey(win, "Escape");
  await frames(win);
  await settle(60);
  await click(win, 'tr[data-row-id="r2"] td[data-column-id="status"] .db-cell');
  await frames(win);
  await settle(120);
  const openSelect = await js(
    win,
    `(() => {
      const el = document.querySelector(".db-cell__input--select");
      return el ? { tag: el.tagName, options: Array.from(el.options).map((o) => o.textContent.trim()) } : null;
    })()`,
  );
  checks.selectOpen = openSelect;
  if (!openSelect || openSelect.tag !== "SELECT") failure("clicking a select cell did not open a dropdown");
  if (openSelect && JSON.stringify(openSelect.options) !== JSON.stringify(["—", "done", "pending", "blocked"])) {
    failure(`the dropdown offers ${JSON.stringify(openSelect.options)}`);
  }
  await js(
    win,
    `(() => {
      const el = document.querySelector(".db-cell__input--select");
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
      setter.call(el, "done");
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`,
  );
  await frames(win);
  await settle(150);
  const selected = await sample(win);
  checks.selectCommit = {
    writes: selected.writes.length - beforeSelect,
    status: selected.rows.find((row) => row.id === "r2")?.cells.status,
  };
  if (selected.writes.length - beforeSelect !== 1) {
    failure(`choosing an option wrote ${selected.writes.length - beforeSelect} times, expected 1`);
  }
  if (selected.rows.find((row) => row.id === "r2")?.cells.status !== "done") {
    failure("the chosen option did not reach the sheet");
  }

  // ── 8. the checkbox, in one click ────────────────────────────────────────
  const beforeCheck = selected.writes.length;
  await click(win, 'tr[data-row-id="r2"] td[data-column-id="billable"] input[type="checkbox"]');
  await frames(win);
  await settle(150);
  const checked = await sample(win);
  checks.checkbox = {
    writes: checked.writes.length - beforeCheck,
    cell: checked.rows.find((row) => row.id === "r2")?.cells.billable,
  };
  if (checked.writes.length - beforeCheck !== 1) {
    failure(`one checkbox click wrote ${checked.writes.length - beforeCheck} times, expected 1`);
  }

  // ── 9. the delete key appears on hover, and deletes ──────────────────────
  const deleteRect = await js(
    win,
    `(() => {
      const el = document.querySelector('tr[data-row-id="r4"] .db-sheet__delete');
      if (!el) return null;
      const box = el.getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    })()`,
  );
  let hoveredOpacity = null;
  if (deleteRect) {
    await hoverAt(win, deleteRect.x, deleteRect.y);
    await js(
      win,
      `(() => {
        const el = document.querySelector('tr[data-row-id="r4"] .db-sheet__delete');
        if (el) el.focus();
        return Boolean(el);
      })()`,
    );
    await settle(260);
    hoveredOpacity = await js(
      win,
      `(() => {
        const el = document.querySelector('tr[data-row-id="r4"] .db-sheet__delete');
        return el ? getComputedStyle(el).opacity : null;
      })()`,
    );
  }
  checks.deleteHover = { rect: deleteRect, opacity: hoveredOpacity };
  if (!deleteRect) failure("no delete key was found on a row");
  if (hoveredOpacity !== "1") {
    failure(`hovering a row left its delete key at opacity ${JSON.stringify(hoveredOpacity)}`);
  }

  const beforeDelete = checked.writes.length;
  await js(
    win,
    `(() => {
      const el = document.querySelector('tr[data-row-id="r4"] .db-sheet__delete');
      if (!el) return false;
      el.click();
      return true;
    })()`,
  );
  await frames(win);
  await settle(200);
  const deleted = await sample(win);
  checks.deleteClick = {
    writes: deleted.writes.slice(beforeDelete),
    rows: deleted.rows.length,
    gone: !deleted.rows.some((row) => row.id === "r4"),
  };
  if (!deleted.writes.slice(beforeDelete).some((write) => write.kind === "delete" && write.id === "r4")) {
    failure("the delete key did not call dbDeleteRow for the row it was on");
  }
  if (deleted.rows.some((row) => row.id === "r4")) failure("the deleted row is still drawn");
  if (deleted.rows.length !== 4) failure(`the sheet draws ${deleted.rows.length} rows after the delete, expected 4`);

  // ── 10. + New row appends and takes the caret ────────────────────────────
  const beforeAdd = deleted.writes.length;
  await clickTestId(win, "db-new-row");
  await frames(win);
  await settle(250);
  await frames(win);
  const added = await sample(win);
  checks.newRow = {
    writes: added.writes.slice(beforeAdd),
    rows: added.rows.length,
    editing: added.editing,
    index: added.indexCells,
  };
  if (added.rows.length !== 5) failure(`+ New row drew ${added.rows.length} rows, expected 5`);
  if (!added.writes.slice(beforeAdd).some((write) => write.kind === "upsert" && write.id === null)) {
    failure("+ New row did not upsert a new row");
  }
  if (!added.editing || !added.editing.input || !added.editing.inSheet) {
    failure("+ New row did not put the caret in the new row's first cell");
  }
  await pressKey(win, "Escape");
  await frames(win);

  // ── 11. + Column is a dialog and it adds the column ──────────────────────
  await clickTestId(win, "db-column-dialog");
  await frames(win);
  const columnDialog = await sample(win);
  checks.columnDialog = columnDialog.dialog;
  if (!columnDialog.dialog) {
    failure("+ Column did not open a dialog");
  } else {
    if (columnDialog.dialog.role !== "dialog") failure("the column dialog is not a dialog");
    if (columnDialog.dialog.modal !== "true") failure("the column dialog is not modal");
    if (columnDialog.dialog.title !== "Add column") {
      failure(`the column dialog is titled ${JSON.stringify(columnDialog.dialog.title)}`);
    }
    if (!columnDialog.dialog.fields.includes("Name") || !columnDialog.dialog.fields.includes("Type")) {
      failure(`the column dialog's fields are ${JSON.stringify(columnDialog.dialog.fields)}`);
    }
  }
  const beforeColumn = columnDialog.writes.length;
  await setFieldValue(win, ".data-dialog .data-field input[type=text]", "Budget");
  await js(
    win,
    `(() => {
      const el = document.querySelectorAll(".data-dialog select")[0];
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
      setter.call(el, "number");
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`,
  );
  await frames(win);
  await click(win, '.data-dialog button[type="submit"]');
  await frames(win);
  await settle(250);
  const addedColumn = await sample(win);
  checks.addColumn = {
    writes: addedColumn.writes.slice(beforeColumn),
    headers: addedColumn.headers.map((header) => header.name),
    subtitle: addedColumn.subtitle,
    dialogOpen: Boolean(addedColumn.dialog),
    formsAtRest: addedColumn.formsAtRest,
  };
  if (!addedColumn.writes.slice(beforeColumn).some((write) => write.kind === "addColumn" && write.name === "Budget")) {
    failure("adding a column did not call dbAddColumn");
  }
  if (!addedColumn.headers.some((header) => header.name === "Budget")) {
    failure(`the new column is not in the sheet: ${JSON.stringify(addedColumn.headers.map((h) => h.name))}`);
  }
  if (!addedColumn.subtitle?.startsWith("5 rows · 8 columns")) {
    failure(`the subtitle after adding a column reads ${JSON.stringify(addedColumn.subtitle)}`);
  }
  if (addedColumn.dialog) failure("the column dialog stayed open after adding");
  if (addedColumn.formsAtRest !== 0) failure("a form is still on the page after the dialog closed");

  // ── 12/13. the Link & sync dialog on a linked database ───────────────────
  await clickTestId(win, "db-link-dialog");
  await frames(win);
  const linkDialog = await sample(win);
  checks.linkDialog = linkDialog.dialog;
  if (!linkDialog.dialog) failure("Link & sync did not open a dialog");
  else {
    if (linkDialog.dialog.title !== "Link & sync") {
      failure(`the link dialog is titled ${JSON.stringify(linkDialog.dialog.title)}`);
    }
    if (!linkDialog.dialog.linkedSummary || !/google-sheet/.test(linkDialog.dialog.linkedSummary)) {
      failure(`the linked summary reads ${JSON.stringify(linkDialog.dialog.linkedSummary)}`);
    }
  }
  await pressKey(win, "Escape");
  await frames(win);
  const afterEscape = await sample(win);
  if (afterEscape.dialog) failure("Escape did not close the dialog");

  // ── 14. a local database: no badge, no Sync, and the form in the dialog ──
  const local = await open("?case=local", "the local database");
  checks.local = {
    badge: local.badge,
    actions: local.actions,
    formsAtRest: local.formsAtRest,
    subtitle: local.subtitle,
  };
  if (local.badge !== null) failure(`a local database wears the badge ${JSON.stringify(local.badge)}`);
  if (local.actions.includes("Sync")) failure("a local database offers Sync");
  if (local.formsAtRest !== 0) failure("the local database still draws its adapter form on the page");

  await clickTestId(win, "db-link-dialog");
  await frames(win);
  const localDialog = await sample(win);
  checks.localDialog = localDialog.dialog;
  if (!localDialog.dialog) failure("Link & sync did not open a dialog on a local database");
  else {
    if (!localDialog.dialog.fields.includes("Source")) {
      failure(`the local link dialog's fields are ${JSON.stringify(localDialog.dialog.fields)}`);
    }
    const sourceOptions = localDialog.dialog.selects[0] ?? [];
    if (JSON.stringify(sourceOptions) !== JSON.stringify(["Google Sheet", "Notion", "Operator URL"])) {
      failure(`the adapter source offers ${JSON.stringify(sourceOptions)}`);
    }
  }
  const beforeLink = localDialog.writes.length;
  await click(win, '.data-dialog button[type="submit"]');
  await frames(win);
  await settle(250);
  const linked2 = await sample(win);
  checks.linkWrite = {
    writes: linked2.writes.slice(beforeLink),
    badge: linked2.badge,
    dialogOpen: Boolean(linked2.dialog),
  };
  if (!linked2.writes.slice(beforeLink).some((write) => write.kind === "link")) {
    failure("submitting the adapter form did not call dbLinkAdapter");
  }
  if (linked2.badge !== "Linked") failure(`after linking the badge reads ${JSON.stringify(linked2.badge)}`);

  // ── 15. a kit database wears Kit ─────────────────────────────────────────
  const kit = await open("?case=kit", "the kit database");
  checks.kit = { badge: kit.badge, title: kit.title };
  if (kit.badge !== "Kit") failure(`a finance database wears ${JSON.stringify(kit.badge)}, expected "Kit"`);

  // ── 16. zero columns is the sheet's own empty state ──────────────────────
  const empty = await open("?case=empty", "the database with no columns");
  checks.emptySheet = {
    emptyState: empty.emptyState,
    rows: empty.rows.length,
    headers: empty.headers.length,
    foot: empty.foot,
  };
  if (empty.headers.length !== 0) failure("a database with no columns still drew column headers");
  if (!empty.emptyState || !/No columns yet/.test(empty.emptyState)) {
    failure(`the zero-column state reads ${JSON.stringify(empty.emptyState)}`);
  }
  if (/No ingest rows/.test(String(empty.emptyState))) failure("the ingest line leaked into the empty state");

  // ── 17. a tall table reaches the bottom of the page and scrolls inside ────
  const many = await open("?case=many", "the tall database");
  checks.tall = {
    rows: many.rows.length,
    subtitle: many.subtitle,
    layout: many.layout,
  };
  if (many.rows.length !== 60) failure(`the tall database drew ${many.rows.length} rows, expected 60`);
  if (!many.layout) {
    failure("the tall sheet card's geometry could not be measured");
  } else {
    if (Math.abs(many.layout.cardBottom - many.layout.availableBottom) > 2) {
      failure(
        `the tall table stops at ${many.layout.cardBottom}px, not at the page's bottom edge (${many.layout.availableBottom}px) — ${many.layout.availableBottom - many.layout.cardBottom}px of empty page below it`,
      );
    }
    if (many.layout.scrollHeight <= many.layout.scrollClientHeight + 20) {
      failure(
        `sixty rows do not scroll inside the card (${many.layout.scrollHeight}px of rows in a ${many.layout.scrollClientHeight}px box)`,
      );
    }
  }
  const tallShot = await shot(win, "database-detail-tall.png");

  // ── the run's own hygiene ────────────────────────────────────────────────
  const modelled = linked.calls.concat(empty.calls);
  checks.hygiene = {
    consoleErrors,
    unexpectedCalls: [...new Set(linked.unexpectedCalls.concat(empty.unexpectedCalls))],
    modelledCalls: [...new Set(modelled)],
    skins: [...new Set([linked.skin, local.skin, kit.skin, empty.skin])],
  };
  if (consoleErrors.length > 0) failure(`the page logged ${consoleErrors.length} console error(s): ${consoleErrors[0]}`);
  const unexpected = [...new Set(linked.unexpectedCalls.concat(empty.unexpectedCalls))];
  if (unexpected.length > 0) {
    failure(`the page called bridge methods this rig does not model: ${unexpected.join(", ")}`);
  }

  // ── the artifacts ────────────────────────────────────────────────────────
  const artifacts = [restShot, editShot, tallShot].filter((file) => fs.existsSync(file));
  for (const file of artifacts) {
    if (fs.statSync(file).size < 10_000) failure(`${path.basename(file)} is ${fs.statSync(file).size} bytes — a blank capture`);
  }

  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    REPORT,
    `${JSON.stringify(
      {
        pass: errors.length === 0,
        failures: errors,
        checks,
        artifacts: artifacts.map((file) => path.basename(file)),
        size: SIZE,
      },
      null,
      2,
    )}\n`,
  );

  await settle(50);
  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady().then(() =>
  main().catch((error) => {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      REPORT,
      `${JSON.stringify(
        { pass: false, failures: [`the rig threw: ${error && error.stack ? error.stack : String(error)}`], checks },
        null,
        2,
      )}\n`,
    );
    console.error(error);
    app.exit(1);
  }),
);
