/**
 * A books.json restore must never empty a database it does not cover.
 *
 * THE RULE: `restoreDomainBooks` replaces the whole book — it backs up and then
 * rebuilds `domain.sqlite` from the rows in `books.json`. A database that is
 * live, in `registry.json`, and holds rows but is missing from the file kept its
 * registry entry and came back EMPTY, with nothing in the answer or the Life log
 * to say so. A books.json is a vault file, so that could be a stale export, a
 * partial hand-edit, or a file that arrived with a synced vault.
 *
 * So the guard is scoped to exactly that loss: a database with rows that the
 * file does not mention stops the restore while the vault is still untouched.
 * An empty database missing from the file is allowed, because nothing is lost,
 * and a complete export still restores in one step — the round trip this path
 * exists for.
 *
 * Every call below is the real engine against a real temp vault: no Electron
 * and no dev server. Runs under `node --experimental-strip-types --test
 * tests/books-restore-guard-e2e.test.ts`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  createVault,
  executeDatabaseTool,
  exportDomainBooks,
  getDatabase,
  listRows,
  restoreDomainBooks,
  unlockDomain,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/books-restore-guard.json");

const AGENT = { type: "agent" as const, id: "e2e", name: "E2E" };

async function tool(
  root: string,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const answer = await executeDatabaseTool(root, AGENT, name, args);
  if ("error" in answer) {
    throw new Error(`${name} answered an error: ${JSON.stringify(answer.error)}`);
  }
  return answer as Record<string, unknown>;
}

async function rowCount(root: string, databaseId: string): Promise<number> {
  const listed = await listRows(root, "financial", databaseId, { limit: 100, offset: 0 });
  assert.equal(listed.ok, true, listed.ok ? "" : listed.error);
  return listed.ok ? listed.value.length : -1;
}

describe("books restore", () => {
  it("refuses a file that would empty a database it does not name", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-books-guard-"));
    try {
      const created = await createVault(root, "Books Guard");
      assert.equal(created.ok, true, created.ok ? "" : created.error);
      const unlocked = await unlockDomain(root, "financial");
      assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);

      const bottles = await tool(root, "create_database", {
        domainSlug: "financial",
        name: "Bottles",
        columns: [
          { name: "Bottle", type: "text" },
          { name: "Volume", type: "number" },
        ],
      });
      const bottlesId = String(bottles.databaseId ?? "");
      const bottlesMeta = await getDatabase(root, "financial", bottlesId);
      assert.equal(bottlesMeta.ok, true, "the new database is not in the registry");
      const bottleColumnId = bottlesMeta.ok
        ? bottlesMeta.value.columns.find((column) => column.name === "Bottle")?.id
        : undefined;
      assert.ok(bottleColumnId, "the database was written without its Bottle column");
      await tool(root, "upsert_row", {
        domainSlug: "financial",
        databaseId: bottlesId,
        cells: { [bottleColumnId]: "Kleintjie" },
      });

      // ── 1. an export covers what is live, so it restores ──────────────────
      const first = await exportDomainBooks(root, "financial");
      assert.equal(first.ok, true, first.ok ? "" : first.error);
      const roundTrip = await restoreDomainBooks(root, "financial", { confirm: true });
      assert.equal(roundTrip.ok, true, roundTrip.ok ? "" : roundTrip.error);
      assert.equal(await rowCount(root, bottlesId), 1, "the round trip lost a row");

      // ── 2. a database written after the export is not in the file ─────────
      const corks = await tool(root, "create_database", {
        domainSlug: "financial",
        name: "Corks",
        columns: [{ name: "Cork", type: "text" }],
      });
      const corksId = String(corks.databaseId ?? "");
      const corksMeta = await getDatabase(root, "financial", corksId);
      assert.equal(corksMeta.ok, true, "the second database is not in the registry");
      const corkColumnId = corksMeta.ok
        ? corksMeta.value.columns.find((column) => column.name === "Cork")?.id
        : undefined;
      assert.ok(corkColumnId, "the database was written without its Cork column");
      await tool(root, "upsert_row", {
        domainSlug: "financial",
        databaseId: corksId,
        cells: { [corkColumnId]: "Natural" },
      });

      const refused = await restoreDomainBooks(root, "financial", { confirm: true });
      assert.equal(refused.ok, false, "a restore that empties a database was allowed");
      const message = refused.ok ? "" : refused.error;
      assert.match(message, /Corks/, `the refusal does not name the database: ${message}`);
      assert.match(message, /1 row\b/, `the refusal does not say how many rows: ${message}`);
      // The vault is untouched: both databases still hold their rows.
      assert.equal(await rowCount(root, bottlesId), 1, "the refused restore wrote anyway");
      assert.equal(await rowCount(root, corksId), 1, "the refused restore emptied Corks");

      // ── 3. a fresh export covers both and restores in one step ────────────
      const second = await exportDomainBooks(root, "financial");
      assert.equal(second.ok, true, second.ok ? "" : second.error);
      const applied = await restoreDomainBooks(root, "financial", { confirm: true });
      assert.equal(applied.ok, true, applied.ok ? "" : applied.error);
      assert.equal(await rowCount(root, bottlesId), 1, "the complete restore lost a Bottles row");
      assert.equal(await rowCount(root, corksId), 1, "the complete restore lost a Corks row");

      fs.mkdirSync(path.dirname(REPORT), { recursive: true });
      fs.writeFileSync(
        REPORT,
        JSON.stringify(
          {
            refused: message,
            afterRefusal: {
              bottlesRows: await rowCount(root, bottlesId),
              corksRows: await rowCount(root, corksId),
            },
            restored: applied.ok ? applied.value : null,
          },
          null,
          2,
        ) + "\n",
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
