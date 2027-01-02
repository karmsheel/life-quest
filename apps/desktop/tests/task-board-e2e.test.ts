import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * The Act page and its task board, rendered by the real page in a real layout
 * engine. The claims live in `e2e/task-board.electron.mjs`; this file runs that
 * driver and refuses a report that does not hold.
 *
 * The shipped board (v0.5.0 Act wing redesign) has two views, toggled from the
 * board's own heading:
 *
 *   Triage Split (default) — three execution columns (In-progress, Today, This
 *   week) with a tabbed Supply rail (Backlog, 30d, Done, Recurring). Narrow
 *   sheets stack the rail under the columns; wider sheets put it beside them.
 *
 *   Horizon Ledger — six stacked horizon lanes with a persistent Selected Task
 *   inspector whose Send to agent control is the raised key. Done starts
 *   collapsed.
 *
 * What this rig measures on that board:
 *
 *   the page draws its header before the board; the Triage Split's three
 *   columns are titled, counted and ordered as shipped, and the Supply tabs each
 *   show only their own horizon (Recurring shows the standing-schedules panel,
 *   never cards); the Horizon Ledger toggle draws six lanes, Done starts
 *   collapsed, expanding it shows its row, and selecting a row updates the
 *   inspector;
 *
 *   "the design is not consistent with the rest of the app" — card and column
 *   radii are read as computed pixels, not class names;
 *
 *   "put the delete option under a 3-dot menu on the card" — no card draws a bare
 *   Delete, the menu opens with one, and Delete removes the card through the
 *   board's own command;
 *
 *   "the heading size of the various cards is too big — reduce it to the heading
 *   size in the columns" — both sizes are read as computed pixels and compared,
 *   card by card, against the column heading above it;
 *
 *   "add an icon that signifies the card was added by the agent, hover says added
 *   by agent" — exactly the agent-seeded card wears the mark, and its tooltip and
 *   accessible name both say "Added by agent";
 *
 *   "send to agent" — every card foot offers the compact control whose visible
 *   label names its own task; pressing it asks a confirmation that explains the
 *   new session and the card's context, cancelling starts nothing, and confirming
 *   creates ONE new chat, gives it the task's id and details, and instructs the
 *   agent to call `move_task` into Done only when the work is genuinely complete.
 *   Sending writes no map command: the agent moves the card, not the person
 *   sending it;
 *
 *   "when I click add a task under a column... when I click outside the column the
 *   modal does not disappear as it should" — the column composer is open, a press
 *   inside it keeps it open, and a press outside it closes it without writing;
 *
 *   cards drag across the split (Supply Backlog into Today) or reorder in place;
 *   a cancelled drag writes nothing; a column's own Add creates in that column;
 *   the board widens with the sheet up to its 90rem ceiling and the Supply rail
 *   reflows from stacked to beside; nothing paints past the sheet at any width in
 *   either view.
 *
 * The rig needs the Vite dev server. With the server down the test skips;
 * `npm run dev` in another terminal brings it up. `LIFEQUEST_DEV_PORT` lets the
 * rig point at a server other than 5173 (the port the operator's own dev holds).
 *
 * The artifact is `e2e/artifacts/task-board.json` plus the `.png`s the driver
 * captures: same command, same claims, no eyeballing the app required.
 */

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = Number(process.env.LIFEQUEST_DEV_PORT ?? 5173);
const REPORT = path.join(desktopRoot, "e2e/artifacts/task-board.json");
const SHOTS = [
  path.join(desktopRoot, "e2e/artifacts/task-board.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-standard.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-menu.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-editor.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-drag.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-send-confirm.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-ledger.png"),
  path.join(desktopRoot, "e2e/artifacts/task-board-light.png"),
];

/** Every claim the driver must have recorded, by name. */
const SCENARIOS = [
  "skin",
  "page-order",
  "page-trimmed",
  "triage-split",
  "supply-tabs",
  "ledger-view",
  "card-anatomy",
  "card-title-scale",
  "agent-origin",
  "send-agent-control",
  "menu",
  "menu-outside",
  "menu-escape",
  "send-agent-confirm",
  "send-agent-cancel",
  "send-agent",
  "send-agent-failure",
  "delete",
  "edit-open",
  "edit-move",
  "create",
  "drag-across",
  "drag-reorder",
  "drag-cancel",
  "column-add",
  "composer-outside",
  "width-growth",
  "width-cap",
  "triage-reflow",
  "no-overflow",
  "clean",
];

type Rect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type Column = {
  id: string;
  label: string;
  headerCount: string;
  width: number;
  radius: number;
  cardCount: number;
  cards: string[];
};

type SupplyColumn = {
  id: string;
  hasHead: boolean;
  radius: number;
  cardCount: number;
  cards: string[];
};

type SupplyTab = { label: string; selected: boolean; testid: string };

type Lane = {
  id: string;
  label: string;
  count: string;
  expanded: boolean;
  rows: string[];
  selected: string[];
};

type LedgerSample = {
  active: boolean;
  lanes: Lane[];
  laneCount: number;
  rows: number;
  rootRect: Rect | null;
  lanesRect: Rect | null;
  inspectorRect: Rect | null;
  inspector: {
    exists: boolean;
    title: string | null;
    hasEditor: boolean;
    columnSelect: boolean;
    hasDelete: boolean;
    send: {
      label: string | null;
      text: string | null;
      style: { backgroundImage: string; boxShadow: string };
    } | null;
  } | null;
};

type WidthSample = {
  name: string;
  width: number;
  triage: {
    pageWidth: number;
    page: Rect | null;
    boardWidth: number;
    activeGridWidth: number | null;
    activeGrid: Rect | null;
    activeColumns: Column[];
    supply: Rect | null;
    total: string;
    scrollport: { client: number; scroll: number; overflowX: string } | null;
    viewport: {
      width: number;
      client: number;
      scroll: number;
      scrollLeft: number;
      overflowX: string;
    } | null;
  };
  ledger: {
    pageWidth: number;
    boardWidth: number;
    rootWidth: number | null;
    lanesWidth: number | null;
    inspectorWidth: number | null;
    laneCount: number;
    rows: number;
    scrollport: { client: number; scroll: number; overflowX: string } | null;
  };
};

type Scenario = { name: string; pass: boolean; detail: string | null };

type Chip = { label: string; danger: boolean };

type Mark = { label: string | null; title: string | null };

type DialogState = {
  role: string | null;
  modal: string | null;
  title: string | null;
  message: string | null;
  confirm: string | null;
  cancel: string | null;
};

type SendAgentControl = {
  label: string | null;
  title: string | null;
  text: string | null;
  tag: string;
  inFoot: boolean;
  compact: boolean;
  iconFirst: boolean;
  box: {
    button: number;
    card: number;
    labelClient: number | null;
    labelScroll: number | null;
  };
};

type SendAgentReport = {
  sessions: { id: string; title: string }[];
  dock: {
    requestedSessionId: string | null;
    requestedKickoff: string | null;
  } | null;
  mapCommands: { type?: string }[];
  confirmation: {
    dialog: DialogState | null;
    sessions: { id: string; title: string }[];
    dock: {
      requestedSessionId: string | null;
      requestedKickoff: string | null;
    } | null;
  };
  cancelled: {
    dialog: DialogState | null;
    sessions: { id: string; title: string }[];
    dock: {
      requestedSessionId: string | null;
      requestedKickoff: string | null;
    } | null;
    mapCommands: { type?: string }[];
  };
  failure: {
    error: string | null;
    sessions: { id: string; title: string }[];
    dock: {
      requestedSessionId: string | null;
      requestedKickoff: string | null;
    } | null;
  };
};

type Report = {
  pass: boolean;
  failures: string[];
  what: string;
  skin: { name: string; applied: string | null };
  checks: {
    scenarios: Scenario[];
    widths: WidthSample[];
    dom: {
      pageChildren: string[];
      heading: string | null;
      cardCount: number;
      cardRadii: number[];
      columnRadii: number[];
      supplyRadius: number;
      chips: { id: string; chips: Chip[] }[];
      cardTitlePx: (number | null)[];
      columnTitlePx: (number | null)[];
      agentBadges: { id: string; badge: Mark | null }[];
      sendAgentControls: { id: string; title: string; control: SendAgentControl | null }[];
      triage: {
        columns: Column[];
        supplyTabs: SupplyTab[];
        supplyColumn: SupplyColumn | null;
        viewToggle: { label: string | null; checked: boolean; testid: string | null }[];
        total: string | null;
      };
      ledger: {
        default: LedgerSample | null;
        expanded: LedgerSample | null;
        selected: LedgerSample | null;
      };
      sendAgent: SendAgentReport;
      dialog: DialogState | null;
      bareDeletes: number;
      menu: {
        role: string;
        items: string[];
        testIds: string[];
        danger: string[];
      } | null;
    };
    unexpectedBridgeCalls: string[];
    consoleErrors: string[];
  };
};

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
      [path.join(desktopRoot, "e2e/task-board.electron.mjs")],
      {
        cwd: desktopRoot,
        timeout: 180_000,
        // The driver's own log names the step it reached; inheriting stdio keeps
        // a crash legible instead of reducing it to a bare exit code.
        stdio: "inherit",
        env: {
          ...process.env,
          LIFEQUEST_E2E_URL: `http://127.0.0.1:${DEV_PORT}/e2e/task-board.html`,
        },
      },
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

const columnWidths = (sample: WidthSample) =>
  sample.triage.activeColumns.map((column) => column.width);

describe("Act task board e2e", () => {
  it("is the board the operator asked for, at every width", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` ` +
          `(or set LIFEQUEST_DEV_PORT) to include this e2e`,
      );
      return;
    }

    const code = await runDriver();
    assert.equal(code, 0, "the task-board driver reported a failure");
    assert.ok(fs.existsSync(REPORT), `the driver wrote no report at ${REPORT}`);

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.equal(report.pass, true, `the report failed: ${report.failures.join("; ")}`);
    assert.deepEqual(report.failures, []);
    assert.ok(report.skin.name, "the harness painted no skin");
    assert.equal(report.skin.applied, report.skin.name, "the harness painted the wrong skin");

    assert.deepEqual(
      report.checks.scenarios.map((scenario) => scenario.name),
      SCENARIOS,
      "the driver's claims moved",
    );
    for (const scenario of report.checks.scenarios) {
      assert.equal(scenario.pass, true, `${scenario.name}: ${scenario.detail}`);
    }

    // ── Page order and card anatomy ───────────────────────────────────────────
    const dom = report.checks.dom;
    assert.deepEqual(
      dom.pageChildren.slice(0, 2),
      ["header", "board"],
      "the Act page draws its board before its header",
    );
    assert.equal(dom.cardCount, 9, "the Triage Split's nine visible cards are not on the board");
    assert.deepEqual(
      [...new Set(dom.cardRadii)],
      [2],
      "cards are not at the studio sheet's 2px step",
    );
    assert.deepEqual(
      [...new Set(dom.columnRadii)],
      [2],
      "columns are not at the studio sheet's 2px step",
    );
    assert.equal(dom.supplyRadius, 2, "the Supply rail column is not at the 2px step");
    assert.equal(dom.bareDeletes, 0, "a card still draws a bare Delete");

    // The dangling link is legible as a missing link, in the destructive ink.
    const legacy = dom.chips.find((entry) => entry.id === "t-legacy");
    assert.ok(legacy, "the dangling-link card is not on the board");
    assert.deepEqual(
      legacy?.chips.filter((chip) => chip.danger).map((chip) => chip.label),
      ["Missing goal"],
      "a dangling goal is not marked as missing",
    );

    // ── The Triage Split and its Supply rail ──────────────────────────────────
    assert.deepEqual(
      dom.triage.columns.map((column) => column.id),
      ["in-progress", "today", "this-week"],
      "the active columns moved",
    );
    assert.deepEqual(
      dom.triage.columns.map((column) => column.label),
      ["In-progress", "Today", "This week"],
      "the active column labels moved",
    );
    assert.deepEqual(
      dom.triage.columns.map((column) => column.headerCount),
      ["1", "2", "2"],
      "the active column counts moved",
    );
    assert.deepEqual(
      dom.triage.columns.map((column) => column.cardCount),
      [1, 2, 2],
      "the active columns carry the wrong cards",
    );
    assert.deepEqual(
      dom.triage.supplyTabs.map((tab) => tab.label),
      ["Backlog (4)", "30d (1)", "Done (1)", "Recurring (0)"],
      "the Supply rail's tabs moved",
    );
    assert.equal(dom.triage.supplyColumn?.id, "backlog", "the Supply rail's default tab moved");
    assert.equal(dom.triage.supplyColumn?.hasHead, false, "the Supply column repeats its heading");
    assert.equal(dom.triage.supplyColumn?.cardCount, 4, "the Backlog tab's cards moved");
    assert.equal(dom.triage.total, "11", "the board's total moved");
    assert.deepEqual(
      dom.triage.viewToggle.map((entry) => [entry.label, entry.checked, entry.testid]),
      [
        ["Triage Split", true, "task-view-triage"],
        ["Horizon Ledger", false, "task-view-ledger"],
      ],
      "the view toggle moved",
    );

    // ── Cards are titled at the columns' own heading size ─────────────────────
    const columnSizes = [...new Set(dom.columnTitlePx)];
    assert.equal(columnSizes.length, 1, `column headings disagree: ${JSON.stringify(columnSizes)}`);
    const headingPx = columnSizes[0];
    assert.ok(typeof headingPx === "number" && headingPx > 0, "no column heading size was measured");
    assert.equal(
      dom.cardTitlePx.length,
      dom.cardCount,
      "not every card's title was measured",
    );
    for (const size of dom.cardTitlePx) {
      assert.equal(
        size,
        headingPx,
        `a card title is not the column heading's size: ${size}px vs ${headingPx}px`,
      );
    }

    // ── Provenance: one agent-added card, marked and labelled ─────────────────
    const marked = dom.agentBadges.filter((entry) => entry.badge);
    assert.equal(marked.length, 1, `an agent mark is on ${marked.length} cards, not one`);
    assert.equal(marked[0]?.id, "t-banking", "the mark is on the wrong card");
    assert.equal(marked[0]?.badge?.label, "Added by agent", "the mark's accessible name moved");
    assert.equal(marked[0]?.badge?.title, "Added by agent", "the mark's hover text moved");

    // ── Send-to-agent: a first-class control, a new chat, a completion gate ───
    assert.equal(
      dom.sendAgentControls.length,
      dom.cardCount,
      "not every card offers a send-to-agent control",
    );
    for (const entry of dom.sendAgentControls) {
      assert.equal(entry.control?.tag, "button", `${entry.id}'s send-to-agent is not a button`);
      assert.equal(entry.control?.inFoot, true, `${entry.id}'s send-to-agent left the card foot`);
      assert.equal(
        entry.control?.compact,
        true,
        `${entry.id}'s send-to-agent is not the compact foot control`,
      );
      assert.equal(
        entry.control?.title,
        "Send to agent",
        `${entry.id}'s send-to-agent tooltip moved`,
      );
      assert.equal(
        entry.control?.text,
        "Send to agent",
        `${entry.id}'s send-to-agent visible label moved`,
      );
      assert.equal(
        entry.control?.label,
        `Send to agent: ${entry.title}`,
        `${entry.id}'s send-to-agent accessible name does not lead with its visible label`,
      );
      assert.equal(
        entry.control?.iconFirst,
        true,
        `${entry.id}'s send-to-agent has no Send glyph before the words`,
      );
      assert.ok(
        typeof entry.control?.box.labelClient === "number" &&
          typeof entry.control?.box.labelScroll === "number" &&
          entry.control.box.labelScroll <= entry.control.box.labelClient + 1,
        `${entry.id}'s send-to-agent label is ellipsized: ${JSON.stringify(entry.control?.box)}`,
      );
    }

    // ── The Horizon Ledger and its persistent inspector ───────────────────────
    const ledgerDefault = dom.ledger.default;
    const ledgerExpanded = dom.ledger.expanded;
    const ledgerSelected = dom.ledger.selected;
    assert.ok(ledgerDefault, "the Horizon Ledger was not sampled");
    assert.deepEqual(
      ledgerDefault?.lanes.map((lane) => lane.id),
      ["in-progress", "today", "this-week", "next-30-days", "backlog", "done"],
      "the ledger lanes moved",
    );
    assert.deepEqual(
      ledgerDefault?.lanes.map((lane) => lane.label),
      ["In-progress", "Today", "This week", "Next 30 days", "Backlog", "Done"],
      "the ledger lane labels moved",
    );
    assert.deepEqual(
      ledgerDefault?.lanes.map((lane) => lane.count),
      ["1", "2", "2", "1", "4", "1"],
      "the ledger lane counts moved",
    );
    assert.equal(ledgerDefault?.lanes[5]?.expanded, false, "Done does not start collapsed");
    assert.deepEqual(ledgerDefault?.lanes[5]?.rows, [], "the collapsed Done lane still shows rows");
    assert.equal(ledgerDefault?.rows, 10, "the ledger's default rows moved");
    assert.equal(
      ledgerDefault?.inspector?.title,
      "Review last month's spending",
      "the inspector does not preselect today's first task",
    );
    assert.equal(ledgerDefault?.inspector?.hasEditor, true, "the inspector draws no task editor");
    assert.equal(
      ledgerDefault?.inspector?.columnSelect,
      true,
      "the inspector's column picker is missing",
    );
    assert.equal(ledgerDefault?.inspector?.hasDelete, true, "the inspector lost its delete control");
    assert.equal(ledgerExpanded?.lanes[5]?.expanded, true, "the Done lane did not expand");
    assert.deepEqual(ledgerExpanded?.lanes[5]?.rows, ["t-savings"], "the Done lane's row moved");
    assert.equal(ledgerExpanded?.rows, 11, "expanding Done does not show all eleven rows");
    assert.equal(
      ledgerSelected?.inspector?.title,
      "Ship the redesigned Act board",
      "selecting a ledger row does not update the inspector",
    );
    assert.deepEqual(
      ledgerSelected?.lanes[2]?.selected,
      ["t-ship"],
      "the selected ledger row is not marked",
    );
    const ledgerSend = ledgerSelected?.inspector?.send;
    assert.equal(ledgerSend?.text, "Send to agent", "the inspector's send control moved");
    assert.equal(
      ledgerSend?.label,
      "Send to agent: Ship the redesigned Act board",
      "the inspector's send control lost its task-specific name",
    );
    assert.match(
      ledgerSend?.style.backgroundImage ?? "",
      /gradient/,
      "the inspector's send control is not the raised key",
    );
    assert.notEqual(
      ledgerSend?.style.boxShadow,
      "none",
      "the inspector's send control has no lift",
    );

    // ── The press asks first, and the question explains the session ──────────
    const confirmation = dom.sendAgent.confirmation;
    assert.equal(confirmation.dialog?.role, "dialog", "the confirmation is not a dialog");
    assert.equal(confirmation.dialog?.modal, "true", "the confirmation is not modal");
    assert.equal(confirmation.dialog?.title, "Send to agent", "the question's heading moved");
    assert.equal(confirmation.dialog?.confirm, "Send to agent", "the confirming control moved");
    assert.equal(confirmation.dialog?.cancel, "Cancel", "the cancelling control moved");
    for (const phrase of ["starts a new session", "context", "start working"]) {
      assert.ok(
        (confirmation.dialog?.message ?? "").includes(phrase),
        `the confirmation does not explain ${JSON.stringify(phrase)}: ${confirmation.dialog?.message}`,
      );
    }
    assert.equal(confirmation.sessions.length, 0, "asking started a chat before the answer");
    assert.equal(
      confirmation.dock?.requestedSessionId ?? null,
      null,
      "asking re-pointed the dock before the answer",
    );

    // ── Cancelling starts nothing ─────────────────────────────────────────────
    const cancelled = dom.sendAgent.cancelled;
    assert.equal(cancelled.dialog, null, "the question stayed up after cancel");
    assert.equal(cancelled.sessions.length, 0, "cancelling still created a chat");
    assert.equal(
      cancelled.dock?.requestedSessionId ?? null,
      null,
      "cancelling still re-pointed the dock",
    );
    assert.deepEqual(cancelled.mapCommands, [], "cancelling wrote a map command");

    const sendAgent = dom.sendAgent;
    assert.equal(sendAgent.sessions.length, 1, "send-to-agent did not create exactly one chat");
    assert.ok(
      sendAgent.sessions[0]?.title.includes("Ship the redesigned Act board"),
      `the chat is not named for the task: ${sendAgent.sessions[0]?.title}`,
    );
    assert.equal(
      sendAgent.dock?.requestedSessionId,
      sendAgent.sessions[0]?.id,
      "the dock was not asked to open the new chat",
    );
    const kickoff = sendAgent.dock?.requestedKickoff ?? "";
    for (const required of [
      "Task id: t-ship",
      "Ship the redesigned Act board",
      "Menus, column rhythm, responsive widths.",
      // The board-resolved link labels, not ids: a broken sendToAgentContext
      // cannot pass by handing the agent a well-formed prompt about nothing.
      "Column: This week",
      "Goal: Ship a calmer operating system",
      "Project: Act board redesign",
      "Week item: Weekly review",
      "move_task",
      'column: "done"',
    ]) {
      assert.ok(kickoff.includes(required), `the kickoff is missing ${JSON.stringify(required)}`);
    }
    assert.equal(
      sendAgent.mapCommands.length,
      1,
      `sending a task should link the chat via linkTaskChat, got ${JSON.stringify(sendAgent.mapCommands)}`,
    );
    assert.equal(
      sendAgent.mapCommands[0]?.type,
      "linkTaskChat",
      "sending a task did not emit linkTaskChat",
    );

    // A failure is reported, and creates no chat and no card movement.
    assert.equal(sendAgent.failure.error, "gateway down", "a failed send-to-agent is not reported");
    assert.equal(
      sendAgent.failure.sessions.length,
      1,
      "a failed send-to-agent still created a chat",
    );
    assert.equal(
      sendAgent.failure.dock?.requestedSessionId,
      sendAgent.sessions[0]?.id,
      "a failed send-to-agent still re-pointed the dock at a chat",
    );

    // ── The 3-dot holds the destructive action ────────────────────────────────
    assert.deepEqual(
      dom.menu?.items,
      ["Edit details", "Delete"],
      "the card menu's items moved",
    );
    assert.deepEqual(
      dom.menu?.testIds,
      ["task-menu-edit", "task-menu-delete"],
      "the card menu's test ids moved",
    );
    assert.deepEqual(
      dom.menu?.danger,
      ["Delete"],
      "Delete is not the menu's destructive item",
    );
    assert.equal(dom.menu?.role, "menu", "the popup is not a menu");

    // ── Width: the board widens with the sheet and stops at its ceiling ───────
    assert.deepEqual(
      report.checks.widths.map((entry) => entry.name),
      ["standard-sheet", "expanded-sheet", "wide-sheet", "capped-sheet"],
      "the sampled widths moved",
    );
    const [standard, expanded, wide, capped] = report.checks.widths;

    for (const entry of report.checks.widths) {
      assert.equal(entry.triage.activeColumns.length, 3, `not three active columns at ${entry.name}`);
      assert.deepEqual(
        entry.triage.activeColumns.map((column) => column.id),
        ["in-progress", "today", "this-week"],
        `the active column order moved at ${entry.name}`,
      );
      const widths = columnWidths(entry);
      assert.ok(
        Math.max(...widths) - Math.min(...widths) <= 1,
        `active columns are unequal at ${entry.name}: ${JSON.stringify(widths)}`,
      );
      for (const width of widths) {
        assert.ok(
          width >= 120,
          `an active column fell below the readable floor at ${entry.name}: ${width}px`,
        );
      }
      assert.equal(entry.ledger.laneCount, 6, `not six ledger lanes at ${entry.name}`);
    }

    assert.ok(
      expanded.triage.pageWidth > standard.triage.pageWidth + 200,
      `the page did not expand: ${standard.triage.pageWidth} → ${expanded.triage.pageWidth}`,
    );
    assert.ok(
      columnWidths(wide)[0] > columnWidths(expanded)[0] + 40,
      `active columns did not widen: ${JSON.stringify(columnWidths(expanded))} → ` +
        `${JSON.stringify(columnWidths(wide))}`,
    );

    // "Up to a point": the sheet keeps expanding, the board does not.
    assert.ok(
      capped.triage.pageWidth > wide.triage.pageWidth + 200,
      `the capped sheet did not expand: ${wide.triage.pageWidth} → ${capped.triage.pageWidth}`,
    );
    assert.ok(
      capped.triage.boardWidth <= 1441,
      `the board grew past its 90rem ceiling: ${capped.triage.boardWidth}px`,
    );
    assert.ok(
      Math.abs(capped.triage.boardWidth - wide.triage.boardWidth) <= 1,
      `the board kept growing past its ceiling: ${wide.triage.boardWidth} → ${capped.triage.boardWidth}`,
    );
    assert.ok(
      Math.abs(columnWidths(capped)[0] - columnWidths(wide)[0]) <= 1,
      `an active column grew past its ceiling: ${columnWidths(wide)[0]} → ${columnWidths(capped)[0]}`,
    );
    assert.ok(
      (capped.ledger.rootWidth ?? 0) <= 1441,
      `the ledger grew past its ceiling: ${capped.ledger.rootWidth}px`,
    );

    // The Supply rail stacks under the active columns on a narrow sheet and sits
    // beside them once the sheet is wide enough.
    assert.ok(
      standard.triage.activeGrid && standard.triage.supply,
      "no triage geometry was measured at the standard sheet",
    );
    assert.ok(
      (standard.triage.supply?.top ?? 0) >= (standard.triage.activeGrid?.bottom ?? Infinity) - 1,
      `the Supply rail does not stack under the columns at the standard sheet: ` +
        `${JSON.stringify(standard.triage.supply)} vs ${JSON.stringify(standard.triage.activeGrid)}`,
    );
    assert.ok(
      expanded.triage.activeGrid &&
        expanded.triage.supply &&
        expanded.triage.supply.left >= expanded.triage.activeGrid.right - 1 &&
        Math.abs(expanded.triage.supply.top - expanded.triage.activeGrid.top) <= 2 &&
        expanded.triage.supply.width < expanded.triage.activeGrid.width,
      `the Supply rail does not sit beside the columns at the expanded sheet: ` +
        `${JSON.stringify(expanded.triage.supply)} vs ${JSON.stringify(expanded.triage.activeGrid)}`,
    );

    // Nothing paints past the sheet at any width, in either view.
    for (const entry of report.checks.widths) {
      const scroller = entry.triage.scrollport;
      assert.ok(scroller, `no scrollport at ${entry.name}`);
      assert.ok(
        (scroller?.scroll ?? 0) <= (scroller?.client ?? 0) + 1,
        `the page overflows sideways at ${entry.name}: ${scroller?.scroll} in ${scroller?.client}`,
      );
      assert.ok(
        entry.triage.boardWidth <= entry.triage.pageWidth + 1,
        `the board (${entry.triage.boardWidth}px) is wider than its page (${entry.triage.pageWidth}px) at ${entry.name}`,
      );
      assert.ok(
        entry.triage.viewport && entry.triage.viewport.width <= entry.triage.pageWidth + 1,
        `the board viewport overflows the page at ${entry.name}`,
      );
      assert.ok(
        (entry.triage.viewport?.scroll ?? 0) <= (entry.triage.viewport?.client ?? 0) + 1,
        `the board viewport scrolls sideways at ${entry.name}: ${JSON.stringify(entry.triage.viewport)}`,
      );
      assert.ok(
        (entry.triage.supply?.right ?? Infinity) <=
          (entry.triage.page?.right ?? entry.triage.pageWidth) + 1,
        `the Supply rail paints past the page at ${entry.name}`,
      );
      const ledgerScroller = entry.ledger.scrollport;
      assert.ok(
        (ledgerScroller?.scroll ?? 0) <= (ledgerScroller?.client ?? 0) + 1,
        `the page overflows sideways in the ledger view at ${entry.name}: ${JSON.stringify(ledgerScroller)}`,
      );
      assert.ok(
        (entry.ledger.rootWidth ?? Infinity) <= entry.ledger.pageWidth + 1,
        `the ledger (${entry.ledger.rootWidth}px) is wider than its page (${entry.ledger.pageWidth}px) at ${entry.name}`,
      );
    }

    // ── The artifact ──────────────────────────────────────────────────────────
    for (const shot of SHOTS) {
      assert.ok(fs.existsSync(shot), `the driver captured no ${path.basename(shot)}`);
      assert.ok(fs.statSync(shot).size > 2_000, `${path.basename(shot)} is too small to be a picture`);
    }

    assert.deepEqual(report.checks.unexpectedBridgeCalls, [], "the page reached for an unmodelled bridge method");
    assert.deepEqual(report.checks.consoleErrors, [], "the page logged a console error");
  });
});
