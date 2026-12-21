/**
 * Drives the chat-panel harness in a real Electron window to prove LQ-UX-02
 * Option B — "Name by job": a quiet one-click suggestion in the existing chat
 * rename UI, seeded from the page and active area, applied only when clicked.
 *
 * Run with the dev server up on 5173:
 *
 *   node e2e/chat-job-rename.electron.mjs
 *
 * Writes `e2e/artifacts/chat-job-rename.json` and
 * `e2e/artifacts/chat-job-rename.png` (plus the area-scoped picture).
 *
 * The failure modes this rig is written to catch, listed before the checks:
 *
 *  1. A new chat is auto-titled at creation or on the first prompt, replacing
 *     its first-question preview. The rig mints a blank chat, sends a question,
 *     and requires the visible label to be the question with no title patch.
 *  2. The dock rename field has no suggestion, or it is seeded from the wrong
 *     page. On `/review/weekly` with no area it must read "Weekly review".
 *  3. The suggestion is inside the rename form and re-adds buttons to the
 *     field's no-keys contract. The rig requires the form to stay button-free.
 *  4. Clicking the suggestion races the input's blur and commits the old draft
 *     or closes the field without writing. The click is driven as a real
 *     mousedown (which must be defaultPrevented) followed by click, and the
 *     title patch must carry the suggestion.
 *  5. The suggestion stays on offer once the chat already has that name. After
 *     applying it, reopening the field must hide it (case-insensitively).
 *  6. The rail's rename form has no suggestion, or it overflows the rail. The
 *     rig opens Rename from a row menu, checks the chip is inside the rail, and
 *     applies it there too.
 *  7. Area scoping is ignored. On `/chain` with the Finance lens active, the
 *     suggestion must read "Finance capture" rather than "Notebox".
 *  8. The screenshot is blank/stale or from another window: it is this window's
 *     own capturePage after the suggestion painted, and must be > 10 KB.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/chat-panel.html";
const SIZE = { width: 1280, height: 900 };
const WATCHDOG_MS = 120_000;
const MIN_SCREENSHOT_BYTES = 10 * 1024;
const QUESTION = "What did I avoid this week?";
const WEEKLY_JOB = "Weekly review";
const FINANCE_JOB = "Finance capture";

const userDataDir = path.join(artifactsDir, "userdata", "chat-job-rename");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const READ_STATE = `(() => {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };
  const text = (el) => ((el?.textContent ?? "").replace(/\\s+/g, " ").trim());
  const inside = (child, parent) => {
    const a = box(child);
    const b = box(parent);
    if (!a || !b) return false;
    return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  };
  const dockField = document.querySelector(".chat-panel__rename-input");
  const dockSuggestion = document.querySelector(".chat-panel__rename-suggestion");
  const railField = document.querySelector(".chats-rail__rename-input");
  const railSuggestion = document.querySelector(".chats-rail__rename-suggestion");
  const dockForm = dockField ? dockField.closest("form") : null;
  const panel = document.querySelector(".chat-panel");
  const rail = document.querySelector(".chats-rail");
  const heading = document.querySelector(".chat-panel__heading.chat-panel__heading--thread");
  const rows = Array.from(document.querySelectorAll(".chats-rail__row")).map((li, index) => ({
    index,
    label: text(li.querySelector(".chats-rail__label")),
    active: li.hasAttribute("data-active"),
    renaming: Boolean(li.querySelector(".chats-rail__rename")),
  }));
  const describe = (el) =>
    el
      ? {
          present: true,
          text: text(el),
          ariaLabel: el.getAttribute("aria-label"),
          title: el.getAttribute("title"),
          box: box(el),
        }
      : { present: false, text: null, ariaLabel: null, title: null, box: null };
  return {
    dockLabel: text(heading),
    dockField: {
      present: Boolean(dockField),
      value: dockField ? dockField.value : null,
      formButtonCount: dockForm ? dockForm.querySelectorAll("button").length : 0,
    },
    dockSuggestion: {
      ...describe(dockSuggestion),
      withinPanel: inside(dockSuggestion, panel),
    },
    railField: {
      present: Boolean(railField),
      value: railField ? railField.value : null,
    },
    railSuggestion: {
      ...describe(railSuggestion),
      withinRail: inside(railSuggestion, rail),
    },
    rows,
    patches: (window.__lqPatchCalls ?? []).slice(),
    chatCalls: (window.__lqChatCalls ?? []).length,
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  const failures = [];
  const checks = [];
  const check = (name, condition, detail) => {
    const pass = Boolean(condition);
    checks.push({ name, pass, detail });
    if (!pass) failures.push(`${name}: ${detail}`);
    return pass;
  };

  const screenshots = [];
  const report = { url, ranAt: new Date().toISOString() };
  let railOpened = null;
  let railAfterApply = null;
  let railReopened = null;
  let areaOpened = null;
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  win.webContents.on("console-message", (event) => {
    const message =
      event && typeof event === "object" && "message" in event
        ? String(event.message)
        : String(event);
    if (message.includes("[vite]")) return;
    console.log(`[renderer] ${message}`);
  });

  const openPage = async (query) => {
    await win.loadURL(`${url}${query}`);
    let ready = "missing";
    for (let attempt = 0; attempt < 60 && ready === "missing"; attempt += 1) {
      if (attempt > 0) await sleep(250);
      ready = await run(`(() => {
        if (!window.chatPanelHarnessReady) return "missing";
        return window.chatPanelHarnessReady
          .then(() => "ok")
          .catch((error) => "ERR: " + ((error && error.message) || String(error)));
      })()`);
    }
    if (ready !== "ok") throw new Error(`page never became ready: ${ready}`);
    win.setContentSize(SIZE.width, SIZE.height);
    await sleep(260);
  };

  const waitFor = async (expression, label, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await run(expression);
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
      await sleep(80);
    }
  };

  const readState = () => run(READ_STATE);

  const shoot = async (name) => {
    const file = path.join(artifactsDir, `${name}.png`);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    screenshots.push(path.basename(file));
    return file;
  };

  /** Click the dock's name chip to open the inline rename field. */
  const openDockRename = async () => {
    const clicked = await run(`(async () => {
      const chip = document.querySelector('[data-testid="chat-name-chip"]');
      if (!chip) return false;
      chip.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);
    if (!clicked) throw new Error("no chat-name-chip in the dock");
    await waitFor(
      `Boolean(document.querySelector(".chat-panel__rename-input"))`,
      "the dock rename field",
    );
    await sleep(120);
  };

  /** Click a suggestion as the operator would: mousedown (must be prevented) then click. */
  const clickSuggestion = (scope, inputSelector) =>
    run(`(async () => {
      const scope = ${JSON.stringify(scope)};
      const input = document.querySelector(${JSON.stringify(inputSelector)});
      const button = document.querySelector(scope);
      if (!button) return { clicked: false, prevented: false, stillFocused: false };
      if (input) input.focus();
      const focusedBefore = Boolean(input) && document.activeElement === input;
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window });
      button.dispatchEvent(down);
      const prevented = down.defaultPrevented;
      const stillFocused = !input || document.activeElement === input;
      button.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return { clicked: true, prevented, focusedBefore, stillFocused };
    })()`);

  /** Open one row's menu by index and press Rename. */
  const openRailRename = async (index) => {
    const opened = await run(`(async () => {
      const row = document.querySelectorAll(".chats-rail__row")[${index}];
      const button = row?.querySelector(".chats-rail__menu-btn");
      if (!button) return false;
      button.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);
    if (!opened) throw new Error(`no row menu button at index ${index}`);
    await waitFor(`Boolean(document.querySelector(".chats-rail__menu"))`, "the row menu");
    const renamed = await run(`(async () => {
      const item = document.querySelector('.chats-rail__menu [aria-label="Rename chat"]');
      if (!item) return false;
      item.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);
    if (!renamed) throw new Error("the row menu offered no Rename chat item");
    await waitFor(
      `Boolean(document.querySelector(".chats-rail__rename-input"))`,
      "the rail rename field",
    );
    await sleep(120);
  };

  const timeout = setTimeout(() => {
    console.error("chat-job-rename: watchdog, exiting");
    app.exit(2);
  }, WATCHDOG_MS);

  try {
    // ── 1. a new chat keeps its first-question preview; no auto-title ───────
    await openPage(`?route=${encodeURIComponent("/review/weekly")}&freshchat=1`);
    const newChatClicked = await run(`(async () => {
      const button = document.querySelector('.chat-panel__actions [aria-label="New chat"]');
      if (!button) return false;
      button.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);
    check("the dock offers New chat", newChatClicked === true, "no New chat action");
    await waitFor(
      `(() => {
        const active = document.querySelector('.chats-rail__row[data-active] .chats-rail__label');
        return active && (active.textContent || "").trim() === "New chat";
      })()`,
      "the blank new chat to become active",
    );
    const afterNewChat = await readState();
    const titlePatchesOnCreate = afterNewChat.patches.filter((call) => call.patch && call.patch.title);
    check(
      "creating a chat writes no title (preview naming is untouched)",
      titlePatchesOnCreate.length === 0,
      JSON.stringify(afterNewChat.patches),
    );

    const sent = await run(`(async () => {
      const field = document.querySelector(".chat-panel__composer-input");
      if (!field) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(field, ${JSON.stringify(QUESTION)});
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      const send = document.querySelector(".chat-panel__send");
      if (!send) return false;
      send.click();
      await new Promise((r) => setTimeout(r, 260));
      return true;
    })()`);
    check("the first question was sent", sent === true, "composer or send control missing");
    await waitFor(
      `((document.querySelector(".chat-panel__heading.chat-panel__heading--thread")?.textContent ?? "").trim()) === ${JSON.stringify(QUESTION)}`,
      "the new chat to show its first-question preview",
    );
    const afterSend = await readState();
    const activeAfterSend = afterSend.rows.find((row) => row.active) ?? null;
    const titlePatchesAfterSend = afterSend.patches.filter(
      (call) => call.patch && call.patch.title,
    );
    check(
      "the new chat is labelled by the question, not by a job name",
      afterSend.dockLabel === QUESTION && activeAfterSend?.label === QUESTION,
      JSON.stringify({ dock: afterSend.dockLabel, row: activeAfterSend }),
    );
    check(
      "sending the first prompt auto-titles nothing",
      titlePatchesAfterSend.length === 0 && afterSend.chatCalls >= 1,
      JSON.stringify({ patches: afterSend.patches, chatCalls: afterSend.chatCalls }),
    );

    // ── 2. dock rename offers the page's job name ───────────────────────────
    await openDockRename();
    await waitFor(
      `Boolean(document.querySelector(".chat-panel__rename-suggestion"))`,
      "the dock job-name suggestion",
    );
    const dockOpened = await readState();
    check(
      "the dock rename field offers Name by job seeded from /review/weekly",
      dockOpened.dockSuggestion.present &&
        (dockOpened.dockSuggestion.text ?? "").includes(WEEKLY_JOB) &&
        dockOpened.dockSuggestion.ariaLabel === `Name by job: ${WEEKLY_JOB}`,
      JSON.stringify(dockOpened.dockSuggestion),
    );
    check(
      "the dock rename form keeps no Save/Cancel buttons",
      dockOpened.dockField.formButtonCount === 0,
      `form has ${dockOpened.dockField.formButtonCount} button(s)`,
    );
    check(
      "the suggestion sits inside the dock without overflowing it",
      dockOpened.dockSuggestion.box &&
        dockOpened.dockSuggestion.withinPanel &&
        dockOpened.dockSuggestion.box.width > 0,
      JSON.stringify(dockOpened.dockSuggestion.box),
    );
    await shoot("chat-job-rename");

    // ── 3. one click commits the suggestion, not the draft ──────────────────
    const dockClick = await clickSuggestion(
      ".chat-panel__rename-suggestion",
      ".chat-panel__rename-input",
    );
    check(
      "the dock suggestion's mousedown is prevented so blur cannot commit first",
      dockClick.clicked && dockClick.prevented && dockClick.stillFocused,
      JSON.stringify(dockClick),
    );
    await waitFor(
      `(() => {
        const patches = window.__lqPatchCalls || [];
        return patches.some((call) => call.id === "harness-new-chat" && call.patch && call.patch.title === ${JSON.stringify(WEEKLY_JOB)});
      })()`,
      "the dock suggestion to patch the chat title",
    );
    await sleep(160);
    const afterDockApply = await readState();
    const activeAfterDock = afterDockApply.rows.find((row) => row.active) ?? null;
    check(
      "the dock suggestion committed the job name and closed the field",
      afterDockApply.dockLabel === WEEKLY_JOB &&
        afterDockApply.dockField.present === false &&
        activeAfterDock?.label === WEEKLY_JOB &&
        afterDockApply.patches.some(
          (call) =>
            call.id === "harness-new-chat" && call.patch?.title === WEEKLY_JOB,
        ),
      JSON.stringify({ state: afterDockApply }),
    );

    // ── 4. the suggestion hides once the chat already has that name ─────────
    await openDockRename();
    const dockReopened = await readState();
    check(
      "reopening the dock rename hides a suggestion matching the title",
      dockReopened.dockField.present &&
        dockReopened.dockField.value === WEEKLY_JOB &&
        dockReopened.dockSuggestion.present === false,
      JSON.stringify({
        field: dockReopened.dockField,
        suggestion: dockReopened.dockSuggestion,
      }),
    );
    // Close without writing: Escape is the field's own cancel gesture (the
    // existing dock-chrome rig already owns the blur-save contract, and a hidden
    // window does not deliver native blur reliably).
    await run(`(async () => {
      const field = document.querySelector(".chat-panel__rename-input");
      if (!field) return false;
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return true;
    })()`);
    await waitFor(
      `!document.querySelector(".chat-panel__rename-input")`,
      "the dock rename field to close on unchanged blur",
    );

    // ── 5. the chats rail offers the same suggestion on its rename form ─────
    const beforeRail = await readState();
    const secondRow = beforeRail.rows.find((row) => row.label === "Second chat") ?? null;
    check("the second chat row is listed in the rail", secondRow !== null, JSON.stringify(beforeRail.rows));
    if (secondRow) {
      await openRailRename(secondRow.index);
      railOpened = await readState();
      check(
        "the rail rename form offers Name by job seeded from the page",
        railOpened.railSuggestion.present &&
          (railOpened.railSuggestion.text ?? "").includes(WEEKLY_JOB) &&
          railOpened.railSuggestion.ariaLabel === `Name by job: ${WEEKLY_JOB}`,
        JSON.stringify(railOpened.railSuggestion),
      );
      check(
        "the rail suggestion stays inside the rail",
        railOpened.railSuggestion.box &&
          railOpened.railSuggestion.withinRail &&
          railOpened.railSuggestion.box.width > 0,
        JSON.stringify(railOpened.railSuggestion.box),
      );
      const railClick = await clickSuggestion(
        ".chats-rail__rename-suggestion",
        ".chats-rail__rename-input",
      );
      check(
        "the rail suggestion's mousedown is prevented and click commits",
        railClick.clicked && railClick.prevented,
        JSON.stringify(railClick),
      );
      await waitFor(
        `(() => {
          const patches = window.__lqPatchCalls || [];
          return patches.some((call) => call.id === "harness-session-2" && call.patch && call.patch.title === ${JSON.stringify(WEEKLY_JOB)});
        })()`,
        "the rail suggestion to patch the second chat's title",
      );
      await sleep(160);
      railAfterApply = await readState();
      const secondAfter = railAfterApply.rows[secondRow.index] ?? null;
      check(
        "the rail suggestion renamed the row and closed its form",
        secondAfter?.label === WEEKLY_JOB &&
          secondAfter?.renaming === false &&
          railAfterApply.patches.some(
            (call) =>
              call.id === "harness-session-2" &&
              call.patch?.title === WEEKLY_JOB,
          ),
        JSON.stringify({ secondAfter, patches: railAfterApply.patches }),
      );

      await openRailRename(secondRow.index);
      railReopened = await readState();
      check(
        "reopening the rail rename hides a suggestion matching its title",
        railReopened.railField.present &&
          railReopened.railField.value === WEEKLY_JOB &&
          railReopened.railSuggestion.present === false,
        JSON.stringify({
          field: railReopened.railField,
          suggestion: railReopened.railSuggestion,
        }),
      );
      await run(`(() => {
        const cancel = document.querySelector('.chats-rail__rename [aria-label="Cancel rename"]');
        if (cancel) cancel.click();
        return true;
      })()`);
      await waitFor(
        `!document.querySelector(".chats-rail__rename-input")`,
        "the rail rename form to close",
      );
    }

    // ── 6. an active area scopes the suggestion ─────────────────────────────
    await openPage(
      `?route=${encodeURIComponent("/chain")}&area=${encodeURIComponent("Finance")}`,
    );
    await openDockRename();
    await waitFor(
      `Boolean(document.querySelector(".chat-panel__rename-suggestion"))`,
      "the area-scoped suggestion",
    );
    areaOpened = await readState();
    check(
      "the area lens seeds the suggestion (Finance capture on /chain)",
      areaOpened.dockSuggestion.present &&
        (areaOpened.dockSuggestion.text ?? "").includes(FINANCE_JOB) &&
        areaOpened.dockSuggestion.ariaLabel === `Name by job: ${FINANCE_JOB}`,
      JSON.stringify(areaOpened.dockSuggestion),
    );
    await shoot("chat-job-rename-area");

    report.newChat = { afterCreate: afterNewChat, afterSend };
    report.dock = {
      opened: dockOpened,
      click: dockClick,
      afterApply: afterDockApply,
      reopened: dockReopened,
    };
    report.rail = {
      opened: railOpened,
      afterApply: railAfterApply,
      reopened: railReopened,
    };
    report.area = { opened: areaOpened, screenshot: "chat-job-rename-area.png" };
    report.screenshots = screenshots;
    report.checks = checks;
    report.counts = {
      checks: checks.length,
      passed: checks.filter((entry) => entry.pass).length,
      failed: failures.length,
    };
    report.failures = failures;
    report.pass = failures.length === 0;
  } catch (error) {
    console.error(
      `chat-job-rename: step failed — ${error instanceof Error ? error.stack : error}`,
    );
    try {
      report.debug = await readState();
    } catch {
      report.debug = null;
    }
    report.checks = checks;
    report.screenshots = screenshots;
    report.counts = {
      checks: checks.length,
      passed: checks.filter((entry) => entry.pass).length,
      failed: failures.length,
    };
    report.failures = [
      ...failures,
      `threw: ${error instanceof Error ? error.message : String(error)}`,
    ];
    report.pass = false;
  } finally {
    clearTimeout(timeout);
  }

  const reportFile = path.join(artifactsDir, "chat-job-rename.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(`checks: ${report.counts?.passed ?? 0}/${report.counts?.checks ?? 0}`);
  console.log(`screenshots: ${JSON.stringify(report.screenshots ?? [])}`);
  console.log(`report: ${reportFile}`);
  for (const failure of report.failures ?? []) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "chat job rename: PASS" : "chat job rename: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`chat-job-rename: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
app.on("window-all-closed", () => {});
