import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  createDatabase,
  createDecision,
  createDomain,
  createVault,
  ingestFile,
  introduceConnectedAgent,
  listDecisions,
  markConnectedAgent,
  readDecision,
  rejectIngestRows,
  resolveDecision,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "@lifequest/vault-core";

/**
 * The transition guards, end to end, against a real vault.
 *
 * Four of the fixes in this slice are guards: a move the code used to allow is
 * now refused, or a state file that used to be coerced into a legal value is now
 * reported unreadable. A guard is only worth anything if (a) it refuses the
 * illegal move, (b) it still allows every move the operator can really make, and
 * (c) it fails closed rather than open. This rig checks all three per guard.
 *
 * ── How this could fail (written before the assertions) ─────────────────────
 *
 *  1. THE GUARD IS ON THE WRONG PATH. `markConnectedAgent` could refuse the
 *     move in a branch that is never reached, or the pairing Decision could set
 *     the roster directly. The rig drives the engine entry points, then reads
 *     the roster back from disk.
 *  2. THE GUARD REFUSES TOO MUCH. Approving a pending pairing, revoking an
 *     active one and rejecting a pending one must all still work — the operator
 *     can do each today, and a guard that breaks them is a regression, not a fix.
 *  3. AN UNKNOWN DECISION STATUS IS STILL READ AS PENDING. The corruption is
 *     written into a Decision file the app itself produced, so the read path is
 *     the real one; `listDecisions` must drop that file (and keep the others)
 *     rather than show it as answerable.
 *  4. THE INGEST FIXTURE IS NOT THE REAL SCHEMA. The tables are created by
 *     `ingestFile` itself; the rows are then written into those tables, so the
 *     guard is exercised against the schema the engine ships. The control row
 *     (a proposed one) must still be rejectable through the same call.
 *  5. A TERMINAL ROW MOVES ANYWAY. The accepted row's status is read back after
 *     the refused call, so a guard that answers an error and writes regardless
 *     cannot pass.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/state-guards.json");

describe("state transition guards e2e", () => {
  it("refuses the impossible moves and keeps the operator's moves", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-state-guards-"));
    const root = path.join(workDir, "vault");
    const checks: Record<string, unknown> = {};

    const created = await createVault(root, "State Guard Rig");
    assert.equal(created.ok, true, created.ok ? "" : created.error);

    // ── 1. connected agents: a pairing is answered, then it is final ───────
    const introduced = await introduceConnectedAgent(root, {
      name: "Guard Rig Agent",
      fingerprint: "0123456789ab",
      door: "local",
    });
    assert.equal(introduced.ok, true, introduced.ok ? "" : introduced.error);
    const agentId = introduced.ok ? introduced.value.agent.id : "";
    assert.equal(introduced.ok ? introduced.value.agent.status : null, "pending");

    const prematureRevoke = await markConnectedAgent(root, agentId, "revoked");
    assert.equal(prematureRevoke.ok, false, "a pending pairing was revoked before it was approved");
    assert.match(
      prematureRevoke.ok ? "" : prematureRevoke.error,
      /cannot move from pending to revoked/,
      "the refusal did not name the move",
    );

    const approved = await markConnectedAgent(root, agentId, "active");
    assert.equal(approved.ok, true, approved.ok ? "" : approved.error);
    const revoked = await markConnectedAgent(root, agentId, "revoked");
    assert.equal(revoked.ok, true, revoked.ok ? "" : revoked.error);
    const revived = await markConnectedAgent(root, agentId, "active");
    assert.equal(revived.ok, false, "a revoked pairing was reactivated");

    // The roster on disk still says revoked, so the refusal also wrote nothing.
    const rosterPath = vaultPaths(root).connectedAgentsJson;
    const roster = JSON.parse(fs.readFileSync(rosterPath, "utf8")) as {
      agents: Array<{ id: string; status: string }>;
    };
    assert.equal(
      roster.agents.find((row) => row.id === agentId)?.status,
      "revoked",
      "the refused revival rewrote the roster anyway",
    );
    checks.connectedAgent = {
      id: agentId,
      statusPath: ["pending", "active", "revoked"],
      prematureRevoke: prematureRevoke.ok ? null : prematureRevoke.error,
      revived: revived.ok ? null : revived.error,
    };

    // ── 2. a Decision with an unknown status is unreadable, not pending ────
    const first = await createDecision(root, {
      target: { type: "goal" },
      proposedTitle: "A proposal the guard rig answers",
      proposedBodyMarkdown: "",
      actor: { type: "user" },
    });
    const second = await createDecision(root, {
      target: { type: "goal" },
      proposedTitle: "A proposal the guard rig corrupts",
      proposedBodyMarkdown: "",
      actor: { type: "user" },
    });
    assert.equal(first.ok, true, first.ok ? "" : first.error);
    assert.equal(second.ok, true, second.ok ? "" : second.error);
    const healthyId = first.ok ? first.value.id : "";
    const corruptId = second.ok ? second.value.id : "";

    // Answer the healthy one, so the rig also proves a resolved Decision is
    // still readable and still refuses a second answer.
    const answered = await resolveDecision(root, healthyId, "rejected");
    assert.equal(answered.ok, true, answered.ok ? "" : answered.error);
    const answeredTwice = await resolveDecision(root, healthyId, "approved");
    assert.equal(answeredTwice.ok, false, "a resolved Decision was answered twice");

    // Rewrite the other file's status the way a hand edit, a merge conflict or
    // an older build would: a value that is not one of the three.
    const corruptPath = path.join(root, ".lifequest/decisions", `${corruptId}.json`);
    const corrupt = JSON.parse(fs.readFileSync(corruptPath, "utf8")) as Record<string, unknown>;
    corrupt.status = "superseded";
    fs.writeFileSync(corruptPath, `${JSON.stringify(corrupt, null, 2)}\n`);

    const listed = await listDecisions(root);
    assert.equal(listed.ok, true, listed.ok ? "" : listed.error);
    const ids = (listed.ok ? listed.value : []).map((decision) => decision.id);
    assert.equal(ids.includes(healthyId), true, "the healthy Decision fell out of the inbox");
    assert.equal(ids.includes(corruptId), false, "a Decision with an unknown status was read back");

    const direct = await readDecision(root, corruptId);
    assert.equal(direct.ok, false, "the unknown status was coerced into a readable Decision");
    assert.match(
      direct.ok ? "" : direct.error,
      /unknown status: "superseded"/,
      "the unreadable status was not named",
    );
    const stillAnswered = await resolveDecision(root, healthyId, "approved");
    assert.equal(stillAnswered.ok, false, "a resolved Decision was re-opened by the corrupt sibling");
    checks.decision = {
      healthy: healthyId,
      corrupt: corruptId,
      listed: ids.length,
      read: direct.ok ? null : direct.error,
    };

    // ── 3. an accepted ingest row cannot be rejected ───────────────────────
    const domain = await createDomain(root, { name: "Guard Rig Area" });
    assert.equal(domain.ok, true, domain.ok ? "" : domain.error);
    const slug = domain.ok ? domain.value.slug : "";

    const database = await createDatabase(root, slug, { name: "Guard Rig Ledger" });
    assert.equal(database.ok, true, database.ok ? "" : database.error);
    const databaseId = database.ok ? database.value.id : "";

    // Creates the ingest tables through the engine's own path; the file is
    // parsed far enough to know it needs a mapping, which is fine — the tables
    // are what this fixture needs.
    const ingested = await ingestFile(root, slug, {
      databaseId,
      bytes: new TextEncoder().encode("name,amount\nCoffee,4\n"),
      mime: "text/csv",
      name: "guards.csv",
      actor: { type: "user" },
    });
    assert.equal(ingested.ok, true, ingested.ok ? "" : ingested.error);

    const sqlitePath = unsafeAdminDomainPaths(root, slug).sqlite;
    const now = new Date().toISOString();
    const acceptedBatch = "batch-accepted";
    const proposedBatch = "batch-proposed";
    const db = new DatabaseSync(sqlitePath);
    try {
      const insertBatch = db.prepare(
        `INSERT INTO ingest_batches (id, database_id, mapping_id, file_id, file_rel_path, source_kind, fingerprint, status, created_at)
         VALUES (?, ?, NULL, ?, ?, 'csv', ?, ?, ?)`,
      );
      insertBatch.run(acceptedBatch, databaseId, "file-a", "guards-a.csv", "fp-a", "accepted", now);
      insertBatch.run(proposedBatch, databaseId, "file-b", "guards-b.csv", "fp-b", "staged", now);

      const insertRow = db.prepare(
        `INSERT INTO ingest_rows (id, batch_id, cells, source_cells, external_id, provenance, duplicate, status, created_at, updated_at)
         VALUES (?, ?, '{}', '{}', NULL, 'rig', 0, ?, ?, ?)`,
      );
      insertRow.run("row-accepted", acceptedBatch, "accepted", now, now);
      insertRow.run("row-proposed", proposedBatch, "proposed", now, now);
    } finally {
      db.close();
    }

    // The accepted row is refused…
    const refused = await rejectIngestRows(root, slug, acceptedBatch, ["row-accepted"]);
    assert.equal(refused.ok, true, refused.ok ? "" : refused.error);
    assert.equal(
      refused.ok ? refused.value.rejected : -1,
      0,
      "an accepted row was rejected after its data was already posted",
    );
    // …and the proposed row in the control batch is still answerable.
    const control = await rejectIngestRows(root, slug, proposedBatch, ["row-proposed"]);
    assert.equal(control.ok, true, control.ok ? "" : control.error);
    assert.equal(control.ok ? control.value.rejected : -1, 1, "a proposed row could not be rejected");

    const after = new DatabaseSync(sqlitePath);
    try {
      const statusOf = (batchId: string, rowId: string): { status: string; batch: string } => {
        const row = after
          .prepare("SELECT status FROM ingest_rows WHERE id = ? AND batch_id = ?")
          .get(rowId, batchId) as { status: string } | undefined;
        const batch = after
          .prepare("SELECT status FROM ingest_batches WHERE id = ?")
          .get(batchId) as { status: string } | undefined;
        return { status: row?.status ?? "", batch: batch?.status ?? "" };
      };
      const acceptedAfter = statusOf(acceptedBatch, "row-accepted");
      const proposedAfter = statusOf(proposedBatch, "row-proposed");
      assert.deepEqual(
        acceptedAfter,
        { status: "accepted", batch: "accepted" },
        "the refused call changed the accepted row or its batch anyway",
      );
      assert.deepEqual(
        proposedAfter,
        { status: "rejected", batch: "rejected" },
        "the control row or its batch did not take the rejection",
      );
      checks.ingest = { acceptedAfter, proposedAfter, refused: refused.ok ? refused.value : null };
    } finally {
      after.close();
    }

    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    fs.writeFileSync(
      ARTIFACT,
      `${JSON.stringify({ pass: true, checks, generatedAt: new Date().toISOString() }, null, 2)}\n`,
    );
    assert.equal(fs.existsSync(ARTIFACT), true);
  });
});
