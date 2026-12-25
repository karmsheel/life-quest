import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  acceptIngestRows,
  applyFinanceKitInstall,
  createVault,
  editIngestRow,
  getRow,
  ingestFile,
  ingestFingerprint,
  listIngestBatches,
  listIngestRows,
  readLog,
  rejectIngestRows,
  unlockDomain,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "@lifequest/vault-core";
import type { Actor, Result } from "@lifequest/vault-core";

/**
 * What an accept leaves behind: who did it, where the row came from, and what
 * happens when one staged row is bad.
 *
 * WHY THIS FILE EXISTS
 *
 * `acceptIngestRows` is the one write path in the app that stages bytes and then
 * posts them later, so it is the one place where three things can quietly go
 * wrong at once:
 *
 *   1. The life log says "Accepted N rows" and names nobody. Every other writer
 *      is attributed — the tool door stamps `agent`, capture stamps
 *      `chat:<threadId>`, the adapter pull stamps `<kind>:<bindingId>` — so the
 *      single line that explains what landed in the operator's ledger was the
 *      one line with an empty actor chip.
 *   2. An imported row writes no `provenance`, while the adapter pull writes one
 *      for every row it brings in. A statement import therefore looks exactly
 *      like rows the operator typed by hand.
 *   3. One row the write funnel refuses returned early, AFTER the rows before it
 *      had been written and marked accepted. The operator was told the accept
 *      failed while half the batch sat in the ledger; accepting again posted the
 *      rest and hit the external_id dedupe on the first half, or duplicated
 *      them where the database has no external_id.
 *
 * The bad row is put FIRST in the file, so the old code posted nothing and
 * answered "failed" while this run must post the row behind it. Every claim is
 * read back off the vault — `getRow`, `listIngestRows`, `listIngestBatches`,
 * `readLog` — not from the reply alone.
 *
 * It runs under `npm test` (`node --experimental-strip-types --test`) with no
 * Electron: every path under test belongs to vault-core. The repeatable
 * artifact is `e2e/artifacts/ingest-accept-audit.json`, written only by a run
 * whose every assertion held.
 */

const OPERATOR: Actor = { type: "user" };
const ARTIFACT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "e2e", "artifacts");

function unwrap<T>(res: Result<T>, what: string): T {
  if (!res.ok) throw new Error(`${what} failed: ${res.error}`);
  return res.value;
}

const MAPPING_ID = "mapping-ingest-audit";
const SOURCE_COLUMNS = ["Date", "Description", "Amount"];

/**
 * A vault with the finance kit installed and one `finance:transactions` mapping
 * seeded straight into the vault, so no Decision is filed for it.
 */
async function seedFinancialVault(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-ingest-audit-"));
  unwrap(await createVault(root, "Ingest audit"), "createVault");
  unwrap(await unlockDomain(root, "financial"), "unlockDomain(financial)");
  unwrap(await applyFinanceKitInstall(root), "applyFinanceKitInstall");
  const now = new Date().toISOString();
  const mapping = {
    id: MAPPING_ID,
    databaseId: "finance:transactions",
    fingerprint: ingestFingerprint(SOURCE_COLUMNS),
    sourceKind: "csv",
    columns: [
      { source: "Date", columnId: "date" },
      { source: "Description", columnId: "payee" },
      { source: "Amount", columnId: "amount" },
    ],
    createdAt: now,
    updatedAt: now,
  };
  fs.mkdirSync(unsafeAdminDomainPaths(root, "financial").mappingsDir, { recursive: true });
  fs.writeFileSync(unsafeAdminDomainPaths(root, "financial").mapping(MAPPING_ID), `${JSON.stringify(mapping, null, 2)}\n`);
  return root;
}

async function stageCsv(root: string, csv: string) {
  const ingested = unwrap(
    await ingestFile(root, "financial", {
      databaseId: "finance:transactions",
      bytes: Buffer.from(csv, "utf8"),
      mime: "text/csv",
      name: "capitec-statement.csv",
      actor: OPERATOR,
    }),
    "ingestFile",
  );
  if (ingested.kind !== "staged") {
    throw new Error(`the seeded mapping was not used; ingest answered '${ingested.kind}'`);
  }
  const batch = unwrap(await listIngestBatches(root, "financial"), "listIngestBatches").find(
    (b) => b.id === ingested.batch.id,
  );
  if (!batch) throw new Error("the batch the ingest reported is not in the vault");
  return batch;
}

describe("acceptIngestRows: attribution, provenance, and a failing row", () => {
  it("names the operator, stamps where the row came from, and posts past a bad row", async () => {
    const root = await seedFinancialVault();

    // The refused row is first on purpose: it is the row the write funnel turns
    // away (a dd/mm/yyyy date from a statement export, which owns no column it
    // can be typed into), and it used to take the good row behind it down too.
    const csv = [
      "Date,Description,Amount",
      "06/11/2026,Duplicate charge,-12",
      "2026-11-07,Petrol at Engen,-450",
      "",
    ].join("\n");
    const batch = await stageCsv(root, csv);

    const staged = unwrap(
      await listIngestRows(root, "financial", batch.id),
      "listIngestRows",
    );
    assert.equal(staged.length, 2, `staging produced ${staged.length} rows`);
    const badRow = staged[0]!;
    const goodRow = staged[1]!;
    assert.equal(badRow.cells.date, "06/11/2026", "the fixture's first row is not the dd/mm/yyyy one");

    // ── 1 & 3: accept all, as the operator ────────────────────────────────
    const accepted = unwrap(
      await acceptIngestRows(root, "financial", batch.id, undefined, OPERATOR),
      "acceptIngestRows",
    );
    assert.equal(accepted.accepted, 1, `the accept posted ${accepted.accepted} rows, not 1`);
    assert.equal(accepted.failed.length, 1, `${accepted.failed.length} rows were reported failed`);
    assert.equal(
      accepted.failed[0]!.rowId,
      badRow.id,
      "the failure does not name the row the funnel refused",
    );
    assert.match(
      accepted.failed[0]!.error,
      /expects YYYY-MM-DD/,
      `the failure reason is ${JSON.stringify(accepted.failed[0]!.error)}`,
    );

    // The good row behind it is in the ledger, and the refused one is still
    // proposed so it can be fixed and tried again.
    assert.equal(accepted.postedIds.length, 1, "one posted id was reported");
    const posted = unwrap(await getRow(root, "financial", "finance:transactions", accepted.postedIds[0]!), "getRow");
    assert.equal(posted.cells.amount, -450, `the posted row stored amount ${JSON.stringify(posted.cells.amount)}`);
    const afterFirst = unwrap(await listIngestRows(root, "financial", batch.id), "listIngestRows");
    const stillProposed = afterFirst.filter((r) => r.status === "proposed");
    assert.deepEqual(
      stillProposed.map((r) => r.id),
      [badRow.id],
      `the rows still proposed are ${JSON.stringify(stillProposed.map((r) => r.id))}`,
    );
    const batchAfterFirst = unwrap(await listIngestBatches(root, "financial"), "listIngestBatches").find(
      (b) => b.id === batch.id,
    );
    assert.equal(batchAfterFirst?.status, "staged", `the batch is ${batchAfterFirst?.status}, not staged`);

    // ── 2: the posted row says where it came from ─────────────────────────
    assert.equal(
      posted.cells.provenance,
      `csv:${batch.fileId}`,
      `the imported row's provenance is ${JSON.stringify(posted.cells.provenance)}, not the batch's file`,
    );

    // ── the life-log line names the operator ──────────────────────────────
    const events = unwrap(await readLog(root), "readLog").filter((e) => e.type === "ingest.accepted");
    assert.equal(events.length, 1, `${events.length} ingest.accepted events were appended`);
    const [event] = events;
    assert.equal(event!.actor?.type, "user", `the accept was attributed to ${JSON.stringify(event!.actor)}`);
    assert.equal(
      (event!.payload as Record<string, unknown> | null)?.failed,
      1,
      `the event payload says ${JSON.stringify(event!.payload)}`,
    );

    // ── the refused row can be fixed and accepted, and the batch closes ────
    unwrap(
      await editIngestRow(root, "financial", batch.id, badRow.id, { date: "2026-11-06" }),
      "editIngestRow",
    );
    const retried = unwrap(
      await acceptIngestRows(root, "financial", batch.id, [badRow.id], OPERATOR),
      "acceptIngestRows(retry)",
    );
    assert.equal(retried.accepted, 1, `the retry posted ${retried.accepted} rows`);
    assert.equal(retried.failed.length, 0, "the retry reported a failure");
    const repaired = unwrap(await getRow(root, "financial", "finance:transactions", retried.postedIds[0]!), "getRow");
    assert.equal(repaired.cells.date, "2026-11-06", `the repaired row stored date ${JSON.stringify(repaired.cells.date)}`);
    assert.equal(repaired.cells.amount, -12, `the repaired row lost its amount: ${JSON.stringify(repaired.cells.amount)}`);
    assert.equal(
      repaired.cells.provenance,
      `csv:${batch.fileId}`,
      "the repaired row lost its provenance stamp",
    );
    const batchAfterRetry = unwrap(await listIngestBatches(root, "financial"), "listIngestBatches").find(
      (b) => b.id === batch.id,
    );
    assert.equal(batchAfterRetry?.status, "accepted", `the finished batch is ${batchAfterRetry?.status}, not accepted`);

    // Every claim above held: leave the artifact behind.
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(ARTIFACT_DIR, "ingest-accept-audit.json"),
      `${JSON.stringify(
        {
          vault: root,
          batch: { id: batch.id, fileId: batch.fileId, sourceKind: batch.sourceKind },
          firstAccept: {
            accepted: accepted.accepted,
            postedIds: accepted.postedIds,
            failed: accepted.failed,
            stillProposed: stillProposed.map((r) => r.id),
            batchStatus: batchAfterFirst?.status,
          },
          postedRow: { cells: posted.cells },
          logEvent: { type: event!.type, summary: event!.summary, actor: event!.actor, payload: event!.payload },
          retry: { accepted: retried.accepted, cells: repaired.cells, batchStatus: batchAfterRetry?.status },
        },
        null,
        2,
      )}\n`,
    );
  });

  it("records a rejection in the life log, attributed to the operator", async () => {
    const root = await seedFinancialVault();
    const batch = await stageCsv(root, ["Date,Description,Amount", "2026-11-08,Coffee,-38", ""].join("\n"));
    const staged = unwrap(await listIngestRows(root, "financial", batch.id), "listIngestRows");
    assert.equal(staged.length, 1, `staging produced ${staged.length} rows`);
    assert.equal(staged[0]!.status, "proposed");

    const rejected = unwrap(
      await rejectIngestRows(root, "financial", batch.id, undefined, OPERATOR),
      "rejectIngestRows",
    );
    assert.equal(rejected.rejected, 1, `the reject discarded ${rejected.rejected} rows`);

    // Rejecting is a write that throws staged rows away; the log owes it a line.
    const events = unwrap(await readLog(root), "readLog");
    const rejection = events.filter((e) => e.type === "ingest.rejected");
    assert.equal(rejection.length, 1, `${rejection.length} ingest.rejected events were appended`);
    assert.equal(
      rejection[0]!.actor?.type,
      "user",
      `the rejection was attributed to ${JSON.stringify(rejection[0]!.actor)}`,
    );
    assert.equal(
      (rejection[0]!.payload as Record<string, unknown> | null)?.count,
      1,
      `the event payload says ${JSON.stringify(rejection[0]!.payload)}`,
    );
    assert.equal(
      events.filter((e) => e.type === "ingest.accepted").length,
      0,
      "a rejected batch appended an accept line",
    );

    const afterReject = unwrap(await listIngestRows(root, "financial", batch.id), "listIngestRows");
    assert.deepEqual(
      afterReject.map((r) => r.status),
      ["rejected"],
      `the rows are ${JSON.stringify(afterReject.map((r) => r.status))} after the reject`,
    );
    const batchAfter = unwrap(await listIngestBatches(root, "financial"), "listIngestBatches").find(
      (b) => b.id === batch.id,
    );
    assert.equal(batchAfter?.status, "rejected", `the batch is ${batchAfter?.status}, not rejected`);
  });
});
