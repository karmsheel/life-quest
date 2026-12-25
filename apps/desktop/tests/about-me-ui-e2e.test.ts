import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * About Me, rendered by the real shell in a real layout engine.
 *
 * The claims themselves live in `e2e/about-me.electron.mjs`, which drives the
 * harness; this file runs that driver and refuses a report that does not hold.
 *
 * The feature is a *move* as much as a page: the note about the operator used to
 * be a Settings tab, and it is now a page inside Documents under the Daily
 * Journal. So the rig reads three things at once — the rail's own sections, the
 * page's own box, and the Settings sheet's section list as the app imports it.
 *
 * The rig needs the Vite dev server. With the server down the test skips;
 * `npm run dev` in another terminal brings it up.
 *
 * The artifact is `e2e/artifacts/about-me.json` and the picture beside it:
 * same command, same claims, no eyeballing the app required.
 */

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/about-me.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/about-me.png");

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

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/about-me.electron.mjs")],
      { cwd: desktopRoot, timeout: 150_000 },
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

type SectionPage = {
  id: string | null;
  label: string;
  href: string | null;
  icon: boolean;
  active: boolean;
  indent: number;
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    landingRoute: string | null;
    library: {
      href: string | null;
      active: boolean;
      icon: boolean;
      hasGroup: boolean;
      subpages: string[];
    } | null;
    history?: {
      toggle: string | null;
      items: number;
      diff: string | null;
    };
    settingsIds: string[];
    /** The first write: what it carried, and what the box was showing. */
    afterFirstWrite: { text: string; shown: string | null }[] | null;
    storedAfterFirst: string | null;
    afterIdle: number | null;
    afterClear: { text: string; shown: string | null } | null;
    refused: { error: string | null; status: string | null };
    refusedDraft: string | null;
    screenshot: string | null;
    consoleErrors: string[];
    unexpectedCalls: string[];
  };
};

describe("about me ui e2e", () => {
  it("is a page inside Documents under the Daily Journal, not a Settings tab", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");
    assert.equal(fs.existsSync(SHOT), true, "driver captured no picture of the page");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    // ── the rail: Library is flat and stays active on /documents/about-me ────
    assert.equal(
      report.checks.landingRoute,
      "/documents/about-me",
      `the page is at ${JSON.stringify(report.checks.landingRoute)}`,
    );
    const library = report.checks.library as
      | { href: string | null; active: boolean; icon: boolean; hasGroup: boolean; subpages: string[] }
      | undefined;
    assert.ok(library, "the rail's Home wing carries no Library row");
    assert.ok(
      (library!.href ?? "").endsWith("/library"),
      `Library row points at ${JSON.stringify(library!.href)}`,
    );
    assert.equal(library!.hasGroup, false, "Library should be flat with no nested group");
    assert.deepEqual(library!.subpages, [], "Library should have no nested rail sub-pages");
    assert.equal(library!.icon, true, "Library row has no icon");
    assert.equal(library!.active, true, "Library is not the lit row on /documents/about-me");

    // ── evolution history records updates and renders line diff ──────────────
    const history = report.checks.history as
      | { toggle: string | null; items: number; diff: string | null }
      | undefined;
    assert.ok(history && history.items >= 1, "About Me evolution history recorded no revisions");
    assert.match(String(history?.diff), /Rig/);

    // ── it left Settings ─────────────────────────────────────────────────────
    assert.ok(
      !report.checks.settingsIds.includes("about"),
      `Settings still carries an About section: ${JSON.stringify(report.checks.settingsIds)}`,
    );

    // ── the note saves itself, and the draft survives a refusal ──────────────
    const first = report.checks.afterFirstWrite ?? [];
    assert.equal(first.length, 1, `typing made ${first.length} write(s), not one`);
    assert.match(String(first[0]?.text), /^\*\*Rig\*\*/);
    assert.equal(
      report.checks.storedAfterFirst,
      first[0]?.text,
      "the vault does not hold the note that was typed",
    );
    assert.equal(report.checks.afterIdle, first.length, "an idle page wrote again on its own");
    assert.equal(report.checks.afterClear?.text, "", "clearing the note did not write the empty note");
    assert.match(String(report.checks.refused.error), /refused/i);
    assert.match(String(report.checks.refusedDraft), /^Kept: the vault refuses this\./);
    assert.equal(
      report.checks.screenshot,
      path.join("e2e", "artifacts", "about-me.png"),
      "the driver's screenshot is not the about-me artefact",
    );

    // ── the rig's own hygiene ────────────────────────────────────────────────
    assert.deepEqual(report.checks.unexpectedCalls, []);
    assert.deepEqual(report.checks.consoleErrors, []);
  });
});
