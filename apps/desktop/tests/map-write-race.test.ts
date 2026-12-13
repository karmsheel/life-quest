/**
 * The map store under two writers, end to end against a real vault.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 *   A map write is a read-modify-write of the whole `map.json`. Two callers
 *   that overlap — two MCP tool calls in one turn, or an agent write while the
 *   operator saves — must both land. Before the fix one write silently
 *   overwrote the other and both calls still answered success.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 * 1. Two sequential writes trivially both land. Every check here fires the two
 *    commands with `Promise.all`, and the control check writes sequentially so
 *    a lock that serialized everything is distinguishable from a passing test.
 * 2. A test that only counts "some event exists" would pass with the lost
 *    update. Both titles are asserted by name, and the year is read back off
 *    disk through `loadMapState`.
 * 3. One lucky round proves nothing. Ten concurrent rounds run, and the report
 *    records every round's surviving titles.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/map-write-race.test.ts`; no Electron, no dev server, no gateway.
 *
 * Artifact: `e2e/artifacts/map-write-race.json` — each round's titles, read
 * back from the vault.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { createVault } from "../../../packages/vault-core/src/create-vault.ts";
import {
  applyMapCommand,
  loadMapState,
} from "../../../packages/vault-core/src/map/persist.ts";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/map-write-race.json");
const YEAR = new Date().getFullYear();

const event = (title: string, date: string) => ({
  type: "createEvent" as const,
  year: YEAR,
  title,
  date,
});

async function titlesIn(root: string): Promise<string[]> {
  const loaded = await loadMapState(root);
  assert.ok(loaded.ok, `map read failed: ${"error" in loaded ? loaded.error : "unknown"}`);
  return loaded.value.years.flatMap((y) => y.events.map((e) => e.title));
}

describe("map store writes", () => {
  it("keeps both events when two writes overlap", async () => {
    const rounds: { round: number; titles: string[] }[] = [];
    for (let i = 0; i < 10; i++) {
      const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), `lq-map-race-${i}-`));
      const created = await createVault(root);
      assert.ok(created.ok, `vault create failed: ${"error" in created ? created.error : "unknown"}`);
      await Promise.all([
        applyMapCommand(root, event("race-A", `${YEAR}-06-01`), "agent"),
        applyMapCommand(root, event("race-B", `${YEAR}-07-01`), "agent"),
      ]);
      const titles = await titlesIn(root);
      rounds.push({ round: i, titles });
      assert.ok(titles.includes("race-A"), `round ${i}: first write was lost (${titles.join(", ")})`);
      assert.ok(titles.includes("race-B"), `round ${i}: second write was lost (${titles.join(", ")})`);
    }
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify({ rounds }, null, 2)}\n`);
  });

  it("still lands two writes made in sequence", async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-map-control-"));
    const created = await createVault(root);
    assert.ok(created.ok, `vault create failed: ${"error" in created ? created.error : "unknown"}`);
    await applyMapCommand(root, event("control-A", `${YEAR}-06-01`), "agent");
    await applyMapCommand(root, event("control-B", `${YEAR}-07-01`), "agent");
    const titles = await titlesIn(root);
    assert.ok(titles.includes("control-A"), "the first sequential write was lost");
    assert.ok(titles.includes("control-B"), "the second sequential write was lost");
  });
});
