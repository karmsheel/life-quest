/**
 * The page store under two writers, end to end against a real vault.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 *   A page edit is a read-modify-write of the whole `pages/<id>.json`. Two
 *   callers that overlap — two MCP `update_page` calls in one turn, a script
 *   block while a page save is in flight — must both land. Before the fix each
 *   caller wrote a page built from the same stale read, so one edit vanished
 *   while both calls answered success.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 * 1. Two sequential writes trivially both land. Every check here fires the two
 *    writes with `Promise.all`, and the control check writes sequentially so a
 *    lock that serialized everything is distinguishable from a passing test.
 * 2. A test that only counts "some block exists" would pass with the lost
 *    update. Both blocks are asserted by their text, and the page is read back
 *    off disk through `getPage`.
 * 3. One lucky round proves nothing. Ten concurrent rounds run, and the report
 *    records every round's surviving block texts.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/page-write-race.test.ts`; no Electron, no dev server, no gateway.
 *
 * Artifact: `e2e/artifacts/page-write-race.json` — each round's blocks, read
 * back from the vault.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  applyScriptBlock,
  createPage,
  createVault,
  executePageTool,
  getPage,
  unlockDomain,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/page-write-race.json");
const AREA = "business";
const AGENT = { type: "agent" as const, id: "race-hire", name: "Race hire" };

async function freshVault(label: string): Promise<string> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), `lq-page-race-${label}-`));
  const created = await createVault(root);
  assert.ok(created.ok, `vault create failed: ${"error" in created ? created.error : "unknown"}`);
  const unlocked = await unlockDomain(root, AREA);
  assert.ok(unlocked.ok, `unlockDomain failed: ${unlocked.ok ? "" : unlocked.error}`);
  return root;
}

async function blockTexts(root: string, slug: string, pageId: string): Promise<string[]> {
  const page = await getPage(root, slug, pageId);
  assert.ok(page.ok, `page read failed: ${page.ok ? "" : page.error}`);
  return page.value.blocks.map((block) =>
    block.kind === "markdown" ? `markdown:${block.markdown}` : block.kind,
  );
}

async function newPage(root: string, title: string): Promise<string> {
  const created = await createPage(root, AREA, { title });
  assert.ok(created.ok, `page create failed: ${created.ok ? "" : created.error}`);
  return created.value.id;
}

describe("page store writes", () => {
  it("keeps both appended blocks when two page updates overlap", async () => {
    const rounds: { round: number; blocks: string[] }[] = [];
    const root = await freshVault("append");
    for (let i = 0; i < 10; i++) {
      const pageId = await newPage(root, `append-${i}`);
      await Promise.all([
        executePageTool(root, AGENT, "update_page", {
          domainSlug: AREA,
          pageId,
          mode: "append",
          blocks: [{ id: `a-${i}`, kind: "markdown", markdown: "race-A" }],
        }),
        executePageTool(root, AGENT, "update_page", {
          domainSlug: AREA,
          pageId,
          mode: "append",
          blocks: [{ id: `b-${i}`, kind: "markdown", markdown: "race-B" }],
        }),
      ]);
      const blocks = await blockTexts(root, AREA, pageId);
      rounds.push({ round: i, blocks });
      assert.ok(blocks.includes("markdown:race-A"), `round ${i}: first append was lost (${blocks.join(", ")})`);
      assert.ok(blocks.includes("markdown:race-B"), `round ${i}: second append was lost (${blocks.join(", ")})`);
    }
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify({ rounds }, null, 2)}\n`);
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  it("keeps a script block and a page append when they overlap", async () => {
    const rounds: { round: number; blocks: string[] }[] = [];
    const root = await freshVault("script");
    for (let i = 0; i < 10; i++) {
      const pageId = await newPage(root, `script-${i}`);
      await Promise.all([
        applyScriptBlock(root, {
          domainSlug: AREA,
          pageId,
          name: "Count",
          source: "SELECT 1",
          actor: AGENT,
        }),
        executePageTool(root, AGENT, "update_page", {
          domainSlug: AREA,
          pageId,
          mode: "append",
          blocks: [{ id: `m-${i}`, kind: "markdown", markdown: "saved prose" }],
        }),
      ]);
      const blocks = await blockTexts(root, AREA, pageId);
      rounds.push({ round: i, blocks });
      assert.ok(blocks.includes("script"), `round ${i}: the script block was lost (${blocks.join(", ")})`);
      assert.ok(
        blocks.includes("markdown:saved prose"),
        `round ${i}: the appended block was lost (${blocks.join(", ")})`,
      );
    }
    const report = fs.existsSync(REPORT)
      ? (JSON.parse(fs.readFileSync(REPORT, "utf8")) as { rounds?: unknown })
      : {};
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify({ ...report, scriptRounds: rounds }, null, 2)}\n`);
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  it("still lands two writes made in sequence", async () => {
    const root = await freshVault("control");
    const pageId = await newPage(root, "control");
    await executePageTool(root, AGENT, "update_page", {
      domainSlug: AREA,
      pageId,
      mode: "append",
      blocks: [{ id: "c-a", kind: "markdown", markdown: "control-A" }],
    });
    await executePageTool(root, AGENT, "update_page", {
      domainSlug: AREA,
      pageId,
      mode: "append",
      blocks: [{ id: "c-b", kind: "markdown", markdown: "control-B" }],
    });
    const blocks = await blockTexts(root, AREA, pageId);
    assert.ok(blocks.includes("markdown:control-A"), "the first sequential write was lost");
    assert.ok(blocks.includes("markdown:control-B"), "the second sequential write was lost");
    await fs.promises.rm(root, { recursive: true, force: true });
  });
});
