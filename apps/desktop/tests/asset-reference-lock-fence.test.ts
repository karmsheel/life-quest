/**
 * Asset deletion must still see citations held by a LOCKED or ARCHIVED area,
 * and a companion reading a shared library note must not be handed a locked
 * area's tag.
 *
 * Ways this can fail (written before the assertions, per AGENTS.md):
 *  1. a locked area's database `file` cell is skipped by the deletion check, so
 *     an asset shared with a live area is deleted and the locked row dangles;
 *  2. `{ unlink: true }` clears live references before discovering a locked
 *     citation, leaving a partial unlink behind;
 *  3. a locked area's vision board picture block is not scanned;
 *  4. a locked area's doctrine document mention is not scanned;
 *  5. unlocking the area does not restore the normal check + unlink path;
 *  6. `get_document` / `list_documents` return a shared note's locked area slug;
 *  7. filtering the companion view drops the locked tag from the stored note
 *     (libraryUpdate/UI editing would then strip it on the next save).
 *
 * Artifact: `e2e/artifacts/asset-reference-lock-fence.json`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  USER_ACTOR,
  addDatabaseColumn,
  closeVaultCache,
  createDatabase,
  createDomain,
  createVault,
  deleteAsset,
  executeDocumentTool,
  getAsset,
  getAssetBoard,
  libraryCreate,
  libraryGet,
  saveAsset,
  saveAssetBoard,
  saveDocument,
  unlockDomain,
  upsertRow,
  vaultPaths,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/asset-reference-lock-fence.json");
const AGENT = { type: "agent" as const, id: "e2e", name: "E2E" };

const PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
);

type ScenarioResult = {
  name: string;
  pass: boolean;
  error: string | null;
  [detail: string]: unknown;
};

const roots: string[] = [];
const results: ScenarioResult[] = [];

async function freshVault(label: string): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-asset-fence-"));
  roots.push(root);
  const created = await createVault(root, `Asset fence ${label}`);
  assert.equal(created.ok, true, created.ok ? "" : created.error);
  for (const slug of ["home", "work"]) {
    const made = await createDomain(root, { name: slug, slug });
    assert.equal(made.ok, true, made.ok ? "" : made.error);
  }
  return root;
}

async function sharedImage(root: string): Promise<string> {
  const saved = await saveAsset(root, {
    bytes: PNG,
    name: "photo.png",
    areaSlugs: ["home", "work"],
  });
  assert.equal(saved.ok, true, saved.ok ? "" : saved.error);
  return saved.ok ? saved.value.id : "";
}

function lockArea(root: string, slug: string): void {
  const metaPath = path.join(root, "domains", slug, "domain.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>;
  meta.unlockedAt = null;
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
}

function assetBytesPresent(root: string, id: string): boolean {
  const filed = path.join(root, "assets", "files", id);
  return fs.existsSync(filed);
}

async function addCitedDatabaseRow(
  root: string,
  slug: string,
  assetId: string,
): Promise<{ databaseId: string; rowId: string; columnId: string }> {
  const db = await createDatabase(root, slug, { name: "Docs" });
  assert.equal(db.ok, true, db.ok ? "" : db.error);
  const databaseId = db.ok ? db.value.id : "";
  const col = await addDatabaseColumn(root, slug, databaseId, {
    name: "Attachment",
    type: "file",
  });
  assert.equal(col.ok, true, col.ok ? "" : col.error);
  const column = col.ok ? col.value.columns.find((c) => c.type === "file") : undefined;
  assert.ok(column, "the file column was not created");
  const row = await upsertRow(root, slug, databaseId, {
    cells: { [column!.id]: `asset:${assetId}` },
  });
  assert.equal(row.ok, true, row.ok ? "" : row.error);
  return { databaseId, rowId: row.ok ? row.value.id : "", columnId: column!.id };
}

async function scenario(
  name: string,
  run: () => Promise<Record<string, unknown>>,
): Promise<void> {
  try {
    const detail = await run();
    results.push({ name, pass: true, error: null, ...detail });
  } catch (e) {
    results.push({
      name,
      pass: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

describe("asset deletion sees locked-area citations and library reads hide locked tags", () => {
  it("refuses deletion, unlinks, and companion reads while an area is locked", async () => {
    try {
      await scenario("a locked area's database file cell still blocks deletion", async () => {
        const root = await freshVault("db-cell");
        const id = await sharedImage(root);
        await addCitedDatabaseRow(root, "work", id);
        lockArea(root, "work");
        const deleted = await deleteAsset(root, id);
        assert.equal(deleted.ok, false, "delete succeeded while a locked area cited the asset");
        assert.match(!deleted.ok ? deleted.error : "", /still used by/i);
        assert.equal(assetBytesPresent(root, id), true, "the bytes were removed");
        return { error: !deleted.ok ? deleted.error : null };
      });

      await scenario("unlink refuses a locked citation before clearing live references", async () => {
        const root = await freshVault("unlink-preflight");
        const id = await sharedImage(root);
        await addCitedDatabaseRow(root, "work", id);
        const board = await saveAssetBoard(root, {
          blocks: [{ id: "home-photo", kind: "image", imageId: id, caption: "" }],
          domainSlug: "home",
        });
        assert.equal(board.ok, true, board.ok ? "" : board.error);
        lockArea(root, "work");
        const deleted = await deleteAsset(root, id, { unlink: true });
        assert.equal(deleted.ok, false, "unlink deleted while a locked area cited the asset");
        assert.match(!deleted.ok ? deleted.error : "", /locked or archived area/);
        const homeBoard = await getAssetBoard(root, "home");
        assert.equal(homeBoard.ok, true, homeBoard.ok ? "" : homeBoard.error);
        assert.equal(
          homeBoard.ok && homeBoard.value.blocks.some((b) => b.kind === "image"),
          true,
          "the live area's board block was cleared before the refusal",
        );
        assert.equal(assetBytesPresent(root, id), true);
        return { error: !deleted.ok ? deleted.error : null };
      });

      await scenario("a locked area's vision board picture blocks deletion", async () => {
        const root = await freshVault("board");
        const id = await sharedImage(root);
        const board = await saveAssetBoard(root, {
          blocks: [{ id: "work-photo", kind: "image", imageId: id, caption: "" }],
          domainSlug: "work",
        });
        assert.equal(board.ok, true, board.ok ? "" : board.error);
        lockArea(root, "work");
        const deleted = await deleteAsset(root, id);
        assert.equal(deleted.ok, false, "a locked board citation did not block deletion");
        assert.match(!deleted.ok ? deleted.error : "", /vision board/);
        assert.equal(assetBytesPresent(root, id), true);
        return { error: !deleted.ok ? deleted.error : null };
      });

      await scenario("a locked area's doctrine document blocks deletion", async () => {
        const root = await freshVault("doctrine");
        const id = await sharedImage(root);
        const doc = await saveDocument(
          root,
          "work",
          "why",
          `![](asset:${id})\n`,
          "Why",
          USER_ACTOR,
        );
        assert.equal(doc.ok, true, doc.ok ? "" : doc.error);
        lockArea(root, "work");
        const deleted = await deleteAsset(root, id);
        assert.equal(deleted.ok, false, "a locked doctrine citation did not block deletion");
        assert.match(!deleted.ok ? deleted.error : "", /work why document/);
        assert.equal(assetBytesPresent(root, id), true);
        return { error: !deleted.ok ? deleted.error : null };
      });

      await scenario("unlocking the area restores unlink + delete", async () => {
        const root = await freshVault("unlock");
        const id = await sharedImage(root);
        await addCitedDatabaseRow(root, "work", id);
        lockArea(root, "work");
        const blocked = await deleteAsset(root, id, { unlink: true });
        assert.equal(blocked.ok, false);
        const unlocked = await unlockDomain(root, "work");
        assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);
        const deleted = await deleteAsset(root, id, { unlink: true });
        assert.equal(deleted.ok, true, deleted.ok ? "" : deleted.error);
        assert.equal(assetBytesPresent(root, id), false, "the bytes were left behind");
        return { unlinked: deleted.ok ? deleted.value.unlinked : null };
      });

      await scenario("companion reads drop a locked area's tag; the stored note keeps it", async () => {
        const root = await freshVault("library");
        const created = await libraryCreate(
          root,
          { title: "Shared note", bodyMarkdown: "body\n", domainSlugs: ["home", "work"] },
          USER_ACTOR,
        );
        assert.equal(created.ok, true, created.ok ? "" : created.error);
        const id = created.ok ? created.value.id : "";
        lockArea(root, "work");
        const got = await executeDocumentTool(root, AGENT, "get_document", { id });
        assert.deepEqual((got as { domainSlugs?: unknown }).domainSlugs, ["home"]);
        const listed = await executeDocumentTool(root, AGENT, "list_documents", {});
        const record = (listed as { records?: Array<{ id?: string; domainSlugs?: unknown }> })
          .records?.find((entry) => entry.id === id);
        assert.deepEqual(record?.domainSlugs, ["home"]);
        const stored = await libraryGet(root, id);
        assert.equal(stored.ok, true, stored.ok ? "" : stored.error);
        assert.deepEqual(stored.ok ? stored.value.domainSlugs : null, ["home", "work"]);
        return {
          companionGet: (got as { domainSlugs?: unknown }).domainSlugs,
          stored: stored.ok ? stored.value.domainSlugs : null,
        };
      });

      const report = {
        pass: results.every((result) => result.pass),
        ranAt: new Date().toISOString(),
        command:
          "cd apps/desktop && node --experimental-strip-types --test tests/asset-reference-lock-fence.test.ts",
        surface:
          "packages/vault-core/src/assets.ts assetReference/unlinkAssetReferences + document-tools.ts asLibraryRecord",
        scenarios: results,
        totals: {
          scenarios: results.length,
          passed: results.filter((result) => result.pass).length,
          failed: results.filter((result) => !result.pass).length,
        },
      };
      fs.mkdirSync(path.dirname(REPORT), { recursive: true });
      fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);

      const written = JSON.parse(fs.readFileSync(REPORT, "utf8")) as typeof report;
      assert.equal(
        written.pass,
        true,
        `scenario failures:\n${written.scenarios
          .filter((result) => !result.pass)
          .map((result) => `  - ${result.name}: ${result.error}`)
          .join("\n")}`,
      );
      assert.equal(written.scenarios.length, 6);
      assert.equal(written.totals.failed, 0);
    } finally {
      for (const root of roots) {
        try {
          closeVaultCache(root);
        } catch {
          // best effort
        }
        try {
          fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } catch {
          // Windows keeps a SQLite handle sometimes; the artifact above is the proof.
        }
      }
    }
  });
});
