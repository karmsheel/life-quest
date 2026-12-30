/**
 * Electron E2E driver for the dock-bar layouts picker, single-row 4-layout
 * gallery (Agent · Page, Max · Page, Page · Max, Page · Agent), side-by-side
 * Page/Chat zoom steppers with Reset underneath, max-readable agent width, and
 * draggable divider.
 *
 * Writes `e2e/artifacts/layouts.json` and PNG screenshots of the live UI.
 */
import { app, BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(__dirname, "artifacts");
fs.mkdirSync(artifactsDir, { recursive: true });

const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/layouts.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };

const CARD_IDS = [
  "agent-page",
  "max-agent-page",
  "page-max-agent",
  "page-agent",
];
const CARD_LABELS = {
  "agent-page": "Agent · Page",
  "max-agent-page": "Max · Page",
  "page-max-agent": "Page · Max",
  "page-agent": "Page · Agent",
};

const SAMPLE = `(() => {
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
  const styleOf = (el) => (el ? getComputedStyle(el) : null);
  const text = (el) => (el ? (el.textContent || "").replace(/\\s+/g, " ").trim() : "");
  const iconClass = (el) => {
    const svg = el ? el.querySelector("svg") : null;
    if (!svg) return null;
    return Array.from(svg.classList)
      .filter((n) => n.startsWith("lucide-"))
      .join(" ");
  };

  const shell = document.querySelector(".shell");
  const rail = document.querySelector(".nav-rail");
  const main = document.querySelector(".shell__main");
  const chat = document.querySelector(".chat-panel");
  const divider = document.querySelector(".chat-divider");
  const actions = document.querySelector(".chat-panel__actions");
  const trailing = document.querySelector(".window-titlebar__trailing");
  const trigger = document.querySelector('[data-testid="layouts-trigger"]');
  const menu = document.querySelector('[data-testid="layouts-menu"]');

  const cluster = trailing
    ? Array.from(trailing.children).map((el) => ({
        classes: String(el.className || ""),
        testid: el.getAttribute("data-testid"),
        box: box(el),
      }))
    : [];

  const railIconSvg = document.querySelector(".nav-rail__link .nav-rail__icon-wrap svg");
  const dockActions = {
    present: Boolean(actions),
    box: box(actions),
    railIconSize: box(railIconSvg),
    items: actions
      ? Array.from(actions.children).map((el) => ({
          label: el.getAttribute("aria-label"),
          testid: el.getAttribute("data-testid"),
          classes: String(el.className || ""),
          box: box(el),
          iconSize: box(el.querySelector("svg")),
        }))
      : [],
  };

  const cards = menu
    ? Array.from(menu.querySelectorAll(".layouts-menu__card")).map((card) => {
        const testid = card.getAttribute("data-testid") || "";
        const id = testid.startsWith("layout-option-")
          ? testid.slice("layout-option-".length)
          : null;
        return {
          id,
          role: card.getAttribute("role"),
          checked: card.getAttribute("aria-checked"),
          classes: String(card.className || ""),
          text: text(card),
          box: box(card),
        };
      })
    : [];

  const zoomCols = menu
    ? Array.from(menu.querySelectorAll(".layouts-menu__zoom-col")).map((col) => ({
        title: text(col.querySelector(".settings-menu__section-title")),
        box: box(col),
        plusBox: box(col.querySelectorAll(".layouts-menu__zoom-step")[1]),
        resetBox: box(col.querySelector(".layouts-menu__zoom-reset")),
      }))
    : [];

  const pageWrap = document.querySelector(".shell__page");
  const content = document.querySelector(".shell__content");
  const filler = document.querySelector(".stub-page p");
  const zoomValue = document.querySelector('[data-testid="layouts-zoom-value"]');
  const zoomIn = document.querySelector('[data-testid="layouts-zoom-in"]');
  const zoomOut = document.querySelector('[data-testid="layouts-zoom-out"]');
  const zoomReset = document.querySelector('[data-testid="layouts-zoom-reset"]');
  const chatZoomValue = document.querySelector('[data-testid="layouts-chat-zoom-value"]');
  const chatZoomIn = document.querySelector('[data-testid="layouts-chat-zoom-in"]');
  const chatZoomOut = document.querySelector('[data-testid="layouts-chat-zoom-out"]');
  const chatZoomReset = document.querySelector('[data-testid="layouts-chat-zoom-reset"]');

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    shell: shell
      ? {
          className: String(shell.className),
          dataLayout: shell.getAttribute("data-layout"),
          box: box(shell),
        }
      : null,
    rail: rail ? { box: box(rail) } : null,
    main: main ? { box: box(main), display: styleOf(main).display } : null,
    chat: chat ? { box: box(chat), display: styleOf(chat).display } : null,
    divider: { present: Boolean(divider), box: box(divider) },
    trailing: { present: Boolean(trailing), childCount: trailing ? trailing.children.length : 0 },
    cluster,
    dockActions,
    trigger: trigger
      ? {
          found: true,
          testid: trigger.getAttribute("data-testid"),
          label: trigger.getAttribute("aria-label"),
          expanded: trigger.getAttribute("aria-expanded"),
          classes: String(trigger.className || ""),
          icon: iconClass(trigger),
          box: box(trigger),
        }
      : { found: false },
    menu: menu
      ? {
          present: true,
          box: box(menu),
          parentIsBody: menu.parentElement === document.body,
          sectionTitles: Array.from(menu.querySelectorAll(".settings-menu__section-title")).map(text),
          cards,
          activeCards: cards.filter((c) => c.checked === "true").map((c) => c.id),
          zoomCols,
        }
      : { present: false, box: null, parentIsBody: false, sectionTitles: [], cards: [], activeCards: [], zoomCols: [] },
    page: {
      present: Boolean(pageWrap),
      zoom: pageWrap ? styleOf(pageWrap).zoom : null,
      cssWidth: pageWrap ? pageWrap.offsetWidth : null,
      box: box(pageWrap),
      content: content
        ? {
            clientWidth: content.clientWidth,
            scrollWidth: content.scrollWidth,
            overflowX: content.scrollWidth - content.clientWidth,
          }
        : null,
      line: box(filler),
    },
    zoom: {
      present: Boolean(zoomValue),
      value: text(zoomValue),
      inDisabled: zoomIn ? Boolean(zoomIn.disabled) : null,
      outDisabled: zoomOut ? Boolean(zoomOut.disabled) : null,
      resetDisabled: zoomReset ? Boolean(zoomReset.disabled) : null,
      stored: localStorage.getItem("lifequest-page-zoom"),
    },
    chatZoom: {
      present: Boolean(chatZoomValue),
      value: text(chatZoomValue),
      inDisabled: chatZoomIn ? Boolean(chatZoomIn.disabled) : null,
      outDisabled: chatZoomOut ? Boolean(chatZoomOut.disabled) : null,
      resetDisabled: chatZoomReset ? Boolean(chatZoomReset.disabled) : null,
      stored: localStorage.getItem("lifequest-chat-display"),
    },
  };
})()`;

const failures = [];
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}: ${detail}`);
  return Boolean(condition);
};
const near = (a, b, tol = 2) =>
  typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tol;
const hasClass = (state, name) =>
  String(state?.shell?.className ?? "")
    .split(/\s+/)
    .includes(name);

async function main() {
  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: true,
    useContentSize: true,
    backgroundColor: "#141414",
    webPreferences: { contextIsolation: false, nodeIntegration: false },
  });

  const run = (code) => win.webContents.executeJavaScript(code, true);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = async (ms = 220) => {
    await sleep(ms);
    await run("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    return run(SAMPLE);
  };
  const click = async (sel) => {
    const ok = await run(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!ok) throw new Error(`click target missing: ${sel}`);
  };
  const hover = async (sel) => {
    const pt = await run(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (!pt) throw new Error(`hover target missing: ${sel}`);
    win.webContents.sendInputEvent({ type: "mouseMove", x: pt.x, y: pt.y });
    await sleep(220);
  };
  const parkPointer = async () => {
    win.webContents.sendInputEvent({ type: "mouseMove", x: 10, y: 10 });
    await sleep(320);
  };
  const waitFor = async (expr, desc, timeoutMs = 8_000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await run(expr)) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${desc}`);
  };

  const screenshots = [];
  const capture = async (name) => {
    const img = await win.webContents.capturePage();
    const file = path.join(artifactsDir, name);
    fs.writeFileSync(file, img.toPNG());
    screenshots.push(file);
  };

  const states = {};
  let report;

  try {
    await win.loadURL(url);
    await waitFor("Boolean(window.__layoutsHarnessReady)", "harness ready", 25_000);
    await run("window.__layoutsHarnessReady");
    await parkPointer();

    // 1. Initial studio state: dock icons 18x18, Layouts right of Notebox, titlebar has 2 items.
    const initial = (states.initial = await settle());
    check(
      "titlebar trailing has 2 items without layouts",
      initial.trailing.childCount === 2 &&
        !initial.cluster.some((c) => c.testid === "layouts-trigger"),
      JSON.stringify(initial.cluster),
    );
    const items = initial.dockActions.items;
    const noteboxIdx = items.findIndex((i) => i.label === "Notebox");
    const layoutsIdx = items.findIndex((i) => i.testid === "layouts-trigger");
    check(
      "layouts sits immediately to the right of Notebox",
      noteboxIdx >= 0 &&
        layoutsIdx === noteboxIdx + 1 &&
        items[noteboxIdx].box.right <= items[layoutsIdx].box.left + 1,
      JSON.stringify(items.map((i) => i.testid || i.label)),
    );
    const railIcon = initial.dockActions.railIconSize;
    check(
      "all dock action icons match left sidebar icon size (18x18)",
      Boolean(railIcon) &&
        items.every(
          (i) =>
            i.iconSize &&
            near(i.iconSize.width, railIcon.width, 0.5) &&
            near(i.iconSize.height, railIcon.height, 0.5),
        ),
      JSON.stringify({ railIcon, dock: items.map((i) => i.iconSize) }),
    );
    check(
      "initial layout is page-agent (default right)",
      initial.shell.dataLayout === "page-agent" &&
        hasClass(initial, "shell--chat-right") &&
        !hasClass(initial, "shell--layout-max"),
      JSON.stringify(initial.shell),
    );

    // 2. Hover opens popover cleanly above the dock bar; all 4 cards on ONE single line;
    //    Page zoom and Chat zoom side-by-side with Reset underneath each.
    await hover('[data-testid="layouts-trigger"]');
    await waitFor('Boolean(document.querySelector(\'[data-testid="layouts-menu"]\'))', "hover open");
    const menuOpen = (states.menuOpen = await settle());
    check("menu is portalled to body", menuOpen.menu.parentIsBody, "not body");
    check(
      "menu sits above the trigger",
      menuOpen.menu.box.bottom <= menuOpen.trigger.box.top,
      JSON.stringify({ menu: menuOpen.menu.box, trigger: menuOpen.trigger.box }),
    );
    const cards = menuOpen.menu.cards;
    check(
      "four layout cards in exact left-to-right order",
      JSON.stringify(cards.map((c) => c.id)) === JSON.stringify(CARD_IDS) &&
        JSON.stringify(cards.map((c) => c.text)) ===
          JSON.stringify(CARD_IDS.map((id) => CARD_LABELS[id])),
      JSON.stringify(cards.map((c) => ({ id: c.id, text: c.text }))),
    );
    check(
      "all four layout cards sit on a single horizontal line",
      cards.length === 4 &&
        cards.every((c) => near(c.box.top, cards[0].box.top, 2)) &&
        cards[0].box.right <= cards[1].box.left &&
        cards[1].box.right <= cards[2].box.left &&
        cards[2].box.right <= cards[3].box.left,
      JSON.stringify(cards.map((c) => c.box)),
    );
    check(
      "page-agent card is active initially",
      JSON.stringify(menuOpen.menu.activeCards) === JSON.stringify(["page-agent"]),
      JSON.stringify(menuOpen.menu.activeCards),
    );
    const zCols = menuOpen.menu.zoomCols;
    check(
      "Page zoom and Chat zoom sit side by side with Reset inline next to each stepper",
      zCols.length === 2 &&
        zCols[0].title === "Page zoom" &&
        zCols[1].title === "Chat zoom" &&
        near(zCols[0].box.top, zCols[1].box.top, 2) &&
        zCols[0].box.right <= zCols[1].box.left &&
        near(zCols[0].resetBox.top, zCols[0].plusBox.top, 2) &&
        zCols[0].resetBox.left >= zCols[0].plusBox.right &&
        near(zCols[1].resetBox.top, zCols[1].plusBox.top, 2) &&
        zCols[1].resetBox.left >= zCols[1].plusBox.right,
      JSON.stringify(zCols),
    );
    await capture("layouts.png");

    // 3. Page zoom & Chat zoom work independently without closing the popover.
    await click('[data-testid="layouts-zoom-in"]');
    await click('[data-testid="layouts-zoom-in"]');
    await click('[data-testid="layouts-chat-zoom-in"]');
    const zoomed = (states.zoomed = await settle());
    check(
      "zoom steppers update Page (120%) and Chat (110%) while keeping popover open",
      zoomed.menu.present &&
        zoomed.zoom.value === "120%" &&
        zoomed.page.zoom === "1.2" &&
        zoomed.chatZoom.value === "110%" &&
        String(zoomed.chatZoom.stored).includes('"zoom":110') &&
        (zoomed.page.content?.overflowX ?? 999) <= 1,
      JSON.stringify({ zoom: zoomed.zoom, chatZoom: zoomed.chatZoom, page: zoomed.page }),
    );
    await capture("layouts-zoom.png");
    await click('[data-testid="layouts-zoom-reset"]');
    await click('[data-testid="layouts-chat-zoom-reset"]');
    const zoomReset = (states.zoomReset = await settle());
    check(
      "Reset buttons restore both Page and Chat zoom to 100%",
      zoomReset.zoom.value === "100%" &&
        zoomReset.zoom.resetDisabled === true &&
        zoomReset.chatZoom.value === "100%" &&
        zoomReset.chatZoom.resetDisabled === true,
      JSON.stringify({ zoom: zoomReset.zoom, chatZoom: zoomReset.chatZoom }),
    );

    // 4. Page · Max (3rd card): widens chat bar to max readable (clamped so page keeps >=400px),
    //    NOT a 50/50 split, and keeps the divider draggable.
    await click('[data-testid="layout-option-page-max-agent"]');
    const pageMax = (states.pageMax = await settle());
    check(
      "page-max-agent widens chat beyond default and leaves page >= 400px",
      pageMax.shell.dataLayout === "page-max-agent" &&
        hasClass(pageMax, "shell--layout-max") &&
        hasClass(pageMax, "shell--chat-right") &&
        pageMax.chat.box.width > initial.chat.box.width + 150 &&
        pageMax.main.box.width >= 398 &&
        pageMax.divider.present === true,
      JSON.stringify({ shell: pageMax.shell, chat: pageMax.chat.box, main: pageMax.main.box, divider: pageMax.divider }),
    );
    await capture("layouts-page-max-agent.png");

    // 5. Swap side from Page · Max -> Max · Page!
    await click('[data-testid="chat-side-switch"]');
    const maxLeft = (states.maxLeft = await settle());
    check(
      "swap side flips page-max-agent to max-agent-page",
      maxLeft.shell.dataLayout === "max-agent-page" &&
        hasClass(maxLeft, "shell--layout-max") &&
        hasClass(maxLeft, "shell--chat-left") &&
        maxLeft.chat.box.left === maxLeft.rail.box.right &&
        maxLeft.main.box.right === maxLeft.viewport.width &&
        maxLeft.divider.present === true,
      JSON.stringify({ shell: maxLeft.shell, chat: maxLeft.chat.box, main: maxLeft.main.box }),
    );
    await capture("layouts-max-agent-page.png");

    // 6. Drag divider from Max · Page -> smoothly exits max preset into custom width (never frozen!).
    const divBox = maxLeft.divider.box;
    const startX = Math.round(divBox.left + divBox.width / 2);
    const startY = Math.round(divBox.top + divBox.height / 2);
    const targetX = startX - 100;
    win.webContents.sendInputEvent({ type: "mouseMove", x: startX, y: startY });
    await sleep(40);
    win.webContents.sendInputEvent({ type: "mouseDown", x: startX, y: startY, button: "left", clickCount: 1 });
    await sleep(40);
    for (const sx of [startX - 30, startX - 65, targetX]) {
      win.webContents.sendInputEvent({ type: "mouseMove", x: sx, y: startY, button: "left" });
      await sleep(30);
    }
    win.webContents.sendInputEvent({ type: "mouseUp", x: targetX, y: startY, button: "left", clickCount: 1 });
    const dragged = (states.dragged = await settle());
    check(
      "dragging divider from max-agent-page smoothly narrows left chat and widens page",
      !hasClass(dragged, "shell--layout-max") &&
        dragged.chat.box.width < maxLeft.chat.box.width - 50 &&
        dragged.main.box.width > maxLeft.main.box.width + 50,
      JSON.stringify({ before: maxLeft.chat.box.width, after: dragged.chat.box.width }),
    );

    // 7. Pick Agent · Page (far left) and then Page · Agent (far right) -> restores initial boxes.
    await click('[data-testid="layouts-trigger"]');
    await waitFor('Boolean(document.querySelector(\'[data-testid="layouts-menu"]\'))', "open for agent-page");
    await click('[data-testid="layout-option-agent-page"]');
    const agentLeft = (states.agentLeft = await settle());
    check(
      "agent-page puts default-width agent on the left",
      agentLeft.shell.dataLayout === "agent-page" &&
        hasClass(agentLeft, "shell--chat-left") &&
        !hasClass(agentLeft, "shell--layout-max") &&
        agentLeft.chat.box.left === agentLeft.rail.box.right,
      JSON.stringify({ shell: agentLeft.shell, chat: agentLeft.chat.box }),
    );
    await capture("layouts-agent-page.png");

    await click('[data-testid="layouts-trigger"]');
    await waitFor('Boolean(document.querySelector(\'[data-testid="layouts-menu"]\'))', "open for page-agent");
    await click('[data-testid="layout-option-page-agent"]');
    const restored = (states.restored = await settle());
    check(
      "page-agent restores exact initial studio geometry",
      restored.shell.dataLayout === "page-agent" &&
        JSON.stringify(restored.main.box) === JSON.stringify(initial.main.box) &&
        JSON.stringify(restored.chat.box) === JSON.stringify(initial.chat.box),
      JSON.stringify({ restored: restored.chat.box, initial: initial.chat.box }),
    );

    report = {
      url,
      ranAt: new Date().toISOString(),
      viewport: initial.viewport,
      ...states,
      screenshots,
      failures,
      pass: failures.length === 0,
    };
  } catch (err) {
    failures.push(`threw: ${err instanceof Error ? err.message : String(err)}`);
    report = { url, ranAt: new Date().toISOString(), screenshots, failures, pass: false };
  }

  fs.writeFileSync(
    path.join(artifactsDir, "layouts.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  for (const f of failures) console.log(`FAIL ${f}`);
  console.log(report.pass ? "layouts: PASS" : "layouts: FAIL");
  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});
app.whenReady().then(main).catch((err) => {
  console.error(err);
  app.exit(1);
});
