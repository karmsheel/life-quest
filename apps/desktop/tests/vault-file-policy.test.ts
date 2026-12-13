/**
 * The vault's active-content policy, at both doors that store a generic file.
 *
 * The security page says an attachment of an active-content type is "refused,
 * not renamed or stripped". Before this rig, that sentence was only true for a
 * file whose *declared* MIME was one of the active types — and the renderer's
 * MIME is the OS's guess from the extension, so `.js` arrived as `text/plain`
 * and `.bat`, `.cmd`, `.ps1`, `.vbs`, `.hta`, `.lnk`, `.reg`, `.sh` arrived as
 * `text/plain` or as nothing at all. The name is what the file keeps, and what
 * the OS opens by, so the extension is checked too.
 *
 * Both writers are driven here against a real vault on disk:
 *
 *   - the composer's attachment store (`storeAttachment`), and
 *   - a database `file` cell (`saveDatabaseFile`).
 *
 * The assertions run on the same JSON this run writes to
 * `e2e/artifacts/vault-file-policy.json`, so the artifact is the evidence.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/vault-file-policy.test.ts`; no Electron and no dev server.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  activeContentRefusal,
  createVault,
  isActiveContentName,
  parseAssetRef,
  saveDatabaseFile,
  unlockDomain,
} from "@lifequest/vault-core";
import { storeAttachment } from "../electron/attachment-store.ts";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/vault-file-policy.json");

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\n% e2e fixture\n"));

type Check = Record<string, unknown>;

/**
 * The real file a writer's reference names.
 *
 * Both writers now answer with the asset store's `asset:<id>`; a vault written
 * before the store still holds a plain path. The assertions below are about the
 * bytes on disk, so this resolves either shape to the file they name.
 */
function storedFile(root: string, relPath: string): string {
  const id = parseAssetRef(relPath);
  if (!id) return path.join(root, ...relPath.split("/"));
  const index = JSON.parse(
    fs.readFileSync(path.join(root, "assets", "index.json"), "utf8"),
  ) as { assets: Array<{ id: string; relPath: string | null }> };
  const asset = index.assets.find((entry) => entry.id === id);
  assert.ok(asset?.relPath, `asset ${id} is in the store's index`);
  return path.join(root, ...asset!.relPath!.split("/"));
}

describe("vault file policy", () => {
  it("refuses active content by name at both writers and stores ordinary files", async () => {
    const checks: Check = {};
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-file-policy-"));
    try {
      const created = await createVault(root, "File Policy");
      assert.equal(created.ok, true, created.ok ? "" : created.error);
      const unlocked = await unlockDomain(root, "financial");
      assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);

      // ── 1. the extension table ────────────────────────────────────────────
      const table: Array<[string, boolean]> = [
        ["payload.js", true],
        ["PAYLOAD.JS", true],
        ["payload.js.", true],
        ["setup.exe", true],
        ["drop.bat", true],
        ["notes.ps1", true],
        ["page.htm", true],
        ["drawing.svg", true],
        ["run.sh", true],
        ["link.lnk", true],
        ["statement.pdf", false],
        ["voice memo.m4a", false],
        ["photo.PNG", false],
        ["notes.html.txt", false],
        ["archive.tar.gz", false],
        ["no-extension", false],
      ];
      const refusedNames: string[] = [];
      const allowedNames: string[] = [];
      for (const [name, expected] of table) {
        assert.equal(isActiveContentName(name), expected, `isActiveContentName(${name})`);
        (expected ? refusedNames : allowedNames).push(name);
      }
      checks.extensionTable = { refused: refusedNames, allowed: allowedNames };

      // ── 2. the composer's attachment store ────────────────────────────────
      // The declared MIME is what the renderer would send on Windows: `text/plain`
      // for a `.js`, empty for a `.bat`. Both used to be stored.
      const jsStored = await storeAttachment(root, {
        bytes: new Uint8Array(Buffer.from("console.log('hi')\n")),
        mime: "text/plain",
        name: "payload.js",
      });
      assert.equal(jsStored.ok, false, "a .js attachment was stored");
      assert.equal(
        jsStored.ok ? "" : jsStored.error,
        activeContentRefusal("payload.js"),
        "the .js refusal names the extension",
      );

      const batStored = await storeAttachment(root, {
        bytes: new Uint8Array(Buffer.from("@echo off\ncalc\n")),
        mime: "",
        name: "drop.bat",
      });
      assert.equal(batStored.ok, false, "a .bat attachment was stored");

      const pngStored = await storeAttachment(root, {
        bytes: PNG,
        mime: "image/png",
        name: "photo.png",
      });
      assert.equal(pngStored.ok, true, pngStored.ok ? "" : pngStored.error);
      const pngPath = pngStored.ok ? storedFile(root, pngStored.value.relPath) : "";
      assert.equal(fs.existsSync(pngPath), true, "the stored picture is on disk");

      const pdfStored = await storeAttachment(root, {
        bytes: PDF,
        mime: "application/pdf",
        name: "statement.pdf",
      });
      assert.equal(pdfStored.ok, true, pdfStored.ok ? "" : pdfStored.error);
      const pdfPath = pdfStored.ok ? storedFile(root, pdfStored.value.relPath) : "";
      assert.deepEqual(
        new Uint8Array(fs.readFileSync(pdfPath)),
        PDF,
        "the stored file is the operator's bytes",
      );

      checks.attachmentStore = {
        refused: [
          { name: "payload.js", mime: "text/plain", error: jsStored.ok ? null : jsStored.error },
          { name: "drop.bat", mime: "", error: batStored.ok ? null : batStored.error },
        ],
        stored: [
          { name: "photo.png", path: pngStored.ok ? pngStored.value.relPath : null },
          { name: "statement.pdf", path: pdfStored.ok ? pdfStored.value.relPath : null },
        ],
      };

      // ── 3. a database file cell ───────────────────────────────────────────
      const cellRefused = await saveDatabaseFile(root, "financial", {
        bytes: new Uint8Array(Buffer.from("alert(1)\n")),
        mime: "text/plain",
        name: "invoice.js",
      });
      assert.equal(cellRefused.ok, false, "a .js database file was stored");
      assert.equal(
        cellRefused.ok ? "" : cellRefused.error,
        activeContentRefusal("invoice.js"),
        "the database refusal names the extension",
      );
      const filesDir = path.join(root, "domains", "financial", "data", "files");
      assert.equal(fs.existsSync(filesDir), false, "a refused save created a file directory");

      const cellStored = await saveDatabaseFile(root, "financial", {
        bytes: PDF,
        mime: "application/pdf",
        name: "invoice.pdf",
      });
      assert.equal(cellStored.ok, true, cellStored.ok ? "" : cellStored.error);
      const cellPath = cellStored.ok
        ? storedFile(root, cellStored.value.relPath)
        : "";
      assert.deepEqual(
        new Uint8Array(fs.readFileSync(cellPath)),
        PDF,
        "the database file is the operator's bytes",
      );

      checks.databaseFileCell = {
        refused: { name: "invoice.js", error: cellRefused.ok ? null : cellRefused.error },
        stored: { name: "invoice.pdf", path: cellStored.ok ? cellStored.value.relPath : null },
      };

      // ── 4. a harmless name with an active declared type is still refused ──
      const mimeRefused = await storeAttachment(root, {
        bytes: new Uint8Array(Buffer.from("<html></html>")),
        mime: "text/html",
        name: "notes.txt",
      });
      assert.equal(mimeRefused.ok, false, "the declared-type refusal stopped working");
      checks.declaredTypeStillRefused = !mimeRefused.ok;

      fs.mkdirSync(path.dirname(REPORT), { recursive: true });
      fs.writeFileSync(
        REPORT,
        `${JSON.stringify({ ranAt: new Date().toISOString(), checks }, null, 2)}\n`,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
