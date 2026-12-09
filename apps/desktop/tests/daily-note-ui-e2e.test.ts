import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/**
 * The Daily Note page and its rail entry, rendered by the real shell in a real
 * layout engine. The claims themselves live in `e2e/daily-note.electron.mjs`,
 * which drives the harness; this file runs that driver and refuses a report that
 * does not hold.
 *
 * The feature this rig is about is an *absence* as much as a presence: the day
 * writes itself, so there is no Save control, and the page's own chrome — the
 * earlier-notes rows and the corners of its buttons — is the page's rather than
 * the engine's.
 *
 * The rig needs the Vite dev server. With the server down the test skips;
 * `npm run dev` in another terminal brings it up.
 *
 * The artifact is `e2e/artifacts/daily-note.json` (plus the `.png` the driver
 * captures): same command, same claims, no eyeballing the app required.
 */

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/daily-note.json");
const SHOT = path.join(desktopRoot, "e2e/artifacts/daily-note.png");
const EDITING_SHOT = path.join(desktopRoot, "e2e/artifacts/daily-note-editing.png");
const MIDSENTENCE_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-midsentence.png",
);
const PANEL_SHOT = path.join(desktopRoot, "e2e/artifacts/daily-note-panel.png");
const SPLIT_RIGHT_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-split-right.png",
);
const SPLIT_LEFT_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-split-left.png",
);
/** The day's page with its own act under the box — the artifact for the report
 *  that this control was black-on-black and sat up with the pager. */
const ANALYZE_SHOT = path.join(desktopRoot, "e2e/artifacts/daily-note-analyze.png");
/** A day that is not today: the only state the shortcut back to today is on
 *  screen in, so the only picture that shows all three of the day's acts. */
const PAST_DAY_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-past-day.png",
);
/** The calendar open over the day: the month, and the days it offers. */
const CALENDAR_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-calendar.png",
);
/** The day's page and its focus sheet after a Forge → Graphite switch: the
 *  artifact for the report that the raised key kept Forge's orange halo. */
const GRAPHITE_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-graphite.png",
);
const GRAPHITE_FOCUS_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-graphite-focus.png",
);
/** The day's page with a soft-wrapped paragraph open as its writing line: the
 *  artifact for the report that the arrows step visual lines, not newlines. */
const ARROWS_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-arrows.png",
);
/** The journal index's own picture: the folder panel with one older week opened,
 *  so the artifact shows both shapes of the tree — a folder row and its files. */
const HISTORY_SHOT = path.join(
  desktopRoot,
  "e2e/artifacts/daily-note-history.png",
);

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
      [path.join(desktopRoot, "e2e/daily-note.electron.mjs")],
      { cwd: desktopRoot, timeout: 150_000 },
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

/** One row of the journal strip: its three cells, and the day it stands for. */
type Row = {
  text: string;
  date: string | null;
  weekday: string | null;
  edited: string | null;
  isoDate: string | null;
  link: boolean;
  current: boolean;
};
type Link = { label: string; href: string | null; icon: boolean; active: boolean };
/**
 * The Documents section in the Home wing: the row that opens the library, its
 * fold, and the pages the fold holds. The journal is the first of them now —
 * About Me sits under it.
 */
type SectionPage = {
  label: string;
  href: string | null;
  icon: boolean;
  active: boolean;
  indent: number;
};
type DocumentsSection = {
  href: string | null;
  open: string | null;
  expanded: string | null;
  fold: boolean;
  pages: SectionPage[];
};
/** A write to the vault, with the day the page was showing when it made it. */
type Write = { date: string; body: string; shown: string | null };
type Corners = { radius: number; height: number; background: string };
/** The earlier-notes index as the page draws it: one framed panel, and the two
 *  shapes of its file tree — a folder for every week, a file for every day. */
type HistoryPanel = {
  borderWidth: number;
  borderStyle: string;
  background: string;
  radius: number;
  bar: boolean;
  head: boolean;
  rowsInside: boolean;
  fileIcons: number;
  folderIcons: number;
  groups: { name: string | null; label: string; count: string; rows: number }[];
  weekFolderIcons: boolean[];
  dayFileIcons: boolean[];
  /** Each folder and the first day under it, as x-offsets in the panel. */
  tree: {
    name: string | null;
    folderIconLeft: number | null;
    firstFileIconLeft: number | null;
    rows: number;
  }[];
  rowHeight: number | null;
};
type Chrome = {
  saveControls: number;
  statusLine: boolean;
  step: number;
  pager: Corners[];
  history: Corners[];
  weekToggles: Corners[];
  historyListStyle: string | null;
  historyHead: string[];
  historyHeadingSize: number | null;
  historyRowSize: number | null;
  /** The index's own panel, or null when the page drew no panel at all. */
  historyPanel: HistoryPanel | null;
};
type Box = {
  left: number;
  top: number;
  width: number;
  height: number;
};
/** One folded week: the label it wears and the rows it is showing right now. */
type WeekRow = {
  start: string | null;
  label: string | null;
  count: string | null;
  expanded: string | null;
  rows: number;
};
/** Where the page's own boxes landed, in viewport pixels. */
type Layout = {
  shellClass: string | null;
  content:
    | (Box & { clientWidth: number; centerX: number })
    | null;
  page: Box | null;
  header: Box | null;
  pager: Box | null;
  prev: Box | null;
  next: Box | null;
  dayLabel: Box | null;
  /** The day and its calendar key as one block — the thing that centres. */
  dayBlock: Box | null;
  workspace: Box | null;
  editor: Box | null;
  history: Box | null;
};
type PanelRow = {
  testId: string | null;
  label: string | null;
  excerpt: string | null;
  expanded: string | null;
  body: string | null;
};
type Panel = {
  heading: string | null;
  count: string | null;
  empty: string | null;
  rows: PanelRow[];
  noteLinks: (string | null)[];
  reviewPeriod: string | null;
  onFire: string | null;
};

/** One day the calendar drew: its date, and whether it may be chosen. */
type PickerDay = {
  date: string | null;
  day: number;
  disabled: boolean;
  selected: boolean;
  today: boolean;
  background: string;
  ariaLabel: string | null;
};

/** One read of the calendar key's popover. */
type PickerSample = {
  open: boolean;
  role?: string | null;
  label?: string | null;
  month?: string | null;
  nextMonthDisabled?: boolean | null;
  position?: string | null;
  radius?: string | null;
  box?: Box | null;
  trigger?: Box | null;
  viewport?: { width: number; height: number } | null;
  rowWidths?: number[];
  days?: PickerDay[];
};

/** What one read of the page's DOM reports. Only the fields this file asserts. */
type Sample = {
  heading: string | null;
  headingTag: string | null;
  headingSize: number | null;
  eyebrowSize: number | null;
  day: string | null;
  dayDate: string | null;
  body: string | null;
  status: string | null;
  chrome: Chrome;
  writes: number;
  nextDisabled: boolean | null;
  prevDisabled: boolean | null;
  prevPresent: boolean;
  nextPresent: boolean;
  prevText: string | null;
  nextText: string | null;
  prevLabel: string | null;
  nextLabel: string | null;
  prevBorder: string | null;
  nextBorder: string | null;
  calendar: {
    present: boolean;
    label?: string | null;
    expanded?: string | null;
    border?: string | null;
    text?: string | null;
  };
  todayButton: boolean;
  todayPlacement: {
    present: boolean;
    inActions?: boolean;
    inPager?: boolean;
    order?: string[];
    index?: number;
    focusIndex?: number;
    leftOfFocus?: boolean;
  };
  error: string | null;
  rows: Row[];
  weeks: WeekRow[];
  layout: Layout;
  editorMinHeight: number | null;
  boxes: number;
  splits: number;
  previews: number;
  writingLines: number;
  blockCount: number;
  rendering: number;
  editing: boolean;
  inputValue: string | null;
  inputPlaceholder: string | null;
  caretInBox: boolean;
  placeholders: number;
  strong: string | null;
  renderedText: string | null;
  showsMarkers: boolean | null;
  boxRect: Box | null;
  inputRect: Box | null;
  renderedRect: Box | null;
};

/** Where the day's own act landed, and how it is painted, read off the DOM. */
type AutomationSample =
  | { present: false }
  | {
      present: true;
      inHeader: boolean;
      inTitleRow: boolean;
      inActions: boolean;
      inCompose: boolean;
      inFooter: boolean;
      footerHasStatus: boolean;
      statusLeftOfRow: boolean;
      levelWithStatus: boolean;
      focusInTitleRow: boolean;
      focusInHeader: boolean;
      analyzeInActions: boolean;
      belowBox: boolean;
      gapBelowBox: number;
      rightEdgeOffBy: number;
      insideBoxColumn: boolean;
      /** The label's computed size, and the page's own base it steps down from. */
      fontSize: number;
      pageFontSize: number;
      lineHeight: number;
      paddingBlockTop: number;
      paddingBlockBottom: number;
      /** The key's border-box height, and the title row's square key beside it. */
      height: number;
      focusHeight: number | null;
      heightBelowFocus: number | null;
      buttonRadius: number;
      step: number;
      noteRadius: number | null;
      backgroundImage: string;
      boxShadow: string;
      color: string;
      disabled: boolean;
      label: string | null;
      /** The painted gradient's two stops, in channel values. */
      fillTop: number[];
      fillBottom: number[];
      /** The sheet the control sits on, in channel values. */
      page: number[];
      faceChroma: number;
      faceLift: number;
      distinctStops: boolean;
    };

/** One surface's painted ink, and how far any of it is from grey. */
type PaintedInk = {
  backgroundImage: string;
  borderColor: string;
  color: string;
  boxShadow: string;
  disabled: boolean;
  chroma: number;
};

/** One skin's tokens and the two raised keys the operator named, read twice. */
type SkinSample = {
  skin: string | null;
  mode: string | null;
  tokens: Record<string, { inline: string; computed: string }>;
  page: PaintedInk | null;
  focus: PaintedInk | null;
};

type SkinSwitch = {
  /** Whether the titlebar's own menu managed the Forge → Graphite switch. */
  switched: boolean;
  skin: string | null;
  cold: { page: SkinSample; focus: SkinSample };
  live: { page: SkinSample; focus: SkinSample } | null;
  tokenMismatches: string[];
  paintMismatches: string[];
};

type Report = {
  pass: boolean;
  failures: string[];
  checks: {
    today: string;
    yesterday: string;
    twoBack: string;
    tomorrow: string;
    farDay: string;
    farDayYear: string;
    rail: Link[];
    /** The Documents section the journal's page lives in. */
    documents: DocumentsSection | null;
    /** The route the harness router is on at landing. */
    landingRoute: string | null;
    /** The Documents fold, measured closed and reopened. */
    documentsFold: {
      closedOpen: string | null;
      closedPages: number;
      closedRoute: string | null;
      reopenedOpen: string | null;
      reopenedPages: number;
    };
    /** Where the journal's old address lands. */
    oldAddress: string | null;
    landing: Sample;
    centering: {
      contentCenter: number | null;
      editorCentre: number | null;
      historyCentre: number | null;
      editorOffBy: number | null;
      historyOffBy: number | null;
    };
    editorMinHeight: number | null;
    weekGroups: WeekRow[];
    farWeek: {
      start: string;
      label: string | null;
      count: string | null;
      openedRows: number | null;
      row: Row | null;
      closedRows: number | null;
    } | null;
    wideRight: Layout;
    wideLeft: Layout;
    /** The calendar key's popover, as the rig read it while it was open. */
    calendar: PickerSample;
    /** The page after a day was chosen from the calendar. */
    calendarPick: Sample;
    automation: AutomationSample;
    emptyParagraphs: Sample;
    box: { boxes: number; splits: number; previews: number; writingLines: number };
    afterTyping: Sample;
    afterWriting: Sample;
    openedParagraph: Sample;
    afterEnter: Sample;
    afterThirdParagraph: Sample;
    afterSave: Sample;
    midSentenceTyping: { value: string; focused: boolean } | null;
    midSentenceWrites: Write[];
    midSentenceAfterSave: Sample;
    midSentenceOnDisk: string | null;
    midSentenceQuiet: { before: number; after: number };
    idleWrites: { before: number; after: number };
    previousDay: Sample;
    emptyDay: Sample;
    afterClearedDraft: Sample;
    clearRefused: Sample;
    afterClearAttempt: string | null;
    afterRefusedLeave: Sample;
    writeFailed: Sample;
    dayHeld: Sample;
    writeRecovered: Sample;
    backToToday: Sample;
    refusedWrite: Sample;
    refusedQuiet: { before: number; after: number };
    afterRetry: Sample;
    writes: Write[];
    firstWrite: Write[];
    journal: Record<string, string>;
    panel: Panel;
    panelOpened: Panel;
    panelEmpty: Panel;
    panelWindow: { start: string; end: string };
    panelExpectedDays: string[];
    unexpectedBridgeCalls: string[];
    consoleErrors: string[];
    /** The Forge → Graphite switch, read cold and live. */
    graphiteSwitch: SkinSwitch;
  };
};

describe("daily note ui e2e", () => {
  it("writes the day on its own in one box, inside Documents in the rail", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    fs.rmSync(SHOT, { force: true });
    fs.rmSync(EDITING_SHOT, { force: true });
    fs.rmSync(MIDSENTENCE_SHOT, { force: true });
    fs.rmSync(PANEL_SHOT, { force: true });
    fs.rmSync(SPLIT_RIGHT_SHOT, { force: true });
    fs.rmSync(SPLIT_LEFT_SHOT, { force: true });
    fs.rmSync(ANALYZE_SHOT, { force: true });
    fs.rmSync(PAST_DAY_SHOT, { force: true });
    fs.rmSync(CALENDAR_SHOT, { force: true });
    fs.rmSync(GRAPHITE_SHOT, { force: true });
    fs.rmSync(GRAPHITE_FOCUS_SHOT, { force: true });
    fs.rmSync(ARROWS_SHOT, { force: true });
    fs.rmSync(HISTORY_SHOT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");
    assert.equal(fs.existsSync(ANALYZE_SHOT), true, "driver captured no picture of the day's act");
    assert.equal(
      fs.existsSync(GRAPHITE_SHOT),
      true,
      "driver captured no picture of the page after the Graphite switch",
    );
    assert.equal(
      fs.existsSync(GRAPHITE_FOCUS_SHOT),
      true,
      "driver captured no picture of the focus page after the Graphite switch",
    );
    assert.equal(
      fs.existsSync(PAST_DAY_SHOT),
      true,
      "driver captured no picture of a day that is not today",
    );
    assert.equal(
      fs.existsSync(CALENDAR_SHOT),
      true,
      "driver captured no picture of the calendar",
    );
    assert.equal(
      fs.existsSync(HISTORY_SHOT),
      true,
      "driver captured no picture of the earlier-notes folder panel",
    );

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    const { today, yesterday, twoBack, tomorrow, farDay, farDayYear } = report.checks;

    // The rail: the journal is a page inside Documents now, and the shelf's
    // Daily Journal row is the day in focus mode. The two are two ways into one
    // day — the full page with the editor, the pager and the earlier notes; and
    // the one page of paper — rather than two addresses for one page.
    assert.equal(
      report.checks.landingRoute,
      "/documents/daily-journal",
      `the journal's page is at ${JSON.stringify(report.checks.landingRoute)}`,
    );
    assert.deepEqual(
      report.checks.rail.map((entry) => entry.label),
      ["Notebox", "Decisions", "Daily Journal", "Automations", "Customizations"],
      "the governed shelf is not Notebox, Decisions, Daily Journal, Automations, Customizations",
    );
    const focusRow = report.checks.rail[2]!;
    assert.ok(
      (focusRow.href ?? "").endsWith("/notes/focus"),
      `the shelf's Daily Journal row points at ${JSON.stringify(focusRow.href)}, expected the focus address`,
    );
    assert.equal(focusRow.icon, true, "the shelf's Daily Journal row has no icon");
    assert.equal(
      focusRow.active,
      false,
      "the shelf's focus row is marked active on the journal's full page",
    );
    assert.equal(report.checks.rail[1]!.label, "Decisions", "Daily Journal is not directly under Decisions");
    assert.equal(
      report.checks.rail[3]!.label,
      "Automations",
      "Automations is not directly under Daily Journal",
    );
    assert.equal(
      report.checks.rail[4]!.label,
      "Customizations",
      "Customizations is not directly under Automations",
    );

    // The Documents section: the row opens the library, the fold holds its
    // pages, and the journal is the page inside it — open on its own route,
    // indented under the row that holds it, and the row that is lit.
    const documents = report.checks.documents;
    assert.ok(documents, "the rail's Home wing carries no Documents section");
    assert.ok(
      (documents.href ?? "").endsWith("/documents"),
      `the Documents row points at ${JSON.stringify(documents.href)}`,
    );
    assert.equal(documents.fold, true, "the Documents row has no fold");
    assert.equal(documents.open, "true", "the Documents section is closed on its own page");
    assert.equal(documents.expanded, "true", "the Documents fold announces itself closed");
    const sectionPage = documents.pages.find((entry) => entry.label === "Daily Journal");
    assert.ok(
      sectionPage,
      `the open Documents section lists no Daily Journal page: ${JSON.stringify(documents.pages)}`,
    );
    assert.ok(
      (sectionPage.href ?? "").endsWith("/documents/daily-journal"),
      `the journal's page under Documents points at ${JSON.stringify(sectionPage.href)}`,
    );
    assert.equal(sectionPage.icon, true, "the journal's page under Documents has no icon");
    assert.equal(
      sectionPage.active,
      true,
      "the journal's page under Documents is not the lit row on its own route",
    );
    assert.ok(
      sectionPage.indent > 0,
      `the journal's page under Documents is not indented (${sectionPage.indent}px)`,
    );

    // The fold closes without leaving the page, and opens again.
    assert.equal(
      report.checks.documentsFold.closedOpen,
      "false",
      "folding the Documents section left it open",
    );
    assert.equal(
      report.checks.documentsFold.closedPages,
      0,
      "folding the Documents section left its pages drawn",
    );
    assert.equal(
      report.checks.documentsFold.closedRoute,
      "/documents/daily-journal",
      "folding the Documents section left the page it belongs to",
    );
    assert.equal(
      report.checks.documentsFold.reopenedOpen,
      "true",
      "reopening the Documents section did not open it",
    );
    assert.equal(
      report.checks.documentsFold.reopenedPages,
      2,
      "reopening the Documents section did not draw its pages",
    );

    // Pins, chat context and stored page links all kept naming /notes.
    assert.equal(
      report.checks.oldAddress,
      "/documents/daily-journal",
      `the old /notes address landed on ${JSON.stringify(report.checks.oldAddress)}`,
    );

    // ── the heading: the DAY is the heading, the page's name is a label ─────
    // The operator asked for the date to be the page's main heading and for the
    // words "Daily Note" to step down. So the date is the page's one `h1` and
    // the name above it is painted smaller — a label, not a second name.
    const landingSample = report.checks.landing;
    assert.equal(landingSample.heading, "Daily Journal", "the page's name is not on the page");
    assert.equal(
      landingSample.headingTag,
      "H1",
      `the date is painted as a ${JSON.stringify(landingSample.headingTag)}, not the page's H1`,
    );
    assert.ok(
      (landingSample.headingSize ?? 0) > (landingSample.eyebrowSize ?? 0),
      `the date heading is ${landingSample.headingSize}px and the page's name ${landingSample.eyebrowSize}px — the date is not the larger one`,
    );
    // A step down from the studio's 1.5rem title: the day is a line of chrome
    // over the prose, not a banner across it, so that the calendar key beside it
    // reads as its control rather than as a badge pinned to a display face.
    assert.ok(
      (landingSample.headingSize ?? 99) <= 22,
      `the date heading stands ${landingSample.headingSize}px tall — still at the page-title scale`,
    );
    assert.ok(
      (landingSample.headingSize ?? 0) >= 20,
      `the date heading shrank to ${landingSample.headingSize}px — past a heading and into a label`,
    );

    // ── the page's chrome is the page's, not the engine's ───────────────────
    // Four things the operator named and this rig can measure: a Save control
    // that should not be there, corners rounded past the design's own step into a
    // pill, earlier-notes rows painting the platform's button fill behind the
    // list's bullets, and a heading over those rows that is a step larger.
    const chrome = report.checks.landing.chrome;
    assert.equal(chrome.saveControls, 0, "the page draws a save control");
    assert.equal(chrome.statusLine, true, "the page draws no autosave status line");
    assert.ok(chrome.step > 0, "the design's --radius-control step could not be read");
    assert.ok(chrome.pager.length > 0, "the day pager drew no buttons to measure");
    assert.ok(
      chrome.history.length > 0 || chrome.weekToggles.length > 0,
      "the strip of earlier notes drew no day and no weekly toggle to measure",
    );
    for (const button of [...chrome.pager, ...chrome.history]) {
      assert.ok(
        button.radius <= chrome.step,
        `a button is rounded to ${button.radius}px, past the ${chrome.step}px step — a pill`,
      );
    }
    assert.equal(chrome.historyListStyle, "none", "the earlier-notes list carries bullet markers");
    for (const row of chrome.history) {
      assert.equal(
        row.background,
        "rgba(0, 0, 0, 0)",
        `an earlier-notes row paints ${row.background} at rest instead of nothing`,
      );
    }

    // ── the day's act: on the box's foot, under the prose, a key ────────────
    // The act sits on the box's foot inside the compose column: below the editor,
    // on its trailing edge and level with the autosave line — while Today and the
    // focus key keep the title row. The driver measures the placement from the
    // page's own boxes, the size from the button's box and computed styles, and
    // its picture is the screen they will see.
    const automation = report.checks.automation;
    assert.equal(automation.present, true, "the Analyze note control is not on the page");
    if (!automation.present) return;
    assert.equal(
      automation.inHeader || automation.inTitleRow,
      false,
      "the Analyze note control is up in the title row instead of under the box",
    );
    assert.equal(
      automation.inCompose && automation.inFooter,
      true,
      "the Analyze note control is not in the box's foot inside the compose column",
    );
    assert.equal(
      automation.inActions,
      false,
      "the Analyze note control is in the title row's action cluster",
    );
    assert.equal(
      automation.analyzeInActions,
      false,
      "the Analyze note control is still in the title row's action cluster",
    );
    assert.equal(
      automation.footerHasStatus && automation.statusLeftOfRow,
      true,
      "the box's foot does not keep the autosave line on its leading edge beside the day's act",
    );
    assert.equal(
      automation.belowBox,
      true,
      `the Analyze note control sits ${automation.gapBelowBox}px from the box's bottom edge, not below it`,
    );
    assert.ok(
      Math.abs(automation.rightEdgeOffBy) <= 2,
      `the day's act ends ${automation.rightEdgeOffBy}px from the box's trailing edge`,
    );
    assert.equal(
      automation.levelWithStatus,
      true,
      "the Analyze note control is not level with the autosave line",
    );
    assert.equal(
      automation.focusInTitleRow && automation.focusInHeader,
      true,
      "focus mode did not stay in the title row",
    );
    assert.equal(
      automation.insideBoxColumn,
      true,
      "the Analyze note control reaches outside the box's own column",
    );
    assert.ok(
      automation.fontSize >= 13 && automation.fontSize <= 14.5,
      `the Analyze note label is ${automation.fontSize}px, not the 0.875rem step`,
    );
    assert.ok(
      automation.fontSize <= 0.9 * automation.pageFontSize,
      `the Analyze note label is ${automation.fontSize}px against the page's ${automation.pageFontSize}px base`,
    );
    assert.ok(
      automation.height >= 33 && automation.height <= 37,
      `the Analyze note button is ${automation.height}px tall, not the ~35.5px foot key`,
    );
    assert.ok(
      automation.focusHeight !== null &&
        automation.height <= automation.focusHeight - 2,
      `the Analyze note button is ${automation.height}px against the ${automation.focusHeight}px focus key — not at least 2px shorter`,
    );
    assert.ok(
      automation.buttonRadius <= automation.step,
      `the Analyze note control is rounded to ${automation.buttonRadius}px, past the ${automation.step}px step`,
    );
    assert.equal(
      automation.noteRadius,
      0,
      `the day's document box is rounded to ${automation.noteRadius}px — a document is square`,
    );
    assert.match(
      automation.boxShadow,
      /rgba?\(\s*0,\s*0,\s*0/,
      `the Analyze note control's lift is not black: ${JSON.stringify(automation.boxShadow)}`,
    );
    assert.equal(
      automation.disabled,
      false,
      "the Analyze note control is disabled on a day that holds a written note",
    );
    assert.match(
      automation.backgroundImage,
      /linear-gradient/,
      `the Analyze note control paints ${JSON.stringify(automation.backgroundImage)} instead of a filled face`,
    );
    assert.match(
      automation.boxShadow,
      /inset/,
      `the Analyze note control wears ${JSON.stringify(automation.boxShadow)} — no bevel`,
    );
    assert.ok(
      automation.faceChroma >= 24,
      `the Analyze note control's face ${JSON.stringify(automation.fillTop)} is grey, not the skin's accent`,
    );
    assert.ok(
      automation.faceLift >= 40,
      `the Analyze note control's face is too close to the page ${JSON.stringify(automation.page)} to read as a control`,
    );
    assert.equal(
      automation.distinctStops,
      true,
      "the Analyze note control's face is one flat stop, not a lit key",
    );

    // ── the strip is a table of three columns ───────────────────────────────
    // The date the note is *for*, that date's weekday, and when it was last
    // written — under a heading that stands a step over the rows it heads.
    assert.equal(chrome.historyHead.length, 3, "the strip does not head three columns");
    assert.ok(
      (chrome.historyHeadingSize ?? 0) > (chrome.historyRowSize ?? 0),
      `the "Earlier notes" heading is ${chrome.historyHeadingSize}px over ${chrome.historyRowSize}px rows — not larger`,
    );
    const strip = report.checks.landing.rows;
    assert.ok(strip.length > 0, "the strip listed no day at all");
    const weekdays = [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ];
    for (const row of strip) {
      assert.ok(row.isoDate, `a row names no day: ${JSON.stringify(row.text)}`);
      assert.ok(row.date, `the row for ${row.isoDate} has no date cell`);
      assert.ok(row.weekday, `the row for ${row.isoDate} has no day cell`);
      assert.ok(row.edited, `the row for ${row.isoDate} has no last-edited cell`);
      if (!row.link) {
        // A file that names no usable day: reported where it sits, with no weekday
        // to claim and nothing to open.
        assert.equal(row.weekday, "—", `the unreadable row ${row.isoDate} claims a weekday`);
        continue;
      }
      // The Day column is recomputed from the row's own date rather than trusted:
      // a weekday drawn from the wrong day cannot pass this.
      assert.equal(
        row.weekday,
        weekdays[new Date(`${row.isoDate}T00:00:00`).getDay()],
        `the row for ${row.isoDate} names the wrong weekday`,
      );
    }

    // ── the index is one framed folder panel, a type step below the page ────
    // The operator asked for the earlier notes to stop floating in the margin:
    // one rectangular block in the page's own card vocabulary, at a smaller type
    // step, with the journal's weeks and days shaped as folders and files.
    const index = chrome.historyPanel;
    assert.ok(index, "the earlier-notes index drew no panel to measure");
    if (!index) return;
    assert.ok(
      index.borderWidth >= 1,
      `the index panel wears a ${index.borderWidth}px frame, not a rectangle`,
    );
    assert.equal(
      index.borderStyle,
      "solid",
      `the index panel's frame is ${index.borderStyle}, not a hairline`,
    );
    assert.notEqual(
      index.background,
      "rgba(0, 0, 0, 0)",
      "the index panel paints no surface of its own",
    );
    assert.ok(
      index.radius > 0 && index.radius <= 18,
      `the index panel is rounded to ${index.radius}px — not a card corner`,
    );
    assert.equal(index.bar, true, "the index has no name band");
    assert.equal(index.head, true, "the index has no column header");
    assert.equal(index.rowsInside, true, "a journal row escapes the index panel's frame");
    assert.equal(
      index.fileIcons,
      strip.length,
      `the index drew ${index.fileIcons} file glyph(s) over ${strip.length} row(s)`,
    );
    // On a Monday the landing index has no readable day row to measure: today's
    // note is the only day of the current week, and earlier weeks start folded.
    // What must hold on every calendar is that any day row drawn carries its
    // file glyph; the saved day below proves a readable row is drawn as one.
    assert.ok(
      index.dayFileIcons.every(Boolean),
      "a day row is not drawn as a file in the index tree",
    );
    assert.ok(
      report.checks.afterSave.chrome.historyPanel?.dayFileIcons.some(Boolean),
      "the saved day's row is not drawn as a file in the index tree",
    );
    assert.ok(
      index.weekFolderIcons.length > 0 && index.weekFolderIcons.every(Boolean),
      "a folded week is not drawn as a folder in the index tree",
    );
    assert.ok(index.groups.length > 0, "the index drew no folder group");
    for (const group of index.groups) {
      assert.ok(group.label, "an index folder group has no label");
      assert.ok(group.rows > 0, `the ${group.name} folder group drew no day`);
      assert.match(
        group.count,
        /^\d+ (note|notes|file|files)$/,
        `the ${group.name} folder group counts ${JSON.stringify(group.count)}`,
      );
    }
    const currentGroup = index.groups.find((group) => group.name === "current");
    if (currentGroup) {
      assert.equal(
        currentGroup.label,
        "This week",
        "the current week's folder is not labelled This week",
      );
    }
    const unreadableGroup = index.groups.find((group) => group.name === "unreadable");
    if (unreadableGroup) {
      assert.equal(
        unreadableGroup.label,
        "Unreadable files",
        "the unreadable folder is not labelled Unreadable files",
      );
    }
    // A day is a file UNDER its week's folder: every day's file glyph has to sit
    // deeper into the panel than the folder glyph it belongs to, or the index is
    // just a table with two icons in it.
    const nested = index.tree.filter((node) => node.rows > 0);
    assert.ok(nested.length > 0, "the index drew no folder with a day under it");
    for (const node of nested) {
      assert.ok(
        node.folderIconLeft !== null,
        `the ${node.name} folder drew no folder glyph to nest under`,
      );
      assert.ok(
        node.firstFileIconLeft !== null,
        `the ${node.name} folder drew no day glyph to measure`,
      );
      assert.ok(
        (node.firstFileIconLeft ?? 0) > (node.folderIconLeft ?? 0) + 2,
        `the day under ${node.name} sits at ${node.firstFileIconLeft}px, not indented under its folder glyph at ${node.folderIconLeft}px`,
      );
    }
    // The panel is a type step below the page, not at the page's prose scale:
    // the index is skimmed, and its heading still stands over its rows.
    assert.ok(
      (chrome.historyHeadingSize ?? 99) <= 14,
      `the index heading stands ${chrome.historyHeadingSize}px — not the panel's small step`,
    );
    assert.ok(
      (chrome.historyRowSize ?? 99) <= 12.5 && (chrome.historyRowSize ?? 0) >= 10.5,
      `the index rows stand ${chrome.historyRowSize}px — not the panel's small step`,
    );
    assert.ok(
      (index.rowHeight ?? 99) <= 30 && (index.rowHeight ?? 0) >= 20,
      `an index row is ${index.rowHeight}px tall — not the compact file row`,
    );
    // ── previous weeks fold under a weekly label ────────────────────────────
    // The far day was seeded ten weeks back, so it is a claim about a folded
    // week rather than about this week's own list: the label names the ISO week
    // and the days it covers, and the day itself is not drawn until asked for.
    const farWeek = report.checks.farWeek;
    assert.ok(farWeek, `the far day (${farDay}) has no weekly toggle to fold into`);
    assert.match(
      String(farWeek!.label),
      /^W\d{1,2} \(\d{1,2} \w{3} - \d{1,2} \w{3}\)$/,
      `the weekly toggle is labelled ${JSON.stringify(farWeek!.label)}`,
    );
    assert.equal(farWeek!.count, "1 note", "the weekly toggle does not count its day");
    assert.equal(farWeek!.openedRows, 1, "opening the far week did not draw its day");
    assert.equal(farWeek!.row?.isoDate, farDay, "the opened week drew a day other than the far day");
    assert.match(
      String(farWeek!.row?.edited),
      new RegExp(farDayYear),
      `the last-edited column reads ${JSON.stringify(farWeek!.row?.edited)} for a note stamped ${farDayYear}`,
    );
    assert.equal(farWeek!.closedRows, 0, "folding the week left its rows on screen");
    assert.ok(
      !strip.some((row) => row.isoDate === farDay),
      "the far day was drawn while its week was folded",
    );
    const weekGroups = report.checks.weekGroups ?? [];
    assert.ok(weekGroups.length > 0, "the strip drew no weekly toggle at all");
    for (const week of weekGroups) {
      assert.ok(week.start, "a weekly toggle names no week");
      assert.equal(week.expanded, "false", `the week ${week.start} opened without being asked`);
      assert.equal(week.rows, 0, `the folded week ${week.start} drew rows`);
    }

    // ── landing: today, empty, and nothing written ──────────────────────────
    const landing = report.checks.landing;
    // The date is the label and "(Today)" is its parenthetical: the day itself
    // must not be pushed off the centre of the box by a prefix.
    assert.match(String(landing.day), /^\w+day, \d{1,2} \w{3} \d{4} \(Today\)$/);
    assert.equal(landing.dayDate, today, "the page did not land on today");
    assert.equal(landing.body, "", "today's editor did not open empty");
    assert.equal(landing.status, "No note for this day yet");
    assert.equal(landing.writes, 0, "landing on a day wrote it without anything being typed");
    // The steps are keys, and the forward one is not drawn on today at all:
    // with nothing to click there is nothing to show.
    assert.equal(landing.nextPresent, false, "a step forward was drawn on today");
    assert.equal(landing.prevPresent, true, "the step back was not drawn on today");
    assert.equal(landing.prevDisabled, false, "the step back was inert on today");
    assert.equal(
      String(landing.prevText).trim(),
      "",
      `the step back still wears words: ${JSON.stringify(landing.prevText)}`,
    );
    assert.equal(
      landing.prevBorder,
      "none",
      `the step back still wears a ${landing.prevBorder} frame`,
    );
    assert.equal(landing.prevLabel, "Previous day", "the step back is unnamed to a screen reader");
    assert.equal(landing.calendar.present, true, "the day wore no calendar");
    assert.equal(
      String(landing.calendar.text).trim(),
      "",
      "the calendar key wears words instead of an icon",
    );
    assert.equal(
      landing.calendar.expanded,
      "false",
      "a closed calendar key said it was open",
    );

    // ── the two sections are centred, and the box is twice its old height ───
    // Centred on the content column, not the window: the rail and the dock have
    // already taken their tracks, and a page centred in the window would sit
    // under one of them.
    const centering = report.checks.centering;
    assert.ok(
      Math.abs(centering.editorOffBy ?? 999) <= 2,
      `the text box sits ${centering.editorOffBy}px off the page's centre`,
    );
    assert.ok(
      Math.abs(centering.historyOffBy ?? 999) <= 2,
      `the earlier-notes strip sits ${centering.historyOffBy}px off the page's centre`,
    );
    // The day row is the box's own width: the step back sits on its leading
    // edge, the day and its calendar centre over the prose rather than over the
    // journal beside it. The step forward is not on screen on today, so there is
    // no trailing key to measure here.
    const landingLayout = landing.layout;
    assert.ok(landingLayout.header, "the header's own box could not be measured");
    assert.ok(landingLayout.prev, "the step back's box could not be measured");
    assert.equal(landingLayout.next, null, "a step forward was drawn on today");
    assert.ok(landingLayout.dayLabel, "the date's own box could not be measured");
    assert.ok(landingLayout.dayBlock, "the day's own block could not be measured");
    assert.ok(
      Math.abs(landingLayout.header!.left - landingLayout.editor!.left) <= 2,
      "the header does not share the text box's leading edge",
    );
    assert.ok(
      Math.abs(landingLayout.header!.width - landingLayout.editor!.width) <= 2,
      "the header is not as wide as the text box",
    );
    assert.ok(
      Math.abs(landingLayout.prev!.left - landingLayout.editor!.left) <= 2,
      "Prev day does not open on the text box's leading edge",
    );
    assert.ok(
      Math.abs(
        landingLayout.dayBlock!.left +
          landingLayout.dayBlock!.width / 2 -
          (landingLayout.editor!.left + landingLayout.editor!.width / 2),
      ) <= 2,
      "the day and its calendar are not centred over the text box",
    );
    assert.ok(
      (report.checks.editorMinHeight ?? 0) >= 512,
      `the day's box sets a ${report.checks.editorMinHeight}px floor, not the doubled 32rem`,
    );
    assert.ok(
      (landing.boxRect?.height ?? 0) >= 500,
      `an empty day's box stands ${JSON.stringify(landing.boxRect?.height)}px tall, not the doubled height`,
    );
    assert.ok(landing.layout.editor, "the text box's own box could not be measured");
    assert.ok(landing.layout.history, "the earlier-notes strip's box could not be measured");
    assert.ok(
      landing.layout.history!.top >=
        landing.layout.editor!.top + landing.layout.editor!.height,
      "at the default width the strip did not sit under the box",
    );

    // One box. Not a split editor with a preview beside it, not two surfaces:
    // one editor, no second column, and one writing line open at a time.
    assert.equal(report.checks.box.boxes, 1, "the page does not draw exactly one editor box");
    assert.equal(report.checks.box.splits, 0, "the split editor grid is still on the page");
    assert.equal(report.checks.box.previews, 0, "a preview pane is still on the page");
    assert.equal(report.checks.box.writingLines, 1, "the box did not open exactly one writing line");
    assert.equal(landing.editing, true, "an empty day did not open its writing line");
    assert.equal(landing.inputValue, "");
    // An empty page is an invitation because the caret is already in it. It says
    // nothing: no placeholder text on the writing line, and none in the box.
    assert.equal(landing.inputPlaceholder, "", "the writing line carries a placeholder");
    assert.equal(landing.placeholders, 0, "an empty day printed a placeholder");

    // ── a blank paragraph is blank, however many there are ──────────────────
    // Two more blank lines used to repeat the placeholder twice. Nothing is
    // printed, and opening a line is not writing a note.
    const blanks = report.checks.emptyParagraphs;
    assert.equal(blanks.placeholders, 0, "a blank paragraph printed the page's placeholder");
    assert.equal(blanks.renderedText ?? "", "", `an empty note painted ${JSON.stringify(blanks.renderedText)}`);
    assert.equal(blanks.inputPlaceholder, "", "the open blank paragraph carries a placeholder");
    assert.equal(blanks.writes, 0, "opening blank paragraphs wrote the day");

    // ── autosave: the first write is made with nothing pressed ──────────────
    // The claim is about an absence, so it is read off the bridge's own ledger:
    // a write exists that no click and no key produced.
    const typing = report.checks.afterTyping;
    assert.equal(typing.status, "Saving…", "typing did not put the day on its way to the vault");
    assert.match(
      String(typing.inputValue),
      /\*\*Live preview\*\*/,
      "the writing line does not hold the note's own markdown",
    );
    assert.equal(typing.boxes, 1, "writing opened a second editor");
    assert.equal(
      typing.rendering,
      0,
      "the note rendered while it was still being written on one line",
    );

    const first = report.checks.firstWrite;
    assert.equal(first.length, 1, `the first autosave made ${first.length} write(s)`);
    assert.equal(first[0]!.date, today, "the first autosave wrote a day other than today");
    assert.equal(first[0]!.shown, first[0]!.date, "the first autosave wrote a day off screen");
    assert.match(String(first[0]!.body), /^Rig day: wrote the note/);
    assert.match(String(first[0]!.body), /\*\*Live preview\*\*/);

    // Live preview. The operator's markdown is what reaches the file, and the box
    // shows the prose it renders to — bold span, no markers, in the same box.
    const written = report.checks.afterWriting;
    assert.equal(written.blockCount, 2, "the note did not settle into two paragraphs");
    assert.equal(written.editing, false, "the writing line stayed open");
    assert.equal(written.strong, "Live preview", "the bold span did not render");
    assert.equal(written.showsMarkers, false, "raw markdown is painted in the box");
    assert.match(String(written.renderedText), /Rig day: wrote the note/);
    assert.doesNotMatch(
      String(written.renderedText),
      /\*\*/,
      "the box painted the asterisks the file holds",
    );

    // Opening a paragraph shows *that* paragraph's markdown and leaves the rest
    // as prose, in the column the prose held: one box, one surface, edited in
    // place rather than beside.
    const opened = report.checks.openedParagraph;
    assert.equal(
      opened.inputValue,
      "**Live preview**: the box renders as it is written.",
      "the opened paragraph is not its own markdown",
    );
    assert.equal(opened.writingLines, 1, "more than one writing line opened");
    assert.equal(
      opened.rendering,
      1,
      "opening one paragraph did not leave the other rendered",
    );
    assert.match(String(opened.renderedText), /Rig day: wrote the note/);
    assert.equal(
      opened.inputRect?.left,
      opened.renderedRect?.left,
      "the writing line opened in a column of its own beside the prose",
    );
    assert.ok(
      (opened.inputRect?.left ?? 0) >= (opened.boxRect?.left ?? 0),
      "the writing line escaped the box",
    );

    // Enter starts the next paragraph in the same box — the blank line markdown
    // needs is the editor's business, not the operator's — and that paragraph
    // reaches the vault the same way the first one did, with nothing pressed.
    assert.equal(report.checks.afterEnter.blockCount, 3, "Enter did not start a paragraph");
    assert.equal(report.checks.afterEnter.inputValue, "", "Enter opened a paragraph with text in it");
    const threeUp = report.checks.afterThirdParagraph;
    assert.equal(threeUp.blockCount, 3);
    assert.equal(threeUp.rendering, 3, "a paragraph did not render");
    assert.match(String(threeUp.renderedText), /A third paragraph/);
    assert.match(
      String(report.checks.writes[1]?.body),
      /A third paragraph, written after Enter\./,
      "the paragraph written after Enter never reached the vault",
    );

    // And an idle page writes nothing. The failure mode of an autosave is a write
    // storm, so the ledger is read twice with no operator and no change between.
    assert.deepEqual(
      report.checks.idleWrites,
      { before: report.checks.idleWrites.before, after: report.checks.idleWrites.before },
      `an untouched page wrote ${report.checks.idleWrites.after - report.checks.idleWrites.before} more time(s) on its own`,
    );

    // The write settles: the file's own body is in the editor and the day is
    // listed, so the page never disagrees with the file it just wrote.
    assert.equal(report.checks.afterSave.status, "Saved");
    const savedTodayRow = report.checks.afterSave.rows.find((row) => row.isoDate === today);
    assert.ok(savedTodayRow, "the day just written is missing from the journal strip");
    assert.match(
      String(savedTodayRow!.date),
      /^\d{1,2} \w{3} \d{4} \(Today\)$/,
      `today's journal row reads ${JSON.stringify(savedTodayRow!.date)}, not its date first with "(Today)"`,
    );

    // ── a save that lands mid-sentence leaves the writing line alone ────────
    // The operator pauses, the day is written under their hands, and they carry
    // on typing: the line is still the line, the caret is still in it, and the
    // keystroke they left in it is still there. The vault trims the end of a
    // body, and the page must not hand that trim back to the box — a body the
    // box did not emit is a body it re-cuts, which closes the paragraph and
    // takes the caret with it.
    // The trailing space is the whole test: that is what a pause mid-sentence
    // leaves in the box, and what the vault trims out of the file it writes.
    const midSentence = "Mid-sentence: the day was written before the word was.";
    const typedMid = `${midSentence} `;
    assert.equal(
      report.checks.midSentenceTyping?.focused,
      true,
      "the writing line never took the caret, so this claim proved nothing",
    );
    assert.equal(
      report.checks.midSentenceTyping?.value,
      typedMid,
      "the writing line did not take what was typed",
    );
    // This step begins exactly where the idle step left the ledger, and it writes
    // the day exactly once: one pause, one write.
    assert.equal(
      report.checks.midSentenceWrites.length,
      report.checks.idleWrites.before + 1,
      "a pause mid-sentence did not write the day exactly once",
    );
    const midSaved = report.checks.midSentenceAfterSave;
    assert.equal(
      midSaved.editing,
      true,
      "a save landing mid-sentence closed the writing line the operator was in",
    );
    assert.equal(
      midSaved.inputValue,
      typedMid,
      "a save landing mid-sentence rewrote the operator's line",
    );
    assert.equal(
      midSaved.caretInBox,
      true,
      "a save landing mid-sentence took the caret out of the box",
    );
    assert.equal(
      midSaved.status,
      "Saved",
      "the day a mid-sentence save landed on did not report itself as saved",
    );
    // The file holds the vault's own body — the trailing space is trimmed out of
    // the *file* — while the box keeps the keystroke being typed on. One note,
    // two readings, and neither is lost to the other.
    assert.equal(
      report.checks.midSentenceOnDisk,
      "Rig day: wrote the note, and the review read it back.\n\n**Live preview**: the box renders as it is written.\n\nMid-sentence: the day was written before the word was.\n",
      "the mid-sentence save did not reach the day's file in the vault's own form",
    );
    // And nothing more is written until the operator types: the trim the vault
    // applied is not a change the page owes the file back, or a pause would
    // rewrite the same day every `AUTOSAVE_DELAY_MS` for as long as they thought
    // about the next word.
    assert.deepEqual(
      report.checks.midSentenceQuiet,
      {
        before: report.checks.midSentenceQuiet.before,
        after: report.checks.midSentenceQuiet.before,
      },
      `a line the vault trimmed was written ${
        report.checks.midSentenceQuiet.after - report.checks.midSentenceQuiet.before
      } more time(s) on its own`,
    );

    // ── a day that already has a note loads it ─────────────────────────────
    const previous = report.checks.previousDay;
    assert.equal(previous.dayDate, yesterday, "the step back did not open yesterday");
    // On a day behind today there is a day to go to, so the step forward is
    // drawn — still a key, still no frame.
    assert.equal(previous.nextPresent, true, "the step forward was missing on a past day");
    assert.equal(previous.nextDisabled, false, "the step forward was inert on a past day");
    assert.equal(
      String(previous.nextText).trim(),
      "",
      `the step forward still wears words: ${JSON.stringify(previous.nextText)}`,
    );
    assert.equal(
      previous.nextBorder,
      "none",
      `the step forward still wears a ${previous.nextBorder} frame`,
    );
    assert.equal(previous.nextLabel, "Next day", "the step forward is unnamed to a screen reader");
    assert.equal(previous.body?.trimEnd(), "Yesterday: a walk, then the rig.");
    assert.equal(previous.status, "Saved");
    assert.equal(
      previous.editing,
      false,
      "a day that already has a note opened its writing line instead of reading as prose",
    );

    // ── a draft typed and cleared leaves the day as it was ──────────────────
    // Autosave is a timer, not a keystroke: "I changed my mind" must not write.
    assert.equal(report.checks.emptyDay.body, "", "an empty day was not empty");
    assert.equal(report.checks.emptyDay.placeholders, 0, "an empty day printed a placeholder");
    const clearedDraft = report.checks.afterClearedDraft;
    assert.equal(clearedDraft.body, "", "a draft typed and cleared stayed on the page");
    assert.equal(clearedDraft.status, "No note for this day yet");
    assert.equal(
      clearedDraft.writes,
      report.checks.emptyDay.writes,
      "a draft typed and cleared before the page wrote still reached the vault",
    );

    // ── a refused clear keeps the draft and the file, and does not trap ────
    // A refusal is the vault's answer, not a loss: the day's file is untouched, so
    // there is nothing on screen worth holding the operator for.
    const cleared = report.checks.clearRefused;
    assert.equal(cleared.body, "", "the cleared draft was not kept as the operator left it");
    assert.equal(cleared.status, "Not saved", "a refused day did not report itself as unsaved");
    assert.match(String(cleared.error), /needs something written/);
    assert.match(
      String(report.checks.afterClearAttempt),
      /Yesterday: a walk/,
      "a refused clear emptied the day on disk anyway",
    );
    assert.equal(
      report.checks.afterRefusedLeave.dayDate,
      twoBack,
      "the page would not let the operator leave a day the vault had merely refused",
    );
    assert.equal(
      report.checks.afterRefusedLeave.error,
      null,
      "a refusal followed the operator off the day it was refused on",
    );
    // ── a write that fails is not an answer, so the day is held ────────────
    // The other half of the same rule. A dropped bridge leaves nobody knowing what
    // reached the disk, so the one case where leaving could lose prose is the one
    // case where leaving is refused — until Ctrl+S lands the write.
    assert.match(
      String(report.checks.writeFailed.error),
      /dropped/,
      `a dropped write was not reported: ${JSON.stringify(report.checks.writeFailed.error)}`,
    );
    assert.match(String(report.checks.writeFailed.body), /^Two days back: the bridge dropped/);
    assert.equal(
      report.checks.dayHeld.dayDate,
      twoBack,
      "the page left a day whose write had failed, with nobody knowing what was on disk",
    );
    assert.match(String(report.checks.dayHeld.body), /^Two days back: the bridge dropped/);
    assert.match(String(report.checks.writeRecovered.body), /^Two days back: the bridge dropped/);
    assert.equal(report.checks.writeRecovered.error, null);
    assert.equal(report.checks.writeRecovered.status, "Saved");

    // ── the future is closed, the unusable day is text rather than a link ──
    const back = report.checks.backToToday;
    assert.equal(back.dayDate, today);
    assert.equal(back.nextPresent, false, "a step forward was drawn again on today");
    assert.match(String(back.body), /Rig day: wrote the note/);
    assert.match(String(back.body), /Live preview: the box renders as it is written\./);
    // What the vault kept is markdown, while what the box painted is prose: the
    // file's own body and the page's own rendering are two readings of one note.
    assert.match(
      String(report.checks.journal[today]),
      /\*\*Live preview\*\*/,
      "the day's file does not hold the markdown the operator wrote",
    );
    assert.match(
      String(report.checks.journal[yesterday]),
      /^Yesterday: a walk, then the rig\./,
      "a refused clear changed the day it was refused on",
    );
    assert.equal(
      back.rows.some((row) => row.isoDate === tomorrow),
      false,
      "a future-dated note was offered in the journal strip",
    );
    const unreadable = back.rows.find((row) => row.link === false);
    assert.ok(unreadable, "the unusable day was not reported as unreadable");
    assert.equal(unreadable!.weekday, "—", "the unusable day claimed a weekday");
    assert.match(String(unreadable!.edited), /unreadable/);

    // ── a refused write keeps the draft, and stops asking by itself ────────
    const refusedWrite = report.checks.refusedWrite;
    assert.match(String(refusedWrite.error), /refused/);
    assert.match(String(refusedWrite.body), /^Rig day: the vault refused/);
    assert.equal(
      refusedWrite.status,
      "Not saved",
      "a day the vault refused did not report itself as unsaved",
    );
    assert.deepEqual(
      report.checks.refusedQuiet,
      { before: report.checks.refusedQuiet.before, after: report.checks.refusedQuiet.before },
      `the page retried a body the vault had refused ${
        report.checks.refusedQuiet.after - report.checks.refusedQuiet.before
      } more time(s)`,
    );
    // Ctrl+S is the operator asking again, and it lands.
    assert.match(String(report.checks.afterRetry.body), /^Rig day: the vault refused/);
    assert.equal(report.checks.afterRetry.error, null, "the refusal stayed on screen");
    assert.equal(report.checks.afterRetry.status, "Saved");

    // ── the calendar: this month, and only the days that have happened ──────
    // The pager walks the journal a day at a time; the calendar is how the
    // operator reaches a note they half remember. It opens on the month the page
    // is in, and it offers no day after today — the future is closed, and the
    // surface says so by drawing those days inert rather than by refusing them
    // on press.
    const picker = report.checks.calendar;
    assert.equal(picker.open, true, "the calendar key opened nothing");
    assert.equal(picker.role, "dialog", "the calendar is not a dialog");
    assert.equal(picker.label, "Choose a day", "the calendar is unnamed to a screen reader");
    assert.equal(picker.position, "fixed", "the calendar is in the flow rather than over the page");
    // It hangs under its key and stays inside the window: a month drawn over
    // the key or off the edge is a menu the operator cannot read.
    assert.ok(picker.box, "the calendar's own box could not be measured");
    assert.ok(picker.trigger, "the calendar key's box could not be measured");
    assert.ok(
      picker.box!.top >= picker.trigger!.bottom - 1,
      `the calendar opens at ${picker.box!.top}, over the key it hangs from (${picker.trigger!.bottom})`,
    );
    assert.ok(
      picker.box!.left >= 0 &&
        picker.box!.top >= 0 &&
        picker.box!.right <= (picker.viewport?.width ?? 0) &&
        picker.box!.bottom <= (picker.viewport?.height ?? 0),
      "the calendar spills outside the window",
    );
    assert.ok(
      Math.abs(picker.box!.right - picker.trigger!.right) <= 8,
      "the calendar is not hung off its key's trailing edge",
    );
    assert.ok((picker.rowWidths ?? []).length > 0, "the calendar drew no week rows");
    for (const width of picker.rowWidths ?? []) {
      assert.equal(width, 7, `a week row of the calendar holds ${width} cells, not seven`);
    }
    const monthLabel = new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${today}T00:00:00Z`));
    assert.equal(
      picker.month,
      monthLabel,
      `the calendar opened on ${JSON.stringify(picker.month)}, not on the month the page is in`,
    );
    assert.equal(
      picker.nextMonthDisabled,
      true,
      "the calendar walks forward into months that hold no day it can choose",
    );
    const pickerDays = picker.days ?? [];
    assert.ok(pickerDays.length > 0, "the calendar drew no days");
    const futureDays = pickerDays.filter((day) => String(day.date) > today);
    assert.ok(futureDays.length > 0, "the calendar drew no future days, so the closed future was not tested");
    for (const day of futureDays) {
      assert.equal(day.disabled, true, `the calendar offers ${day.date} — a day that has not happened`);
    }
    const pastDays = pickerDays.filter((day) => String(day.date) <= today);
    assert.ok(pastDays.length > 0, "the calendar drew no day the operator could choose");
    for (const day of pastDays) {
      assert.equal(day.disabled, false, `the calendar refuses ${day.date}, a day that has happened`);
    }
    const todayCell = pickerDays.find((day) => day.today);
    assert.ok(todayCell, "the calendar did not mark today");
    assert.equal(todayCell!.disabled, false, "the calendar refuses today");
    assert.equal(todayCell!.selected, true, "the calendar did not mark the day the page is showing");
    assert.notEqual(
      todayCell!.background,
      "rgba(0, 0, 0, 0)",
      "the day the page is showing is painted like every other day",
    );
    // Choosing a day lands the page on it — and the calendar closes behind it.
    const picked = report.checks.calendarPick;
    assert.equal(picked.dayDate, yesterday, "the calendar did not land the page on the day chosen");
    assert.match(String(picked.body), /Yesterday: a walk/, "the chosen day's note did not load");
    assert.equal(picked.todayButton, true, "after choosing a past day the calendar did not offer today back");

    // ── the whole ledger ────────────────────────────────────────────────────
    // Every write this run made names the day the page was showing when it made
    // it: prose carried onto another date is the one way an autosave loses a day,
    // and this is the only place that can see all of them at once.
    const writes = report.checks.writes;
    assert.deepEqual(
      writes.filter((write) => write.shown !== write.date),
      [],
      "a write landed on a day the page was not showing",
    );
    assert.equal(writes[0]!.date, today, "the run's first write was not today's own autosave");
    assert.match(String(writes[0]!.body), /^Rig day: wrote the note/);
    // The only writes to yesterday are the two refused attempts to empty it: the
    // page never wrote prose the operator did not type on that day.
    const yesterdays = writes.filter((write) => write.date === yesterday);
    assert.ok(yesterdays.length > 0, "no write ever reached yesterday");
    for (const write of yesterdays) {
      assert.equal(write.body.trim(), "", `a write to yesterday carried prose: ${JSON.stringify(write.body)}`);
    }
    // The last two are the refusal and the Ctrl+S that answered it.
    assert.match(String(writes[writes.length - 2]?.body), /^Rig day: the vault refused/);
    assert.match(String(writes[writes.length - 1]?.body), /^Rig day: the vault refused/);

    // ── the Review page's panel ─────────────────────────────────────────────
    // The panel asked for the review's own period — a week, Monday first — and
    // listed exactly the journal days inside it, newest first.
    const { start, end } = report.checks.panelWindow;
    assert.equal(
      new Date(`${start}T00:00:00`).getDay(),
      1,
      `the panel asked for a week starting on ${start}, which is not a Monday`,
    );
    assert.equal(
      Math.round(
        (new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime()) /
          86_400_000,
      ),
      6,
      `the panel's window ran ${start}…${end}, which is not seven days`,
    );
    assert.equal(report.checks.panel.heading, "Daily notes in this period");
    assert.deepEqual(
      report.checks.panel.rows.map((row) => row.testId),
      report.checks.panelExpectedDays.map((date) => `review-note-${date}`),
      "the panel's days are not the period's days, newest first",
    );
    assert.ok(
      report.checks.panelExpectedDays.length > 0,
      "the panel was asserted against an empty period",
    );
    assert.equal(
      report.checks.panel.count,
      String(report.checks.panelExpectedDays.length),
      "the panel's count does not match the days it listed",
    );
    for (const row of report.checks.panel.rows) {
      assert.equal(row.expanded, "false", "a day arrived already open");
      assert.equal(row.body, null, "a collapsed day had already rendered its body");
      assert.ok(row.excerpt, "a collapsed day showed no excerpt");
    }
    assert.equal(report.checks.panel.onFire, null, "the review panel reported an error");

    // Opening one day renders that day's note, and only that day's.
    const open = report.checks.panelOpened.rows.filter((row) => row.expanded === "true");
    assert.equal(open.length, 1, `opening a day left ${open.length} days open`);
    assert.ok(open[0]!.body, "an opened day rendered no body");
    assert.equal(
      report.checks.panelOpened.rows.filter((row) => row.expanded !== "true" && row.body !== null)
        .length,
      0,
      "opening one day rendered another day's body",
    );

    // A period with no notes says so, and offers the way to the day's page.
    assert.equal(report.checks.panelEmpty.rows.length, 0, "an empty period listed days");
    assert.match(String(report.checks.panelEmpty.empty), /No daily notes in this period/);
    assert.ok(
      report.checks.panelEmpty.noteLinks.some((href) =>
        (href ?? "").endsWith("/documents/daily-journal"),
      ),
      "the empty panel offered no way to the day's page",
    );

    // ── wide page: strip and box are one centred block ─────────────────────
    // At the default width the page is one column. A window wide enough for two
    // makes one block of the strip and the box, as the Documents page does with
    // its list and its editor: centred on the page with the strip on the side
    // away from the chat, as much room before the strip as after the box, and
    // the gutter between the two as wide as the room between the box and the
    // dock. The header and its pager ride the box's column.
    const wideRight = report.checks.wideRight;
    const wideLeft = report.checks.wideLeft;
    assert.match(
      String(wideRight.shellClass),
      /shell--chat-right/,
      "the wide page was not measured with the chat on its shipped side",
    );
    assert.match(
      String(wideLeft.shellClass),
      /shell--chat-left/,
      "the wide page was not measured with the chat on the leading side",
    );
    for (const [when, layout] of [
      ["chat right", wideRight],
      ["chat left", wideLeft],
    ] as const) {
      assert.ok(layout.editor, `${when}: the wide page drew no text box`);
      assert.ok(layout.history, `${when}: the wide page drew no earlier-notes strip`);
      assert.ok(layout.header, `${when}: the wide page drew no header`);
      assert.ok(layout.page, `${when}: the wide page's own box could not be read`);
      assert.ok(layout.prev, `${when}: the step back's box could not be measured`);
      assert.ok(layout.dayLabel, `${when}: the date's box could not be measured`);
      assert.ok(layout.dayBlock, `${when}: the day's own block could not be measured`);
      const chatLeft = String(layout.shellClass).includes("shell--chat-left");
      const editorCentre = layout.editor!.left + layout.editor!.width / 2;
      const boxRight = layout.editor!.left + layout.editor!.width;
      const stripRight = layout.history!.left + layout.history!.width;
      const pageRight = layout.page!.left + layout.page!.width;
      // The block is centred: the room before the strip and the room past the
      // box are the same, so the pair is one middle block rather than two
      // columns spread to the page's edges.
      const before = chatLeft
        ? layout.editor!.left - layout.page!.left
        : layout.history!.left - layout.page!.left;
      const after = chatLeft ? pageRight - stripRight : pageRight - boxRight;
      assert.ok(
        Math.abs(before - after) <= 2,
        `${when}: the block is not centred — ${before}px before it and ${after}px after it`,
      );
      assert.ok(
        Math.abs(layout.history!.top - layout.editor!.top) <= 4,
        `${when}: the strip and the box did not share a top edge`,
      );
      // A side index, not a second focus: narrower than the box.
      assert.ok(
        layout.history!.width < layout.editor!.width,
        `${when}: the strip is ${layout.history!.width}px wide, not narrower than the box's ${layout.editor!.width}px`,
      );
      // The header sits over the box, not over the strip.
      assert.ok(
        Math.abs(layout.header!.left - layout.editor!.left) <= 2 &&
          Math.abs(layout.header!.width - layout.editor!.width) <= 2,
        `${when}: the header does not ride the text box's column`,
      );
      // The day row wears the box's own edges, and the day and its calendar
      // centre over it. These wide samples are taken on today, where the step
      // forward is not drawn.
      assert.ok(
        Math.abs(layout.prev!.left - layout.editor!.left) <= 2,
        `${when}: the step back does not open on the box's leading edge`,
      );
      assert.equal(
        layout.next,
        null,
        `${when}: a step forward was drawn on today`,
      );
      assert.ok(
        Math.abs(layout.dayBlock!.left + layout.dayBlock!.width / 2 - editorCentre) <= 2,
        `${when}: the day and its calendar are not centred over the box`,
      );
      // The strip is on the side away from the dock, and the space between it and
      // the box is the space between the box and the dock — the page's own gutter.
      const gutter = chatLeft
        ? layout.history!.left - boxRight
        : layout.editor!.left - stripRight;
      assert.ok(
        gutter >= 24,
        `${when}: the strip stands ${gutter}px from the box, inside the page's own gutter`,
      );
      assert.ok(
        Math.abs(gutter - before) <= 2,
        `${when}: ${gutter}px between the strip and the box, against ${before}px between the box and the dock`,
      );
      if (chatLeft) {
        assert.ok(layout.history!.left >= boxRight, `${when}: the strip opens over the box`);
      } else {
        assert.ok(stripRight <= layout.editor!.left, `${when}: the strip ends over the box`);
      }
    }

    // Nothing reached the bridge that this rig does not model, and the page
    // logged nothing while the note was being written.
    assert.deepEqual(report.checks.unexpectedBridgeCalls, []);
    assert.deepEqual(report.checks.consoleErrors, []);

    // ── a skin switch takes the old palette with it ─────────────────────────
    // The report the operator filed: in Graphite, the raised Analyze key on the
    // Daily Note page and on the focus page wore a thin orange halo — Forge's
    // ember glow, left behind by the skin they had switched away from. The
    // switch is proved against a cold Graphite window, so the claim is not "it
    // looks grey to me" but "it paints exactly what a fresh Graphite window
    // paints, and that paint carries no chroma at all".
    const graphite = report.checks.graphiteSwitch;
    assert.equal(
      graphite.switched,
      true,
      "the titlebar's theme menu could not switch the window from Forge to Graphite",
    );
    assert.equal(
      graphite.skin,
      "graphite",
      `the switch settled on ${JSON.stringify(graphite.skin)}, not Graphite`,
    );
    assert.deepEqual(
      graphite.tokenMismatches,
      [],
      "a Forge token survived the switch to Graphite instead of the shipped one",
    );
    assert.deepEqual(
      graphite.paintMismatches,
      [],
      "a raised key kept painting like Forge after the switch to Graphite",
    );
    for (const [surface, paint] of [
      ["the page's Analyze key", graphite.live?.page.page],
      ["the focus page's Analyze key", graphite.live?.focus.focus],
    ] as const) {
      assert.ok(paint, `${surface} could not be read after the switch`);
      assert.ok(
        paint.chroma <= 2,
        `${surface} paints ${paint.chroma} units of chroma in Graphite (${paint.boxShadow})`,
      );
    }

    assert.equal(fs.existsSync(SHOT), true, "driver captured no screenshot");
    assert.equal(
      fs.existsSync(EDITING_SHOT),
      true,
      "driver captured no screenshot of the box with a paragraph open",
    );
    assert.equal(
      fs.existsSync(MIDSENTENCE_SHOT),
      true,
      "driver captured no screenshot of the writing line a save landed in",
    );
    assert.equal(
      fs.existsSync(PANEL_SHOT),
      true,
      "driver captured no screenshot of the review panel",
    );
    assert.equal(
      fs.existsSync(SPLIT_RIGHT_SHOT),
      true,
      "driver captured no screenshot of the wide page with the chat on the right",
    );
    assert.equal(
      fs.existsSync(SPLIT_LEFT_SHOT),
      true,
      "driver captured no screenshot of the wide page with the chat on the left",
    );
    assert.equal(
      fs.existsSync(ARROWS_SHOT),
      true,
      "driver captured no screenshot of the wrapped paragraph the arrows step through",
    );
  });
});
