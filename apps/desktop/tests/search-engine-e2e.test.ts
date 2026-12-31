/**
 * The vault search index, end to end against a real vault.
 *
 * The palette is only as good as this read: it must find a title the operator
 * wrote, say which kind of record it is and which area it belongs to, hand back
 * the address that opens it, and write nothing while it does. The fixture is a
 * throwaway vault created by the shipping `createVault` and filled through the
 * shipping writers, so the index is read against the files the app writes.
 *
 * The ways this can fail, written down before the assertions:
 *
 *  1. A source is skipped: a note, project, goal, task, page, doctrine
 *     document, daily journal or ideal state the operator authored is absent.
 *  2. The route is wrong, so Enter would open the wrong screen — or a screen
 *     that ignores the record.
 *  3. The area is wrong or missing, so the palette cannot say where a result
 *     lives.
 *  4. Matching is dumb: an unrelated record matches, or a title match ranks
 *     under a body/area match.
 *  5. Every term does not have to match, so "atlas invoice" returns everything
 *     that says atlas.
 *  6. The build writes: a cache file, a recreated document or a touched note
 *     would make "a search writes nothing" false.
 *  7. An empty query matches everything instead of nothing.
 *  8. A note shared with a live area names the locked area it is also tagged
 *     with, or counts it in the detail line.
 *  9. The cached palette index keeps serving a locked area's rows after the
 *     area is locked on disk, or after a rebuild that indexes nothing.
 * 10. An agent tool call, a phone edit or an approved Decision creates or
 *     deletes a record straight on the engine (inside the shared write lane),
 *     the renderer's dirty flag never runs, and the cached palette index keeps
 *     missing the new record / serving the deleted one until window focus.
 *
 * The artifact is `e2e/artifacts/search-index.json`: the hits and the routes
 * the index returned, plus the before/after tree fingerprint. A run that skips
 * this file proves nothing.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  addDatabaseColumn,
  applyGoalsCommand,
  applyMapCommand,
  buildSearchIndex,
  closeVaultCache,
  createDatabase,
  createIdealState,
  createPage,
  createVault,
  deletePage,
  ensureReview,
  invalidateAreaFence,
  libraryCreate,
  projectCreate,
  resetVaultCache,
  searchEntries,
  searchVaultCached,
  unlockDomain,
  unsafeAdminDomainPaths,
  vaultPaths,
  withVaultWrite,
  writeDailyNote,
  insertRows,
  type SearchHit,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const REPORT = path.join(desktopRoot, "e2e/artifacts/search-index.json");

/** Every file under the vault, with the facts a write would change. */
function treeFingerprint(root: string): string {
  const rows: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const stat = fs.statSync(full);
      rows.push(
        `${path.relative(root, full)}:${stat.size}:${Math.round(stat.mtimeMs)}`,
      );
    }
  };
  walk(root);
  return rows.join("\n");
}

function routes(hits: SearchHit[]): Record<string, string> {
  return Object.fromEntries(hits.map((hit) => [hit.title, hit.route]));
}

describe("vault search index", () => {
  it("indexes authored titles, routes them, and writes nothing", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-search-"));
    try {
      const vault = await createVault(root, "Search Rig");
      assert.equal(vault.ok, true, vault.ok ? "" : vault.error);

      const note = await libraryCreate(root, {
        title: "Atlas migration notes",
        bodyMarkdown: "The migration plan and its open questions.",
      });
      assert.equal(note.ok, true, note.ok ? "" : note.error);

      const project = await projectCreate(root, {
        title: "Atlas",
        summary: "Ship the Atlas migration",
      });
      assert.equal(project.ok, true, project.ok ? "" : project.error);

      fs.writeFileSync(
        vaultPaths(root).goalsJson,
        JSON.stringify(
          {
            goals: [
              {
                id: "goal-atlas",
                name: "Ship Atlas this quarter",
                notes: "The migration is the measurable part.",
                status: "open",
                domainSlug: null,
                deadline: null,
                metric: null,
                target: null,
                definitionOfDone: null,
                current: null,
              },
            ],
          },
          null,
          2,
        ),
      );

      const task = await applyMapCommand(
        root,
        { type: "createTask", title: "Ship Atlas", column: "today" },
        "operator",
      );
      assert.equal(task.ok, true, task.ok ? "" : task.error);

      const page = await createPage(root, "life", { title: "Atlas launch" });
      assert.equal(page.ok, true, page.ok ? "" : page.error);

      const ideal = await createIdealState(root, {
        title: "A calm workspace for Atlas",
      });
      assert.equal(ideal.ok, true, ideal.ok ? "" : ideal.error);

      const daily = await writeDailyNote(root, {
        date: "2026-12-05",
        bodyMarkdown: "Atlas: the schema is signed off.\n",
      });
      assert.equal(daily.ok, true, daily.ok ? "" : daily.error);

      const database = await createDatabase(root, "life", {
        name: "Atlas rollout",
      });
      assert.equal(database.ok, true, database.ok ? "" : database.error);
      const itemColumn = await addDatabaseColumn(root, "life", database.value.id, {
        name: "Item",
        type: "text",
      });
      assert.equal(itemColumn.ok, true, itemColumn.ok ? "" : itemColumn.error);
      const itemId = itemColumn.value.columns.find((column) => column.name === "Item")?.id;
      assert.ok(itemId, "the new column has no id");
      const inserted = await insertRows(root, "life", database.value.id, [
        { id: "row-atlas-1", cells: { [itemId!]: "Provision staging" } },
      ]);
      assert.equal(inserted.ok, true, inserted.ok ? "" : inserted.error);

      const review = await ensureReview(root, {
        cadence: "weekly",
        period: "2026-11-30",
        scope: "overall",
      });
      assert.equal(review.ok, true, review.ok ? "" : review.error);

      // ── the build itself writes nothing ──────────────────────────────────
      const before = treeFingerprint(root);
      const entries = await buildSearchIndex(root);
      const after = treeFingerprint(root);
      assert.equal(after, before, "building the index changed the vault");

      // ── every authored kind is present ───────────────────────────────────
      const kinds = new Set(entries.map((entry) => entry.kind));
      for (const kind of [
        "note",
        "project",
        "goal",
        "task",
        "page",
        "doctrine",
        "daily-note",
        "ideal-state",
        "review",
        "database",
        "database-row",
      ] as const) {
        assert.equal(kinds.has(kind), true, `the index has no ${kind}`);
      }
      assert.equal(
        entries.filter((entry) => entry.kind === "doctrine").length,
        5,
        "the seeded Life area's five doctrine documents are not all indexed",
      );

      // ── a query finds the authored titles, with their own addresses ──────
      const atlas = searchEntries(entries, "atlas");
      const byTitle = routes(atlas);
      assert.equal(byTitle["Atlas migration notes"], `/documents?note=${note.value.id}`);
      assert.equal(byTitle["Atlas"], `/projects/${project.value.id}`);
      assert.equal(byTitle["Ship Atlas this quarter"], "/goals?goal=goal-atlas");
      assert.equal(byTitle["Ship Atlas"], `/act?task=${task.value.tasks.find((t) => t.title === "Ship Atlas")?.id}`);
      assert.equal(byTitle["Atlas launch"], `/pages/life/${page.value.id}`);
      assert.equal(
        byTitle["A calm workspace for Atlas"],
        `/ideal-state?doc=${ideal.value.id}`,
      );


      assert.equal(
        byTitle["Atlas rollout"],
        `/data/life/${database.value.id}`,
      );
      assert.equal(
        byTitle["Provision staging"],
        `/data/life/${database.value.id}?row=row-atlas-1`,
      );

      const week = searchEntries(entries, "2026-11-30");
      assert.equal(
        week.find((hit) => hit.kind === "review")?.route,
        "/review/weekly?period=2026-11-30",
      );

      // ── title matches rank over detail matches, prefix over contains ─────
      const ranked = searchEntries(entries, "atlas").map((hit) => hit.title);
      const firstContains = ranked.findIndex((title) => !title.toLowerCase().startsWith("atlas"));
      const lastPrefix = ranked.reduce(
        (at, title, index) => (title.toLowerCase().startsWith("atlas") ? index : at),
        -1,
      );
      assert.ok(
        firstContains === -1 || lastPrefix < firstContains,
        `a title match ranked under a detail match: ${JSON.stringify(ranked)}`,
      );

      // ── every term must match ────────────────────────────────────────────
      const both = searchEntries(entries, "atlas migration");
      assert.ok(
        both.length > 0 &&
          both.every((hit) =>
            `${hit.title} ${hit.detail ?? ""} ${hit.area ?? ""}`
              .toLowerCase()
              .includes("migration"),
          ),
        `a record with only one term matched: ${JSON.stringify(both.map((h) => h.title))}`,
      );
      // Titles only: the daily note's body says "schema", and it must not match.
      assert.deepEqual(
        searchEntries(entries, "schema"),
        [],
        "a body word matched; the index is titles, not prose",
      );
      assert.deepEqual(searchEntries(entries, "   "), []);

      // ── the area is carried, and doctrine points at its wing ─────────────
      const premise = searchEntries(entries, "premise")[0];
      assert.equal(premise?.route, "/dream/life/premise");
      assert.equal(premise?.area, "Life");
      const principles = searchEntries(entries, "principles")[0];
      assert.equal(principles?.route, "/dream/life/principles");
      assert.equal(principles?.area, "Life");

      // ── a locked area's records never reach the palette ──────────────────
      // A locked or archived area is invisible to every list; the page, note,
      // doctrine and database sources filter it, so projects, goals and map
      // tasks must be filtered too. Fill Finance while unlocked, re-lock it on
      // disk, then rebuild the index.
      const finance = await unlockDomain(root, "financial");
      assert.equal(finance.ok, true, finance.ok ? "" : finance.error);
      // A note shared with a live area stays visible after the other area is
      // locked, but the palette must not name the locked area it is also filed
      // under: its label and area count describe the live side only.
      const sharedNote = await libraryCreate(root, {
        title: "Shared Atlas ledger",
        domainSlugs: ["financial", "life"],
      });
      assert.equal(sharedNote.ok, true, sharedNote.ok ? "" : sharedNote.error);
      const lockedPage = await createPage(root, "financial", { title: "Locked page" });
      assert.equal(lockedPage.ok, true, lockedPage.ok ? "" : lockedPage.error);
      const lockedNote = await libraryCreate(root, {
        title: "Locked note",
        domainSlugs: ["financial"],
      });
      assert.equal(lockedNote.ok, true, lockedNote.ok ? "" : lockedNote.error);
      const lockedProject = await projectCreate(root, {
        title: "Locked project",
        summary: "Locked project summary",
        domainSlug: "financial",
      });
      assert.equal(lockedProject.ok, true, lockedProject.ok ? "" : lockedProject.error);
      const lockedGoal = await applyGoalsCommand(root, {
        type: "createGoal",
        name: "Locked goal",
        domainSlug: "financial",
      });
      assert.equal(lockedGoal.ok, true, lockedGoal.ok ? "" : lockedGoal.error);
      const lockedDatabase = await createDatabase(root, "financial", {
        name: "Locked database",
      });
      assert.equal(
        lockedDatabase.ok,
        true,
        lockedDatabase.ok ? "" : lockedDatabase.error,
      );
      const lockedTask = await applyMapCommand(
        root,
        {
          type: "createTask",
          title: "Locked task",
          column: "backlog",
          links: { domainSlug: "financial" },
        },
        "operator",
      );
      assert.equal(lockedTask.ok, true, lockedTask.ok ? "" : lockedTask.error);

      // The palette's cached path is warmed while Finance is live, so the lock
      // below is a lock with a pre-existing search cache row for the area.
      const liveCachedHit = await searchVaultCached(root, "locked page", {
        refresh: true,
      });
      assert.ok(
        liveCachedHit.some((hit) => hit.title === "Locked page"),
        "the unlocked area's page was not in the cached index before the lock",
      );

      const metaPath = unsafeAdminDomainPaths(root, "financial").json;
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
        unlockedAt: string | null;
      };
      meta.unlockedAt = null;
      fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
      invalidateAreaFence(root);

      const afterLock = await buildSearchIndex(root);
      const sharedAfterLock = searchEntries(afterLock, "shared atlas ledger");
      assert.equal(
        sharedAfterLock.length,
        1,
        "the note shared with the live area vanished from the palette",
      );
      assert.equal(
        sharedAfterLock[0]?.area,
        "Life",
        `the shared note named the locked area: ${String(sharedAfterLock[0]?.area)}`,
      );
      assert.equal(
        sharedAfterLock[0]?.detail,
        null,
        "the shared note counted the locked area in its detail",
      );
      const lockedCachedHit = await searchVaultCached(root, "locked page");
      assert.deepEqual(
        lockedCachedHit,
        [],
        "the cached index served a locked area's page without a refresh",
      );
      const lockedHits = searchEntries(afterLock, "locked");
      assert.deepEqual(
        lockedHits.map((hit) => `${hit.kind}:${hit.title}`),
        [],
        "a locked area's records reached the palette",
      );
      assert.equal(
        afterLock.some((entry) => entry.area === "Finance"),
        false,
        "a locked area's name reached the palette",
      );
      const lifeAfterLock = searchEntries(afterLock, "atlas");
      assert.ok(
        lifeAfterLock.some((hit) => hit.title === "Atlas" && hit.kind === "project"),
        "the live area's project vanished from the palette when another area locked",
      );

      fs.mkdirSync(path.dirname(REPORT), { recursive: true });
      fs.writeFileSync(
        REPORT,
        `${JSON.stringify(
          {
            pass: true,
            entries: entries.length,
            kinds: [...kinds].sort(),
            hits: atlas,
            premise,
            fingerprintUnchanged: after === before,
            lockedArea: {
              hits: lockedHits.map((hit) => `${hit.kind}:${hit.title}`),
              areaVisible: afterLock.some((entry) => entry.area === "Finance"),
              entries: afterLock.length,
              kinds: [...new Set(afterLock.map((entry) => entry.kind))].sort(),
              lifeHits: lifeAfterLock.length,
              shared: sharedAfterLock,
              cachedHitBeforeLock: liveCachedHit.length,
              cachedHitAfterLock: lockedCachedHit.length,
            },
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      closeVaultCache(root);
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // Windows can hold a SQLite handle past the close; never mask a failure.
      }
    }
  });

  it("clears stale cached rows when a rebuild indexes nothing", async () => {
    // The palette's cached path: a lock can leave zero indexable records (all
    // areas locked, or every read failing). The rebuild must then replace the
    // rows with none instead of returning early and letting the old locked-area
    // rows answer the next query.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-search-cache-"));
    const REPORT_EMPTY = path.join(desktopRoot, "e2e/artifacts/search-cache.json");
    try {
      const vault = await createVault(root, "Search Cache Rig");
      assert.equal(vault.ok, true, vault.ok ? "" : vault.error);
      const finance = await unlockDomain(root, "financial");
      assert.equal(finance.ok, true, finance.ok ? "" : finance.error);
      const page = await createPage(root, "financial", {
        title: "Quarantine ledger",
      });
      assert.equal(page.ok, true, page.ok ? "" : page.error);

      const primed = await searchVaultCached(root, "quarantine ledger", {
        refresh: true,
      });
      assert.deepEqual(
        primed.map((hit) => hit.title),
        ["Quarantine ledger"],
        "the unlocked area's page was not in the primed cache",
      );

      // Lock both areas on disk so the next build has nothing it may index.
      for (const slug of ["financial", "life"]) {
        const metaPath = unsafeAdminDomainPaths(root, slug).json;
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
          unlockedAt: string | null;
        };
        meta.unlockedAt = null;
        fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
      }
      invalidateAreaFence(root);

      const rebuiltEmpty = await searchVaultCached(root, "quarantine ledger", {
        refresh: true,
      });
      assert.deepEqual(rebuiltEmpty, [], "an empty rebuild returned stale hits");
      const afterEmpty = await searchVaultCached(root, "quarantine ledger");
      assert.deepEqual(
        afterEmpty,
        [],
        "the stale cache answered after an empty rebuild",
      );

      fs.mkdirSync(path.dirname(REPORT_EMPTY), { recursive: true });
      fs.writeFileSync(
        REPORT_EMPTY,
        `${JSON.stringify(
          {
            pass: true,
            primed: primed.map((hit) => `${hit.kind}:${hit.title}`),
            rebuiltEmpty: rebuiltEmpty.length,
            afterEmpty: afterEmpty.length,
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      closeVaultCache(root);
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // Windows can hold a SQLite handle past the close; never mask a failure.
      }
    }
  });

  it("an engine write through the shared write lane refreshes the cached palette index", async () => {
    // An agent tool call, a phone edit or an approved Decision writes straight
    // to the engine inside `withVaultWrite`; the renderer's dirty flag in
    // `vault-service.ts` never runs. The palette's derived SQLite index must
    // still see the write on the next query, and a vault whose palette was
    // never opened must not gain a cache file from an ordinary write.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-search-lane-"));
    const quietRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lq-search-quiet-"));
    const REPORT_LANE = path.join(desktopRoot, "e2e/artifacts/search-lane.json");
    try {
      const vault = await createVault(root, "Search Lane Rig");
      assert.equal(vault.ok, true, vault.ok ? "" : vault.error);

      const primed = await createPage(root, "life", { title: "Quill primed page" });
      assert.equal(primed.ok, true, primed.ok ? "" : primed.error);
      const warm = await searchVaultCached(root, "quill primed", { refresh: true });
      assert.deepEqual(
        warm.map((hit) => hit.title),
        ["Quill primed page"],
        "the fixture page was not in the primed cache",
      );

      // An agent/phone/Decision-style write: inside the shared write lane only.
      const created = await withVaultWrite(root, () =>
        createPage(root, "life", { title: "Lanefresh created page" }),
      );
      assert.equal(created.ok, true, created.ok ? "" : created.error);
      const foundNew = await searchVaultCached(root, "lanefresh");
      assert.deepEqual(
        foundNew.map((hit) => hit.title),
        ["Lanefresh created page"],
        "a page created through the write lane was missing from the cached palette index",
      );

      const removed = await withVaultWrite(root, () => deletePage(root, "life", primed.value.id));
      assert.equal(removed.ok, true, removed.ok ? "" : removed.error);
      const afterDelete = await searchVaultCached(root, "quill primed");
      assert.deepEqual(
        afterDelete,
        [],
        "the cached palette index still served a page deleted through the write lane",
      );

      // A write on a vault whose cache was cleared must not create the cache
      // database on disk (an ordinary write pays nothing until something reads
      // search). createVault itself opens the vault, which builds the cache, so
      // the fixture clears it the way a hand-removed or never-opened cache is.
      const quietVault = await createVault(quietRoot, "Search Quiet Rig");
      assert.equal(quietVault.ok, true, quietVault.ok ? "" : quietVault.error);
      const cacheDbPath = path.join(vaultPaths(quietRoot).cacheDir, "index.sqlite");
      await resetVaultCache(quietRoot);
      assert.equal(fs.existsSync(cacheDbPath), false, "the fixture cache was not cleared");
      await withVaultWrite(quietRoot, async () => "noop");
      assert.equal(
        fs.existsSync(cacheDbPath),
        false,
        "a write created the derived cache for a vault that never searched",
      );

      fs.mkdirSync(path.dirname(REPORT_LANE), { recursive: true });
      fs.writeFileSync(
        REPORT_LANE,
        `${JSON.stringify(
          {
            pass: true,
            primed: warm.map((hit) => hit.title),
            afterLaneCreate: foundNew.map((hit) => hit.title),
            afterLaneDelete: afterDelete.length,
            quietVaultCacheCreated: fs.existsSync(cacheDbPath),
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      closeVaultCache(root);
      closeVaultCache(quietRoot);
      for (const dir of [root, quietRoot]) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // Windows can hold a SQLite handle past the close; never mask a failure.
        }
      }
    }
  });
});
