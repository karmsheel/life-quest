/**
 * Drives the Act page's task board in a real Electron window and turns what the
 * page actually renders into `e2e/artifacts/task-board.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/task-board.electron.mjs
 *
 * Exit code 0 = every claim held. The JSON report and the screenshots are the
 * repeatable artifact.
 *
 * The shipped board (v0.5.0 Act wing redesign) has two views, toggled from the
 * board's own heading:
 *
 *   Triage Split (default) — the three execution columns (In-progress, Today,
 *   This week) on the left and a tabbed Supply rail (Backlog, 30d, Done,
 *   Recurring) on the right. Narrow sheets stack the rail under the active
 *   columns through the sheet's own container query.
 *
 *   Horizon Ledger — six stacked horizon lanes with a persistent Selected Task
 *   inspector. Done starts collapsed.
 *
 * The claims, and what makes each falsifiable:
 *
 *  1. `page-order`   — the page's header comes before the board. The board is the
 *                      page's working surface, not a thing above the page's name;
 *                      reading `.act-page`'s children in DOM order is the claim.
 *  2. `page-trimmed` — the Strategy badge and the Execution brief section are
 *                      gone from the page, while the agent and activity sections
 *                      remain.
 *  3. `triage-split` — the default view is the Triage Split: three active
 *                      columns in order In-progress 1, Today 2, This week 2; the
 *                      Supply rail holds Backlog (4), 30d (1), Done (1),
 *                      Recurring (0); the view toggle reads Triage Split /
 *                      Horizon Ledger; the board count reads 11.
 *  4. `supply-tabs`  — each Supply tab shows its own horizon and only its own:
 *                      30d shows t-month, Done shows t-savings, Recurring shows
 *                      the standing-schedules panel (never cards), Backlog
 *                      shows its four cards again.
 *  5. `ledger-view`  — the Horizon Ledger toggle draws six lanes in order
 *                      In-progress, Today, This week, Next 30 days, Backlog,
 *                      Done with counts 1, 2, 2, 1, 4, 1; Done starts collapsed
 *                      and expands to its one row; selecting a row updates the
 *                      Selected Task inspector, whose editor carries the column
 *                      select and whose Send to agent control is the raised key;
 *                      toggling back restores the Triage Split.
 *  6. `card-anatomy` — every card is a title, a 3-dot menu and its own metadata;
 *                      no card carries a bare Column select or a bare Delete on its
 *                      face, and the dangling goal says "Missing goal" in the
 *                      destructive ink. Card and column radii are the design's
 *                      studio sheet's 2px step.
 *  7. `card-title-scale` — a card's title renders at exactly the column heading's
 *                      computed size, card by card, and every column agrees.
 *  8. `agent-origin` — exactly one card (the agent-seeded one) wears the
 *                      "Added by agent" mark and tooltip.
 *  9. `send-agent-control` — every card offers the compact foot button with the
 *                      Send glyph first, the visible label "Send to agent", and
 *                      an accessible name that leads with its visible label; the
 *                      label fits inside the card.
 * 10. `menu` / `menu-outside` / `menu-escape` — the 3-dot opens a `role="menu"`
 *                      with Edit details and Delete (last, destructive), a press
 *                      outside closes it, and Escape closes it and returns focus
 *                      to its trigger.
 * 11. `send-agent-confirm` / `send-agent-cancel` / `send-agent` /
 *     `send-agent-failure` — pressing Send to agent asks first, explains the new
 *                      session, cancelling starts nothing, confirming creates ONE
 *                      new chat named for the task and hands it the task id with
 *                      a move_task-to-done gate; a refused session prints the
 *                      failure on the board.
 * 12. `delete`      — Delete is reached only through the menu, sends exactly one
 *                      `deleteTask`, and the card leaves the board as the vault
 *                      applies it — the Done tab falls from 1 to 0.
 * 13. `edit-open` / `edit-move` — Edit details opens the card's editor, where the
 *                      Column select lives; changing it sends one `updateTask` and
 *                      the card moves to that column.
 * 14. `create`      — typing a title and pressing Add task creates exactly one
 *                      backlog task and shows it in the Supply Backlog tab.
 * 15. `drag-across` — a real pointer drag carries a card from the Supply Backlog
 *                      column into Today (before t-review), shows the ghost and
 *                      the target column while it is in the air, and releases
 *                      exactly one `moveTask`.
 * 16. `drag-reorder` — a drag within a column places the card before another card
 *                      and sends its id as `beforeId`.
 * 17. `drag-cancel` — Escape during a drag leaves the board untouched.
 * 18. `column-add`  — a column's own Add control creates a card in that column,
 *                      not in Backlog.
 * 19. `composer-outside` — a column composer stays open on a press inside it and
 *                      closes on a press outside it without writing.
 * 20. `width-growth` — at wider sheets the page expands and the active columns
 *                      grow with it.
 * 21. `width-cap`   — past the board's own 90rem ceiling the board and its
 *                      columns stop growing even though the sheet expands.
 * 22. `triage-reflow` — the Supply rail stacks under the active columns at the
 *                      standard sheet and sits beside them at an expanded sheet.
 * 23. `no-overflow` — at every width, in both views, the page never scrolls
 *                      sideways and the board fits its page.
 *
 * NOT covered here: the board's persistence beyond `mapApply` (that is
 * `map`'s own rig), the map store's provenance write (that is
 * `task-origin-e2e`), and the agent composer on the rest of the page.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing. A rig runs hidden beside every other rig in the
// suite, so it has to keep painting.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/task-board.html";

/**
 * The sheet widths the board is judged at.
 *
 * The app's default window is 1280 wide, with a 4.25rem rail and a 22.5rem dock,
 * so the sheet it leaves the page is about 840px. `standard-sheet` is that case.
 * `expanded-sheet` and `wide-sheet` are the dock collapsed or the window made
 * larger. `capped-sheet` is wider than the board's 90rem ceiling, so it is where
 * "up to a point" is measured.
 */
const WIDTHS = [
  { name: "standard-sheet", width: 840, height: 1000 },
  { name: "expanded-sheet", width: 1180, height: 1000 },
  { name: "wide-sheet", width: 1600, height: 1000 },
  { name: "capped-sheet", width: 2000, height: 1000 },
];

const ACTIVE_ORDER = ["in-progress", "today", "this-week"];
const ACTIVE_LABELS = ["In-progress", "Today", "This week"];
const ACTIVE_COUNTS = ["1", "2", "2"];
const LANE_ORDER = ["in-progress", "today", "this-week", "next-30-days", "backlog", "done"];
const LANE_LABELS = ["In-progress", "Today", "This week", "Next 30 days", "Backlog", "Done"];
const LANE_COUNTS = ["1", "2", "2", "1", "4", "1"];
const SUPPLY_TABS = ["Backlog (4)", "30d (1)", "Done (1)", "Recurring (0)"];

const errors = [];
const scenarios = [];

function failure(message) {
  errors.push(message);
  return message;
}

function check(name, pass, detail) {
  scenarios.push({ name, pass: Boolean(pass), detail: detail ?? null });
  if (!pass) failure(`${name}: ${detail ?? "failed"}`);
  return Boolean(pass);
}

/**
 * Everything one settled state says about the page, its board and its views.
 * The radii are read as computed pixels rather than as class names.
 */
const SAMPLE = `(() => {
  const round = (n) => Math.round(n * 10) / 10;
  const px = (value) => Number.parseFloat(value) || 0;
  const text = (el) => (el ? (el.textContent || "").trim() : null);
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom), width: round(r.width), height: round(r.height) };
  };
  const scroller = document.querySelector(".shell__content");
  const page = document.querySelector(".act-page");
  const board = document.querySelector(".task-board");
  const viewport = document.querySelector(".task-board__viewport");
  const activeGrid = document.querySelector(".task-triage__active");
  const supply = document.querySelector(".task-supply");
  const cards = [...document.querySelectorAll(".task-card")];

  const columns = [...document.querySelectorAll(".task-triage__active .task-column")].map((col) => {
    const colStyle = getComputedStyle(col);
    const colTitle = col.querySelector(".task-column__title");
    const colCards = [...col.querySelectorAll(".task-list > li > .task-card")];
    return {
      id: col.dataset.column ?? null,
      label: text(colTitle),
      // The column heading's rendered size: the cards' titles are judged against
      // this number, because "the same size as the column heading" is a claim
      // about the screen, not about a class name.
      titlePx: colTitle ? round(px(getComputedStyle(colTitle).fontSize)) : null,
      headerCount: text(col.querySelector(".task-column__count")),
      width: round(col.getBoundingClientRect().width),
      radius: px(colStyle.borderTopLeftRadius),
      background: colStyle.backgroundColor,
      cardCount: colCards.length,
      cards: colCards.map((card) => card.dataset.taskId ?? null),
    };
  });

  const supplyColumn = (() => {
    const col = document.querySelector('.task-supply .task-column');
    if (!col) return null;
    const colCards = [...col.querySelectorAll(".task-list > li > .task-card")];
    return {
      id: col.dataset.column ?? null,
      hasHead: Boolean(col.querySelector(".task-column__head")),
      radius: px(getComputedStyle(col).borderTopLeftRadius),
      cardCount: colCards.length,
      cards: colCards.map((card) => card.dataset.taskId ?? null),
    };
  })();

  const supplyTabs = [...document.querySelectorAll(".task-supply__tabs .ui-segmented__option")].map((b) => ({
    label: text(b),
    selected: b.getAttribute("aria-selected") === "true",
    testid: b.getAttribute("data-testid"),
  }));

  const viewToggle = [...document.querySelectorAll(".task-board__view-toggle .ui-segmented__option")].map((b) => ({
    label: text(b),
    checked: b.getAttribute("aria-checked") === "true",
    testid: b.getAttribute("data-testid"),
  }));

  const ledger = (() => {
    const root = document.querySelector('[data-testid="task-ledger-view"]');
    if (!root) return null;
    const lanes = [...root.querySelectorAll(".task-lane")].map((lane) => {
      const head = lane.querySelector(".task-lane__head");
      return {
        id: lane.dataset.lane ?? null,
        label: text(lane.querySelector(".task-lane__title")),
        count: text(lane.querySelector(".task-lane__count")),
        expanded: head?.getAttribute("aria-expanded") === "true",
        rows: [...lane.querySelectorAll('[data-testid="task-ledger-row"]')].map((row) => row.dataset.taskId ?? null),
        selected: [...lane.querySelectorAll(".task-lane__row.is-selected")].map((row) => row.dataset.taskId ?? null),
      };
    });
    const inspector = root.querySelector('[data-testid="task-ledger-inspector"]');
    const send = inspector?.querySelector('[data-testid="task-send-agent"]');
    const sendStyle = send ? getComputedStyle(send) : null;
    return {
      active: true,
      lanes,
      laneCount: lanes.length,
      rows: lanes.reduce((n, lane) => n + lane.rows.length, 0),
      rootRect: rect(root),
      lanesRect: rect(root.querySelector(".task-ledger__lanes")),
      inspectorRect: rect(inspector),
      inspector: inspector
        ? {
            exists: true,
            title: text(inspector.querySelector(".task-ledger__inspector-title")),
            hasEditor: Boolean(inspector.querySelector(".task-editor")),
            columnSelect: Boolean(inspector.querySelector('select[aria-label$="column"]')),
            send: send
              ? {
                  label: send.getAttribute("aria-label"),
                  text: text(send),
                  style: {
                    backgroundImage: sendStyle.backgroundImage,
                    boxShadow: sendStyle.boxShadow,
                  },
                }
              : null,
            hasDelete: [...inspector.querySelectorAll("button")].some(
              (button) => text(button) === "Delete task",
            ),
          }
        : null,
    };
  })();

  return {
    pageChildren: page
      ? [...page.children].map((el) => {
          const cls = typeof el.className === "string" ? el.className : "";
          if (cls.includes("act-page__header")) return "header";
          if (cls.includes("task-board")) return "board";
          return el.tagName.toLowerCase();
        })
      : [],
    alignmentBadge: Boolean(document.querySelector(".act-page__alignment-badge")),
    briefSection: Boolean(document.querySelector(".act-brief")),
    sectionTitles: [...document.querySelectorAll(".act-page__section-title")].map(text),
    taskPageText: page ? (page.textContent || "").includes("Execution brief") : false,
    view: board?.dataset.view ?? null,
    viewToggle,
    supplyTabs,
    supplyColumn,
    recurringPanel: Boolean(document.querySelector('[data-testid="task-supply-recurring"]')),
    recurringNote: text(document.querySelector(".task-supply__rec-note")),
    dragGhost: Boolean(document.querySelector(".task-drag-ghost")),
    dropTargetColumn:
      document.querySelector(".task-column.is-drop-target")?.dataset.column ?? null,
    draggingIds: [...document.querySelectorAll(".task-card.is-dragging")].map(
      (card) => card.dataset.taskId ?? null,
    ),
    page: rect(page),
    board: rect(board),
    activeGrid: rect(activeGrid),
    supply: rect(supply),
    gridTracks: activeGrid
      ? getComputedStyle(activeGrid).gridTemplateColumns.trim().split(" ").filter(Boolean).map(px)
      : [],
    viewport: viewport
      ? {
          ...rect(viewport),
          client: viewport.clientWidth,
          scroll: viewport.scrollWidth,
          scrollLeft: round(viewport.scrollLeft),
          overflowX: getComputedStyle(viewport).overflowX,
        }
      : null,
    total: text(document.querySelector(".task-board__count")),
    heading: text(document.querySelector(".act-page__title")),
    scrollport: scroller
      ? {
          client: scroller.clientWidth,
          scroll: scroller.scrollWidth,
          overflowX: getComputedStyle(scroller).overflowX,
        }
      : null,
    bodyWidth: document.body.scrollWidth,
    columns,
    ledger,
    // The inline composer under a column, by the column it belongs to: the
    // dismissal claim is "a press outside it closes it", so the driver needs to
    // see which column, if any, is composing right now.
    composer: (() => {
      const form = document.querySelector('[data-testid="task-composer"]');
      return form ? (form.closest("[data-column]")?.dataset.column ?? null) : null;
    })(),
    // The app's own confirmation, when one is up: what it asks, in its words.
    dialog: (() => {
      const d = document.querySelector('[role="dialog"]');
      if (!d) return null;
      return {
        role: d.getAttribute("role"),
        modal: d.getAttribute("aria-modal"),
        title: text(d.querySelector(".confirm-dialog__title")),
        message: text(d.querySelector(".confirm-dialog__message")),
        confirm: text(d.querySelector(".confirm-dialog__confirm")),
        cancel: text(d.querySelector(".confirm-dialog__cancel")),
      };
    })(),
    // The send-to-agent request as the dock received it (the harness probes the
    // context, because this rig has no ChatPanel) and the chats it created.
    dock: window.taskBoardDock ?? null,
    sessions: window.taskBoardSessions ?? [],
    cards: cards.map((card) => {
      const style = getComputedStyle(card);
      const menu = card.querySelector('[data-testid="task-menu"]');
      const trigger = card.querySelector('[data-testid="task-menu-toggle"]');
      const titleEl = card.querySelector(".task-card__title");
      const agent = card.querySelector('[data-testid="task-card-agent"]');
      const sendAgent = card.querySelector('[data-testid="task-send-agent"]');
      return {
        id: card.dataset.taskId ?? null,
        column: card.closest("[data-column]")?.dataset.column ?? null,
        title: text(titleEl),
        titleTag: titleEl?.tagName.toLowerCase() ?? null,
        titlePx: titleEl ? round(px(getComputedStyle(titleEl).fontSize)) : null,
        width: round(card.getBoundingClientRect().width),
        radius: px(style.borderTopLeftRadius),
        shadow: style.boxShadow,
        expanded: card.classList.contains("is-open"),
        // The provenance mark: absent unless an agent added the card, and its
        // tooltip is the sentence the requirement names.
        agentBadge: agent
          ? {
              label: agent.getAttribute("aria-label"),
              title: agent.getAttribute("title"),
            }
          : null,
        // The compact send-to-agent control's own words: the verb the operator
        // reads, the accessible name that says which task it would send, and the
        // proof its label stays inside the card instead of being ellipsized.
        sendAgent: sendAgent
          ? {
              label: sendAgent.getAttribute("aria-label"),
              title: sendAgent.getAttribute("title"),
              text: text(sendAgent),
              tag: sendAgent.tagName.toLowerCase(),
              // A visible control in the title's row squeezed narrow-card titles
              // into mid-word breaks; the foot is where it has to stay.
              inFoot: Boolean(sendAgent.closest(".task-card__foot")),
              compact: sendAgent.classList.contains("task-card__send-compact"),
              // The glyph sits before the words, as the requirement says.
              iconFirst: sendAgent.firstElementChild?.tagName.toLowerCase() === "svg",
              // The label has to fit on one line inside the card: a truncated
              // action label ("Send to ag…") is not the requested button.
              box: (() => {
                const label = sendAgent.querySelector(".task-card__send-agent-label");
                return {
                  button: round(sendAgent.getBoundingClientRect().width),
                  card: round(card.getBoundingClientRect().width),
                  labelClient: label ? label.clientWidth : null,
                  labelScroll: label ? label.scrollWidth : null,
                };
              })(),
            }
          : null,
        chips: [...card.querySelectorAll(".task-chip")].map((chip) => ({
          label: text(chip),
          danger: chip.classList.contains("task-chip--danger"),
        })),
        notes: text(card.querySelector(".task-card__notes")),
        hasColumnSelect: Boolean(card.querySelector('select[aria-label$="column"]')),
        menuTrigger: trigger
          ? {
              label: trigger.getAttribute("aria-label"),
              haspopup: trigger.getAttribute("aria-haspopup"),
              expanded: trigger.getAttribute("aria-expanded"),
            }
          : null,
        menu: menu
          ? {
              role: menu.getAttribute("role"),
              items: [...menu.querySelectorAll('[role="menuitem"]')].map((item) => text(item)),
              testIds: [...menu.querySelectorAll('[role="menuitem"]')].map(
                (item) => item.getAttribute("data-testid"),
              ),
              danger: [...menu.querySelectorAll('[role="menuitem"]')]
                .filter((item) => item.classList.contains("task-card__menu-danger"))
                .map((item) => text(item)),
            }
          : null,
        // Delete must be reachable only after the 3-dot: a button saying Delete
        // that is not inside the menu is the old card face coming back.
        bareDeletes: [...card.querySelectorAll("button")].filter(
          (button) =>
            !button.closest('[role="menu"]') &&
            (button.textContent || "").trim() === "Delete",
        ).length,
      };
    }),
    menuCount: document.querySelectorAll('[data-testid="task-menu"]').length,
    activeLabel: document.activeElement?.getAttribute?.("data-testid") ?? null,
  };
})()`;

function waitFor(win, expression, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const poll = async () => {
      let value;
      try {
        value = await win.webContents.executeJavaScript(expression);
      } catch {
        value = undefined;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`timed out waiting for ${label}`));
        return;
      }
      setTimeout(poll, 50);
    };
    void poll();
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for a painted frame, with a floor — a hidden window may throttle rAF. */
function settleFrames(win) {
  return win.webContents.executeJavaScript(
    `new Promise((resolve) => {
       let frames = 0;
       const tick = () => { frames += 1; if (frames >= 3) resolve(true); else requestAnimationFrame(tick); };
       requestAnimationFrame(tick);
       setTimeout(() => resolve(false), 400);
     })`,
  );
}

function step(name) {
  console.log(`… ${name}`);
}

/** A real pointer press at the centre of a selector, after proving it is hit-testable. */
async function clickSelector(win, selector) {
  await win.webContents.executeJavaScript(
    `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "nearest", inline: "nearest" })`,
  );
  await settleFrames(win);
  await sleep(60);
  const point = await win.webContents.executeJavaScript(
    `(() => {
       const el = document.querySelector(${JSON.stringify(selector)});
       if (!el) return null;
       const r = el.getBoundingClientRect();
       const x = r.left + r.width / 2;
       const y = r.top + r.height / 2;
       const hit = document.elementFromPoint(x, y);
       return { x, y, lands: Boolean(hit && (hit === el || el.contains(hit))) };
     })()`,
  );
  if (!point) throw new Error(`no element for ${selector}`);
  if (!point.lands) throw new Error(`${selector} is not hit-testable at its centre`);
  win.webContents.sendInputEvent({ type: "mouseDown", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(30);
  win.webContents.sendInputEvent({ type: "mouseUp", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await sleep(140);
}

async function pressKey(win, keyCode) {
  win.webContents.sendInputEvent({ type: "keyDown", keyCode });
  win.webContents.sendInputEvent({ type: "char", keyCode });
  win.webContents.sendInputEvent({ type: "keyUp", keyCode });
  await sleep(100);
}

function mouse(win, type, x, y) {
  win.webContents.sendInputEvent({
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: "left",
    clickCount: 1,
  });
}

/** A point on an element that really is on top at that point. */
async function pointOn(win, selector, across = 0.5, down = 0.5) {
  await win.webContents.executeJavaScript(
    `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "nearest", inline: "nearest" })`,
  );
  await settleFrames(win);
  await sleep(60);
  const point = await win.webContents.executeJavaScript(
    `(() => {
       const el = document.querySelector(${JSON.stringify(selector)});
       if (!el) return { error: "no element" };
       const r = el.getBoundingClientRect();
       const x = r.left + r.width * ${across};
       const y = r.top + r.height * ${down};
       const hit = document.elementFromPoint(x, y);
       return { x, y, lands: Boolean(hit && (hit === el || el.contains(hit))) };
     })()`,
  );
  if (!point || point.error) throw new Error(`no element for ${selector}`);
  if (!point.lands) throw new Error(`${selector} is not hit-testable at its centre`);
  return point;
}

/** A point inside a column: above a named card, or below its last card. */
async function dropPoint(win, column, beforeId = null) {
  const point = await win.webContents.executeJavaScript(
    `(() => {
       const col = document.querySelector('[data-column="${column}"]');
       if (!col) return { error: "no column" };
       const box = col.getBoundingClientRect();
       const x = box.left + box.width / 2;
       const cards = [...col.querySelectorAll(".task-list > li > .task-card")];
       if (${JSON.stringify(beforeId)} != null) {
         const card = document.querySelector('[data-task-id="${beforeId}"]');
         if (!card) return { error: "no before card" };
         const r = card.getBoundingClientRect();
         return { x, y: r.top + 2 };
       }
       const last = cards.length ? cards[cards.length - 1].getBoundingClientRect() : null;
       const y = last
         ? Math.min(last.bottom + 12, box.top + box.height - 10)
         : box.top + Math.min(70, box.height - 10);
       return { x, y };
     })()`,
  );
  if (!point || point.error) throw new Error(`no drop point in ${column}: ${point?.error}`);
  return point;
}

/** Press a card and move far enough that the board lifts it. */
async function beginDrag(win, taskId) {
  const source = await pointOn(win, `[data-task-id="${taskId}"] .task-card__title`);
  mouse(win, "mouseDown", source.x, source.y);
  mouse(win, "mouseMove", source.x + 12, source.y + 12);
  await waitFor(
    win,
    `document.querySelector('[data-task-id="${taskId}"]')?.classList.contains("is-dragging")`,
    `${taskId} to lift`,
  );
  await settleFrames(win);
  return source;
}

/** Carry the lifted card to a point in steps, the way a hand travels. */
async function moveDrag(win, source, target, steps = 4) {
  const from = { x: source.x + 12, y: source.y + 12 };
  for (let step = 1; step <= steps; step += 1) {
    mouse(
      win,
      "mouseMove",
      from.x + ((target.x - from.x) * step) / steps,
      from.y + ((target.y - from.y) * step) / steps,
    );
    await sleep(35);
  }
  await settleFrames(win);
}

/** Release a drag and return the commands it produced. */
async function dropDrag(win, taskId, target) {
  const before = await win.webContents.executeJavaScript(
    "window.taskBoardCommands.length",
  );
  mouse(win, "mouseUp", target.x, target.y);
  await waitFor(
    win,
    `!document.querySelector('[data-task-id="${taskId}"]')?.classList.contains("is-dragging")`,
    "the drag to end",
  );
  await sleep(160);
  return (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(before);
}

function sample(win, name) {
  return win.webContents.executeJavaScript(SAMPLE).then((value) => {
    if (!value) throw new Error(`${name}: no sample`);
    return value;
  });
}

const cardOf = (board, id) => board.cards.find((card) => card.id === id) ?? null;
const columnOf = (board, id) => board.columns.find((column) => column.id === id) ?? null;
const supplyOf = (board, id) => (board.supplyColumn?.id === id ? board.supplyColumn : null);
const tabLabel = (board, id) =>
  board.supplyTabs.find((tab) => tab.testid === `task-supply-tab-${id}`)?.label ?? null;

let loads = 0;

/** A fresh Act page, one board, and the fixture's full task count. */
async function loadPage(win, query = "") {
  loads += 1;
  await win.loadURL(`${url}?v=${Date.now()}-${loads}${query}`);
  await waitFor(win, "Boolean(window.taskBoardReady)", "taskBoardReady");
  await waitFor(
    win,
    `document.querySelector('.task-board')?.dataset.view === "triage"`,
    "the Triage Split view to render",
  );
  await waitFor(
    win,
    `document.querySelectorAll(".task-triage__active .task-column").length === 3`,
    "the three active columns",
  );
  await waitFor(
    win,
    `document.querySelectorAll(".task-triage__active .task-card").length === 5 &&
     document.querySelectorAll('.task-supply .task-card').length === 4`,
    "the board's nine visible cards (five active, four in the Supply Backlog tab)",
  );
  await waitFor(
    win,
    `document.querySelector(".task-board__count")?.textContent.trim() === "11"`,
    "the board's count to settle",
  );
  await settleFrames(win);
  await sleep(140);
}

/** Open one card's 3-dot menu and wait for its popup. */
async function openMenu(win, taskId) {
  await clickSelector(
    win,
    `[data-task-id="${taskId}"] [data-testid="task-menu-toggle"]`,
  );
  await waitFor(
    win,
    `document.querySelectorAll('[data-task-id="${taskId}"] [data-testid="task-menu"]').length === 1`,
    "the card's menu to open",
  );
}

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: WIDTHS[0].width,
    height: WIDTHS[0].height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `task-board-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(WIDTHS[0].width, WIDTHS[0].height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  await loadPage(win);

  const skin = await win.webContents.executeJavaScript(
    "({ name: window.taskBoardSkin, applied: document.documentElement.dataset.skin ?? null })",
  );
  check(
    "skin",
    Boolean(skin.name) && skin.applied === skin.name,
    `the harness painted ${JSON.stringify(skin)}`,
  );

  // ── The page's order, and the Triage Split at the standard width ───────────
  step("standard-sheet");
  win.setContentSize(WIDTHS[0].width, WIDTHS[0].height);
  await settleFrames(win);
  await sleep(160);
  const standard = await sample(win, "standard-sheet");

  check(
    "page-order",
    JSON.stringify(standard.pageChildren.slice(0, 2)) === JSON.stringify(["header", "board"]),
    `the Act page's first two children are ${JSON.stringify(standard.pageChildren.slice(0, 2))}`,
  );

  check(
    "page-trimmed",
    !standard.alignmentBadge &&
      !standard.briefSection &&
      !standard.taskPageText &&
      JSON.stringify(standard.sectionTitles) ===
        JSON.stringify(["Recurring tasks", "Run an agent", "Recent activity"]),
    `badge=${standard.alignmentBadge}, brief=${standard.briefSection}, ` +
      `text=${standard.taskPageText}, sections=${JSON.stringify(standard.sectionTitles)}`,
  );

  check(
    "triage-split",
    standard.view === "triage" &&
      JSON.stringify(standard.columns.map((column) => column.id)) ===
        JSON.stringify(ACTIVE_ORDER) &&
      JSON.stringify(standard.columns.map((column) => column.label)) ===
        JSON.stringify(ACTIVE_LABELS) &&
      JSON.stringify(standard.columns.map((column) => column.headerCount)) ===
        JSON.stringify(ACTIVE_COUNTS) &&
      JSON.stringify(standard.columns.map((column) => column.cardCount)) ===
        JSON.stringify([1, 2, 2]) &&
      standard.columns[0]?.cards?.[0] === "t-quarter" &&
      JSON.stringify(standard.columns[1]?.cards) === JSON.stringify(["t-review", "t-tax"]) &&
      JSON.stringify(standard.columns[2]?.cards) === JSON.stringify(["t-ship", "t-landlord"]) &&
      JSON.stringify(standard.supplyTabs.map((tab) => tab.label)) ===
        JSON.stringify(SUPPLY_TABS) &&
      standard.supplyTabs[0]?.selected === true &&
      standard.supplyTabs.slice(1).every((tab) => tab.selected === false) &&
      standard.supplyColumn?.id === "backlog" &&
      standard.supplyColumn?.hasHead === false &&
      standard.supplyColumn?.cardCount === 4 &&
      JSON.stringify(standard.supplyColumn?.cards) ===
        JSON.stringify(["t-brief", "t-receipts", "t-banking", "t-legacy"]) &&
      JSON.stringify(standard.viewToggle) ===
        JSON.stringify([
          { label: "Triage Split", checked: true, testid: "task-view-triage" },
          { label: "Horizon Ledger", checked: false, testid: "task-view-ledger" },
        ]) &&
      standard.total === "11",
    `view=${standard.view}, columns ${JSON.stringify(
      standard.columns.map((column) => [column.id, column.label, column.headerCount, column.cards]),
    )}, supply ${JSON.stringify(standard.supplyColumn)}, tabs ${JSON.stringify(
      standard.supplyTabs,
    )}, toggle ${JSON.stringify(standard.viewToggle)}, total ${standard.total}`,
  );

  // ── The Supply rail's tabs each show only their own horizon ────────────────
  step("supply-tabs");
  await clickSelector(win, '[data-testid="task-supply-tab-next-30-days"]');
  await waitFor(
    win,
    `document.querySelector('.task-supply .task-column')?.dataset.column === "next-30-days"`,
    "the 30d supply tab",
  );
  const supply30 = await sample(win, "supply-30d");
  await clickSelector(win, '[data-testid="task-supply-tab-done"]');
  await waitFor(
    win,
    `document.querySelector('.task-supply .task-column')?.dataset.column === "done"`,
    "the Done supply tab",
  );
  const supplyDone = await sample(win, "supply-done");
  await clickSelector(win, '[data-testid="task-supply-tab-recurring"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="task-supply-recurring"]') !== null`,
    "the Recurring supply tab",
  );
  const supplyRecurring = await sample(win, "supply-recurring");
  await clickSelector(win, '[data-testid="task-supply-tab-backlog"]');
  await waitFor(
    win,
    `document.querySelector('.task-supply .task-column')?.dataset.column === "backlog"`,
    "the Backlog supply tab",
  );
  const supplyBacklog = await sample(win, "supply-backlog");
  check(
    "supply-tabs",
    supply30.supplyColumn?.id === "next-30-days" &&
      JSON.stringify(supply30.supplyColumn?.cards) === JSON.stringify(["t-month"]) &&
      supply30.supplyTabs.find((tab) => tab.testid === "task-supply-tab-next-30-days")
        ?.selected === true &&
      supplyDone.supplyColumn?.id === "done" &&
      JSON.stringify(supplyDone.supplyColumn?.cards) === JSON.stringify(["t-savings"]) &&
      supplyRecurring.recurringPanel === true &&
      supplyRecurring.supplyColumn === null &&
      (supplyRecurring.recurringNote ?? "").includes("never as board cards") &&
      supplyRecurring.cards.length === 5 &&
      supplyBacklog.supplyColumn?.id === "backlog" &&
      supplyBacklog.supplyColumn?.cardCount === 4,
    `30d ${JSON.stringify(supply30.supplyColumn)}, done ${JSON.stringify(
      supplyDone.supplyColumn,
    )}, recurring panel=${supplyRecurring.recurringPanel} note=${JSON.stringify(
      supplyRecurring.recurringNote,
    )} cards=${supplyRecurring.cards.length}, backlog ${JSON.stringify(
      supplyBacklog.supplyColumn,
    )}`,
  );

  // ── The Horizon Ledger view: six lanes and a persistent inspector ──────────
  step("ledger-view");
  await clickSelector(win, '[data-testid="task-view-ledger"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="task-ledger-view"]') !== null`,
    "the Horizon Ledger view",
  );
  await waitFor(
    win,
    `document.querySelectorAll(".task-lane").length === 6`,
    "the six ledger lanes",
  );
  await settleFrames(win);
  await sleep(120);
  const ledgerDefault = await sample(win, "ledger-default");

  await clickSelector(win, '[data-lane="done"] .task-lane__head');
  await waitFor(
    win,
    `document.querySelectorAll('[data-lane="done"] [data-testid="task-ledger-row"]').length === 1`,
    "the Done lane to expand",
  );
  const ledgerExpanded = await sample(win, "ledger-expanded");

  await clickSelector(
    win,
    '[data-testid="task-ledger-row"][data-task-id="t-ship"] .task-lane__select',
  );
  await waitFor(
    win,
    `document.querySelector(".task-ledger__inspector-title")?.textContent.trim() === "Ship the redesigned Act board"`,
    "the inspector to follow the selected row",
  );
  await settleFrames(win);
  const ledgerSelected = await sample(win, "ledger-selected");
  const ledgerSend = ledgerSelected.ledger?.inspector?.send ?? null;

  await clickSelector(win, '[data-testid="task-view-triage"]');
  await waitFor(
    win,
    `document.querySelector('.task-board')?.dataset.view === "triage" &&
     document.querySelectorAll(".task-triage__active .task-column").length === 3`,
    "the Triage Split view to return",
  );
  await settleFrames(win);
  await sleep(120);
  const backToTriage = await sample(win, "back-to-triage");
  const backLedger = backToTriage.ledger;
  // Selecting the row left its card open; close it so the menu's first item is
  // the shipped "Edit details" label rather than its "Hide details" flip.
  if (backToTriage.cards.some((card) => card.expanded)) {
    await clickSelector(win, ".task-card.is-open .task-card__title");
    await waitFor(
      win,
      `document.querySelector(".task-card.is-open") === null`,
      "the card the ledger selected to close",
    );
    await settleFrames(win);
  }

  const laneSummary = (ledger) =>
    (ledger?.lanes ?? []).map((lane) => [lane.id, lane.label, lane.count, lane.expanded]);
  check(
    "ledger-view",
    ledgerDefault.ledger?.active === true &&
      ledgerDefault.view === "ledger" &&
      ledgerDefault.viewToggle?.[1]?.checked === true &&
      ledgerDefault.viewToggle?.[0]?.checked === false &&
      JSON.stringify(ledgerDefault.ledger.lanes.map((lane) => lane.id)) ===
        JSON.stringify(LANE_ORDER) &&
      JSON.stringify(ledgerDefault.ledger.lanes.map((lane) => lane.label)) ===
        JSON.stringify(LANE_LABELS) &&
      JSON.stringify(ledgerDefault.ledger.lanes.map((lane) => lane.count)) ===
        JSON.stringify(LANE_COUNTS) &&
      ledgerDefault.ledger.lanes[5]?.expanded === false &&
      ledgerDefault.ledger.lanes[5]?.rows.length === 0 &&
      ledgerDefault.ledger.lanes.slice(0, 5).every((lane) => lane.expanded === true) &&
      ledgerDefault.ledger.rows === 10 &&
      ledgerDefault.ledger.inspector?.exists === true &&
      ledgerDefault.ledger.inspector?.title === "Review last month's spending" &&
      ledgerDefault.ledger.inspector?.hasEditor === true &&
      ledgerDefault.ledger.inspector?.columnSelect === true &&
      ledgerDefault.ledger.inspector?.hasDelete === true &&
      ledgerDefault.ledger.inspector?.send?.label ===
        "Send to agent: Review last month's spending" &&
      ledgerExpanded.ledger?.lanes[5]?.expanded === true &&
      JSON.stringify(ledgerExpanded.ledger?.lanes[5]?.rows) ===
        JSON.stringify(["t-savings"]) &&
      ledgerExpanded.ledger?.rows === 11 &&
      ledgerSelected.ledger?.inspector?.title === "Ship the redesigned Act board" &&
      JSON.stringify(ledgerSelected.ledger?.lanes[2]?.selected) ===
        JSON.stringify(["t-ship"]) &&
      ledgerSend?.text === "Send to agent" &&
      (ledgerSend?.style?.backgroundImage ?? "").includes("gradient") &&
      ledgerSend?.style?.boxShadow !== "none" &&
      backLedger === null &&
      backToTriage.view === "triage" &&
      backToTriage.supplyColumn?.id === "backlog" &&
      backToTriage.columns.length === 3,
    `default lanes ${JSON.stringify(laneSummary(ledgerDefault.ledger))} rows=${
      ledgerDefault.ledger?.rows
    } inspector ${JSON.stringify(ledgerDefault.ledger?.inspector)}; ` +
      `expanded done ${JSON.stringify(ledgerExpanded.ledger?.lanes[5])} rows=${
        ledgerExpanded.ledger?.rows
      }; selected ${JSON.stringify(ledgerSelected.ledger?.inspector)} ` +
      `send=${JSON.stringify(ledgerSend)}; back view=${backToTriage.view} ledger=${JSON.stringify(
        backLedger,
      )}`,
  );

  // ── The standard sheet: every visible card is a title, a menu, and metadata ─
  const brief = cardOf(standard, "t-brief");
  const legacy = cardOf(standard, "t-legacy");
  const missingGoal = legacy?.chips.find((chip) => chip.label === "Missing goal");
  const designRadii = {
    card: standard.cards[0]?.radius,
    column: standard.columns[0]?.radius,
    supply: standard.supplyColumn?.radius,
  };
  check(
    "card-anatomy",
    standard.cards.length === 9 &&
      standard.cards.every(
        (card) =>
          card.title &&
          card.titleTag === "button" &&
          card.menuTrigger?.haspopup === "menu" &&
          card.menuTrigger?.expanded === "false" &&
          card.bareDeletes === 0 &&
          !card.hasColumnSelect,
      ) &&
      Boolean(brief?.notes) &&
      (brief?.chips.length ?? 0) >= 2 &&
      missingGoal?.danger === true &&
      designRadii.card === 2 &&
      designRadii.column === 2 &&
      designRadii.supply === 2,
    `${standard.cards.length} card(s); radii card=${designRadii.card} column=${designRadii.column} supply=${designRadii.supply}; ` +
      `brief chips ${JSON.stringify(brief?.chips.map((chip) => chip.label))}; ` +
      `dangling chip ${JSON.stringify(missingGoal)}; ` +
      `bare deletes ${standard.cards.reduce((n, card) => n + card.bareDeletes, 0)}`,
  );

  // ── The card's title is the column heading's size, not louder than it ──────
  step("card-title-scale");
  const columnTitlePx = standard.columns.map((column) => column.titlePx);
  const cardTitlePx = standard.cards.map((card) => card.titlePx);
  check(
    "card-title-scale",
    columnTitlePx.length === 3 &&
      new Set(columnTitlePx).size === 1 &&
      cardTitlePx.length === standard.cards.length &&
      cardTitlePx.every((size) => typeof size === "number" && size > 0) &&
      cardTitlePx.every((size) => size === columnTitlePx[0]),
    `column headings ${JSON.stringify(columnTitlePx)}; ` +
      `card titles ${JSON.stringify(cardTitlePx)}`,
  );

  // ── Provenance: exactly the agent-added card wears the mark ────────────────
  step("agent-origin");
  const marked = standard.cards.filter((card) => card.agentBadge);
  check(
    "agent-origin",
    marked.length === 1 &&
      marked[0]?.id === "t-banking" &&
      marked[0]?.agentBadge?.label === "Added by agent" &&
      marked[0]?.agentBadge?.title === "Added by agent",
    `${marked.length} marked card(s): ` +
      `${JSON.stringify(marked.map((card) => [card.id, card.agentBadge]))}`,
  );

  // ── Every card offers the compact send-to-agent control in its foot ────────
  step("send-agent-control");
  check(
    "send-agent-control",
    standard.cards.every(
      (card) =>
        card.sendAgent?.tag === "button" &&
        card.sendAgent?.inFoot === true &&
        card.sendAgent?.compact === true &&
        card.sendAgent?.title === "Send to agent" &&
        card.sendAgent?.text === "Send to agent" &&
        card.sendAgent?.iconFirst === true &&
        // The visible label leads the accessible name (WCAG Label in Name).
        card.sendAgent?.label === `Send to agent: ${card.title}` &&
        // And the action's own words are readable, not ellipsized away.
        typeof card.sendAgent?.box?.labelClient === "number" &&
        typeof card.sendAgent?.box?.labelScroll === "number" &&
        card.sendAgent.box.labelScroll <= card.sendAgent.box.labelClient + 1,
    ),
    `controls ${JSON.stringify(standard.cards.map((card) => [card.id, card.sendAgent]))}`,
  );

  // ── The menu holds the destructive action, and gets out of the way ──────────
  step("menu");
  await openMenu(win, "t-ship");
  const opened = await sample(win, "menu-open");
  const ship = cardOf(opened, "t-ship");
  check(
    "menu",
    opened.menuCount === 1 &&
      ship?.menuTrigger?.expanded === "true" &&
      ship?.menu?.role === "menu" &&
      JSON.stringify(ship?.menu?.items) === JSON.stringify(["Edit details", "Delete"]) &&
      JSON.stringify(ship?.menu?.testIds) ===
        JSON.stringify(["task-menu-edit", "task-menu-delete"]) &&
      JSON.stringify(ship?.menu?.danger) === JSON.stringify(["Delete"]),
    `menu is ${JSON.stringify(ship?.menu)} with trigger ${JSON.stringify(ship?.menuTrigger)}`,
  );

  // A press outside closes it. The board's heading is a harmless outside target.
  await clickSelector(win, ".task-board h2");
  await waitFor(win, `document.querySelectorAll('[data-testid="task-menu"]').length === 0`, "an outside press to close the menu");
  const afterOutside = await sample(win, "menu-outside");
  check(
    "menu-outside",
    afterOutside.menuCount === 0 &&
      cardOf(afterOutside, "t-ship")?.menuTrigger?.expanded === "false",
    `after the outside press ${afterOutside.menuCount} menu(s) are open`,
  );

  // Escape closes it too, and focus lands back on the 3-dot that opened it.
  await openMenu(win, "t-ship");
  await pressKey(win, "Escape");
  await waitFor(win, `document.querySelectorAll('[data-testid="task-menu"]').length === 0`, "Escape to close the menu");
  const afterEscape = await sample(win, "menu-escape");
  check(
    "menu-escape",
    afterEscape.menuCount === 0 && afterEscape.activeLabel === "task-menu-toggle",
    `after Escape: menus=${afterEscape.menuCount}, focus=${JSON.stringify(afterEscape.activeLabel)}`,
  );

  // ── Send to agent asks first and explains what the press starts ─────────────
  step("send-agent-confirm");
  const beforeSend = await win.webContents.executeJavaScript(
    "window.taskBoardCommands.length",
  );
  await clickSelector(win, `[data-task-id="t-ship"] [data-testid="task-send-agent"]`);
  await waitFor(
    win,
    `document.querySelector('[role="dialog"]') !== null`,
    "the send-to-agent confirmation to open",
  );
  const confirming = await sample(win, "send-agent-confirm");
  check(
    "send-agent-confirm",
    confirming.dialog?.role === "dialog" &&
      confirming.dialog?.modal === "true" &&
      confirming.dialog?.title === "Send to agent" &&
      confirming.dialog?.confirm === "Send to agent" &&
      confirming.dialog?.cancel === "Cancel" &&
      (confirming.dialog?.message ?? "").includes("starts a new session") &&
      (confirming.dialog?.message ?? "").includes("context") &&
      (confirming.dialog?.message ?? "").includes("start working") &&
      confirming.sessions.length === 0 &&
      // The probe reports null fields until a request lands; "no request" is an
      // absent id, not an absent probe.
      confirming.dock?.requestedSessionId == null,
    `dialog ${JSON.stringify(confirming.dialog)}; ` +
      `sessions ${JSON.stringify(confirming.sessions)}; dock ${JSON.stringify(confirming.dock)}`,
  );

  // The question itself, as the picture of the new confirmation.
  try {
    const image = await win.webContents.capturePage();
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(path.join(artifactsDir, "task-board-send-confirm.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-send-confirm.png skipped] ${error}`);
  }

  // Cancelling answers no: the question closes and nothing leaves the board.
  step("send-agent-cancel");
  await clickSelector(win, '[role="dialog"] .confirm-dialog__cancel');
  await waitFor(
    win,
    `document.querySelector('[role="dialog"]') === null`,
    "the confirmation to close on cancel",
  );
  const cancelledSend = await sample(win, "send-agent-cancel");
  const cancelledCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeSend);
  check(
    "send-agent-cancel",
    cancelledSend.dialog === null &&
      cancelledSend.sessions.length === 0 &&
      cancelledSend.dock?.requestedSessionId == null &&
      cancelledCommands.length === 0,
    `dialog ${JSON.stringify(cancelledSend.dialog)}; ` +
      `sessions ${JSON.stringify(cancelledSend.sessions)}; commands ${JSON.stringify(cancelledCommands)}`,
  );

  // Confirming is the send: one chat, the card's context, the completion gate.
  step("send-agent");
  await clickSelector(win, `[data-task-id="t-ship"] [data-testid="task-send-agent"]`);
  await waitFor(
    win,
    `document.querySelector('[role="dialog"]') !== null`,
    "the confirmation to reopen",
  );
  await clickSelector(win, '[role="dialog"] .confirm-dialog__confirm');
  await waitFor(
    win,
    `window.taskBoardDock?.requestedSessionId === "sess-send-agent-1"`,
    "the send-to-agent chat to reach the dock",
  );
  const sent = await sample(win, "send-agent");
  const sendCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeSend);
  const sentKickoff = sent.dock?.requestedKickoff ?? "";
  check(
    "send-agent",
    sent.sessions.length === 1 &&
      sent.sessions[0]?.title === "Task · Ship the redesigned Act board" &&
      sent.dock?.requestedSessionId === sent.sessions[0]?.id &&
      sentKickoff.includes("Task id: t-ship") &&
      sentKickoff.includes("Ship the redesigned Act board") &&
      sentKickoff.includes("Menus, column rhythm, responsive widths.") &&
      // The links the board resolved (its own words, not ids) travel too.
      sentKickoff.includes("Column: This week") &&
      sentKickoff.includes("Goal: Ship a calmer operating system") &&
      sentKickoff.includes("Project: Act board redesign") &&
      sentKickoff.includes("Week item: Weekly review") &&
      sentKickoff.includes("move_task") &&
      sentKickoff.includes('column: "done"') &&
      sendCommands.length === 1 &&
      sendCommands[0]?.type === "linkTaskChat" &&
      sendCommands[0]?.taskId === "t-ship" &&
      sendCommands[0]?.chatId === sent.sessions[0]?.id,
    `sessions ${JSON.stringify(sent.sessions)}; ` +
      `kickoff ${JSON.stringify(sentKickoff)}; ` +
      `commands ${JSON.stringify(sendCommands)}`,
  );

  // ── A failed send-to-agent says so instead of pretending it was sent ───────────
  step("send-agent-failure");
  await win.webContents.executeJavaScript("window.taskBoardFailSendAgent = true");
  await clickSelector(win, `[data-task-id="t-receipts"] [data-testid="task-send-agent"]`);
  await waitFor(
    win,
    `document.querySelector('[role="dialog"]') !== null`,
    "the failing send's confirmation to open",
  );
  await clickSelector(win, '[role="dialog"] .confirm-dialog__confirm');
  await waitFor(
    win,
    `document.querySelector('[data-testid="send-agent-error"]') !== null`,
    "the send-to-agent failure to be reported on the board",
  );
  const failedSend = await sample(win, "send-agent-failure");
  const failureText = await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="send-agent-error"]')?.textContent?.trim() ?? ""`,
  );
  check(
    "send-agent-failure",
    failureText === "gateway down" &&
      failedSend.sessions.length === 1 &&
      failedSend.dock?.requestedSessionId === "sess-send-agent-1",
    `banner ${JSON.stringify(failureText)}; sessions ${JSON.stringify(failedSend.sessions)}; ` +
      `dock ${JSON.stringify(failedSend.dock?.requestedSessionId)}`,
  );
  await win.webContents.executeJavaScript("window.taskBoardFailSendAgent = false");

  // ── Delete is one deliberate step behind the 3-dot, and it lands ────────────
  step("delete");
  await clickSelector(win, '[data-testid="task-supply-tab-done"]');
  await waitFor(
    win,
    `document.querySelector('[data-column="done"] [data-task-id="t-savings"]') !== null`,
    "the Done tab to show the finished card",
  );
  const beforeDelete = await win.webContents.executeJavaScript("window.taskBoardCommands.length");
  await openMenu(win, "t-savings");
  await clickSelector(win, `[data-task-id="t-savings"] [data-testid="task-menu-delete"]`);
  await waitFor(
    win,
    `document.querySelectorAll('[data-task-id="t-savings"]').length === 0`,
    "the deleted card to leave the board",
  );
  await waitFor(
    win,
    `document.querySelector(".task-board__count")?.textContent.trim() === "10"`,
    "the board's count to fall after delete",
  );
  const afterDelete = await sample(win, "delete");
  const deleteCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeDelete);
  check(
    "delete",
    deleteCommands.length === 1 &&
      deleteCommands[0]?.type === "deleteTask" &&
      deleteCommands[0]?.id === "t-savings" &&
      afterDelete.total === "10" &&
      tabLabel(afterDelete, "done") === "Done (0)" &&
      supplyOf(afterDelete, "done")?.cardCount === 0 &&
      supplyOf(afterDelete, "done")?.cards.length === 0,
    `delete sent ${JSON.stringify(deleteCommands)}; Done tab is now ` +
      `${JSON.stringify(tabLabel(afterDelete, "done"))} with ${JSON.stringify(
        supplyOf(afterDelete, "done"),
      )}`,
  );
  await clickSelector(win, '[data-testid="task-supply-tab-backlog"]');
  await waitFor(
    win,
    `document.querySelector('.task-supply .task-column')?.dataset.column === "backlog"`,
    "the Backlog supply tab to return",
  );

  // ── Edit details opens the editor; the Column select lives there now ────────
  step("edit-move");
  await openMenu(win, "t-receipts");
  await clickSelector(win, `[data-task-id="t-receipts"] [data-testid="task-menu-edit"]`);
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-receipts"]')?.classList.contains("is-open")`,
    "the card's editor to open",
  );
  const editing = await sample(win, "edit-open");
  check(
    "edit-open",
    cardOf(editing, "t-receipts")?.expanded === true &&
      cardOf(editing, "t-receipts")?.hasColumnSelect === true,
    `editor open=${cardOf(editing, "t-receipts")?.expanded}, ` +
      `column select=${cardOf(editing, "t-receipts")?.hasColumnSelect}`,
  );

  const beforeMove = await win.webContents.executeJavaScript("window.taskBoardCommands.length");
  await win.webContents.executeJavaScript(`(() => {
    const select = document.querySelector('[data-task-id="t-receipts"] select[aria-label$="column"]');
    if (!select) return false;
    const setValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setValue.call(select, "today");
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await waitFor(
    win,
    `document.querySelector('[data-column="today"] [data-task-id="t-receipts"]') !== null`,
    "the moved card to land in Today",
  );
  const afterMove = await sample(win, "edit-move");
  const moveCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeMove);
  check(
    "edit-move",
    moveCommands.length === 1 &&
      moveCommands[0]?.type === "updateTask" &&
      moveCommands[0]?.id === "t-receipts" &&
      moveCommands[0]?.column === "today" &&
      columnOf(afterMove, "today")?.headerCount === "3" &&
      tabLabel(afterMove, "backlog") === "Backlog (3)" &&
      !supplyOf(afterMove, "backlog")?.cards.includes("t-receipts"),
    `move sent ${JSON.stringify(moveCommands)}; Today=${columnOf(afterMove, "today")?.headerCount}, ` +
      `Backlog tab=${tabLabel(afterMove, "backlog")}`,
  );
  // Close the moved card's editor: an open editor makes the column very tall,
  // and the next drag needs Today's reading position on screen to be reachable.
  await clickSelector(win, '[data-task-id="t-receipts"] .task-card__title');
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-receipts"]')?.classList.contains("is-open") === false`,
    "the moved card's editor to close",
  );

  // ── Create: the board's one entry point adds a backlog task ────────────────
  step("create");
  const beforeCreate = await win.webContents.executeJavaScript("window.taskBoardCommands.length");
  await clickSelector(win, ".task-create input");
  await win.webContents.insertText("Write the Friday note");
  await waitFor(
    win,
    `document.querySelector(".task-create input").value === "Write the Friday note"`,
    "the new task's title to be typed",
  );
  await clickSelector(win, ".task-create__add");
  await waitFor(
    win,
    `[...document.querySelectorAll('[data-column="backlog"] .task-card__title')].some((el) => el.textContent.trim() === "Write the Friday note")`,
    "the created card to appear in the Backlog tab",
  );
  const afterCreate = await sample(win, "create");
  const createCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeCreate);
  check(
    "create",
    createCommands.length === 1 &&
      createCommands[0]?.type === "createTask" &&
      createCommands[0]?.title === "Write the Friday note" &&
      afterCreate.total === "11" &&
      tabLabel(afterCreate, "backlog") === "Backlog (4)" &&
      supplyOf(afterCreate, "backlog")?.cards.includes("t-new-1"),
    `create sent ${JSON.stringify(createCommands)}; total=${afterCreate.total}, ` +
      `Backlog tab=${tabLabel(afterCreate, "backlog")}`,
  );

  // ── The drag: across the split, within a column, and one cancelled mid-air ──
  // The sheet is expanded first: the active columns and the Supply rail sit side
  // by side there, so a drag from supply into execution crosses real columns.
  win.setContentSize(WIDTHS[1].width, WIDTHS[1].height);
  await settleFrames(win);
  await sleep(180);

  step("drag-across");
  const source = await beginDrag(win, "t-brief");
  const reviewTarget = await dropPoint(win, "today", "t-review");
  await moveDrag(win, source, reviewTarget);
  const inFlight = await sample(win, "drag-in-flight");
  try {
    const image = await win.webContents.capturePage();
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(path.join(artifactsDir, "task-board-drag.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-drag.png skipped] ${error}`);
  }
  const acrossCommands = await dropDrag(win, "t-brief", reviewTarget);
  await waitFor(
    win,
    `document.querySelector('[data-column="today"] [data-task-id="t-brief"]') !== null`,
    "the dragged card to land in Today",
  );
  const across = await sample(win, "drag-across");
  check(
    "drag-across",
    inFlight.dragGhost === true &&
      inFlight.dropTargetColumn === "today" &&
      JSON.stringify(inFlight.draggingIds) === JSON.stringify(["t-brief"]) &&
      acrossCommands.length === 1 &&
      acrossCommands[0]?.type === "moveTask" &&
      acrossCommands[0]?.id === "t-brief" &&
      acrossCommands[0]?.column === "today" &&
      acrossCommands[0]?.beforeId === "t-review" &&
      // `updateTask` in vault-core (and the fixture) keeps a task's array slot
      // when its column changes, so t-receipts leads today's by-order list and
      // the dragged t-brief lands before t-review as asked.
      JSON.stringify(columnOf(across, "today")?.cards) ===
        JSON.stringify(["t-receipts", "t-brief", "t-review", "t-tax"]) &&
      columnOf(across, "today")?.headerCount === "4" &&
      tabLabel(across, "backlog") === "Backlog (3)",
    `flight ${JSON.stringify({
      ghost: inFlight.dragGhost,
      target: inFlight.dropTargetColumn,
      dragging: inFlight.draggingIds,
    })}; ` +
      `commands ${JSON.stringify(acrossCommands)}; ` +
      `today ${JSON.stringify(columnOf(across, "today"))}; ` +
      `backlog tab ${tabLabel(across, "backlog")}`,
  );

  step("drag-reorder");
  const reorderSource = await beginDrag(win, "t-legacy");
  const reorderTarget = await dropPoint(win, "backlog", "t-banking");
  await moveDrag(win, reorderSource, reorderTarget);
  const reorderCommands = await dropDrag(win, "t-legacy", reorderTarget);
  await waitFor(
    win,
    `document.querySelector('[data-column="backlog"] .task-list > li:first-child [data-task-id="t-legacy"]') !== null`,
    "the reordered card to lead Backlog",
  );
  const reordered = await sample(win, "drag-reorder");
  const backlogCards = supplyOf(reordered, "backlog")?.cards ?? [];
  check(
    "drag-reorder",
    reorderCommands.length === 1 &&
      reorderCommands[0]?.type === "moveTask" &&
      reorderCommands[0]?.id === "t-legacy" &&
      reorderCommands[0]?.column === "backlog" &&
      reorderCommands[0]?.beforeId === "t-banking" &&
      JSON.stringify(backlogCards) === JSON.stringify(["t-legacy", "t-banking", "t-new-1"]),
    `commands ${JSON.stringify(reorderCommands)}; ` +
      `backlog order ${JSON.stringify(backlogCards)}`,
  );

  step("drag-cancel");
  const beforeCancel = await win.webContents.executeJavaScript(
    "window.taskBoardCommands.length",
  );
  const cancelSource = await beginDrag(win, "t-landlord");
  const cancelTarget = await dropPoint(win, "today");
  await moveDrag(win, cancelSource, cancelTarget);
  await pressKey(win, "Escape");
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-landlord"]')?.classList.contains("is-dragging") !== true`,
    "Escape to end the drag",
  );
  mouse(win, "mouseUp", cancelTarget.x, cancelTarget.y);
  await sleep(160);
  const cancelCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeCancel);
  const cancelled = await sample(win, "drag-cancel");
  check(
    "drag-cancel",
    cancelCommands.length === 0 &&
      !cancelled.dragGhost &&
      JSON.stringify(columnOf(cancelled, "this-week")?.cards) ===
        JSON.stringify(["t-landlord"]),
    `cancel commands ${JSON.stringify(cancelCommands)}; ` +
      `week ${JSON.stringify(columnOf(cancelled, "this-week")?.cards)}`,
  );

  // ── A column's own Add control creates in that column, not in Backlog ──────
  step("column-add");
  const beforeColumnAdd = await win.webContents.executeJavaScript(
    "window.taskBoardCommands.length",
  );
  await clickSelector(win, '[data-column="today"] .task-column__add');
  await waitFor(
    win,
    `document.querySelector('[data-column="today"] .task-composer input') !== null`,
    "the Today composer to open",
  );
  await clickSelector(win, '[data-column="today"] .task-composer input');
  await win.webContents.insertText("Book the accountant");
  await clickSelector(win, '[data-column="today"] .task-composer__add');
  await waitFor(
    win,
    `[...document.querySelectorAll('[data-column="today"] .task-card__title')].some((el) => el.textContent.trim() === "Book the accountant")`,
    "the column-created card to appear in Today",
  );
  const added = await sample(win, "column-add");
  const columnAddCommands = (
    await win.webContents.executeJavaScript("window.taskBoardCommands")
  ).slice(beforeColumnAdd);
  check(
    "column-add",
    columnAddCommands.length === 1 &&
      columnAddCommands[0]?.type === "createTask" &&
      columnAddCommands[0]?.title === "Book the accountant" &&
      columnAddCommands[0]?.column === "today" &&
      columnOf(added, "today")?.headerCount === "5" &&
      added.total === "12" &&
      tabLabel(added, "backlog") === "Backlog (3)",
    `column add sent ${JSON.stringify(columnAddCommands)}; ` +
      `today=${columnOf(added, "today")?.headerCount}, total=${added.total}, ` +
      `backlog tab=${tabLabel(added, "backlog")}`,
  );

  // ── A press outside the composer closes it; a press inside does not ───────
  step("composer-outside");
  const composing = await sample(win, "composer-open");
  await clickSelector(win, '[data-column="today"] .task-composer input');
  await settleFrames(win);
  const afterInsidePress = await sample(win, "composer-inside");
  await clickSelector(win, ".task-board h2");
  await waitFor(
    win,
    `document.querySelector('[data-testid="task-composer"]') === null`,
    "the composer to close on an outside press",
  );
  const afterOutsidePress = await sample(win, "composer-outside");
  const commandsAfterDismiss = await win.webContents.executeJavaScript(
    "window.taskBoardCommands.length",
  );
  check(
    "composer-outside",
    composing.composer === "today" &&
      afterInsidePress.composer === "today" &&
      afterOutsidePress.composer === null &&
      commandsAfterDismiss === beforeColumnAdd + 1,
    `composing ${JSON.stringify(composing.composer)}; ` +
      `after inside press ${JSON.stringify(afterInsidePress.composer)}; ` +
      `after outside press ${JSON.stringify(afterOutsidePress.composer)}; ` +
      `commands ${commandsAfterDismiss - beforeColumnAdd}`,
  );

  // ── Width: the page expands, the columns grow, then stop at the ceiling ────
  step("widths");
  await loadPage(win);
  const boards = [];
  for (const entry of WIDTHS) {
    win.setContentSize(entry.width, entry.height);
    await settleFrames(win);
    await sleep(180);
    const triage = await sample(win, entry.name);
    await clickSelector(win, '[data-testid="task-view-ledger"]');
    await waitFor(
      win,
      `document.querySelector('[data-testid="task-ledger-view"]') !== null`,
      `the ledger view at ${entry.name}`,
    );
    await settleFrames(win);
    await sleep(140);
    const ledger = await sample(win, `${entry.name}-ledger`);
    await clickSelector(win, '[data-testid="task-view-triage"]');
    await waitFor(
      win,
      `document.querySelector('.task-board')?.dataset.view === "triage"`,
      `the triage view again at ${entry.name}`,
    );
    boards.push({ name: entry.name, width: entry.width, triage, ledger });
  }

  const standardBoard = boards.find((entry) => entry.name === "standard-sheet");
  const expandedBoard = boards.find((entry) => entry.name === "expanded-sheet");
  const wideBoard = boards.find((entry) => entry.name === "wide-sheet");
  const cappedBoard = boards.find((entry) => entry.name === "capped-sheet");
  const columnWidths = (board) => board.columns.map((column) => column.width);
  const spread = (widths) => Math.max(...widths) - Math.min(...widths);

  check(
    "width-growth",
    expandedBoard.triage.page.width > standardBoard.triage.page.width + 200 &&
      spread(columnWidths(standardBoard.triage)) <= 1 &&
      spread(columnWidths(expandedBoard.triage)) <= 1 &&
      spread(columnWidths(wideBoard.triage)) <= 1 &&
      columnWidths(expandedBoard.triage)[0] >= 120 &&
      columnWidths(wideBoard.triage)[0] > columnWidths(expandedBoard.triage)[0] + 40,
    `page ${standardBoard.triage.page.width}→${expandedBoard.triage.page.width}→${wideBoard.triage.page.width}px; ` +
      `active columns ${JSON.stringify(columnWidths(standardBoard.triage))}→` +
      `${JSON.stringify(columnWidths(expandedBoard.triage))}→` +
      `${JSON.stringify(columnWidths(wideBoard.triage))}`,
  );

  check(
    "width-cap",
    cappedBoard.triage.page.width > wideBoard.triage.page.width + 200 &&
      cappedBoard.triage.board.width <= 1441 &&
      Math.abs(cappedBoard.triage.board.width - wideBoard.triage.board.width) <= 1 &&
      Math.abs(columnWidths(cappedBoard.triage)[0] - columnWidths(wideBoard.triage)[0]) <= 1 &&
      cappedBoard.ledger.ledger?.rootRect?.width <= 1441,
    `page ${wideBoard.triage.page.width}→${cappedBoard.triage.page.width}px but board ` +
      `${wideBoard.triage.board.width}→${cappedBoard.triage.board.width}px; ` +
      `active columns ${JSON.stringify(columnWidths(wideBoard.triage))}→` +
      `${JSON.stringify(columnWidths(cappedBoard.triage))}; ` +
      `ledger width ${cappedBoard.ledger.ledger?.rootRect?.width}`,
  );

  // The Supply rail stacks under the active columns on a narrow sheet and sits
  // beside them once the sheet is wide enough.
  const stacked = standardBoard.triage;
  const beside = expandedBoard.triage;
  check(
    "triage-reflow",
    Boolean(stacked.activeGrid && stacked.supply) &&
      stacked.supply.top >= stacked.activeGrid.bottom - 1 &&
      Math.abs(stacked.supply.left - stacked.activeGrid.left) <= 2 &&
      Boolean(beside.activeGrid && beside.supply) &&
      beside.supply.left >= beside.activeGrid.right - 1 &&
      Math.abs(beside.supply.top - beside.activeGrid.top) <= 2 &&
      beside.supply.width < beside.activeGrid.width,
    `standard active ${JSON.stringify(stacked.activeGrid)} supply ${JSON.stringify(stacked.supply)}; ` +
      `expanded active ${JSON.stringify(beside.activeGrid)} supply ${JSON.stringify(beside.supply)}`,
  );

  // Nothing paints past the sheet at any width, in either view.
  const spills = boards.flatMap((entry) => {
    const scroller = entry.triage.scrollport;
    return scroller && scroller.scroll > scroller.client + 1
      ? [{ name: entry.name, scroll: scroller.scroll, client: scroller.client }]
      : [];
  });
  check(
    "no-overflow",
    spills.length === 0 &&
      boards.every((entry) => {
        const t = entry.triage;
        const l = entry.ledger;
        const ledger = l.ledger;
        return (
          Boolean(t.viewport && t.scrollport && t.board && t.page) &&
          t.board.width <= t.page.width + 1 &&
          t.viewport.width <= t.page.width + 1 &&
          t.viewport.scroll <= t.viewport.client + 1 &&
          t.supply &&
          t.supply.right <= t.page.right + 1 &&
          l.scrollport &&
          l.scrollport.scroll <= l.scrollport.client + 1 &&
          Boolean(ledger?.rootRect && ledger.lanesRect && ledger.inspectorRect) &&
          ledger.rootRect.width <= l.page.width + 1 &&
          ledger.lanesRect.right <= l.page.right + 1 &&
          ledger.inspectorRect.right <= l.page.right + 1
        );
      }),
    `page spills: ${JSON.stringify(spills)}; ` +
      `boards ${JSON.stringify(
        boards.map((entry) => ({
          name: entry.name,
          page: entry.triage.page?.width,
          board: entry.triage.board?.width,
          viewport: entry.triage.viewport,
          supplyRight: entry.triage.supply?.right,
          ledgerRoot: entry.ledger.ledger?.rootRect?.width,
          ledgerLanesRight: entry.ledger.ledger?.lanesRect?.right,
          ledgerInspectorRight: entry.ledger.ledger?.inspectorRect?.right,
        })),
      )}`,
  );

  // ── Artifact: the board as the operator sees it, in both views ─────────────
  step("artifact");
  await loadPage(win);
  fs.mkdirSync(artifactsDir, { recursive: true });

  win.setContentSize(WIDTHS[0].width, WIDTHS[0].height);
  await settleFrames(win);
  await sleep(180);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "task-board-standard.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-standard.png skipped] ${error}`);
  }

  win.setContentSize(WIDTHS[1].width, WIDTHS[1].height);
  await settleFrames(win);
  await sleep(180);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "task-board.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board.png skipped] ${error}`);
  }

  await openMenu(win, "t-ship");
  await settleFrames(win);
  await sleep(150);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "task-board-menu.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-menu.png skipped] ${error}`);
  }

  // The card's own details, where the column picker lives now.
  await clickSelector(win, `[data-task-id="t-ship"] [data-testid="task-menu-edit"]`);
  await waitFor(
    win,
    `document.querySelector('[data-task-id="t-ship"]')?.classList.contains("is-open")`,
    "the card's editor to open for the screenshot",
  );
  await settleFrames(win);
  await sleep(150);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "task-board-editor.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-editor.png skipped] ${error}`);
  }

  // The Horizon Ledger with its Selected Task inspector.
  await clickSelector(win, '[data-testid="task-view-ledger"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="task-ledger-view"]') !== null`,
    "the ledger view for the screenshot",
  );
  await clickSelector(
    win,
    '[data-testid="task-ledger-row"][data-task-id="t-ship"] .task-lane__select',
  );
  await waitFor(
    win,
    `document.querySelector(".task-ledger__inspector-title")?.textContent.trim() === "Ship the redesigned Act board"`,
    "the ledger inspector for the screenshot",
  );
  await settleFrames(win);
  await sleep(150);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "task-board-ledger.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-ledger.png skipped] ${error}`);
  }

  // The same board in the day palette: the columns are wells on the page and the
  // cards step up, in both halves of the Dark Ladder.
  step("artifact-light");
  await loadPage(win, "&mode=light");
  win.setContentSize(WIDTHS[1].width, WIDTHS[1].height);
  await settleFrames(win);
  await sleep(180);
  try {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(artifactsDir, "task-board-light.png"), image.toPNG());
  } catch (error) {
    console.log(`[task-board-light.png skipped] ${error}`);
  }

  const unexpectedBridgeCalls = await win.webContents.executeJavaScript(
    "window.taskBoardUnexpectedCalls",
  );
  check(
    "clean",
    consoleErrors.length === 0 && unexpectedBridgeCalls.length === 0,
    `the page logged ${consoleErrors.length} error(s) and reached for ${unexpectedBridgeCalls.length} ` +
      `unmodelled bridge method(s)${unexpectedBridgeCalls.length ? `: ${unexpectedBridgeCalls.join(", ")}` : ""}`,
  );

  const report = {
    pass: errors.length === 0,
    failures: errors,
    what:
      "the Act page's task board after the v0.5.0 redesign: header before board, a Triage Split of " +
      "three active columns (In-progress, Today, This week) beside a tabbed Supply rail " +
      "(Backlog, 30d, Done, Recurring) that stacks under the columns on a narrow sheet, a Horizon " +
      "Ledger toggle with six horizon lanes and a persistent Selected Task inspector whose Send to " +
      "agent control is the raised key, card titles at the column heading's own size, the " +
      "agent-added mark on exactly the card an agent created, a compact Send-to-agent control on " +
      "every card foot that asks first and hands the card's context to one new chat, a column " +
      "composer that closes on an outside press, cards dragged across the split or reordered in " +
      "place, and a board that widens with the sheet up to its own 90rem ceiling",
    skin,
    checks: {
      scenarios,
      widths: boards.map((entry) => ({
        name: entry.name,
        width: entry.width,
        triage: {
          pageWidth: entry.triage.page.width,
          page: entry.triage.page,
          boardWidth: entry.triage.board.width,
          activeGridWidth: entry.triage.activeGrid?.width ?? null,
          activeGrid: entry.triage.activeGrid,
          activeColumns: entry.triage.columns,
          supply: entry.triage.supply,
          tracks: entry.triage.gridTracks,
          total: entry.triage.total,
          scrollport: entry.triage.scrollport,
          viewport: entry.triage.viewport,
        },
        ledger: {
          pageWidth: entry.ledger.page.width,
          boardWidth: entry.ledger.board.width,
          rootWidth: entry.ledger.ledger?.rootRect?.width ?? null,
          lanesWidth: entry.ledger.ledger?.lanesRect?.width ?? null,
          inspectorWidth: entry.ledger.ledger?.inspectorRect?.width ?? null,
          laneCount: entry.ledger.ledger?.laneCount ?? 0,
          rows: entry.ledger.ledger?.rows ?? 0,
          scrollport: entry.ledger.scrollport,
        },
      })),
      dom: {
        pageChildren: standard.pageChildren,
        heading: standard.heading,
        cardCount: standard.cards.length,
        cardRadii: standard.cards.map((card) => card.radius),
        columnRadii: standard.columns.map((column) => column.radius),
        supplyRadius: standard.supplyColumn?.radius ?? null,
        chips: standard.cards.map((card) => ({ id: card.id, chips: card.chips })),
        // The two sizes the operator compared, as rendered pixels.
        cardTitlePx,
        columnTitlePx,
        // The provenance mark, and the send-to-agent control on every card.
        agentBadges: standard.cards.map((card) => ({
          id: card.id,
          badge: card.agentBadge,
        })),
        sendAgentControls: standard.cards.map((card) => ({
          id: card.id,
          title: card.title,
          control: card.sendAgent,
        })),
        triage: {
          columns: standard.columns,
          supplyTabs: standard.supplyTabs,
          supplyColumn: standard.supplyColumn,
          viewToggle: standard.viewToggle,
          total: standard.total,
        },
        ledger: {
          default: ledgerDefault.ledger,
          expanded: ledgerExpanded.ledger,
          selected: ledgerSelected.ledger,
        },
        // What the one send-to-agent press created and told the dock.
        // What the confirmation asked, when it was up.
        dialog: confirming.dialog,
        sendAgent: {
          sessions: sent.sessions,
          dock: sent.dock,
          mapCommands: sendCommands,
          // The question the press asks first, and the proof that asking it
          // starts nothing.
          confirmation: {
            dialog: confirming.dialog,
            sessions: confirming.sessions,
            dock: confirming.dock,
          },
          // Answering no: the question closed, nothing was created.
          cancelled: {
            dialog: cancelledSend.dialog,
            sessions: cancelledSend.sessions,
            dock: cancelledSend.dock,
            mapCommands: cancelledCommands,
          },
          // The failed press: the banner the operator reads, and the proof that
          // a failure created no chat and moved no card.
          failure: {
            error: failureText,
            sessions: failedSend.sessions,
            dock: failedSend.dock,
          },
        },
        bareDeletes: standard.cards.reduce((n, card) => n + card.bareDeletes, 0),
        menu: ship?.menu ?? null,
      },
      unexpectedBridgeCalls,
      consoleErrors,
    },
  };
  fs.writeFileSync(
    path.join(artifactsDir, "task-board.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  for (const entry of boards) {
    console.log(
      `${entry.name.padEnd(15)} ${entry.width}px window: page ${entry.triage.page.width}px, ` +
        `active columns ${JSON.stringify(columnWidths(entry.triage))}, board ${entry.triage.board.width}px, ` +
        `ledger ${entry.ledger.ledger?.rootRect?.width}px`,
    );
  }
  for (const scenario of scenarios) {
    console.log(
      `${scenario.name}: ${scenario.pass ? "PASS" : "FAIL"}${scenario.detail ? ` — ${scenario.detail}` : ""}`,
    );
  }
  console.log(`failures: ${errors.length === 0 ? "none" : errors.join("; ")}`);

  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

setTimeout(() => {
  console.error("task-board rig timed out");
  app.exit(1);
}, 120_000);
