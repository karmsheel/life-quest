import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  FINANCE_DB_IDS,
  applyFinanceKitInstall,
  createVault,
  executeCaptureTool,
  executeDatabaseTool,
  getRow,
  listDecisions,
  listRows,
  resolveDecision,
  unlockDomain,
  upsertRow,
} from "@lifequest/vault-core";
import type { Actor, DatabaseRow, Result } from "@lifequest/vault-core";

/**
 * Two capture rules that the tool door used to get wrong.
 *
 * 1. The capture thread was a plain map keyed by whatever `threadId` the caller
 *    sent, defaulting to "companion" — the same key the operator's own chat
 *    writes, because the companion's actor id is "companion" and the app passes
 *    no thread id. A connected agent with Write + Financial could therefore
 *    `undo_capture` the operator's last transaction (a hard delete, no Decision)
 *    or `correct_capture` it in place. This file calls the real tool with a
 *    hire's actor and asserts the operator's row survives.
 *
 * 2. An approved `delete_row` ignored the row's staleness stamp, so a row edited
 *    after the card was filed was deleted anyway — the one decision path that
 *    skipped the guard every other data change applies.
 *
 * Every claim is read back off the vault with `getRow` / `listRows` /
 * `listDecisions`, not from the tool's own reply.
 */

const TODAY = "2026-10-01";
const COMPANION: Actor = { type: "agent", id: "companion", name: "Hermes" };
const HIRE_A: Actor = { type: "agent", id: "hire-alpha", name: "Hire Alpha" };
const HIRE_B: Actor = { type: "agent", id: "hire-beta", name: "Hire Beta" };

type ToolReply = Record<string, unknown> & {
  error?: { code?: string; message?: string };
};

function unwrap<T>(res: Result<T>, what: string): T {
  if (!res.ok) throw new Error(`${what} failed: ${res.error}`);
  return res.value;
}

async function makeVault(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-capture-scope-"));
  unwrap(await createVault(root, "Capture scope"), "createVault");
  unwrap(await unlockDomain(root, "financial"), "unlockDomain(financial)");
  unwrap(await applyFinanceKitInstall(root), "applyFinanceKitInstall");
  unwrap(
    await upsertRow(root, "financial", FINANCE_DB_IDS.accounts, {
      id: "account-capitec",
      cells: {
        name: "Capitec",
        type: "checking",
        currency: "ZAR",
        opening_balance: 0,
        opening_as_of: "2026-09-01",
      },
    }),
    "seed Capitec account",
  );
  return root;
}

async function captureTool(
  root: string,
  actor: Actor,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  return (await executeCaptureTool(root, actor, name, args)) as ToolReply;
}

async function capture(root: string, actor: Actor, text: string): Promise<string> {
  const reply = await captureTool(root, actor, "capture_transaction", { text, today: TODAY });
  if (reply.error) {
    throw new Error(`capture failed: ${reply.error.code ?? "ERROR"} ${reply.error.message ?? ""}`);
  }
  assert.equal(reply.posted, true, `capture did not post: ${JSON.stringify(reply)}`);
  return String(reply.rowId);
}

async function captureRows(root: string): Promise<DatabaseRow[]> {
  return unwrap(
    await listRows(root, "financial", FINANCE_DB_IDS.manualCaptures),
    "listRows(manualCaptures)",
  );
}

async function transactionRows(root: string): Promise<DatabaseRow[]> {
  return unwrap(
    await listRows(root, "financial", FINANCE_DB_IDS.transactions),
    "listRows(transactions)",
  );
}

describe("capture thread scope", () => {
  it("keeps a hire's undo and correction away from the operator's capture", async () => {
    const root = await makeVault();

    const operatorRow = await capture(
      root,
      COMPANION,
      "9/28/26 spent on petrol at Engen R450 from Capitec",
    );
    const hireRow = await capture(
      root,
      HIRE_A,
      "9/29/26 spent on meat at Woolworths R120 from Capitec",
    );
    assert.notEqual(operatorRow, hireRow, "the two captures landed on one row");

    // The attack: a hire that never captured names the operator's thread.
    const hostileUndo = await captureTool(root, HIRE_B, "undo_capture", {
      threadId: "companion",
    });
    assert.equal(
      hostileUndo.error?.message,
      "Nothing to undo",
      `a hire's undo on the operator's thread answered ${JSON.stringify(hostileUndo)}`,
    );
    const hostileCorrect = await captureTool(root, HIRE_B, "correct_capture", {
      text: "9/28/26 spent on petrol at Engen R1 from Capitec",
      threadId: "companion",
      today: TODAY,
    });
    assert.equal(
      hostileCorrect.error?.message,
      "Nothing to undo",
      `a hire's correction on the operator's thread answered ${JSON.stringify(hostileCorrect)}`,
    );

    const afterHostile = await captureRows(root);
    assert.deepEqual(
      afterHostile.map((row) => row.id).sort(),
      [operatorRow, hireRow].sort(),
      "the operator's or the hire's row was touched by another actor's undo/correct",
    );
    const operatorAmount = afterHostile.find((row) => row.id === operatorRow)?.cells.amount;
    assert.equal(operatorAmount, -450, `the operator's amount is ${operatorAmount}`);
    assert.deepEqual(await transactionRows(root), [], "capture_transaction wrote to finance:transactions");

    // The companion's own undo still reaches its own row, and only that one.
    const operatorUndo = await captureTool(root, COMPANION, "undo_capture", {});
    assert.equal(operatorUndo.error, undefined, `the companion's undo failed: ${JSON.stringify(operatorUndo)}`);
    const afterOperatorUndo = await captureRows(root);
    assert.deepEqual(
      afterOperatorUndo.map((row) => row.id),
      [hireRow],
      "the companion's undo did not remove exactly its own row",
    );

    // And the hire's undo reaches its own capture.
    const hireUndo = await captureTool(root, HIRE_A, "undo_capture", {});
    assert.equal(hireUndo.error, undefined, `the hire's own undo failed: ${JSON.stringify(hireUndo)}`);
    assert.deepEqual(await captureRows(root), [], "the hire's undo left a row behind");
  });

  it("refuses an approved delete when the row changed after it was proposed", async () => {
    const root = await makeVault();
    const rowId = await capture(root, COMPANION, "9/28/26 spent on petrol at Engen R450 from Capitec");

    const proposed = (await executeDatabaseTool(root, COMPANION, "delete_row", {
      domainSlug: "financial",
      databaseId: FINANCE_DB_IDS.manualCaptures,
      id: rowId,
    })) as ToolReply;
    assert.equal(proposed.status, "pending", `delete_row did not file a Decision: ${JSON.stringify(proposed)}`);
    const decisionId = String(proposed.decisionId);

    // An edit that lands while the card sits in the inbox.
    const before = unwrap(await getRow(root, "financial", FINANCE_DB_IDS.manualCaptures, rowId), "getRow");
    await new Promise((resolve) => setTimeout(resolve, 25));
    unwrap(
      await upsertRow(root, "financial", FINANCE_DB_IDS.manualCaptures, {
        id: rowId,
        cells: { ...before.cells, description: "edited after the card was filed" },
      }),
      "edit the row",
    );

    const approved = await resolveDecision(root, decisionId, "approved");
    assert.equal(approved.ok, false, "a stale delete was applied");
    assert.match(
      approved.ok ? "" : approved.error,
      /Row changed since this was proposed/,
      `the refusal did not name the staleness: ${approved.ok ? "ok" : approved.error}`,
    );

    const afterRefusal = await getRow(root, "financial", FINANCE_DB_IDS.manualCaptures, rowId);
    assert.equal(afterRefusal.ok, true, "the stale delete removed the row anyway");
    assert.equal(
      afterRefusal.ok ? afterRefusal.value.cells.description : null,
      "edited after the card was filed",
      "the edit made after the proposal is not on disk",
    );

    const recorded = unwrap(await listDecisions(root), "listDecisions").find(
      (decision) => decision.id === decisionId,
    );
    assert.equal(recorded?.status, "rejected", `the stale delete is ${recorded?.status}`);
    assert.match(recorded?.reason ?? "", /Row changed since this was proposed/);

    // The control: a delete proposed against the row as it stands still applies.
    const second = (await executeDatabaseTool(root, COMPANION, "delete_row", {
      domainSlug: "financial",
      databaseId: FINANCE_DB_IDS.manualCaptures,
      id: rowId,
    })) as ToolReply;
    const secondApproved = await resolveDecision(root, String(second.decisionId), "approved");
    assert.equal(secondApproved.ok, true, secondApproved.ok ? "" : secondApproved.error);
    assert.equal(
      (await getRow(root, "financial", FINANCE_DB_IDS.manualCaptures, rowId)).ok,
      false,
      "an up-to-date delete did not remove the row",
    );
  });
});
