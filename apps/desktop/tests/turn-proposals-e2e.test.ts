/**
 * The turn inspector, end to end: the chat-panel harness page
 * (`e2e/chat-panel.{html,tsx}?journal=turns`) driven by
 * `turn-proposals.electron.mjs`.
 *
 * The rig writes `e2e/artifacts/turn-proposals.{json,png}`; the assertions below
 * restate the contract from that JSON, so a driver that reports `pass` for a
 * band nobody opened still fails the suite. The claim is the one the analysis
 * filed as LQ-UI-02: the changes a turn proposed are inspectable *in the
 * thread*, with the current text beside the proposed text.
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/turn-proposals.json");
let driverTail = "";
const SHOTS = [
  "turn-proposals-closed.png",
  "turn-proposals-open.png",
  "turn-proposals.png",
];

type ProposalCard = {
  title: string;
  status: string;
  lead: string;
  labels: string[];
  panes: string[];
  fields: string[][];
};

type Band = {
  label: string | null;
  action: string | null;
  expanded: string | null;
  bodyPresent: boolean;
  lineBox: { height: number } | null;
  cardCount: number;
  belowAnswer: boolean | null;
  insideTurn: boolean | null;
  cards: ProposalCard[];
};

type Report = {
  pass: boolean;
  failures: string[];
  atRest: { turns: number; bands: Band[]; reads: number };
  opened: { band: Band; reads: number };
  reopened: { band: Band; reads: number };
  shots: Record<string, string>;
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
      [path.join(desktopRoot, "e2e/turn-proposals.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 240_000,
        env: {
          ...process.env,
          LIFEQUEST_E2E_URL:
            "http://127.0.0.1:5173/e2e/chat-panel.html?journal=turns",
        },
      },
      (error, _stdout, stderr) => {
        driverTail = String(stderr ?? "").trim().split("\n").slice(-4).join(" | ");
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("turn proposals inspector", () => {
  it("offers the turn's proposals in the thread, current beside proposed", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(
      fs.existsSync(REPORT),
      true,
      `driver wrote no report artifact${driverTail ? ` — ${driverTail}` : ""}`,
    );

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    // ── only the turn that filed a Decision offers the band ────────────────
    assert.equal(report.atRest.turns, 3, "the journal's three turns did not render");
    assert.equal(report.atRest.bands.length, 1, "a turn without a proposal drew a band");
    const rest = report.atRest.bands[0];
    assert.equal(rest.label, "2 proposals in this turn");
    assert.equal(rest.action, "Inspect");
    assert.equal(rest.expanded, "false", "the band started open");
    assert.equal(rest.bodyPresent, false, "the band drew its body at rest");
    assert.ok(
      rest.lineBox && rest.lineBox.height <= 34,
      `the collapsed band is ${rest.lineBox?.height}px tall`,
    );
    assert.equal(rest.belowAnswer, true, "the band did not sit under its answer");

    // ── opening shows the record's own current/proposed text ───────────────
    assert.equal(report.opened.band.cardCount, 2);
    assert.equal(report.opened.band.action, "Hide");
    const [card, row] = report.opened.band.cards;
    assert.ok(card, "the opened band drew no proposal");
    assert.match(card.title, /Project rule/);
    assert.equal(card.status, "Waiting for you");
    assert.deepEqual(card.labels, ["Current", "Proposed"]);
    assert.deepEqual(card.panes, [
      "Build at level 1 dev by default.",
      "Build at level 2 dev by default.",
    ]);
    assert.ok(row, "the database proposal did not render");
    assert.equal(row.title, "Transactions row — Woolworths");
    assert.equal(row.lead, "Update a row in Transactions. 1 field would change.");
    assert.deepEqual(row.fields[0], ["Amount", "42.5", "45"]);
    assert.ok(
      report.opened.reads > report.atRest.reads,
      "opening the band did not read the vault's Decisions",
    );

    // ── the status is re-read, not cached from the first open ──────────────
    assert.equal(report.reopened.band.cards[0]?.status, "Approved");
    assert.ok(
      report.reopened.reads > report.opened.reads,
      "reopening the band did not read the list again",
    );

    for (const name of SHOTS) {
      assert.equal(
        fs.existsSync(path.join(desktopRoot, "e2e/artifacts", name)),
        true,
        `the rig wrote no ${name}`,
      );
    }
  });
});
