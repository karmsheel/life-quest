import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createDecision,
  createVault,
  libraryCreate,
  libraryDelete,
  libraryGet,
  listDecisions,
  readLog,
  readPhoneStudio,
  resolveDecision,
  unlockDomain,
  vaultPaths,
} from "@lifequest/vault-core";
import { executeTool } from "../electron/map-tools.ts";

/**
 * Security fences on Decisions, pinned by reading the engine:
 *
 * 1. A locked/archived area is invisible to the phone and to a paired agent.
 *    A pending Decision may name that area, and its card carries the proposed
 *    body of a document the operator hid. `readPhoneStudio` and the connected
 *    `list_decisions` tool must drop it, while a live-area Decision stays.
 * 2. Approving a Decision against a library note that was deleted after the
 *    proposal was filed must not resurrect it. The create branch is only for a
 *    note the vault has never held; a tombstoned file is terminal, stays on
 *    disk byte-identical, and `libraryCreate` refuses an existing id.
 */

const AGENT = { type: "agent" as const, id: "e2e", name: "E2E" };

function freshRoot(label: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `lq-decision-fence-${label}-`));
}

async function freshVault(label: string, areas: string[] = []): Promise<string> {
  const root = freshRoot(label);
  const created = await createVault(root, `Decision fence ${label}`);
  assert.equal(created.ok, true, created.ok ? "" : created.error);
  for (const area of areas) {
    const unlocked = await unlockDomain(root, area);
    assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);
  }
  return root;
}

function lockArea(root: string, slug: string): void {
  const metaPath = path.join(root, "domains", slug, "domain.json");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
    unlockedAt: string | null;
  };
  meta.unlockedAt = null;
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
}

async function fileNewNoteDecision(
  root: string,
  noteId: string,
  title: string,
  body: string,
  domainSlugs: string[],
): Promise<string> {
  const filed = await createDecision(root, {
    target: { type: "library", id: noteId },
    proposedTitle: title,
    proposedBodyMarkdown: body,
    domainSlugs,
    actor: AGENT,
  });
  assert.equal(filed.ok, true, filed.ok ? "" : filed.error);
  return filed.ok ? filed.value.id : "";
}

describe("a locked area hides its pending Decisions from the phone and a paired agent", () => {
  it("drops a Decision whose area locked after it was filed, keeps a live one", async () => {
    const root = await freshVault("phone", ["financial"]);
    const lockedDecisionId = await fileNewNoteDecision(
      root,
      "locked-proposal",
      "Locked proposal",
      "LOCKED-AREA-BODY\n",
      ["financial"],
    );
    const liveDecisionId = await fileNewNoteDecision(
      root,
      "live-proposal",
      "Live proposal",
      "LIVE-AREA-BODY\n",
      ["life"],
    );

    const before = await readPhoneStudio(root);
    assert.equal(
      before.decisions.some((row) => row.id === lockedDecisionId),
      true,
      "the Decision is missing from the phone while its area is live",
    );

    lockArea(root, "financial");

    const studio = await readPhoneStudio(root);
    assert.equal(
      studio.decisions.some((row) => row.id === lockedDecisionId),
      false,
      "a locked area's pending Decision leaked to the phone",
    );
    assert.equal(
      studio.decisions.some((row) => row.id === liveDecisionId),
      true,
      "a live area's pending Decision vanished from the phone",
    );
    assert.equal(
      JSON.stringify(studio).includes("LOCKED-AREA-BODY"),
      false,
      "the locked Decision's proposed body reached the phone payload",
    );

    const grant = {
      agentId: "qa-e2e",
      name: "QA E2E agent",
      access: "read" as const,
      domainSlugs: ["financial", "life"],
      schedule: false,
    };
    const listed = (await executeTool(
      root,
      null,
      "list_decisions",
      {},
      AGENT,
      grant,
    )) as { decisions?: Array<{ id: string }>; error?: unknown };
    assert.ok(Array.isArray(listed.decisions), JSON.stringify(listed));
    const ids = new Set(listed.decisions!.map((row) => row.id));
    assert.equal(
      ids.has(lockedDecisionId),
      false,
      "a locked area's Decision leaked through connected list_decisions",
    );
    assert.equal(ids.has(liveDecisionId), true);
  });
});

describe("approving a library Decision never resurrects a deleted note", () => {
  it("fails terminally, leaves the tombstone untouched, and still creates a missing note", async () => {
    const root = await freshVault("lib", ["business"]);
    const created = await libraryCreate(
      root,
      { title: "Doomed", bodyMarkdown: "Original.\n", domainSlugs: ["business"] },
      AGENT,
    );
    assert.equal(created.ok, true, created.ok ? "" : created.error);
    const id = created.ok ? created.value.id : "";

    const filed = await createDecision(root, {
      target: { type: "library", id },
      proposedTitle: "Edited",
      proposedBodyMarkdown: "Edited body.\n",
      actor: AGENT,
    });
    assert.equal(filed.ok, true, filed.ok ? "" : filed.error);
    const decisionId = filed.ok ? filed.value.id : "";

    const deleted = await libraryDelete(root, id);
    assert.equal(deleted.ok, true, deleted.ok ? "" : deleted.error);
    const notePath = vaultPaths(root).libraryDocumentMd(id);
    const tombstone = fs.readFileSync(notePath, "utf8");
    const logBefore = await readLog(root);
    assert.equal(logBefore.ok, true, logBefore.ok ? "" : logBefore.error);
    const createdLogsBefore = (logBefore.ok ? logBefore.value : []).filter(
      (event) => event.type === "document.created",
    ).length;

    const resolved = await resolveDecision(root, decisionId, "approved");
    assert.equal(resolved.ok, false, "approving a deleted note's Decision succeeded");
    assert.match(
      resolved.ok ? "" : resolved.error,
      /deleted after this proposal/i,
    );
    assert.equal(fs.readFileSync(notePath, "utf8"), tombstone, "the tombstone was rewritten");
    assert.equal((await libraryGet(root, id)).ok, false, "the deleted note reads as live");

    const listed = await listDecisions(root);
    assert.equal(listed.ok, true, listed.ok ? "" : listed.error);
    const record = listed.ok ? listed.value.find((row) => row.id === decisionId) : undefined;
    assert.equal(record?.status, "rejected");
    assert.match(record?.reason ?? "", /deleted after this proposal/i);

    const logAfter = await readLog(root);
    assert.equal(logAfter.ok, true, logAfter.ok ? "" : logAfter.error);
    const createdLogsAfter = (logAfter.ok ? logAfter.value : []).filter(
      (event) => event.type === "document.created",
    ).length;
    assert.equal(createdLogsAfter, createdLogsBefore, "approval logged a new document.created");

    const overwrite = await libraryCreate(
      root,
      { id, title: "Overwrite", bodyMarkdown: "Nope.\n", domainSlugs: ["business"] },
      AGENT,
    );
    assert.equal(overwrite.ok, false, "libraryCreate overwrote an existing note id");

    // The create branch still works for a note that never existed.
    const freshDecision = await fileNewNoteDecision(
      root,
      "fresh-note",
      "Fresh note",
      "Fresh body.\n",
      ["business"],
    );
    const freshResolved = await resolveDecision(root, freshDecision, "approved");
    assert.equal(freshResolved.ok, true, freshResolved.ok ? "" : freshResolved.error);
    const fresh = await libraryGet(root, "fresh-note");
    assert.equal(fresh.ok, true, fresh.ok ? "" : fresh.error);
    assert.equal(fresh.ok ? fresh.value.bodyMarkdown : "", "Fresh body.\n");
  });
});
