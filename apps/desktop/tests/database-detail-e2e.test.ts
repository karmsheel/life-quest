import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * The opened database's sheet, end to end.
 *
 * WHY THIS FILE EXISTS
 *
 * `/data/:slug/:dbId` was an admin screen: two permanent forms (`Adapter`,
 * `Columns`) above a table of always-live `<input>`s, where each keystroke was a
 * vault write plus a full reload and every row ended in a loud `Delete`. The
 * redesign is a reading-first sheet — the forms moved into dialogs behind header
 * buttons, cells are text until clicked and commit once on Enter or blur, the
 * delete key is a hover, and the row chrome is an index — and none of that is
 * provable by reading the diff.
 *
 * The proof is the rig: it mounts the real `DatabasePage` with the real CSS in a
 * real Electron window, drives it the way an operator does, and writes a report
 * plus two PNGs from the rig's own `capturePage`. This file only decides whether
 * the run passed and copies the pictures out to `.scratch/` for the handover.
 *
 * A skipped rig is evidence of nothing: with no dev server on 5173 the case skips
 * and says so. `lifequest-e2e <worktree> tests/database-detail-e2e.test.ts` puts
 * this checkout on the bench and runs it for real.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/database-detail.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/database-detail.png");
const EDIT_SHOT = path.join(desktopRoot, "e2e/artifacts/database-detail-edit.png");
const TALL_SHOT = path.join(desktopRoot, "e2e/artifacts/database-detail-tall.png");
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
      [path.join(desktopRoot, "e2e/database-detail.electron.mjs")],
      { cwd: desktopRoot, timeout: 240_000, maxBuffer: 8 * 1024 * 1024 },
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

type Cell = Record<string, string | null>;
type SheetRow = { id: string; cells: Cell };
type Write = { kind: string; id: string | null; cells?: Cell; name?: string };
type Layout = {
  cardTop: number;
  cardBottom: number;
  contentTop: number;
  contentBottom: number;
  contentPadBottom: number;
  availableBottom: number;
  scrollClientHeight: number;
  scrollHeight: number;
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    linked: {
      crumbs: string | null;
      area: string | null;
      title: string | null;
      badge: string | null;
      subtitle: string | null;
      glyph: { width: number; height: number; rects: number } | null;
      actions: string[];
      formsAtRest: number;
      ingest: boolean;
      searchPlaceholder: string | null;
      rowCount: string | null;
      headers: Array<{ name: string; type: string; marker: string; sort: string }>;
      addColumnKey: boolean;
      indexCells: string[];
      rows: SheetRow[];
      deleteKeys: Array<{ label: string; opacity: string } | null>;
      number: { align: string; numeric: string } | null;
      statusPill: { text: string; tone: string } | null;
      rowsServed: number;
      layout: Layout | null;
    };
    search: { rows: number; payees: string[]; count: string | null; rowsServed: number };
    noMatch: { rows: number; empty: string | null };
    sortAsc: { payees: string[]; aria: string | null; chip: string | null };
    sortDesc: { payees: string[]; aria: string | null };
    sortNone: { first: string | null; chip: string | null };
    editOpen: { input: boolean; tag: string; inSheet: boolean; ring: string };
    editTyping: { writes: number; value: string | null };
    editCommit: { writes: Write[]; payee: string | null; editorOpen: boolean };
    editEscape: { writes: number; payee: string | null };
    editBlur: { writes: number; payee: string | null };
    selectPill: { text: string; tone: string } | null;
    selectOpen: { tag: string; options: string[] } | null;
    selectCommit: { writes: number; status: string | null };
    checkbox: { writes: number };
    deleteHover: { rect: { x: number; y: number } | null; opacity: string | null };
    deleteClick: { writes: Write[]; rows: number; gone: boolean };
    newRow: { writes: Write[]; rows: number; editing: { input: boolean; inSheet: boolean } | null };
    columnDialog: { title: string; fields: string[] } | null;
    addColumn: { writes: Write[]; headers: string[]; subtitle: string | null; dialogOpen: boolean; formsAtRest: number };
    linkDialog: { title: string; linkedSummary: string | null } | null;
    local: { badge: string | null; actions: string[]; formsAtRest: number };
    localDialog: { fields: string[]; selects: string[][] } | null;
    linkWrite: { writes: Write[]; badge: string | null };
    kit: { badge: string | null };
    emptySheet: { emptyState: string | null; headers: number; foot: string | null };
    tall: { rows: number; subtitle: string | null; layout: Layout | null };
    hygiene: { consoleErrors: string[]; unexpectedCalls: string[]; skins: string[] };
  };
};

describe("database detail sheet e2e", () => {
  it("draws the sheet and edits it in place", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });
    fs.rmSync(EDIT_SHOT, { force: true });

    const exitCode = await runRig();
    assert.equal(fs.existsSync(REPORT), true, "the rig wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, [], "the rig's own claims failed");
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "the rig exited non-zero");

    const checks = report.checks;

    // ── it opens as a sheet, not as an admin screen ─────────────────────────
    assert.equal(checks.linked.crumbs, "← Databases / Finance");
    assert.equal(checks.linked.area, "Finance");
    assert.equal(checks.linked.title, "Transactions");
    assert.equal(checks.linked.badge, "Linked");
    assert.match(checks.linked.subtitle ?? "", /^5 rows · 7 columns/);
    assert.equal(checks.linked.formsAtRest, 0, "an admin form is still on the page");
    assert.equal(checks.linked.ingest, false, "the ingest section draws with nothing staged");

    // ── the glyph is the same mark `/data` draws, and it is clickable ───────
    assert.equal(checks.linked.glyph?.width, 38);
    assert.equal(checks.linked.glyph?.height, 38);
    assert.ok((checks.linked.glyph?.rects ?? 0) > 0, "the glyph is not drawn from pixel rects");

    // ── the action bar is the four the design names ─────────────────────────
    assert.deepEqual(checks.linked.actions, ["Sync", "Link & sync", "+ Column", "+ New row"]);

    // ── the header names every column in its own type marker ────────────────
    assert.deepEqual(
      checks.linked.headers.map((header) => `${header.marker} ${header.name}`),
      ["◷ Date", "Aa Payee", "# Amount", "▾ Status", "☑ Billable", "⊞ Receipt", "↗ Project"],
    );
    assert.equal(checks.linked.addColumnKey, true, "the trailing + column key is missing");
    assert.deepEqual(checks.linked.indexCells, ["1", "2", "3", "4", "5"]);

    // ── cells at rest are text, and the delete key is a hover ───────────────
    assert.equal(checks.linked.rows.length, 5);
    assert.equal(checks.linked.rows[0]?.cells.payee, "Notion");
    for (const key of checks.linked.deleteKeys) {
      assert.equal(key?.label, "Delete row");
      assert.equal(key?.opacity, "0", "a delete key is drawn at rest");
    }

    // ── reading: search, no-match, sort ────────────────────────────────────
    assert.equal(checks.search.rows, 1);
    assert.deepEqual(checks.search.payees, ["Figma"]);
    assert.equal(checks.search.rowsServed, 5, "search narrowed the read instead of the drawing");
    assert.match(String(checks.noMatch.empty), /No rows match/);
    assert.equal(checks.sortAsc.aria, "ascending");
    assert.match(String(checks.sortAsc.chip), /Payee/);
    assert.equal(checks.sortDesc.aria, "descending");
    assert.notDeepEqual(checks.sortDesc.payees, checks.sortAsc.payees, "the descending sort did not reverse");
    assert.equal(checks.sortDesc.payees[0], "Notion");
    assert.equal(checks.sortNone.first, "Notion", "the third header click did not clear the sort");
    assert.equal(checks.sortNone.chip, null);

    // ── editing: one write, on Enter ───────────────────────────────────────
    assert.equal(checks.editOpen.input, true);
    assert.equal(checks.editOpen.inSheet, true, "the open editor left the sheet");
    assert.equal(checks.editTyping.writes, 0, "typing wrote before the commit");
    assert.equal(checks.editCommit.writes.length, 1, "Enter did not commit exactly one write");
    assert.equal(checks.editCommit.writes[0]?.cells?.payee, "Notion Labs");
    assert.equal(checks.editCommit.payee, "Notion Labs");
    assert.equal(checks.editCommit.editorOpen, false);
    assert.equal(checks.editEscape.writes, 0, "Escape wrote the cell");
    assert.equal(checks.editEscape.payee, "Figma", "Escape did not put the value back");
    assert.equal(checks.editBlur.writes, 1, "a blurred change did not commit exactly once");
    assert.equal(checks.editBlur.payee, "Grocers");

    // ── the select pill, the dropdown, the checkbox ────────────────────────
    assert.equal(checks.selectPill?.text, "done");
    assert.match(String(checks.selectPill?.tone), /db-pill--green/);
    assert.equal(checks.selectOpen?.tag, "SELECT");
    assert.deepEqual(checks.selectOpen?.options, ["—", "done", "pending", "blocked"]);
    assert.equal(checks.selectCommit.writes, 1);
    assert.equal(checks.selectCommit.status, "done");
    assert.equal(checks.checkbox.writes, 1, "a checkbox took more than one click to write");

    // ── the hover delete key deletes ───────────────────────────────────────
    assert.equal(checks.deleteHover.opacity, "1", "the delete key did not appear on hover");
    assert.equal(checks.deleteClick.gone, true);
    assert.equal(checks.deleteClick.rows, 4);

    // ── adding rows and columns ────────────────────────────────────────────
    assert.equal(checks.newRow.rows, 5);
    assert.ok(
      checks.newRow.writes.some((write) => write.kind === "upsert" && write.id === null),
      "+ New row reached no insert",
    );
    assert.equal(checks.newRow.editing?.inSheet, true, "+ New row did not focus its first cell");
    assert.equal(checks.columnDialog?.title, "Add column");
    assert.deepEqual(checks.columnDialog?.fields, ["Name", "Type"]);
    assert.ok(checks.addColumn.headers.includes("Budget"));
    assert.match(checks.addColumn.subtitle ?? "", /^5 rows · 8 columns/);
    assert.equal(checks.addColumn.dialogOpen, false, "the column dialog stayed open");
    assert.equal(checks.addColumn.formsAtRest, 0, "a form is still on the page");

    // ── the dialogs that replaced the forms ────────────────────────────────
    assert.equal(checks.linkDialog?.title, "Link & sync");
    assert.match(String(checks.linkDialog?.linkedSummary), /google-sheet/);

    // ── the table's height: short stays short, tall reaches the bottom ─────
    assert.ok(checks.linked.layout, "the short sheet's geometry was not measured");
    assert.ok(
      checks.linked.layout!.scrollHeight <= checks.linked.layout!.scrollClientHeight + 1,
      "a five-row table scrolls inside its card",
    );
    assert.ok(
      checks.linked.layout!.cardBottom < checks.linked.layout!.availableBottom - 50,
      "a five-row table stretched past its rows instead of stopping at the last one",
    );
    assert.equal(checks.tall?.rows, 60);
    assert.ok(checks.tall?.layout, "the tall sheet's geometry was not measured");
    assert.ok(
      Math.abs(checks.tall!.layout!.cardBottom - checks.tall!.layout!.availableBottom) <= 2,
      `the tall table stopped ${checks.tall!.layout!.availableBottom - checks.tall!.layout!.cardBottom}px above the page's bottom edge`,
    );
    assert.ok(
      checks.tall!.layout!.scrollHeight > checks.tall!.layout!.scrollClientHeight + 20,
      "sixty rows did not need to scroll inside the card",
    );

    // ── the badge, per source of truth ─────────────────────────────────────
    assert.equal(checks.local.badge, null, "a local database wears a badge");
    assert.equal(checks.local.actions.includes("Sync"), false);
    assert.ok(checks.localDialog?.fields.includes("Source"));
    assert.deepEqual(checks.localDialog?.selects[0], ["Google Sheet", "Notion", "Operator URL"]);
    assert.ok(
      checks.linkWrite.writes.some((write) => write.kind === "link"),
      "submitting the adapter form reached no link",
    );
    assert.equal(checks.linkWrite.badge, "Linked");
    assert.equal(checks.kit.badge, "Kit");
    assert.match(String(checks.emptySheet.emptyState), /No columns yet/);

    // ── hygiene ────────────────────────────────────────────────────────────
    assert.deepEqual(checks.hygiene.consoleErrors, []);
    assert.deepEqual(checks.hygiene.unexpectedCalls, []);

    // ── the artifacts: the shipped screen, where a human can open it ───────
    assert.equal(fs.existsSync(SHOT), true, "the rig captured no sheet screenshot");
    fs.mkdirSync(SCRATCH, { recursive: true });
    fs.copyFileSync(SHOT, path.join(SCRATCH, "database-detail.png"));
    if (fs.existsSync(EDIT_SHOT)) {
      fs.copyFileSync(EDIT_SHOT, path.join(SCRATCH, "database-detail-edit.png"));
    }
    assert.equal(fs.existsSync(TALL_SHOT), true, "the rig captured no tall-table screenshot");
    fs.copyFileSync(TALL_SHOT, path.join(SCRATCH, "database-detail-tall.png"));
    fs.writeFileSync(
      path.join(SCRATCH, "database-detail-report.json"),
      fs.readFileSync(REPORT),
    );
  });
});
