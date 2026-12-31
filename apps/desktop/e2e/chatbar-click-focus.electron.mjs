/**
 * Drives click-anywhere-in-chatbar-to-focus-composer in a real Electron window
 * against `e2e/chat-panel.html` and writes
 * `e2e/artifacts/chatbar-click-focus.{json,png}`.
 *
 * Failure modes this rig catches:
 *  1. Clicking empty space in the transcript does not focus the composer or
 *     accept immediate typing.
 *  2. Clicking inside the composer box's control row / padding does not focus
 *     the composer.
 *  3. Clicking empty space in the header, tab strip, or bottom action bar does
 *     not focus the composer.
 *  4. Clicking an interactive control (such as the chat rename button) loses
 *     focus to the composer instead of keeping its own input focused.
 *  5. Drag-selecting text in a message loses the selection because the click
 *     handler steals focus to the composer.
 *  6. Clicking in the Notebox (chain) surface does not focus the chain
 *     composer.
 *
 * Exit code 0 = every invariant held.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/chat-panel.html";

const userDataDir = path.join(artifactsDir, "userdata", "chatbar-click-focus");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const DEFAULT_SIZE = { width: 1280, height: 900 };

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  const run = (expression) => win.webContents.executeJavaScript(expression, true);

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function clickAt(x, y) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    win.webContents.sendInputEvent({ type: "mouseMove", x: rx, y: ry });
    win.webContents.sendInputEvent({
      type: "mouseDown",
      x: rx,
      y: ry,
      button: "left",
      clickCount: 1,
    });
    win.webContents.sendInputEvent({
      type: "mouseUp",
      x: rx,
      y: ry,
      button: "left",
      clickCount: 1,
    });
    await wait(80);
  }

  async function typeText(text) {
    for (const ch of text) {
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: ch });
      win.webContents.sendInputEvent({ type: "char", keyCode: ch });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode: ch });
    }
    await wait(80);
  }

  async function blurComposer() {
    await run(`(() => {
      const el = document.activeElement;
      if (el instanceof HTMLElement) el.blur();
      window.getSelection()?.removeAllRanges();
      return document.activeElement === document.body;
    })()`);
    await wait(40);
  }

  async function readFocusState() {
    return run(`(() => {
      const field = document.querySelector(".chat-panel__composer-input");
      const active = document.activeElement;
      return {
        composerPresent: Boolean(field),
        composerFocused: Boolean(field && active === field),
        activeTag: active ? active.tagName.toLowerCase() : null,
        activeClass: active instanceof HTMLElement ? active.className : null,
        activeTestId: active instanceof HTMLElement ? active.getAttribute("data-testid") : null,
        draft: field instanceof HTMLTextAreaElement ? field.value : null,
      };
    })()`);
  }

  let report;
  const timeout = setTimeout(() => {
    console.error("chatbar-click-focus: timed out after 120s");
    app.exit(1);
  }, 120_000);

  try {
    await win.loadURL(url);
    await run("window.chatPanelHarnessReady.then(() => true)");

    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await wait(250);
    win.showInactive();
    win.focus();
    await wait(120);

    // Locate non-interactive points across every region of the chatbar.
    const points = await run(`(() => {
      const panel = document.querySelector(".chat-panel");
      const messages = document.querySelector(".chat-panel__messages");
      const dock = document.querySelector(".chat-panel__composer-dock");
      const header = document.querySelector(".chat-panel__header");
      const tabs = document.querySelector(".chat-panel__tabs");
      const actions = document.querySelector(".chat-panel__actions");
      const pointOf = (el, xFrac = 0.5, yFrac = 0.5) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return null;
        return { x: r.left + r.width * xFrac, y: r.top + r.height * yFrac };
      };
      // Find an empty point inside a container that does not hit a button/link/input.
      const emptyPointIn = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return null;
        const candidates = [
          [0.5, 0.5],
          [0.75, 0.5],
          [0.92, 0.5],
          [0.08, 0.5],
          [0.5, 0.15],
          [0.5, 0.85],
        ];
        for (const [xf, yf] of candidates) {
          const x = r.left + r.width * xf;
          const y = r.top + r.height * yf;
          const hit = document.elementFromPoint(x, y);
          if (hit && el.contains(hit) && !hit.closest("button, a, input, textarea, select, [role='tab'], [role='button']")) {
            return { x, y, hitClass: hit instanceof HTMLElement ? hit.className : null };
          }
        }
        return null;
      };
      return {
        panelPresent: Boolean(panel),
        messages: emptyPointIn(messages) ?? pointOf(messages, 0.5, 0.3),
        composerDock: emptyPointIn(dock),
        header: emptyPointIn(header),
        tabs: emptyPointIn(tabs),
        actions: emptyPointIn(actions),
      };
    })()`);

    check("panel-present", points.panelPresent, "chat-panel did not render");

    const results = {};

    // 1. Click transcript area -> composer focused -> typing goes into draft.
    await blurComposer();
    check("messages-point", Boolean(points.messages), "no clickable point in .chat-panel__messages");
    if (points.messages) {
      await clickAt(points.messages.x, points.messages.y);
      const afterMessages = await readFocusState();
      check(
        "messages-click-focuses",
        afterMessages.composerFocused,
        `expected composer focused after clicking transcript, got ${JSON.stringify(afterMessages)}`,
      );
      await typeText("ready to type");
      const afterType = await readFocusState();
      check(
        "messages-click-accepts-typing",
        afterType.draft === "ready to type",
        `expected draft "ready to type", got ${JSON.stringify(afterType.draft)}`,
      );
      results.messages = { afterMessages, afterType };
    }

    // Take the proof screenshot right here while the composer is focused with typed text.
    const shotPath = path.join(artifactsDir, "chatbar-click-focus.png");
    const img = await win.webContents.capturePage();
    fs.writeFileSync(shotPath, img.toPNG());

    // 2. Click empty space in composer dock row (re-probed after typing so we
    //    never land on the Send button that appeared once the draft was non-empty).
    const composerDockPoint = await run(`(() => {
      const el = document.querySelector(".chat-panel__composer-dock");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      // The row carries the model pills and the add/mic/send controls, so its
      // free space moves with the controls present. Scan the row (centre first,
      // then its padding) for a point that hits nothing interactive.
      for (const yf of [0.5, 0.25, 0.75]) {
        for (let i = 5; i <= 95; i += 1) {
          const x = r.left + r.width * (i / 100);
          const y = r.top + r.height * yf;
          const hit = document.elementFromPoint(x, y);
          if (hit && el.contains(hit) && !hit.closest("button, a, input, textarea, select, [role='button']")) {
            return { x, y, hitClass: hit instanceof HTMLElement ? hit.className : null };
          }
        }
      }
      return null;
    })()`);
    check("composer-dock-point", Boolean(composerDockPoint), "no empty clickable point in .chat-panel__composer-dock");
    if (composerDockPoint) {
      await blurComposer();
      await clickAt(composerDockPoint.x, composerDockPoint.y);
      const state = await readFocusState();
      check(
        "composer-dock-click-focuses",
        state.composerFocused,
        `expected composer focused after clicking composer dock, got ${JSON.stringify(state)}`,
      );
      results.composerDock = { point: composerDockPoint, state };
    }

    // 3. Click empty space in header.
    if (points.header) {
      await blurComposer();
      await clickAt(points.header.x, points.header.y);
      const state = await readFocusState();
      check(
        "header-click-focuses",
        state.composerFocused,
        `expected composer focused after clicking header, got ${JSON.stringify(state)}`,
      );
      results.header = state;
    }

    // 4. Click empty space in tab strip.
    if (points.tabs) {
      await blurComposer();
      await clickAt(points.tabs.x, points.tabs.y);
      const state = await readFocusState();
      check(
        "tabs-click-focuses",
        state.composerFocused,
        `expected composer focused after clicking tab strip, got ${JSON.stringify(state)}`,
      );
      results.tabs = state;
    }

    // 5. Click empty space in bottom action bar.
    if (points.actions) {
      await blurComposer();
      await clickAt(points.actions.x, points.actions.y);
      const state = await readFocusState();
      check(
        "actions-click-focuses",
        state.composerFocused,
        `expected composer focused after clicking action bar, got ${JSON.stringify(state)}`,
      );
      results.actions = state;
    }

    // 6. Clicking an interactive control (chat rename button) keeps rename input focused.
    const renameBtnPoint = await run(`(() => {
      const btn = document.querySelector(".chat-panel__name");
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (renameBtnPoint) {
      await blurComposer();
      await clickAt(renameBtnPoint.x, renameBtnPoint.y);
      await wait(80);
      const renameState = await readFocusState();
      check(
        "rename-button-keeps-rename-focus",
        renameState.activeTestId === "chat-name-input" && !renameState.composerFocused,
        `expected chat-name-input focused, got ${JSON.stringify(renameState)}`,
      );
      results.rename = renameState;
      // Exit rename via Escape.
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await wait(80);
    }

    // 7. Selecting text in a message does not lose selection / steal focus to composer.
    const selectionState = await run(`(() => {
      const msg = document.querySelector(".chat-panel__messages p, .chat-panel__bubble, .chat-panel__prose");
      if (!msg) return { skipped: true };
      const walker = document.createTreeWalker(msg, NodeFilter.SHOW_TEXT);
      let textNode = null;
      while (walker.nextNode()) {
        if ((walker.currentNode.textContent ?? "").trim().length >= 4) {
          textNode = walker.currentNode;
          break;
        }
      }
      if (!textNode) return { skipped: true };
      const el = document.activeElement;
      if (el instanceof HTMLElement) el.blur();
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, Math.min(4, textNode.textContent.length));
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      msg.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const field = document.querySelector(".chat-panel__composer-input");
      return {
        skipped: false,
        selectedText: sel?.toString() ?? "",
        composerFocused: Boolean(field && document.activeElement === field),
      };
    })()`);
    if (!selectionState.skipped) {
      check(
        "text-selection-preserved",
        selectionState.selectedText.length > 0 && !selectionState.composerFocused,
        `expected selection preserved without focusing composer, got ${JSON.stringify(selectionState)}`,
      );
    }
    results.selection = selectionState;

    // 8. Switch to Notebox (chain) surface and verify clicking in chain focuses chain composer.
    const chainBtnPoint = await run(`(() => {
      const btn = document.querySelector("[data-testid='chat-chain-action']") ||
        document.querySelector("button[aria-label*='Notebox']");
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (chainBtnPoint) {
      await clickAt(chainBtnPoint.x, chainBtnPoint.y);
      await wait(120);
      await blurComposer();
      const chainPoint = await run(`(() => {
        const el = document.querySelector(".chat-panel__chain");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height * 0.3 };
      })()`);
      if (chainPoint) {
        await clickAt(chainPoint.x, chainPoint.y);
        const chainFocus = await readFocusState();
        check(
          "chain-click-focuses",
          chainFocus.composerFocused,
          `expected chain composer focused after clicking chain, got ${JSON.stringify(chainFocus)}`,
        );
        results.chain = chainFocus;
      }
    }

    report = {
      pass: failures.length === 0,
      failures,
      points,
      results,
      screenshot: shotPath,
    };
  } catch (err) {
    failures.push(`uncaught: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    report = { pass: false, failures };
  } finally {
    clearTimeout(timeout);
    fs.writeFileSync(
      path.join(artifactsDir, "chatbar-click-focus.json"),
      JSON.stringify(report, null, 2),
    );
    win.destroy();
    app.exit(report?.pass ? 0 : 1);
  }
}

app.whenReady().then(main);
