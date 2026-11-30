import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  CAREER_DB_IDS,
  USER_ACTOR,
  applyCareerCommand,
  archiveDomain,
  createDomain,
  createVault,
  listDatabases,
  listDecisions,
  readCareerBook,
  readLog,
  resolveDecision,
  type Actor,
  type CareerBook,
  type CareerCommand,
} from "@lifequest/vault-core";

const AGENT: Actor = { type: "agent", id: "agent-1", name: "Scout" };

async function vault(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-career-"));
  const created = await createVault(root, "Career skills");
  assert.equal(created.ok, true, created.ok ? "" : created.error);
  return root;
}

async function apply(root: string, command: CareerCommand, actor: Actor = USER_ACTOR): Promise<CareerBook> {
  const result = await applyCareerCommand(root, command, actor);
  assert.equal(result.ok, true, result.ok ? "" : result.error);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("career skills book", () => {
  it("installs the career area and the six databases", async () => {
    const root = await vault();
    const book = await apply(root, { type: "install" });
    assert.equal(book.installed, true);
    assert.equal(book.domainLive, true);
    assert.equal(fs.existsSync(path.join(root, "domains", "career", "domain.json")), true);

    const listed = await listDatabases(root, "career");
    assert.equal(listed.ok, true);
    if (!listed.ok) return;
    const ids = listed.value.map((entry) => entry.database.id).sort();
    assert.deepEqual(ids, Object.values(CAREER_DB_IDS).sort());

    const again = await apply(root, { type: "install" });
    assert.equal(again.installed, true);
    const log = await readLog(root);
    assert.equal(log.ok, true);
    if (!log.ok) return;
    const installs = log.value.filter((event) => event.type === "kit.installed" && event.domainSlug === "career");
    assert.equal(installs.length, 1);
  });

  it("refuses an archived Career area", async () => {
    const root = await vault();
    const created = await createDomain(root, { name: "Career", slug: "career" });
    assert.equal(created.ok, true);
    const archived = await archiveDomain(root, "career");
    assert.equal(archived.ok, true);
    const refused = await applyCareerCommand(root, { type: "install" }, USER_ACTOR);
    assert.equal(refused.ok, false);
    if (refused.ok) return;
    assert.match(refused.error, /archived/i);
  });

  it("computes the furthest gap and does not move the stage when a source is absorbed", async () => {
    const root = await vault();
    await apply(root, { type: "install" });
    const withPath = await apply(root, { type: "createPath", name: "Engineer" });
    const pathId = withPath.paths[0]?.id;
    assert.ok(pathId);
    assert.equal(withPath.paths[0]?.status, "current");

    const algorithms = await apply(root, { type: "createSkill", name: "Algorithms" });
    const writing = await apply(root, { type: "createSkill", name: "Writing", stage: "practicing" });
    const algorithmsId = algorithms.skills.find((skill) => skill.name === "Algorithms")?.id;
    const writingId = writing.skills.find((skill) => skill.name === "Writing")?.id;
    assert.ok(algorithmsId && writingId);

    await apply(root, { type: "linkSkill", pathId, skillId: algorithmsId, bar: "can-do" });
    const linked = await apply(root, { type: "linkSkill", pathId, skillId: writingId, bar: "can-do" });
    assert.equal(linked.nextGap?.skillName, "Algorithms");
    assert.equal(linked.nextGap?.deficit, 2);
    assert.equal(linked.nextGap?.stage, "spotted");
    assert.equal(linked.nextGap?.bar, "can-do");

    const sourced = await apply(root, {
      type: "addSource",
      name: "A lecture",
      kind: "video",
      url: "https://example.test/lecture",
      pathId,
      skillId: algorithmsId,
    });
    const sourceId = sourced.sources[0]?.id;
    assert.ok(sourceId);
    const absorbed = await apply(root, { type: "setSourceStatus", id: sourceId, status: "absorbed" });
    assert.equal(absorbed.sources[0]?.status, "absorbed");
    assert.equal(absorbed.skills.find((skill) => skill.id === algorithmsId)?.stage, "spotted");
    assert.equal(absorbed.nextGap?.skillName, "Algorithms");
  });

  it("shares one skill across paths and keeps a single current path", async () => {
    const root = await vault();
    await apply(root, { type: "install" });
    const first = await apply(root, { type: "createPath", name: "Engineer" });
    const engineer = first.paths[0]?.id;
    assert.ok(engineer);
    const skilled = await apply(root, { type: "createSkill", name: "Writing", stage: "practicing" });
    const writing = skilled.skills[0]?.id;
    assert.ok(writing);
    await apply(root, { type: "linkSkill", pathId: engineer, skillId: writing, bar: "can-do" });

    const second = await apply(root, { type: "createPath", name: "Editor", status: "current" });
    assert.equal(second.paths.filter((path) => path.status === "current").length, 1);
    const editor = second.paths.find((path) => path.name === "Editor");
    const engineerNow = second.paths.find((path) => path.name === "Engineer");
    assert.equal(editor?.status, "current");
    assert.equal(engineerNow?.status, "exploring");
    assert.ok(editor);

    const shared = await apply(root, { type: "linkSkill", pathId: editor.id, skillId: writing, bar: "practicing" });
    assert.equal(shared.skills.length, 1);
    assert.equal(shared.links.length, 2);
    // Practicing already meets the editor bar, and the engineer path is no longer current.
    assert.equal(shared.nextGap, null);

    const raised = await apply(root, {
      type: "linkSkill",
      pathId: editor.id,
      skillId: writing,
      bar: "can-do",
    });
    assert.equal(raised.links.length, 2);
    assert.equal(raised.links.find((link) => link.pathId === editor.id)?.bar, "can-do");
    assert.equal(raised.nextGap?.skillName, "Writing");
    assert.equal(raised.nextGap?.deficit, 1);
  });

  it("rejects a skill requiring itself and a duplicate prerequisite", async () => {
    const root = await vault();
    await apply(root, { type: "install" });
    const skilled = await apply(root, { type: "createSkill", name: "Algorithms" });
    const other = await apply(root, { type: "createSkill", name: "Writing" });
    const algorithms = skilled.skills.find((skill) => skill.name === "Algorithms")?.id;
    const writing = other.skills.find((skill) => skill.name === "Writing")?.id;
    assert.ok(algorithms && writing);

    const self = await applyCareerCommand(root, { type: "addNeed", skillId: algorithms, needsId: algorithms }, USER_ACTOR);
    assert.equal(self.ok, false);

    const filed = await apply(root, { type: "addNeed", skillId: algorithms, needsId: writing });
    assert.equal(filed.needs.length, 1);
    const duplicate = await applyCareerCommand(
      root,
      { type: "addNeed", skillId: algorithms, needsId: writing },
      USER_ACTOR,
    );
    assert.equal(duplicate.ok, false);
  });

  it("files an agent install as a decision and writes the book only when it is approved", async () => {
    const root = await vault();
    const filed = await apply(root, { type: "install" }, AGENT);
    assert.equal(filed.installed, false);
    // Career is now a default area in a fresh vault, so the area file is already
    // there. What an unapproved install must not write is the book itself.
    assert.equal(fs.existsSync(path.join(root, "domains", "career", "data", "registry.json")), false);
    assert.equal(fs.existsSync(path.join(root, "domains", "career", "data", "domain.sqlite")), false);

    const decisions = await listDecisions(root);
    assert.equal(decisions.ok, true);
    if (!decisions.ok) return;
    const pending = decisions.value.filter(
      (decision) => decision.status === "pending" && decision.target.type === "kit-install",
    );
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.target.type === "kit-install" && pending[0].target.kit, "career");

    const row = await applyCareerCommand(
      root,
      { type: "createSkill", name: "Writing" },
      AGENT,
    );
    assert.equal(row.ok, false);

    const resolved = await resolveDecision(root, pending[0]!.id, "approved");
    assert.equal(resolved.ok, true, resolved.ok ? "" : resolved.error);
    const book = await readCareerBook(root);
    assert.equal(book.ok, true);
    if (!book.ok) return;
    assert.equal(book.value.installed, true);
    assert.equal(book.value.domainLive, true);
    assert.equal(book.value.skills.length, 0);
    assert.equal(fs.existsSync(path.join(root, "domains", "career", "data", "registry.json")), true);
    assert.equal(fs.existsSync(path.join(root, "domains", "career", "data", "domain.sqlite")), true);
  });
});
