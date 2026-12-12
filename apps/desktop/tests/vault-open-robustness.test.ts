/**
 * One unusable folder in `domains/` must not cost the operator the vault.
 *
 * `openVault` reads every directory under `domains/` as an area. That list is
 * not only what the app minted: a vault is a plain folder the operator syncs,
 * copies, restores from a backup or checks out of git, so the folder names can
 * arrive from anywhere — a macOS or Windows share, a zip, an old build, or the
 * operator's own hands.
 *
 * Two ways that used to go wrong, both confirmed here:
 *
 *  1. A name the segment fence refuses (`..` in the middle, over 128 characters,
 *     a reserved character) threw out of the per-area load and failed the WHOLE
 *     open. The operator lost every area, the decision inbox, the map and the
 *     chat, and the only thing the app could say was
 *     `Invalid domain slug: "Client A..B"` — a slug they never typed and could
 *     not see in the app.
 *  2. A folder with no `domain.json`, or with a torn one, threw ENOENT. That
 *     error was swallowed by the `readdir` handler, so the loop stopped where it
 *     was: every area sorting AFTER the stray folder silently disappeared.
 *
 * Both are the same rule the decision inbox already follows: one unreadable
 * record is skipped and left exactly as it is on disk, and the rest of the vault
 * still opens.
 *
 * The assertions run on the same JSON this run writes to
 * `e2e/artifacts/vault-open-robustness.json`, so the artifact is the evidence.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/vault-open-robustness.test.ts`; no Electron and no dev server.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { createVault, listDomains, openVault } from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/vault-open-robustness.json");

type Trial = {
  name: string;
  /** What the operator's folder holds; `null` means a directory with nothing in it. */
  contents: string | null;
  /** Whether this folder is a real area the app can address. */
  expectPresent: boolean;
  /** The sorted-good areas that must survive beside it. */
  expectSurvivingAreas: number;
};

const trials: Trial[] = [
  // The names the segment fence refuses, each legal to create on this machine.
  { name: "Client A..B", contents: "{}", expectPresent: false, expectSurvivingAreas: 8 },
  { name: "x".repeat(140), contents: "{}", expectPresent: false, expectSurvivingAreas: 8 },
  // An empty directory a sync client or a person left behind.
  { name: "Aaa stray", contents: null, expectPresent: false, expectSurvivingAreas: 8 },
  // A torn domain.json — the half-written file a crash or a bad merge leaves.
  { name: "Aab torn", contents: '{"name":"Torn",', expectPresent: false, expectSurvivingAreas: 8 },
  // A healthy extra area, to prove the rule is "skip the unusable one" and not
  // "drop every folder the app did not mint".
  {
    name: "Zz healthy",
    contents: JSON.stringify({ name: "Healthy extra", sortOrder: 42 }),
    expectPresent: true,
    expectSurvivingAreas: 9,
  },
];

async function vaultWith(folder: string, contents: string | null): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "lq-open-"));
  const created = await createVault(root, "Open probe");
  assert.equal(created.ok, true, created.ok ? "" : created.error);
  const dir = path.join(root, "domains", folder);
  await fsp.mkdir(dir, { recursive: true });
  if (contents !== null) await fsp.writeFile(path.join(dir, "domain.json"), contents);
  return root;
}

describe("opening a vault with one unusable folder in domains/", () => {
  it("keeps every other area, and leaves the folder on disk untouched", async () => {
    const results: Array<Record<string, unknown>> = [];

    for (const trial of trials) {
      const root = await vaultWith(trial.name, trial.contents);
      const opened = await openVault(root);
      const slugs = opened.ok ? opened.value.domains.map((d) => d.slug) : [];
      const folderSurvived = fs.existsSync(path.join(root, "domains", trial.name));
      // The same folder reaches the list every other surface reads — search, the
      // map, reviews, the agent tools — so it must not take those down either.
      const listed = await listDomains(root);
      const listedSlugs = listed.ok ? listed.value.map((d) => d.slug) : [];

      results.push({
        folder: trial.name,
        opened: opened.ok,
        error: opened.ok ? null : opened.error,
        areaCount: slugs.length,
        listedCount: listedSlugs.length,
        listError: listed.ok ? null : listed.error,
        folderKeptOnDisk: folderSurvived,
        areaNames: slugs,
      });

      assert.equal(listed.ok, true, `${trial.name}: listDomains ${listed.ok ? "" : listed.error}`);
      assert.deepEqual(listedSlugs, slugs, `${trial.name}: both readers agree`);

      // The vault opens, whatever arrived in it.
      assert.equal(opened.ok, true, `${trial.name}: ${opened.ok ? "" : opened.error}`);
      assert.equal(slugs.length, trial.expectSurvivingAreas, `${trial.name}: area count`);
      assert.equal(
        slugs.includes(trial.name),
        trial.expectPresent,
        `${trial.name}: present in the snapshot`,
      );
      // Nothing is deleted or renamed behind the operator's back: a folder the app
      // cannot address is still their data, and renaming it is their decision.
      assert.equal(folderSurvived, true, `${trial.name}: folder kept on disk`);
      // The seeded areas are the ones the app itself minted, and all of them are
      // present in every trial.
      assert.ok(slugs.length >= 8, `${trial.name}: seeded areas survive`);

      await fsp.rm(root, { recursive: true, force: true });
    }

    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, JSON.stringify({ generatedAt: new Date().toISOString(), trials: results }, null, 2) + "\n");
  });
});
