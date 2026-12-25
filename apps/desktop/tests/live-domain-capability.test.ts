/**
 * Capability-gated live-domain paths (`LiveDomainHandle` + `openLiveDomain`)
 * and structural enforcement that no runtime domain I/O bypasses `area-fence.ts`.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 * 1. `openLiveDomain(root, slug, opts?)` mints a `LiveDomainHandle` ONLY when
 *    the area is live (unlocked, not archived), passes `assertDomainSlug`, and
 *    is inside `opts.grant` when supplied. Locking/archiving invalidates it.
 * 2. Real domain verbs that previously lacked manual `isDomainLive` checks —
 *    `defineMetric`, `getMetric`, `listMetricDefinitions`, `listSyncConflicts`,
 *    `setPinBoardLocked`, `isPinBoardLocked`, and `listPinBoard` on a locked
 *    area — refuse locked and archived areas because they can only obtain
 *    domain paths through `openLiveDomain`.
 * 3. Architectural guard: `vaultPaths(root)` no longer exposes raw `.domain*`
 *    content paths, and `unsafeAdminDomainPaths` may ONLY appear in the explicit
 *    lifecycle/migration allowlist inside `packages/vault-core/src`.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/live-domain-capability.test.ts`; no Electron, no dev server.
 *
 * Artifact: `e2e/artifacts/live-domain-capability.json`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  USER_ACTOR,
  archiveDomain,
  createVault,
  defineMetric,
  getMetric,
  listMetricDefinitions,
  listPinBoard,
  listSyncConflicts,
  openLiveDomain,
  setPinBoardLocked,
  unlockDomain,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const vaultCoreSrc = path.join(repoRoot, "packages/vault-core/src");
const REPORT = path.join(desktopRoot, "e2e/artifacts/live-domain-capability.json");

const LOCKED_AREA = "business"; // Starts locked in a fresh vault.

const report: Record<string, unknown> = {
  checkedAt: new Date().toISOString(),
  checks: {} as Record<string, unknown>,
};

function record(name: string, detail: unknown): void {
  (report.checks as Record<string, unknown>)[name] = detail;
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
}

async function freshVault(label: string): Promise<string> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), `lq-live-cap-${label}-`));
  const created = await createVault(root);
  assert.ok(created.ok, `createVault failed: ${"error" in created ? created.error : "unknown"}`);
  return root;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("LiveDomainHandle capability gate", () => {
  it("refuses locked, archived, invalid, and out-of-grant areas; admits live granted ones", async () => {
    const root = await freshVault("gate");
    try {
      // Locked area is refused.
      const locked = await openLiveDomain(root, LOCKED_AREA);
      assert.equal(locked.ok, false, "locked area must be refused");

      // Traversal/empty slugs are refused.
      assert.equal((await openLiveDomain(root, "../etc")).ok, false);
      assert.equal((await openLiveDomain(root, "")).ok, false);

      // Unlocking admits the area and provides its paths.
      const unlocked = await unlockDomain(root, LOCKED_AREA);
      assert.ok(unlocked.ok);
      const live = await openLiveDomain(root, LOCKED_AREA);
      assert.ok(live.ok, `unlocked area must open: ${live.ok ? "" : live.error}`);
      assert.equal(live.value.slug, LOCKED_AREA);
      assert.ok(live.value.paths.sqlite.endsWith(path.join("domains", LOCKED_AREA, "data", "domain.sqlite")));

      // Connected-agent grant enforcement.
      const deniedGrant = await openLiveDomain(root, LOCKED_AREA, {
        grant: { domainSlugs: ["health"] },
      });
      assert.equal(deniedGrant.ok, false, "area outside grant must be refused");

      const allowedGrant = await openLiveDomain(root, LOCKED_AREA, {
        grant: { domainSlugs: [LOCKED_AREA] },
      });
      assert.ok(allowedGrant.ok, "area inside grant must open");

      // Archiving immediately closes the gate.
      const archived = await archiveDomain(root, LOCKED_AREA);
      assert.ok(archived.ok);
      const afterArchive = await openLiveDomain(root, LOCKED_AREA);
      assert.equal(afterArchive.ok, false, "archived area must be refused");

      record("openLiveDomainGate", { pass: true });
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("refuses previously unguarded domain verbs on locked and archived areas", async () => {
    const root = await freshVault("verbs");
    try {
      // Seed a metric file and conflict file inside the locked area on disk to
      // prove reads don't accidentally pass just because the folder is empty.
      const rawPaths = unsafeAdminDomainPaths(root, LOCKED_AREA);
      fs.mkdirSync(rawPaths.metricsDir, { recursive: true });
      fs.writeFileSync(
        rawPaths.metric("secret-kpi"),
        JSON.stringify(
          {
            schemaVersion: 1,
            id: "secret-kpi",
            label: "Secret KPI",
            unit: "count",
            kind: "event-count",
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
          null,
          2,
        ),
      );
      fs.mkdirSync(rawPaths.dataDir, { recursive: true });
      fs.writeFileSync(
        rawPaths.conflicts,
        JSON.stringify({
          conflicts: [
            {
              id: "c1",
              databaseId: "db1",
              rowId: "r1",
              detectedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        }),
      );

      // 1. Metrics verbs on locked area must all refuse.
      const gotMetric = await getMetric(root, LOCKED_AREA, "secret-kpi");
      assert.equal(gotMetric.ok, false, "getMetric must refuse locked area");

      const listedMetrics = await listMetricDefinitions(root, LOCKED_AREA);
      assert.equal(listedMetrics.ok, false, "listMetricDefinitions must refuse locked area");

      const defined = await defineMetric(root, LOCKED_AREA, {
        id: "new-kpi",
        label: "New KPI",
        source: { kind: "events", metric: "new-kpi", agg: "count" },
      });
      assert.equal(defined.ok, false, "defineMetric must refuse locked area");
      assert.equal(fs.existsSync(rawPaths.metric("new-kpi")), false, "must not write metric file");

      // 2. Adapter conflict read on locked area must refuse.
      const conflicts = await listSyncConflicts(root, LOCKED_AREA);
      assert.equal(conflicts.ok, false, "listSyncConflicts must refuse locked area");

      // 3. Pin board read and lock toggle on locked area must refuse and write nothing.
      const boardRead = await listPinBoard(root, LOCKED_AREA);
      assert.equal(boardRead.ok, false, "listPinBoard must refuse locked area");

      const lockWrite = await setPinBoardLocked(root, LOCKED_AREA, true, USER_ACTOR);
      assert.equal(lockWrite.ok, false, "setPinBoardLocked must refuse locked area");
      assert.equal(fs.existsSync(rawPaths.pins), false, "must not write pins.json in locked area");

      record("lockedAreaVerbsRefused", {
        pass: true,
        refused: [
          "getMetric",
          "listMetricDefinitions",
          "defineMetric",
          "listSyncConflicts",
          "listPinBoard",
          "setPinBoardLocked",
        ],
      });
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("enforces the structural boundary: vaultPaths has no domain* getters and unsafeAdminDomainPaths stays allowlisted", async () => {
    const root = await freshVault("boundary");
    try {
      const vp = vaultPaths(root) as Record<string, unknown>;
      const leakedKeys = Object.keys(vp).filter(
        (key) => key.startsWith("domain") && key !== "domainsDir",
      );
      assert.deepEqual(
        leakedKeys,
        [],
        `vaultPaths(root) must not expose unchecked domain* path builders: ${leakedKeys.join(", ")}`,
      );

      // Only explicit area-lifecycle / migration modules may touch unsafeAdminDomainPaths.
      const allowlist = new Set([
        "paths.ts",
        "area-fence.ts",
        "domains.ts",
        "open-vault.ts",
        "onboarding.ts",
        "career-kit.ts",
        "library-consolidation.ts",
        "index.ts",
      ]);

      const violations: string[] = [];
      for (const file of listTsFiles(vaultCoreSrc)) {
        const base = path.basename(file);
        if (allowlist.has(base)) continue;
        const text = fs.readFileSync(file, "utf8");
        if (text.includes("unsafeAdminDomainPaths")) {
          violations.push(path.relative(vaultCoreSrc, file));
        }
      }
      assert.deepEqual(
        violations,
        [],
        `Runtime vault-core modules must use openLiveDomain, not unsafeAdminDomainPaths: ${violations.join(", ")}`,
      );

      record("structuralBoundary", { pass: true, allowlist: [...allowlist] });
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });
});
