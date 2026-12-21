/**
 * LQ-UX-02 Option B — "Name by job", end to end.
 *
 * The rig (`e2e/chat-job-rename.electron.mjs`) drives the shared chat-panel
 * harness (`e2e/chat-panel.{html,tsx}`) in a real Electron window: the real
 * ChatPanel, ChatsSidebar, ChatSessionsProvider, VaultProvider, router, CSS and
 * layout engine, with only the IPC bridge stubbed. It opens on `/review/weekly`
 * (and then `/chain` with an active Finance area lens) so the suggestion is
 * seeded from the real page context and area.
 *
 * The claims this file restates from the artifact:
 *  - New chat keeps first-question preview naming: a blank chat is created,
 *    sends a question, and shows that question with zero title patches.
 *  - The dock rename field offers "Weekly review" as a quiet suggestion outside
 *    the form (the form still has no Save/Cancel buttons), inside the dock.
 *  - Clicking the suggestion prevents the input blur and commits the title
 *    patch in one press; dock and rail labels both update.
 *  - Reopening the rename field hides the suggestion once it matches the title.
 *  - The rail rename form offers the same suggestion inside the rail, commits
 *    it, and hides it when reopened on the already-named row.
 *  - With Finance as the active area on `/chain`, the suggestion reads
 *    "Finance capture".
 *  - The captured PNGs are this window's own screenshots and non-trivial.
 *
 * Needs the Vite dev server; the bench runner (`lifequest-e2e`) provides it.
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
const ARTIFACTS = path.join(desktopRoot, "e2e/artifacts");
const REPORT = path.join(ARTIFACTS, "chat-job-rename.json");
const SHOTS = ["chat-job-rename.png", "chat-job-rename-area.png"];
const QUESTION = "What did I avoid this week?";
const WEEKLY_JOB = "Weekly review";
const FINANCE_JOB = "Finance capture";

type PatchCall = { id: string; patch?: { title?: string } };
type Suggestion = {
  present: boolean;
  text: string | null;
  ariaLabel: string | null;
  box: { width: number; height: number } | null;
  withinPanel?: boolean;
  withinRail?: boolean;
};
type State = {
  dockLabel: string;
  dockField: { present: boolean; value: string | null; formButtonCount: number };
  dockSuggestion: Suggestion;
  railField: { present: boolean; value: string | null };
  railSuggestion: Suggestion;
  rows: { index: number; label: string; active: boolean; renaming: boolean }[];
  patches: PatchCall[];
  chatCalls: number;
};
type Report = {
  pass: boolean;
  failures: string[];
  checks: { name: string; pass: boolean; detail: unknown }[];
  screenshots: string[];
  newChat: { afterCreate: State; afterSend: State };
  dock: {
    opened: State;
    click: {
      clicked: boolean;
      prevented: boolean;
      focusedBefore: boolean;
      stillFocused: boolean;
    };
    afterApply: State;
    reopened: State;
  };
  rail: {
    opened: State;
    afterApply: State;
    reopened: State;
  };
  area: { opened: State; screenshot: string };
};

let driverTail = "";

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
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    env.ELECTRON_DISABLE_SANDBOX = env.ELECTRON_DISABLE_SANDBOX ?? "1";
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/chat-job-rename.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000, env },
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

describe("chat job-name suggestion", () => {
  it("keeps preview naming and offers a one-click Name by job suggestion", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.mkdirSync(ARTIFACTS, { recursive: true });
    fs.rmSync(REPORT, { force: true });
    for (const name of SHOTS) fs.rmSync(path.join(ARTIFACTS, name), { force: true });

    const exitCode = await runDriver();
    assert.equal(
      fs.existsSync(REPORT),
      true,
      `driver wrote no report artifact${driverTail ? ` — ${driverTail}` : ""}`,
    );
    for (const name of SHOTS) {
      const shot = path.join(ARTIFACTS, name);
      assert.equal(fs.existsSync(shot), true, `the rig wrote no ${name}`);
      assert.ok(
        fs.statSync(shot).size > 10 * 1024,
        `${name} is too small to be the shipped window: ${fs.statSync(shot).size} bytes`,
      );
    }

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, `driver exited ${String(exitCode)}`);

    // 1. New chat keeps first-question preview; no auto-title.
    const created = report.newChat.afterCreate;
    assert.equal(
      created.patches.filter((call) => call.patch?.title).length,
      0,
      "creating a blank chat wrote a title",
    );
    const sent = report.newChat.afterSend;
    assert.equal(sent.dockLabel, QUESTION);
    assert.equal(sent.rows.find((row) => row.active)?.label, QUESTION);
    assert.equal(
      sent.patches.filter((call) => call.patch?.title).length,
      0,
      "sending the first prompt auto-titled the chat",
    );
    assert.ok(sent.chatCalls >= 1, "the prompt never reached the bridge");

    // 2. Dock rename offers the page-seeded job name, outside the form.
    const dock = report.dock;
    assert.equal(dock.opened.dockSuggestion.present, true);
    assert.match(dock.opened.dockSuggestion.text ?? "", /Weekly review/);
    assert.equal(
      dock.opened.dockSuggestion.ariaLabel,
      `Name by job: ${WEEKLY_JOB}`,
    );
    assert.equal(dock.opened.dockField.formButtonCount, 0);
    assert.equal(dock.opened.dockSuggestion.withinPanel, true);

    // 3. One press commits the suggestion and updates both surfaces.
    assert.equal(dock.click.clicked, true);
    assert.equal(dock.click.prevented, true);
    assert.equal(dock.click.stillFocused, true);
    assert.ok(
      dock.afterApply.patches.some(
        (call) => call.id === "harness-new-chat" && call.patch?.title === WEEKLY_JOB,
      ),
      "the dock suggestion did not patch the chat title",
    );
    assert.equal(dock.afterApply.dockLabel, WEEKLY_JOB);
    assert.equal(dock.afterApply.dockField.present, false);
    assert.equal(
      dock.afterApply.rows.find((row) => row.active)?.label,
      WEEKLY_JOB,
    );

    // 4. Reopening hides a suggestion that already matches the title.
    assert.equal(dock.reopened.dockField.present, true);
    assert.equal(dock.reopened.dockField.value, WEEKLY_JOB);
    assert.equal(dock.reopened.dockSuggestion.present, false);

    // 5. The rail rename form offers and applies the same job name.
    const rail = report.rail;
    assert.ok(rail.opened, "the rail rename leg never ran");
    assert.equal(rail.opened.railSuggestion.present, true);
    assert.match(rail.opened.railSuggestion.text ?? "", /Weekly review/);
    assert.equal(
      rail.opened.railSuggestion.ariaLabel,
      `Name by job: ${WEEKLY_JOB}`,
    );
    assert.equal(rail.opened.railSuggestion.withinRail, true);
    assert.ok(
      rail.afterApply.patches.some(
        (call) => call.id === "harness-session-2" && call.patch?.title === WEEKLY_JOB,
      ),
      "the rail suggestion did not patch the second chat's title",
    );
    assert.equal(
      rail.afterApply.rows.some(
        (row) => row.label === WEEKLY_JOB && row.renaming === false,
      ),
      true,
    );
    assert.equal(rail.reopened.railField.value, WEEKLY_JOB);
    assert.equal(rail.reopened.railSuggestion.present, false);

    // 6. An active area scopes the suggestion on its page.
    const area = report.area;
    assert.equal(area.opened.dockSuggestion.present, true);
    assert.match(area.opened.dockSuggestion.text ?? "", /Finance capture/);
    assert.equal(
      area.opened.dockSuggestion.ariaLabel,
      `Name by job: ${FINANCE_JOB}`,
    );

    assert.deepEqual(report.screenshots, SHOTS);
  });
});
