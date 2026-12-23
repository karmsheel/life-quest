/**
 * The map engine refuses a wrong-typed command instead of throwing or persisting it.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 *   The MCP tool door casts model-supplied arguments into a `Command`
 *   (`commandForTool`), and approved day-template Decisions parse one out of
 *   JSON. Before the shape guard in `applyCommand`, a malformed command either
 *   threw a TypeError out of the door (`create_task` with no title,
 *   `place_grid_block` with no block) or — worse — persisted a wrong-typed
 *   value the loader does not normalize: `set_week_day_items` with
 *   `items: "oops"` wrote a string into `map.json`'s detached week, so every
 *   later read of that week saw `days[0]` as a string.
 *
 * THE WAYS THIS COULD PASS WHILE PROVING NOTHING
 *
 * 1. Refusing everything would pass "malformed is refused", so each shape is
 *    paired with its valid control: the control lands, the malformed twin does
 *    not, and the store is read back off disk to tell the two apart.
 * 2. "Did not throw" is checked as a resolved Result, not a caught exception,
 *    so a throw still fails the test.
 * 3. `get_week`'s tool-door guard lives in `resolveWeekForArgs` so it can be
 *    driven here without Electron: an absent year answers NOT_FOUND, a bad
 *    monday MALFORMED, and the valid week still resolves.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/map-command-shape.test.ts`; no Electron, no dev server, no gateway.
 *
 * Artifact: `e2e/artifacts/map-command-shape.json`.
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
import { mondayOnOrBefore, todayLocalIso } from "../../../packages/vault-core/src/map/dates.ts";
import {
  resolveWeek,
  resolveWeekForArgs,
} from "../../../packages/vault-core/src/map/weeks.ts";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/map-command-shape.json");
const YEAR = new Date().getFullYear();
const MONDAY = mondayOnOrBefore(todayLocalIso());

async function freshVault(): Promise<string> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-map-shape-"));
  const created = await createVault(root);
  assert.ok(created.ok, `vault create failed: ${"error" in created ? created.error : "unknown"}`);
  return root;
}

async function stateOf(root: string) {
  const loaded = await loadMapState(root);
  assert.ok(loaded.ok, `map read failed: ${"error" in loaded ? loaded.error : "unknown"}`);
  return loaded.value;
}

function mapBytes(root: string): string {
  return fs.readFileSync(path.join(root, ".lifequest", "map.json"), "utf8");
}

describe("map command shape", () => {
  it("refuses malformed week items and leaves map.json untouched", async () => {
    const root = await freshVault();
    // Controls first, so the map on disk has settled its normalization write.
    const control = await applyMapCommand(
      root,
      {
        type: "setWeekDayItems",
        year: YEAR,
        monday: MONDAY,
        weekday: 0,
        items: [{ id: "i1", text: "Control item", priority: "optional" }],
      },
      "user",
    );
    assert.ok(control.ok, `control write failed: ${"error" in control ? control.error : "unknown"}`);
    const before = mapBytes(root);

    const malformed = await applyMapCommand(
      root,
      { type: "setWeekDayItems", year: YEAR, monday: MONDAY, weekday: 0, items: "oops" } as never,
      "user",
    );
    assert.equal(malformed.ok, false, "a string items list was accepted");
    assert.match(
      malformed.ok ? "" : malformed.error,
      /^MALFORMED:/,
      "refusal should carry the MALFORMED code",
    );
    assert.equal(mapBytes(root), before, "the refused command rewrote map.json");

    const state = await stateOf(root);
    const week = resolveWeek(state, YEAR, MONDAY);
    assert.ok(Array.isArray(week.days[0]), "days[0] is no longer an array");
    assert.equal(week.days[0].length, 1, "the week does not hold just the control item");
    assert.equal(week.days[0][0]?.text, "Control item", "the control item was lost");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("refuses create_task with no title or a non-object links, not a throw", async () => {
    const root = await freshVault();
    const before = await stateOf(root);
    assert.equal(before.tasks.length, 0, "fresh vault should start with no tasks");

    const noTitle = await applyMapCommand(root, { type: "createTask" } as never, "agent");
    assert.equal(noTitle.ok, false, "a titleless task was accepted");
    assert.match(noTitle.ok ? "" : noTitle.error, /^MALFORMED:.*title/, "the refusal should name title");

    const badLinks = await applyMapCommand(
      root,
      { type: "createTask", title: "Bad links", links: "oops" } as never,
      "agent",
    );
    assert.equal(badLinks.ok, false, "a string links value was accepted");
    assert.match(badLinks.ok ? "" : badLinks.error, /^MALFORMED:.*links/, "the refusal should name links");

    const afterBad = await stateOf(root);
    assert.equal(afterBad.tasks.length, 0, "a refused create wrote a task");

    const control = await applyMapCommand(
      root,
      {
        type: "createTask",
        title: "Control task",
        links: { date: todayLocalIso() },
      },
      "agent",
    );
    assert.ok(control.ok, `control write failed: ${"error" in control ? control.error : "unknown"}`);
    const afterControl = await stateOf(root);
    assert.equal(afterControl.tasks.length, 1, "the control task did not land");
    assert.equal(typeof afterControl.tasks[0].links, "object", "control links did not persist as an object");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("refuses place_grid_block with no block object, not a throw", async () => {
    const root = await freshVault();
    const before = mapBytes(root);

    const res = await applyMapCommand(
      root,
      { type: "placeGridBlock", year: YEAR, monday: MONDAY } as never,
      "user",
    );
    assert.equal(res.ok, false, "a blockless grid command was accepted");
    assert.match(res.ok ? "" : res.error, /^MALFORMED:.*block/, "the refusal should name block");
    assert.equal(mapBytes(root), before, "the refused command rewrote map.json");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("resolveWeekForArgs answers an absent year and a bad date without throwing", async () => {
    const root = await freshVault();
    const state = await stateOf(root);

    const absent = resolveWeekForArgs(state, 1999, "1999-01-04");
    assert.equal(absent.ok, false, "a year the store does not hold resolved");
    assert.equal(absent.ok ? "" : absent.error.code, "NOT_FOUND");

    const badDate = resolveWeekForArgs(state, YEAR, "not-a-date");
    assert.equal(badDate.ok, false, "a non-ISO monday resolved");
    assert.equal(badDate.ok ? "" : badDate.error.code, "MALFORMED");

    const missing = resolveWeekForArgs(state, undefined, undefined);
    assert.equal(missing.ok, false, "missing arguments resolved");
    assert.equal(missing.ok ? "" : missing.error.code, "MALFORMED");

    const control = resolveWeekForArgs(state, YEAR, MONDAY);
    assert.ok(control.ok, `valid week failed: ${control.ok ? "" : control.error.message}`);
    assert.equal(control.ok ? control.value.monday : "", MONDAY);
    fs.rmSync(root, { recursive: true, force: true });

    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(
      REPORT,
      `${JSON.stringify(
        {
          year: YEAR,
          monday: MONDAY,
          cases: [
            "malformed week items refused, map.json bytes unchanged, control item intact",
            "create_task titleless / string links refused, control task landed with object links",
            "place_grid_block without a block refused, map.json bytes unchanged",
            "resolveWeekForArgs: absent year NOT_FOUND, bad date MALFORMED, valid week resolves",
          ],
        },
        null,
        2,
      )}\n`,
    );
  });
});
