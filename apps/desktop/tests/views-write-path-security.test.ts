import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createDatabase,
  createDecision,
  createVault,
  listViews,
  resolveDecision,
  saveView,
  setPinBoardLocked,
  unlockDomain,
  USER_ACTOR,
  unsafeAdminDomainPaths,
  vaultPaths,
  type Actor,
  type Result,
} from "@lifequest/vault-core";

/**
 * The views write path treats an on-disk view name as untrusted content.
 *
 * Failure modes this file pins down:
 * 1. `listViews` must not read a leaf whose name `assertSafeSegment` refuses
 *    (`a..b.json`); the path builder is what fences the name and the symlink.
 * 2. `listViews` must not follow a symlinked leaf out of the vault. This half
 *    only runs where the OS lets the fixture create a file symlink; on Windows
 *    without developer mode it is reported as a diagnostic, not a pass.
 * 3. An approved view Decision proposed by an agent must be logged with that
 *    agent as the writer, exactly like the unlocked `save_view` path.
 */

function must<T>(res: Result<T>): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-views-fence-"));
  must(await createVault(root, "T"));
  must(await unlockDomain(root, "financial"));
  const dbId = must(await createDatabase(root, "financial", { name: "Cards" })).id;
  return { root, dbId };
}

function viewFile(id: string, dbId: string, title: string) {
  return JSON.stringify(
    {
      schemaVersion: 1,
      id,
      title,
      databaseId: dbId,
      presentation: "metric",
      measure: "count",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    null,
    2,
  ) + "\n";
}

describe("views: an on-disk name is fenced", () => {
  it("skips a view file whose name is not a safe path segment", async () => {
    const { root, dbId } = await setup();
    const kept = must(
      await saveView(root, "financial", {
        title: "Kept card",
        databaseId: dbId,
        presentation: "metric",
        measure: "count",
      }),
    );

    const viewsDir = unsafeAdminDomainPaths(root, "financial").viewsDir;
    fs.mkdirSync(viewsDir, { recursive: true });
    fs.writeFileSync(path.join(viewsDir, "a..b.json"), viewFile("a..b", dbId, "Planted card"));

    const ids = must(await listViews(root, "financial")).map((view) => view.id);
    assert.ok(ids.includes(kept.id), "the operator's own card is still listed");
    assert.ok(!ids.includes("a..b"), "an unsafe leaf must not be read at all");
  });

  it("does not follow a symlinked view file out of the vault", async (t) => {
    const { root, dbId } = await setup();
    const viewsDir = unsafeAdminDomainPaths(root, "financial").viewsDir;
    fs.mkdirSync(viewsDir, { recursive: true });

    const outside = path.join(path.dirname(root), `lq-outside-view-${Date.now()}.json`);
    fs.writeFileSync(outside, viewFile("outside-leak", dbId, "Outside file"));
    try {
      fs.symlinkSync(outside, path.join(viewsDir, "linked.json"), "file");
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EACCES" || code === "ENOSYS") {
        t.diagnostic(`symlink not permitted on this host (${code}); leaf case unproven here`);
        fs.rmSync(outside, { force: true });
        return;
      }
      throw e;
    }

    const ids = must(await listViews(root, "financial")).map((view) => view.id);
    assert.ok(!ids.includes("outside-leak"), "a symlinked leaf must not be read");
    fs.rmSync(outside, { force: true });
  });
});

describe("views: the life log names the writer", () => {
  it("logs the proposing agent when an approved view Decision applies", async () => {
    const { root, dbId } = await setup();
    const agent: Actor = { type: "agent", id: "hire-1", name: "Hire" };
    must(await setPinBoardLocked(root, null, true, USER_ACTOR));

    const spec = {
      title: "Agent card",
      databaseId: dbId,
      presentation: "metric" as const,
      measure: "count" as const,
    };
    const filed = must(
      await createDecision(root, {
        target: { type: "view", domainSlug: "financial", viewId: "" },
        proposedTitle: "Agent card",
        proposedBodyMarkdown: JSON.stringify({
          op: "save-view",
          domainSlug: "financial",
          spec,
          preview: { title: "Agent card", blocks: [] },
          boardSlug: null,
          span: 1,
          spanNamed: true,
          viewId: null,
        }),
        actor: agent,
      }),
    );
    must(await resolveDecision(root, filed.id, "approved"));

    const lines = fs
      .readFileSync(vaultPaths(root).logJsonl, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string; actor: Actor | null });
    const created = lines.filter((line) => line.type === "view.created");
    assert.equal(created.length, 1, "the approved card is logged once");
    assert.deepEqual(created[0]!.actor, agent, "the log names the agent that proposed it");
  });
});
