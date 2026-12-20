import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  channelMayChangeData,
  toolMayChangeData,
} from "../electron/data-revision.ts";

/**
 * The Review page: the tabbed notebook, one page per tab, the per-area
 * reviews, the life review they unlock, and the daily review that has none of
 * them.
 *
 * The claims themselves live in `e2e/review.electron.mjs`, which drives the
 * harness; this file runs that driver and refuses a report that does not hold.
 * Every claim is restated here so a regression names the surface rather than
 * only the rig's own failure list.
 *
 * The rig needs the Vite dev server. With the server down the test skips;
 * `npm run dev` in another terminal brings it up (the repository's
 * `lifequest-e2e` runner starts one itself, so the final run does not skip).
 *
 * The artifact is `e2e/artifacts/review.json` plus the sixteen `.png`s the driver
 * captures: same command, same claims, no eyeballing the app required.
 */

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

/** The reading column's measure: `--review-column-max` at its default, 64rem. */
const READING_MEASURE = 64 * 16;
/** The mini sidebar's column: `--review-shelf-width` in the review stylesheet. */
const SHELF_WIDTH = 10.5 * 16;
const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/review.json");
const SHOTS = [
  "review-document.png",
  "review-split-ledger.png",
  "review-focused-ribbon.png",
  "review-started.png",
  "review-zoom.png",
  "review-chat-sidebar.png",
  "review-calendar.png",
  "review-dock-open.png",
  "review-index-collapsed.png",
  "review-index-flush.png",
  "review-rules.png",
  "review-wide.png",
  "review-deck.png",
  "review-life-ready.png",
  "review-daily.png",
  "review-live-tabs.png",
  "review-daily-complete.png",
  "review-conflict.png",
  "review-period-link.png",
].map((name) => path.join(desktopRoot, "e2e/artifacts", name));

/** The four-overall-headings order the engine's skeleton uses. */
const AREAS = [
  { slug: "health", name: "Health" },
  { slug: "mind", name: "Mind" },
  { slug: "financial", name: "Finance" },
  { slug: "business", name: "Business" },
  { slug: "relationships", name: "Relationships" },
] as const;
const TOTAL_AREAS = AREAS.length;
const RAIL_ROWS = [
  "review-tab-overall",
  ...AREAS.map((area) => `review-tab-${area.slug}`),
];
/**
 * The three figure blocks the app writes into Finance's Look-back at Start, one
 * per shipped finance metric definition. The marker id is the definition's id;
 * the default skill no longer carries `lifequest-snapshot` fences.
 */
const FIGURE_MARKERS = [
  "<!-- lifequest:metric:cash-in -->",
  "<!-- lifequest:metric:cash-out -->",
  "<!-- lifequest:metric:net-cash-flow -->",
];
const FIGURE_TITLES = ["Cash in", "Cash out", "Net cash flow (transfers included)"];
const FIGURE_VALUES = ["5,000 (ZAR)", "1,234.56 (ZAR)", "3,765.44 (ZAR)"];
/** The overall page's cross-domain block and the table under it. */
const OVERALL_OPEN = "<!-- lifequest:metrics:overall -->";
const OVERALL_CLOSE = "<!-- /lifequest:metrics:overall -->";
const OVERALL_HEADERS = ["Area", "Metric", "This period", "Previous period", "Δ"];
/** Any old skill-fence marker: the Phase 5 default carries none. */
const STALE_SNAPSHOT_MARKER = "lifequest:snapshot:";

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
      [
        "--headless",
        "--disable-gpu",
        path.join(desktopRoot, "e2e/review.electron.mjs"),
      ],
      { cwd: desktopRoot, timeout: 180_000, maxBuffer: 20 * 1024 * 1024 },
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

type Rect = { left: number; top: number; width: number; height: number };

/** How the page stands in the sheet: the column, the rail, and the pair. */
type Layout = {
  shellClass: string | null;
  content: (Rect & { clientWidth: number; centerX: number }) | null;
  layout: Rect | null;
  page: Rect | null;
  sheet: Rect | null;
  reviewLayout: string | null;
  work: Rect | null;
  deck: Rect | null;
  pageMaxWidth: string | null;
  rail: Rect | null;
  railPosition: string | null;
  tabs: Rect | null;
  tabsStyle: {
    borderBottomWidth: string;
    borderBottomStyle: string;
    paddingBottom: string;
  } | null;
  progressLine: Rect | null;
  header: Rect | null;
  modes: Rect | null;
  editor: Rect | null;
  status: Rect | null;
  pageActions: Rect | null;
  notes: Rect | null;
};

/** The numbers the driver claims the two-column layout with. */
type Column = {
  shellClass: string | null;
  contentLeft: number | null;
  contentRight: number | null;
  contentClientWidth: number | null;
  contentCentre: number | null;
  layoutLeft: number | null;
  layoutWidth: number | null;
  layoutPadLeft: number | null;
  layoutPadRight: number | null;
  innerLeft: number | null;
  innerRight: number | null;
  innerCentre: number | null;
  gapBefore: number | null;
  gapAfter: number | null;
  pageLeft: number | null;
  pageRight: number | null;
  pageWidth: number | null;
  pageTop: number | null;
  pageMaxWidth: string | null;
  reviewLayout: string | null;
  sheetLeft: number | null;
  sheetRight: number | null;
  sheetTop: number | null;
  sheetWidth: number | null;
  sheetLeftEdge: number | null;
  workLeft: number | null;
  workRight: number | null;
  workWidth: number | null;
  deckLeft: number | null;
  deckRight: number | null;
  deckWidth: number | null;
  /** The period index beside the page: its column, and the gap to the page. */
  indexLeft: number | null;
  indexRight: number | null;
  indexTop: number | null;
  indexHeight: number | null;
  indexWidth: number | null;
  indexGap: number | null;
  railLeft: number | null;
  railRight: number | null;
  railWidth: number | null;
  railTop: number | null;
  railBottom: number | null;
  railPosition: string | null;
  gap: number | null;
  groupCentre: number | null;
  headerLeft: number | null;
  editorLeft: number | null;
  statusTop: number | null;
  statusRight: number | null;
  editorBottom: number | null;
  actionsLeft: number | null;
  notesLeft: number | null;
};

/** One box in the review page's header, as the driver measured it. */
type HeaderBox = { left: number; right: number; width: number };

/**
 * The page's corner mark and the column hung off the rail, as the rig reads
 * them: rendered boxes, the column's cap, and the page's own zoom at the moment
 * of the reading.
 */
type Corner = {
  eyebrow: Rect | null;
  inner: Rect | null;
  index: Rect | null;
  title: Rect | null;
  tab: Rect | null;
  wings: Rect | null;
  indexTitle: string | null;
  indexClipped: boolean | null;
  capSize: { fontSize: number; lineHeight: number; zoom: string } | null;
  rowSize: { fontSize: number; lineHeight: number; zoom: string } | null;
  pageZoom: string | null;
};

/** One of the header's two step keys: its paint, and whether it has a label. */
type HeaderKey = {
  text: string;
  borderTop: string;
  borderStyle: string;
  background: string;
  width: number;
};

/** One row of the Review checklist. */
type RailItem = {
  tag: string;
  text: string | null;
  disabled: boolean;
  ariaCurrent: string | null;
  className: string;
};

type Page = {
  boxes: number;
  blockCount: number;
  blanks: number;
  writingLines: number;
  editing: boolean;
  inputValue: string | null;
  boxMarkdown: string;
  boxText: string;
  readOnly: boolean | null;
  strong: number;
  underlines: number;
  tables: number;
  headers: string[];
  headings: number;
  title: string | null;
  /** The document's own file title, e.g. `W46 Review: 9-15 Nov '26`. */
  docTitle: string | null;
  /** The document box's corner radius: `0px` — the review is a page, not a card. */
  editorRadius: string | null;
  statusRect: Rect | null;
  period: string | null;
  eyebrow: string | null;
  periodData: string | null;
  calendar: boolean;
  /** The period index beside the page: open, its rows, and where it sits. */
  index: {
    open: boolean;
    expanded: string | null;
    left: number;
    right: number;
    width: number;
    top: number;
    capTop: number | null;
    deckCapTop: number | null;
    pageLeft: number | null;
    rows: Array<{
      period: string;
      label: string | null;
      status: string | null;
      progress?: string | null;
      current: boolean;
      tooltip: string | null;
      top: number;
      left: number;
    }>;
  } | null;
  headerParts: {
    page: HeaderBox | null;
    block: HeaderBox | null;
    calendar: HeaderBox | null;
  };
  notice: string | null;
  error: string | null;
  status: string | null;
  lockedBadge: string | null;
  actions: string[];
  modes: string[];
  previewShown: boolean;
  skillOpen: boolean;
  skillValue: string | null;
  layoutPresent: boolean;
  layoutSingle: boolean | null;
  railPresent: boolean;
  railLabel: string | null;
  /** The deck's card grid: one tab per review, no two cards in one cell. */
  tabRow: { count: number; rows: number; overlaps: number; height: number } | null;
  /** The checklist above the tab row: its rows, statuses and Overall gate. */
  checklist: {
    rect: { left: number; right: number; width: number };
    page: { left: number; right: number; width: number } | null;
    rows: string[];
    overallStatus: string | null;
    healthStatus: string | null;
    mindStatus: string | null;
    financeStatus: string | null;
    businessStatus: string | null;
    relationshipsStatus: string | null;
    overallAction: string | null;
    healthAction: string | null;
    mindAction: string | null;
    financeAction: string | null;
    businessAction: string | null;
    relationshipsAction: string | null;
    financeActionRect: { left: number; right: number } | null;
    financeStatusRect: { left: number; right: number } | null;
    overallDisabled: boolean | null;
    overallTitle: string | null;
  } | null;
  progress: string | null;
  hint: string | null;
  railButtons: string[];
  lifeItem: RailItem | null;
  lifeStatus: string | null;
  healthItem: RailItem | null;
  healthStatus: string | null;
  mindItem: RailItem | null;
  mindStatus: string | null;
  financeItem: RailItem | null;
  financeStatus: string | null;
  businessItem: RailItem | null;
  businessStatus: string | null;
  relationshipsItem: RailItem | null;
  relationshipsStatus: string | null;
  scopeLine: string | null;
  scopeName: string | null;
  scopeWholeLifeLink: boolean;
  markDoneLabel: string | null;
  markDoneDisabled: boolean | null;
  startLabel: string | null;
  unlockPresent: boolean;
  emptyPresent: boolean;
  openDocument: { disabled: boolean; title: string | null } | null;
  workspaceProgress: string | null;
  rulesButton: boolean;
  analyticsLink: boolean;
  /** The unwritten sheet's headings and prompts, or null once the editor is up. */
  placeholder: string | null;
  /** Where the deck sits against its page: above (gap) or beside (gap-negated). */
  tabSeat: { gap: number; beside: number; overlap: boolean } | null;
  layout: Layout;
};

/** The period index's own sample, as the page and the fold legs read it. */
type IndexState = NonNullable<Page["index"]>;

type RailState = {
  progress: string | null;
  hint: string | null;
  rows: string[];
  lifeStatus: string | null;
  lifeDisabled: boolean | null;
  statuses: Record<string, string | null>;
};

type StartCall = {
  cadence: string;
  period: string;
  scope: string;
  sessionId: string;
  kickoff: string;
};

type ScopeState = { status: "draft" | "done"; sessionId: string | null };

/** The router while a `?period=`/`?scope=` link was landing. */
type LinkRouter = {
  before: number;
  after: number;
  location: { pathname: string; search: string } | null;
};

/** The page a one-shot `?period=`/`?scope=` link left the Review page on. */
type LinkedPage = {
  period: string | null;
  title: string | null;
  scope: string | null;
  locked: string | null;
  boxText: string;
  router: LinkRouter;
};

type Report = {
  pass: boolean;
  failures: string[];
  generatedAt: string;
  checks: {
    opened: Page;
    openedRail: RailState;
    /** The page's corner mark and the column hung off the rail, as boxes. */
    corner: Corner;
    cornerInsets: { insetLeft: number; insetTop: number };
    /** The page at its 150% zoom: the page and the column, both measured. */
    zoomSidebar: {
      baseCorner: Corner;
      baseLayout: Column;
      zoomedCorner: Corner;
      zoomedLayout: Column;
    };
    zoomTab: Corner;
    zoomRestored: Corner;
    centering: Column;
    wide: Page;
    wideBlock: Column;
    gutter: Page;
    gutterBlock: Column;
    wideCentering: { workWidth: number; deckWidth: number; before: number; after: number } | null;
    cramped: Page;
    crampedColumns: Column;
    narrow: Page;
    narrowColumns: Column;
    blankOverall: Page;
    emptyRulesOpen: { editorOpen: boolean; savePresent: boolean };
    focusedRibbon: Page;
    focusedTopbar: {
      present: boolean;
      scopeName: string;
      hasStart: boolean;
      hasMarkDone: boolean;
      hasNext: boolean;
    };
    blankLineBody: string;
    blankLineBlocks: number;
    bolded: { value: string; start: number; end: number; prevented: boolean };
    underlined: { value: string };
    headed: { value: string };
    reheaded: { value: string };
    formatted: Page;
    agentDown: Page;
    agentDownRail: RailState;
    agentDownFigureCalls: { cadence: string; period: string; scope: string }[];
    filledBody: string;
    started: Page;
    starts: StartCall[];
    financeKickoffs: string[];
    /** The rail's Chats list at the moment the Finance interview is running. */
    startedSidebar: {
      present: boolean;
      rows: { label: string; active: boolean; live: boolean }[];
    };
    /** The chat row the gateway made for that start. */
    startedChat: { id: string; title: string } | null;
    /** The calendar key's walk to another week, and the index's own navigation. */
    picker: {
      baseWeek: string | null;
      pickerMonth: string | null;
      chosenDay: string | null;
      expectedWeek?: string;
      moved?: { period: string | null; title: string | null; currentRow: string | null };
      back?: { period: string | null; currentRow: string | null };
      earlier?: { period: string | null; currentRow: string | null };
    };
    /** The index open, then folded: the column narrows and the rows go. */
    indexOpen: IndexState;
    indexFolded: IndexState;
    index: IndexState | null;
    startedTwiceBody: string;
    financeDone: Page;
    financeDoneRail: RailState;
    scopesAfterFinance: Record<string, ScopeState>;
    unstartedMind: Page;
    startedMind: { page: Page; start: StartCall };
    completedMind: Page;
    unstartedBusiness: Page;
    startedBusiness: { page: Page; start: StartCall };
    completedBusiness: Page;
    unstartedRelationships: Page;
    startedRelationships: { page: Page; start: StartCall };
    completedRelationships: Page;
    allDone: Page;
    allDoneRail: RailState;
    dailyOpen: Page;
    dailyStarted: Page;
    dailyStart: StartCall;
    dailyBody: string;
    /** The rig's answer to the agent's `write_review` on the daily review. */
    dailyAgentWrite: { ok: boolean; error?: string } | null;
    /** The open daily page after the agent's report: the box carries it. */
    dailyFilled: Page;
    /** How many review reads the page made across that write (must be ≥1). */
    dailyFillReReads: number;
    /** How many writes the page made in response (must be 0: adopting is a read). */
    dailyFillWrites: number;
    /** The rig's answer to the agent's `mark_review_done` on the daily review. */
    dailyAgentComplete: { ok: boolean; error?: string } | null;
    /** The daily page after the agent completed it: locked, no mark-done button. */
    dailyLocked: Page;
    dailyLockedBody: string;
    /** The DOM probe planted before the agent's write: a remount would lose it. */
    dailyProbe: string | null;
    back: Page;
    rules: Page;
    skillWrites: string[];
    modeButtons: string[];
    lifeStarted: Page;
    lifeStart: StartCall;
    locked: Page;
    lockedRail: RailState;
    lockedScopes: Record<string, ScopeState>;
    refusedWrite: boolean;
    lockedBody: string;
    /** The locked Finance page after its tab was switched to: the figures survive. */
    lockedFinance: Page;
    /** The open page before the agent marked anything: the week it is on. */
    liveBefore: Page;
    livePeriod: string;
    /** How many listeners the page holds on the vault's change signal. */
    liveDataListeners: number;
    /** The rig's answer to the agent's `mark_review_done` call. */
    liveFinanceMark: { ok: boolean; error?: string } | null;
    /** The page after the agent's Finance mark, with no bridge call of its own. */
    liveFinance: Page;
    /** How many review reads the page made across that mark (must be ≥1). */
    liveReReads: number;
    /** The DOM probe planted before the mark: a remount would lose it. */
    liveProbe: string | null;
    /** After the agent finished every area: the Life review unlocks live. */
    liveGated: Page;
    liveOverallMark: { ok: boolean; error?: string } | null;
    /** After the agent completed the life review: the open page locks live. */
    liveLocked: Page;
    startsAll: StartCall[];
    kickoffsAll: string[];
    scopeSequence: string[];
    kickoffsMatched: number;
    calls: string[];
    /** Reads that named a period of another cadence: [channel, cadence, period]. */
    crossCadenceReads: string[][];
    failedFinanceStarts: number;
    /** The page the `?period=` leg started from: the page the conflict leg left open. */
    periodLinkBefore: { period: string | null; scope: string | null };
    /** The second weekly notebook the leg seeds: an earlier, finished week. */
    periodLinkSealed: {
      period: string;
      title: string;
      prose: string;
      healthProse: string;
    } | null;
    /** That earlier week's Overall page, read on the way to the cold mount. */
    periodLinkSealedOverall: { period: string | null; boxText: string };
    /** `/review/weekly?period=<earlier week>&scope=health` on the mounted page. */
    periodLinkInPlace: LinkedPage;
    /** The same link as a cold mount, which is how it arrives from Analytics. */
    periodLinkCold: LinkedPage;
    /** A period the cadence does not have: the URL is read, the page stays put. */
    periodLinkInvalid: {
      requested: string;
      period: string | null;
      search: string | null;
      router: LinkRouter;
    };
    /** A period of the cadence whose review window has not opened yet. */
    periodLinkFuture: {
      requested: string;
      period: string | null;
      search: string | null;
      router: LinkRouter;
    };
    /** `?scope=` on its own: still selects its page, on the current period. */
    periodLinkScopeOnly: {
      requested: string;
      period: string | null;
      scope: string | null;
      search: string | null;
      router: LinkRouter;
    };
    unexpectedBridgeCalls: string[];
    consoleErrors: string[];
    crowdedTabs: {
      count: number;
      rows: number;
      overlaps: number;
      drowned: boolean;
      truncated: boolean;
    } | null;
  };
};

/** The rail a page is showing, for a message that names the surface. */
function railOf(page: Page): RailState {
  return {
    progress: page.progress,
    hint: page.hint,
    rows: page.railButtons,
    lifeStatus: page.lifeStatus,
    lifeDisabled: page.lifeItem ? page.lifeItem.disabled : null,
    statuses: {
      health: page.healthStatus,
      mind: page.mindStatus,
      financial: page.financeStatus,
      business: page.businessStatus,
      relationships: page.relationshipsStatus,
    },
  };
}

/** One checklist row by slug, as the report's flat page fields hold it. */
function railItem(page: Page, slug: string): RailItem | null {
  if (slug === "overall") return page.lifeItem;
  const key = slug === "financial" ? "finance" : slug;
  return (page as unknown as Record<string, RailItem | null>)[`${key}Item`];
}

/** One checklist row's status text by slug. */
/**
 * The scope the checklist marks as active, or null when no row is. The page no
 * longer prints a "Reviewing X" line above the box; the selected checklist row
 * is where the scope is said.
 */
function activeScope(page: Page): string | null {
  const rows: [string, RailItem | null][] = [
    ["overall", page.lifeItem],
    ["health", page.healthItem],
    ["mind", page.mindItem],
    ["financial", page.financeItem],
    ["business", page.businessItem],
    ["relationships", page.relationshipsItem],
  ];
  for (const [slug, item] of rows) {
    if (!item) continue;
    if (item.className.includes("is-active") || item.ariaCurrent === "true") return slug;
  }
  return null;
}

function railText(page: Page, slug: string): string | null {
  if (slug === "overall") return page.lifeStatus;
  const key = slug === "financial" ? "finance" : slug;
  return (page as unknown as Record<string, string | null>)[`${key}Status`];
}

describe("review ui e2e", () => {
  it("draws a tabbed review notebook, gates the Overall page behind the areas, and keeps the daily review one general page", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    for (const shot of SHOTS) fs.rmSync(shot, { force: true });

    // The premise of the live legs below. The rig plays main's announcements, so
    // it cannot see whether the real process announces the agent's tool calls;
    // these checks are what make the premise honest: main's tool classification
    // treats `write_review` and `mark_review_done` as writes (and so announces
    // them), and the page's own mark-done channel is announced too.
    assert.equal(
      toolMayChangeData("write_review"),
      true,
      "main would not announce an agent's write_review, so no open page can fill with it",
    );
    assert.equal(
      toolMayChangeData("mark_review_done"),
      true,
      "main would not announce an agent's mark_review_done, so no open page can hear it",
    );
    assert.equal(
      channelMayChangeData("review:markDone"),
      true,
      "the page's own mark-done channel is not announced as a write",
    );

    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");

    // ── the review IS the document, with the checklist beside it ────────────
    const opened = report.checks.opened;
    assert.equal(opened.boxes, 1, "the review page does not draw exactly one editor box");
    assert.equal(opened.blockCount, 10, "the review did not render the page it opened");
    assert.equal(opened.editing, false, "the review opened a writing line on arrival");
    assert.equal(opened.blanks, 1, "the blank line the operator typed is not drawn");
    // The header is the Daily Journal's shape: the wing and cadence are the
    // page's eyebrow, the period is its one heading, and the calendar key beside
    // the heading walks to another period. The old `Weekly review` title would
    // say the cadence twice and the period in a second, subordinate line.
    assert.equal(
      opened.eyebrow,
      "Review / Weekly",
      "the review page's eyebrow is not the wing and cadence",
    );
    // The page opens on the CURRENT week, which is whatever week the suite runs
    // in: the claim is the shape of its own label, not a pinned date — the two
    // ends of the week and its ISO week number, e.g. `9-15 Nov '26 (W46)`.
    assert.match(
      String(opened.title),
      /^\d{1,2}(?: [A-Z][a-z]{2}(?: '\d{2})?)?-\d{1,2} [A-Z][a-z]{2} '\d{2} \(W\d{1,2}\)$/,
      "the review page's heading is not its period",
    );
    assert.equal(
      opened.title,
      opened.period,
      "the heading and the tested period read differently",
    );
    assert.ok(opened.periodData, "the page does not record the period it is on");
    assert.equal(opened.calendar, true, "the header has no calendar key beside the period");
    // ── the period index beside the page ────────────────────────────────────
    // The stepper arrows are gone: the periods this cadence has a review for are
    // listed beside the page, newest first, the open period on top and marked as
    // the page's own. The list is flush with the sheet's leading edge, its cap on
    // the checklist's cap line, and it folds away into its toggle.
    const index = opened.index;
    assert.ok(index, "the review page has no period index beside it");
    assert.equal(index.open, true, "the period index opened folded");
    assert.equal(index.expanded, "true", "the index's toggle does not report the list open");
    assert.ok(
      index.rows.length >= 2,
      `the index lists ${index.rows.length} period(s): the reviews before the open week are missing`,
    );
    assert.equal(
      index.rows[0]?.period,
      opened.periodData,
      "the index's first row is not the open period",
    );
    assert.equal(index.rows[0]?.current, true, "the open period's row is not marked current");
    assert.equal(
      index.rows.filter((row) => row.current).length,
      1,
      "more than one index row claims to be the current page",
    );
    assert.deepEqual(
      index.rows.map((row) => row.period),
      [...index.rows.map((row) => row.period)].sort().reverse(),
      "the index is not ordered newest-first",
    );
    assert.ok(
      index.rows.every((row) => Boolean(row.label)),
      "an index row has no period label",
    );
    assert.ok(index.rows.some((row) => row.status === "draft" || row.status === "done"),
      "no index row carries the state of its review",
    );
    // The fixture's half-finished week is a draft, not a false green tick: the
    // one complete area of five reads as a compact 1/5 beside the dot.
    const currentRow = index.rows.find((row) => row.current) ?? null;
    assert.equal(currentRow?.status, "draft", "Past reviews ticked the half-finished week done");
    assert.equal(
      currentRow?.progress,
      `1/${TOTAL_AREAS}`,
      "Past reviews did not show the draft week's done/total count",
    );
    // The index is the page's mini sidebar, as the Ideal State library is: it
    // stands against the nav rail, flush with the workspace's leading edge, and
    // the reading room starts after it.
    assert.ok(index.pageLeft !== null, "the reading column's leading edge could not be read");
    assert.ok(
      index.right <= index.pageLeft + 1,
      `the index runs into the reading room (index ends ${index.right}, room starts ${index.pageLeft})`,
    );
    assert.ok(
      Math.abs(index.width - SHELF_WIDTH) <= 2,
      `the index's sidebar is ${index.width}px wide, not the ${SHELF_WIDTH}px column it is drawn as`,
    );
    assert.ok(
      opened.layout.content !== null &&
        Math.abs(index.left - opened.layout.content.left) <= 2,
      `the index starts at ${index.left}, not on the rail's edge ${opened.layout.content?.left}`,
    );
    // The column's cap names the list it is, and the narrower column still fits
    // its own name: a cap that ellipsises means the width went too far.
    const corner = report.checks.corner;
    assert.equal(
      corner.indexTitle,
      "Past reviews",
      "the mini sidebar's cap does not name the past reviews",
    );
    assert.notEqual(corner.indexClipped, true, "the column's cap is clipped by its own width");
    // The page's name is the sheet's corner mark: the same distance from the top
    // edge as from the leading one, and clear above the column that hangs off
    // the rail below it.
    assert.ok(corner.eyebrow && corner.inner, "the eyebrow or the sheet's box could not be read");
    assert.ok(
      Math.abs(corner.eyebrow.left - corner.inner.left - (corner.eyebrow.top - corner.inner.top)) <= 2,
      `the eyebrow is not equidistant from the sheet's corner (${report.checks.cornerInsets.insetLeft}px / ${report.checks.cornerInsets.insetTop}px)`,
    );
    assert.ok(
      corner.index !== null && corner.eyebrow.bottom < corner.index.top,
      `the eyebrow (ends ${corner.eyebrow.bottom}) is not above the past-reviews column (starts ${corner.index?.top})`,
    );
    // ── the page's zoom leaves the sidebar where the rail put it ────────────
    // The column is chrome hung off the rail: zooming the page to its 150% end
    // moves the page and not the column, which keeps the rail's own numbers.
    const zooming = report.checks.zoomSidebar;
    const zoomedCorner = zooming.zoomedCorner;
    const zoomedTab = report.checks.zoomTab;
    assert.ok(Number(zoomedCorner.pageZoom) >= 1.45, `the page zoom is ${zoomedCorner.pageZoom}`);
    assert.ok(
      zoomedCorner.title !== null &&
        zooming.baseCorner.title !== null &&
        zoomedCorner.title.height > zooming.baseCorner.title.height * 1.2,
      "the page's own heading did not grow with its zoom, so the zoom leg proved nothing",
    );
    assert.ok(
      zoomedCorner.index !== null && zooming.zoomedLayout.contentLeft !== null,
      "the column or the sheet's edge could not be measured at the top notch",
    );
    assert.ok(
      Math.abs(zoomedCorner.index.left - Number(zooming.zoomedLayout.contentLeft)) <= 2,
      `at 150% the column starts at ${zoomedCorner.index.left}, off the sheet's leading edge ${zooming.zoomedLayout.contentLeft}`,
    );
    assert.ok(
      Math.abs(zoomedCorner.index.width - SHELF_WIDTH) <= 2,
      `at 150% the column is ${zoomedCorner.index.width}px wide, not ${SHELF_WIDTH}px`,
    );
    assert.ok(
      zoomedCorner.wings !== null && Math.abs(zoomedCorner.index.top - zoomedCorner.wings.top) <= 2,
      `at 150% the column's top is ${zoomedCorner.index.top}, not the wing switcher's ${zoomedCorner.wings?.top}`,
    );
    assert.equal(
      zoomedCorner.capSize?.fontSize,
      zooming.baseCorner.capSize?.fontSize,
      "the column's cap type scaled with the page's zoom",
    );
    assert.equal(
      zoomedCorner.rowSize?.fontSize,
      zooming.baseCorner.rowSize?.fontSize,
      "the column's row type scaled with the page's zoom",
    );
    assert.ok(
      zoomedCorner.eyebrow !== null &&
        zoomedCorner.index !== null &&
        zoomedCorner.eyebrow.bottom < zoomedCorner.index.top,
      "at 150% the eyebrow runs onto the past-reviews column",
    );
    assert.ok(
      zoomedTab.tab !== null &&
        Math.abs(zoomedTab.tab.width - 1.55 * 16) <= 2 &&
        zooming.zoomedLayout.contentLeft !== null &&
        Math.abs(zoomedTab.tab.left - Number(zooming.zoomedLayout.contentLeft)) <= 2,
      `at 150% the folded column's flap is ${zoomedTab.tab?.width}px at ${zoomedTab.tab?.left}, not the rail's 24.8px flap on its edge`,
    );
    assert.equal(
      Number(report.checks.zoomRestored.pageZoom),
      1,
      "the zoom leg left the page zoomed",
    );
    const pageBox = opened.headerParts.page;
    const blockBox = opened.headerParts.block;
    assert.ok(pageBox && blockBox, "the header's column or period block could not be measured");
    assert.ok(
      blockBox.left >= pageBox.left - 1 && blockBox.left <= pageBox.left + 80,
      "the period block is not on the workspace bar's leading side",
    );
    assert.equal(opened.rulesButton, true, "the workspace bar is missing its Rules control");
    assert.equal(opened.analyticsLink, true, "the workspace bar is missing its Analytics link");
    assert.match(
      String(opened.workspaceProgress),
      new RegExp(`^1 of ${TOTAL_AREAS} areas$`),
      "the split-ledger workspace progress pips do not count the one done area",
    );
    assert.equal(
      opened.actions.includes("Edit"),
      false,
      "the review document is behind an Edit control again",
    );
    assert.equal(
      opened.actions.includes("Save"),
      false,
      "the review document is behind a Save control again",
    );
    assert.equal(
      opened.boxText.includes("**"),
      false,
      "raw markdown markers are painted in the review box",
    );

    // ── the tab row is the LIVE pages, Overall first, with their statuses ────
    assert.equal(opened.layoutPresent, true, "the review-page-layout wrapper is missing");
    assert.equal(opened.railPresent, true, "the weekly review has no Review pages tab row");
    assert.equal(opened.railLabel, "Review pages", "the tab row is not labelled as one");
    // The split-ledger workspace: the workspace bar spans the top, the square
    // sheet centres in the left pane, and the full-height ledger pins right.
    const tabsBox = opened.layout.tabs;
    assert.ok(tabsBox !== null, "the tab row's box could not be read");
    const deckBox = opened.layout.deck;
    const sheetBox = opened.layout.sheet;
    assert.ok(deckBox !== null, "the ledger's box could not be read");
    assert.ok(sheetBox !== null, "the square document sheet could not be read");
    assert.ok(
      tabsBox.top >= deckBox.top && tabsBox.top + tabsBox.height <= deckBox.top + deckBox.height + 1,
      "the tab row is not inside the ledger pane",
    );
    assert.ok(
      opened.layout.editor !== null,
      "the document box's box could not be read",
    );
    assert.ok(
      deckBox.left >= sheetBox.left + sheetBox.width - 1,
      "the split ledger's right pane overlaps the document sheet",
    );
    assert.equal(
      opened.layout.reviewLayout,
      "split-ledger",
      "the default review layout is not split-ledger",
    );
    assert.deepEqual(
      opened.railButtons,
      RAIL_ROWS,
      "the tab row is not the Overall page then the live areas in vault order",
    );
    // ── the checklist above the tabs, one line per review ────────────────────
    assert.ok(opened.checklist, "the review has no checklist above the tabs");
    // A complete page has no action at all, so Health contributes no button:
    // the other rows, in tab order, are the ones a review can still be opened on.
    assert.deepEqual(
      opened.checklist.rows,
      ["overall", "mind", "financial", "business", "relationships"].map(
        (scope) => `review-checklist-start-${scope}`,
      ),
      "the checklist's action buttons are not the incomplete reviews in vault order",
    );
    assert.equal(
      opened.checklist.healthStatus,
      "Complete",
      "the done area's checklist status is not Complete",
    );
    assert.equal(
      opened.checklist.healthAction,
      null,
      "a complete area still offers a Start review button",
    );
    assert.equal(
      opened.checklist.financeAction,
      "Continue",
      "an in-progress area's action is not Continue",
    );
    assert.equal(
      opened.checklist.mindAction,
      "Start",
      "a not-started area's action is not Start",
    );
    assert.equal(
      opened.checklist.overallAction,
      "Start life review",
      "the gated Overall row's action is not Start life review",
    );
    // The ledger is the full-height 18rem right pane pinned to the workspace's
    // trailing edge, not a card spanning the page.
    assert.ok(opened.checklist.page, "the report column could not be measured");
    assert.ok(
      Math.abs(opened.checklist.rect.width - 18 * 16) <= 4,
      `the ledger is ${opened.checklist.rect.width}px wide, not the 18rem pane it is drawn as`,
    );
    assert.ok(
      Math.abs(opened.checklist.rect.right - opened.checklist.page.right) <= 2,
      "the ledger is not pinned to the workspace's trailing edge",
    );
    assert.ok(
      opened.checklist.financeActionRect && opened.checklist.financeStatusRect,
      "the Finance action and status could not be measured",
    );
    assert.ok(
      opened.checklist.financeActionRect.right <= opened.checklist.rect.right + 1 &&
        opened.checklist.financeActionRect.right >= opened.checklist.rect.right - 40,
      "the Finance action is not on the ledger row's trailing edge",
    );
    assert.equal(
      opened.checklist.financeStatus,
      "In progress",
      "the started area's checklist status is not In progress",
    );
    assert.equal(
      opened.checklist.mindStatus,
      "Not started",
      "an untouched area's checklist status is not Not started",
    );
    // The Overall button is greyed until every area is complete, and its tooltip
    // names exactly what unlocks it.
    assert.equal(
      opened.checklist.overallStatus,
      "Locked",
      "the gated Overall row does not read Locked",
    );
    assert.equal(
      opened.checklist.overallDisabled,
      true,
      "the Overall life review can be started before every area is complete",
    );
    assert.equal(
      opened.checklist.overallTitle,
      "Complete all the area reviews to unlock the overall review.",
      "the gated Overall button's tooltip does not say what unlocks it",
    );
    // The pages are cards, one per review, none sharing a cell.
    assert.ok(opened.tabRow, "the deck's card boxes could not be read");
    assert.equal(
      opened.tabRow.count,
      RAIL_ROWS.length,
      "the deck does not hold one card per review",
    );
    assert.equal(
      opened.tabRow.overlaps,
      0,
      `${opened.tabRow.overlaps} review cards overlap instead of sitting in their own cells`,
    );
    // The fixture also has a locked `spirit` area on disk: a rail built from every
    // domain file would offer a review for an area the operator cannot see.
    assert.equal(
      opened.railButtons.includes("review-tab-spirit"),
      false,
      "the checklist offers a review for the locked spirit area",
    );
    assert.match(
      String(opened.progress),
      new RegExp(`^1 of ${TOTAL_AREAS} areas done · Life review unlocks when every area is done$`),
      "the progress line does not count the fixture's one done area",
    );
    assert.equal(opened.healthStatus, "Done", "the done area does not read Done");
    assert.equal(opened.financeStatus, "In progress", "the started area does not read In progress");
    assert.equal(opened.mindStatus, "Not started", "an untouched area does not read Not started");
    assert.equal(opened.businessStatus, "Not started", "an untouched area does not read Not started");
    assert.equal(
      opened.relationshipsStatus,
      "Not started",
      "an untouched area does not read Not started",
    );
    assert.equal(
      opened.lifeStatus,
      `${TOTAL_AREAS - 1} areas left`,
      "the gated Life review does not say how many areas are left",
    );
    assert.equal(
      opened.lifeItem !== null && opened.lifeItem.disabled,
      true,
      "the Life review is pressable before the areas are done",
    );
    // The reviewing line above the box is gone: the selected tab says which
    // page the operator is on, and nothing sits between the pager and the tabs.
    assert.equal(opened.scopeName, null, "the retired scope line is still on the page");
    assert.equal(opened.scopeLine, null, "the retired scope line is still on the page");
    assert.equal(opened.scopeWholeLifeLink, false, "the retired whole-life link came back");
    assert.equal(activeScope(opened), "overall", "the Overall tab is not the selected tab on arrival");

    // ── the tabs are one selection: keyboard and the lens move the same page ─
    const keyboard = report.checks.tabsKeyboard;
    assert.equal(keyboard.length, 4, "the keyboard walk did not record four steps");
    assert.deepEqual(
      keyboard.map((step) => step.scope),
      ["overall", "health", "relationships", "overall"],
      "Arrow/Home/End did not move the selected page",
    );
    assert.deepEqual(
      keyboard[0]?.tabStops,
      ["overall"],
      "the tab row does not keep a single tab stop on the selected tab",
    );
    assert.equal(
      keyboard[3]?.focused,
      "review-tab-overall",
      "Home did not leave the keyboard on the selected tab",
    );
    assert.equal(
      report.checks.lensToTab?.scope,
      "financial",
      "choosing Finance in the area lens did not bring the Finance page up",
    );
    assert.equal(
      report.checks.tabBack?.scope,
      "overall",
      "choosing Life in the area lens did not bring the Overall page back",
    );
    // The document is a page, not a card: its own week-first title, square
    // corners, and the autosave line under the box it reports on.
    assert.match(
      String(opened.docTitle),
      /^W\d{1,2} Review: .+/,
      "the document's title is not its week-first form",
    );
    assert.equal(opened.editorRadius, "0px", "the document box still has rounded corners");
    assert.ok(
      opened.statusRect !== null &&
        opened.layout.editor !== null &&
        opened.statusRect.top >= opened.layout.editor.top + opened.layout.editor.height - 1,
      "the autosave line is not under the document box",
    );
    assert.equal(
      opened.markDoneLabel,
      "Mark life review complete",
      "the mark-done button is not the life review's form",
    );

    // ── the reading column, centred in the room the sidebar leaves ──────────
    const centred = report.checks.centering;
    assert.ok(centred.pageLeft !== null, "the reading column's leading edge could not be read");
    assert.ok(centred.pageWidth !== null, "the reading column's width could not be read");
    assert.ok(centred.contentCentre !== null, "the sheet's centre could not be read");
    assert.ok(centred.indexWidth !== null, "the index's column could not be measured");
    assert.ok(centred.layoutPadLeft !== null && centred.layoutPadRight !== null);
    // The sidebar IS the leading padding: nothing else sits between the rail and
    // the room the reading column has.
    assert.ok(
      Math.abs(Number(centred.layoutPadLeft) - SHELF_WIDTH) <= 2,
      `the page's leading padding is ${centred.layoutPadLeft}px, not the ${SHELF_WIDTH}px sidebar`,
    );
    assert.ok(
      Number(centred.pageWidth) <= READING_MEASURE + 1,
      `the reading column is ${centred.pageWidth}px wide, past its 64rem measure`,
    );
    // The column's box sits on the workspace's inner edge, leaving equal quiet
    // mats either side of the reading room.
    const centredBefore = Number(centred.pageLeft) - Number(centred.innerLeft);
    const centredAfter = Number(centred.innerRight) - Number(centred.pageRight);
    assert.ok(
      Math.abs(centredBefore - centredAfter) <= 2,
      `the reading column is off the centre of its room — ${centredBefore}px before it, ${centredAfter}px after it`,
    );
    const centredColumnLeft = centred.sheetLeft ?? centred.pageLeft;
    for (const [part, left] of [
      ["editor", centred.editorLeft],
      ["actions", centred.actionsLeft],
      ["daily-notes strip", centred.notesLeft],
    ] as const) {
      if (left === null) continue;
      assert.ok(
        centredColumnLeft !== null && Math.abs(left - centredColumnLeft) <= 1,
        `the ${part} does not start on the document sheet's reading column`,
      );
    }

    // ── a wide window: the 18rem ledger stays pinned right and the sheet centres ──
    const wide = report.checks.wideCentering;
    assert.ok(wide, "in a wide window the ledger's rail could not be read");
    assert.ok(
      Number(wide.deckWidth) >= 280 && Number(wide.deckWidth) <= 296,
      `in a wide window the ledger is ${wide.deckWidth}px wide, not its 18rem pane`,
    );
    assert.ok(
      Number(wide.workWidth) <= 56 * 16 + 1,
      `in a wide window the main pane is ${wide.workWidth}px wide, past its 56rem measure`,
    );
    assert.ok(
      Math.abs(Number(wide.before) - Number(wide.after)) <= 2,
      `in a wide window the sheet is not centred in its pane (${wide.before}px before, ${wide.after}px after)`,
    );
    // ── a monitor with the room: the square sheet keeps its 52rem measure ───
    const gutterBlock = report.checks.gutterBlock;
    assert.ok(gutterBlock, "the wide-monitor layout could not be read");
    const gutterFlush = Number(gutterBlock.indexLeft) - Number(gutterBlock.contentLeft);
    assert.ok(
      gutterFlush >= -1 && gutterFlush <= 2,
      `on a wide monitor the index starts ${gutterFlush}px in from the sheet's leading edge`,
    );
    assert.ok(
      Math.abs(Number(gutterBlock.indexWidth) - SHELF_WIDTH) <= 2,
      `on a wide monitor the sidebar is ${gutterBlock.indexWidth}px wide, not ${SHELF_WIDTH}px`,
    );
    const gutterPageCentre = (Number(gutterBlock.pageLeft) + Number(gutterBlock.pageRight)) / 2;
    assert.ok(
      Math.abs(gutterPageCentre - Number(gutterBlock.innerCentre)) <= 2,
      "on a wide monitor the reading column is off the centre of its room",
    );
    assert.ok(
      Number(gutterBlock.sheetWidth) <= 52 * 16 + 1,
      `on a wide monitor the sheet is ${gutterBlock.sheetWidth}px wide — past its 52rem document measure`,
    );
    const gutterBefore = Number(gutterBlock.workLeft) - Number(gutterBlock.pageLeft);
    const gutterAfter = Number(gutterBlock.deckLeft) - Number(gutterBlock.workRight);
    assert.ok(
      Math.abs(gutterBefore - gutterAfter) <= 2,
      `on a wide monitor the document is not centred in its pane (${gutterBefore}px before, ${gutterAfter}px after)`,
    );

    // The wide window keeps the same shape: the column is the centre of its own
    // room, and what is left over is empty page on both sides of it.
    const wideLayout = report.checks.wideBlock;
    const wideBefore = Number(wideLayout.pageLeft) - Number(wideLayout.innerLeft);
    const wideAfter = Number(wideLayout.innerRight) - Number(wideLayout.pageRight);
    assert.ok(
      Math.abs(wideBefore - wideAfter) <= 2,
      `in a wide window the reading column is off the centre of its room by ${wideBefore - wideAfter}px`,
    );

    // ── the dock open: the sheet is cramped, so the column narrows ──────────
    // The dock takes its column before the page sees any width, so the same
    // window is cramped while it is open. The page stays one column, takes the
    // room it has, and keeps the same margin on both sides.
    const cramped = report.checks.crampedColumns;
    assert.ok(
      Number(cramped.pageWidth) <= READING_MEASURE + 1,
      `with the dock open the reading column is ${cramped.pageWidth}px wide, past its 64rem measure`,
    );
    const crampedBefore = Number(cramped.pageLeft) - Number(cramped.innerLeft);
    const crampedAfter = Number(cramped.innerRight) - Number(cramped.pageRight);
    assert.ok(
      Math.abs(crampedBefore - crampedAfter) <= 2,
      `with the dock open the column is off the centre of its room — ${crampedBefore}px before it, ${crampedAfter}px after it`,
    );

    // ── a narrow window: the one column takes the room it has ───────────────
    const narrow = report.checks.narrowColumns;
    assert.ok(narrow.pageLeft !== null && narrow.pageWidth !== null, "the narrow layout could not be read");
    assert.ok(
      Number(narrow.pageWidth) <= 48 * 16 + 1,
      `in a narrow window the column is ${narrow.pageWidth}px wide, past its measure`,
    );
    assert.equal(
      report.checks.narrow.railPresent,
      true,
      "the narrow window lost the tab row",
    );
    assert.equal(
      report.checks.narrow.tabRow?.overlaps,
      0,
      "the narrow window let the review cards overlap",
    );

    // ── a blank line the operator typed reaches the file ────────────────────
    assert.match(
      report.checks.blankLineBody,
      /Two walks, and \*\*one\*\* late night\.\n\n\n\nSlept badly, and it showed at work\./,
      "the blank line the operator typed did not survive being written down",
    );
    assert.equal(
      report.checks.blankLineBlocks,
      1,
      "the blank line disappeared from the box after an edit below it",
    );

    // ── the formatting keys ────────────────────────────────────────────────
    assert.equal(report.checks.bolded.prevented, true, "Ctrl+B was not claimed by the editor");
    assert.equal(report.checks.bolded.value, "alpha **beta** gamma", "Ctrl+B did not wrap the selection");
    assert.equal(report.checks.bolded.start, 8, "Ctrl+B left the caret outside the mark");
    assert.equal(report.checks.bolded.end, 12, "Ctrl+B left the selection outside the mark");
    assert.equal(
      report.checks.underlined.value,
      "<u>alpha</u> **beta** gamma",
      "Ctrl+U did not write the underline mark",
    );
    assert.equal(
      report.checks.headed.value,
      "## <u>alpha</u> **beta** gamma",
      "Ctrl+2 did not make the line an H2",
    );
    assert.equal(
      report.checks.reheaded.value,
      "### <u>alpha</u> **beta** gamma",
      "Ctrl+3 stacked a second heading instead of replacing the first",
    );
    assert.equal(report.checks.formatted.underlines >= 1, true, "the underline mark did not render");
    assert.equal(report.checks.formatted.strong >= 1, true, "the bold mark did not render");
    assert.equal(
      report.checks.formatted.boxText.includes("<u>"),
      false,
      "the underline tag is printed literally in the box",
    );

    // ── a checklist row starts THAT row's review, even with the agent down ──
    // The row was pressed while the page was on Overall, so this also proves an
    // area review is not gated behind the Overall page being opened first.
    const agentDown = report.checks.agentDown;
    assert.match(
      String(agentDown.error),
      /Settings › Hermes/,
      "an unreachable agent was not reported with the place to fix it",
    );
    assert.doesNotMatch(
      String(agentDown.error),
      /fetch failed/i,
      "the page reported the transport's own words",
    );
    assert.equal(agentDown.boxes, 1, "an unreachable agent took the review document away");
    assert.equal(
      agentDown.boxText.includes("Cash in"),
      true,
      "the filled figures are not visible in the review with the agent down",
    );
    // Pressing a row puts the page on that area: the selected row is the only
    // place the scope is said now that the reviewing line is gone.
    assert.equal(activeScope(agentDown), "financial", "the Finance row left the selected row elsewhere");
    assert.equal(
      agentDown.financeItem !== null && agentDown.financeItem.className.includes("is-active"),
      true,
      "the pressed row is not the selected row",
    );
    assert.equal(
      report.checks.agentDownFigureCalls.length,
      1,
      "the failed start did not run the figure pass exactly once",
    );
    assert.equal(
      report.checks.agentDownFigureCalls[0]!.scope,
      "financial",
      "the Finance row ran the figure pass for another scope",
    );
    for (const marker of FIGURE_MARKERS) {
      assert.equal(
        report.checks.filledBody.split(marker).length - 1,
        1,
        `${marker} is not in the file exactly once`,
      );
    }
    assert.equal(
      report.checks.filledBody.includes(STALE_SNAPSHOT_MARKER),
      false,
      "an old lifequest:snapshot marker is still in the filled review",
    );
    for (const value of FIGURE_VALUES) {
      assert.equal(
        report.checks.filledBody.includes(value),
        true,
        `the figure pass did not write ${value}`,
      );
    }
    // The definitions belong to the Finance area, so the blocks belong in the
    // Finance area section, not under the overall `## Look-back`.
    const filled = report.checks.filledBody;
    const financeAt = filled.indexOf("## Finance");
    const financeLookback = filled.indexOf("### Look-back", Math.max(financeAt, 0));
    const firstFigureAt = filled.indexOf(FIGURE_MARKERS[0]);
    const financeKeep = filled.indexOf("### Keep", Math.max(financeLookback, 0));
    assert.ok(
      financeAt !== -1 &&
        financeLookback !== -1 &&
        firstFigureAt > financeLookback &&
        firstFigureAt < financeKeep,
      "the figures did not land in Finance's Look-back section",
    );
    // The window, the as-of instant and the source are what make a figure honest
    // while a period is still open; the box must print all three.
    assert.equal(
      agentDown.boxText.includes("2026-10-12 → 2026-10-18"),
      true,
      "the filled figures do not print their window",
    );
    assert.equal(
      agentDown.boxText.includes(
        "As of 2026-10-18 08:00 · Source: the finance:transactions database",
      ),
      true,
      "the filled figures do not print the as-of instant and their source",
    );
    assert.equal(
      agentDown.boxText.includes("lifequest:metric:"),
      false,
      "the metric marker is printed in the review",
    );
    for (const title of FIGURE_TITLES) {
      assert.equal(
        agentDown.boxText.includes(title),
        true,
        `the filled figure ${JSON.stringify(title)} is not drawn in the review`,
      );
    }
    for (const value of FIGURE_VALUES) {
      assert.equal(
        agentDown.boxText.includes(value),
        true,
        `the filled figure's value ${JSON.stringify(value)} is not drawn in the review`,
      );
    }
    // The document was filled before the agent failed: the notice must say what
    // the app wrote rather than read as a clean start.
    assert.match(
      String(agentDown.notice),
      /filled 3 figure/,
      "the agent-down start did not report the figures it filled",
    );
    assert.equal(agentDown.tables, 0, "the figures are prose, not a table");
    assert.equal(
      agentDown.boxText.includes("| --- |"),
      false,
      "the figures are painted as markdown pipes",
    );

    // ── the Finance row opens the Finance interview, and finishing it flips
    //    only that row ───────────────────────────────────────────────────────
    const started = report.checks.started;
    const financeStart = report.checks.starts[0]!;
    assert.equal(started.error, null, `the Finance start reported ${String(started.error)}`);
    assert.equal(financeStart.scope, "financial", "the Finance row started another scope");
    assert.equal(financeStart.cadence, "weekly", "the Finance row started another cadence");
    assert.match(financeStart.kickoff, /scope "financial"/, "the Finance kickoff does not name its own scope");
    assert.match(
      financeStart.kickoff,
      /Leave every other page alone/,
      "the Finance kickoff does not scope the companion to one page",
    );
    assert.equal(report.checks.financeKickoffs.length, 1, "the dock was not sent exactly the Finance kickoff");
    assert.match(
      String(report.checks.financeKickoffs[0]),
      /scope "financial"/,
      "the dock was sent another kickoff",
    );

    // ── the started interview is in Chats while the agent is still working ──
    // The chat list was read before this session existed and is not read again
    // until the turn settles: the row is there only because the dock adopted the
    // row main handed back with the session id. A chat that shows up only after
    // the run is the reported bug.
    assert.equal(
      report.checks.startedSidebar.present,
      true,
      "the shell has no Chats list to list the started interview in",
    );
    const startedChat = report.checks.startedChat;
    assert.ok(startedChat, "the gateway has no chat row for the Finance start");
    const listedChat = report.checks.startedSidebar.rows.find(
      (row) => row.label === startedChat.title,
    );
    assert.ok(
      listedChat,
      `the started review chat is missing from Chats while its turn runs (listed: ${JSON.stringify(
        report.checks.startedSidebar.rows.map((row) => row.label),
      )})`,
    );
    assert.equal(
      listedChat.active,
      true,
      "the started review chat is not the open chat in Chats",
    );
    assert.equal(
      listedChat.live,
      true,
      "the started review chat's row does not show its turn running",
    );

    // ── the calendar beside the period walks to another week ───────────────
    // The period heading is the page's one navigation, so the calendar key and
    // the arrow steps must actually move it: choosing a day in the previous
    // month takes the page to that day's week, and the steps walk back to the
    // open week, where Next is the wall.
    const picker = report.checks.picker;
    assert.ok(picker.chosenDay, "the calendar drew no selectable day");
    assert.ok(picker.expectedWeek, "the driver did not compute the chosen day's week");
    assert.equal(
      picker.moved?.period,
      picker.expectedWeek,
      "choosing a day in the calendar did not move the page to that day's week",
    );
    assert.match(
      String(picker.moved?.title),
      /^\d{1,2}(?: [A-Z][a-z]+)?-\d{1,2} [A-Z][a-z]+ '\d{2} \(W\d{1,2}\)$/,
      "the moved page's heading is not its week",
    );
    assert.equal(
      picker.moved?.currentRow,
      picker.expectedWeek,
      "after the calendar moved the page, the index does not mark the new week current",
    );
    // The index's first row is the open period, whatever the page is showing:
    // pressing it is the way home now that there are no step arrows.
    assert.equal(
      picker.back?.period,
      picker.baseWeek,
      "the index's open-period row did not bring the page back to the open week",
    );
    assert.equal(
      picker.back?.currentRow,
      picker.baseWeek,
      "the index does not mark the open period current after coming back to it",
    );
    assert.equal(
      picker.earlier?.period !== undefined && picker.earlier.period !== picker.baseWeek,
      true,
      "pressing an earlier index row did not move the page to an earlier period",
    );
    assert.equal(
      picker.earlier?.currentRow,
      picker.earlier?.period,
      "the earlier week's row is not marked current after pressing it",
    );
    // ── the index folds away ────────────────────────────────────────────────
    const indexOpen = report.checks.indexOpen;
    const indexFolded = report.checks.indexFolded;
    assert.ok(indexOpen && indexFolded, "the folded index could not be measured");
    assert.equal(indexOpen.open, true, "the index was not open before folding it");
    assert.equal(indexFolded.open, false, "the index did not report itself folded");
    assert.equal(indexFolded.expanded, "false", "the folded index's toggle still reads expanded");
    assert.equal(indexFolded.rows.length, 0, "the folded index still draws its rows");
    assert.ok(
      indexFolded.width < indexOpen.width,
      `folding did not narrow the index column (${indexOpen.width}px -> ${indexFolded.width}px)`,
    );
    assert.ok(
      indexOpen.pageLeft !== null &&
        indexFolded.pageLeft !== null &&
        indexFolded.pageLeft < indexOpen.pageLeft,
      "the reading column did not take the folded column's room back",
    );
    // This is the second Finance Start, and the first wrote the figures already:
    // with the window and as-of fixed, the pass has nothing to change, so the
    // notice names the chat it opened and does not claim a fill it did not do.
    assert.match(String(started.notice), /chat/i, "the page did not say the interview opened");
    assert.doesNotMatch(
      String(started.notice),
      /filled \d+ figure/i,
      "the second start claimed to fill the figures again",
    );
    assert.equal(
      started.markDoneLabel,
      "Mark Finance review complete",
      "the mark-done button is not the Finance form",
    );
    assert.equal(
      report.checks.startedTwiceBody,
      report.checks.filledBody,
      "a second start rewrote the figure blocks it had already written",
    );
    for (const marker of FIGURE_MARKERS) {
      assert.equal(
        report.checks.startedTwiceBody.split(marker).length - 1,
        1,
        `a second start appended a second ${marker}`,
      );
    }
    for (const value of FIGURE_VALUES) {
      assert.equal(
        report.checks.startedTwiceBody.split(value).length - 1,
        1,
        `a second start appended the figure value ${value} again`,
      );
    }
    assert.equal(
      railText(report.checks.financeDone, "financial"),
      "Done",
      "finishing Finance did not flip its row to Done",
    );
    assert.match(
      String(report.checks.financeDone.progress),
      new RegExp(`^2 of ${TOTAL_AREAS} areas done · `),
      "the progress line did not count the second area",
    );
    assert.match(
      String(report.checks.financeDone.notice),
      /Finance review complete/,
      "finishing Finance did not say so",
    );
    assert.equal(
      report.checks.scopesAfterFinance.financial?.status,
      "done",
      "the review file's financial scope was not marked done",
    );

    // ── the last area unlocks the life review, and only the last one ────────
    const remaining = [
      { slug: "mind", name: "Mind" },
      { slug: "business", name: "Business" },
      { slug: "relationships", name: "Relationships" },
    ] as const;
    for (const area of remaining) {
      const unstarted = report.checks[`unstarted${area.name}`];
      assert.equal(unstarted.emptyPresent, true, `the unwritten ${area.name} page drew no sheet`);
      for (const heading of ["Look-back", "Keep", "Change", "Next-period intent"]) {
        assert.match(
          String(unstarted.placeholder),
          new RegExp(heading),
          `the unwritten ${area.name} page is missing ${heading}`,
        );
      }
      assert.match(String(unstarted.placeholder), /What happened\./);
      assert.equal(unstarted.status, "Not started", `the unwritten ${area.name} page is not Not started`);
      assert.equal(
        unstarted.startLabel,
        `Start the ${area.name} review`,
        `the unwritten ${area.name} page offers another start`,
      );
      assert.equal(unstarted.layout.editor, null, `the unwritten ${area.name} page drew an editor`);
      assert.ok(
        unstarted.tabSeat != null && unstarted.tabSeat.overlap === false,
        `the ${area.name} deck does not sit beside or above its page`,
      );
      const startedArea = report.checks[`started${area.name}`];
      const completed = report.checks[`completed${area.name}`];
      assert.equal(
        startedArea.start.scope,
        area.slug,
        `the ${area.name} row started another scope`,
      );
      // The shipped kickoff names the page by its scope and tells the session to
      // leave every other page alone; it no longer quotes a "## <Area>" heading
      // (an area page has no area section — the page IS the area).
      assert.match(
        startedArea.start.kickoff,
        new RegExp(`scope "${area.slug}"`),
        `the ${area.name} kickoff does not name its own page`,
      );
      assert.match(
        startedArea.start.kickoff,
        /Leave every other page alone/,
        `the ${area.name} kickoff does not scope the companion to one page`,
      );
      assert.equal(
        activeScope(startedArea.page),
        area.slug,
        `the ${area.name} row left the selected row elsewhere`,
      );
      assert.equal(
        startedArea.page.markDoneLabel,
        `Mark ${area.name} review complete`,
        `the mark-done button is not the ${area.name} form`,
      );
      assert.equal(railText(completed, area.slug), "Done", `the ${area.name} row did not flip to Done`);
      const doneCount = remaining.findIndex((r) => r.slug === area.slug) + 3;
      assert.match(
        String(completed.progress),
        doneCount === TOTAL_AREAS
          ? /Every area is reviewed/
          : new RegExp(`^${doneCount} of ${TOTAL_AREAS} areas done · `),
        `the progress line after ${area.name} is wrong`,
      );
      if (area.slug === "relationships") {
        assert.match(
          String(completed.notice),
          /Relationships review complete/,
          "finishing the last area did not say it completed",
        );
        assert.match(
          String(completed.progress),
          /Every area is reviewed/,
          "the progress line does not say every area is reviewed",
        );
        assert.match(
          String(completed.hint),
          /Every area is reviewed/i,
          "the progress line does not say every area is reviewed",
        );
        assert.equal(
          completed.lifeStatus,
          "In progress",
          "the unlocked Life review does not read In progress (the file's overall scope is planted but unstarted)",
        );
      } else {
        assert.match(
          String(completed.notice),
          new RegExp(`${area.name} review complete`),
          `finishing ${area.name} did not say so`,
        );
      }
    }
    const allDone = report.checks.allDone;
    assert.match(
      String(allDone.progress),
      /Every area is reviewed/,
      "every area is done but the progress line does not say so",
    );
    {
      const doneRow = (allDone.index?.rows ?? []).find((row) => row.current) ?? null;
      assert.equal(
        doneRow?.status,
        "draft",
        "Past reviews ticked the week done before the Overall review was completed",
      );
      assert.equal(
        doneRow?.progress,
        `${TOTAL_AREAS}/${TOTAL_AREAS}`,
        "the all-areas-done draft row does not carry the 5/5 count",
      );
    }
    for (const area of AREAS) {
      assert.equal(railText(allDone, area.slug), "Done", `the ${area.name} row is not Done after completion`);
    }
    // With every area complete the Overall row is unlocked: its status is the
    // page's own (the fixture planted it as a draft) and its button is live.
    assert.equal(
      allDone.checklist?.overallStatus,
      "In progress",
      "the Overall checklist row does not show the planted page's status once unlocked",
    );
    assert.equal(
      allDone.checklist?.overallDisabled,
      false,
      "the Overall life review is still greyed out although every area is complete",
    );
    assert.equal(
      allDone.checklist?.overallTitle,
      null,
      "the unlocked Overall button still carries the gate tooltip",
    );
    // Every area is complete, so every area's action is gone; the Overall page
    // is in progress, so its one action is Continue review.
    assert.deepEqual(
      allDone.checklist?.rows,
      ["review-checklist-start-overall"],
      "a complete area still offers an action after the whole review is done",
    );
    assert.equal(
      allDone.checklist?.overallAction,
      "Continue",
      "the in-progress Overall action is not Continue",
    );
    for (const area of AREAS) {
      const action =
        area.slug === "financial"
          ? allDone.checklist?.financeAction
          : area.slug === "mind"
            ? allDone.checklist?.mindAction
            : area.slug === "business"
              ? allDone.checklist?.businessAction
              : area.slug === "relationships"
                ? allDone.checklist?.relationshipsAction
                : allDone.checklist?.healthAction;
      assert.equal(
        action,
        null,
        `the complete ${area.name} row still offers an action`,
      );
    }

    // ── the daily review is one general review, with no checklist ───────────
    const dailyOpen = report.checks.dailyOpen;
    assert.equal(dailyOpen.checklist, null, "the daily review drew an area checklist");
    assert.equal(dailyOpen.railPresent, false, "the daily review drew an area checklist");
    assert.deepEqual(dailyOpen.railButtons, [], "the daily review drew area controls");
    assert.equal(dailyOpen.scopeLine, null, "the daily review drew a scope line");
    assert.equal(dailyOpen.scopeName, null, "the daily review drew a scope name");
    assert.equal(dailyOpen.layoutPresent, true, "the daily review has no review-page-layout wrapper");
    assert.equal(
      report.checks.dailyColumns.pageWidth !== null,
      true,
      "the daily review has no measurable reading column",
    );
    assert.equal(
      dailyOpen.startLabel,
      "Start the interview",
      "the daily empty state does not offer one general start",
    );
    assert.equal(dailyOpen.emptyPresent, true, "the daily review did not draw its empty state");
    assert.match(String(dailyOpen.placeholder), /Look-back/);
    assert.match(String(dailyOpen.placeholder), /Next-period intent/);
    assert.match(String(dailyOpen.placeholder), /What happened\./);
    assert.equal(dailyOpen.status, "Not started", "the unwritten daily review is not Not started");
    assert.equal(dailyOpen.layout.editor, null, "the unwritten daily review drew an editor");
    assert.equal(dailyOpen.tabSeat, null, "the daily review seated a tab on a page that has none");
    const dailyStart = report.checks.dailyStart;
    // The rig is on the Relationships lens when it navigates to Daily: a daily
    // review that honoured the lens would start an area scope.
    assert.equal(dailyStart.cadence, "daily", "the daily start asked for another cadence");
    assert.equal(
      dailyStart.scope,
      "overall",
      "the daily review started an area scope — it must ignore the title-bar lens",
    );
    assert.match(
      dailyStart.kickoff,
      /one general review/,
      "the daily kickoff does not say it is one general review",
    );
    assert.match(
      dailyStart.kickoff,
      /no area sections/,
      "the daily kickoff does not say there are no area sections",
    );
    assert.equal(
      report.checks.dailyBody.includes("### "),
      false,
      "the daily review file grew area (###) sections",
    );
    for (const area of AREAS) {
      assert.equal(
        report.checks.dailyBody.includes(`## ${area.name}`),
        false,
        `the daily review file grew a ${area.name} section`,
      );
    }
    // The one general page carries the cross-domain table and no area figure
    // block: a daily review has no areas for a figure to land on.
    assert.equal(
      report.checks.dailyBody.split(OVERALL_OPEN).length - 1,
      1,
      "the daily review file does not hold the overall metrics block exactly once",
    );
    assert.equal(
      report.checks.dailyBody.split(OVERALL_CLOSE).length - 1,
      1,
      "the daily review file's overall metrics block is not closed once",
    );
    assert.equal(
      report.checks.dailyBody.includes("lifequest:metric:"),
      false,
      "the daily review file grew an area figure block",
    );
    assert.equal(
      report.checks.dailyBody.includes(STALE_SNAPSHOT_MARKER),
      false,
      "the daily review file holds an old lifequest:snapshot marker",
    );
    assert.ok(
      report.checks.dailyBody.includes(
        "| Health | Training sessions | 3 sessions | 2 sessions | +1 |",
      ),
      "the daily review's overall block does not hold the Health training row",
    );
    assert.equal(
      report.checks.dailyStarted.tables,
      1,
      "the daily review did not print the overall metrics table",
    );
    assert.deepEqual(
      report.checks.dailyStarted.headers,
      OVERALL_HEADERS,
      "the daily review's metrics table headers are wrong",
    );
    assert.match(
      String(report.checks.dailyStarted.boxText),
      /Metrics this period/,
      "the daily review did not print the overall metrics block",
    );
    assert.match(
      String(report.checks.dailyStarted.boxText),
      /5,000 \(ZAR\)/,
      "the daily review's overall table did not print the finance rows",
    );
    assert.equal(
      report.checks.dailyStarted.markDoneLabel,
      "Mark review complete",
      "the daily review's mark-done button is not its general form",
    );
    assert.equal(
      report.checks.dailyStarted.railPresent,
      false,
      "the daily review grew a checklist after its interview started",
    );
    // The daily Start writes the overall block, so its notice reports what the app
    // wrote rather than reading as a clean start.
    assert.match(
      String(report.checks.dailyStarted.notice),
      /filled \d+ figure/,
      "the daily Start notice did not report the figures it filled",
    );

    // ── the agent fills and completes the daily review ON THE OPEN PAGE ─────
    // The reported bug: the companion writes the report and marks the daily
    // review complete with its own tool calls in main. The operator is on the
    // page; the box kept the skeleton until they navigated away and back, and
    // the locked page still offered a Mark-review-complete button although the
    // agent had already marked it. The rig made both tool calls outside the
    // page's bridge and fired main's change announcement; the page made no call
    // of its own.
    assert.equal(
      report.checks.dailyAgentWrite?.ok,
      true,
      `the agent's daily report did not land in the vault: ${JSON.stringify(report.checks.dailyAgentWrite)}`,
    );
    assert.ok(
      String(report.checks.dailyFilled.boxText).includes(
        "A morning walk, a hard afternoon",
      ),
      "the agent's report never appeared in the open daily box — the document stayed stale until a navigation",
    );
    assert.ok(
      report.checks.dailyFillReReads >= 1,
      "the daily box filled without the page re-reading the review from the vault",
    );
    assert.equal(
      report.checks.dailyFillWrites,
      0,
      "adopting the agent's report wrote it back to the vault",
    );
    assert.equal(
      report.checks.dailyFilled.lockedBadge,
      null,
      "the daily review locked before the agent marked it complete",
    );
    assert.equal(
      report.checks.dailyAgentComplete?.ok,
      true,
      `the agent's daily completion did not land in the vault: ${JSON.stringify(report.checks.dailyAgentComplete)}`,
    );
    const dailyLocked = report.checks.dailyLocked;
    assert.equal(
      dailyLocked.lockedBadge,
      "Locked",
      "the agent's completion did not lock the open daily page",
    );
    assert.equal(
      dailyLocked.markDoneLabel,
      null,
      "the locked daily review still offers a Mark review complete button the agent has made redundant",
    );
    assert.equal(
      dailyLocked.unlockPresent,
      true,
      "the locked daily review offers no way to unlock it",
    );
    assert.equal(
      dailyLocked.readOnly,
      true,
      "the locked daily review's box is not read-only",
    );
    assert.ok(
      String(dailyLocked.boxText).includes("A morning walk, a hard afternoon"),
      "the locked daily review's box lost the report the agent wrote",
    );
    assert.equal(
      report.checks.dailyProbe,
      "kept",
      "the live completion replaced or remounted the page instead of updating it",
    );
    assert.ok(
      String(report.checks.dailyLockedBody).includes(
        "A morning walk, a hard afternoon",
      ),
      "the agent's daily report is not in the file it completed",
    );

    // ── back on the weekly review: the lens survived the daily page ─────────
    const back = report.checks.back;
    assert.equal(
      activeScope(back),
      "relationships",
      "the daily review consumed the title-bar lens the weekly page had",
    );
    assert.equal(
      back.markDoneLabel,
      "Mark Relationships review complete",
      "the weekly mark-done button is not the area's form",
    );
    assert.equal(
      back.lifeStatus,
      "In progress",
      "the Life review does not read In progress with every area done",
    );

    // ── the cadence's rules, read and written from the page ────────────────
    assert.match(
      String(report.checks.rules.skillValue),
      /Standing rules for this cadence's review sessions/,
      "the rules panel did not show the cadence's rules",
    );
    assert.equal(report.checks.skillWrites.length, 1, "the rules were not written exactly once");
    assert.match(
      report.checks.skillWrites[0]!,
      /Always ask about sleep\./,
      "the rules write did not carry what the operator wrote",
    );

    // ── there is no second view: the one box holds the whole file ──────────
    assert.deepEqual(report.checks.modeButtons, [], "the review page still has Document/Preview buttons");
    assert.deepEqual(back.modes, [], "the review page still draws a view switch");
    assert.equal(back.previewShown, false, "the review page still draws a Preview surface");
    // The operator-written parts live on the Overall page, so read that page
    // before claiming the box kept them.
    const overallBack = report.checks.overallBack;
    assert.match(
      String(overallBack.boxText),
      /A note outside the skeleton\./,
      "the one box dropped a section the operator wrote",
    );
    assert.match(
      String(overallBack.boxText),
      /alpha beta gamma/,
      "the one box dropped the heading the operator wrote",
    );

    // ── the life review is the summary, and marking it complete locks ──────
    const lifeStart = report.checks.lifeStart;
    assert.equal(lifeStart.scope, "overall", "the Life review row started another scope");
    assert.match(lifeStart.kickoff, /whole-life review/, "the life-review kickoff is not the whole-life one");
    assert.match(lifeStart.kickoff, /area/, "the life-review kickoff does not speak about the areas");
    assert.equal(
      report.checks.lifeStarted.lifeStatus,
      "In progress",
      "the Life review does not read In progress while it is being worked",
    );
    assert.equal(
      activeScope(report.checks.lifeStarted),
      "overall",
      "the life review left the selected row on another scope",
    );
    assert.equal(
      report.checks.lifeStarted.markDoneLabel,
      "Mark life review complete",
      "the life review's mark-done button is not its form",
    );
    // The overall page shows the cross-domain table the Start wrote: the Health
    // event metric and the three Finance definitions, with the as-of instant and
    // the previous window under it. It is a table, not pipes printed as prose.
    const lifeStarted = report.checks.lifeStarted;
    assert.equal(lifeStarted.tables, 1, "the overall page did not draw the metrics table");
    assert.deepEqual(
      lifeStarted.headers,
      OVERALL_HEADERS,
      "the overall metrics table's headers are wrong",
    );
    for (const cell of [
      "Health",
      "Training sessions",
      "3 sessions",
      "2 sessions",
      "Finance",
      "Cash in",
      "5,000 (ZAR)",
      "4,000 (ZAR)",
      "Cash out",
      "1,234.56 (ZAR)",
      "Net cash flow (transfers included)",
      "3,765.44 (ZAR)",
    ]) {
      assert.equal(
        String(lifeStarted.boxText).includes(cell),
        true,
        `the overall metrics table is missing ${cell}`,
      );
    }
    assert.match(
      String(lifeStarted.boxText),
      /Metrics this period/,
      "the overall page did not print the metrics block's heading",
    );
    assert.match(
      String(lifeStarted.boxText),
      /As of 2026-10-18 08:00 · Previous period: 2026-10-05 → 2026-10-11/,
      "the overall metrics block does not print the as-of instant and previous window",
    );
    assert.equal(
      String(lifeStarted.boxText).includes("| --- |"),
      false,
      "the overall metrics table is painted as markdown pipes",
    );
    assert.equal(
      String(lifeStarted.boxText).includes("lifequest:metrics"),
      false,
      "the overall metrics marker is printed in the review",
    );
    const locked = report.checks.locked;
    assert.equal(locked.lockedBadge, "Locked", "the locked review does not show its Locked badge");
    assert.equal(locked.status, "Locked", "the page's status line is not Locked");
    assert.equal(railText(locked, "overall"), "Done", "the Life row does not read Done after completion");
    // Reading still works on a locked review: every page tab is there and can
    // be pressed; only the authoring controls are gone.
    assert.equal(
      locked.railButtons.length,
      RAIL_ROWS.length,
      "the locked review does not offer every page tab",
    );
    assert.equal(
      locked.actions.includes("Start review"),
      false,
      "the locked review still offers Start review",
    );
    assert.equal(locked.unlockPresent, true, "the locked review offers no way to unlock it");
    // Reading survives the lock: the Finance tab still switches and shows the
    // figures the app wrote before the lock.
    const lockedFinance = report.checks.lockedFinance;
    for (const title of FIGURE_TITLES) {
      assert.equal(
        String(lockedFinance.boxText).includes(title),
        true,
        `the locked Finance page lost the figure ${title}`,
      );
    }
    assert.equal(
      lockedFinance.tables,
      0,
      "the locked Finance page drew the overall metrics table",
    );
    assert.equal(
      locked.markDoneLabel,
      null,
      "the locked review still offers a Mark review complete button after its own completion",
    );
    assert.equal(
      report.checks.lockedScopes.overall?.status,
      "done",
      "the review file's overall scope was not marked done",
    );
    // The lock is on the FILE, not only on the badge: a write attempted through
    // the bridge is refused, and the body does not move.
    assert.equal(report.checks.refusedWrite, true, "a write to the locked review was accepted");
    assert.equal(
      report.checks.lockedBody.includes("tampered after lock"),
      false,
      "the refused write reached the locked review file",
    );
    for (const area of AREAS) {
      assert.equal(
        report.checks.lockedBody.split(`\n## ${area.name}\n`).length - 1,
        1,
        `the locked review holds a duplicate ${area.name} section`,
      );
    }
    for (const marker of FIGURE_MARKERS) {
      assert.equal(
        report.checks.lockedBody.split(marker).length - 1,
        1,
        `the lock changed the figure block ${marker}`,
      );
    }
    assert.equal(
      report.checks.lockedBody.split(OVERALL_OPEN).length - 1,
      1,
      "the locked review does not hold the overall metrics block exactly once",
    );
    assert.equal(
      report.checks.lockedBody.includes(STALE_SNAPSHOT_MARKER),
      false,
      "the locked review holds an old lifequest:snapshot marker",
    );
    for (const value of FIGURE_VALUES) {
      assert.equal(
        report.checks.lockedBody.includes(value),
        true,
        `the locked review lost the figure value ${value}`,
      );
    }
    assert.match(
      report.checks.lockedBody,
      /As of 2026-10-18 08:00 · Source: the finance:transactions database/,
      "the locked review's figures lost their as-of instant and source",
    );
    assert.equal(
      locked.index?.rows.find((row) => row.current)?.status,
      "done",
      "Past reviews did not tick the locked, finished week done",
    );

    // ── the empty Overall page gates Write it myself and still shows rules ──
    const blankOverall = report.checks.blankOverall;
    assert.ok(blankOverall?.openDocument, "the empty Overall page did not offer Write it myself");
    assert.equal(
      blankOverall.openDocument?.disabled,
      true,
      "Write it myself is enabled on a gated Overall page",
    );
    assert.equal(
      blankOverall.openDocument?.title,
      "Complete all the area reviews to unlock the overall review.",
      "Write it myself's gate tooltip does not name the unlock condition",
    );
    assert.equal(blankOverall.rulesButton, true, "the workspace bar is missing its Rules control");
    assert.equal(blankOverall.analyticsLink, true, "the workspace bar is missing its Analytics link");
    assert.equal(
      report.checks.emptyRulesOpen?.editorOpen,
      true,
      "review rules could not be opened on the empty review page",
    );
    assert.equal(
      report.checks.emptyRulesOpen?.savePresent,
      true,
      "the empty review page's rules panel has no Save control",
    );

    // ── the Focused Ribbon layout: centred 58rem column with flush ribbon ───
    const focused = report.checks.focusedRibbon;
    const focusedTopbar = report.checks.focusedTopbar;
    assert.equal(
      focused.layout.reviewLayout,
      "focused-ribbon",
      "the focused render did not publish reviewLayout=focused-ribbon",
    );
    assert.equal(focused.railPresent, true, "the focused ribbon did not draw its area ribbon");
    assert.equal(focused.rulesButton, true, "the focused workspace bar is missing Rules");
    assert.equal(focused.analyticsLink, true, "the focused workspace bar is missing Analytics");
    assert.equal(
      focused.workspaceProgress,
      `1 / ${TOTAL_AREAS} areas complete`,
      "the focused workspace summary does not count the one done area",
    );
    assert.equal(focused.tabRow?.rows, 1, "the focused ribbon tabs are not one horizontal row");
    assert.equal(focused.tabRow?.overlaps, 0, "the focused ribbon tabs overlap");
    assert.ok(
      focused.tabSeat !== null &&
        Math.abs(focused.tabSeat.gap) <= 2 &&
        focused.tabSeat.overlap === false,
      "the focused ribbon is not seated flush atop the square sheet",
    );
    assert.ok(
      Number(focused.layout.sheet?.width) <= 58 * 16 + 1,
      `the focused reading column is ${focused.layout.sheet?.width}px wide — past its 58rem measure`,
    );
    assert.ok(focusedTopbar?.present, "the focused sheet has no contextual top bar");
    assert.match(
      String(focusedTopbar?.scopeName),
      /Overall life review/,
      "the focused sheet's top bar does not name the active scope",
    );
    assert.equal(focusedTopbar?.hasStart, true, "the focused top bar has no start/continue control");
    assert.equal(focusedTopbar?.hasMarkDone, true, "the focused top bar has no mark-complete control");
    assert.equal(focusedTopbar?.hasNext, true, "the focused top bar has no Next-area shortcut");

    // ── an agent's mark updates the checklist of the page already open ──────
    // The reported bug, restated: the companion marks a scope done in the main
    // process, and the open page's checklist must show it without the operator
    // leaving the page and coming back. The rig changed the file the way the
    // agent's tool does and fired main's announcement; the page made no
    // mark-done call of its own.
    const live = report.checks;
    assert.ok(
      live.liveDataListeners > 0,
      "the review page holds no listener on the vault's change signal, so an agent's mark can never reach the open checklist",
    );
    assert.equal(
      live.liveFinanceMark?.ok,
      true,
      `the agent's Finance mark did not land: ${JSON.stringify(live.liveFinanceMark)}`,
    );
    assert.deepEqual(
      report.checks.liveFinance.periodData,
      live.livePeriod,
      "the agent's mark moved the page to another period instead of updating the open one",
    );
    assert.equal(
      railText(live.liveFinance, "financial"),
      "Done",
      "the Finance row did not flip to Done when the agent marked it complete",
    );
    assert.equal(
      railText(live.liveFinance, "mind"),
      "Not started",
      "the agent's Finance mark also changed an area it did not touch",
    );
    assert.match(
      String(live.liveFinance.progress),
      new RegExp(`^2 of ${TOTAL_AREAS} areas done · `),
      "the progress line did not count the agent's mark",
    );
    assert.ok(
      live.liveReReads >= 1,
      "the checklist flipped without the page re-reading the review: the page was not refreshed from the vault",
    );
    assert.equal(
      live.liveProbe,
      "kept",
      "the live update replaced or remounted the page instead of updating it",
    );

    // The Life review's gate lifts on live marks too — no reload between the
    // agent's last area and the row becoming usable.
    assert.match(
      String(live.liveGated.hint),
      /Every area is reviewed/i,
      "the progress line still gates the Life review after the agent finished every area",
    );
    assert.equal(
      railText(live.liveGated, "overall"),
      "In progress",
      "the Life row does not read In progress once the gate lifts live",
    );
    assert.equal(
      live.liveOverallMark?.ok,
      true,
      `the agent's life-review mark did not land: ${JSON.stringify(live.liveOverallMark)}`,
    );
    assert.equal(
      live.liveLocked.lockedBadge,
      "Locked",
      "the agent's life-review mark did not lock the open page",
    );
    assert.equal(
      railText(live.liveLocked, "overall"),
      "Done",
      "the Life row does not read Done after the agent completed it live",
    );
    assert.equal(
      live.liveLocked.periodData,
      live.livePeriod,
      "the agent's life-review mark navigated the page instead of updating it",
    );

    // ── every start, one kickoff, and nothing unexpected ───────────────────
    assert.deepEqual(
      report.checks.scopeSequence,
      [
        "weekly:financial",
        "weekly:mind",
        "weekly:business",
        "weekly:relationships",
        "daily:overall",
        "weekly:overall",
      ],
      "the page did not start one scope per row, the general day, then the whole life",
    );
    assert.equal(
      report.checks.kickoffsMatched,
      report.checks.startsAll.length,
      "a start reached the page but not the dock",
    );
    assert.equal(
      report.checks.failedFinanceStarts,
      2,
      "the agent-down finance press and its retry are not both in the bridge calls",
    );
    assert.deepEqual(
      report.checks.crossCadenceReads,
      [],
      "the page read a review for a period its cadence does not have — a cadence switch carried the old period across",
    );
    assert.deepEqual(report.checks.unexpectedBridgeCalls, []);
    assert.deepEqual(report.checks.consoleErrors, []);
    // More reviews than the deck was drawn for: sixteen cards still take their
    // own cells, wrapping into rows instead of overflowing, and their labels
    // truncate inside the card rather than pushing it past its column.
    assert.ok(report.checks.crowdedTabs, "the crowded-cards check did not run");
    assert.equal(
      report.checks.crowdedTabs.count,
      TOTAL_AREAS + 10,
      "the crowded-cards check did not hold one card per area, plus the ten extras",
    );
    assert.equal(
      report.checks.crowdedTabs.overlaps,
      0,
      "sixteen review cards overlapped instead of taking their own cells",
    );
    assert.equal(
      report.checks.crowdedTabs.drowned,
      false,
      "a review card ran past the deck's right edge instead of wrapping",
    );
    if (report.checks.crowdedTabs.rows > 1) {
      assert.equal(
        report.checks.crowdedTabs.truncated,
        true,
        "the crowded ledger column did not truncate a label to stay on one line",
      );
    }

    // ── a second writer under the open page: the draft is kept ─────────────
    // The page's autosave and the companion both write the whole review body.
    // The autosave carries the rev it loaded, so a file that moved on under it is
    // a CONFLICT: the comment is kept in the box, the file keeps the companion's
    // paragraph, and the reload control is the only thing that resolves it.
    const conflicted = report.checks.conflicted;
    assert.ok(report.checks.conflictPeriod, "the conflict leg never reached a weekly review");
    assert.equal(
      report.checks.conflictRemoteWrite?.ok,
      true,
      "the rig refused the companion's write under the open page",
    );
    assert.equal(
      report.checks.conflictFile,
      report.checks.conflictRemoteBody,
      "the conflicted autosave overwrote the companion's body instead of being refused",
    );
    assert.match(
      String(conflicted?.boxText),
      /Operator sentence while the companion writes\./,
      "the conflict threw the operator's draft away",
    );
    assert.match(
      String(conflicted?.banner),
      /changed on disk/,
      "the conflict banner does not say what happened",
    );
    assert.equal(conflicted?.reloadPresent, true, "the conflict banner offers no reload control");
    assert.deepEqual(
      report.checks.conflictWritesPaused,
      [report.checks.conflictWritesPaused[0], report.checks.conflictWritesPaused[0]],
      "the conflicted box kept autosaving its stale body",
    );
    assert.equal(
      report.checks.conflictReloaded?.locked,
      null,
      "the conflict leg ran on a locked review",
    );
    assert.match(
      String(report.checks.conflictReloaded?.boxText),
      /REMOTE COMPANION SENTENCE\./,
      "reloading after the conflict did not adopt the file's body",
    );

    // ── the Analytics period link is a one-shot deep link ──────────────────
    // The sender side is `analytics-e2e.test.ts`; this is the receiver.
    // `/review/weekly?period=<earlier week>&scope=health` must apply the period
    // it names (read off that week's own prose) and the page it names, then strip
    // both params — on the mounted page and as a cold mount, which is how the
    // link really arrives from Analytics. An invalid or not-yet-open period must
    // leave the page where it was, and `?scope=` on its own must still work.
    const linkBefore = report.checks.periodLinkBefore;
    const sealed = report.checks.periodLinkSealed;
    assert.ok(sealed, "the deep-link leg never seeded the earlier weekly review");
    assert.equal(
      linkBefore.scope,
      "overall",
      "the deep-link leg did not start on the page the conflict leg left open",
    );
    assert.notEqual(
      linkBefore.period,
      sealed.period,
      "the seeded 'earlier' week is the week the page was already on, so the leg proves no period switch",
    );
    assert.equal(
      report.checks.periodLinkSealedOverall.period,
      sealed.period,
      "the earlier week's Overall page is not that week",
    );
    assert.ok(
      report.checks.periodLinkSealedOverall.boxText.includes(sealed.prose),
      "the earlier week's Overall page does not hold its own prose",
    );
    for (const [label, landed] of [
      ["the link landing on the mounted page", report.checks.periodLinkInPlace],
      ["the link arriving as a cold mount", report.checks.periodLinkCold],
    ] as const) {
      assert.equal(landed.period, sealed.period, `${label} did not apply the link's period`);
      assert.equal(landed.title, sealed.title, `${label} shows another week's heading`);
      assert.equal(landed.scope, "health", `${label} did not select the Health tab`);
      assert.ok(
        landed.boxText.includes(sealed.healthProse),
        `${label} did not load the earlier week's document`,
      );
      assert.equal(
        landed.locked,
        "Locked",
        `${label} did not read the earlier week as the finished review it is`,
      );
      assert.equal(
        landed.router.location?.search,
        "",
        `${label} left the link's params on the URL`,
      );
      assert.equal(
        landed.router.location?.pathname,
        "/review/weekly",
        `${label} left the router on another path`,
      );
      assert.ok(
        landed.router.after >= landed.router.before + 2,
        `${label} was never actually applied — the router saw no URL to strip`,
      );
    }
    const invalidLink = report.checks.periodLinkInvalid;
    assert.equal(invalidLink.requested, "9999-13-99");
    assert.equal(invalidLink.period, sealed.period, "an invalid ?period= moved the review page");
    assert.equal(
      invalidLink.search,
      "",
      "an invalid ?period= left its param on the URL",
    );
    assert.ok(
      invalidLink.router.after >= invalidLink.router.before + 2,
      "the invalid link was never actually put on the URL",
    );
    const futureLink = report.checks.periodLinkFuture;
    assert.ok(
      futureLink.requested > String(report.checks.opened.periodData),
      "the not-yet-open leg did not ask for a period after the open week",
    );
    assert.equal(
      futureLink.period,
      sealed.period,
      "a not-yet-open ?period= moved the review page",
    );
    assert.equal(
      futureLink.search,
      "",
      "a not-yet-open ?period= left its param on the URL",
    );
    assert.ok(
      futureLink.router.after >= futureLink.router.before + 2,
      "the not-yet-open link was never actually put on the URL",
    );
    const scopeOnly = report.checks.periodLinkScopeOnly;
    assert.equal(scopeOnly.requested, "/review/weekly?scope=mind");
    assert.equal(
      scopeOnly.period,
      sealed.period,
      "?scope= alone moved the review page to another period",
    );
    assert.equal(scopeOnly.scope, "mind", "?scope= alone did not select its page");
    assert.equal(scopeOnly.search, "", "?scope= alone left its param on the URL");
    assert.ok(
      scopeOnly.router.after >= scopeOnly.router.before + 2,
      "the scope-only link was never actually put on the URL",
    );

    // ── the artifacts ──────────────────────────────────────────────────────
    assert.equal(report.checks.openedRail.rows.length, RAIL_ROWS.length);
    for (const shot of SHOTS) {
      assert.equal(fs.existsSync(shot), true, `driver captured no screenshot ${shot}`);
      // A picture of nothing is not evidence: the captures are real windows.
      assert.ok(fs.statSync(shot).size > 10_000, `screenshot ${path.basename(shot)} is suspiciously small`);
    }
  });
});
