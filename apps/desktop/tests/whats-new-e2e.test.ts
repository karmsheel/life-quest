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

const APP_VERSION = (require("../package.json") as { version: string }).version;
const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/whats-new.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/whats-new.png");
const SHOT_LIGHT = path.join(desktopRoot, "e2e/artifacts/whats-new-light.png");

type Item = { title: string | null; detail: string | null; hasIcon: boolean };
type Section = { kind: string | null; title: string | null; items: Item[] };
type Sample = {
  viewport: { width: number; height: number };
  dialog: {
    role: string | null;
    ariaModal: string | null;
    version: string | null;
    source: string | null;
    box: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null;
    overflowX: boolean;
    body: { scrollHeight: number; clientHeight: number } | null;
  } | null;
  banner: { contours: number; trails: number; stamp: string | null; box: { height: number } | null };
  kicker: string | null;
  title: string | null;
  deck: string | null;
  sections: Section[];
  footerButtons: { label: string; aria: string | null; className: string; disabled: boolean }[];
  active: { id: string | null; text: string } | null;
  allReleases: number;
  closeCount: number;
  bodyOverflow: string;
  theme: string | null;
};

type Screenshot = { file: string; bytes: number; empty: boolean };
type Report = {
  pass: boolean;
  stage: string;
  appVersion: string;
  failures: string[];
  states: { opened: Sample; closed: Sample; reopened: Sample; scrimmed: Sample; light: Sample };
  screenshots: { dark?: Screenshot; light?: Screenshot; studio?: Screenshot };
  pageErrors: string[];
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
      [path.join(desktopRoot, "e2e/whats-new.electron.mjs")],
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

/**
 * The "what's new" panel, end to end: the real dialog, notes renderer, styles
 * and curated release copy, with the page behind it providing only the reopen
 * door the app has no equivalent for.
 *
 * A skipped run — no dev server — is reported as skipped, not as evidence that
 * the panel works.
 */
describe("what's new", () => {
  it("draws the release as a readable sheet and leaves by every door", async (t) => {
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
    assert.equal(report.pass, true, "the rig reported a failure in its artifact");
    assert.equal(exitCode, 0, "the rig reported a failure through its exit code");
    assert.equal(report.appVersion, APP_VERSION, "the rig ran a different build");

    const { opened, closed, scrimmed, light } = report.states;

    // The one surface: a modal that names the update and its own title.
    assert.ok(opened.dialog, "the panel never mounted");
    assert.equal(opened.dialog.role, "dialog", "the panel is not a dialog");
    assert.equal(opened.dialog.ariaModal, "true", "the panel is not modal");
    assert.equal(opened.dialog.version, APP_VERSION, "the panel names another version");
    assert.equal(opened.kicker, `Updated to v${APP_VERSION}`, "the kicker lost the version");
    assert.equal(opened.title, "Here's what's new", "the title is not the shipped one");

    // The cover: drawn contours, not a bitmap.
    assert.ok(
      opened.banner.contours >= 4 && opened.banner.trails === 1,
      `the cover is ${JSON.stringify(opened.banner)}`,
    );
    assert.ok((opened.banner.box?.height ?? 0) >= 90, "the cover is a line, not a band");

    // The notes: sections with marks and headlines, never a wall of text.
    const sections = opened.sections.filter((section) => section.items.length > 0);
    assert.ok(sections.length >= 2, `the notes have ${sections.length} sections`);
    assert.ok(
      sections.every((section) => section.items.every((item) => item.title)),
      "a change has no headline",
    );
    assert.ok(
      sections.every((section) => section.items.every((item) => item.hasIcon)),
      "a change has no mark",
    );
    assert.ok(opened.deck, "the panel has no deck");

    // The two doors and the way out.
    const labels = opened.footerButtons.map((button) => button.label);
    assert.ok(
      labels.includes("All releases") && labels.includes("Got it"),
      `the footer offers ${JSON.stringify(labels)}`,
    );
    assert.equal(opened.bodyOverflow, "hidden", "the page behind the panel still scrolls");
    assert.ok(
      opened.active?.text.includes("Got it"),
      `focus starts on ${JSON.stringify(opened.active)}`,
    );

    // The panel fits the window and does not scroll sideways.
    assert.ok(opened.dialog.box, "the panel has no box");
    assert.ok(
      opened.dialog.box.right <= opened.viewport.width &&
        opened.dialog.box.bottom <= opened.viewport.height,
      `the panel spills: ${JSON.stringify(opened.dialog.box)}`,
    );
    assert.equal(opened.dialog.overflowX, false, "the panel scrolls sideways");

    // Dismissal: Escape, focus returned, scroll restored.
    assert.equal(closed.dialog, null, "Escape did not close the panel");
    assert.equal(closed.closeCount, 1, "Escape did not count one dismissal");
    assert.notEqual(closed.bodyOverflow, "hidden", "the page did not scroll again");
    assert.equal(scrimmed.dialog, null, "the scrim is not a dismissal");
    assert.equal(scrimmed.closeCount, 2, "the scrim dismissal was not counted once");
    assert.equal(
      scrimmed.active?.id,
      "reopen",
      "the caret did not come back to the opener",
    );

    // Both modes drew the panel.
    assert.equal(light.theme, "light", "the light run did not switch the palette");
    assert.ok(light.dialog, "the panel did not survive the light run");

    assert.equal(report.pageErrors.length, 0, "the page logged an error");
    for (const shot of [
      report.screenshots.dark,
      report.screenshots.light,
      report.screenshots.studio,
    ]) {
      assert.ok(shot, "a screenshot is missing from the report");
      assert.ok(fs.existsSync(shot.file), `missing screenshot ${shot.file}`);
      assert.equal(shot.empty, false, `${shot.file} is blank`);
      assert.ok(fs.statSync(shot.file).size > 12_000, `${shot.file} is too small to be the panel`);
    }
    assert.ok(fs.existsSync(SHOT), "the dark PNG is missing");
    assert.ok(fs.existsSync(SHOT_LIGHT), "the light PNG is missing");
    assert.ok(
      fs.existsSync(path.join(desktopRoot, "e2e/artifacts/whats-new-studio.png")),
      "the over-the-studio PNG is missing",
    );
  });
});
