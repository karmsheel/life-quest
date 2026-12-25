/**
 * The Library's consolidation and the page that draws it.
 *
 * The claims themselves live in `e2e/library-store.electron.mjs`, which runs the
 * real migration against real vaults on disk and then the real Library page in a
 * real Electron window; this file runs that driver and refuses a report that
 * does not hold, restating each claim so a regression names the surface rather
 * than only the rig's own failure list.
 *
 * Artifacts: `e2e/artifacts/library-store.json`, `library-store-library.png`,
 * `library-store-areas.png`.
 *
 * The rig needs the Vite dev server (the page half renders the real Library in
 * the real shell). With the server down the test skips; `lifequest-e2e` puts this
 * checkout's server on 5173 for the run.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/library-store.json");

type StoreRun = {
  store: string;
  files: number;
  bytes: number;
  moved: number;
  deduped: number;
  resumed: number;
  referencesRewritten: number;
  missing: string[];
};

type Card = {
  id: string;
  kind: string | null;
  name: string | null;
  waiting: string | null;
  image: { complete: boolean; width: number } | null;
  link: string | null;
  filesize: string | null;
};

type Report = {
  pass: boolean;
  failures: string[];
  screenshots: string[];
  checks: {
    dryRun: {
      blocked: boolean;
      totals: { files: number; bytes: number; moved: number; deduped: number };
      stores: StoreRun[];
      duplicates: number;
      assetsBefore: number;
      assetsAfter: number;
      journal: boolean;
      imagesDir: boolean;
    };
    gate: {
      decisionId: string | null;
      status: string | null;
      assetsAfterProposal: number;
      journalAfterProposal: boolean;
    };
    migrated: {
      assets: Array<{ id: string; kind: string; name: string; areaSlugs: string[]; caption: string; width: number | null; createdAt: string }>;
      journal: boolean;
    };
    board: { blocks: Array<{ kind: string; imageId?: string }> };
    cells: { file: string };
    doctrine: { markdown: string };
    capture: { relPath: string };
    session: { line: string };
    journal: { items: number; done: number; stores: Record<string, string> };
    secondRun: { moved: number; deduped: number; missing: number } | null;
    refusals: Record<string, string>;
    readable: { of: number; readable: number };
    interruption: {
      killed: boolean;
      assetsAtKill: number;
      resumed: number | null;
      moved: number | null;
      assets: number;
      distinctExpected: number;
      ok: boolean;
    };
    page: {
      route: string | null;
      title: string | null;
      count: number;
      tabs: Array<{ id: string; count: number }>;
      cards: Card[];
      areas: Array<{ value: string; label: string }>;
      pdfTab: { cards: number };
      areaFilter: { cards: Card[]; areaValue: string | null };
      final: { unexpected: string[]; cards: number; grid: boolean };
      consoleErrors: string[];
      screenshot: string;
      areaScreenshot: string;
    };
  };
};

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/library-store.electron.mjs")],
      { cwd: desktopRoot, timeout: 300_000 },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("the Library consolidation (real vaults, real engine, real page)", () => {
  it("moves every legacy store into assets/, gates it behind a Decision, resumes, and draws the result", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);
    const { checks } = report;

    // ── 1. the dry run measures the vault and writes nothing ───────────────
    assert.equal(checks.dryRun.totals.files, 7, "the dry run did not count every legacy file");
    assert.equal(checks.dryRun.blocked, false);
    assert.equal(checks.dryRun.assetsAfter, 0, "a dry run wrote an asset");
    assert.equal(checks.dryRun.journal, false, "a dry run wrote the journal");
    assert.equal(checks.dryRun.imagesDir, true, "a dry run moved a picture");
    assert.equal(checks.dryRun.duplicates, 1, "the dry run did not name the duplicate pair");
    for (const store of ["images", "database-files", "doctrine-media", "signal-captures", "chat-attachments", "chat-pictures"]) {
      const counted = checks.dryRun.stores.find((entry) => entry.store === store);
      assert.ok(counted, `${store} was not in the report`);
      assert.ok(counted.files >= 1, `${store} counted ${counted.files} files`);
    }

    // ── 2. the gate: filed by the proposal, run by the approval ────────────
    assert.ok(checks.gate.decisionId, "the proposal filed no Decision");
    assert.equal(checks.gate.status, "pending", "the proposal was not pending");
    assert.equal(checks.gate.assetsAfterProposal, 0, "filing the proposal migrated the vault");
    assert.equal(checks.gate.journalAfterProposal, false, "filing the proposal wrote the journal");

    // ── 3. the migration's own result ──────────────────────────────────────
    assert.equal(checks.migrated.assets.length, 6, "the store did not hold one asset per distinct file");
    assert.equal(checks.journal.done, 7, "the journal did not record every moved file");
    assert.equal(checks.readable.readable, checks.readable.of, "an asset in the index has no bytes");
    const morning = checks.migrated.assets.find((asset) => asset.name === "morning.png");
    assert.ok(morning, "the picture lost its name");
    assert.equal(morning.caption, "Light before the house wakes", "the caption did not survive");
    assert.equal(morning.width, 1600, "the width did not survive");
    assert.equal(morning.createdAt, "2026-02-02T08:00:00.000Z", "the createdAt did not survive");
    assert.ok(
      checks.migrated.assets.some((asset) => asset.kind === "pdf" && asset.areaSlugs.includes("health")),
      "a database file was not tagged with its area",
    );
    assert.match(checks.board.blocks.find((block) => block.kind === "image")?.imageId ?? "", /^[0-9a-f-]{36}$/);
    assert.equal(
      checks.board.blocks.find((block) => block.kind === "image")?.imageId,
      morning.id,
      "the vision board's block does not name the migrated picture",
    );
    assert.match(checks.cells.file, /^asset:[0-9a-f-]{36}$/i, "the database cell was not rewritten");
    assert.match(checks.doctrine.markdown, /\]\(asset:[0-9a-f-]{36}\)/i, "the doctrine markdown was not rewritten");
    assert.match(checks.capture.relPath, /^asset:[0-9a-f-]{36}$/i, "the capture was not rewritten");
    assert.match(checks.session.line, /asset:[0-9a-f-]{36}/i, "the session journal was not rewritten");
    assert.ok(!checks.session.line.includes("attachments/chat/"), "the session still names the old path");

    // ── 4. a second run finds nothing ──────────────────────────────────────
    assert.ok(checks.secondRun, "the second run wrote no report");
    assert.equal(checks.secondRun?.moved, 0, "the second run moved a file");
    assert.equal(checks.secondRun?.deduped, 0, "the second run merged a file again");
    assert.equal(checks.secondRun?.missing, 0, "the second run reported the migration as missing files");

    // ── 5. the bad inputs are refused by name, and wrote nothing ───────────
    // The refusal names the file and the reason it could not be read: a bare
    // "invalid JSON" would leave the operator hunting for which file. This one
    // reports what it wrote as well, so the "nothing moved" half is asserted too.
    assert.match(
      checks.refusals.malformedJson.error,
      /images\/library\.json/,
      "malformed JSON was not refused by name",
    );
    assert.match(checks.refusals.malformedJson.error, /not valid JSON/, "the refusal does not say why");
    assert.equal(checks.refusals.malformedJson.assets, 0, "the refused run wrote an asset");
    // These two record what the refused run wrote as well as its words, so the
    // sentence lives on `error` and the "nothing was written" half is asserted.
    if (!checks.refusals.symlink.skipped) {
      assert.match(checks.refusals.symlink.error, /escape\.png/, "the symlink was not refused by name");
      assert.equal(checks.refusals.symlink.assets, 0, "the symlink refusal wrote an asset");
      assert.equal(checks.refusals.symlink.journal, false, "the symlink refusal wrote the journal");
    }
    assert.match(checks.refusals.shaConflict.error, /same-bytes\.png/, "the hash conflict was not refused by name");
    assert.equal(
      checks.refusals.shaConflict.assets,
      checks.refusals.shaConflict.assetsBefore,
      "the hash-conflict refusal added an asset (the vault starts with the ghost row, so the count must not move)",
    );
    assert.match(checks.refusals.unknownArea, /Unknown area/);
    assert.match(checks.refusals.oversize, /25 MB/);
    assert.match(checks.refusals.ghostCell, /not in the store/);
    for (const key of ["html", "svg", "sh", "badUrl", "traversal", "badCell"]) {
      assert.ok(checks.refusals[key], `${key} was not refused (answer: ${checks.refusals[key]})`);
    }

    // ── 6. an interrupted run is finished without duplicating anything ─────
    assert.equal(checks.interruption.killed, true, "the interrupted run was never killed");
    assert.equal(checks.interruption.ok, true, "the resumed run failed");
    assert.equal(
      checks.interruption.assets,
      checks.interruption.distinctExpected,
      `the resumed run left ${checks.interruption.assets} assets for ${checks.interruption.distinctExpected} distinct files`,
    );
    assert.ok(
      (checks.interruption.resumed ?? 0) > 0 || checks.interruption.assetsAtKill === 0,
      "the resumed run did not report what the killed run had already done",
    );

    // ── 7. the page draws the migrated store ──────────────────────────────
    const page = checks.page;
    assert.equal(page.route, "/library");
    assert.equal(page.title, "Library");
    assert.ok(page.count > 0, "the Library page drew an empty store");
    assert.equal(page.cards.length, page.count, "the grid does not hold every asset");
    assert.equal(page.tabs.find((tab) => tab.id === "all")?.count, page.count);
    assert.ok((page.tabs.find((tab) => tab.id === "image")?.count ?? 0) >= 1, "the Images tab counts nothing");
    assert.ok((page.tabs.find((tab) => tab.id === "document")?.count ?? 0) >= 5, "the Documents tab did not include authored vault documents");
    assert.ok((page.tabs.find((tab) => tab.id === "journal")?.count ?? 0) >= 1, "the Daily Journal tab did not include journal entries");
    assert.ok(page.cards.some((card) => card.id === "about-me"), "About Me card is missing from unified Library");
    assert.ok((page.tabs.find((tab) => tab.id === "link")?.count ?? 0) >= 0);
    assert.equal(page.pdfTab.cards, page.tabs.find((tab) => tab.id === "pdf")?.count, "the PDFs tab did not narrow the grid");
    assert.ok(page.areaFilter.cards.length > 0, "the area filter emptied the grid");
    assert.ok(page.areaFilter.cards.length < page.count, "the area filter did not narrow anything");
    assert.equal(page.areaFilter.areaValue, "health");
    assert.deepEqual(page.final.unexpected, [], "the page called unmodelled bridge methods");
    assert.deepEqual(page.consoleErrors, [], "the page logged a console error");
    assert.equal(page.final.grid, true, "the page drew no grid");

    const link = page.cards.find((card) => card.kind === "link");
    assert.ok(link, "the link asset has no card");
    assert.equal(link?.filesize, null, "the link card drew a file size it does not have");
    assert.match(String(link?.link ?? ""), /^https?:\/\//, "the link card draws no url");

    const missing = page.cards.find((card) => /Missing from the vault/.test(card.waiting ?? ""));
    assert.ok(missing, "an asset whose file is gone vanished from the page");
    const decoded = page.cards.find((card) => (card.image?.width ?? 0) > 0);
    assert.ok(decoded, "no picture decoded from the migrated bytes");

    // ── 8. the artifacts are from this run, and they are not flat frames ───
    assert.ok(report.screenshots.length >= 2, "driver wrote too few screenshots");
    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(file), true, `driver wrote no screenshot ${file}`);
      assert.ok(fs.statSync(file).size > 20_000, `screenshot ${file} is probably a blank frame`);
    }
    // A crashed renderer still captures: the PNG is a perfect solid rectangle and
    // weighs 6 KB. Colour count is the only thing that tells a drawn page from a
    // page that threw on mount, so the frame is measured, not just its size.
    const frames = report.frames ?? [];
    assert.equal(frames.length, report.screenshots.length, "a screenshot was not measured");
    for (const frame of frames) {
      assert.ok(
        frame.colours >= 8,
        `${frame.file} is a flat frame (${frame.colours} colour(s), ${frame.bytes} bytes)`,
      );
      assert.ok(frame.width > 200 && frame.height > 200, `${frame.file} is ${frame.width}x${frame.height}`);
    }
  });
});
