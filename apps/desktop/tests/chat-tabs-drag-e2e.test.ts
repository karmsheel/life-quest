/**
 * Drag-to-reorder on the dock's chat tab strip.
 *
 * The rig (`e2e/chat-tabs-drag.electron.mjs`) drags real tabs through Electron's
 * input pipeline against the shipping harness page and writes
 * `e2e/artifacts/chat-tabs-drag.{json,png}`. This wrapper asserts the report.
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
const REPORT = path.join(desktopRoot, "e2e/artifacts/chat-tabs-drag.json");

type TabState = {
  id: string | null;
  label: string;
  pinned: boolean;
  active: boolean;
  dragging: boolean;
};

type State = {
  tabs: TabState[];
  labels: string[];
  ids: string[];
  activeLabel: string | null;
  heading: string;
  reordering: boolean;
  stored: { tabs?: string[]; activeId?: string | null } | null | "malformed";
};

type Report = {
  pass: boolean;
  failures: string[];
  screenshots: string[];
  states: Record<string, State>;
  probes: {
    drags: { from: string; to: string; side: string; labels: string[] }[];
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
      [path.join(desktopRoot, "e2e/chat-tabs-drag.electron.mjs")],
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

describe("chat tab strip drag reorder", () => {
  it("reorders tabs by drag, keeps the pinned band and remembers the order", async (t) => {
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

    const { opened, afterFirstDrag, pinnedClamp, afterClick, restored } =
      report.states;

    assert.deepEqual(
      opened.labels,
      ["Pinned note", "Alpha planning", "Bravo budget", "Charlie retro"],
      "the four tabs did not open in the starting order",
    );
    assert.deepEqual(
      afterFirstDrag.labels,
      ["Pinned note", "Bravo budget", "Charlie retro", "Alpha planning"],
      "dragging Alpha planning past Charlie retro did not reorder the strip",
    );
    assert.equal(
      afterFirstDrag.tabs[0]?.pinned,
      true,
      "the pinned tab did not stay at the head of the strip",
    );
    assert.equal(
      afterFirstDrag.activeLabel,
      "Charlie retro",
      "reordering a tab changed the active chat",
    );
    assert.deepEqual(
      afterFirstDrag.stored && afterFirstDrag.stored !== "malformed"
        ? afterFirstDrag.stored.tabs
        : null,
      afterFirstDrag.ids,
      "the dragged tab order was not written to the strip's remembered storage",
    );

    assert.deepEqual(
      pinnedClamp.labels,
      ["Pinned note", "Charlie retro", "Bravo budget", "Alpha planning"],
      "an unpinned tab dropped on the pin did not land after the pinned band",
    );
    assert.equal(
      pinnedClamp.tabs[0]?.pinned,
      true,
      "the pinned tab lost its leading place after the clamped drag",
    );

    assert.equal(
      afterClick.activeLabel,
      "Alpha planning",
      "a plain click on a tab did not activate it after dragging",
    );
    assert.equal(
      afterClick.heading,
      "Alpha planning",
      "a plain click on a tab did not bring its thread forward",
    );

    assert.deepEqual(
      restored.labels,
      ["Pinned note", "Charlie retro", "Bravo budget", "Alpha planning"],
      "the dragged order did not survive a reload",
    );
    assert.equal(
      restored.activeLabel,
      "Alpha planning",
      "the front tab did not survive a reload in front",
    );

    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(file), true, `driver wrote no screenshot ${file}`);
    }
  });
});
