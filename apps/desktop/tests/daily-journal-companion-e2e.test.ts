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
const REPORT = path.join(desktopRoot, "e2e/artifacts/daily-journal-companion.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/daily-journal-companion.png");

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
      [path.join(desktopRoot, "e2e/daily-journal-companion.electron.mjs")],
      { cwd: desktopRoot, timeout: 90_000 },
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

describe("daily journal companion, library rail reorg, and focus mode link", () => {
  it("renders the two-column calendar companion, nests Documents/Daily Journal/About Me under Library, and navigates from Focus Mode", async (t) => {
    if (!(await devServerUp())) {
      t.skip("Vite dev server not running on 5173");
      return;
    }

    const code = await runDriver();
    assert.equal(code, 0, "Electron driver exited cleanly");
    assert.ok(fs.existsSync(REPORT), "JSON report artifact exists");
    assert.ok(fs.existsSync(SHOT), "PNG screenshot artifact exists");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8"));
    const { pageSample } = report;

    // 1. Two-column Option 2 layout: companion sits beside (to the right of) the compose column.
    assert.ok(pageSample.composeBox, "compose column rendered");
    assert.ok(pageSample.companionBox, "companion column rendered");
    assert.ok(
      pageSample.companionBox.left >= pageSample.composeBox.right - 2,
      `companion (${pageSample.companionBox.left}) should sit to the right of compose (${pageSample.composeBox.right})`,
    );

    // 2. Calendar has visible written-day dots and recents carry prose excerpts.
    assert.ok(pageSample.visibleDots >= 2, "calendar shows dots for written days");
    assert.ok(pageSample.recents.length >= 2, "recents feed lists written days");
    assert.ok(
      pageSample.recents.some((r: { excerpt: string | null }) => Boolean(r.excerpt)),
      "recents rows include single-line prose excerpts",
    );

    // 3. Year jump pills switch the calendar to the chosen previous year.
    assert.ok(pageSample.yearPills.length >= 2, "year jump pills include current and previous year");
    assert.ok(
      typeof report.afterYearJump === "string" &&
        report.afterYearJump.includes(report.prevYear),
      `clicking ${report.prevYear} pill should switch calendar month (got ${report.afterYearJump})`,
    );

    // 4. Library rail section contains Documents, Daily Journal, and About Me; only Daily Journal is active.
    assert.equal(pageSample.libraryOpen, "true", "Library section opens on Daily Journal route");
    assert.deepEqual(
      pageSample.libSubpages.map((p: { id: string }) => p.id),
      ["documents", "daily-journal", "about-me"],
    );
    const activeSubs = pageSample.libSubpages.filter((p: { active: boolean }) => p.active);
    assert.deepEqual(
      activeSubs.map((p: { id: string }) => p.id),
      ["daily-journal"],
      "only Daily Journal should be lit active under Library",
    );

    // 5. Narrow window: the companion becomes a horizontal strip ABOVE the editor.
    const narrow = report.narrowSample;
    assert.ok(narrow?.companionBox, "narrow companion rendered");
    assert.ok(narrow?.composeBox, "narrow compose rendered");
    assert.ok(
      narrow.companionBox.bottom <= narrow.composeBox.top + 2,
      `narrow companion (bottom ${narrow.companionBox.bottom}) should sit above compose (top ${narrow.composeBox.top})`,
    );
    assert.ok(
      narrow.companionBox.width > narrow.companionBox.height,
      `narrow companion (${narrow.companionBox.width}x${narrow.companionBox.height}) should be a horizontal block`,
    );
    assert.ok(
      narrow.calBox && narrow.recentsBox && narrow.calBox.right <= narrow.recentsBox.left + 2,
      "narrow companion lays calendar beside recents inside the strip",
    );
    assert.equal(narrow.recentListDirection, "row", "narrow recents scroll horizontally as day cards");
    assert.ok(
      fs.existsSync(
        path.join(desktopRoot, "e2e/artifacts/daily-journal-companion-narrow.png"),
      ),
      "narrow PNG screenshot artifact exists",
    );

    // 6. Focus mode "Full journal" button navigates from /notes/focus to /documents/daily-journal.
    assert.equal(report.focusBtnReady, true, "Focus mode renders Full journal button");
    assert.equal(
      report.pathAfterOpenJournal,
      "/documents/daily-journal",
      "clicking Full journal navigates to /documents/daily-journal",
    );

    // 6. Clean console and bridge calls.
    assert.deepEqual(report.unexpectedCalls, [], "no unmodelled bridge calls");
    assert.deepEqual(report.consoleErrors, [], "no console errors");
  });
});
