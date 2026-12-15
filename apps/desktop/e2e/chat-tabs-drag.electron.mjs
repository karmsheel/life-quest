/**
 * Drives the chat-tabs harness in a real Electron window and drags tabs with
 * real pointer input to prove the browser's tab-reorder gesture.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/chat-tabs-drag.electron.mjs
 *
 * Leaves `e2e/artifacts/chat-tabs-drag.json` and two screenshots. The wrapper
 * `tests/chat-tabs-drag-e2e.test.ts` asserts the report.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const baseUrl =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/chat-tabs.html";
const SIZE = { width: 1280, height: 900 };

const SAMPLE = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const tabs = Array.from(document.querySelectorAll(".chat-panel__tab")).map((tab) => {
    const main = tab.querySelector("[role=tab]");
    return {
      id: tab.getAttribute("data-tab-id"),
      label: text(tab.querySelector(".chat-panel__tab-label")),
      pinned: tab.getAttribute("data-pinned") === "true",
      active: tab.classList.contains("chat-panel__tab--active"),
      dragging: tab.getAttribute("data-dragging") === "true",
      box: (() => {
        const r = tab.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      })(),
      mainBox: (() => {
        const r = main ? main.getBoundingClientRect() : null;
        return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null;
      })(),
    };
  });
  const strip = document.querySelector(".chat-panel__tabs");
  let stored = null;
  try {
    const raw = window.localStorage.getItem("lifequest.companion.openTabs");
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    stored = "malformed";
  }
  return {
    tabs,
    labels: tabs.map((tab) => tab.label),
    ids: tabs.map((tab) => tab.id),
    activeLabel: tabs.find((tab) => tab.active)?.label ?? null,
    heading: text(document.querySelector(".chat-panel__heading--thread")),
    reordering: strip?.getAttribute("data-reordering") === "true",
    stored,
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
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
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const settle = async (ms = 240) => {
    await wait(ms);
    await run(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))",
    );
    return run(SAMPLE);
  };

  const failures = [];
  const check = (name, ok, detail = "") => {
    if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
  };

  const states = {};
  const probes = { drags: [] };
  const screenshots = [];

  const shot = async (name) => {
    const image = await win.webContents.capturePage();
    const file = path.join(artifactsDir, `chat-tabs-drag-${name}.png`);
    fs.writeFileSync(file, image.toPNG());
    screenshots.push(file);
    return file;
  };

  const middleClickSidebarRow = (label) =>
    run(`(async () => {
      const row = Array.from(document.querySelectorAll(".chats-rail__row")).find(
        (li) => (li.querySelector(".chats-rail__label")?.textContent || "").trim() === ${JSON.stringify(label)}
      );
      const button = row?.querySelector(".chats-rail__row-main");
      if (!button) return false;
      button.dispatchEvent(new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }));
      button.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      return true;
    })()`);

  const attachDebugger = () => {
    const wc = win.webContents;
    if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
  };

  const mouse = async (type, x, y, buttons = 0, button = "left") => {
    await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button: type === "mouseMoved" && buttons === 0 ? "none" : button,
      buttons,
      clickCount: type === "mousePressed" || type === "mouseReleased" ? 1 : 0,
    });
  };

  const tabPoint = async (label, side = "center") => {
    const info = await run(`(() => {
      const tab = Array.from(document.querySelectorAll(".chat-panel__tab")).find(
        (el) => (el.querySelector(".chat-panel__tab-label")?.textContent || "").trim() === ${JSON.stringify(label)}
      );
      const main = tab?.querySelector("[role=tab]");
      if (!tab || !main) return null;
      const r = main.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    })()`);
    if (!info) return null;
    const x =
      side === "left"
        ? info.left + 4
        : side === "right"
          ? info.right - 4
          : (info.left + info.right) / 2;
    return { x, y: (info.top + info.bottom) / 2, info };
  };

  /**
   * Press a tab, move the pointer in small steps to a point on another tab and
   * release. The pointer goes through Chromium's real input pipeline, so the
   * app sees the same pointerdown/move/up sequence a hand produces.
   */
  const dragTab = async (fromLabel, toLabel, toSide, options = {}) => {
    const from = await tabPoint(fromLabel);
    const to = await tabPoint(toLabel, toSide);
    if (!from || !to) return { ok: false, reason: "missing tab point" };
    const steps = options.steps ?? 14;
    await mouse("mouseMoved", from.x, from.y, 0, "none");
    await wait(30);
    await mouse("mousePressed", from.x, from.y, 1);
    await wait(30);
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      await mouse("mouseMoved", x, y, 1);
      await wait(18);
    }
    const mid = await run(SAMPLE);
    if (options.midShot) await shot(options.midShot);
    const midProbe = {
      from: fromLabel,
      to: toLabel,
      side: toSide,
      reordering: mid.reordering,
      dragging: mid.tabs.filter((tab) => tab.dragging).map((tab) => tab.label),
      previewLabels: mid.labels,
    };
    await mouse("mouseReleased", to.x, to.y, 0, "left");
    await wait(120);
    const after = await settle(240);
    probes.drags.push({ ...midProbe, labels: after.labels, ids: after.ids });
    return { ok: true, mid: midProbe, after };
  };

  const clickTab = async (label) => {
    const point = await tabPoint(label);
    if (!point) return { ok: false, reason: "missing tab" };
    await mouse("mouseMoved", point.x, point.y, 0, "none");
    await wait(30);
    await mouse("mousePressed", point.x, point.y, 1);
    await wait(30);
    await mouse("mouseReleased", point.x, point.y, 0, "left");
    await wait(120);
    return { ok: true, state: await settle(240) };
  };

  const timeout = setTimeout(() => {
    fs.writeFileSync(
      path.join(artifactsDir, "chat-tabs-drag.json"),
      `${JSON.stringify({ url: baseUrl, failures: [...failures, "timed out after 90s"], pass: false }, null, 2)}\n`,
    );
    app.exit(1);
  }, 90_000);

  let report;
  try {
    await win.loadURL(baseUrl);
    await run("window.chatTabsHarnessReady.then(() => true)");
    win.setContentSize(SIZE.width, SIZE.height);
    win.showInactive();
    await settle(320);
    attachDebugger();

    const landing = await settle(260);
    states.landing = landing;
    check(
      "landing opens the pinned tab and the newest chat",
      landing.labels.join("/") === "Pinned note/Alpha planning",
      JSON.stringify(landing.labels),
    );

    check(
      "opened Bravo in a second unpinned tab",
      await middleClickSidebarRow("Bravo budget"),
      "no Bravo row",
    );
    await settle(240);
    check(
      "opened Charlie in a third unpinned tab",
      await middleClickSidebarRow("Charlie retro"),
      "no Charlie row",
    );
    const opened = await settle(260);
    states.opened = opened;
    check(
      "four tabs are open before the drag",
      opened.labels.join("/") ===
        "Pinned note/Alpha planning/Bravo budget/Charlie retro",
      JSON.stringify(opened.labels),
    );

    // 1 — drag the first unpinned tab past the last tab in the strip.
    const firstDrag = await dragTab("Alpha planning", "Charlie retro", "right", {
      midShot: "mid-drag",
    });
    states.afterFirstDrag = firstDrag.after;
    check(
      "dragging Alpha past Charlie reorders the unpinned tabs",
      firstDrag.ok &&
        firstDrag.after.labels.join("/") ===
          "Pinned note/Bravo budget/Charlie retro/Alpha planning",
      JSON.stringify({ mid: firstDrag.mid, after: firstDrag.after?.labels }),
    );
    check(
      "the dragged tab lifts while the drag is held",
      firstDrag.mid?.reordering === true &&
        firstDrag.mid?.dragging.join("/") === "Alpha planning",
      JSON.stringify(firstDrag.mid),
    );
    check(
      "a drag does not activate another tab",
      firstDrag.after.activeLabel === "Charlie retro",
      JSON.stringify({ active: firstDrag.after.activeLabel }),
    );
    check(
      "the dragged order is remembered in the strip's storage",
      firstDrag.after.stored?.tabs?.join("/") ===
        firstDrag.after.ids.join("/") &&
        firstDrag.after.stored?.tabs?.join("/") ===
          "chat-pinned/chat-bravo/chat-charlie/chat-alpha",
      JSON.stringify(firstDrag.after.stored),
    );
    await shot("after-drag");

    // 2 — drag an unpinned tab onto the pinned tab: it lands at the head of
    // its own band, never above the pin.
    const pinDrag = await dragTab("Charlie retro", "Pinned note", "left");
    states.pinnedClamp = pinDrag.after;
    check(
      "an unpinned tab dropped on the pin stays after the pinned band",
      pinDrag.ok &&
        pinDrag.after.labels.join("/") ===
          "Pinned note/Charlie retro/Bravo budget/Alpha planning" &&
        pinDrag.after.tabs[0]?.pinned === true,
      JSON.stringify(pinDrag.after?.labels),
    );

    // 3 — a plain click still activates the tab after drags have happened.
    const click = await clickTab("Alpha planning");
    states.afterClick = click.state;
    check(
      "a plain tab click still activates that chat",
      click.ok &&
        click.state.activeLabel === "Alpha planning" &&
        click.state.heading === "Alpha planning",
      JSON.stringify({ active: click.state?.activeLabel, heading: click.state?.heading }),
    );

    // 4 — reload with the profile's memory kept: the dragged order and front
    // tab come back as the strip was left.
    await win.loadURL(`${baseUrl}?keep=1`);
    await run("window.chatTabsHarnessReady.then(() => true)");
    const restored = await settle(420);
    states.restored = restored;
    check(
      "the dragged tab order survives a reload",
      restored.labels.join("/") ===
        "Pinned note/Charlie retro/Bravo budget/Alpha planning",
      JSON.stringify({ labels: restored.labels, stored: restored.stored }),
    );
    check(
      "the front tab comes back in front",
      restored.activeLabel === "Alpha planning",
      JSON.stringify({ active: restored.activeLabel }),
    );
    await shot("restored");

    report = {
      url: baseUrl,
      ranAt: new Date().toISOString(),
      states,
      probes,
      screenshots,
      failures,
      pass: failures.length === 0,
    };
  } catch (error) {
    report = {
      url: baseUrl,
      ranAt: new Date().toISOString(),
      states,
      probes,
      screenshots,
      failures: [
        ...failures,
        `threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      ],
      pass: false,
    };
  } finally {
    clearTimeout(timeout);
  }

  fs.writeFileSync(
    path.join(artifactsDir, "chat-tabs-drag.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  for (const failure of report.failures ?? []) console.error(`FAIL ${failure}`);
  console.log(`chat-tabs-drag: ${report.pass ? "pass" : "fail"}`);
  app.exit(report.pass ? 0 : 1);
}

app.whenReady().then(main);
