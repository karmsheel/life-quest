/**
 * `file` database cells: the read door behind the thumbnail, and the table that
 * draws it.
 *
 * Two halves, because the claim has two halves:
 *
 *  1. **The door** (`readDatabaseFile`) is checked against a real vault here, in
 *     plain node: a stored attachment comes back, a file that is gone says so, a
 *     PDF is refused by type, and every path outside
 *     `domains/<slug>/data/files/<folder>/<name>` — a traversal, another area's
 *     data directory, a symlinked leaf, the picture library — is refused BEFORE
 *     anything is read. That last part is the point of the narrower door: the
 *     picture library's own read stays closed to database files, and this one
 *     accepts nothing the writer would not have written.
 *  2. **The cell** is checked in a real Electron window over the real
 *     `DatabasePage` (`e2e/data-file-cell.electron.mjs`): a picture row draws a
 *     64px `<img>` from a blob URL, a row whose file is gone / is a PDF / throws
 *     draws its plain path silently, and only on-screen rows are read.
 *
 * The claims themselves live in the driver; this file runs it and refuses a
 * report that does not hold, restating each one so a regression names the
 * surface rather than only the rig's own failure list.
 *
 * Artifacts: `e2e/artifacts/data-file-cell-engine.json`,
 * `e2e/artifacts/data-file-cell.json`, and two pictures from the same run.
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  addDatabaseColumn,
  createDatabase,
  createVault,
  deleteAsset,
  getAsset,
  listRows,
  readDatabaseFile,
  saveAsset,
  saveDatabaseFile,
  unlockDomain,
  upsertRow,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const DRIVER_REPORT = path.join(desktopRoot, "e2e/artifacts/data-file-cell.json");
const ENGINE_REPORT = path.join(desktopRoot, "e2e/artifacts/data-file-cell-engine.json");

const SLUG = "health";
const ROWS = 24;
const PICTURE_ROWS = 20;
const BELOW_FOLD_ROWS = ["photo-23", "photo-24"];

/** A real PNG header: enough for the door, which reads bytes rather than drawing. */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    top: {
      title: string | null;
      error: string | null;
      rows: number;
      onScreen: number;
      thumbs: string[];
      maxInflight: number;
      unexpectedCalls: string[];
      cells: Array<{
        id: string | null;
        thumb: {
          src: string | null;
          naturalWidth: number;
          width: number;
          height: number;
          objectFit: string | null;
          radius: string | null;
          alt: string | null;
        } | null;
        path: { text: string | null; title: string | null } | null;
        picker: boolean;
        clear: boolean;
        onScreen: boolean;
      }>;
    };
    fallbacks: Array<{
      id: string;
      thumb: unknown;
      path: { text: string | null; title: string | null } | null;
      picker: boolean;
      clear: boolean;
    }>;
    empty: {
      thumb: unknown;
      path: unknown;
      picker: boolean;
      clear: boolean;
    } | null;
    scrolled: {
      thumbs: string[];
      maxInflight: number;
      belowFold: Array<{ id: string | null; thumb: { naturalWidth: number } | null; path: { text: string } | null } | undefined>;
      firstRow: { thumb: { src: string | null } | null } | undefined;
    } | null;
    cleared: {
      cell: {
        id: string | null;
        thumb: unknown;
        path: { text: string | null; title: string | null } | null;
        picker: boolean;
        clear: boolean;
      } | null;
      upsert: { id?: string; cells: Record<string, unknown> } | null;
      error: string | null;
    } | null;
    unexpectedBridgeCalls: string[];
    consoleErrors: string[];
  };
  fixtures: {
    rows: number;
    pictureRows: number;
    missingRow: string;
    pdfRow: string;
    emptyRow: string;
    throwsRow: string;
    belowFoldRows: string[];
    clearedRow: string;
  };
  screenshots: string[];
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/data-file-cell.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000, maxBuffer: 20 * 1024 * 1024 },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("database file cell (a stored attachment drawn, or its path)", () => {
  it("reads only our own attachment path, and refuses everything else before reading", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-file-cell-"));
    const claims: Record<string, unknown> = {};
    try {
      const created = await createVault(root, "File Cell");
      assert.equal(created.ok, true, created.ok ? "" : created.error);
      const domain = await unlockDomain(root, SLUG);
      assert.equal(domain.ok, true, domain.ok ? "" : domain.error);

      // A picture, stored exactly as the renderer stores one.
      const stored = await saveDatabaseFile(root, SLUG, {
        bytes: PNG_BYTES,
        mime: "image/png",
        name: "shot.png",
      });
      assert.equal(stored.ok, true, stored.ok ? "" : stored.error);
      assert.ok(stored.ok);
      const relPath = stored.value.relPath;

      // 1. The door serves it, with the mime its extension names.
      const read = await readDatabaseFile(root, SLUG, relPath);
      claims.stored = { relPath, ok: read.ok };
      assert.equal(read.ok, true, read.ok ? "" : read.error);
      assert.ok(read.ok);
      assert.equal(read.value.mime, "image/png");
      assert.deepEqual(
        Array.from(read.value.bytes),
        Array.from(PNG_BYTES),
        "the door returned bytes that are not the stored file",
      );

      // 2. A file the operator deleted says so, and names nothing else.
      //
      // The cell names an ASSET now, so what is deleted is that asset's bytes:
      // the index row stays (that is what lets the table draw it as missing
      // instead of dropping the file from the operator's record).
      assert.match(
        relPath,
        /^asset:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        "a database file cell does not name an asset",
      );
      const folder = relPath.slice("asset:".length);
      const asset = await getAsset(root, folder);
      assert.equal(asset.ok, true, asset.ok ? "" : asset.error);
      assert.ok(asset.ok);
      assert.ok(asset.value.relPath, "the stored picture is a link, not bytes");
      fs.rmSync(path.join(root, ...(asset.value.relPath as string).split("/")), { force: true });
      const gone = await readDatabaseFile(root, SLUG, relPath);
      claims.missing = gone.ok ? "ok" : gone.error;
      assert.equal(gone.ok, false, "a deleted picture was still served");
      assert.equal(
        gone.ok ? "" : gone.error,
        "That asset is missing from the vault.",
        "a missing file does not report itself as missing",
      );

      // 3. Anything that is not one of the picture types is refused by type,
      //    so the table draws a path instead of a broken image.
      // Real bytes, not a four-byte nod: the store decides a file's kind from its
      // leading bytes, so a fixture that is not actually a PDF is stored as
      // `application/octet-stream` and refused under that name. The point of this
      // step is the PDF refusal, so the fixture has to be one.
      const pdfBytes = Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n1 0 obj\n<<>>\nendobj\n", "latin1");
      const pdf = await saveDatabaseFile(root, SLUG, {
        bytes: new Uint8Array(pdfBytes),
        mime: "application/pdf",
        name: "statement.pdf",
      });
      assert.equal(pdf.ok, true, pdf.ok ? "" : pdf.error);
      assert.ok(pdf.ok);
      const refusedType = await readDatabaseFile(root, SLUG, pdf.value.relPath);
      claims.pdf = refusedType.ok ? "ok" : refusedType.error;
      assert.equal(refusedType.ok, false, "a PDF was turned into a blob URL");
      assert.match(refusedType.ok ? "" : refusedType.error, /Unsupported file type: application\/pdf/);

      // 4. A file outside the permitted directory, reachable only by traversal,
      //    must be refused by NAME before anything is opened.
      const outside = path.join(root, "outside.png");
      fs.writeFileSync(outside, Buffer.from(PNG_BYTES));
      const hostile = [
        { why: "a traversal out of the file directory", value: `domains/${SLUG}/data/files/${folder}/../../../outside.png` },
        { why: "a bare parent segment", value: `domains/${SLUG}/data/files/../../outside.png` },
        { why: "an absolute path", value: outside },
        { why: "another area's data directory", value: `domains/financial/data/files/${folder}/shot.png` },
        { why: "a document in the area instead of a file", value: `domains/${SLUG}/data/files/registry.json` },
        { why: "a picture in the image library", value: `images/files/${folder}.png` },
        { why: "an embedded parent segment", value: `domains/${SLUG}/data/files/${folder}/a..b.png` },
        { why: "a third segment", value: `domains/${SLUG}/data/files/${folder}/nested/shot.png` },
        { why: "not a string", value: 42 },
      ];
      claims.refused = [];
      for (const entry of hostile) {
        const answer = await readDatabaseFile(root, SLUG, entry.value as string);
        (claims.refused as unknown[]).push({ why: entry.why, value: entry.value, error: answer.ok ? "ok" : answer.error });
        assert.equal(answer.ok, false, `the door served ${entry.why}: ${String(entry.value)}`);
        const error = answer.ok ? "" : answer.error;
        assert.match(
          error,
          /Invalid database file path/,
          `${entry.why} was refused for the wrong reason: ${error}`,
        );
      }

      // 5. A symlinked leaf pointing outside the vault is refused, so a
      //    permitted-looking path cannot exfiltrate a file it does not own.
      const linkFolder = "99999999-0000-4000-8000-000000000000";
      const linkDir = path.join(root, "domains", SLUG, "data", "files", linkFolder);
      fs.mkdirSync(linkDir, { recursive: true });
      let symlinked = true;
      try {
        fs.symlinkSync(outside, path.join(linkDir, "leak.png"));
      } catch {
        symlinked = false;
      }
      if (symlinked) {
        const leak = await readDatabaseFile(
          root,
          SLUG,
          `domains/${SLUG}/data/files/${linkFolder}/leak.png`,
        );
        claims.symlink = leak.ok ? "ok" : leak.error;
        assert.equal(leak.ok, false, "a symlinked leaf was followed out of the vault");
      } else {
        claims.symlink = "skipped: this filesystem would not make a symlink";
      }

      // 6. A database `file` cell holds an asset back from deletion and names
      //    the row in its refusal; clearing that cell releases the asset.
      const photos = await createDatabase(root, SLUG, { name: "Photos" });
      assert.equal(photos.ok, true, photos.ok ? "" : photos.error);
      assert.ok(photos.ok);
      const titleCol = await addDatabaseColumn(root, SLUG, photos.value.id, {
        name: "Title",
        type: "text",
      });
      assert.equal(titleCol.ok, true, titleCol.ok ? "" : titleCol.error);
      assert.ok(titleCol.ok);
      const fileCol = await addDatabaseColumn(root, SLUG, photos.value.id, {
        name: "File",
        type: "file",
      });
      assert.equal(fileCol.ok, true, fileCol.ok ? "" : fileCol.error);
      assert.ok(fileCol.ok);
      const titleId = titleCol.value.columns.find((column) => column.name === "Title")!.id;
      const fileId = fileCol.value.columns.find((column) => column.name === "File")!.id;
      const kitchen = await saveAsset(root, {
        bytes: PNG_BYTES,
        name: "kitchen.png",
        areaSlugs: [SLUG],
      });
      assert.equal(kitchen.ok, true, kitchen.ok ? "" : kitchen.error);
      assert.ok(kitchen.ok);
      const row = await upsertRow(root, SLUG, photos.value.id, {
        id: "photo-1",
        cells: { [titleId]: "Kitchen", [fileId]: `asset:${kitchen.value.id}` },
      });
      assert.equal(row.ok, true, row.ok ? "" : row.error);
      const held = await deleteAsset(root, kitchen.value.id);
      claims.referenceRefusal = held.ok ? "ok" : held.error;
      assert.equal(held.ok, false, "an asset cited by a database file cell was deleted");
      assert.match(
        held.ok ? "" : held.error,
        /"Kitchen" row of the Photos database in Health \(File\)/,
        "the refusal did not name the row, database, area and column",
      );
      const cleared = await upsertRow(root, SLUG, photos.value.id, {
        id: "photo-1",
        cells: { [titleId]: "Kitchen" },
      });
      assert.equal(cleared.ok, true, cleared.ok ? "" : cleared.error);
      assert.ok(cleared.ok);
      assert.equal(cleared.value.cells[fileId], undefined, "clearing the cell left the file behind");
      const released = await deleteAsset(root, kitchen.value.id);
      claims.deleteAfterClear = released.ok ? released.value.id : released.error;
      assert.equal(released.ok, true, "the asset was still held after its file cell was cleared");

      // 7. `deleteAsset(..., { unlink: true })` clears citing database `file`
      //    cells (keeping the row's other cells intact) and removes the asset in
      //    one step.
      const meal = await saveAsset(root, {
        bytes: Buffer.concat([PNG_BYTES, Buffer.from("meal")]),
        name: "meal.png",
        areaSlugs: [SLUG],
      });
      assert.equal(meal.ok, true, meal.ok ? "" : meal.error);
      assert.ok(meal.ok);
      const mealRow = await upsertRow(root, SLUG, photos.value.id, {
        id: "photo-2",
        cells: { [titleId]: "Lunch", [fileId]: `asset:${meal.value.id}` },
      });
      assert.equal(mealRow.ok, true, mealRow.ok ? "" : mealRow.error);
      const heldMeal = await deleteAsset(root, meal.value.id);
      assert.equal(heldMeal.ok, false, "an asset cited by a file cell must refuse without unlink");
      const unlinkedMeal = await deleteAsset(root, meal.value.id, { unlink: true });
      claims.unlinkAndDelete = unlinkedMeal.ok ? unlinkedMeal.value : unlinkedMeal.error;
      assert.equal(
        unlinkedMeal.ok,
        true,
        unlinkedMeal.ok ? "" : `unlink and delete failed: ${unlinkedMeal.error}`,
      );
      assert.ok(unlinkedMeal.ok);
      assert.equal(unlinkedMeal.value.unlinked, 1, "expected 1 unlinked reference");
      const mealRowAfter = await listRows(root, SLUG, photos.value.id);
      assert.equal(mealRowAfter.ok, true, mealRowAfter.ok ? "" : mealRowAfter.error);
      assert.ok(mealRowAfter.ok);
      const keptLunch = mealRowAfter.value.find((entry) => entry.id === "photo-2");
      assert.ok(keptLunch, "unlinking the file cell must keep the database row");
      assert.equal(keptLunch.cells[titleId], "Lunch", "unlinking must keep other cells intact");
      assert.equal(keptLunch.cells[fileId], undefined, "unlinking must clear the file cell");
      const mealGone = await getAsset(root, meal.value.id);
      assert.equal(mealGone.ok, false, "the unlinked asset must be deleted from the store");

      fs.mkdirSync(path.dirname(ENGINE_REPORT), { recursive: true });
      fs.writeFileSync(
        ENGINE_REPORT,
        `${JSON.stringify({ pass: true, claims, generatedAt: new Date().toISOString() }, null, 2)}\n`,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("draws a thumbnail on the picture rows, the plain path on the rest, and reads only what is in view", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(DRIVER_REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(DRIVER_REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(DRIVER_REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    // The fixture the driver claims against.
    assert.equal(report.fixtures.rows, ROWS);
    assert.equal(report.fixtures.pictureRows, PICTURE_ROWS);
    assert.deepEqual(report.fixtures.belowFoldRows, BELOW_FOLD_ROWS);

    const top = report.checks.top;

    // 1. A picture row is a real picture, at the promised size.
    assert.equal(top.rows, ROWS, "the table did not draw every row");
    assert.equal(top.title, "Photos");
    assert.equal(top.error, null, "the page paints an error on arrival");
    const drawn = top.cells.filter((cell) => cell.thumb);
    assert.ok(drawn.length > 0, "no row drew a thumbnail — the cell still shows only its path");
    for (const cell of drawn) {
      assert.match(
        String(cell.thumb?.src ?? ""),
        /^blob:/,
        `${cell.id} draws its thumbnail from a non-blob source`,
      );
      assert.ok((cell.thumb?.naturalWidth ?? 0) > 0, `${cell.id} draws an image that decoded to nothing`);
      assert.equal(cell.thumb?.width, 64, `${cell.id} thumbnail width`);
      assert.equal(cell.thumb?.height, 64, `${cell.id} thumbnail height`);
      assert.equal(cell.thumb?.objectFit, "cover");
      assert.notEqual(cell.thumb?.radius, "0px", `${cell.id} thumbnail is not rounded`);
      assert.equal(cell.thumb?.alt, "", `${cell.id} thumbnail is not decorative`);
    }

    // 2. The rows with nothing to draw fall back to the path, silently.
    const expected = [
      { id: report.fixtures.missingRow, text: top.cells.find((c) => c.id === report.fixtures.missingRow)?.path?.text },
      { id: report.fixtures.pdfRow, text: top.cells.find((c) => c.id === report.fixtures.pdfRow)?.path?.text },
      { id: report.fixtures.throwsRow, text: top.cells.find((c) => c.id === report.fixtures.throwsRow)?.path?.text },
    ];
    for (const entry of expected) {
      assert.ok(entry.text, `${entry.id} lost its path`);
    }
    for (const fallback of report.checks.fallbacks) {
      assert.equal(fallback.thumb, null, `${fallback.id} drew a thumbnail it does not have`);
      assert.ok(fallback.path?.text, `${fallback.id} shows no path`);
      assert.equal(fallback.path?.title, fallback.path?.text, `${fallback.id} does not carry the full path`);
      assert.equal(fallback.picker, true, `${fallback.id} lost its upload picker`);
    }

    // 3. An empty cell stays the bare picker.
    assert.ok(report.checks.empty, "the empty cell is not in the table");
    assert.equal(report.checks.empty?.thumb, null);
    assert.equal(report.checks.empty?.path, null);
    assert.equal(report.checks.empty?.picker, true);
    assert.equal(report.checks.empty?.clear, false, "the empty cell drew a Remove file button");
    for (const cell of top.cells) {
      if (cell.path) {
        assert.equal(cell.clear, true, `${cell.id} holds a file but exposes no Remove file button`);
      } else {
        assert.equal(cell.clear, false, `${cell.id} has no file but drew Remove file`);
      }
    }

    // 4. Nothing was read that the operator could not see.
    // The fallback cells (a deleted file, a PDF) are read too; only the picture
    // rows count against the table's pictures.
    const fallbackReads = new Set(
      (report.checks.fallbacks ?? [])
        .map((fallback) => fallback.path?.text)
        .filter((text): text is string => Boolean(text)),
    );
    const openPictureReads = top.thumbs.filter((stored) => !fallbackReads.has(stored));
    assert.ok(
      openPictureReads.length < PICTURE_ROWS,
      `the page read ${openPictureReads.length} of ${PICTURE_ROWS} pictures on open — nothing was lazy`,
    );
    assert.equal(top.unexpectedCalls.length, 0, "the page called unmodelled bridge methods");
    assert.equal(new Set(top.thumbs).size, top.thumbs.length, "a stored path was read twice");

    // 5. The reads were bounded.
    assert.ok(top.maxInflight <= 4, `${top.maxInflight} reads were open at once`);
    assert.ok(top.maxInflight >= 2, "the reads never overlapped, so the cap was never exercised");

    // 6. Scrolling brought the below-fold rows in, and read them then.
    assert.ok(report.checks.scrolled, "the scrolling leg did not run");
    const scrolled = report.checks.scrolled;
    for (const cell of scrolled?.belowFold ?? []) {
      assert.ok(cell?.thumb, `${cell?.id} still draws no thumbnail after scrolling to it`);
    }
    assert.ok(
      scrolled?.thumbs.includes(String(scrolled?.belowFold[0]?.path?.text)),
      "the below-fold rows drew without ever being read",
    );
    assert.match(String(scrolled?.firstRow?.thumb?.src ?? ""), /^blob:/, "a thumbnail vanished after scrolling");
    assert.ok((scrolled?.thumbs.length ?? 0) > top.thumbs.length, "scrolling read nothing new");
    assert.ok((scrolled?.maxInflight ?? 0) <= 4, `${scrolled?.maxInflight} reads were open while scrolling`);

    // 7. Remove file clears the cell and keeps the other cells.
    const cleared = report.checks.cleared;
    assert.ok(cleared, "the Remove file leg did not run");
    assert.equal(cleared?.error, null);
    assert.ok(cleared?.cell, "row photo-2 vanished after Remove file");
    assert.equal(cleared?.cell?.thumb, null, "row photo-2 still drew its thumbnail after Remove file");
    assert.equal(cleared?.cell?.path, null, "row photo-2 still showed its path after Remove file");
    assert.equal(cleared?.cell?.picker, true, "row photo-2 lost its upload picker after Remove file");
    assert.equal(cleared?.cell?.clear, false, "row photo-2 still drew Remove file after clearing");
    assert.ok(cleared?.upsert, "Remove file sent no row write");
    assert.equal("shot" in (cleared?.upsert?.cells ?? {}), false, "Remove file left the file cell in the row");
    assert.equal(cleared?.upsert?.cells.title, "Shot 2", "Remove file dropped the row's other cells");

    // 8. Nothing unmodelled, nothing thrown.
    assert.deepEqual(report.checks.unexpectedBridgeCalls, []);
    assert.deepEqual(report.checks.consoleErrors, []);

    // The pictures are from this run and show the shipped screen.
    assert.ok(report.screenshots.length >= 2, "driver wrote too few screenshots");
    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(file), true, `driver wrote no screenshot ${file}`);
      assert.ok(
        fs.statSync(file).size > 20_000,
        `screenshot ${file} is only ${fs.statSync(file).size} bytes — probably a blank frame`,
      );
    }
    assert.ok(
      report.screenshots.some((file) => file.endsWith(`${path.sep}data-file-cell.png`)),
      "the run has no data-file-cell.png",
    );
    assert.ok(
      report.screenshots.some((file) => file.endsWith(`${path.sep}data-file-cell-cleared.png`)),
      "the run has no data-file-cell-cleared.png",
    );

    // The engine half of the proof ran too.
    assert.equal(fs.existsSync(ENGINE_REPORT), true, "the read door's own report is missing");
  });
});
