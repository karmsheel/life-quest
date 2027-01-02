/**
 * Drives the DatabasePage `file`-cell harness in a real Electron window and
 * turns what the Photos table actually renders into
 * `e2e/artifacts/data-file-cell.json` plus two pictures.
 *
 * Run with the dev server up (`npm run dev`, or the repository's e2e runner):
 *
 *   node e2e/data-file-cell.electron.mjs
 *
 * Exit code 0 = every invariant held. What this rig claims, and what makes each
 * claim falsifiable:
 *
 *  1. A picture row draws a real `<img>`: `blob:` src, `naturalWidth > 0`, and
 *     the 64px square the stylesheet promises (computed width and height,
 *     `object-fit: cover`, a rounded corner). A path-only cell, or a broken
 *     image element, fails by name.
 *  2. The three rows that must NOT draw a picture — a file deleted from the
 *     vault, a PDF, a read that throws — draw the plain path instead: no `<img>`,
 *     the stored path as text, the full path in `title`, and no error banner
 *     anywhere on the page.
 *  3. An empty cell stays exactly what it was: the file picker alone, no path,
 *     no picture.
 *  4. Nothing is read that the operator cannot see: the open page asks for
 *     fewer pictures than the table holds, and the two rows below the fold are
 *     not among them. Scrolling to the bottom asks for them, so laziness is
 *     proven, not assumed.
 *  5. Each stored path is read once, and no more than four reads are open at a
 *     time.
 *  6. No bridge call this rig does not model, and no console error.
 *
 * NOT covered here: the main process's own resize (`nativeImage`), because the
 * bridge is stubbed — the engine door and its refusals are proven against a real
 * vault in `tests/data-file-cell-e2e.test.ts`, and the resize's effect is a few
 * kilobytes per thumbnail rather than the 25 MB the original may be.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/data-file-cell.html";

/** Wide enough for the two-column page and tall enough to cut the table. */
const SIZE = { width: 1440, height: 1000 };

/* ── the fixture, restated ─────────────────────────────────────────────────── */

const SLUG = "health";
const DB_ID = "photos";
const ROWS = 24;
const PICTURE_ROWS = 20;
const MISSING_ROW = "photo-19";
const PDF_ROW = "photo-20";
const EMPTY_ROW = "photo-21";
const THROWS_ROW = "photo-22";
const BELOW_FOLD_ROWS = ["photo-23", "photo-24"];
const FOLDER = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const storedPath = (n, name) => `domains/${SLUG}/data/files/${FOLDER(n)}/${name}`;
const MISSING_PATH = storedPath(40, "deleted.png");
const PDF_PATH = storedPath(41, "statement.pdf");
const THROWS_PATH = storedPath(42, "truncated.png");

const errors = [];
const checks = {};
const screenshots = [];
const failure = (message) => {
  errors.push(message);
  return message;
};

/* ── the driver's primitives ────────────────────────────────────────────────── */

function waitFor(win, expression, label, timeoutMs = 20_000) {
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

/** Everything this driver reads off the page, in one sample. */
const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent !== undefined ? el.textContent.trim() : null);
  const table = document.querySelector(".database-page table.db-sheet");
  const trs = table ? Array.from(table.querySelectorAll("tbody tr")) : [];
  // The box that actually clips the rows — the same walk the page does, because
  // the table's own scroller has no vertical overflow in this sheet.
  const firstCell = document.querySelector(".data-cell-file");
  let scroller = null;
  for (let n = firstCell ? firstCell.parentElement : null; n && !scroller; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (/(auto|scroll|overlay)/.test(s.overflowY + " " + s.overflowX) && n.scrollHeight > n.clientHeight) {
      scroller = n;
    }
  }
  const band = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const cells = trs.map((tr) => {
    const holder = tr.querySelector(".data-cell-file");
    const img = holder ? holder.querySelector("img.data-cell-file__thumb") : null;
    const label = holder ? holder.querySelector(".data-cell-file__path") : null;
    const box = img ? img.getBoundingClientRect() : null;
    const style = img ? getComputedStyle(img) : null;
    const rect = tr.getBoundingClientRect();
    return {
      id: tr.getAttribute("data-row-id"),
      hasHolder: Boolean(holder),
      thumb: img
        ? {
            src: img.getAttribute("src"),
            naturalWidth: img.naturalWidth,
            width: box ? Math.round(box.width) : 0,
            height: box ? Math.round(box.height) : 0,
            objectFit: style ? style.objectFit : null,
            radius: style ? style.borderRadius : null,
            alt: img.getAttribute("alt"),
          }
        : null,
      path: label ? { text: text(label), title: label.getAttribute("title") } : null,
      picker: holder ? Boolean(holder.querySelector('input[type="file"]')) : false,
      clear: holder ? Boolean(holder.querySelector('button[aria-label="Remove file"]')) : false,
      // Fully inside the visible band, with a margin: a row cut by the edge may
      // or may not have been read yet, and this rig must not call that a bug.
      onScreen: rect.top >= band.top + 12 && rect.bottom <= band.bottom - 12,
    };
  });
  const banner = document.querySelector(".database-page .data-studio__banner--error");
  const box = document.querySelector(".database-page .data-studio__table-scroll");
  return {
    page: Boolean(document.querySelector(".database-page")),
    title: text(document.querySelector(".database-page .data-studio__title")),
    error: banner ? text(banner) : null,
    cells,
    // A file cell that widens the column past the table's box hides the
    // Actions column behind a scroll nobody knows about.
    tableBox: box ? { scrollWidth: box.scrollWidth, clientWidth: box.clientWidth } : null,
    scroller: scroller
      ? { top: Math.round(scroller.scrollTop), height: scroller.clientHeight, full: scroller.scrollHeight }
      : null,
    thumbs: window.dataFileCellThumbCalls ?? [],
    maxInflight: window.dataFileCellMaxInflight ?? 0,
    upserts: window.dataFileCellUpserts ?? [],
    unexpectedCalls: window.dataFileCellUnexpectedCalls ?? [],
    expected: window.dataFileCellExpected ?? null,
  };
})()`;

function sample(win) {
  return win.webContents.executeJavaScript(SAMPLE);
}

function frames(win) {
  return win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
}

/** Scroll the rows' own scroll box to its bottom, the way a hand would. */
function scrollToBottom(win) {
  return win.webContents.executeJavaScript(`(() => {
    const firstCell = document.querySelector(".data-cell-file");
    let scroller = null;
    for (let n = firstCell ? firstCell.parentElement : null; n && !scroller; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll|overlay)/.test(s.overflowY + " " + s.overflowX) && n.scrollHeight > n.clientHeight) {
        scroller = n;
      }
    }
    if (!scroller) return null;
    scroller.scrollTop = scroller.scrollHeight;
    return Math.round(scroller.scrollTop);
  })()`);
}

async function shot(win, name) {
  await frames(win);
  fs.mkdirSync(artifactsDir, { recursive: true });
  const image = await win.webContents.capturePage();
  const file = path.join(artifactsDir, name);
  fs.writeFileSync(file, image.toPNG());
  screenshots.push(file);
  return fs.statSync(file).size;
}

const cellById = (page, id) => page.cells.find((cell) => cell.id === id);
const duplicatePaths = (list) => list.filter((item, i) => list.indexOf(item) !== i);

/* ── the run ────────────────────────────────────────────────────────────────── */

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: SIZE.width,
    height: SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `data-file-cell-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(SIZE.width, SIZE.height);
  win.showInactive();
  const consoleErrors = [];
  win.webContents.on("console-message", (e) => {
    if (e.level === "error") consoleErrors.push(e.message);
  });

  await win.loadURL(url);
  // Vite re-optimises dependencies the first time a new import appears and
  // reloads the page when it does, which clears the harness globals mid-wait.
  const deadline = Date.now() + 60_000;
  let ready = false;
  let last = "harness globals never appeared";
  while (!ready && Date.now() < deadline) {
    try {
      ready =
        (await win.webContents.executeJavaScript(
          "Boolean(window.dataFileCellReady) ? window.dataFileCellReady.then(() => true) : false",
        )) === true;
    } catch (error) {
      last = String(error);
    }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error(`harness never became ready: ${last}`);
  await frames(win);

  // ── 1. the pictures that are on screen ────────────────────────────────────
  // The read is lazy, so give the visible cells their 40ms apiece before
  // sampling; the below-fold rows must still be absent afterwards.
  await waitFor(
    win,
    `(() => {
      const cells = Array.from(document.querySelectorAll("img.data-cell-file__thumb"));
      return cells.length > 0 && cells.every((img) => img.naturalWidth > 0);
    })()`,
    "the first thumbnails to decode",
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  await frames(win);
  const top = await sample(win);
  const onScreen = top.cells.filter((cell) => cell.onScreen).map((cell) => cell.id);
  checks.top = {
    title: top.title,
    error: top.error,
    rows: top.cells.length,
    onScreen: onScreen.length,
    thumbs: top.thumbs,
    maxInflight: top.maxInflight,
    unexpectedCalls: top.unexpectedCalls,
    scroller: top.scroller,
    cells: top.cells,
  };

  if (!top.page) failure("the database page (database-page) did not render");
  if (top.title !== "Photos") {
    failure(`the page title reads ${JSON.stringify(top.title)}, expected "Photos"`);
  }
  if (top.error) failure(`the page paints its error state on arrival: ${top.error}`);
  if (top.cells.length !== ROWS) {
    failure(`the table drew ${top.cells.length} rows, expected ${ROWS}`);
  }
  if (onScreen.length < 4) {
    failure(`only ${onScreen.length} rows were inside the scroll box — the rig is too short to prove anything`);
  }

  // Every picture row the operator can see draws a real thumbnail.
  const picturesOnScreen = top.cells.filter(
    (cell) => cell.onScreen && cell.path && !cell.thumb && ![MISSING_ROW, PDF_ROW, THROWS_ROW, EMPTY_ROW].includes(cell.id),
  );
  for (const cell of picturesOnScreen) {
    failure(`a picture row on screen drew no thumbnail: ${cell.id} (${cell.path?.text})`);
  }
  const drawn = top.cells.filter((cell) => cell.thumb);
  if (drawn.length === 0) failure("no row drew a thumbnail at all — the cell still shows only its path");
  for (const cell of drawn) {
    const thumb = cell.thumb;
    if (!String(thumb.src ?? "").startsWith("blob:")) {
      failure(`${cell.id} draws a thumbnail from ${JSON.stringify(thumb.src)}, expected a blob: URL`);
    }
    if (!(thumb.naturalWidth > 0)) {
      failure(`${cell.id} draws an <img> that decoded to nothing (naturalWidth ${thumb.naturalWidth})`);
    }
    if (thumb.width !== 64 || thumb.height !== 64) {
      failure(`${cell.id} draws a ${thumb.width}x${thumb.height} thumbnail, expected 64x64`);
    }
    if (thumb.objectFit !== "cover") {
      failure(`${cell.id} draws its thumbnail with object-fit ${thumb.objectFit}, expected cover`);
    }
    if (!thumb.radius || thumb.radius === "0px") {
      failure(`${cell.id} draws a square thumbnail (border-radius ${thumb.radius}), expected a rounded one`);
    }
    if (thumb.alt !== "") {
      failure(`${cell.id} gives its thumbnail alt ${JSON.stringify(thumb.alt)}, expected a decorative empty alt`);
    }
  }
  if (drawn.length < Math.min(picturesOnScreen.length, 4)) {
    failure(`only ${drawn.length} thumbnails drew for ${picturesOnScreen.length} picture rows on screen`);
  }

  // ── 2. the three rows that must not draw, and the empty one ───────────────
  const fallsBack = [
    { id: MISSING_ROW, path: MISSING_PATH, why: "a file deleted from the vault" },
    { id: PDF_ROW, path: PDF_PATH, why: "a PDF" },
    { id: THROWS_ROW, path: THROWS_PATH, why: "a read that throws" },
  ];
  checks.fallbacks = [];
  for (const entry of fallsBack) {
    const cell = cellById(top, entry.id);
    checks.fallbacks.push({ id: entry.id, thumb: cell?.thumb ?? null, path: cell?.path ?? null, picker: cell?.picker });
    if (!cell) {
      failure(`row ${entry.id} (${entry.why}) is not in the table`);
      continue;
    }
    if (cell.thumb) failure(`row ${entry.id} (${entry.why}) drew a thumbnail — it has nothing to draw`);
    if (cell.path?.text !== entry.path) {
      failure(`row ${entry.id} (${entry.why}) shows ${JSON.stringify(cell.path?.text)}, expected the stored path`);
    }
    if (cell.path?.title !== entry.path) {
      failure(`row ${entry.id} (${entry.why}) has title ${JSON.stringify(cell.path?.title)}, expected the full path`);
    }
    if (!cell.picker) failure(`row ${entry.id} (${entry.why}) lost its upload picker`);
  }
  const emptyCell = cellById(top, EMPTY_ROW);
  checks.empty = emptyCell ?? null;
  if (!emptyCell) {
    failure(`row ${EMPTY_ROW} (an empty cell) is not in the table`);
  } else {
    if (emptyCell.thumb) failure("an empty cell drew a thumbnail");
    if (emptyCell.path) failure(`an empty cell drew a path (${emptyCell.path.text})`);
    if (!emptyCell.picker) failure("an empty cell lost its upload picker");
    if (emptyCell.clear) failure("an empty cell drew a Remove file button it does not need");
  }
  for (const cell of top.cells) {
    if (!cell.hasHolder) continue;
    if (cell.path && !cell.clear) {
      failure(`row ${cell.id} holds a file but exposes no Remove file button`);
    }
    if (!cell.path && cell.clear) {
      failure(`row ${cell.id} has no file but drew a Remove file button`);
    }
  }

  // ── 3. nothing read that the operator cannot see ──────────────────────────
  const belowFoldPaths = BELOW_FOLD_ROWS.map((id) => cellById(top, id)?.path?.text).filter(Boolean);
  for (const stored of belowFoldPaths) {
    if (top.thumbs.includes(stored)) {
      failure(`a picture below the fold was read on open (${stored}) — the page reads the whole table`);
    }
  }
  // The fallback cells (a deleted file, a PDF) are read too; only the picture
  // rows count against the table's pictures, or a taller window reads lazy again.
  const fallbackReads = new Set([MISSING_PATH, PDF_PATH, THROWS_PATH]);
  const openPictureReads = top.thumbs.filter((stored) => !fallbackReads.has(stored));
  if (openPictureReads.length >= PICTURE_ROWS) {
    failure(
      `the page read ${openPictureReads.length} of ${PICTURE_ROWS} pictures on open — nothing was lazy`,
    );
  }
  const duplicates = duplicatePaths(top.thumbs);
  if (duplicates.length > 0) {
    failure(`these stored paths were read more than once: ${duplicates.join(", ")}`);
  }
  if (top.maxInflight > 4) {
    failure(`${top.maxInflight} thumbnail reads were open at once, expected at most 4`);
  }
  if (top.unexpectedCalls.length > 0) {
    failure(`the page called bridge methods this rig does not model: ${top.unexpectedCalls.join(", ")}`);
  }
  // The widened cell must not push the Actions column out of the table.
  checks.tableBox = top.tableBox;
  if (!top.tableBox) {
    failure("the Rows table has no scroll box");
  } else if (top.tableBox.scrollWidth > top.tableBox.clientWidth + 2) {
    failure(
      `the Rows table overflows its box (${top.tableBox.scrollWidth}px of content in ${top.tableBox.clientWidth}px) — the file cell widened the column past the table`,
    );
  }
  await shot(win, "data-file-cell.png");

  // ── 4. scrolling reads the rows it brings into view ───────────────────────
  const scrolledTo = await scrollToBottom(win);
  if (scrolledTo === null) {
    failure("the rows have no scroll box, so the below-fold leg cannot run");
  } else {
    try {
      await waitFor(
        win,
        `(() => {
          const rows = Array.from(document.querySelectorAll('tr[data-row-id="photo-24"], tr[data-row-id="photo-23"]'));
          return rows.length === 2 && rows.every((tr) => {
            const img = tr.querySelector("img.data-cell-file__thumb");
            return Boolean(img) && img.naturalWidth > 0;
          });
        })()`,
        "the below-fold thumbnails to draw after scrolling",
      );
    } catch (error) {
      failure(String(error instanceof Error ? error.message : error));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    await frames(win);
    const bottom = await sample(win);
    checks.scrolled = {
      scroller: bottom.scroller,
      thumbs: bottom.thumbs,
      maxInflight: bottom.maxInflight,
      belowFold: BELOW_FOLD_ROWS.map((id) => cellById(bottom, id)),
      firstRow: cellById(bottom, "photo-1"),
    };
    for (const id of BELOW_FOLD_ROWS) {
      const cell = cellById(bottom, id);
      if (!cell?.thumb) failure(`row ${id} still draws no thumbnail after scrolling to it`);
      if (!bottom.thumbs.includes(String(cell?.path?.text))) {
        failure(`row ${id} drew a thumbnail without ever asking for its bytes`);
      }
    }
    if (!cellById(bottom, "photo-1")?.thumb) {
      failure("the first row's thumbnail vanished after scrolling — a blob URL was revoked too early");
    }
    if (duplicatePaths(bottom.thumbs).length > 0) {
      failure(`scrolling read a stored path twice: ${duplicatePaths(bottom.thumbs).join(", ")}`);
    }
    if (bottom.maxInflight > 4) {
      failure(`${bottom.maxInflight} thumbnail reads were open at once while scrolling, expected at most 4`);
    }
    await shot(win, "data-file-cell-scrolled.png");
  }

  // ── 5. Remove file clears the cell without touching the row's other cells ──
  await win.webContents.executeJavaScript(`(() => {
    const firstCell = document.querySelector(".data-cell-file");
    let scroller = null;
    for (let n = firstCell ? firstCell.parentElement : null; n && !scroller; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll|overlay)/.test(s.overflowY + " " + s.overflowX) && n.scrollHeight > n.clientHeight) {
        scroller = n;
      }
    }
    if (scroller) scroller.scrollTop = 0;
  })()`);
  await frames(win);
  const clickedClear = await win.webContents.executeJavaScript(`(() => {
    const tr = document.querySelector('tr[data-row-id="photo-2"]');
    const btn = tr ? tr.querySelector('button[aria-label="Remove file"]') : null;
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (!clickedClear) failure("row photo-2 exposes no Remove file button to click");
  try {
    await waitFor(
      win,
      `(() => {
        const tr = document.querySelector('tr[data-row-id="photo-2"]');
        if (!tr) return false;
        return !tr.querySelector(".data-cell-file__path") && !tr.querySelector("img.data-cell-file__thumb");
      })()`,
      "row photo-2 to clear its file",
    );
  } catch (error) {
    failure(String(error instanceof Error ? error.message : error));
  }
  await frames(win);
  const clearedSample = await sample(win);
  const clearedCell = cellById(clearedSample, "photo-2");
  const clearUpsert = clearedSample.upserts.find((entry) => entry.id === "photo-2") ?? null;
  checks.cleared = {
    cell: clearedCell ?? null,
    upsert: clearUpsert,
    error: clearedSample.error,
  };
  if (clearedCell) {
    if (clearedCell.thumb) failure("row photo-2 still draws its thumbnail after Remove file");
    if (clearedCell.path) failure(`row photo-2 still shows its path after Remove file (${clearedCell.path.text})`);
    if (!clearedCell.picker) failure("row photo-2 lost its upload picker after Remove file");
    if (clearedCell.clear) failure("row photo-2 still draws Remove file after the cell was cleared");
  } else {
    failure("row photo-2 vanished from the table after Remove file");
  }
  if (!clearUpsert) {
    failure("Remove file sent no row write");
  } else {
    if ("shot" in clearUpsert.cells) {
      failure("Remove file left the file cell in the row's cells");
    }
    if (clearUpsert.cells.title !== "Shot 2") {
      failure(`Remove file dropped the row's other cells: ${JSON.stringify(clearUpsert.cells)}`);
    }
  }
  if (clearedSample.error) failure(`Remove file painted an error: ${clearedSample.error}`);
  await shot(win, "data-file-cell-cleared.png");

  // ── 6. nothing unmodelled, nothing in the console ─────────────────────────
  const final = await sample(win);
  checks.unexpectedBridgeCalls = final.unexpectedCalls;
  if (final.unexpectedCalls.length > 0) {
    failure(`the page called bridge methods this rig does not model: ${final.unexpectedCalls.join(", ")}`);
  }
  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  const report = {
    pass: errors.length === 0,
    failures: errors,
    checks,
    fixtures: {
      route: `/data/${SLUG}/${DB_ID}`,
      rows: ROWS,
      pictureRows: PICTURE_ROWS,
      missingRow: MISSING_ROW,
      pdfRow: PDF_ROW,
      emptyRow: EMPTY_ROW,
      throwsRow: THROWS_ROW,
      belowFoldRows: BELOW_FOLD_ROWS,
      clearedRow: "photo-2",
      paths: { missing: MISSING_PATH, pdf: PDF_PATH, throws: THROWS_PATH },
    },
    screenshots,
    generatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "data-file-cell.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(`[data-file-cell] ${errors.length === 0 ? "PASS" : "FAIL"} — ${errors.length} failure(s)`);
  for (const message of errors) console.log(`  ✗ ${message}`);
  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

function writeFailureReport(reason) {
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "data-file-cell.json"),
    `${JSON.stringify(
      {
        pass: false,
        failures: [...errors, reason],
        checks,
        screenshots,
        generatedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  );
}

setTimeout(() => {
  console.error("data-file-cell rig timed out");
  writeFailureReport("data-file-cell rig timed out");
  app.exit(1);
}, 150_000);

app
  .whenReady()
  .then(main)
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`data-file-cell rig threw: ${message}`);
    writeFailureReport(message);
    app.exit(1);
  });
