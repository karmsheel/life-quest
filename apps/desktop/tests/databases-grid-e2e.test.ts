import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  addDatabaseColumn,
  createDatabase,
  createVault,
  listDatabases,
  setDatabaseIcon,
  unlockDomain,
  upsertRow,
} from "@lifequest/vault-core";

/**
 * The Data page's card board, end to end.
 *
 * WHY THIS FILE EXISTS
 *
 * `/data` was one vertical list inside a panel with a permanent right rail: at
 * fifty databases it spent most of every row on nothing, repeated the area badge
 * on every row instead of grouping by area, and gave a third of the sheet to
 * controls used once a week. The redesign is a board — Area sections, a
 * responsive card grid, pixel glyphs, `rows · cols`, search, chips, pins and
 * three header dialogs — and none of that is provable by reading the diff.
 *
 * The proof is the rig: it mounts the real `DataPage` with the real CSS in a
 * real Electron window, drives it the way an operator does, and writes a report
 * plus two PNGs from the rig's own `capturePage`. This file only decides whether
 * the run passed and copies the picture out to `.scratch/` for the handover.
 *
 * A skipped rig is evidence of nothing: with no dev server on 5173 the case skips
 * and says so. `lifequest-e2e <worktree> tests/databases-grid-e2e.test.ts` puts
 * this checkout on the bench and runs it for real.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/databases-grid.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/databases-grid.png");
const SETTINGS_SHOT = path.join(desktopRoot, "e2e/artifacts/databases-grid-settings.png");
const SCRATCH = path.join(repoRoot, ".scratch");

const require = createRequire(import.meta.url);
const electron = require("electron") as string;
const DEV_PORT = 5173;

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runRig(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/databases-grid.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // A rig that dies before writing its report leaves the reason on stderr;
        // print it here or the failure is only "no artifact".
        if (stdout) console.log(stdout.trim());
        if (stderr) console.error(stderr.trim());
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

type Card = {
  id: string | null;
  name: string | null;
  glyph: string | null;
  count: string | null;
  date: string | null;
  badge: string | null;
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    baseline: { subtitle: string };
    sections: Array<{ slug: string; name: string; count: string; cards: number; newIn: string }>;
    gridTracks: number;
    cards: Card[];
    badges: Record<string, string | null>;
    glyphs: string[];
    search: { cards: string[]; strip: unknown };
    chipFilter: { cards: number; areas: number; pressed: string[] };
    collapsed: Array<{ slug: string; collapsed: boolean; cards: number }>;
    collapsedAfterReload: Array<{ slug: string; collapsed: boolean }>;
    pinned: { title: string; cards: string[] };
    pinnedAfterReload: string[];
    autoGlyph: string;
    glyphCall: string[];
    glyphAfterReload: string;
    listMode: { view: string; rows: number };
    listAfterReload: string;
    newDialog: { role: string; modal: string; title: string; fields: string[] } | null;
    newInHealth: { selectValues: string[] } | null;
    importDialog: { title: string; hasDropZone: boolean; fields: string[] } | null;
    settingsNoKit: { install: boolean; hasFx: boolean } | null;
    settingsWithKit: {
      capture: { value: string; options: string[] } | null;
      hasFx: boolean;
      install: boolean;
    } | null;
  };
};

describe("databases page grid e2e", () => {
  it("draws the Area card grid and drives its filters, pins, glyphs and dialogs", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });
    fs.rmSync(SETTINGS_SHOT, { force: true });

    const exitCode = await runRig();
    assert.equal(fs.existsSync(REPORT), true, "the rig wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, [], "the rig's own claims failed");
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "the rig exited non-zero");

    const checks = report.checks;

    // ── the page is a catalogue, not a list in a panel ─────────────────────
    assert.match(checks.baseline.subtitle, /^6 books across 2 areas$/);
    assert.deepEqual(
      checks.sections.map((section) => `${section.name}:${section.count}`),
      ["Financial:4", "Health:2"],
    );
    assert.equal(checks.sections[0]?.newIn, "+ New in Financial");
    assert.ok(checks.gridTracks >= 3, `the grid resolved to ${checks.gridTracks} columns`);

    // ── every card is drawn, not just counted ──────────────────────────────
    assert.equal(checks.cards.length, 6);
    assert.deepEqual(checks.glyphs, [
      "Transactions=receipt",
      "Accounts=bank",
      "Budget review=coin",
      "USD holdings=trend",
      "Sleep log=heart",
      "Workouts=heart",
    ]);
    assert.deepEqual(checks.badges, {
      accounts: "Kit",
      holdings: "Linked",
      budget: "Mirror",
      sleep: null,
    });

    // ── filtering ──────────────────────────────────────────────────────────
    assert.deepEqual(checks.search.cards, ["Sleep log"]);
    assert.equal(checks.search.strip, null, "the pin strip stayed up while searching");
    assert.deepEqual(checks.chipFilter.pressed, ["financial"]);
    assert.equal(checks.chipFilter.cards, 4);
    assert.equal(checks.chipFilter.areas, 0, "a filtered area still drew its section head");

    // ── the reading memory survives a reload ───────────────────────────────
    assert.equal(checks.collapsed.find((s) => s.slug === "health")?.cards, 0);
    assert.equal(checks.collapsedAfterReload.find((s) => s.slug === "health")?.collapsed, true);
    assert.equal(checks.pinned.title, "PINNED");
    assert.deepEqual(checks.pinned.cards, ["Sleep log"]);
    assert.deepEqual(checks.pinnedAfterReload, ["Sleep log"]);
    assert.equal(checks.listMode.view, "list");
    assert.equal(checks.listAfterReload, "list");

    // ── the glyph override is a vault write, and it comes back ────────────
    assert.ok(checks.glyphCall.includes("dbSetIcon:health:db-sleep:flame"));
    assert.equal(checks.glyphAfterReload, "flame");
    assert.notEqual(checks.autoGlyph, "flame");

    // ── the three dialogs ─────────────────────────────────────────────────
    assert.equal(checks.newDialog?.role, "dialog");
    assert.equal(checks.newDialog?.modal, "true");
    assert.equal(checks.newDialog?.title, "New database");
    assert.ok(checks.newDialog?.fields.includes("Name"));
    assert.deepEqual(checks.newInHealth?.selectValues, ["health"]);
    assert.equal(checks.importDialog?.title, "Import CSV / PDF");
    assert.equal(checks.importDialog?.hasDropZone, true);
    assert.ok(checks.importDialog?.fields.includes("Target database"));
    assert.equal(checks.settingsNoKit?.install, true);
    assert.equal(checks.settingsNoKit?.hasFx, false);
    assert.equal(checks.settingsWithKit?.capture?.value, "acc-cheque");
    assert.deepEqual(checks.settingsWithKit?.capture?.options, [
      "Ask each time",
      "Cheque",
      "Credit card",
    ]);
    assert.equal(checks.settingsWithKit?.hasFx, true);
    assert.equal(checks.settingsWithKit?.install, false);

    // ── the artifact: the shipped screen, copied where a human can open it ─
    assert.equal(fs.existsSync(SHOT), true, "the rig captured no grid screenshot");
    fs.mkdirSync(SCRATCH, { recursive: true });
    fs.copyFileSync(SHOT, path.join(SCRATCH, "databases-grid.png"));
    if (fs.existsSync(SETTINGS_SHOT)) {
      fs.copyFileSync(SETTINGS_SHOT, path.join(SCRATCH, "databases-grid-settings.png"));
    }
    fs.writeFileSync(
      path.join(SCRATCH, "databases-grid-report.json"),
      fs.readFileSync(REPORT),
    );
  });

  it("counts each database's rows in one listing and stores the picked glyph", async () => {
    // The half the renderer cannot prove: `listDatabases` answers a real
    // `rowCount` per entry, and `setDatabaseIcon` persists (and clears) the
    // operator's glyph through the same serialized registry write. Both are
    // engine facts, so they are driven against a throwaway vault rather than a
    // stub — a stub that agrees with the page proves nothing about the vault.
    //
    // The ways this can fail, written before the assertions:
    //  1. A count per database opens the area book once per card and can miss a
    //     database with no rows at all (absent from `GROUP BY`), so every card
    //     would read 0.
    //  2. The count is summed across databases instead of grouped by id, so all
    //     cards report the area's total.
    //  3. The glyph write answers `ok` but never lands in `registry.json`, so it
    //     looks saved and is gone on the next read.
    //  4. `null` clears the field in memory but not on disk, so the override
    //     comes back after a reload.
    //  5. A glyph id that is not a bounded lowercase slug is accepted, and
    //     `registry.json` (which is git-portable and hand-readable) collects
    //     whatever the renderer sent.
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-dbgrid-"));
    const vaultRoot = path.join(workDir, "vault");
    try {
      assert.equal((await createVault(vaultRoot, "E2E")).ok, true, "createVault failed");
      const unlocked = await unlockDomain(vaultRoot, "health");
      assert.equal(unlocked.ok, true, `unlockDomain(health) failed: ${unlocked.ok ? "" : unlocked.error}`);

      const busy = await createDatabase(vaultRoot, "health", { name: "Sleep log" });
      assert.equal(busy.ok, true, `createDatabase failed: ${busy.ok ? "" : busy.error}`);
      const busyId = (busy as { ok: true; value: { id: string } }).value.id;
      const empty = await createDatabase(vaultRoot, "health", { name: "Workouts" });
      assert.equal(empty.ok, true);
      const emptyId = (empty as { ok: true; value: { id: string } }).value.id;

      const column = await addDatabaseColumn(vaultRoot, "health", busyId, {
        name: "Hours",
        type: "number",
      });
      assert.equal(column.ok, true, `addDatabaseColumn failed: ${column.ok ? "" : column.error}`);
      // Row cells are keyed by column id, not by name — a name key is refused.
      const hoursColumnId = (column as { ok: true; value: { columns: Array<{ id: string; name: string }> } })
        .value.columns.find((c) => c.name === "Hours")?.id;
      assert.ok(hoursColumnId, "the added column is not on the database");
      for (const hours of [7, 8, 6]) {
        const row = await upsertRow(vaultRoot, "health", busyId, {
          cells: { [hoursColumnId!]: hours },
        });
        assert.equal(row.ok, true, `row seed failed: ${row.ok ? "" : row.error}`);
      }

      const listed = await listDatabases(vaultRoot, "health");
      assert.equal(listed.ok, true, `listDatabases failed: ${listed.ok ? "" : listed.error}`);
      const entries = (listed as {
        ok: true;
        value: Array<{ database: { id: string; icon?: string | null }; rowCount?: number }>;
      }).value;
      const counts = Object.fromEntries(entries.map((e) => [e.database.id, e.rowCount]));
      assert.equal(counts[busyId], 3, `the seeded database counted ${counts[busyId]} rows`);
      assert.equal(counts[emptyId], 0, `an empty database counted ${counts[emptyId]} rows`);

      const picked = await setDatabaseIcon(vaultRoot, "health", busyId, "flame");
      assert.equal(picked.ok, true, `setDatabaseIcon failed: ${picked.ok ? "" : picked.error}`);
      const afterPick = await listDatabases(vaultRoot, "health");
      const storedIcon = (afterPick as { ok: true; value: typeof entries }).value.find(
        (e) => e.database.id === busyId,
      )?.database.icon;
      assert.equal(storedIcon, "flame", "the glyph never reached the registry");

      const refused = await setDatabaseIcon(vaultRoot, "health", busyId, "Not An Icon!");
      assert.equal(refused.ok, false, "a glyph id outside the slug shape was accepted");

      const cleared = await setDatabaseIcon(vaultRoot, "health", busyId, null);
      assert.equal(cleared.ok, true, `clearing the glyph failed: ${cleared.ok ? "" : cleared.error}`);
      const afterClear = await listDatabases(vaultRoot, "health");
      const clearedIcon = (afterClear as { ok: true; value: typeof entries }).value.find(
        (e) => e.database.id === busyId,
      )?.database.icon;
      assert.ok(!clearedIcon, `clearing the glyph left ${JSON.stringify(clearedIcon)}`);

      const artifact = path.join(desktopRoot, "e2e/artifacts/databases-grid-engine.json");
      fs.mkdirSync(path.dirname(artifact), { recursive: true });
      fs.writeFileSync(
        artifact,
        `${JSON.stringify(
          {
            pass: true,
            what: "listDatabases answers a rowCount per database, and setDatabaseIcon stores, refuses and clears a glyph",
            command: "lifequest-e2e <worktree> tests/databases-grid-e2e.test.ts",
            counts,
            storedIcon,
            clearedIcon: clearedIcon ?? null,
            generatedAt: new Date().toISOString(),
          },
          null,
          2,
        )}\n`,
      );
      fs.mkdirSync(SCRATCH, { recursive: true });
      fs.copyFileSync(artifact, path.join(SCRATCH, "databases-grid-engine.json"));
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
});
