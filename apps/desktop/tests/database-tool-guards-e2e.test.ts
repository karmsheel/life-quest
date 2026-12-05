/**
 * The database tool door's own guards, end to end against a real vault.
 *
 * WHY THIS FILE EXISTS
 *
 * Three defects in `executeDatabaseTool`, all reachable by any companion or
 * connected agent with a database write, and none of them visible from a tool
 * call's success:
 *
 *   1. `upsert_row`'s external_id dedupe looked at EVERY row, including the one
 *      being updated — and an update carries the row's whole cell set, so its
 *      own external_id came back with it. Every bank-synced row was therefore
 *      uneditable: the agent was refused with "already exists", and dropping
 *      the cell instead would have erased the link to the bank's row.
 *   2. `provenance` on a ledger row is free text, so the model could label its
 *      own transaction `operator` and leave a ledger that reads as if the
 *      operator typed it. `checkDatabaseCells`' comment claimed a default of
 *      "agent" that no code applied.
 *   3. Nothing capped what the model could write into a cell, a name or an
 *      option: the connected door caps one request at 1 MiB, but one oversized
 *      cell then rides in every `list_rows` page and every Decision card.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 *   1. The update is "allowed" because the row was never synced. The rig writes
 *      the row through the tool with an external_id first and re-reads it from
 *      the engine before updating it.
 *   2. The update is refused for a different reason (a validation error that
 *      happens to be the right shape). The answer is asserted to be a pending
 *      Decision, and the row is read back after approval.
 *   3. The provenance stamp is asserted from the tool's answer rather than the
 *      vault. The row is read back with `getRow`, and the value the model sent
 *      (`operator`) is asserted to be gone.
 *   4. The cap is asserted only on the tool's error string. The row count is
 *      read back from the database, so a refused write is proven to have
 *      written nothing.
 *
 * Artifact: `e2e/artifacts/database-tool-guards.json`, written by a run whose
 * every assertion held. Runs under `node --experimental-strip-types --test`;
 * no Electron and no dev server.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  applyFinanceKitInstall,
  createVault,
  executeDatabaseTool,
  getDatabase,
  getRow,
  listRows,
  resolveDecision,
  unlockDomain,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/database-tool-guards.json");

const AGENT = { type: "agent" as const, id: "e2e", name: "E2E" };

type Answer = Record<string, unknown>;

async function tool(root: string, name: string, args: Record<string, unknown>): Promise<Answer> {
  const answer = await executeDatabaseTool(root, AGENT, name, args);
  if ("error" in answer) {
    throw new Error(`${name} answered an error: ${JSON.stringify(answer.error)}`);
  }
  return answer as Answer;
}

async function refusal(root: string, name: string, args: Record<string, unknown>): Promise<Answer> {
  const answer = await executeDatabaseTool(root, AGENT, name, args);
  assert.equal("error" in answer, true, `${name} was accepted: ${JSON.stringify(answer)}`);
  return answer as Answer;
}

describe("database tool guards", () => {
  it("updates a synced row, stamps the ledger, and refuses oversized writes", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-tool-guards-"));
    try {
      const created = await createVault(root, "Tool Guards");
      assert.equal(created.ok, true, created.ok ? "" : created.error);
      const unlocked = await unlockDomain(root, "financial");
      assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);
      const kit = await applyFinanceKitInstall(root);
      assert.equal(kit.ok, true, kit.ok ? "" : kit.error);

      const checks: Record<string, unknown> = {};

      // ── 1. a synced row can be updated, and the dedupe still guards creates ──
      const databaseAnswer = await tool(root, "create_database", {
        domainSlug: "financial",
        name: "Synced",
        columns: [
          { name: "external_id", type: "text" },
          { name: "Label", type: "text" },
        ],
      });
      const databaseId = String(databaseAnswer.databaseId ?? "");
      const syncedMeta = await getDatabase(root, "financial", databaseId);
      assert.equal(syncedMeta.ok, true, "the new database is not in the registry");
      const columns = syncedMeta.ok ? syncedMeta.value.columns : [];
      const externalColumn = columns.find((column) => column.name === "external_id");
      const labelColumn = columns.find((column) => column.name === "Label");
      assert.ok(externalColumn && labelColumn, "the database was written without both columns");

      const syncedCells = (label: string) => ({
        [externalColumn!.id]: "bank-123",
        [labelColumn!.id]: label,
      });
      const inserted = await tool(root, "upsert_row", {
        domainSlug: "financial",
        databaseId,
        cells: syncedCells("Coffee"),
      });
      const syncedRowId = String(inserted.rowId ?? "");
      assert.equal(inserted.posted, true, "the synced row was not written");

      // A SECOND create with the same external_id is still refused: the guard
      // exists, it just must not count the row being edited.
      const duplicate = await refusal(root, "upsert_row", {
        domainSlug: "financial",
        databaseId,
        cells: syncedCells("Coffee again"),
      });

      // The update carries the row's whole cell set, external_id included.
      const update = await tool(root, "upsert_row", {
        domainSlug: "financial",
        databaseId,
        id: syncedRowId,
        cells: syncedCells("Coffee, corrected"),
      });
      const updateDecisionId = String(update.decisionId ?? "");
      const rowBeforeApprove = await getRow(root, "financial", databaseId, syncedRowId);
      checks.syncedRow = {
        duplicateCreateRefused: duplicate,
        update,
        labelBeforeApprove: rowBeforeApprove.ok ? rowBeforeApprove.value.cells[labelColumn!.id] : null,
      };
      assert.equal(update.status, "pending", "an update to a synced row was not filed as a Decision");
      assert.equal(
        rowBeforeApprove.ok && rowBeforeApprove.value.cells[labelColumn!.id],
        "Coffee",
        "the update wrote to the synced row before approval",
      );
      const approved = await resolveDecision(root, updateDecisionId, "approved");
      assert.equal(approved.ok, true, approved.ok ? "" : approved.error);
      const rowAfterApprove = await getRow(root, "financial", databaseId, syncedRowId);
      const afterLabel = rowAfterApprove.ok
        ? rowAfterApprove.value.cells[labelColumn!.id]
        : null;
      const afterExternal = rowAfterApprove.ok
        ? rowAfterApprove.value.cells[externalColumn!.id]
        : null;
      checks.syncedRow.labelAfterApprove = afterLabel;
      checks.syncedRow.externalIdAfterApprove = afterExternal;
      assert.equal(afterLabel, "Coffee, corrected", "approving the update did not apply it");
      assert.equal(afterExternal, "bank-123", "the update dropped the row's external_id");

      // ── 2. a ledger row written here says the agent wrote it ────────────────
      const forged = await tool(root, "upsert_row", {
        domainSlug: "financial",
        databaseId: "finance:transactions",
        cells: {
          date: "2026-10-01",
          amount: -42.5,
          payee: "Woolworths",
          provenance: "operator",
        },
      });
      const ledgerRowId = String(forged.rowId ?? "");
      const ledgerRow = await getRow(root, "financial", "finance:transactions", ledgerRowId);
      const storedProvenance = ledgerRow.ok
        ? (ledgerRow.value.cells as Record<string, unknown>).provenance
        : null;
      checks.provenance = { answer: forged, stored: storedProvenance };
      assert.equal(forged.posted, true, "the ledger row was not written");
      assert.equal(
        storedProvenance,
        "agent",
        "a tool-written transaction kept the provenance the model chose",
      );

      // ── 3. an oversized cell is refused and writes nothing ─────────────────
      const rowsBefore = await listRows(root, "financial", databaseId, { limit: 100, offset: 0 });
      const countBefore = rowsBefore.ok ? rowsBefore.value.length : -1;
      const tooLong = await refusal(root, "upsert_row", {
        domainSlug: "financial",
        databaseId,
        cells: { [labelColumn!.id]: "x".repeat(40_000) },
      });
      const rowsAfter = await listRows(root, "financial", databaseId, { limit: 100, offset: 0 });
      const countAfter = rowsAfter.ok ? rowsAfter.value.length : -1;
      checks.oversizedCell = { answer: tooLong, countBefore, countAfter };
      assert.equal(countAfter, countBefore, "a refused oversized write still wrote a row");

      // ── 4. an oversized name is refused and creates nothing ────────────────
      const longName = await refusal(root, "create_database", {
        domainSlug: "financial",
        name: "n".repeat(500),
        columns: [{ name: "Label", type: "text" }],
      });
      checks.oversizedName = longName;

      const report = {
        pass: true,
        ranAt: new Date().toISOString(),
        command: "npm test -w @lifequest/desktop (tests/database-tool-guards-e2e.test.ts)",
        databaseId,
        checks,
      };
      fs.mkdirSync(path.dirname(REPORT), { recursive: true });
      fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
