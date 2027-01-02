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
const REPORT = path.join(desktopRoot, "e2e/artifacts/define-wing.json");

type Link = { label: string; href: string | null; active: boolean };
type BlameRow = {
  revision: string | null;
  gutter: string | null;
  hasOriginCard: boolean;
  quote: string | null;
  sourceLink: string | null;
};
type Commit = {
  version: string | null;
  quote: string | null;
  source: string | null;
};
type State = {
  route: string | null;
  search: string;
  tabs: { label: string; selected: boolean }[];
  activeTab: string | null;
  rail: Link[];
  pageHeading: string | null;
  areaTabs: { label: string | null; selected: boolean }[];
  commits: Commit[];
  blameRows: BlameRow[];
  proseDiff: {
    present: boolean;
    addedCount: number;
    removedCount: number;
    bannerQuote: string | null;
  } | null;
  atlasCards: (string | null)[];
  visionOutlinePresent: boolean;
  idealSceneTitle: string | null;
  errors: string[];
  overflow: { scrollWidth: number; clientWidth: number };
};

type Report = {
  pass: boolean;
  failures: string[];
  expectations: {
    WING_TABS: string[];
    HOME_RAIL: string[];
    DEFINE_RAIL: string[];
  };
  states: Record<string, State>;
  screenshots: string[];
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
      [path.join(desktopRoot, "e2e/define-wing.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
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

const labels = (links: Link[]) => links.map((link) => link.label);
const tabLabels = (state: State) => state.tabs.map((tab) => tab.label);

describe("define wing (5 broken-out pages, unified Vision, Evolution Ledger, Blame Margin, Prose Diff)", () => {
  it("renders the 5 Define pages, git-blame paragraph attribution, inline prose diff, and unified Vision", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    const { WING_TABS, DEFINE_RAIL } = report.expectations;
    const {
      home,
      beliefs,
      blame,
      proseDiff,
      atlas,
      visionCore,
      visionScene,
      redirected,
    } = report.states;

    assert.deepEqual(tabLabels(home), WING_TABS);
    assert.equal(beliefs.route, "/beliefs");
    assert.deepEqual(labels(beliefs.rail), DEFINE_RAIL);
    assert.equal(beliefs.commits.length, 2);

    // Paragraph-level git-blame attribution
    assert.equal(blame.blameRows.length, 2);
    assert.equal(blame.blameRows[0]?.revision, "1");
    assert.equal(blame.blameRows[1]?.revision, "2");
    assert.equal(blame.blameRows[1]?.hasOriginCard, true);

    // Inline word-level tracked-changes prose diff
    assert.equal(proseDiff.proseDiff?.present, true);
    assert.ok((proseDiff.proseDiff?.addedCount ?? 0) > 0);
    assert.ok((proseDiff.proseDiff?.removedCount ?? 0) > 0);

    // Compare All Areas (Atlas Matrix)
    assert.equal(atlas.atlasCards.length, 2);

    // Unified Vision (Core Vision + Ideal State + Visual Boards)
    assert.equal(visionCore.visionOutlinePresent, true);
    assert.equal(visionScene.idealSceneTitle, "A Tuesday in 2029");
    assert.equal(redirected.route, "/vision");
    assert.equal(redirected.activeTab, "Define");

    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(file), true, `driver wrote no screenshot ${file}`);
    }
  });
});
