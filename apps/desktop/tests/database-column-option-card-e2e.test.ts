/**
 * The `add-column-option` Decision card, drawn by the shipped renderer.
 *
 * The engine half of this change is `tests/database-write-policy-e2e.test.ts`
 * (the tool files one pending Decision and the option lands only on approval).
 * This file holds the operator-facing half: the card has to say which column in
 * which table would change, and show the options before and after — an operator
 * approving a schema change must not be reading raw JSON.
 *
 * The rig needs the Vite dev server; with it down the test skips, and
 * `/root/.local/bin/lifequest-e2e <checkout> tests/database-column-option-card-e2e.test.ts`
 * runs it against this checkout rather than whatever is on the bench.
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
const REPORT = path.join(desktopRoot, "e2e/artifacts/database-column-option-card.json");
const PNG = path.join(desktopRoot, "e2e/artifacts/database-column-option-card.png");

type Fixture = {
  target: { type: "database"; domainSlug: string; databaseId: string };
  body: {
    op: string;
    databaseName: string;
    columnId: string;
    columnName: string;
    previousOptions: string[];
    options: string[];
  };
};

const FIXTURE = JSON.parse(
  fs.readFileSync(
    path.join(desktopRoot, "e2e/fixtures/decision-database-column-option.json"),
    "utf8",
  ),
) as Fixture;

type Cell = { text: string; title: string | null };
type CardRow = { field: string; fieldTitle: string | null; cells: Cell[] };

type CardSample = {
  viewport: { width: number; height: number };
  inboxWidth: number | null;
  hasProposal: boolean;
  hasExactProposal: boolean;
  lead: string;
  leads: string[];
  columns: string[];
  rows: CardRow[];
  readable: string;
  exactPayload: string | null;
};

type Report = {
  pass: boolean;
  failures: string[];
  fixture: string[];
  screenshot: string;
  viewport: { width: number; height: number };
  checks: {
    lead: string;
    leadMatchesContract: boolean;
    columns: string[];
    field: string | null;
    now: string | null;
    proposed: string | null;
    leadIsGeneric: boolean;
    dumpedKeys: string[];
    exactPayloadUnchanged: boolean;
    inboxWidth: number | null;
    screenshotBytes: number;
    consoleErrors: string[];
  };
  card: CardSample;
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
      [path.join(desktopRoot, "e2e/database-column-option-card.electron.mjs")],
      { cwd: desktopRoot, timeout: 120_000 },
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

function readReport(): Report {
  return JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
}

describe("add-column-option Decision card", () => {
  it("shows the column and the options before and after, then captures it", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(PNG, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = readReport();
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.deepEqual(report.fixture, ["fixtures/decision-database-column-option.json"]);

    const body = FIXTURE.body;
    const card = report.card;

    // One column, named: the operator knows the table and the column. The card
    // appends its own one-line summary of the change, so the contract is the
    // lead it starts with.
    const wantLead = `Add to the options of the "${body.columnName}" column in ${body.databaseName}.`;
    assert.equal(report.checks.leadMatchesContract, true);
    assert.equal(card.lead.startsWith(wantLead), true, `lead read "${card.lead}"`);
    // The line after it names the change itself: the option being added, not the
    // list's length.
    assert.equal(
      card.lead,
      `${wantLead} Options: adds ${body.options.at(-1)}.`,
      "the one line does not say which option is being added",
    );

    // A schema change is a before/after: the old list and the list approval
    // would store, so "add meditation" cannot hide that a list is replaced.
    assert.deepEqual(card.cellCounts, [2], "the row does not draw both lists");
    const row = card.rows[0];
    assert.ok(row, "the card shows no change row");
    assert.equal(row.field, "Options");
    assert.equal(row.cells[0]?.text, body.previousOptions.join(", "));
    assert.equal(row.cells[1]?.text, body.options.join(", "));
    assert.equal(
      body.options.at(-1),
      "meditation",
      "the fixture's new option is not last — the before/after check proves nothing",
    );
    assert.deepEqual(
      body.options.slice(0, body.previousOptions.length),
      body.previousOptions,
      "the fixture dropped an existing option — this op must never do that",
    );

    // Not the generic JSON card, and the approve path reads the filed body.
    assert.equal(card.hasProposal, true, "the card rendered no structured proposal");
    assert.notEqual(card.lead, "Proposed change", "the card fell through to GenericBody");
    assert.doesNotMatch(card.lead, /^Proposed change\b/);
    assert.deepEqual(report.checks.dumpedKeys, [], "the card dumped raw body keys as fields");
    assert.equal(card.hasExactProposal, true, "the card has no collapsed exact proposal");
    assert.deepEqual(
      JSON.parse(card.exactPayload ?? "null"),
      body,
      "the card rewrote the body it was handed",
    );

    assert.ok(
      report.checks.inboxWidth !== null && report.checks.inboxWidth <= 832,
      `inbox rendered ${report.checks.inboxWidth}px wide, wider than the 52rem column`,
    );

    // The picture is the artifact: taken from the same window that was sampled.
    assert.equal(report.screenshot, "artifacts/database-column-option-card.png");
    assert.equal(fs.existsSync(PNG), true, "driver wrote no screenshot artifact");
    assert.ok(
      fs.statSync(PNG).size > 5_000,
      `screenshot is only ${fs.statSync(PNG).size} bytes — the card probably did not paint`,
    );
    assert.equal(report.checks.screenshotBytes, fs.statSync(PNG).size);
    assert.ok(card.viewport.width > 0);
  });
});
