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
const REPORT = path.join(desktopRoot, "e2e/artifacts/vault-notice.json");

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type Read = {
  box: Box;
  className: string;
  position: string;
  background: string;
  borderTopColor: string;
  borderRadius: string;
  boxShadow: string;
  text: string;
};

type Sample = {
  viewport: { width: number; height: number };
  tokens: { titlebarHeight: number; elevated: string; borderSoft: string };
  titlebar: Box | null;
  trailing: Box | null;
  page: Box | null;
  notice: Read | null;
  strip: Read | null;
  action: { box: Box; text: string; disabled: boolean } | null;
  dismiss: { box: Box; label: string | null } | null;
  overflow: { scrollWidth: number; clientWidth: number };
  snapshotCalls: number;
};

type Report = {
  pass: boolean;
  failures: string[];
  before: Sample;
  raised: Sample;
  narrow: Sample;
  screenshots: string[];
};

/**
 * The vault-notice rig measures the real notice in a real Electron window over
 * the real shell, so it needs the Vite dev server. With the server down the test
 * skips; `npm run dev` in another shell turns it on.
 */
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
      [path.join(desktopRoot, "e2e/vault-notice.electron.mjs")],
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

const overlaps = (a: Box | null, b: Box | null) =>
  Boolean(a && b) &&
  a.left < b.right &&
  a.right > b.left &&
  a.top < b.bottom &&
  a.bottom > b.top;

describe("vault notice (files changed on disk)", () => {
  it("floats under the shell, clears the caption cluster, and both its controls work", async (t) => {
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
    const { raised, before } = report;
    const { viewport, notice, titlebar, trailing, page } = raised;

    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    // Nothing is up until the signal arrives: this rig measures the notice, not
    // a permanent row.
    assert.equal(before.notice, null, "a notice was already on screen");
    assert.equal(before.strip, null, "an old strip was already on screen");

    // The notice is the new card, and the old strip did not come back with it.
    assert.ok(notice, "the change signal raised no .vault-notice");
    assert.equal(raised.strip, null, "the old full-width strip is still rendered");

    // Restated here so the numbers are asserted by the suite, not only inside
    // the driver — and so a regression names the geometry it broke.
    assert.equal(titlebar?.top, 0, "the shell no longer owns the window's top edge");
    assert.ok(
      (notice.box.top ?? 0) > 0,
      "the notice sits above the shell instead of over it",
    );
    assert.ok(
      notice.box.top >= (titlebar?.bottom ?? 0),
      `the notice is under the caption strip (top ${notice.box.top} vs strip bottom ${titlebar?.bottom})`,
    );
    assert.equal(
      overlaps(notice.box, trailing),
      false,
      "the notice overlaps the titlebar's trailing cluster",
    );

    // A benign warning must not move the page the operator is reading.
    assert.deepEqual(
      page,
      before.page,
      "the notice reflowed the shell: the page's box changed when it appeared",
    );

    // A notice, not a second titlebar.
    assert.equal(notice.position, "fixed", "the notice is in the layout flow");
    assert.ok(
      notice.box.width <= viewport.width * 0.75,
      `the notice still spans the window (${notice.box.width}px of ${viewport.width}px)`,
    );
    assert.ok(
      notice.box.height <= 72,
      `the notice is a bar, not a notice (${notice.box.height}px tall)`,
    );

    // The surface contract: the elevated panel token, no invented colour.
    assert.equal(
      notice.background,
      raised.tokens.elevated,
      "the notice is not on --bg-elevated",
    );

    // The sentence the wiki names, and the two controls it promises.
    assert.ok(
      notice.text.includes("Files changed on disk"),
      `the notice lost its sentence: "${notice.text}"`,
    );
    assert.equal(raised.action?.text, "Reload", "the notice offers no Reload");
    assert.ok(Boolean(raised.dismiss?.label), "the notice cannot be dismissed");

    // Both controls, proven on the shipping path: Reload re-reads, Dismiss does
    // not.
    assert.ok(
      raised.snapshotCalls >= 1,
      "the harness never saw the vault re-read",
    );

    assert.ok(
      raised.overflow.scrollWidth <= raised.overflow.clientWidth,
      `the notice spills sideways: ${raised.overflow.scrollWidth}px in ${raised.overflow.clientWidth}px`,
    );

    // The narrow window: the notice has to fit and keep clear of the cluster.
    const narrow = report.narrow;
    assert.ok(narrow.notice, "the narrow window raised no notice");
    assert.ok(
      narrow.notice.box.left >= 0 && narrow.notice.box.right <= narrow.viewport.width,
      `the notice leaves the narrow window (${JSON.stringify(narrow.notice.box)})`,
    );
    assert.ok(
      narrow.notice.box.top >= (narrow.titlebar?.bottom ?? 0),
      "the notice is under the caption strip in the narrow window",
    );

    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(file), true, `driver wrote no screenshot ${file}`);
    }
  });
});
