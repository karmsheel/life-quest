/**
 * Drives the review harness in a real Electron window and turns what the Review
 * page actually renders into `e2e/artifacts/review.json` plus thirteen pictures.
 *
 * Run with the dev server up (`npm run dev`, or the repository's e2e runner):
 *
 *   node e2e/review.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable
 * artifact: same command, same claims. The pictures, all from this same run:
 *
 *   review-document.png   the weekly review as the page opens: one 48rem reading
 *                         column, the Overall tab selected, its page in the box
 *   review-deck.png       the same moment: the deck's parent card — ring, segment
 *                         bar, Locked — with the area cards inside it
 *   review-started.png    after the Finance page started its interview: the
 *                         metric figures the app wrote are in that page's file
 *   review-chat-sidebar.png  the moment the Finance interview starts: the new
 *                         chat is already a row in **Chats**, marked as the open
 *                         chat and as a live turn, while the agent is working
 *   review-calendar.png   the period's calendar open on the month before: the
 *                         grid the operator chooses another week from
 *   review-index-collapsed.png  the period index folded away: the toggle alone,
 *                         the column narrowed, and the document taking the room
 *   review-index-flush.png  a monitor with gutters: the index flush in the
 *                         leading one, the document still centred
 *   review-life-ready.png after the last area was completed: every area card Complete,
 *                         the Progress line says every area is reviewed
 *   review-daily.png      the daily review: one general review, no tabs
 *   review-rules.png      the cadence's rules panel, read and written from the page
 *   review-wide.png       a wide window: the column keeps its measure and centres
 *   review-live-tabs.png  a page the AGENT marked done, on a page already open:
 *                         the card and progress line moved without a navigation
 *   review-daily-complete.png  the daily review the AGENT wrote and completed on
 *                         the open page: the report is in the box, the badge is
 *                         Locked, and the Mark-review-complete button is gone
 *   review-conflict.png   the open page after another writer moved the page under
 *                         it: the conflict banner, the operator's draft still in
 *                         the box, and the companion's paragraph still in the file
 *   review-period-link.png  the earlier, finished week the Analytics period link
 *                         names: its own period heading, the Health tab selected
 *                         in the tab row, and the link's params gone from the URL
 *
 * What this rig claims, and what makes each claim falsifiable:
 *
 *  1. The document is one page at a time: a weekly review draws ONE `.note-live`
 *     for the selected tab, no Edit/Save pair, and a single 48rem column with the
 *     same margin on both sides. A page that draws the whole-file document, a
 *     second column, or a second editor for the tab row fails here.
 *  2. The tabs are the LIVE pages, Overall first: the fixture also has a locked
 *     `spirit` area on disk, so a tab row built from every domain file gains a
 *     tab and changes the progress denominator. Left/Right/Home/End move the
 *     selection and one tab is the tab stop.
 *  3. The tabs' statuses are the notebook's own pages: the fixture opens with one
 *     area Done and one In progress, so the three words and the `n of 5 areas
 *     done` progress must all appear at once.
 *  4. The Overall page is GATED until every live area is Done, and the gate is
 *     lifted by the last completion: Mark life review complete is disabled at
 *     open, the progress line counts the areas left, and it says every area is
 *     reviewed after the last area is done.
 *  5. A tab selects THAT page and the area lens moves with it: pressing Finance
 *     shows the Finance page, binds the lens to Finance, and its Start asks for
 *     scope `financial` with a kickoff that scopes the companion to that one
 *     page (`scope "financial"`, leave every other page alone). The reverse
 *     binding — the lens moving the tab — is checked too.
 *  6. The Overall page is the SUMMARY: its session is asked for scope `overall`
 *     and its kickoff says `whole-life review` across the areas, which is what
 *     the operator asked for when every area is done.
 *  7. Completing the Overall page LOCKS the file: the Locked badge appears, the
 *     authoring controls are gone, every tab still switches for reading, the file
 *     reports locked, and a write attempted through the bridge afterwards is
 *     refused and leaves the body untouched.
 *  8. The daily review is ONE GENERAL REVIEW: no deck and no `review-tab-*`
 *     controls, no scope line, one `Start the interview`, and the session it
 *     starts is scope `overall` with a kickoff that says there are no area
 *     sections. The file it creates has no `###` area headings either.
 *  9. The daily review ignores the title-bar area lens: the rig is on an area
 *     lens (Relationships) when it navigates to Daily, and the daily review still
 *     starts `overall`. Back on the weekly page the lens is still there.
 * 10. There is no second view of the file: no Document/Preview pair, no
 *     `review-mode-*` buttons and no preview surface — the one box holds the
 *     selected page, including the paragraph the operator wrote outside the
 *     skeleton and the area sections the tabs map. The old claims survive the
 *     surface: the page's blocks and the blank line the operator typed, Ctrl+B/U/2/3
 *     on the selection, the figure pass filled once inside its markers in the right
 *     section with the agent down, and the cadence's rules read and written from
 *     the page. The figures are the shipped metric ones: one block per Finance
 *     definition inside `lifequest:metric:*` markers with its window, as-of and
 *     source, the overall page's cross-domain table under `look-back`, and a
 *     second Start replacing the block rather than appending one.
 * 11. No bridge call this rig does not model, and no console error.
 * 12. A started review's chat is in the LEFT SIDEBAR from its first paint, while
 *     the agent is still working. The chat list was read before that session
 *     existed and is not read again until the turn settles, so the row can only
 *     be there if the dock adopted the row main handed back with the id. The
 *     turn is held open for the check — a chat that appears only once the run
 *     ends is the reported bug, not a pass.
 * 13. The header is the Daily Journal's shape, not a second title: the cadence is
 *     the eyebrow, the period is the page's one heading CENTRED over the prose
 *     with the calendar key beside it. The step arrows are gone, so the calendar
 *     and the period index are the navigation: the index lists the reviewed
 *     periods newest-first with the open one first and marked, and the calendar
 *     reaches any period whose window has opened.
 * 14. A page marked done by an AGENT shows on the tab row of the page that is
 *     already open, with no navigation and no remount. The tool call happens in
 *     the main process, so the page can only learn about it from the vault's
 *     data-change announcement; the rig changes the file the way the tool does
 *     and fires that announcement the way main does. The tab must flip, the
 *     progress must count it, the Overall page's gate must lift on the live
 *     marks, and the final lock badge must appear — all while a DOM probe planted
 *     before the announcement survives, which a reload or a page navigation
 *     would destroy. The bridge's own `reviewPageGet` count is what proves the
 *     page re-read the vault instead of being handed the new state.
 * 15. The BOX follows a report the AGENT wrote, and a COMPLETED review keeps no
 *     dead Mark-done button. The companion writes the daily report and marks it
 *     complete with its own tool calls in main; the operator is on the page. The
 *     report must appear in the open box without a navigation (a background read
 *     counted through `reviewPageGet`, and no write back), and when the file locks
 *     the page must drop the Mark-review-complete button, show the Locked badge,
 *     and keep the agent's report in its now read-only box.
 * 16. Every review READ names a period of the cadence it asked for. A cadence
 *     switch is a different page: a Daily date carried into a Weekly read asks
 *     the vault for a review that cannot exist (a Friday weekly, say) and draws
 *     a heading-less skeleton while the real period loads — the transient the
 *     "back on the weekly review" leg used to fail on. The driver checks every
 *     notebook read's cadence/period pair, so the stale-period read is named
 *     even if a sample happens to miss the wrong paint.
 * 17. The Analytics period header's link is a ONE-SHOT deep link:
 *     `/review/weekly?period=<earlier week>&scope=health` applies the period it
 *     names (read off that week's own prose in the box, not just the heading),
 *     selects the Health tab, and strips both params with a replace so no URL
 *     state is left. It holds both when it lands on the already-mounted page and
 *     as a cold mount, which is how the link arrives from Analytics. A period
 *     the cadence does not have, one that has not opened yet, leaves the page
 *     where it was — and `?scope=` on its own still selects its page.
 *
 * NOT covered here: that any of it reaches disk (that is the vault-core half,
 * `tests/review-areas-e2e.test.ts` and `tests/review-snapshot-e2e.test.ts`) and
 * the companion's own transport rules (that is `tests/companion-*`).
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
const url = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/review.html";

/**
 * The default window. With the dock folded, the sheet has just enough room for
 * the pair — a 48rem reading column beside a 17rem checklist — and no more.
 *
 * With the dock OPEN the sheet does not: the dock takes its column before the
 * page sees any width, so the same window is cramped. The layout claims are
 * measured both ways: first with the dock open (the checklist must stack above
 * the page, the document keeping its margins), then folded (the pair must sit
 * side by side at the full measure).
 */
const DEFAULT_SIZE = { width: 1440, height: 900 };
/**
 * A window with more room than the pair needs. 1920px leaves the 1064px pair
 * more than 180px of page on either side, which is the shape the operator asked
 * about: a wide monitor should not stretch the prose, and the pair should read
 * as one centred block rather than as a page with a panel bolted to an edge.
 */
const WIDE_SIZE = { width: 1800, height: 1000 };
/**
 * A monitor wide enough for gutters: the operator's own screen is ~2100 CSS px,
 * and that is the width where the period index can sit IN the leading gutter,
 * flush with the page's edge, with the reading column still centred. Below it
 * there is no gutter to sit in, so the index takes a column beside the column.
 */
const GUTTER_SIZE = { width: 2200, height: 1100 };
/** Narrower than the 48rem page plus the 17rem rail: this sheet must stack. */
const NARROW_SIZE = { width: 900, height: 900 };

const INPUT = ".note-live textarea";

/** The measure the reading column and the inside of the checklist are drawn for. */
const READING_MEASURE = 64 * 16;
/** `--sidebar 16rem`/.review-page columns; the rail's own width sanity bounds. */
const RAIL_MIN_WIDTH = 180;
const RAIL_MAX_WIDTH = 420;
/** The rail's gap to the column (`1.5rem`), with a pixel of paint tolerance. */
const RAIL_GAP_MIN = 16;
/** The index's column: 10.5rem while it is open, one toggle when it is folded. */
const INDEX_GAP_MIN = 16;
/** The mini sidebar's column: `--review-shelf-width` in the review stylesheet. */
const SHELF_WIDTH = 10.5 * 16;
/** The folded column's flap: `width` on `.review-history-rail`. */
const TAB_WIDTH = 1.55 * 16;
const INDEX_WIDTH_MIN = 120;

/** The rail's rows, in order: the life review first, then the live areas. */
const AREA_ROWS = [
  { slug: "health", name: "Health" },
  { slug: "mind", name: "Mind" },
  { slug: "financial", name: "Finance" },
  { slug: "business", name: "Business" },
  { slug: "relationships", name: "Relationships" },
];
const RAIL_ROWS = ["review-tab-overall", ...AREA_ROWS.map((a) => `review-tab-${a.slug}`)];
/**
 * The three figures the app writes into Finance's Look-back at Start, one block
 * per shipped finance metric definition. The marker id is the definition's id.
 */
const FIGURE_MARKERS = [
  "<!-- lifequest:metric:cash-in -->",
  "<!-- lifequest:metric:cash-out -->",
  "<!-- lifequest:metric:net-cash-flow -->",
];
/** The definition labels and printed values the blocks must show. */
const FIGURE_TITLES = [
  "Cash in",
  "Cash out",
  "Net cash flow (transfers included)",
];
const FIGURE_VALUES = ["5,000 (ZAR)", "1,234.56 (ZAR)", "3,765.44 (ZAR)"];
/** The overall page's cross-domain block and its table. */
const OVERALL_OPEN = "<!-- lifequest:metrics:overall -->";
const OVERALL_CLOSE = "<!-- /lifequest:metrics:overall -->";
const OVERALL_HEADERS = ["Area", "Metric", "This period", "Previous period", "Δ"];
/** Any old skill-fence marker: the default no longer carries one. */
const STALE_SNAPSHOT_MARKER = "lifequest:snapshot:";
const LOCKED_ROW = "review-tab-spirit";
const TOTAL_AREAS = AREA_ROWS.length;

/** Read the review page and the box straight off the rendered DOM. */
/**
 * A weekly review's period heading, short enough for one line at the reading
 * measure: `9-15 Nov '26 (W46)`. The start's month (and year) is omitted when
 * the span shares them with the end; a span across a month reads
 * `30 Nov-6 Dec '26`, one across a year `28 Dec '26-3 Jan '27`.
 */
const WEEK_TITLE =
  /^\d{1,2}(?: [A-Z][a-z]{2}(?: '\d{2})?)?-\d{1,2} [A-Z][a-z]{2} '\d{2} \(W\d{1,2}\)$/;

/** The week-first document title inside the box: `W46 Review: 9-15 Nov '26`. */
const DOC_TITLE = /^W\d{1,2} Review: .+/;

const SAMPLE = `(() => {
  const text = (el) => (el && el.textContent ? el.textContent.trim() : null);
  const box = document.querySelector(".note-live");
  const input = box ? box.querySelector("textarea") : null;
  const blocks = box ? Array.from(box.querySelectorAll("[data-note-block]")) : [];
  const parts = blocks.map((el) => {
    const area = el.querySelector("textarea");
    if (area) return area.value;
    if (el.querySelector(".note-live__placeholder")) return "";
    if (el.querySelector(".note-live__blank")) return "";
    return el.textContent || "";
  });
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  const item = (testId) => {
    const el = document.querySelector('[data-testid="' + testId + '"]');
    if (!el) return null;
    // The deck marks its selected review on the CARD (the tile or the parent's
    // row), which is the element the operator reads as selected; the button
    // inside it carries the hit area. Both classes are reported so a claim about
    // "the selected card" holds whichever element owns the flag.
    const card = el.closest(".review-deck__tile, .review-deck__parent");
    return {
      tag: el.tagName.toLowerCase(),
      text: text(el),
      disabled: el.disabled === true,
      ariaCurrent: el.getAttribute("aria-current"),
      className: [el.className, card ? card.className : ""].join(" ").trim(),
    };
  };
  const status = (testId) => text(document.querySelector('[data-testid="' + testId + '"]'));
  const tabButton = (scope) =>
    document.querySelector('[data-testid="review-tab-' + scope + '"]');
  const tabText = (scope) => {
    const el = tabButton(scope);
    if (!el) return null;
    const state = el.getAttribute("data-status");
    return state === "done"
      ? "Done"
      : state === "draft"
        ? "In progress"
        : state === "missing"
          ? "Not started"
          : null;
  };
  const tabsEl = document.querySelector('[data-testid="review-tabs"]');
  const selectedTab = document.querySelector(
    'button[data-testid^="review-tab-"][aria-selected="true"]',
  );
  const doneAreas = ${JSON.stringify(AREA_ROWS.map((a) => a.slug))}.filter((slug) => tabText(slug) === "Done").length;
  const lifeStatus =
    tabText("overall") === "Done"
      ? "Done"
      : doneAreas === ${AREA_ROWS.length}
        ? "In progress"
        : (${AREA_ROWS.length} - doneAreas) + " areas left";
  const railButtons = Array.from(
    document.querySelectorAll('button[data-testid^="review-tab-"]'),
  ).map((el) => el.getAttribute("data-testid"));
  return {
    boxes: document.querySelectorAll(".note-live").length,
    blockCount: blocks.length,
    blanks: box ? box.querySelectorAll(".note-live__blank").length : 0,
    writingLines: box ? box.querySelectorAll("textarea").length : 0,
    editing: Boolean(input),
    inputValue: input ? input.value : null,
    boxMarkdown: parts.join("\\n\\n").trim(),
    boxText: box ? box.textContent || "" : "",
    readOnly: box ? box.getAttribute("data-read-only") === "true" : null,
    strong: box ? box.querySelectorAll("strong").length : 0,
    underlines: box ? box.querySelectorAll("u").length : 0,
    tables: box ? box.querySelectorAll("table").length : 0,
    headers: box
      ? Array.from(box.querySelectorAll("th")).map((th) => (th.textContent || "").trim())
      : [],
    headings: box ? box.querySelectorAll("h1, h2, h3, h4, h5, h6").length : 0,
    title: text(document.querySelector(".review-page__title")),
    // The document's own title, the first heading the box draws from the file.
    docTitle: box ? text(box.querySelector("h1")) : null,
    // The review is a page, not a card: the box keeps square corners.
    editorRadius: (() => {
      const el = document.querySelector(".review-page__editor .note-live");
      return el ? getComputedStyle(el).borderTopLeftRadius : null;
    })(),
    period: text(document.querySelector('[data-testid="review-period"]')),
    eyebrow: text(document.querySelector('[data-testid="wing-eyebrow"]')),
    // The period the page is on, as the page itself records it: the driver can
    // compare it to a computed week start without parsing a display label.
    periodData: (() => {
      const el = document.querySelector('[data-testid="review-period"]');
      return el ? el.dataset.period ?? null : null;
    })(),
    calendar: Boolean(document.querySelector('[data-testid="review-calendar"]')),
    // The period index beside the page: every period this cadence has a review
    // for, newest first, and which of them the page is on. It is the page's
    // navigation now that the stepper arrows are gone, so the rig reads its rows
    // as data rather than counting pixels.
    index: (() => {
      const el = document.querySelector('[data-testid="review-history"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const toggle = document.querySelector('[data-testid="review-history-toggle"]');
      const cap = el.querySelector(".review-history__cap");
      const capRect = cap ? cap.getBoundingClientRect() : null;
      const deckCap = document.querySelector(".review-deck__cap");
      const deckRect = deckCap ? deckCap.getBoundingClientRect() : null;
      const pageEl = document.querySelector(".review-page");
      const pageRect = pageEl ? pageEl.getBoundingClientRect() : null;
      return {
        open: el.dataset.open === "true",
        expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
        left: Math.round(r.left),
        right: Math.round(r.right),
        width: Math.round(r.width),
        top: Math.round(r.top),
        capTop: capRect ? Math.round(capRect.top) : null,
        deckCapTop: deckRect ? Math.round(deckRect.top) : null,
        pageLeft: pageRect ? Math.round(pageRect.left) : null,
        rows: Array.from(
          el.querySelectorAll('[data-testid^="review-history-row-"]'),
        ).map((row) => {
          const rowRect = row.getBoundingClientRect();
          return {
            period: (row.getAttribute("data-testid") || "").replace(
              "review-history-row-",
              "",
            ),
            label: text(row.querySelector(".review-history__label")),
            status: row.getAttribute("data-status"),
            progress: text(row.querySelector(".review-history__progress")),
            current: row.getAttribute("aria-current") === "page",
            tooltip: row.getAttribute("title"),
            top: Math.round(rowRect.top),
            left: Math.round(rowRect.left),
          };
        }),
      };
    })(),
    // The header's shape: the period block (heading + calendar) and the page
    // column it centres over. The step keys that used to flank it are gone.
    headerParts: (() => {
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          left: Math.round(r.left),
          right: Math.round(r.right),
          width: Math.round(r.width),
        };
      };
      return {
        page: box(document.querySelector(".review-page")),
        block: box(document.querySelector(".review-page__period-block")),
        calendar: box(document.querySelector('[data-testid="review-calendar"]')),
      };
    })(),
    notice: text(document.querySelector(".review-page__notice")),
    error: text(document.querySelector(".form-error")),
    status: text(document.querySelector(".review-page__status")),
    lockedBadge: text(document.querySelector(".review-page__lock-badge")),
    actions: Array.from(document.querySelectorAll(".review-page__actions button")).map(
      (b) => (b.textContent || "").trim(),
    ),
    modes: Array.from(document.querySelectorAll(".review-page__modes button")).map(
      (b) => (b.textContent || "").trim(),
    ),
    previewShown: Boolean(document.querySelector('[data-testid="review-preview"]')),
    skillOpen: Boolean(document.querySelector('[data-testid="review-skill-editor"]')),
    skillValue: (() => {
      const el = document.querySelector('[data-testid="review-skill-editor"]');
      if (!el) return null;
      const area = el.querySelector("textarea");
      if (area) return area.value;
      return Array.from(el.querySelectorAll("[data-note-block]"))
        .map((n) => n.textContent || "")
        .join("\\n\\n")
        .trim();
    })(),
    // The new surface: the wrapper, the rail, its rows, the progress and the
    // scope line. Each is read by the testids the UI contract names, so a page
    // that renames or drops one fails the run rather than silently passing.
    layoutPresent: Boolean(document.querySelector('[data-testid="review-layout"]')),
    layoutSingle: (() => {
      const el = document.querySelector('[data-testid="review-layout"]');
      return el
        ? el.className.split(/\\s+/).includes("review-page-layout--single")
        : null;
    })(),
    railPresent: Boolean(tabsEl),
    railLabel: tabsEl ? tabsEl.getAttribute("aria-label") : null,
    // The pages are CARDS in a grid: the parent, then its areas. What must hold
    // is that every card owns its cell — no two overlap — and that the count is
    // one card per review. The rows themselves are the sheet's business.
    tabRow: (() => {
      if (!tabsEl) return null;
      const items = Array.from(tabsEl.querySelectorAll('[role="tab"]'));
      const boxes = items.map((el) => el.getBoundingClientRect());
      const overlaps = boxes.filter((a, i) =>
        boxes.some(
          (b, j) =>
            i !== j &&
            a.left < b.right - 0.5 &&
            b.left < a.right - 0.5 &&
            a.top < b.bottom - 0.5 &&
            b.top < a.bottom - 0.5,
        ),
      ).length;
      return {
        count: items.length,
        rows: new Set(boxes.map((b) => Math.round(b.top))).size,
        overlaps,
        height: Math.round(tabsEl.getBoundingClientRect().height),
      };
    })(),
    progress: text(document.querySelector('[data-testid="review-progress"]')),
    hint: text(document.querySelector('[data-testid="review-progress"]')),
    // The checklist above the tabs: one row per review, each with its own
    // Start review and its status. The Overall row's button is the one the areas
    // gate; its disabled state and tooltip are the visible unlock contract.
    checklist: (() => {
      const el = document.querySelector('[data-testid="review-checklist"]');
      if (!el) return null;
      const startOf = (scope) =>
        document.querySelector('[data-testid="review-checklist-start-' + scope + '"]');
      const statusElOf = (scope) =>
        document.querySelector('[data-testid="review-checklist-status-' + scope + '"]');
      const statusOf = (scope) => text(statusElOf(scope));
      const actionOf = (scope) => text(startOf(scope));
      const actionRect = (scope) => {
        const node = startOf(scope);
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right) };
      };
      const statusRect = (scope) => {
        const node = statusElOf(scope);
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right) };
      };
      const box = el.getBoundingClientRect();
      const page = document.querySelector(".review-page");
      const pageBox = page ? page.getBoundingClientRect() : null;
      return {
        rect: {
          left: Math.round(box.left),
          right: Math.round(box.right),
          width: Math.round(box.width),
        },
        page: pageBox
          ? {
              left: Math.round(pageBox.left),
              right: Math.round(pageBox.right),
              width: Math.round(pageBox.width),
            }
          : null,
        // Buttons only exist on a page that is not complete: a done row has
        // none, a draft row says Continue review, a missing row says Start review.
        rows: Array.from(el.querySelectorAll('[data-testid^="review-checklist-start-"]')).map(
          (row) => row.getAttribute("data-testid"),
        ),
        overallStatus: statusOf("overall"),
        healthStatus: statusOf("health"),
        mindStatus: statusOf("mind"),
        financeStatus: statusOf("financial"),
        businessStatus: statusOf("business"),
        relationshipsStatus: statusOf("relationships"),
        overallAction: actionOf("overall"),
        healthAction: actionOf("health"),
        mindAction: actionOf("mind"),
        financeAction: actionOf("financial"),
        businessAction: actionOf("business"),
        relationshipsAction: actionOf("relationships"),
        financeActionRect: actionRect("financial"),
        financeStatusRect: statusRect("financial"),
        overallDisabled: startOf("overall") ? startOf("overall").disabled === true : null,
        overallTitle: startOf("overall") ? startOf("overall").getAttribute("title") : null,
      };
    })(),
    railButtons,
    tabSelected: selectedTab ? selectedTab.getAttribute("data-scope") : null,
    lifeItem: (() => {
      const el = tabButton("overall");
      if (!el) return null;
      const mark = document.querySelector('[data-testid="review-mark-done"]');
      return {
        tag: "button",
        text: text(el),
        disabled: mark ? mark.disabled === true : true,
        ariaCurrent: el.getAttribute("aria-selected") === "true" ? "true" : null,
        className: el.className,
      };
    })(),
    lifeStatus,
    healthItem: item("review-tab-health"),
    healthStatus: tabText("health"),
    mindItem: item("review-tab-mind"),
    mindStatus: tabText("mind"),
    financeItem: item("review-tab-financial"),
    financeStatus: tabText("financial"),
    businessItem: item("review-tab-business"),
    businessStatus: tabText("business"),
    relationshipsItem: item("review-tab-relationships"),
    relationshipsStatus: tabText("relationships"),
    // The reviewing line above the box is gone: the page has no chrome above
    // the prose, and the autosave line sits under the box instead.
    scopeLine: text(document.querySelector('[data-testid="review-scope"]')),
    scopeName: text(document.querySelector('[data-testid="review-scope-name"]')),
    scopeWholeLifeLink: Boolean(document.querySelector('[data-testid="review-scope-life"]')),
    statusRect: rect(document.querySelector('[data-testid="review-status"]')),
    markDoneLabel: (() => {
      const el = document.querySelector('[data-testid="review-mark-done"]');
      return el ? text(el) : null;
    })(),
    markDoneDisabled: (() => {
      const el = document.querySelector('[data-testid="review-mark-done"]');
      return el ? el.disabled === true : null;
    })(),
    startLabel: (() => {
      const el = document.querySelector('[data-testid="review-start"]');
      return el ? text(el) : null;
    })(),
    unlockPresent: Boolean(document.querySelector('[data-testid="review-unlock"]')),
    emptyPresent: Boolean(document.querySelector('[data-testid="review-empty"]')),
    openDocument: (() => {
      const el = document.querySelector('[data-testid="review-open-document"]');
      return el
        ? {
            disabled: el.disabled === true,
            title: el.getAttribute("title"),
          }
        : null;
    })(),
    workspaceProgress: text(
      document.querySelector('[data-testid="review-workspace-progress"]'),
    ),
    rulesButton: Boolean(document.querySelector('[data-testid="review-rules-button"]')),
    analyticsLink: Boolean(document.querySelector('[data-testid="review-analytics-link"]')),
    placeholder: text(document.querySelector('[data-testid="review-placeholder"]')),
    // Where the deck sits against the document it maps. Narrow: directly above
    // it, one column gap away. Wide: beside it, one column gap to its left. A
    // page with no deck (Daily) has nothing to seat.
    tabSeat: (() => {
      const deck = document.querySelector('[data-testid="review-checklist"]');
      const sheet =
        document.querySelector('[data-testid="review-sheet"]') ??
        document.querySelector('[data-testid="review-placeholder"]') ??
        document.querySelector('[data-testid="review-editor"]');
      if (!deck || !sheet) return null;
      const deckBox = deck.getBoundingClientRect();
      const sheetBox = sheet.getBoundingClientRect();
      return {
        gap: Math.round((sheetBox.top - (deckBox.top + deckBox.height)) * 100) / 100,
        beside: Math.round((sheetBox.left - (deckBox.left + deckBox.width)) * 100) / 100,
        overlap:
          deckBox.left < sheetBox.right - 1 &&
          sheetBox.left < deckBox.right - 1 &&
          deckBox.top < sheetBox.bottom - 1 &&
          sheetBox.top < deckBox.bottom - 1,
      };
    })(),
    // How the page is standing, read off the boxes rather than computed styles:
    // the sheet's own content box, the reading column, the checklist beside it,
    // and the parts of the page that must ride the column. The centre is solved
    // from the content box's client width so a vertical scrollbar does not read
    // as an off-centre page.
    layout: (() => {
      const content = document.querySelector(".shell__content");
      const shell = document.querySelector(".shell");
      const layoutEl = document.querySelector('[data-testid="review-layout"]');
      const page = document.querySelector(".review-page");
      const rail = document.querySelector(".review-deck");
      return {
        shellClass: shell ? shell.className : null,
        content: content
          ? {
              ...rect(content),
              clientWidth: content.clientWidth,
              centerX: content.getBoundingClientRect().left + content.clientWidth / 2,
            }
          : null,
        layout: rect(layoutEl),
        // The rail's landmarks: the index's mini sidebar hangs between the wing
        // switcher's top and the divider above the Log, so where it sits is a
        // claim about the rail and not about the page's own grid.
        wings: rect(document.querySelector(".nav-rail__wings")),
        railDivider: (() => {
          const divs = document.querySelectorAll(
            ".nav-rail__section--bottom .nav-rail__divider",
          );
          return rect(divs[divs.length - 1]);
        })(),
        sidebarTab: rect(document.querySelector('[data-testid="review-history-tab"]')),
        // The inner grid's own computed shape: the tracks the layout solved to,
        // so a claim about where the index and the column sit can be read
        // against what the stylesheet actually produced.
        inner: (() => {
          const el = document.querySelector(".review-page-layout__inner");
          if (!el) return null;
          const style = getComputedStyle(el);
          return {
            ...rect(el),
            gridTemplateColumns: style.gridTemplateColumns,
            gridTemplateAreas: style.gridTemplateAreas,
            justifyContent: style.justifyContent,
            columnGap: style.columnGap,
            paddingLeft: style.paddingLeft,
            paddingRight: style.paddingRight,
          };
        })(),
        // The layout grid's side padding: the header, the reading column and the
        // rail are centred inside it, the same band on both sides.
        layoutPadding: (() => {
          const el =
            document.querySelector(".review-page-layout__inner") ?? layoutEl;
          if (!el) return null;
          const style = getComputedStyle(el);
          return {
            left: Math.round(parseFloat(style.paddingLeft) || 0),
            right: Math.round(parseFloat(style.paddingRight) || 0),
          };
        })(),
        page: rect(page),
        sheet: rect(document.querySelector(".review-sheet")),
        reviewLayout: layoutEl ? layoutEl.getAttribute("data-review-layout") : null,
        // The period index beside the page: its own column, in the page's row.
        index: rect(document.querySelector('[data-testid="review-history"]')),
        // The document's own column and the deck: wide draws them side by side,
        // narrow stacks them. Both are read as boxes, never as styles.
        work: rect(document.querySelector(".review-page__work")),
        deck: rect(document.querySelector(".review-deck")),
        pageMaxWidth: page ? getComputedStyle(page).maxWidth : null,
        rail: rect(rail),
        railPosition: rail ? getComputedStyle(rail).position : null,
        tabs: rect(tabsEl),
        tabsStyle: (() => {
          if (!tabsEl) return null;
          const style = getComputedStyle(tabsEl);
          return {
            borderBottomWidth: style.borderBottomWidth,
            borderBottomStyle: style.borderBottomStyle,
            paddingBottom: style.paddingBottom,
          };
        })(),
        progressLine: rect(document.querySelector('[data-testid="review-progress"]')),
        header: rect(document.querySelector(".review-page__header")),
        editor: rect(document.querySelector(".review-page__editor")),
        status: rect(document.querySelector('[data-testid="review-status"]')),
        pageActions: rect(document.querySelector(".review-page__actions")),
        notes: rect(document.querySelector(".review-notes")),
      };
    })(),
  };
})()`;

const errors = [];
/**
 * Everything sampled so far. Module-level rather than local to `main`, so a run
 * that throws part way still writes what it had already seen: a report with only
 * a message is a report nobody can diagnose from.
 */
const checks = {};
const failure = (message) => {
  errors.push(message);
  return message;
};

function waitFor(win, expression, label, timeoutMs = 10_000) {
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
        // Say what it last read: a bare timeout in a rig this size is a puzzle.
        reject(new Error(`timed out waiting for ${label} (last value: ${JSON.stringify(value)})`));
        return;
      }
      setTimeout(poll, 50);
    };
    void poll();
  });
}

function sample(win) {
  return win.webContents.executeJavaScript(SAMPLE);
}

/** The review body as the file holds it, off the stub that stands in for disk. */
function fileBody(win) {
  return win.webContents.executeJavaScript("window.reviewRigBody()");
}

/** The loaded review file's scope states, so rail text can be cross-checked. */
function fileScopes(win) {
  return win.webContents.executeJavaScript("window.reviewRigScopes()");
}

/** Whether the loaded review file is locked. */
function fileLocked(win) {
  return win.webContents.executeJavaScript("window.reviewRigLocked()");
}

/**
 * How many times the page has READ a review through the bridge.
 *
 * The live leg's evidence that a changed checklist came from a re-read of the
 * vault and not from state handed to the page: the count has to move across the
 * agent's mark.
 */
async function reviewGetCount(win) {
  const calls = await setHarness(win, "window.reviewRigCalls");
  return calls.filter((call) => String(call).startsWith("reviewPageGet:")).length;
}

/** The status text of one rail row, or null when the row is not drawn. */
function railStatus(win, slug) {
  return win.webContents.executeJavaScript(
    `(() => {
      const el = document.querySelector('[data-testid="review-tab-${slug}"]');
      if (!el) return null;
      const state = el.getAttribute("data-status");
      return state === "done" ? "Done" : state === "draft" ? "In progress" : state === "missing" ? "Not started" : null;
    })()`,
  );
}

/** Wait for one rail row to read a given status. */
function waitForRailStatus(win, slug, expected, timeoutMs = 10_000) {
  return waitFor(
    win,
    `(() => {
      const el = document.querySelector('[data-testid="review-tab-${slug}"]');
      if (!el) return false;
      const state = el.getAttribute("data-status");
      const text = state === "done" ? "Done" : state === "draft" ? "In progress" : state === "missing" ? "Not started" : null;
      return text === ${JSON.stringify(expected)};
    })()`,
    `${slug} to read "${expected}"`,
    timeoutMs,
  );
}

/** Wait for the chat dock to have received N kickoff turns. */
function waitForDockKickoffs(win, expected, timeoutMs = 8_000) {
  return waitFor(
    win,
    `(window.reviewRigKickoffs ?? []).length === ${expected}`,
    `the dock to receive ${expected} kickoff turn(s)`,
    timeoutMs,
  );
}

/**
 * The rail's Chats list as the operator sees it: one row per chat, the label it
 * wears, and whether the row is the open chat and has a live turn.
 */
function chatSidebar(win) {
  return win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll(".chats-rail__row"));
    return {
      present: Boolean(document.querySelector(".chats-rail")),
      rows: rows.map((row) => ({
        label: (row.querySelector(".chats-rail__label")?.textContent || "").trim(),
        active: row.hasAttribute("data-active"),
        live: row.hasAttribute("data-live"),
      })),
    };
  })()`);
}

/** The period the page records on its headline (`data-period`), e.g. 2026-11-09. */
function pagePeriod(win) {
  return win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="review-period"]')?.dataset.period ?? null`,
  );
}

/**
 * The index row one period older than the page is on.
 *
 * The stepper arrows are gone, so a leg that wants an earlier week presses the
 * row after the current one in the index. `steps` walks further back through the
 * list, one row at a time.
 */
function olderIndexPeriod(win, steps = 1) {
  return win.webContents.executeJavaScript(`(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid^="review-history-row-"]'));
    const current = rows.findIndex((row) => row.getAttribute("aria-current") === "page");
    if (current < 0) return null;
    const next = rows[current + ${Number(steps)}];
    return next
      ? (next.getAttribute("data-testid") || "").replace("review-history-row-", "")
      : null;
  })()`);
}

/** The Monday-first week start of an ISO day, the way the page computes it. */
function weekStartOnOrBefore(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  const dayOfWeek = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
  return date.toISOString().slice(0, 10);
}

/** A weekly period `weeks` from a week start: the page's own period keys. */
function shiftWeeks(iso, weeks) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return date.toISOString().slice(0, 10);
}

/**
 * Whether that period is one the cadence can own.
 *
 * A review page is one cadence, and a period key is the cadence's own fold of a
 * date: a weekly period is a week start, a monthly one is `YYYY-MM`, and so on.
 * Asking for `weekly/2026-11-20` (a Friday) means the page carried another
 * cadence's period across a route change — the transient that used to draw a
 * heading-less skeleton on the way back from Daily.
 */
function periodBelongsToCadence(cadence, period) {
  if (cadence === "daily") return /^\d{4}-\d{2}-\d{2}$/.test(period);
  if (cadence === "weekly") {
    return /^\d{4}-\d{2}-\d{2}$/.test(period) && weekStartOnOrBefore(period) === period;
  }
  if (cadence === "monthly") return /^\d{4}-\d{2}$/.test(period);
  if (cadence === "quarterly") return /^\d{4}-Q[1-4]$/.test(period);
  if (cadence === "yearly") return /^\d{4}$/.test(period);
  return false;
}

/** Open a paragraph the way a person does — a click on the prose. */
async function openBlock(win, index) {
  await win.webContents.executeJavaScript(`(() => {
    const block = document.querySelectorAll(".note-live [data-note-block]")[${index}];
    if (!block) return false;
    block.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
    );
    return true;
  })()`);
  try {
    await waitFor(win, `Boolean(document.querySelector('${INPUT}'))`, `paragraph ${index} to open`);
  } catch (error) {
    // A paragraph that will not open is diagnosed by what the box was holding:
    // the block count, which one was aimed at, and whether the page locked it.
    const state = await win.webContents.executeJavaScript(`(() => {
      const box = document.querySelector(".note-live");
      return {
        boxes: document.querySelectorAll(".note-live").length,
        blocks: box ? box.querySelectorAll("[data-note-block]").length : 0,
        readOnly: box ? box.getAttribute("data-read-only") : null,
        aimed: document.querySelectorAll(".note-live [data-note-block]")[${index}]
          ? (document.querySelectorAll(".note-live [data-note-block]")[${index}].textContent || "").slice(0, 60)
          : null,
        writingLines: box ? box.querySelectorAll("textarea").length : 0,
      };
    })()`);
    throw new Error(`${error instanceof Error ? error.message : String(error)} — ${JSON.stringify(state)}`);
  }
}

/** Replace the open writing line's text the way typing would. */
function type(win, value) {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.value;
  })()`);
}

/** Select a run of characters in the open writing line. */
function select(win, start, end) {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return null;
    el.focus();
    el.setSelectionRange(${start}, ${end});
    return [el.selectionStart, el.selectionEnd];
  })()`);
}

/**
 * Press a formatting key on the open writing line.
 *
 * The page's handler is a React `onKeyDown`, which is a listener on the root
 * container: a real `keydown` dispatched on the textarea bubbles to it, which is
 * what makes this the same path an operator's keystroke takes.
 */
function pressKey(win, key, modifiers = {}) {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return null;
    el.focus();
    const event = new KeyboardEvent("keydown", {
      key: ${JSON.stringify(key)},
      bubbles: true,
      cancelable: true,
      ctrlKey: ${modifiers.ctrl ? "true" : "false"},
      metaKey: false,
      altKey: false,
      shiftKey: false,
    });
    el.dispatchEvent(event);
    return { value: el.value, start: el.selectionStart, end: el.selectionEnd, prevented: event.defaultPrevented };
  })()`);
}

/** Leave the writing line the way clicking away would: the paragraph renders. */
async function leaveTheLine(win) {
  await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return;
    el.blur();
    // This window is shown without taking focus, so Chromium suppresses the
    // blur/focusout a real click-away delivers. The page is wired to the event,
    // so the event is what this dispatches — the same one, on the same node.
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  })()`);
  await waitFor(win, `!document.querySelector('${INPUT}')`, "the writing line to close");
}

function click(win, selector) {
  return win.webContents.executeJavaScript(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`,
  );
}

function setHarness(win, expression) {
  return win.webContents.executeJavaScript(expression);
}

/**
 * A real chord through the window's input pipeline.
 *
 * The page's size answers to `Ctrl` `+` / `-` / `0` as well as to the picker's
 * stepper, and the chord is the same setting: it is driven here because a key
 * needs no hit test, so the leg measures the zoom rather than the popover's
 * layering.
 */
async function pressChord(win, keyCode, modifiers = []) {
  await win.webContents.executeJavaScript(
    `(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); return true; })()`,
  );
  // The keys follow the surface the pointer last touched, so the pointer is put
  // on the page first: a pointer parked in the dock would resize the dock.
  win.webContents.sendInputEvent({ type: "mouseMove", x: 900, y: 700 });
  await frames(win);
  win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
  await frames(win);
  win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
  await frames(win);
}

/** The page's own size and the picker's readout, as the window holds them. */
function pageZoomState(win) {
  return win.webContents.executeJavaScript(`(() => {
    const page = document.querySelector(".shell__page");
    const readout = document.querySelector('[data-testid="layouts-zoom-value"]');
    return {
      pageZoom: page ? getComputedStyle(page).zoom : null,
      readout: readout ? (readout.textContent || "").trim() : null,
    };
  })()`);
}

function frames(win) {
  return win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
}

async function shot(win, name) {
  await frames(win);
  // A fresh checkout has no artifacts directory: it is gitignored, so the first
  // run in a worktree is the one that has to make it.
  fs.mkdirSync(artifactsDir, { recursive: true });
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(artifactsDir, name), image.toPNG());
}

/** How many times a literal appears — the count, not a boolean. */
function occurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

/**
 * The page's corner mark and the column it hangs over, as boxes: the eyebrow,
 * the sheet's own box, the past-reviews column (or its flap when it is folded),
 * the wing switcher the column is hung from, and the type sizes of the column's
 * cap and rows. Read as boxes because every claim here is about where things
 * sit, and a box is the only thing that reports rendered pixels — the stylesheet
 * would say the same thing at 100% and at 150%.
 */
function cornerReport(win) {
  return win.webContents.executeJavaScript(`(() => {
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
    const size = (el) => {
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        fontSize: Math.round(parseFloat(style.fontSize) * 100) / 100,
        lineHeight: Math.round(parseFloat(style.lineHeight) * 100) / 100,
        zoom: style.zoom,
      };
    };
    const title = document.querySelector(".review-history__title");
    const pageWrap = document.querySelector(".shell__page");
    return {
      eyebrow: box(document.querySelector('[data-testid="wing-eyebrow"]')),
      inner: box(document.querySelector(".review-page-layout__inner")),
      index: box(document.querySelector('[data-testid="review-history"]')),
      title: box(document.querySelector(".review-page__title")),
      tab: box(document.querySelector('[data-testid="review-history-tab"]')),
      wings: box(document.querySelector(".nav-rail__wings")),
      indexTitle: title ? (title.textContent || "").trim() : null,
      // A cap whose name does not fit ellipsises: the column would be narrower
      // than its own content, which is the one thing the narrowing must not do.
      indexClipped: title ? title.scrollWidth > title.clientWidth + 1 : null,
      capSize: size(title),
      rowSize: size(document.querySelector(".review-history__row")),
      pageZoom: pageWrap ? getComputedStyle(pageWrap).zoom : null,
    };
  })()`);
}

/**
 * The numbers the layout claims are made of, read off the boxes rather than the
 * stylesheet: the sheet's content box, the reading column, the checklist beside
 * it, and the gap between the two.
 */
function layoutReport(layout) {
  const page = layout?.page ?? null;
  const rail = layout?.rail ?? null;
  const content = layout?.content ?? null;
  const pageRight = page ? page.left + page.width : null;
  const railRight = rail ? rail.left + rail.width : null;
  return {
    shellClass: layout?.shellClass ?? null,
    contentLeft: content ? content.left : null,
    contentRight: content ? content.left + content.clientWidth : null,
    contentClientWidth: content ? content.clientWidth : null,
    contentCentre: content ? content.centerX : null,
    layoutLeft: layout?.layout?.left ?? null,
    layoutWidth: layout?.layout?.width ?? null,
    layoutPadLeft: layout?.layoutPadding?.left ?? null,
    layoutPadRight: layout?.layoutPadding?.right ?? null,
    innerLeft:
      layout?.layout && layout?.layoutPadding
        ? layout.layout.left + layout.layoutPadding.left
        : null,
    innerRight:
      layout?.layout && layout?.layoutPadding
        ? layout.layout.left + layout.layout.width - layout.layoutPadding.right
        : null,
    innerCentre:
      layout?.layout && layout?.layoutPadding
        ? layout.layout.left +
          layout.layoutPadding.left +
          (layout.layout.width - layout.layoutPadding.left - layout.layoutPadding.right) / 2
        : null,
    pageLeft: page ? page.left : null,
    pageRight,
    pageWidth: page ? page.width : null,
    pageTop: page ? page.top : null,
    pageMaxWidth: layout?.pageMaxWidth ?? null,
    reviewLayout: layout?.reviewLayout ?? null,
    sheetLeft: layout?.sheet ? layout.sheet.left : null,
    sheetRight: layout?.sheet ? layout.sheet.left + layout.sheet.width : null,
    sheetTop: layout?.sheet ? layout.sheet.top : null,
    sheetWidth: layout?.sheet ? layout.sheet.width : null,
    sheetLeftEdge: layout?.sheet ? layout.sheet.left : null,
    workLeft: layout?.work ? layout.work.left : null,
    workRight: layout?.work ? layout.work.left + layout.work.width : null,
    workWidth: layout?.work ? layout.work.width : null,
    deckLeft: layout?.deck ? layout.deck.left : null,
    deckRight: layout?.deck ? layout.deck.left + layout.deck.width : null,
    deckWidth: layout?.deck ? layout.deck.width : null,
    // The period index beside the page, and the gap between the two.
    indexLeft: layout?.index ? layout.index.left : null,
    indexRight: layout?.index ? layout.index.left + layout.index.width : null,
    indexTop: layout?.index ? layout.index.top : null,
    indexHeight: layout?.index ? layout.index.height : null,
    indexWidth: layout?.index ? layout.index.width : null,
    indexGap:
      layout?.index && page ? page.left - (layout.index.left + layout.index.width) : null,
    railLeft: rail ? rail.left : null,
    railRight,
    railWidth: rail ? rail.width : null,
    railTop: rail ? rail.top : null,
    railBottom: rail ? rail.top + rail.height : null,
    railPosition: layout?.railPosition ?? null,
    gap: page && rail ? rail.left - pageRight : null,
    groupCentre: page && rail ? (page.left + railRight) / 2 : null,
    // The room either side of the pair, measured from the page's padded inner box.
    gapBefore:
      page && layout?.layout && layout?.layoutPadding
        ? page.left - (layout.layout.left + layout.layoutPadding.left)
        : null,
    gapAfter:
      rail && layout?.layout && layout?.layoutPadding
        ? layout.layout.left +
          layout.layout.width -
          layout.layoutPadding.right -
          railRight
        : null,
    headerLeft: layout?.header?.left ?? null,
    editorLeft: layout?.editor?.left ?? null,
    statusTop: layout?.status?.top ?? null,
    statusRight: layout?.status ? layout.status.left + layout.status.width : null,
    editorBottom: layout?.editor ? layout.editor.top + layout.editor.height : null,
    actionsLeft: layout?.pageActions?.left ?? null,
    notesLeft: layout?.notes?.left ?? null,
  };
}

/**
 * Claim the two-column reading page: the column keeps its 64rem measure where the
 * sheet has room for it, the checklist is a real column to its right with the
 * stylesheet's gap, and the pair is centred together inside the page's own side
 * padding — not the page centred with the rail hung off one edge, and not the
 * pair run out to the sheet's edges.
 *
 * The page's side padding is symmetric so the document and the pair it makes with
 * the checklist keep the same margin on both sides. `spareFloor` is the empty
 * page the claim demands on each side of the pair; it is only meaningful when
 * the sheet is wider than the pair needs.
 */
function assertTwoColumn(layout, when, { spareFloor = 0 } = {}) {
  const report = layoutReport(layout);
  if (report.pageLeft === null || report.pageWidth === null || report.pageTop === null) {
    failure(`${when}: the reading column's own layout box could not be read`);
    return report;
  }
  if (report.railLeft === null || report.railWidth === null) {
    failure(`${when}: the Review checklist rail was not drawn`);
    return report;
  }
  if (report.contentCentre === null || report.contentLeft === null) {
    failure(`${when}: the sheet's content box could not be read`);
    return report;
  }
  // The page's own side padding: it must exist, and it must be the same on both
  // sides — the document is centred, not pulled off its centre by the rail.
  if (report.layoutPadLeft === null || report.layoutPadRight === null) {
    failure(`${when}: the page's side padding could not be read`);
    return report;
  }
  if (!(report.layoutPadLeft >= 8)) {
    failure(`${when}: the page has only ${report.layoutPadLeft}px of leading padding`);
  }
  if (!(report.layoutPadRight >= 8)) {
    failure(`${when}: the page has only ${report.layoutPadRight}px of trailing padding`);
  }
  if (Math.abs(report.layoutPadRight - report.layoutPadLeft) > 2) {
    failure(
      `${when}: the page's side padding is lopsided — ${report.layoutPadLeft}px leading, ${report.layoutPadRight}px trailing`,
    );
  }
  // The measure: the column never grows past 64rem.
  if (report.pageWidth > READING_MEASURE + 1) {
    failure(
      `${when}: the reading column is ${report.pageWidth}px wide, past its ${READING_MEASURE}px measure`,
    );
  }
  // Where the sheet has room, the column is exactly its measure: a column that
  // also narrows here is the layout this claim exists to keep out.
  if (spareFloor > 0 && report.pageWidth < READING_MEASURE - 1) {
    failure(
      `${when}: the reading column narrowed to ${report.pageWidth}px although the sheet had room for its ${READING_MEASURE}px measure`,
    );
  }
  if (report.railWidth < RAIL_MIN_WIDTH || report.railWidth > RAIL_MAX_WIDTH) {
    failure(
      `${when}: the checklist is ${report.railWidth}px wide — not the ~17rem column the page is drawn for`,
    );
  }
  // The rail is to the RIGHT of the column, with the stylesheet's own gap. A
  // stack under a wide window, or an overlap, fails both halves of this.
  if (report.railLeft < (report.pageRight ?? Infinity) + RAIL_GAP_MIN) {
    failure(
      `${when}: the checklist starts at ${report.railLeft}, not to the right of the column's ${report.pageRight} with a gap (gap ${report.gap}px)`,
    );
  }
  // Two shapes are legitimate on a wide sheet, and both keep the block on the
  // sheet's centre line rather than hung off an edge:
  //   · gutters wide enough for it — the index IS the leading gutter, flush with
  //     the page's edge, and the reading column is centred between them;
  //   · no gutter — the index takes a column beside the column and the two are
  //     centred together.
  // What must never happen is an index floating somewhere in between.
  if (report.indexLeft === null || report.innerLeft === null) {
    failure(`${when}: the period index beside the page could not be measured`);
  } else {
    const flush = report.indexLeft - report.innerLeft;
    if (flush < -1) {
      failure(`${when}: the index starts ${flush}px before the page's leading edge`);
    }
    const pageCentre =
      report.pageLeft !== null && report.pageRight !== null
        ? (report.pageLeft + report.pageRight) / 2
        : null;
    const pairCentre =
      report.pageRight !== null ? (report.indexLeft + report.pageRight) / 2 : null;
    const centre = flush <= 2 ? pageCentre : pairCentre;
    const offBy =
      centre === null || report.innerCentre === null ? null : centre - report.innerCentre;
    const what = flush <= 2 ? "reading column" : "index+column block";
    if (offBy === null || Math.abs(offBy) > 2) {
      failure(`${when}: the ${what}'s centre is ${centre}, ${offBy}px from the sheet's padded centre`);
    }
  }
  // The index ends before the column starts, with the stylesheet's own gap.
  if (report.indexGap !== null && report.indexGap < INDEX_GAP_MIN) {
    failure(
      `${when}: the index ends ${report.indexGap}px from the column — it is not a column of its own`,
    );
  }
  // Every part of the document rides the square sheet's reading column: the
  // editor, the actions and the notes share the sheet's leading edge. The
  // workspace header is a full-width bar in split-ledger, so only the focused
  // ribbon's centred header is expected to share the column's edge.
  const columnLeft = report.sheetLeft ?? report.pageLeft;
  for (const [part, left] of [
    ...(report.reviewLayout === "focused-ribbon"
      ? [["header", report.headerLeft]]
      : []),
    ["editor", report.editorLeft],
    ["actions", report.actionsLeft],
    ["daily notes", report.notesLeft],
  ]) {
    if (left === null) continue;
    if (Math.abs(left - columnLeft) > 1) {
      failure(
        `${when}: the ${part} starts at ${left}, ${left - columnLeft}px off the column's ${columnLeft}`,
      );
    }
  }
  // The index is the block's leading edge, and it is flush with the sheet's
  // padding; what is left over is the trailing gutter.
  const before =
    report.indexLeft !== null && report.innerLeft !== null
      ? report.indexLeft - report.innerLeft
      : (report.gapBefore ?? 0);
  const after = report.gapAfter ?? 0;
  checks[`${when}:gaps`] = { before, after };
  // The numbers the block's centring is solved from, kept in the report: a
  // failure here that names only two of them is a failure nobody can diagnose.
  checks[`${when}:block`] = {
    innerLeft: report.innerLeft,
    innerRight: report.innerRight,
    indexLeft: report.indexLeft,
    indexRight: report.indexRight,
    pageLeft: report.pageLeft,
    pageRight: report.pageRight,
    railLeft: report.railLeft,
    railRight: report.railRight,
    layoutLeft: report.layoutLeft,
    layoutWidth: report.layoutWidth,
    padLeft: report.layoutPadLeft,
    padRight: report.layoutPadRight,
    pageWidth: report.pageWidth,
    indexWidth: report.indexWidth,
    indexGap: report.indexGap,
    inner: layout?.inner ?? null,
  };
  if (spareFloor > 0) {
    if (before > 2) {
      failure(`${when}: the index is ${before}px in from the page's edge, not flush`);
    }
    if (!(after > spareFloor)) {
      failure(
        `${when}: the window's spare room did not stay as a trailing gutter (${after}px after the column)`,
      );
    }
  }
  return report;
}

/**
 * Claim the cramped sheet: there is no room for the 17rem rail beside the 48rem
 * page, so the checklist stacks ABOVE the reading column, spans the same column,
 * and the two do not overlap. The document is not narrowed to make room for the
 * rail: it takes the measure's full width when the sheet has it and the sheet's
 * width when it does not, with the same margin on both sides.
 */
/**
 * Claim the page is the one centred reading column it now is, with the past
 * reviews hanging off the rail beside it.
 *
 * The index is the page's mini sidebar — the same arrangement the Ideal State
 * library wears — so what must hold on any sheet is: the reading column never
 * exceeds its measure, it is centred in the room the sidebar leaves, and the
 * sidebar either IS a column against the rail (flush with the sheet's leading
 * edge, ending before the column starts) or, on a sheet too narrow for both, a
 * card above the column and no wider than it.
 */
function assertColumn(layout, when) {
  const report = layoutReport(layout);
  if (report.pageLeft === null || report.pageWidth === null || report.pageTop === null) {
    failure(`${when}: the reading column's own layout box could not be read`);
    return report;
  }
  if (report.contentCentre === null || report.contentLeft === null) {
    failure(`${when}: the sheet's content box could not be read`);
    return report;
  }
  if (report.layoutPadLeft === null || report.layoutPadRight === null) {
    failure(`${when}: the page's side padding could not be read`);
    return report;
  }
  if (report.pageWidth > READING_MEASURE + 1) {
    failure(
      `${when}: the reading column is ${report.pageWidth}px wide, past its ${READING_MEASURE}px measure`,
    );
  }
  if (report.indexWidth === null) {
    failure(`${when}: the period index beside the page could not be measured`);
    return report;
  }
  // The sidebar is a column while the sheet can hold it and its prose: it starts
  // on the sheet's leading edge and ends before the column begins.
  const stacked =
    report.indexTop !== null &&
    report.indexHeight !== null &&
    report.indexTop + report.indexHeight <= report.pageTop + 1;
  const innerWidth =
    report.innerLeft !== null && report.innerRight !== null
      ? report.innerRight - report.innerLeft
      : null;
  if (!stacked) {
    if (
      report.indexLeft !== null &&
      report.contentLeft !== null &&
      Math.abs(report.indexLeft - report.contentLeft) > 2
    ) {
      failure(
        `${when}: the index starts at ${report.indexLeft}, not on the sheet's leading edge ${report.contentLeft}`,
      );
    }
    if (Math.abs(report.indexWidth - SHELF_WIDTH) > 2) {
      failure(
        `${when}: the index's sidebar is ${report.indexWidth}px wide, not the ${SHELF_WIDTH}px column it is drawn as`,
      );
    }
  } else if (innerWidth !== null && innerWidth > 0) {
    if (
      report.indexWidth !== null &&
      report.indexWidth > Math.max(report.sheetWidth ?? report.pageWidth ?? 0, innerWidth) + 1
    ) {
      failure(
        `${when}: the stacked index is ${report.indexWidth}px wide inside a ${innerWidth}px column — it overflows the page`,
      );
    }
  }
  // The column is centred in the room the sidebar leaves, not in the whole sheet:
  // the two gutters either side of it are the same width.
  if (report.pageLeft !== null && report.pageRight !== null && report.innerLeft !== null && report.innerRight !== null) {
    const before = report.pageLeft - report.innerLeft;
    const after = report.innerRight - report.pageRight;
    if (Math.abs(before - after) > 2) {
      failure(
        `${when}: the reading column is off centre in its room — ${Math.round(before)}px before it, ${Math.round(after)}px after it`,
      );
    }
  }
  // Every part of the document rides the square sheet's reading column: the
  // editor, the actions and the notes share the sheet's leading edge. The
  // workspace header is a full-width bar in split-ledger, so only the focused
  // ribbon's centred header is expected to share the column's edge.
  const columnLeft = report.sheetLeft ?? report.pageLeft;
  for (const [part, left] of [
    ...(report.reviewLayout === "focused-ribbon"
      ? [["header", report.headerLeft]]
      : []),
    ["editor", report.editorLeft],
    ["actions", report.actionsLeft],
    ["daily notes", report.notesLeft],
  ]) {
    if (left === null) continue;
    if (Math.abs(left - columnLeft) > 1) {
      failure(
        `${when}: the ${part} starts at ${left}, ${left - columnLeft}px off the column's ${columnLeft}`,
      );
    }
  }
  // The numbers the layout claims are made of, kept in the report: a failure that
  // names only two of them is a failure nobody can diagnose.
  checks[`${when}:block`] = {
    innerLeft: report.innerLeft,
    innerRight: report.innerRight,
    indexLeft: report.indexLeft,
    indexRight: report.indexRight,
    pageLeft: report.pageLeft,
    pageRight: report.pageRight,
    layoutLeft: report.layoutLeft,
    layoutWidth: report.layoutWidth,
    padLeft: report.layoutPadLeft,
    padRight: report.layoutPadRight,
    pageWidth: report.pageWidth,
    indexWidth: report.indexWidth,
    stacked,
    inner: layout?.inner ?? null,
  };
  return report;
}

/**
 * Claim the wide arrangement: the deck is a rail to the RIGHT of the document,
 * the document keeps a reading measure, and the pair is centred in the sheet.
 *
 * This is the same deck the narrow page stacks above the document — only the
 * container query's verdict differs, so a wide sheet that still stacks, or a
 * rail that sits on top of the prose, is the defect this claim keeps out.
 */
function assertDeckRail(layout, when) {
  const work = layout?.work ?? null;
  const deck = layout?.deck ?? null;
  const page = layout?.page ?? null;
  if (!work || !deck || !page) {
    failure(`${when}: the document column, ledger or page could not be read`);
    return null;
  }
  if (work.width > 56 * 16 + 1) {
    failure(
      `${when}: the main pane is ${work.width}px wide, past its 56rem measure`,
    );
  }
  if (deck.width < 280 || deck.width > 296) {
    failure(`${when}: the ledger is ${deck.width}px wide — not the 18rem pane it is drawn for`);
  }
  const pageRight = page.left + page.width;
  if (Math.abs(deck.left + deck.width - pageRight) > 2) {
    failure(`${when}: the ledger ends at ${deck.left + deck.width}, not pinned to the page's right edge ${pageRight}`);
  }
  // The sheet centres in the main pane, leaving the same quiet mat either side.
  const before = work.left - page.left;
  const after = deck.left - (work.left + work.width);
  if (Math.abs(before - after) > 2) {
    failure(
      `${when}: the document is not centred in the main pane — ${Math.round(before)}px before it, ${Math.round(after)}px after it`,
    );
  }
  return { workWidth: work.width, deckWidth: deck.width, before, after };
}

function assertStacked(layout, when) {
  const report = layoutReport(layout);
  if (report.pageTop === null || report.railTop === null) {
    failure(`${when}: the stacked layout boxes could not be read`);
    return report;
  }
  if (!(report.railTop < report.pageTop)) {
    failure(
      `${when}: the checklist starts at ${report.railTop}, not above the reading column's ${report.pageTop}`,
    );
  }
  if (!((report.railBottom ?? Infinity) <= report.pageTop + 1)) {
    failure(
      `${when}: the checklist (bottom ${report.railBottom}) overlaps the reading column (top ${report.pageTop})`,
    );
  }
  // It is the same column, not a floating card beside it.
  const overlap =
    Math.min(report.railRight ?? 0, report.pageRight ?? 0) -
    Math.max(report.railLeft ?? 0, report.pageLeft ?? 0);
  if (!(overlap > 100)) {
    failure(
      `${when}: the checklist spans ${overlap}px of the reading column's width — it is not stacked in the same column`,
    );
  }
  if (report.contentClientWidth !== null && (report.pageWidth ?? 0) > report.contentClientWidth + 1) {
    failure(
      `${when}: the reading column is ${report.pageWidth}px wide inside a ${report.contentClientWidth}px sheet`,
    );
  }
  // The document keeps the same margin on both sides: the rail above it must not
  // shift it off its centre, which is what the old side-by-side squeeze did.
  const innerWidth =
    report.innerLeft !== null && report.innerRight !== null
      ? report.innerRight - report.innerLeft
      : null;
  if (
    innerWidth !== null &&
    report.pageLeft !== null &&
    report.pageRight !== null
  ) {
    const before = report.pageLeft - report.innerLeft;
    const after = report.innerRight - report.pageRight;
    if (Math.abs(before - after) > 2) {
      failure(
        `${when}: the stacked document's margins are lopsided — ${before}px before it and ${after}px after it`,
      );
    }
    // The page takes the measure when the room allows it, otherwise the room:
    // it never narrows to leave a rail beside it.
    const wanted = Math.min(READING_MEASURE, innerWidth);
    if (Math.abs((report.pageWidth ?? 0) - wanted) > 2) {
      failure(
        `${when}: the stacked reading column is ${report.pageWidth}px wide where the sheet could give it ${wanted}px`,
      );
    }
  }
  return report;
}

/**
 * Fold the chat dock away, the way the operator's own collapse control does.
 *
 * The dock opens by default and takes a 22.5rem column out of the sheet. That is
 * not part of the review page's claim: the checklist and the 48rem column are
 * measured with the sheet's room available, exactly as the operator can arrange
 * before opening a review.
 */
async function foldDock(win) {
  const open = await win.webContents.executeJavaScript(
    `Boolean(document.querySelector('[data-testid="chat-collapse"]'))`,
  );
  if (!open) return;
  await click(win, '[data-testid="chat-collapse"]');
  await waitFor(
    win,
    `(document.querySelector(".shell")?.className ?? "").includes("shell--chat-collapsed")`,
    "the chat dock to fold away",
  );
  await frames(win);
}

/**
 * The scope the checklist marks as active, or null when no row is. The page no
 * longer prints a "Reviewing X" line above the box: the checklist's own selected
 * row is where the scope is said.
 */
function activeScope(page) {
  return page.tabSelected ?? null;
}

/** The rail state as one small object, for both the driver's checks and the report. */
function railState(page) {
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

/** Claim the checklist's rows, order and statuses as one falsifiable block. */
function assertRail(page, when, { statuses, progress, lifeStatus, lifeDisabled, lifeEnabled = false }) {
  if (!page.railPresent) failure(`${when}: the Review pages tab row is not on the page`);
  if (page.railLabel !== "Review pages") {
    failure(`${when}: the tab row's aria-label read ${JSON.stringify(page.railLabel)}`);
  }
  if (!page.layoutPresent) failure(`${when}: the page's review-page-layout wrapper is not on the page`);
  if (JSON.stringify(page.railButtons) !== JSON.stringify(RAIL_ROWS)) {
    failure(
      `${when}: the tabs are ${JSON.stringify(page.railButtons)}, expected ${JSON.stringify(RAIL_ROWS)} (Overall first, then the live areas in vault order)`,
    );
  }
  if (page.railButtons.includes(LOCKED_ROW)) {
    failure(`${when}: the tabs offer a review for the locked spirit area`);
  }
  if (page.tabRow && page.tabRow.overlaps > 0) {
    failure(
      `${when}: ${page.tabRow.overlaps} review cards overlap instead of sitting in their own cells`,
    );
  }
  if (progress !== undefined && !String(page.progress ?? "").includes(progress)) {
    failure(`${when}: the progress line reads ${JSON.stringify(page.progress)}, expected it to include ${JSON.stringify(progress)}`);
  }
  for (const [slug, expected] of Object.entries(statuses)) {
    const actual = page[`${slug === "financial" ? "finance" : slug}Status`];
    if (actual !== expected) {
      failure(`${when}: the ${slug} row reads ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    }
  }
  if (lifeStatus !== undefined && page.lifeStatus !== lifeStatus) {
    failure(`${when}: the Life review's status reads ${JSON.stringify(page.lifeStatus)}, expected ${JSON.stringify(lifeStatus)}`);
  }
  if (lifeDisabled !== undefined && (!page.lifeItem || page.lifeItem.disabled !== lifeDisabled)) {
    failure(
      `${when}: the Life review button is ${page.lifeItem ? (page.lifeItem.disabled ? "disabled" : "enabled") : "missing"}, expected ${lifeDisabled ? "disabled" : "enabled"}`,
    );
  }
  if (lifeEnabled && page.lifeItem && page.lifeItem.disabled) {
    failure(`${when}: the Life review is still disabled although every area is done`);
  }
}

/** Claim the document surface the feature must not regress. */
function assertDocument(page, when, { blocks }) {
  if (page.boxes !== 1) failure(`${when}: the review page drew ${page.boxes} editor boxes`);
  if (page.editing) failure(`${when}: the review page opened a writing line on arrival`);
  if (page.blockCount !== blocks) {
    failure(`${when}: the review opened with ${page.blockCount} block(s), expected ${blocks}`);
  }
  if (page.blanks !== 1) {
    failure(`${when}: the review drew ${page.blanks} blank line(s), expected 1`);
  }
  if (!page.boxText.includes("Two walks, and one late night.")) {
    failure(`${when}: the rendered review read ${JSON.stringify(page.boxText.slice(0, 160))}`);
  }
  if (page.boxText.includes("**")) {
    failure(`${when}: raw markdown markers are painted in the review box`);
  }
  if (page.actions.includes("Edit") || page.actions.includes("Save")) {
    failure(`${when}: the review page still offers an Edit/Save pair: ${JSON.stringify(page.actions)}`);
  }
}

/** The selected tab, and which tab holds the keyboard, as the page draws them. */
function tabFocus(win) {
  return win.webContents.executeJavaScript(`(() => {
    const selected = document.querySelector(
      'button[data-testid^="review-tab-"][aria-selected="true"]',
    );
    const active = document.activeElement;
    const stops = Array.from(
      document.querySelectorAll('button[data-testid^="review-tab-"][tabindex="0"]'),
    ).map((el) => el.getAttribute("data-scope"));
    return {
      scope: selected ? selected.getAttribute("data-scope") : null,
      focused: active ? active.getAttribute("data-testid") : null,
      tabStops: stops,
    };
  })()`);
}

/** Press one key on the selected tab, the way the keyboard does. */
function pressTabKey(win, key) {
  return win.webContents.executeJavaScript(`(() => {
    const selected = document.querySelector(
      'button[data-testid^="review-tab-"][aria-selected="true"]',
    );
    if (!selected) return false;
    selected.focus();
    selected.dispatchEvent(
      new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }),
    );
    return true;
  })()`);
}

function waitForTab(win, scope, label = `the ${scope} tab`) {
  return waitFor(
    win,
    `document.querySelector('button[data-testid^="review-tab-"][aria-selected="true"]')?.getAttribute("data-scope") === ${JSON.stringify(scope)}`,
    label,
  );
}

async function main() {
  nativeTheme.themeSource = "dark";
  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: `review-${Date.now()}`,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  win.showInactive();
  const consoleErrors = [];
  win.webContents.on("console-message", (e) => {
    if (e.level === "error") consoleErrors.push(e.message);
  });
  await win.loadURL(`${url}?v=${Date.now()}`);
  await waitFor(win, "Boolean(window.reviewRigReady)", "reviewRigReady");
  await frames(win);

  // ── 0. the dock is open: the sheet is cramped, so the column narrows ──────
  // The dock takes its column before the page sees any width, so at this window
  // the sheet has no room for the full 48rem measure. The page keeps one column,
  // takes the room it has, and stays centred in it.
  const cramped = await sample(win);
  checks.cramped = cramped;
  checks.crampedColumns = assertColumn(cramped.layout, "with the dock open");
  await shot(win, "review-dock-open.png");

  await foldDock(win);
  // With the dock out of the way the sheet is wide enough for the column's full
  // measure; without this wait the first picture could be of a mid-reflow page.
  await waitFor(
    win,
    `(document.querySelector(".shell__content")?.clientWidth ?? 0) > 1050`,
    "the sheet to take the window without the dock",
  );
  await frames(win);

  // ── 1. the weekly review: the document, and the checklist beside it ───────
  const opened = await sample(win);
  checks.opened = opened;
  checks.openedRail = railState(opened);

  // ── 1a. the tabs are ONE selection, moved by keyboard and by the area lens ─
  // The tab row is a real tablist: the selected tab is the only tab stop, and
  // Arrow/Home/End move the selection (and the focus) to another page. Then the
  // area lens in the window's strip must move the same selection, in both
  // directions — a page that switched the editor but not the lens, or the
  // reverse, is not the one-selection behaviour the operator asked for.
  const tabSteps = [];
  const recordTab = async (label) => {
    const info = await tabFocus(win);
    tabSteps.push({ step: label, ...info });
    return info;
  };
  tabSteps.push({ step: "arrival", ...(await tabFocus(win)) });
  if (tabSteps[0].tabStops.length !== 1 || tabSteps[0].tabStops[0] !== "overall") {
    failure(
      `the tab row's tab stops are ${JSON.stringify(tabSteps[0].tabStops)}, expected only the selected Overall tab`,
    );
  }
  await pressTabKey(win, "ArrowRight");
  await waitForTab(win, "health", "ArrowRight to move to the Health page");
  await frames(win);
  await recordTab("ArrowRight");
  await pressTabKey(win, "End");
  await waitForTab(win, "relationships", "End to move to the last page");
  await frames(win);
  await recordTab("End");
  await pressTabKey(win, "Home");
  await waitForTab(win, "overall", "Home to move back to the Overall page");
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-editor"]'))`,
    "the Overall page's box to load",
  );
  await frames(win);
  await recordTab("Home");
  const focusedTab = await tabFocus(win);
  if (focusedTab.focused !== "review-tab-overall") {
    failure(`Home left the keyboard on ${JSON.stringify(focusedTab.focused)}, not the selected Overall tab`);
  }
  // The lens → tab half: choosing Finance must bring the Finance page up.
  await win.webContents.executeJavaScript(`(() => {
    const radio = Array.from(document.querySelectorAll('[role="radio"]')).find(
      (el) => (el.textContent || "").trim() === "Finance",
    );
    if (!radio) return false;
    radio.click();
    return true;
  })()`);
  await waitForTab(win, "financial", "the lens to move the page to Finance");
  await frames(win);
  const lensToTab = await sample(win);
  checks.lensToTab = { scope: activeScope(lensToTab), period: lensToTab.periodData };
  if (activeScope(lensToTab) !== "financial") {
    failure(`the Finance lens left the page on ${JSON.stringify(activeScope(lensToTab))}`);
  }
  // And back to Overall through the lens's Life choice, so the rest of the run
  // starts from the page it arrived on.
  await win.webContents.executeJavaScript(`(() => {
    // The life face of the lens is written in the app's uppercase label.
    const radio = Array.from(document.querySelectorAll('[role="radio"]')).find(
      (el) => (el.textContent || "").trim().toUpperCase() === "LIFE",
    );
    if (!radio) return false;
    radio.click();
    return true;
  })()`);
  await waitForTab(win, "overall", "the Life lens to bring the Overall page back");
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-editor"]'))`,
    "the Overall page's box to load",
  );
  await frames(win);
  const tabBack = await sample(win);
  checks.tabBack = { scope: activeScope(tabBack) };
  if (activeScope(tabBack) !== "overall") {
    failure(`the Life lens left the page on ${JSON.stringify(activeScope(tabBack))}`);
  }
  checks.tabsKeyboard = tabSteps;
  assertDocument(opened, "on arrival", { blocks: 10 });
  // The header is the Daily Journal's shape: the wing and cadence are the
  // page's eyebrow (the name is not repeated as the title), the period is the
  // page's one
  // heading over the prose with a calendar key beside it, and the two step keys
  // sit on the column's own edges as arrows with no label and no frame.
  if (opened.eyebrow !== "Review / Weekly") {
    failure(`the page's eyebrow reads ${JSON.stringify(opened.eyebrow)}, expected "Review / Weekly"`);
  }
  // A week is named by its two ends and its calendar-week number, e.g.
  // "9-15 November '26 (W46)". The span can cross a month or a year, so the
  // start's month (and year) is optional; the end and the week number are
  // always there.
  if (!WEEK_TITLE.test(String(opened.title))) {
    failure(`the page's heading is not its period: ${JSON.stringify(opened.title)}`);
  }
  if (opened.title !== opened.period) {
    failure(
      `the heading and the period read differently: ${JSON.stringify(opened.title)} / ${JSON.stringify(opened.period)}`,
    );
  }
  if (!opened.calendar) {
    failure("the review header has no calendar key beside the period");
  }
  const headerParts = opened.headerParts;
  if (!headerParts.page || !headerParts.block) {
    failure("the header's column or period block could not be measured");
  } else {
    // The workspace bar leads with the period (title + calendar), right-pinned
    // controls trail.
    const block = headerParts.block;
    if (block.left < headerParts.page.left - 1 || block.left > headerParts.page.left + 80) {
      failure(
        `the period block is not on the workspace bar's leading side: block starts ${block.left}, page starts ${headerParts.page.left}`,
      );
    }
  }
  // ── the period index beside the page ──────────────────────────────────────
  // The arrows are gone; the periods are listed instead. The open period is the
  // first row and the one marked current, everything after it runs newest to
  // oldest, a row carries the state of its review, and the list's cap sits on
  // the checklist's cap line rather than floating above the page.
  const index = opened.index;
  checks.index = index;
  if (!index) {
    failure("the review page has no period index beside it");
  } else {
    if (!index.open) failure("the period index opened folded");
    if (index.expanded !== "true") {
      failure(`the index's toggle reads aria-expanded=${JSON.stringify(index.expanded)}`);
    }
    if (index.rows.length < 2) {
      failure(
        `the index lists ${index.rows.length} period(s); the reviews before the open week are not there`,
      );
    }
    if (index.rows[0]?.period !== opened.periodData) {
      failure(
        `the index's first row is ${JSON.stringify(index.rows[0]?.period)}, not the open period ${JSON.stringify(opened.periodData)}`,
      );
    }
    if (!index.rows[0]?.current) {
      failure("the open period's own row is not marked as the current page");
    }
    if (index.rows.filter((row) => row.current).length !== 1) {
      failure("more than one index row claims to be the current page");
    }
    const ordered = index.rows.every(
      (row, i) => i === 0 || index.rows[i - 1].period > row.period,
    );
    if (!ordered) {
      failure(`the index is not newest-first: ${JSON.stringify(index.rows.map((row) => row.period))}`);
    }
    if (!index.rows.some((row) => row.status === "draft" || row.status === "done")) {
      failure("no index row carries the state of its review");
    }
    if (index.rows.some((row) => !row.label)) {
      failure("an index row has no period label");
    }
    // The half-finished week is a draft dot, not a false green tick: one area
    // done out of five must carry the compact 1/5 progress label.
    const currentRow = index.rows.find((row) => row.current) ?? null;
    if (currentRow && currentRow.status === "done") {
      failure(
        `the open week is ticked done in Past reviews although only the fixture area is complete (status ${JSON.stringify(currentRow.status)})`,
      );
    }
    if (currentRow && currentRow.status === "draft" && currentRow.progress !== `1/${TOTAL_AREAS}`) {
      failure(
        `the open week's Past reviews row reads progress ${JSON.stringify(currentRow.progress)}, expected 1/${TOTAL_AREAS}`,
      );
    }
    if (index.pageLeft !== null && index.right > index.pageLeft + 1) {
      failure(
        `the index runs into the reading column: it ends at ${index.right}, the column starts at ${index.pageLeft}`,
      );
    }
    // The index is the page's mini sidebar: it hangs off the rail, from the wing
    // switcher's top to the divider above the Log, and the reading column starts
    // after it. A sheet too narrow for both stacks it above the column instead.
    const wings = opened.layout?.wings ?? null;
    const railDivider = opened.layout?.railDivider ?? null;
    checks.indexShelf = { wings, railDivider, index };
    if (index.height > 240) {
      if (!wings || !railDivider) {
        failure("the index's rail landmarks could not be read");
      } else {
        if (Math.abs(index.left - (opened.layout?.content?.left ?? -1)) > 2) {
          failure(
            `the index starts at ${index.left}, not on the rail's edge ${opened.layout?.content?.left}`,
          );
        }
        if (Math.abs(index.top - wings.top) > 2) {
          failure(
            `the index's top is ${index.top}, not the wing switcher's ${wings.top}`,
          );
        }
        if (Math.abs(index.top + index.height - railDivider.top) > 2) {
          failure(
            `the index ends at ${index.top + index.height}, not at the divider above the Log ${railDivider.top}`,
          );
        }
        if (Math.abs(index.width - SHELF_WIDTH) > 2) {
          failure(
            `the index's sidebar is ${index.width}px wide, not the ${SHELF_WIDTH}px column it is drawn as`,
          );
        }
      }
    }
  }
  // ── 7d. the index folds away, and the document keeps its room ────────────
  // Collapsed it is the toggle and nothing else: the column narrows and the
  // reading column takes the room back. The state is the one flag the layout
  // reads, so it is read off the wrapper rather than measured twice.
  {
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector(".shell__content")?.scrollTo({ top: 0 });
      window.scrollTo(0, 0);
      return true;
    })()`);
    await frames(win);
    const beforeFold = await sample(win);
    checks.indexOpen = beforeFold.index;
    const folded = await click(win, '[data-testid="review-history-toggle"]');
    if (!folded) {
      failure("the index's fold control could not be pressed");
    } else {
      await waitFor(
        win,
        `document.querySelector('[data-testid="review-history"]')?.dataset.open === "false"`,
        "the index to fold",
      );
      await frames(win);
      await frames(win);
      const shut = await sample(win);
      checks.indexFolded = shut.index;
      await shot(win, "review-index-collapsed.png");
      if (shut.index?.open) failure("the index still reports itself open after folding");
      if (shut.index?.expanded !== "false") {
        failure(`the folded index's toggle reads aria-expanded=${JSON.stringify(shut.index?.expanded)}`);
      }
      if ((shut.index?.rows.length ?? 0) !== 0) {
        failure("the folded index still draws its rows");
      }
      if (!beforeFold.index || !shut.index || !(shut.index.width < beforeFold.index.width)) {
        failure(
          `folding the index did not narrow its column: ${beforeFold.index?.width}px -> ${shut.index?.width}px`,
        );
      }
      // Folded on a wide sheet the column leaves entirely, and one narrow tab on
      // the rail's edge is the way back in.
      if ((beforeFold.layout?.sidebarTab?.width ?? 0) > 0) {
        failure("the open index also draws its rail tab");
      }
      if (!(shut.layout?.sidebarTab?.width > 0)) {
        failure("the folded index left no tab on the rail's edge");
      }
      if (
        beforeFold.index &&
        shut.index &&
        beforeFold.index.pageLeft !== null &&
        shut.index.pageLeft !== null &&
        !(shut.index.pageLeft < beforeFold.index.pageLeft)
      ) {
        failure(
          `the reading column did not take the folded column's room back: ${beforeFold.index.pageLeft} -> ${shut.index.pageLeft}`,
        );
      }
      // Open again: the rest of the run reads the page as the operator left it.
      await click(win, '[data-testid="review-history-toggle"]');
      await waitFor(
        win,
        `document.querySelector('[data-testid="review-history"]')?.dataset.open === "true"`,
        "the index to open again",
      );
      await frames(win);
    }
  }

  assertRail(opened, "on arrival", {
    statuses: {
      health: "Done",
      mind: "Not started",
      financial: "In progress",
      business: "Not started",
      relationships: "Not started",
    },
    progress: `1 of ${TOTAL_AREAS} areas done`,
    // Four areas are not done: the Life review must say how many are left and
    // must be unusable until there are none.
    lifeStatus: `${TOTAL_AREAS - 1} areas left`,
    lifeDisabled: true,
  });
  // The reviewing line above the box is gone: the checklist's selected row says
  // which review the page is on, and nothing sits between the pager and the
  // document.
  if (opened.scopeLine !== null || opened.scopeName !== null || opened.scopeWholeLifeLink) {
    failure(
      `the retired scope line is still on the page: ${JSON.stringify(opened.scopeLine)} / ${JSON.stringify(opened.scopeName)}`,
    );
  }
  if (activeScope(opened) !== "overall") {
    failure(`the Life row is not the selected row on arrival (${JSON.stringify(activeScope(opened))})`);
  }
  // The document is a page, not a card: square corners, its own week-first
  // title, and the autosave line under the box it reports on.
  if (!DOC_TITLE.test(String(opened.docTitle))) {
    failure(`the document's title is ${JSON.stringify(opened.docTitle)}, not "W46 Review: 9-15 Nov '26"`);
  }
  if (opened.editorRadius !== "0px") {
    failure(`the document box's corner radius is ${JSON.stringify(opened.editorRadius)}, not square`);
  }
  if (
    !opened.layout?.status ||
    !opened.layout?.editor ||
    !(opened.layout.status.top >= opened.layout.editor.top + opened.layout.editor.height - 1)
  ) {
    failure("the autosave line is not under the document box");
  }
  if (opened.markDoneLabel !== "Mark life review complete") {
    failure(`the mark-done button reads ${JSON.stringify(opened.markDoneLabel)}`);
  }
  // The pair must be centred at the default window, where the sheet has just
  // enough room for the column's full measure and no spare page.
  checks.centering = assertColumn(opened.layout, "at the default window");
  await shot(win, "review-document.png");
  await shot(win, "review-deck.png");
  await shot(win, "review-split-ledger.png");

  // ── 1b. the page's name is its corner mark ───────────────────────────────
  // `Review / Weekly` stands in the sheet's own top-leading corner, the same
  // distance from the top edge as from the leading one, clear above the
  // past-reviews column that hangs off the rail below it. It used to open the
  // reading column, which put it a sidebar's width in from the page's edge, and
  // the column's cap named the wing rather than the list.
  {
    const corner = await cornerReport(win);
    checks.corner = corner;
    if (!corner.eyebrow || !corner.inner) {
      failure("the page's eyebrow or the sheet's own box could not be measured");
    } else {
      const insetLeft = corner.eyebrow.left - corner.inner.left;
      const insetTop = corner.eyebrow.top - corner.inner.top;
      checks.cornerInsets = { insetLeft, insetTop };
      if (Math.abs(insetLeft - insetTop) > 2) {
        failure(
          `the eyebrow is ${insetLeft}px from the leading edge and ${insetTop}px from the top — not equidistant from the corner`,
        );
      }
      if (insetLeft < 8 || insetTop < 8) {
        failure(
          `the eyebrow is ${insetLeft}x${insetTop}px from the sheet's corner — it is not in the corner at all`,
        );
      }
      if (corner.index && !(corner.eyebrow.bottom < corner.index.top)) {
        failure(
          `the eyebrow ends at ${corner.eyebrow.bottom}, on the past-reviews column that starts at ${corner.index.top}`,
        );
      }
    }
    if (corner.indexTitle !== "Past reviews") {
      failure(
        `the column's cap reads ${JSON.stringify(corner.indexTitle)}, not "Past reviews"`,
      );
    }
    if (corner.indexClipped) {
      failure("the column's cap is clipped: its own name does not fit the narrower column");
    }
  }

  // ── 1c. the page's zoom leaves the sidebar where the rail put it ──────────
  // The column is chrome hung off the rail, not part of the page, so the page's
  // own zoom must move the page and leave it alone. The stepper is driven to its
  // 150% end and the column is read back as the rail's numbers: it starts on the
  // sheet's leading edge, keeps its width, its top and its type size, and its
  // flap is the same width folded. The eyebrow is page furniture and does zoom,
  // so it is claimed only to stay in its corner and clear of the column.
  {
    // The widest window the rig uses: at 150% a default 1440px sheet is under the
    // 48rem the column needs beside the prose and the column would (correctly)
    // stop being a column, so the immunity is measured where there is still a
    // column to measure.
    win.setContentSize(GUTTER_SIZE.width, GUTTER_SIZE.height);
    await waitFor(
      win,
      `(document.querySelector(".shell__content")?.clientWidth ?? 0) > 1700`,
      "the sheet to take the wide monitor",
    );
    await frames(win);
    await frames(win);
    const baseCorner = await cornerReport(win);
    const baseLayout = layoutReport((await sample(win)).layout);
    // The page's own chord, one notch at a time, sampled as it lands: a zoom
    // that never moved is a different bug from a column that moved with it, and
    // the report has to say which one happened.
    const keys = [];
    for (let press = 0; press < 6; press += 1) {
      await pressChord(win, "=", ["control"]);
      keys.push(await pageZoomState(win));
      if (Number(keys[keys.length - 1].pageZoom) >= 1.5) break;
    }
    checks.zoomKeys = keys;
    await waitFor(
      win,
      `parseFloat(getComputedStyle(document.querySelector(".shell__page")).zoom) > 1.45`,
      "the page to reach its widest zoom",
    );
    await frames(win);
    await frames(win);
    const zoomedCorner = await cornerReport(win);
    const zoomedLayout = layoutReport((await sample(win)).layout);
    checks.zoomSidebar = { baseCorner, baseLayout, zoomedCorner, zoomedLayout };
    await shot(win, "review-zoom.png");
    if (Number(zoomedCorner.pageZoom) < 1.45) {
      failure(
        `the page zoom is ${JSON.stringify(zoomedCorner.pageZoom)}: the stepper did not reach its end, so nothing was proven`,
      );
    }
    // The control: the page itself did scale, or a page that ignored the zoom
    // would pass every claim below for the wrong reason.
    if (
      !baseCorner.title ||
      !zoomedCorner.title ||
      !(zoomedCorner.title.height > baseCorner.title.height * 1.2)
    ) {
      failure(
        `the page's own heading is ${JSON.stringify(baseCorner.title?.height)}px tall at 100% and ${JSON.stringify(zoomedCorner.title?.height)}px at the top notch — the zoom never reached the page`,
      );
    }
    if (!zoomedCorner.index || zoomedLayout.contentLeft === null) {
      failure("at the top notch: the past-reviews column or the sheet's leading edge could not be measured");
    } else {
      if (Math.abs(zoomedCorner.index.left - zoomedLayout.contentLeft) > 2) {
        failure(
          `at the top notch the column starts at ${zoomedCorner.index.left}, not on the sheet's leading edge ${zoomedLayout.contentLeft}`,
        );
      }
      if (Math.abs(zoomedCorner.index.width - SHELF_WIDTH) > 2) {
        failure(
          `at the top notch the column is ${zoomedCorner.index.width}px wide, not the ${SHELF_WIDTH}px column it is drawn as`,
        );
      }
      if (
        zoomedCorner.wings &&
        Math.abs(zoomedCorner.index.top - zoomedCorner.wings.top) > 2
      ) {
        failure(
          `at the top notch the column's top is ${zoomedCorner.index.top}, not the wing switcher's ${zoomedCorner.wings.top}`,
        );
      }
      if (
        Math.abs(Number(zoomedCorner.capSize?.fontSize) - Number(baseCorner.capSize?.fontSize)) > 0.5 ||
        Math.abs(Number(zoomedCorner.rowSize?.fontSize) - Number(baseCorner.rowSize?.fontSize)) > 0.5
      ) {
        failure(
          `the column's type scaled with the page: cap ${JSON.stringify(baseCorner.capSize?.fontSize)} → ${JSON.stringify(zoomedCorner.capSize?.fontSize)}, rows ${JSON.stringify(baseCorner.rowSize?.fontSize)} → ${JSON.stringify(zoomedCorner.rowSize?.fontSize)}`,
        );
      }
      if (zoomedCorner.eyebrow) {
        const insetLeft = zoomedCorner.eyebrow.left - Number(zoomedCorner.inner?.left ?? 0);
        const insetTop = zoomedCorner.eyebrow.top - Number(zoomedCorner.inner?.top ?? 0);
        if (Math.abs(insetLeft - insetTop) > 2) {
          failure(
            `at the top notch the eyebrow is ${insetLeft}px from the leading edge and ${insetTop}px from the top — not equidistant`,
          );
        }
        if (!(zoomedCorner.eyebrow.bottom < zoomedCorner.index.top)) {
          failure(
            `at the top notch the eyebrow ends at ${zoomedCorner.eyebrow.bottom}, on the column that starts at ${zoomedCorner.index.top}`,
          );
        }
      }
    }
    // Folded at the same zoom, the flap is the rail's too.
    await click(win, '[data-testid="review-history-toggle"]');
    await waitFor(
      win,
      `document.querySelector('[data-testid="review-history"]')?.dataset.open === "false"`,
      "the column to fold at the top notch",
    );
    await frames(win);
    const foldedCorner = await cornerReport(win);
    checks.zoomTab = foldedCorner;
    if (!foldedCorner.tab) {
      failure("at the top notch the folded column left no flap on the rail's edge");
    } else {
      if (Math.abs(foldedCorner.tab.width - TAB_WIDTH) > 2) {
        failure(
          `at the top notch the flap is ${foldedCorner.tab.width}px wide, not ${TAB_WIDTH}px`,
        );
      }
      if (
        zoomedLayout.contentLeft !== null &&
        Math.abs(foldedCorner.tab.left - zoomedLayout.contentLeft) > 2
      ) {
        failure(
          `at the top notch the flap starts at ${foldedCorner.tab.left}, not on the sheet's leading edge ${zoomedLayout.contentLeft}`,
        );
      }
    }
    await click(win, '[data-testid="review-history-toggle"]');
    await waitFor(
      win,
      `document.querySelector('[data-testid="review-history"]')?.dataset.open === "true"`,
      "the column to open again at the top notch",
    );
    // Back to 100%: the rest of the run reads the page as the operator left it.
    await pressChord(win, "0", ["control"]);
    await waitFor(
      win,
      `parseFloat(getComputedStyle(document.querySelector(".shell__page")).zoom) === 1`,
      "the page zoom to go back to 100%",
    );
    await frames(win);
    checks.zoomRestored = await cornerReport(win);
    if (Number(checks.zoomRestored.pageZoom) !== 1) {
      failure(
        `the page zoom was left at ${JSON.stringify(checks.zoomRestored.pageZoom)} after the zoom leg`,
      );
    }
    // The window goes back to the default: the legs after this one size it
    // themselves, and the shots they take are the default window's.
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await waitFor(
      win,
      `(document.querySelector(".shell__content")?.clientWidth ?? 0) < 1300`,
      "the sheet to go back to the default window",
    );
    await frames(win);
  }

  // ── 2. a wide window: the column keeps its measure and centres ────────────
  // The operator's report is about wide monitors: a page run from the leading
  // edge leaves every spare pixel on one side. The window is widened past what
  // the column needs, so the only way both claims hold is if the column stayed
  // its 64rem measure and its spare room is empty page on both sides, split
  // evenly.
  win.setContentSize(WIDE_SIZE.width, WIDE_SIZE.height);
  await waitFor(
    win,
    `(document.querySelector(".shell__content")?.clientWidth ?? 0) > 1200`,
    "the sheet to take the wide window",
  );
  await frames(win);
  const wide = await sample(win);
  checks.wide = wide;
  checks.wideBlock = layoutReport(wide.layout);
  checks.wideCentering = assertDeckRail(wide.layout, "in a wide window");
  await shot(win, "review-wide.png");

  // ── 2b. a monitor with room: the column opens to 80rem beside the sidebar ──
  // The sidebar is `--review-shelf-width` (10.5rem) of every wide sheet; past
  // that the reading column has its 80rem measure, and what is left over is
  // empty page split evenly either side of it.
  win.setContentSize(GUTTER_SIZE.width, GUTTER_SIZE.height);
  await waitFor(
    win,
    `(document.querySelector(".shell__content")?.clientWidth ?? 0) > 1700`,
    "the sheet to take the wide monitor",
  );
  await frames(win);
  const gutter = await sample(win);
  checks.gutter = gutter;
  const gutterLayout = layoutReport(gutter.layout);
  checks.gutterBlock = gutterLayout;
  const gutterFlush =
    gutterLayout.indexLeft !== null && gutterLayout.contentLeft !== null
      ? gutterLayout.indexLeft - gutterLayout.contentLeft
      : null;
  if (gutterFlush === null) {
    failure("on a wide monitor: the index and the sheet's leading edge could not be measured");
  } else {
    if (gutterFlush < -1 || gutterFlush > 2) {
      failure(
        `on a wide monitor the index starts ${gutterFlush}px in from the sheet's leading edge — not flush with it`,
      );
    }
    if (Math.abs((gutterLayout.indexWidth ?? 0) - SHELF_WIDTH) > 2) {
      failure(
        `on a wide monitor the index's sidebar is ${gutterLayout.indexWidth}px wide, not the ${SHELF_WIDTH}px column it is drawn as`,
      );
    }
    // The reading column is centred in the room the sidebar leaves — not in the
    // whole sheet, which the sidebar stands outside of.
    const pageCentre =
      gutterLayout.pageLeft !== null && gutterLayout.pageRight !== null
        ? (gutterLayout.pageLeft + gutterLayout.pageRight) / 2
        : null;
    if (
      pageCentre === null ||
      gutterLayout.innerCentre === null ||
      Math.abs(pageCentre - gutterLayout.innerCentre) > 2
    ) {
      failure(
        `on a wide monitor the reading column is off the centre of its room (${pageCentre} vs ${gutterLayout.innerCentre})`,
      );
    }
    // On a wide monitor the square sheet keeps its 52rem document measure and
    // sits centred with a generous quiet mat in the main pane.
    const sheetWidth = gutterLayout.sheetWidth ?? gutterLayout.pageWidth ?? 0;
    if (sheetWidth > 52 * 16 + 1) {
      failure(
        `on a wide monitor the sheet is ${sheetWidth}px wide — past its 52rem document measure`,
      );
    }
    const workLeft = gutterLayout.workLeft ?? 0;
    const workRight = gutterLayout.workRight ?? 0;
    const before = workLeft - (gutterLayout.pageLeft ?? 0);
    const after = (gutterLayout.deckLeft ?? 0) - workRight;
    if (Math.abs(before - after) > 2) {
      failure(
        `on a wide monitor the document is not centred in its pane — ${Math.round(before)}px before it, ${Math.round(after)}px after it`,
      );
    }
  }
  await shot(win, "review-index-flush.png");

  // ── 3. a narrow window: the one column takes the room it has ──────────────
  win.setContentSize(NARROW_SIZE.width, NARROW_SIZE.height);
  await waitFor(
    win,
    `(() => {
      const page = document.querySelector(".review-page");
      const content = document.querySelector(".shell__content");
      if (!page || !content) return false;
      return page.getBoundingClientRect().width <= content.clientWidth + 1;
    })()`,
    "the reading column to take the narrow sheet",
  );
  await frames(win);
  const narrow = await sample(win);
  checks.narrow = narrow;
  checks.narrowColumns = assertColumn(narrow.layout, "in a narrow window");
  // The tabs are still the page selection, just wrapped: the statuses do not
  // change with the layout.
  assertRail(narrow, "in a narrow window", {
    statuses: {
      health: "Done",
      mind: "Not started",
      financial: "In progress",
      business: "Not started",
      relationships: "Not started",
    },
    progress: `1 of ${TOTAL_AREAS} areas done`,
    lifeStatus: `${TOTAL_AREAS - 1} areas left`,
    lifeDisabled: true,
  });
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  await waitFor(
    win,
    `(document.querySelector(".shell__content")?.clientWidth ?? 0) > 900`,
    "the default window back",
  );
  await frames(win);

  // ── 3b. an empty Overall page gates Write it myself and still shows rules ──
  // On a week with no notebook the Overall page is empty and every area is
  // missing, so the Overall lock gate must disable Write it myself (and its
  // handler must return early even if the button were forced). The standing
  // rules stay reachable from the workspace bar before a review exists.
  {
    const blankWeek = shiftWeeks(String(opened.periodData), -12);
    await setHarness(
      win,
      `window.reviewRigDropOverall("weekly", ${JSON.stringify(blankWeek)})`,
    );
    await setHarness(
      win,
      `window.reviewRigGoto(${JSON.stringify(`/review/weekly?period=${blankWeek}&scope=overall`)})`,
    );
    await waitFor(
      win,
      `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(blankWeek)} && Boolean(document.querySelector('[data-testid="review-empty"]'))`,
      "the blank earlier week's Overall page",
    );
    await frames(win);
    const blank = await sample(win);
    checks.blankOverall = blank;
    if (!blank.openDocument) {
      failure("the empty Overall page did not offer Write it myself");
    } else {
      if (!blank.openDocument.disabled) {
        failure("Write it myself is enabled on a gated Overall page");
      }
      if (blank.openDocument.title !== "Complete all the area reviews to unlock the overall review.") {
        failure(
          `Write it myself's gate tooltip reads ${JSON.stringify(blank.openDocument.title)}`,
        );
      }
    }
    if (!blank.rulesButton) failure("the workspace bar is missing its Rules control");
    if (!blank.analyticsLink) failure("the workspace bar is missing its Analytics link");
    // Force-click past the disabled attribute to prove the handler's own guard.
    const callsBefore = await setHarness(win, "window.reviewRigCalls ?? []");
    await win.webContents.executeJavaScript(`(() => {
      const b = document.querySelector('[data-testid="review-open-document"]');
      if (!b) return false;
      b.disabled = false;
      b.click();
      return true;
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 180));
    const callsAfter = await setHarness(win, "window.reviewRigCalls ?? []");
    const ensureCalls = callsAfter
      .slice(callsBefore.length)
      .filter((call) => String(call).startsWith(`reviewPageEnsure:weekly:${blankWeek}:overall`));
    if (ensureCalls.length > 0) {
      failure(`the gated Write it myself handler still ensured the Overall page (${ensureCalls.join(", ")})`);
    }
    // Rules are inspectable and editable before a review has started.
    const skillTogglePresent = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="review-skill-toggle"]'))`,
    );
    if (!skillTogglePresent) {
      failure("the empty review page has no Review rules toggle");
    }
    await click(win, '[data-testid="review-rules-button"]');
    let editorOpen = false;
    try {
      await waitFor(
        win,
        `Boolean(document.querySelector('[data-testid="review-skill-editor"]'))`,
        "the review rules editor on the empty page",
        5000,
      );
      editorOpen = true;
    } catch {
      editorOpen = false;
    }
    const savePresent = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="review-skill-save"]'))`,
    );
    checks.emptyRulesOpen = { editorOpen, savePresent };
    if (!editorOpen || !savePresent) {
      failure("review rules could not be opened and edited on the empty review page");
    }
    await click(win, '[data-testid="review-rules-button"]');
    await frames(win);
    // Back to the open week's Overall page for the rest of the run.
    await setHarness(
      win,
      `window.reviewRigGoto(${JSON.stringify(`/review/weekly?period=${opened.periodData}&scope=overall`)})`,
    );
    await waitFor(
      win,
      `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(opened.periodData)} && Boolean(document.querySelector('[data-testid="review-editor"]'))`,
      "the open week's Overall page after the blank-week leg",
    );
    await frames(win);
  }

  // ── 4. a blank line the operator typed reaches the file ──────────────────
  // Edited at the paragraph BELOW the blank line, so the write is caused by a
  // real change and the blank line has to survive the box's own re-cut of the
  // note — which is exactly what used to collapse it.
  await openBlock(win, 4);
  await type(win, "Slept badly, and it showed at work.");
  await leaveTheLine(win);
  await waitFor(
    win,
    "(window.reviewRigWrites ?? []).length > 0",
    "the autosave to reach the bridge",
  );
  const afterBlankLine = await fileBody(win);
  checks.blankLineBody = afterBlankLine;
  if (
    !afterBlankLine.includes(
      "Two walks, and **one** late night.\n\n\n\nSlept badly, and it showed at work.",
    )
  ) {
    failure(
      `the blank line the operator typed did not survive the write: ${JSON.stringify(afterBlankLine.slice(0, 220))}`,
    );
  }
  const blanksAfter = await sample(win);
  checks.blankLineBlocks = blanksAfter.blanks;
  if (blanksAfter.blanks !== 1) {
    failure(`the blank line disappeared from the box: ${blanksAfter.blanks} drawn`);
  }

  // ── 5. the formatting keys ───────────────────────────────────────────────
  await openBlock(win, 2);
  await type(win, "alpha beta gamma");
  await select(win, 6, 10);
  const bolded = await pressKey(win, "b", { ctrl: true });
  checks.bolded = bolded;
  if (!bolded || !bolded.prevented) failure("Ctrl+B was not claimed by the editor");
  if (bolded?.value !== "alpha **beta** gamma") {
    failure(`Ctrl+B wrote ${JSON.stringify(bolded?.value)}`);
  }
  if (bolded?.start !== 8 || bolded?.end !== 12) {
    failure(`Ctrl+B left the selection at ${bolded?.start}-${bolded?.end}, expected 8-12`);
  }
  await select(win, 0, 5);
  const underlined = await pressKey(win, "u", { ctrl: true });
  checks.underlined = underlined;
  if (underlined?.value !== "<u>alpha</u> **beta** gamma") {
    failure(`Ctrl+U wrote ${JSON.stringify(underlined?.value)}`);
  }
  await select(win, 0, 0);
  const headed = await pressKey(win, "2", { ctrl: true });
  checks.headed = headed;
  if (headed?.value !== "## <u>alpha</u> **beta** gamma") {
    failure(`Ctrl+2 wrote ${JSON.stringify(headed?.value)}`);
  }
  // Pressing it again replaces the heading rather than stacking a second one.
  const reheaded = await pressKey(win, "3", { ctrl: true });
  checks.reheaded = reheaded;
  if (reheaded?.value !== "### <u>alpha</u> **beta** gamma") {
    failure(`Ctrl+3 on an H2 wrote ${JSON.stringify(reheaded?.value)}`);
  }
  await leaveTheLine(win);
  await frames(win);
  const formatted = await sample(win);
  checks.formatted = formatted;
  if (formatted.underlines < 1) failure("the underline mark did not render as <u>");
  if (formatted.strong < 1) failure("the bold mark did not render as <strong>");
  if (formatted.headings < 5) {
    failure(`the review drew ${formatted.headings} headings, expected at least 5`);
  }
  if (!formatted.boxText.includes("alpha beta gamma")) {
    failure("the heading the formatting keys wrote is not rendered");
  }
  if (formatted.boxText.includes("<u>")) {
    failure("the underline tag is printed literally in the box");
  }

  // ── 6. the Finance checklist row starts Finance — even with the agent down ─
  // A checklist row is its own start request: pressing Start review on Finance
  // selects that page and opens its interview, with no Overall-first step. The
  // figure pass must run for the scope the row names before the agent is asked
  // for anything: the document is the operator's and must be open and filled
  // whether or not a gateway is up.
  await setHarness(win, "window.reviewRigAgentDown = true");
  await click(win, '[data-testid="review-checklist-start-financial"]');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-start"]'))`,
    "the Finance page's Start button",
  );
  await waitFor(
    win,
    `(document.querySelector(".form-error")?.textContent ?? "").includes("Settings › Hermes")`,
    "the agent error",
  );
  await waitFor(
    win,
    "(window.reviewRigFigureCalls ?? []).length > 0",
    "the figure pass to run",
  );
  await frames(win);
  const agentDown = await sample(win);
  checks.agentDown = agentDown;
  checks.agentDownRail = railState(agentDown);
  if (!agentDown.error || !agentDown.error.includes("Settings › Hermes")) {
    failure(`the agent failure did not say where to fix it: ${JSON.stringify(agentDown.error)}`);
  }
  if (agentDown.error && /fetch failed/i.test(agentDown.error)) {
    failure("the page reported the transport's own words instead of the failure");
  }
  if (agentDown.boxes !== 1 || agentDown.editing) {
    failure("an agent that is not answering took the review document away");
  }
  // Pressing a row puts the page on that area: the selected row is the only
  // place the scope is said now that the reviewing line is gone.
  if (activeScope(agentDown) !== "financial") {
    failure(`the rail press left the selected row on ${JSON.stringify(activeScope(agentDown))}`);
  }
  if (!agentDown.financeItem || !String(agentDown.financeItem.className).includes("is-active")) {
    failure("the Finance row is not the selected row after it was pressed");
  }
  const figureCalls = await setHarness(win, "window.reviewRigFigureCalls");
  checks.agentDownFigureCalls = figureCalls;
  if (figureCalls.length !== 1) {
    failure(`the failed start ran the figure pass ${figureCalls.length} time(s), expected 1`);
  } else if (figureCalls[0]?.scope !== "financial") {
    failure(
      `the Finance row ran the figure pass for scope ${JSON.stringify(figureCalls[0]?.scope)}`,
    );
  }
  const filledBody = await fileBody(win);
  checks.filledBody = filledBody;
  for (const marker of FIGURE_MARKERS) {
    if (occurrences(filledBody, marker) !== 1) {
      failure(`${marker} is not in the file exactly once`);
    }
  }
  if (filledBody.includes(STALE_SNAPSHOT_MARKER)) {
    failure("an old lifequest:snapshot marker is still in the filled review");
  }
  for (const value of FIGURE_VALUES) {
    if (!filledBody.includes(value)) {
      failure(`the figure pass did not write ${JSON.stringify(value)}`);
    }
  }
  // The figures belong under `## Finance` / `### Look-back`, not under the overall
  // `## Look-back`: the shipped definitions belong to the Finance area's page.
  const financeAt = filledBody.indexOf("## Finance");
  const financeLookback = filledBody.indexOf("### Look-back", Math.max(financeAt, 0));
  const firstFigureAt = filledBody.indexOf(FIGURE_MARKERS[0]);
  const financeKeep = filledBody.indexOf("### Keep", Math.max(financeLookback, 0));
  if (!(financeAt !== -1 && financeLookback !== -1 && firstFigureAt > financeLookback && firstFigureAt < financeKeep)) {
    failure(
      `the figures did not land in Finance's Look-back section (finance ${financeAt}, lookback ${financeLookback}, figure ${firstFigureAt}, keep ${financeKeep})`,
    );
  }
  // The window, the as-of instant and the source are what make a figure honest
  // while a period is still open; the box must print all three.
  if (!agentDown.boxText.includes("2026-10-12 → 2026-10-18")) {
    failure("the figures do not print their window");
  }
  if (
    !agentDown.boxText.includes(
      "As of 2026-10-18 08:00 · Source: the finance:transactions database",
    )
  ) {
    failure("the figures do not print the as-of instant and their source");
  }
  // The markers are comments: the box prints the figures and hides the machinery.
  for (const title of FIGURE_TITLES) {
    if (!agentDown.boxText.includes(title)) {
      failure(`the filled figure ${JSON.stringify(title)} is not visible in the review`);
    }
  }
  for (const value of FIGURE_VALUES) {
    if (!agentDown.boxText.includes(value)) {
      failure(`the filled figure's value ${JSON.stringify(value)} is not visible in the review`);
    }
  }
  if (agentDown.boxText.includes("lifequest:metric:")) {
    failure("the metric marker is printed in the review");
  }
  // The document was filled before the agent failed, which is the point of this
  // leg: the notice must say what the app wrote, not read as a clean start.
  if (!/filled 3 figure/.test(String(agentDown.notice))) {
    failure(`the agent-down start did not report the figures it filled: ${JSON.stringify(agentDown.notice)}`);
  }
  // The figures are prose (label, window, value, as-of), not pipes: markdown that
  // reached the box as `| ... | --- |` is worse than no figure at all.
  if (agentDown.tables !== 0) {
    failure(`the figures drew ${agentDown.tables} table(s), expected prose`);
  }
  if (agentDown.boxText.includes("| --- |")) {
    failure("the figures are painted as markdown pipes");
  }
  await shot(win, "review-started.png");

  // ── 7. the Finance row opens the Finance interview, and finishing it flips
  //       the row ────────────────────────────────────────────────────────────
  await setHarness(win, "window.reviewRigAgentDown = false");
  // Hold the start's turn open until the sidebar has been sampled: the reported
  // bug was that the chat was missing from Chats FOR THE WHOLE RUN, so the check
  // is only meaningful while the turn is still going.
  await setHarness(win, "window.reviewRigHoldTurns = true");
  await click(win, '[data-testid="review-tab-financial"]');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-start"]'))`,
    "the Finance page's Start button",
  );
  await click(win, '[data-testid="review-start"]');
  await waitFor(
    win,
    "(window.reviewRigStarts ?? []).length === 1",
    "the Finance review session to be requested",
  );
  await frames(win);
  const started = await sample(win);
  checks.started = started;
  const starts = await setHarness(win, "window.reviewRigStarts");
  checks.starts = starts;
  if (started.error) failure(`the second Finance start reported ${JSON.stringify(started.error)}`);
  if (starts[0]?.scope !== "financial") {
    failure(`the Finance row started scope ${JSON.stringify(starts[0]?.scope)}`);
  }
  if (starts[0]?.cadence !== "weekly") {
    failure(`the Finance row started a ${JSON.stringify(starts[0]?.cadence)} review`);
  }
  // The kickoff is the interview's first turn, so it must name the section this
  // row is about — and say to leave the others alone.
  if (!String(starts[0]?.kickoff).includes('scope "financial"')) {
    failure(`the Finance kickoff does not name its own scope: ${JSON.stringify(starts[0]?.kickoff)}`);
  }
  if (!String(starts[0]?.kickoff).includes("Leave every other page alone")) {
    failure(`the Finance kickoff does not scope the companion to one page: ${JSON.stringify(starts[0]?.kickoff)}`);
  }
  await waitForDockKickoffs(win, 1);
  const kickoffs = await setHarness(win, "window.reviewRigKickoffs");
  checks.financeKickoffs = kickoffs;
  if (kickoffs.length !== 1 || !kickoffs[0].includes('scope "financial"')) {
    failure(`the dock was sent ${kickoffs.length} kickoff(s), not the Finance one`);
  }

  // ── 7b. the started interview is in Chats WHILE the agent is working ─────
  // The renderer read the chat list before this session existed, and it will
  // not read it again until the turn settles. So this row can only be there if
  // the dock adopted the row the page was handed; waiting for the next list
  // read is exactly the bug — the chat missing from Chats for the whole run.
  await frames(win);
  const createdChats = await setHarness(win, "window.reviewRigSessions()");
  const startedChat =
    createdChats.find((row) => row.id === starts[0]?.sessionId) ?? null;
  const sidebar = await chatSidebar(win);
  checks.startedSidebar = sidebar;
  checks.startedChat = startedChat;
  if (!sidebar.present) {
    failure("the shell has no Chats list to check the started interview against");
  }
  if (!startedChat) {
    failure(
      `the gateway has no chat for the Finance start ${JSON.stringify(starts[0]?.sessionId)}`,
    );
  }
  const listedChat = sidebar.rows.find((row) => row.label === startedChat?.title) ?? null;
  if (!listedChat) {
    failure(
      `the started review chat is not listed in Chats while it runs: ${JSON.stringify(
        sidebar.rows.map((row) => row.label),
      )}`,
    );
  } else {
    if (!listedChat.active) {
      failure("the started review chat's Chats row is not the open chat");
    }
    if (!listedChat.live) {
      failure("the started review chat's Chats row does not show its turn running");
    }
  }
  await shot(win, "review-chat-sidebar.png");
  // Release the held turn: the rest of the run is not about a live turn.
  await setHarness(win, "window.reviewRigHoldTurns = false");
  await setHarness(win, "window.reviewRigReleaseTurns()");

  // ── 7c. the calendar and the index choose a period ───────────────────────
  // The period is the page's one heading, and the calendar key beside it opens
  // the app's day picker; choosing a day takes the page to that day's week. The
  // index beside the page then brings it back to the open week with one press,
  // and pressing an earlier row is the other direction of the same control.
  const baseWeek = opened.periodData;
  // Starting the Finance interview scrolled the reading column to Finance's
  // section; bring the header back into view so the calendar's popover is
  // anchored under a visible key (and the picture shows what the operator does).
  await win.webContents.executeJavaScript(`(() => {
    document.querySelector(".shell__content")?.scrollTo({ top: 0 });
    window.scrollTo(0, 0);
    return true;
  })()`);
  await frames(win);
  await click(win, '[data-testid="review-calendar"]');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="day-picker"]'))`,
    "the period calendar to open",
  );
  const pickerMonth = await setHarness(
    win,
    `document.querySelector('[data-testid="day-picker-month"]').textContent.trim()`,
  );
  await click(win, '[data-testid="day-picker-prev-month"]');
  await waitFor(
    win,
    `document.querySelector('[data-testid="day-picker-month"]').textContent.trim() !== ${JSON.stringify(pickerMonth)}`,
    "the calendar's previous month",
  );
  await shot(win, "review-calendar.png");
  const chosenDay = await win.webContents.executeJavaScript(`(() => {
    const day = Array.from(document.querySelectorAll('[data-testid^="day-picker-day-"]')).find(
      (el) => !el.disabled,
    );
    if (!day) return null;
    const iso = day.dataset.date;
    day.click();
    return iso;
  })()`);
  checks.picker = { baseWeek, pickerMonth, chosenDay };
  if (!chosenDay) {
    failure("the calendar drew no selectable day");
  } else {
    const expectedWeek = weekStartOnOrBefore(chosenDay);
    checks.picker.expectedWeek = expectedWeek;
    await waitFor(
      win,
      `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(expectedWeek)}`,
      "the page to move to the chosen day's week",
    );
    await frames(win);
    const moved = await sample(win);
    checks.picker.moved = {
      period: moved.periodData,
      title: moved.title,
      currentRow: moved.index?.rows.find((row) => row.current)?.period ?? null,
    };
    if (moved.periodData !== expectedWeek) {
      failure(
        `the calendar opened week ${JSON.stringify(moved.periodData)}, expected ${JSON.stringify(expectedWeek)}`,
      );
    }
    if (!WEEK_TITLE.test(String(moved.title))) {
      failure(`the moved page's heading is not a week: ${JSON.stringify(moved.title)}`);
    }
    // The calendar can reach a period the index has no review for: the index is
    // the list of reviewed periods, not a calendar. What must still hold is that
    // the page moved, and that no row falsely claims to be the current page.
    const olderRow = moved.index?.rows.find((row) => row.period === expectedWeek) ?? null;
    if (olderRow && moved.index?.rows.filter((row) => row.current).length !== 1) {
      failure("the moved page left the index without exactly one current row");
    }
    await waitFor(
      win,
      `!document.querySelector('[data-testid="day-picker"]')`,
      "the calendar to close after choosing",
    );
    // Home: the first row is the open period, whatever the page is showing.
    const firstRow = moved.index?.rows[0]?.period ?? null;
    const wentHome = firstRow
      ? await click(win, `[data-testid="review-history-row-${firstRow}"]`)
      : false;
    if (!wentHome) {
      failure("the index's first row could not be pressed");
    } else {
      await waitFor(
        win,
        `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(baseWeek)}`,
        "the index to bring the page back to the open week",
      );
    }
    await frames(win);
    const back = await sample(win);
    checks.picker.back = {
      period: back.periodData,
      currentRow: back.index?.rows.find((row) => row.current)?.period ?? null,
    };
    if (back.periodData !== baseWeek) {
      failure(
        `the index did not bring the page back to the open week: ended on ${JSON.stringify(back.periodData)}, expected ${JSON.stringify(baseWeek)}`,
      );
    }
    if (checks.picker.back.currentRow !== baseWeek) {
      failure(
        `the index marks ${JSON.stringify(checks.picker.back.currentRow)} current while the page is on ${JSON.stringify(baseWeek)}`,
      );
    }
    // One row back: the week before the open one, which the rig's vault holds.
    const earlierRow = back.index?.rows[1]?.period ?? null;
    if (!earlierRow) {
      failure("the index has no earlier row to press");
    } else {
      await click(win, `[data-testid="review-history-row-${earlierRow}"]`);
      await waitFor(
        win,
        `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(earlierRow)}`,
        "the index to move the page to the earlier week",
      );
      await frames(win);
      const earlier = await sample(win);
      checks.picker.earlier = {
        period: earlier.periodData,
        currentRow: earlier.index?.rows.find((row) => row.current)?.period ?? null,
      };
      if (earlier.periodData !== earlierRow) {
        failure("pressing an earlier row did not move the page to that week");
      }
      if (checks.picker.earlier.currentRow !== earlierRow) {
        failure("the earlier week's row is not marked current after pressing it");
      }
      // Back home for the rest of the run.
      await click(win, `[data-testid="review-history-row-${baseWeek}"]`);
      await waitFor(
        win,
        `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(baseWeek)}`,
        "the page to come back to the open week",
      );
    }
  }

  // This is the second Finance Start, and the first wrote the figures already:
  // with the window and as-of fixed, the pass has nothing to change, so the notice
  // must not claim a fill it did not do.
  if (started.notice && /filled \d+ figure/i.test(started.notice)) {
    failure(`the second start claimed to fill the figures again: ${JSON.stringify(started.notice)}`);
  }
  if (!started.notice || !/chat/i.test(started.notice)) {
    failure(`the page did not say the interview opened: ${JSON.stringify(started.notice)}`);
  }
  if (started.markDoneLabel !== "Mark Finance review complete") {
    failure(`the mark-done button reads ${JSON.stringify(started.markDoneLabel)}, expected the Finance form`);
  }
  const twice = await fileBody(win);
  checks.startedTwiceBody = twice;
  if (twice !== filledBody) {
    failure("a second start rewrote the figure blocks it had already written");
  }
  for (const marker of FIGURE_MARKERS) {
    if (occurrences(twice, marker) !== 1) {
      failure(`a second start appended a second ${marker}`);
    }
  }
  for (const value of FIGURE_VALUES) {
    if (occurrences(twice, value) !== 1) {
      failure(`a second start appended the figure value ${JSON.stringify(value)} again`);
    }
  }
  // Completing the area completes ONLY that area: the rail says so, and the file
  // it is reading says so — one scope `done`, not the file locked.
  await click(win, '[data-testid="review-mark-done"]');
  await waitForRailStatus(win, "financial", "Done");
  await frames(win);
  const financeDone = await sample(win);
  checks.financeDone = financeDone;
  checks.financeDoneRail = railState(financeDone);
  if (financeDone.notice && !/Finance review complete/.test(financeDone.notice)) {
    failure(`finishing Finance said ${JSON.stringify(financeDone.notice)}`);
  }
  if (!String(financeDone.progress ?? "").includes(`2 of ${TOTAL_AREAS} areas done`)) {
    failure(`the progress after Finance reads ${JSON.stringify(financeDone.progress)}, expected 2 of ${TOTAL_AREAS}`);
  }
  const scopesAfterFinance = await fileScopes(win);
  checks.scopesAfterFinance = scopesAfterFinance;
  if (scopesAfterFinance.financial?.status !== "done") {
    failure(`the review file's financial scope is ${JSON.stringify(scopesAfterFinance.financial)}, expected done`);
  }
  if (await fileLocked(win)) failure("marking one area done locked the whole file");

  // ── 8. finish the remaining areas; the last one unlocks the life review ──
  // Each remaining row starts its own scope and then completes it. The progress
  // line must count up, and the area that is last must be the one that lifts the
  // Life review's gate — not any earlier one.
  const remaining = [
    { slug: "mind", name: "Mind" },
    { slug: "business", name: "Business" },
    { slug: "relationships", name: "Relationships" },
  ];
  let completed = 2; // Health (fixture) and Finance.
  for (const area of remaining) {
    const expectedStarts = 1 + remaining.findIndex((r) => r.slug === area.slug);
    await click(win, `[data-testid="review-tab-${area.slug}"]`);
    await waitFor(
      win,
      `(() => {
        const sheet = document.querySelector('[data-testid="review-placeholder"]');
        const start = document.querySelector('[data-testid="review-start"]');
        return Boolean(sheet) && (start?.textContent ?? "").includes(${JSON.stringify(area.name)});
      })()`,
      `the unwritten ${area.name} page`,
    );
    const unstarted = await sample(win);
    checks[`unstarted${area.name}`] = unstarted;
    if (unstarted.emptyPresent !== true) {
      failure(`the ${area.name} page that nobody started drew no sheet`);
    }
    for (const heading of ["Look-back", "Keep", "Change", "Next-period intent"]) {
      if (!String(unstarted.placeholder ?? "").includes(heading)) {
        failure(`the unwritten ${area.name} page is missing ${heading}`);
      }
    }
    for (const prompt of ["What happened.", "What to keep.", "What to change.", "What the next period is for."]) {
      if (!String(unstarted.placeholder ?? "").includes(prompt)) {
        failure(`the unwritten ${area.name} page is missing the prompt ${JSON.stringify(prompt)}`);
      }
    }
    if (unstarted.status !== "Not started") {
      failure(`the unwritten ${area.name} page reads ${JSON.stringify(unstarted.status)}`);
    }
    if (unstarted.startLabel !== `Start the ${area.name} review`) {
      failure(`the unwritten ${area.name} page offers ${JSON.stringify(unstarted.startLabel)}`);
    }
    if (unstarted.layout?.editor) {
      failure(`the unwritten ${area.name} page drew an editor`);
    }
    if (unstarted.tabSeat == null || unstarted.tabSeat.overlap) {
      failure(
        `the ${area.name} deck does not sit beside or above its page (gap ${JSON.stringify(unstarted.tabSeat?.gap)}, beside ${JSON.stringify(unstarted.tabSeat?.beside)})`,
      );
    }
    await click(win, '[data-testid="review-start"]');
    await waitFor(
      win,
      `(window.reviewRigStarts ?? []).length === ${expectedStarts + 1}`,
      `the ${area.name} review session to be requested`,
    );
    await frames(win);
    const areaStart = await sample(win);
    const areaStarts = await setHarness(win, "window.reviewRigStarts");
    const last = areaStarts[areaStarts.length - 1];
    checks[`started${area.name}`] = { page: areaStart, start: last };
    if (last?.scope !== area.slug) {
      failure(`the ${area.name} row started scope ${JSON.stringify(last?.scope)}`);
    }
    if (!String(last?.kickoff).includes(`scope "${area.slug}"`)) {
      failure(`the ${area.name} kickoff does not name its own scope: ${JSON.stringify(last?.kickoff)}`);
    }
    if (activeScope(areaStart) !== area.slug) {
      failure(`the ${area.name} row left the selected row on ${JSON.stringify(activeScope(areaStart))}`);
    }
    if (areaStart.markDoneLabel !== `Mark ${area.name} review complete`) {
      failure(`the mark-done button reads ${JSON.stringify(areaStart.markDoneLabel)}`);
    }
    await click(win, '[data-testid="review-mark-done"]');
    await waitForRailStatus(win, area.slug, "Done");
    await frames(win);
    completed += 1;
    const donePage = await sample(win);
    checks[`completed${area.name}`] = donePage;
    const expectedProgress =
      completed === TOTAL_AREAS ? "Every area is reviewed" : `${completed} of ${TOTAL_AREAS} areas done`;
    if (!String(donePage.progress ?? "").includes(expectedProgress)) {
      failure(
        `the progress after ${area.name} reads ${JSON.stringify(donePage.progress)}, expected ${expectedProgress}`,
      );
    }
    const isLast = area.slug === remaining[remaining.length - 1].slug;
    if (isLast) {
      if (!String(donePage.notice ?? "").includes(`${area.name} review complete`)) {
        failure(`finishing the last area said ${JSON.stringify(donePage.notice)}, not that it completed`);
      }
      if (!/Every area is reviewed/i.test(String(donePage.hint))) {
        failure(`the progress line after the last area reads ${JSON.stringify(donePage.hint)}`);
      }
      if (donePage.lifeStatus !== "In progress") {
        failure(`the Life review's status reads ${JSON.stringify(donePage.lifeStatus)}, expected "In progress" (the file's overall scope is planted but unstarted)`);
      }
    } else if (!String(donePage.notice).includes(`${area.name} review complete`)) {
      failure(`finishing ${area.name} said ${JSON.stringify(donePage.notice)}`);
    }
  }
  const allDone = await sample(win);
  checks.allDone = allDone;
  checks.allDoneRail = railState(allDone);
  // Every area is done, but the Overall page has not been marked complete or
  // locked yet: the Past reviews row must remain a draft carrying 5/5.
  {
    const currentRow = (allDone.index?.rows ?? []).find((row) => row.current) ?? null;
    if (currentRow && currentRow.status === "done") {
      failure("Past reviews ticked the week done before the Overall review was completed");
    }
    if (currentRow && currentRow.status === "draft" && currentRow.progress !== `${TOTAL_AREAS}/${TOTAL_AREAS}`) {
      failure(
        `the all-areas-done Past reviews row reads progress ${JSON.stringify(currentRow.progress)}, expected ${TOTAL_AREAS}/${TOTAL_AREAS}`,
      );
    }
  }
  if (!/Every area is reviewed/.test(String(allDone.progress))) {
    failure(`every area is done but the progress reads ${JSON.stringify(allDone.progress)}`);
  }
  for (const area of AREA_ROWS) {
    const status = allDone[`${area.slug === "financial" ? "finance" : area.slug}Status`];
    if (status !== "Done") failure(`the ${area.name} row reads ${JSON.stringify(status)} after every area was completed`);
  }
  // The picture is of the checklist, not of the dock the starts opened.
  await foldDock(win);
  await shot(win, "review-life-ready.png");

  // ── 9. the daily review is one general review, with no checklist ─────────
  // The rig is on an area lens (Relationships, pressed in step 8) when it
  // navigates to Daily: the daily page must ignore it — one general review,
  // scope `overall`, and a kickoff that says there are no area sections.
  await setHarness(win, 'window.reviewRigGoto("/review/daily")');
  await waitFor(
    win,
    `(() => {
      const eyebrow = document.querySelector('[data-testid="wing-eyebrow"]');
      return Boolean(eyebrow) && eyebrow.textContent.trim() === "Review / Daily";
    })()`,
    "the daily review page",
  );
  await waitFor(win, `Boolean(document.querySelector('[data-testid="review-empty"]'))`, "the daily empty state");
  await frames(win);
  const dailyOpen = await sample(win);
  checks.dailyOpen = dailyOpen;
  if (dailyOpen.railPresent) failure("the daily review drew an area checklist");
  if (dailyOpen.railButtons.length > 0) {
    failure(`the daily review drew area controls: ${JSON.stringify(dailyOpen.railButtons)}`);
  }
  if (dailyOpen.scopeLine !== null || dailyOpen.scopeName !== null) {
    failure(`the daily review drew a scope line: ${JSON.stringify(dailyOpen.scopeLine)}`);
  }
  if (!dailyOpen.layoutPresent) {
    failure("the daily review has no review-page-layout wrapper");
  }
  checks.dailyColumns = assertColumn(dailyOpen.layout, "on the daily review");
  if (dailyOpen.startLabel !== "Start the interview") {
    failure(`the daily review's empty-state button reads ${JSON.stringify(dailyOpen.startLabel)}`);
  }
  if (dailyOpen.emptyPresent !== true) {
    failure("the daily review did not draw its empty state for a day with no file");
  }
  for (const heading of ["Look-back", "Keep", "Change", "Next-period intent"]) {
    if (!String(dailyOpen.placeholder ?? "").includes(heading)) {
      failure(`the unwritten daily review is missing ${heading}`);
    }
  }
  if (dailyOpen.status !== "Not started") {
    failure(`the unwritten daily review reads ${JSON.stringify(dailyOpen.status)}`);
  }
  if (dailyOpen.layout?.editor) {
    failure("the unwritten daily review drew an editor");
  }
  if (dailyOpen.tabSeat !== null) {
    failure("the daily review seated a tab on a page that has none");
  }
  const dailyStartCount = async () => (await setHarness(win, "window.reviewRigStarts")).length;
  const beforeDaily = await dailyStartCount();
  await click(win, '[data-testid="review-start"]');
  await waitFor(
    win,
    `(window.reviewRigStarts ?? []).length === ${beforeDaily + 1}`,
    "the daily review session to be requested",
  );
  // The daily review is one general page, so its Start writes the overall
  // cross-domain block — there are no area pages for an area figure to land on —
  // and the notice must report what the app wrote rather than read as a clean
  // start.
  await waitFor(
    win,
    `/filled \\d+ figure/.test(document.querySelector(".review-page__notice")?.textContent ?? "")`,
    "the daily Start notice to report the figures it filled",
  );
  await frames(win);
  const dailyStarted = await sample(win);
  checks.dailyStarted = dailyStarted;
  if (!/filled \d+ figure/.test(String(dailyStarted.notice ?? ""))) {
    failure(
      `the daily Start notice did not report the figures it filled: ${JSON.stringify(dailyStarted.notice)}`,
    );
  }
  const dailyStarts = await setHarness(win, "window.reviewRigStarts");
  const dailyStart = dailyStarts[dailyStarts.length - 1];
  checks.dailyStart = dailyStart;
  if (dailyStart?.cadence !== "daily") {
    failure(`the daily start asked for a ${JSON.stringify(dailyStart?.cadence)} review`);
  }
  // The lens was Relationships; a daily review that honoured it would start an
  // area scope. It must start the one general `overall` scope.
  if (dailyStart?.scope !== "overall") {
    failure(`the daily review started scope ${JSON.stringify(dailyStart?.scope)}, expected overall (the lens must be ignored)`);
  }
  if (!String(dailyStart?.kickoff).includes("one general review")) {
    failure(`the daily kickoff does not say it is one general review: ${JSON.stringify(dailyStart?.kickoff)}`);
  }
  if (!String(dailyStart?.kickoff).includes("no area sections")) {
    failure(`the daily kickoff does not say there are no area sections: ${JSON.stringify(dailyStart?.kickoff)}`);
  }
  await waitForDockKickoffs(win, dailyStarts.length);
  const dailyKickoffs = await setHarness(win, "window.reviewRigKickoffs");
  if (!String(dailyKickoffs[dailyKickoffs.length - 1]).includes("no area sections")) {
    failure("the dock was not told the daily review has no area sections");
  }
  const dailyBody = await fileBody(win);
  checks.dailyBody = dailyBody;
  if (!dailyBody.includes("## Look-back")) {
    failure("the daily review file does not hold the overall skeleton");
  }
  if (dailyBody.includes("### ")) {
    failure("the daily review file grew area (###) sections");
  }
  for (const area of AREA_ROWS) {
    if (dailyBody.includes(`## ${area.name}`)) {
      failure(`the daily review file grew a ${area.name} section`);
    }
  }
  // The one general page carries the cross-domain table and no area figure block.
  if (occurrences(dailyBody, OVERALL_OPEN) !== 1 || occurrences(dailyBody, OVERALL_CLOSE) !== 1) {
    failure("the daily review file does not hold the overall metrics block exactly once");
  }
  if (dailyBody.includes("lifequest:metric:")) {
    failure("the daily review file grew an area figure block");
  }
  if (dailyBody.includes(STALE_SNAPSHOT_MARKER)) {
    failure("the daily review file holds an old lifequest:snapshot marker");
  }
  if (!dailyBody.includes("| Health | Training sessions | 3 sessions | 2 sessions | +1 |")) {
    failure("the daily review's overall block does not hold the Health training row");
  }
  if (dailyStarted.tables !== 1) {
    failure(`the daily review drew ${dailyStarted.tables} metrics table(s), expected 1`);
  }
  if (JSON.stringify(dailyStarted.headers) !== JSON.stringify(OVERALL_HEADERS)) {
    failure(`the daily review's metrics table headers are ${JSON.stringify(dailyStarted.headers)}`);
  }
  if (!dailyStarted.boxText.includes("Metrics this period")) {
    failure("the daily review did not print the overall metrics block");
  }
  if (!dailyStarted.boxText.includes("5,000 (ZAR)")) {
    failure("the daily review's overall table did not print the finance rows");
  }
  if (dailyStarted.railPresent || dailyStarted.railButtons.length > 0) {
    failure("the daily review grew a checklist after its interview started");
  }
  if (dailyStarted.markDoneLabel !== "Mark review complete") {
    failure(`the daily review's mark-done button reads ${JSON.stringify(dailyStarted.markDoneLabel)}`);
  }
  if (dailyStarted.boxes !== 1) failure("the started daily review is not one document box");
  await foldDock(win);
  await shot(win, "review-daily.png");

  // ── 9b. the agent fills the open daily review, then marks it complete ──────
  // The reported bug: the companion writes the report as the interview goes and
  // marks the daily review complete with its own tool calls in the main process.
  // The operator is sitting on the page. Before this leg's fix the box kept the
  // skeleton it was opened with until they left the page and came back, and the
  // locked page still offered a Mark-review-complete button although the agent
  // had already marked it. The rig writes and completes that week's file outside
  // the page's bridge and fires main's announcement, the only way a tool call in
  // main reaches the renderer.
  await waitFor(
    win,
    "Boolean(window.reviewRigDataListenerCount && window.reviewRigDataListenerCount() > 0)",
    "the daily page to subscribe to the vault's change signal",
  );
  // A probe on the editor's own DOM node: an update that remounts the page (or a
  // navigation) would lose it, and "the box filled" would then be a story about a
  // rebuilt page rather than about the page that was already open.
  await setHarness(
    win,
    `(() => {
      const box = document.querySelector(".note-live");
      if (!box) return false;
      box.dataset.liveProbe = "kept";
      return true;
    })()`,
  );
  const dailyGetsBefore = await reviewGetCount(win);
  const dailyWritesBefore = (await setHarness(win, "window.reviewRigWrites")).length;
  const filledDaily = `${dailyBody}\n\nA morning walk, a hard afternoon, and an early night.`;
  const dailyWrite = await setHarness(
    win,
    `window.reviewRigAgentWritesBody(${JSON.stringify(filledDaily)})`,
  );
  checks.dailyAgentWrite = dailyWrite;
  if (!dailyWrite || dailyWrite.ok !== true) {
    failure(`the agent's daily report was refused by the rig: ${JSON.stringify(dailyWrite)}`);
  }
  await waitFor(
    win,
    `(document.querySelector(".note-live")?.textContent ?? "").includes("A morning walk")`,
    "the agent's daily report to appear in the open box",
  );
  await frames(win);
  const dailyFilled = await sample(win);
  checks.dailyFilled = dailyFilled;
  checks.dailyFillReReads = (await reviewGetCount(win)) - dailyGetsBefore;
  checks.dailyFillWrites =
    (await setHarness(win, "window.reviewRigWrites")).length - dailyWritesBefore;
  if (!String(dailyFilled.boxText).includes("A morning walk, a hard afternoon")) {
    failure("the agent's daily report never appeared in the open box");
  }
  if (!(checks.dailyFillReReads > 0)) {
    failure("the daily box filled without the page re-reading the review from the vault");
  }
  if (checks.dailyFillWrites !== 0) {
    failure(
      `adopting the agent's report wrote it back to the vault ${checks.dailyFillWrites} time(s)`,
    );
  }
  if (dailyFilled.lockedBadge !== null) {
    failure(
      `the daily review is locked before the agent marked it complete: ${JSON.stringify(dailyFilled.lockedBadge)}`,
    );
  }

  // Now the completion: the file locks, and the page must adopt the final body
  // AND drop the Mark-review-complete button the agent has made redundant.
  const dailyComplete = await setHarness(win, 'window.reviewRigAgentMarksDone("overall")');
  checks.dailyAgentComplete = dailyComplete;
  if (!dailyComplete || dailyComplete.ok !== true) {
    failure(`the agent's daily completion was refused by the rig: ${JSON.stringify(dailyComplete)}`);
  }
  await waitFor(
    win,
    `(document.querySelector(".review-page__lock-badge")?.textContent ?? "").trim() === "Locked"`,
    "the daily review's locked badge",
  );
  await waitFor(
    win,
    `!document.querySelector('[data-testid="review-mark-done"]')`,
    "the mark-done button to leave the locked daily review",
  );
  await frames(win);
  const dailyLocked = await sample(win);
  checks.dailyLocked = dailyLocked;
  checks.dailyLockedBody = await fileBody(win);
  checks.dailyProbe = await setHarness(
    win,
    `document.querySelector(".note-live")?.dataset.liveProbe ?? null`,
  );
  if (dailyLocked.lockedBadge !== "Locked") {
    failure(`the locked daily review shows ${JSON.stringify(dailyLocked.lockedBadge)} instead of Locked`);
  }
  if (dailyLocked.markDoneLabel !== null) {
    failure(
      `the locked daily review still offers a mark-done button: ${JSON.stringify(dailyLocked.markDoneLabel)}`,
    );
  }
  if (!dailyLocked.unlockPresent) failure("the locked daily review offers no way to unlock it");
  if (dailyLocked.readOnly !== true) failure("the locked daily review's box is not read-only");
  if (!String(dailyLocked.boxText).includes("A morning walk, a hard afternoon")) {
    failure(
      `the locked daily review's box lost the report the agent wrote: ${JSON.stringify(String(dailyLocked.boxText).slice(0, 200))}`,
    );
  }
  if (checks.dailyProbe !== "kept") {
    failure("the locked daily review was remounted: the open page's own box is gone");
  }
  if (!(await fileLocked(win))) {
    failure("the daily review's file is not locked after the agent finished it");
  }
  await shot(win, "review-daily-complete.png");

  // ── 10. back on the weekly review: no second view, and the rules work ────
  // The daily review ignored the lens but did not consume it: the weekly page is
  // still on the area that was pressed last, which is the whole point of the
  // title-bar lens surviving a page that has no areas.
  await setHarness(win, 'window.reviewRigGoto("/review/weekly")');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-tabs"]'))`,
    "back on the weekly review",
  );
  // The rail is drawn outside the loaded-record branch, so its presence only says
  // the weekly route rendered. The box is drawn once the period's review has been
  // read; wait for it, or a sample can catch the loading paint and read a
  // heading-less skeleton — the transient this leg used to fail on.
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-editor"]'))`,
    "the weekly review's box to load",
  );
  await frames(win);
  const back = await sample(win);
  checks.back = back;
  if (activeScope(back) !== "relationships") {
    failure(
      `returning to the weekly review left the selected row on ${JSON.stringify(activeScope(back))}, expected relationships`,
    );
  }
  if (back.markDoneLabel !== "Mark Relationships review complete") {
    failure(`the weekly mark-done button reads ${JSON.stringify(back.markDoneLabel)}`);
  }
  // The box is the page: there is no Document/Preview pair to switch between,
  // and no second surface of the file. The operator-written parts live on the
  // Overall page, so read that page before claiming the box kept them.
  const modeButtons = await setHarness(
    win,
    `Array.from(document.querySelectorAll('[data-testid^="review-mode-"]')).map((el) => el.getAttribute("data-testid"))`,
  );
  checks.modeButtons = modeButtons;
  if (back.modes.length !== 0) {
    failure(`the review page still offers view controls: ${JSON.stringify(back.modes)}`);
  }
  if (modeButtons.length > 0) {
    failure(`the review page still has view buttons: ${JSON.stringify(modeButtons)}`);
  }
  if (back.previewShown) failure("the review page still draws a Preview surface");
  await click(win, '[data-testid="review-tab-overall"]');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-editor"]'))`,
    "the Overall page's box",
  );
  await frames(win);
  const overallBack = await sample(win);
  checks.overallBack = overallBack;
  if (!String(overallBack.boxText).includes("A note outside the skeleton.")) {
    failure("the one box dropped a section the operator wrote");
  }
  if (!String(overallBack.boxText).includes("alpha beta gamma")) {
    failure("the one box dropped the heading the operator wrote");
  }
  assertRail(overallBack, "back on the weekly review", {
    statuses: {
      health: "Done",
      mind: "Done",
      financial: "Done",
      business: "Done",
      relationships: "Done",
    },
    progress: "Every area is reviewed",
    lifeStatus: "In progress",
    lifeEnabled: true,
  });
  // The cadence's own rules: read from the page, written from the page.
  await click(win, '[data-testid="review-skill-toggle"]');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-skill-editor"]'))`,
    "the rules panel",
  );
  await waitFor(
    win,
    `(document.querySelector('[data-testid="review-skill-editor"]')?.textContent ?? "").includes("Standing rules for this cadence's review sessions")`,
    "the cadence's rules to arrive",
  );
  const rules = await sample(win);
  checks.rules = rules;
  if (!(rules.skillValue ?? "").includes("Standing rules for this cadence's review sessions")) {
    failure(`the rules panel did not show the cadence's rules: ${JSON.stringify(rules.skillValue)}`);
  }
  await foldDock(win);
  await shot(win, "review-rules.png");
  const nextRules = "# Weekly review skill\n\n- Always ask about sleep.\n";
  await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-testid="review-skill-editor"] textarea')
      ?? document.querySelector('[data-testid="review-skill-editor"] [data-note-block]');
    if (!el) return false;
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    return true;
  })()`);
  await waitFor(win, `Boolean(document.querySelector('[data-testid="review-skill-editor"] textarea'))`, "the rules writing line");
  await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-testid="review-skill-editor"] textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(nextRules)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.value;
  })()`);
  await click(win, '[data-testid="review-skill-save"]');
  await waitFor(
    win,
    "(window.reviewRigSkillWrites ?? []).length > 0",
    "the rules write to reach the bridge",
  );
  const skillWrites = await setHarness(win, "window.reviewRigSkillWrites");
  checks.skillWrites = skillWrites;
  if (skillWrites.length !== 1) failure(`the rules were written ${skillWrites.length} times`);
  if (!String(skillWrites[0] ?? "").includes("Always ask about sleep.")) {
    failure(`the rules write carried ${JSON.stringify(skillWrites[0])}`);
  }
  await click(win, '[data-testid="review-skill-toggle"]');
  await waitFor(
    win,
    `!document.querySelector('[data-testid="review-skill-editor"]')`,
    "the rules panel to fold away",
  );

  // ── 11. the life review: summarise across the areas, then lock the file ──
  // The daily review also started scope `overall`, so the wait is for a NEW
  // session at the next index, not merely for the last one to be `overall`.
  const startsBeforeLife = (await setHarness(win, "window.reviewRigStarts")).length;
  await click(win, '[data-testid="review-tab-overall"]');
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-start"]'))`,
    "the Overall page's Start button",
  );
  await click(win, '[data-testid="review-start"]');
  await waitFor(
    win,
    `(window.reviewRigStarts ?? []).length === ${startsBeforeLife + 1} &&
      window.reviewRigStarts[${startsBeforeLife}].scope === "overall"`,
    "the life review session to be requested",
  );
  await frames(win);
  const lifeStarted = await sample(win);
  checks.lifeStarted = lifeStarted;
  const lifeStarts = await setHarness(win, "window.reviewRigStarts");
  const lifeStart = lifeStarts[lifeStarts.length - 1];
  checks.lifeStart = lifeStart;
  if (lifeStart?.scope !== "overall") {
    failure(`the Life review row started scope ${JSON.stringify(lifeStart?.scope)}`);
  }
  // The life review is the summary pass: its kickoff must tell the companion to
  // read across the area sections, not to write one of them.
  if (!String(lifeStart?.kickoff).includes("whole-life review")) {
    failure(`the life-review kickoff is not the whole-life one: ${JSON.stringify(lifeStart?.kickoff)}`);
  }
  if (!String(lifeStart?.kickoff).includes("area")) {
    failure(`the life-review kickoff does not speak about the areas: ${JSON.stringify(lifeStart?.kickoff)}`);
  }
  await waitForDockKickoffs(win, lifeStarts.length);
  const lifeKickoffs = await setHarness(win, "window.reviewRigKickoffs");
  if (!String(lifeKickoffs[lifeKickoffs.length - 1]).includes("whole-life review")) {
    failure("the dock was not sent the whole-life kickoff");
  }
  if (lifeStarted.lifeStatus !== "In progress") {
    failure(`the Life review's status while it is being worked reads ${JSON.stringify(lifeStarted.lifeStatus)}`);
  }
  if (activeScope(lifeStarted) !== "overall") {
    failure(`the life review left the selected row on ${JSON.stringify(activeScope(lifeStarted))}`);
  }
  if (lifeStarted.markDoneLabel !== "Mark life review complete") {
    failure(`the life review's mark-done button reads ${JSON.stringify(lifeStarted.markDoneLabel)}`);
  }
  // The overall page shows the cross-domain table the Start wrote: the Health
  // event metric and the three Finance definitions, with the as-of instant and
  // the previous window under it. It is a table, not pipes printed as prose.
  if (lifeStarted.tables !== 1) {
    failure(`the overall page drew ${lifeStarted.tables} metrics table(s), expected 1`);
  }
  if (JSON.stringify(lifeStarted.headers) !== JSON.stringify(OVERALL_HEADERS)) {
    failure(`the overall page's metrics table headers are ${JSON.stringify(lifeStarted.headers)}`);
  }
  const overallText = String(lifeStarted.boxText);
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
    if (!overallText.includes(cell)) {
      failure(`the overall page's metrics table is missing ${JSON.stringify(cell)}`);
    }
  }
  if (!overallText.includes("Metrics this period")) {
    failure("the overall page did not print the metrics block's heading");
  }
  if (
    !overallText.includes(
      "As of 2026-10-18 08:00 · Previous period: 2026-10-05 → 2026-10-11",
    )
  ) {
    failure("the overall metrics block does not print the as-of instant and previous window");
  }
  if (overallText.includes("| --- |")) {
    failure("the overall metrics table is painted as markdown pipes");
  }
  if (overallText.includes("lifequest:metrics")) {
    failure("the overall metrics marker is printed in the review");
  }
  // Marking it complete is the only thing that locks the file. Every rail row
  // must be dead afterwards, and a write through the bridge must be refused.
  await click(win, '[data-testid="review-mark-done"]');
  await waitFor(
    win,
    `(document.querySelector(".review-page__lock-badge")?.textContent ?? "").trim() === "Locked"`,
    "the locked badge",
  );
  await waitForRailStatus(win, "overall", "Done");
  await frames(win);
  const locked = await sample(win);
  checks.locked = locked;
  checks.lockedRail = railState(locked);
  if (locked.lockedBadge !== "Locked") failure("the review did not show its Locked badge");
  if (locked.lifeStatus !== "Done") failure(`the Life review's status reads ${JSON.stringify(locked.lifeStatus)}`);
  if (!/Review complete/.test(String(locked.progress))) {
    failure(`the locked review's progress reads ${JSON.stringify(locked.progress)}`);
  }
  // Reading is still the point on a locked review: every tab keeps switching,
  // and only the authoring controls are gone.
  if (locked.railButtons.length !== RAIL_ROWS.length) {
    failure(`the locked review does not offer every page tab: ${JSON.stringify(locked.railButtons)}`);
  }
  if (locked.actions.includes("Start review")) {
    failure("the locked review still offers Start review");
  }
  if (!locked.unlockPresent) failure("the locked review offers no way to unlock it");
  // The page's own Mark-done call is what locked this file; the button must not
  // survive it, or it offers to re-mark a review that is already final.
  if (locked.markDoneLabel !== null) {
    failure(`the locked review still offers a mark-done button: ${JSON.stringify(locked.markDoneLabel)}`);
  }
  if (locked.status !== "Locked") failure(`the page's status line reads ${JSON.stringify(locked.status)}`);
  // Reading is still the point on a locked review: every tab keeps switching, and
  // the Finance page still shows the figures the app wrote before the lock.
  await click(win, '[data-testid="review-tab-financial"]');
  await waitFor(
    win,
    `(document.querySelector(".note-live")?.textContent ?? "").includes("5,000 (ZAR)")`,
    "the locked Finance page's figures",
  );
  await frames(win);
  const lockedFinance = await sample(win);
  checks.lockedFinance = lockedFinance;
  for (const title of FIGURE_TITLES) {
    if (!String(lockedFinance.boxText).includes(title)) {
      failure(`the locked Finance page lost the figure ${JSON.stringify(title)}`);
    }
  }
  if (lockedFinance.tables !== 0) {
    failure("the locked Finance page drew the overall metrics table");
  }
  await click(win, '[data-testid="review-tab-overall"]');
  // The editor was edited during the walk above, so the seeded prose is not a
  // stable marker; the app-written cross-domain table is. Waiting for it also
  // proves the frozen figures survive the lock on the page that owns them.
  await waitFor(
    win,
    `(document.querySelector(".note-live")?.textContent ?? "").includes("Metrics this period")`,
    "the locked Overall page",
  );
  if (!(await fileLocked(win))) failure("the file is not locked after the life review was marked complete");
  const lockedScopes = await fileScopes(win);
  checks.lockedScopes = lockedScopes;
  if (lockedScopes.overall?.status !== "done") {
    failure(`the review file's overall scope is ${JSON.stringify(lockedScopes.overall)}, expected done`);
  }
  // The lock is on the FILE, not only on the badge: a write attempted through
  // the bridge is refused, and the body does not move.
  const period = String(lifeStart?.period ?? "");
  const refusedWrite = await win.webContents.executeJavaScript(
    `window.lifequest.reviewWrite("weekly", ${JSON.stringify(period)}, "tampered after lock").then((r) => r.ok === false && typeof r.error === "string")`,
  );
  checks.refusedWrite = refusedWrite;
  if (refusedWrite !== true) failure("a write to the locked review was accepted");
  const lockedBody = await fileBody(win);
  checks.lockedBody = lockedBody;
  if (lockedBody.includes("tampered after lock")) failure("the refused write reached the locked review file");
  for (const area of AREA_ROWS) {
    if (occurrences(lockedBody, `\n## ${area.name}\n`) !== 1) {
      failure(`the locked review holds ${occurrences(lockedBody, `\n## ${area.name}\n`)} ${area.name} sections, expected 1`);
    }
  }
  for (const marker of FIGURE_MARKERS) {
    if (occurrences(lockedBody, marker) !== 1) {
      failure(`the lock changed the figure block ${marker}`);
    }
  }
  if (occurrences(lockedBody, OVERALL_OPEN) !== 1 || occurrences(lockedBody, OVERALL_CLOSE) !== 1) {
    failure("the locked review does not hold the overall metrics block exactly once");
  }
  if (lockedBody.includes(STALE_SNAPSHOT_MARKER)) {
    failure("the locked review holds an old lifequest:snapshot marker");
  }
  for (const value of FIGURE_VALUES) {
    if (!lockedBody.includes(value)) {
      failure(`the locked review lost the figure value ${JSON.stringify(value)}`);
    }
  }
  if (
    !lockedBody.includes(
      "As of 2026-10-18 08:00 · Source: the finance:transactions database",
    )
  ) {
    failure("the locked review's figures lost their as-of instant and source");
  }

  // ── 12. an agent's mark reaches the checklist of the OPEN page ────────────
  // The reported bug: the companion finishes an interview and marks the area (or
  // the life review) done with its own tool call in the main process. The
  // operator is already on the review page, and the checklist stayed stale until
  // they left it and came back. This leg walks to the previous, still-open week
  // so the current week's locked story is untouched, leaves the page there, and
  // changes that week's file the way the agent's tool does — outside the page's
  // bridge — then fires main's change announcement.
  const liveRow = await olderIndexPeriod(win);
  if (!liveRow) failure("the index has no earlier period to open");
  await click(win, `[data-testid="review-history-row-${liveRow}"]`);
  await waitFor(
    win,
    `document.querySelector('[data-testid="review-period"]')?.dataset.period !== ${JSON.stringify(period)}`,
    "the page to move to the previous week",
  );
  await waitForRailStatus(win, "financial", "In progress");
  await waitFor(
    win,
    "Boolean(window.reviewRigDataListenerCount && window.reviewRigDataListenerCount() > 0)",
    "the page to subscribe to the vault's change signal",
  );
  await frames(win);
  const livePeriod = String(await pagePeriod(win));
  const beforeLive = await sample(win);
  checks.liveBefore = beforeLive;
  checks.livePeriod = livePeriod;
  checks.liveDataListeners = await setHarness(win, "window.reviewRigDataListenerCount()");
  if (!(checks.liveDataListeners > 0)) {
    failure(
      "the review page does not listen to the vault's change signal, so an agent's mark can never reach the open checklist",
    );
  }
  // A probe on the editor's own DOM node: a reload, a remount or a navigation
  // would lose it, and "the checklist updated" would then be a story about a
  // rebuilt page rather than about the page that was already open.
  await setHarness(
    win,
    `(() => {
      const box = document.querySelector(".note-live");
      if (!box) return false;
      box.dataset.liveProbe = "kept";
      return true;
    })()`,
  );
  const getsBefore = await reviewGetCount(win);

  const financeMark = await setHarness(win, 'window.reviewRigAgentMarksDone("financial")');
  checks.liveFinanceMark = financeMark;
  if (!financeMark || financeMark.ok !== true) {
    failure(`the agent's Finance mark was refused by the rig: ${JSON.stringify(financeMark)}`);
  }
  await waitForRailStatus(win, "financial", "Done");
  await frames(win);
  const liveFinance = await sample(win);
  checks.liveFinance = liveFinance;
  const getsAfter = await reviewGetCount(win);
  checks.liveReReads = getsAfter - getsBefore;
  if (!(getsAfter > getsBefore)) {
    failure(
      "the checklist flipped without the page re-reading the review — the new state was handed to it, not read from the vault",
    );
  }
  if (liveFinance.periodData !== livePeriod) {
    failure(
      `the agent's mark moved the page to ${JSON.stringify(liveFinance.periodData)}, from ${JSON.stringify(livePeriod)}`,
    );
  }
  if (!String(liveFinance.progress ?? "").includes(`2 of ${TOTAL_AREAS} areas done`)) {
    failure(
      `the live progress after the agent's Finance mark reads ${JSON.stringify(liveFinance.progress)}, expected 2 of ${TOTAL_AREAS}`,
    );
  }
  if (liveFinance.financeStatus !== "Done") {
    failure(`the Finance row reads ${JSON.stringify(liveFinance.financeStatus)} after the agent marked it done`);
  }
  if (liveFinance.mindStatus !== "Not started") {
    failure(`the Mind row reads ${JSON.stringify(liveFinance.mindStatus)} although the agent touched only Finance`);
  }
  const liveProbe = await setHarness(
    win,
    `document.querySelector(".note-live")?.dataset.liveProbe ?? null`,
  );
  checks.liveProbe = liveProbe;
  if (liveProbe !== "kept") failure("the live update replaced the page instead of updating it");
  await shot(win, "review-live-tabs.png");

  // The Life review's gate lifts on LIVE marks too. The remaining areas have no
  // scope on this week — nobody started them — so the rig first creates them the
  // way the operator's own row press does (`review:ensure`, a write main
  // announces), and then the agent finishes each one.
  for (const slug of ["mind", "business", "relationships"]) {
    await win.webContents.executeJavaScript(
      `window.lifequest.reviewEnsure("weekly", ${JSON.stringify(livePeriod)}, ${JSON.stringify(slug)})`,
    );
  }
  await setHarness(win, "window.reviewRigAnnounceDataChange()");
  for (const slug of ["mind", "business", "relationships"]) {
    await waitForRailStatus(win, slug, "In progress");
    const marked = await setHarness(win, `window.reviewRigAgentMarksDone(${JSON.stringify(slug)})`);
    if (!marked || marked.ok !== true) {
      failure(`the agent's ${slug} mark was refused by the rig: ${JSON.stringify(marked)}`);
    }
    await waitForRailStatus(win, slug, "Done");
  }
  await waitFor(
    win,
    `(document.querySelector('[data-testid="review-progress"]')?.textContent ?? "").includes("Every area is reviewed")`,
    "the live marks to count up",
  );
  await frames(win);
  const liveGated = await sample(win);
  checks.liveGated = liveGated;
  if (!/Every area is reviewed/i.test(String(liveGated.hint))) {
    failure(`the progress line after the agent finished every area reads ${JSON.stringify(liveGated.hint)}`);
  }
  if (liveGated.lifeStatus !== "In progress") {
    failure(`the Life review's live status reads ${JSON.stringify(liveGated.lifeStatus)}, expected "In progress"`);
  }

  // And the life review itself, marked done by the agent, locks the open page —
  // badge, status line, and every rail row dead — with no reload.
  const overallMark = await setHarness(win, 'window.reviewRigAgentMarksDone("overall")');
  checks.liveOverallMark = overallMark;
  if (!overallMark || overallMark.ok !== true) {
    failure(`the agent's life-review mark was refused by the rig: ${JSON.stringify(overallMark)}`);
  }
  await waitFor(
    win,
    `(document.querySelector(".review-page__lock-badge")?.textContent ?? "").trim() === "Locked"`,
    "the live locked badge",
  );
  await waitForRailStatus(win, "overall", "Done");
  await frames(win);
  const liveLocked = await sample(win);
  checks.liveLocked = liveLocked;
  if (liveLocked.lifeStatus !== "Done") {
    failure(`the Life review row reads ${JSON.stringify(liveLocked.lifeStatus)} after the agent completed it`);
  }
  if (liveLocked.status !== "Locked") {
    failure(`the page's status line reads ${JSON.stringify(liveLocked.status)} after the agent locked the review`);
  }
  if (liveLocked.periodData !== livePeriod) {
    failure("the agent's life-review mark navigated the page");
  }
  if (!(await fileLocked(win))) failure("the previous week's file is not locked after the agent completed it");

  // ── 13. a second writer lands under the open page: the draft is kept ─────
  // The page's autosave is a whole-body write. If it does not carry the rev it
  // loaded, it writes the operator's version over the companion's, and the
  // companion's paragraph is gone while the page reports a successful save. The
  // rig writes the file the way the agent's tool does — in the file and with
  // main's change announcement — while the operator's sentence is unsaved in the
  // box. Whichever path notices first (the background read or the autosave's
  // compare-and-swap), the same three things must hold: the file keeps the
  // companion's body, the box keeps the operator's draft, and the page says so.
  //
  // The page is on the previous week's locked review; go one further back, where
  // the rig seeds an unlocked week, so the box is writable and no earlier leg's
  // fixture claims can be disturbed by the write. Wait for the READ to land, not
  // just the header: the old record's box is still on screen while the new file
  // is in flight, and typing into it would be overwritten when the load lands.
  const conflictGetsBefore = (await setHarness(win, "window.reviewRigCalls")).filter(
    (call) => call.startsWith("reviewNotebookGet:"),
  ).length;
  const conflictRow = await olderIndexPeriod(win);
  if (!conflictRow) failure("the index has no second earlier period to open");
  await click(win, `[data-testid="review-history-row-${conflictRow}"]`);
  await waitFor(
    win,
    `(window.reviewRigCalls ?? []).filter((call) => call.startsWith("reviewNotebookGet:")).length > ${conflictGetsBefore}`,
    "the week before's review to be read",
  );
  await frames(win);
  await frames(win);
  const conflictPeriod = await setHarness(
    win,
    `document.querySelector('[data-testid="review-period"]')?.dataset.period ?? null`,
  );
  checks.conflictPeriod = conflictPeriod;
  await openBlock(win, 2);
  await type(win, "Operator sentence while the companion writes.");
  const conflictWritesBefore = (await setHarness(win, "window.reviewRigWrites")).length;
  const beforeRemote = await fileBody(win);
  const remoteBody = beforeRemote.replace("## Keep\n", "## Keep\n\nREMOTE COMPANION SENTENCE.\n");
  const remoteWrite = await setHarness(
    win,
    `window.reviewRigAgentWritesBody(${JSON.stringify(remoteBody)})`,
  );
  checks.conflictRemoteWrite = remoteWrite;
  checks.conflictRemoteBody = remoteBody;
  if (!remoteWrite || remoteWrite.ok !== true) {
    failure(`the companion's write under the open page was refused: ${JSON.stringify(remoteWrite)}`);
  }
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="review-conflict"]'))`,
    "the conflict banner",
  );
  await frames(win);
  const conflicted = await sample(win);
  checks.conflicted = {
    boxText: String(conflicted.boxText),
    banner: await setHarness(
      win,
      `document.querySelector('[data-testid="review-conflict"]')?.textContent ?? null`,
    ),
    reloadPresent: await setHarness(
      win,
      `Boolean(document.querySelector('[data-testid="review-conflict-reload"]'))`,
    ),
    status: conflicted.status,
  };
  const fileAfterConflict = await fileBody(win);
  checks.conflictFile = fileAfterConflict;
  checks.conflictAutosaveAttempted =
    (await setHarness(win, "window.reviewRigWrites")).length > conflictWritesBefore;
  if (fileAfterConflict !== remoteBody) {
    failure(
      `the conflicted autosave overwrote the companion's body: ${JSON.stringify(fileAfterConflict.slice(0, 220))}`,
    );
  }
  if (!String(checks.conflicted.boxText).includes("Operator sentence while the companion writes.")) {
    failure("the conflict threw the operator's draft away");
  }
  if (!String(checks.conflicted.banner).includes("changed on disk")) {
    failure(`the conflict banner does not say what happened: ${JSON.stringify(checks.conflicted.banner)}`);
  }
  // The pause is the guard: after the refusal, the box must stop trying to write
  // its stale body on every keystroke tick.
  const conflictWritesPaused = (await setHarness(win, "window.reviewRigWrites")).length;
  await new Promise((resolve) => setTimeout(resolve, 1_400));
  checks.conflictWritesPaused = [
    conflictWritesPaused,
    (await setHarness(win, "window.reviewRigWrites")).length,
  ];
  if (checks.conflictWritesPaused[1] !== checks.conflictWritesPaused[0]) {
    failure(
      `the conflicted box kept writing: ${checks.conflictWritesPaused[0]} then ${checks.conflictWritesPaused[1]} write(s)`,
    );
  }
  // Reload adopts the file, which is the one resolution the banner offers: the
  // operator re-reads the companion's paragraph and re-applies their own text on
  // top of it rather than either side being silently picked.
  await click(win, '[data-testid="review-conflict-reload"]');
  await waitFor(
    win,
    `!document.querySelector('[data-testid="review-conflict"]')`,
    "the conflict banner to clear on reload",
  );
  await waitFor(
    win,
    `(document.querySelector(".note-live")?.textContent ?? "").includes("REMOTE COMPANION SENTENCE.")`,
    "the file's body to reach the box after reload",
  );
  await frames(win);
  const conflictReloaded = await sample(win);
  checks.conflictReloaded = {
    boxText: String(conflictReloaded.boxText),
    writing: conflictReloaded.editing,
    locked: conflictReloaded.lockedBadge,
  };
  await shot(win, "review-conflict.png");

  // ── 14. the Analytics period link: one period, one page, no params left ──
  // The Analytics matrix's column headers link to
  // `/review/<cadence>?period=<period>[&scope=<area>]`; the Review page is the
  // receiver. It reads that one-shot link once — applies the period it names and
  // the page it names — and then strips both params with a replace, so a back
  // press cannot re-apply them and no other URL state is added. The rig seeds a
  // SECOND weekly notebook, an earlier finished week with prose of its own, so
  // "the page moved to THAT review" is read off the document rather than off a
  // heading the page computes from its own state. The link lands twice, because
  // both doors exist: on the page already mounted (a second click on an Analytics
  // period header) and as a cold mount from another route (the first click, where
  // ReviewPage mounts with the link's period as its first load).
  const beforeLink = await sample(win);
  checks.periodLinkBefore = {
    period: beforeLink.periodData,
    scope: activeScope(beforeLink),
  };
  if (!beforeLink.periodData || checks.periodLinkBefore.scope !== "overall") {
    failure(
      `the deep-link leg did not start on the page the conflict leg left open (the Overall page of an earlier week): ${JSON.stringify(checks.periodLinkBefore)}`,
    );
  }
  // Three weeks back: clear of the two previous weeks the live and conflict legs
  // own, and an earlier period of this same cadence.
  const sealedWeek = shiftWeeks(String(baseWeek), -3);
  const sealed = await setHarness(
    win,
    `window.reviewRigSeedSealedWeek(${JSON.stringify(sealedWeek)})`,
  );
  checks.periodLinkSealed = sealed;
  if (!sealed || sealed.period !== sealedWeek) {
    failure(
      `the rig did not seed the earlier week ${JSON.stringify(sealedWeek)}: ${JSON.stringify(sealed)}`,
    );
  }
  const linkPath = `/review/weekly?period=${sealedWeek}&scope=health`;

  /**
   * Land a pathname+search on the router and wait for the page to strip it.
   *
   * Two location changes are required, not merely an empty search at the end:
   * the URL WITH the params has to have been read and then replaced by the bare
   * path. A link that never applied would leave the search already empty and
   * would otherwise pass for "stripped".
   */
  const landLink = async (path, label) => {
    const before = await setHarness(win, "window.reviewRigLocationChanges?.() ?? 0");
    await setHarness(win, `window.reviewRigGoto(${JSON.stringify(path)})`);
    await waitFor(
      win,
      `(window.reviewRigLocation?.().search ?? null) === "" &&
        (window.reviewRigLocationChanges?.() ?? 0) >= ${before + 2}`,
      `${label} to be applied and its params stripped`,
    );
    const after = await setHarness(win, "window.reviewRigLocationChanges?.() ?? 0");
    const location = await setHarness(win, "window.reviewRigLocation?.() ?? null");
    return { before, after, location };
  };

  /** The page as the deep link left it, read by the same DOM contract as every other leg. */
  const readLinkedPage = async () => {
    await waitFor(
      win,
      `(document.querySelector('[data-testid="review-period"]')?.dataset.period ?? "") === ${JSON.stringify(sealedWeek)}`,
      "the deep link's period",
    );
    await waitForTab(win, "health", "the deep link's Health tab");
    await waitFor(
      win,
      `(document.querySelector(".note-live")?.textContent ?? "").includes(${JSON.stringify(sealed.healthProse)})`,
      "the earlier week's Health page",
    );
    await frames(win);
    const page = await sample(win);
    return {
      period: page.periodData,
      title: page.title,
      scope: activeScope(page),
      locked: page.lockedBadge,
      boxText: String(page.boxText),
    };
  };
  const assertLinked = (label, linked, router) => {
    if (linked.period !== sealedWeek) {
      failure(`the ${label} landed on ${JSON.stringify(linked.period)}, not the week it named`);
    }
    if (linked.title !== sealed.title) {
      failure(
        `the ${label} shows ${JSON.stringify(linked.title)}, not the earlier week's heading ${JSON.stringify(sealed.title)}`,
      );
    }
    if (linked.scope !== "health") {
      failure(`the ${label} selected ${JSON.stringify(linked.scope)}, not the Health page`);
    }
    if (!linked.boxText.includes(sealed.healthProse)) {
      failure(`the ${label} did not load the earlier week's document`);
    }
    if (router.location?.search !== "") {
      failure(
        `the ${label} left its params on the URL: ${JSON.stringify(router.location?.search)}`,
      );
    }
    if (router.location?.pathname !== "/review/weekly") {
      failure(
        `the ${label} left the router on ${JSON.stringify(router.location?.pathname)}`,
      );
    }
  };

  const inPlaceRouter = await landLink(linkPath, "the deep link on the mounted page");
  const linkedInPlace = await readLinkedPage();
  checks.periodLinkInPlace = { ...linkedInPlace, router: inPlaceRouter };
  assertLinked("deep link on the mounted page", linkedInPlace, inPlaceRouter);
  await shot(win, "review-period-link.png");

  // The link as Analytics really sends it: the Review page is not the page that
  // was open. On the way, read that same earlier week's Overall page: it is the
  // second page of the same sealed notebook, and its prose is the fixture's own
  // too, so the week the link opened is a whole review, not a single body.
  await click(win, '[data-testid="review-tab-overall"]');
  await waitForTab(win, "overall", "the Overall tab of the earlier week");
  await waitFor(
    win,
    `(document.querySelector(".note-live")?.textContent ?? "").includes(${JSON.stringify(sealed.prose)})`,
    "the earlier week's Overall page",
  );
  await frames(win);
  const sealedOverall = await sample(win);
  checks.periodLinkSealedOverall = {
    period: sealedOverall.periodData,
    boxText: String(sealedOverall.boxText),
  };
  if (checks.periodLinkSealedOverall.period !== sealedWeek) {
    failure(
      `the earlier week's Overall page reads period ${JSON.stringify(checks.periodLinkSealedOverall.period)}`,
    );
  }
  if (!checks.periodLinkSealedOverall.boxText.includes(sealed.prose)) {
    failure("the earlier week's Overall page did not load its own prose");
  }
  // Now leave for another route and come back to the link from there: that is
  // the cold mount, the way the link really arrives from Analytics. The lens is
  // on Overall now, so `?scope=health` has to select its page on mount.
  await setHarness(win, 'window.reviewRigGoto("/review/daily")');
  await waitFor(
    win,
    `(() => { const el = document.querySelector('[data-testid="wing-eyebrow"]'); return Boolean(el) && el.textContent.trim() === "Review / Daily"; })()`,
    "the daily route before the cold mount",
  );
  const coldRouter = await landLink(linkPath, "the deep link as a cold mount");
  const linkedCold = await readLinkedPage();
  checks.periodLinkCold = { ...linkedCold, router: coldRouter };
  assertLinked("deep link as a cold mount", linkedCold, coldRouter);

  // A period the cadence does not have is ignored: the URL is read and stripped,
  // and the page keeps the period it was on.
  const invalidRouter = await landLink(
    "/review/weekly?period=9999-13-99",
    "an invalid period link",
  );
  await frames(win);
  const invalidPage = await sample(win);
  checks.periodLinkInvalid = {
    requested: "9999-13-99",
    period: invalidPage.periodData,
    search: invalidRouter.location?.search ?? null,
    router: invalidRouter,
  };
  if (checks.periodLinkInvalid.period !== sealedWeek) {
    failure(
      `an invalid ?period= moved the page to ${JSON.stringify(checks.periodLinkInvalid.period)}`,
    );
  }
  if (checks.periodLinkInvalid.search !== "") {
    failure(
      `an invalid ?period= left its param on the URL: ${JSON.stringify(checks.periodLinkInvalid.search)}`,
    );
  }

  // A period whose review window has not opened yet is ignored the same way: it
  // is a period of this cadence (a Monday), so only the "not open" rule stops it.
  const futureWeek = shiftWeeks(String(baseWeek), 8);
  const futureRouter = await landLink(
    `/review/weekly?period=${futureWeek}`,
    "a not-yet-open period link",
  );
  await frames(win);
  const futurePage = await sample(win);
  checks.periodLinkFuture = {
    requested: futureWeek,
    period: futurePage.periodData,
    search: futureRouter.location?.search ?? null,
    router: futureRouter,
  };
  if (checks.periodLinkFuture.requested <= String(baseWeek)) {
    failure(
      `the not-yet-open leg asked for ${JSON.stringify(checks.periodLinkFuture.requested)}, not a period after the open week`,
    );
  }
  if (checks.periodLinkFuture.period !== sealedWeek) {
    failure(
      `a not-yet-open ?period= moved the page to ${JSON.stringify(checks.periodLinkFuture.period)}`,
    );
  }
  if (checks.periodLinkFuture.search !== "") {
    failure(
      `a not-yet-open ?period= left its param on the URL: ${JSON.stringify(checks.periodLinkFuture.search)}`,
    );
  }

  // `?scope=` on its own is the older door external links and the companion use;
  // it must still select its page, on the period the page is already on.
  const scopeRouter = await landLink(
    "/review/weekly?scope=mind",
    "a scope-only link",
  );
  await waitForTab(win, "mind", "the scope-only link's Mind tab");
  await frames(win);
  const scopePage = await sample(win);
  checks.periodLinkScopeOnly = {
    requested: "/review/weekly?scope=mind",
    period: scopePage.periodData,
    scope: activeScope(scopePage),
    search: scopeRouter.location?.search ?? null,
    router: scopeRouter,
  };
  if (checks.periodLinkScopeOnly.period !== sealedWeek) {
    failure(
      `?scope= alone moved the page to ${JSON.stringify(checks.periodLinkScopeOnly.period)}`,
    );
  }
  if (checks.periodLinkScopeOnly.scope !== "mind") {
    failure(
      `?scope= alone selected ${JSON.stringify(checks.periodLinkScopeOnly.scope)}, not the Mind page`,
    );
  }
  if (checks.periodLinkScopeOnly.search !== "") {
    failure(
      `?scope= alone left its param on the URL: ${JSON.stringify(checks.periodLinkScopeOnly.search)}`,
    );
  }

  // ── 15. nothing unexpected, nothing on fire ──────────────────────────────
  const finalStarts = await setHarness(win, "window.reviewRigStarts");
  checks.startsAll = finalStarts;
  const finalKickoffs = await setHarness(win, "window.reviewRigKickoffs");
  checks.kickoffsAll = finalKickoffs;
  const scopeSequence = finalStarts.map((entry) => `${entry.cadence}:${entry.scope}`);
  checks.scopeSequence = scopeSequence;
  const expectedSequence = [
    "weekly:financial",
    "weekly:mind",
    "weekly:business",
    "weekly:relationships",
    "daily:overall",
    "weekly:overall",
  ];
  if (JSON.stringify(scopeSequence) !== JSON.stringify(expectedSequence)) {
    failure(
      `the sessions the page started are ${JSON.stringify(scopeSequence)}, expected ${JSON.stringify(expectedSequence)} (each row its own scope, the day general, the life review last)`,
    );
  }
  await waitFor(
    win,
    `(window.reviewRigKickoffs ?? []).length === ${finalStarts.length}`,
    "every start to hand its kickoff to the dock",
    5_000,
  );
  const kickoffsNow = await setHarness(win, "window.reviewRigKickoffs");
  checks.kickoffsMatched = kickoffsNow.length;
  if (kickoffsNow.length !== finalStarts.length) {
    failure(`${kickoffsNow.length} kickoff(s) reached the dock for ${finalStarts.length} start(s)`);
  }
  // One failed start (the agent-down press) attempted a session without opening
  // one; the successful Finance press is the only finance start.
  const calls = await setHarness(win, "window.reviewRigCalls");
  checks.calls = calls;
  // Every read must name a period of the cadence it asked for. A page that keeps
  // the previous cadence's period for a render reads a review that cannot exist
  // (and here, seeds one), so the bogus read is named rather than left to a
  // timing-dependent sample further up.
  const crossCadenceReads = calls
    .filter((call) => call.startsWith("reviewNotebookGet:"))
    .map((call) => call.split(":"))
    .filter(([, cadence, period]) => !periodBelongsToCadence(cadence, period));
  checks.crossCadenceReads = crossCadenceReads;
  if (crossCadenceReads.length > 0) {
    failure(
      `the page read a review for a period its cadence does not have: ${JSON.stringify(crossCadenceReads)}`,
    );
  }
  const failedFinanceStarts = calls.filter(
    (call) => call === "reviewStartOrResume:weekly:" + period + ":financial",
  ).length;
  checks.failedFinanceStarts = failedFinanceStarts;
  if (failedFinanceStarts !== 2) {
    failure(`the Finance row asked for a session ${failedFinanceStarts} time(s), expected 2 (agent down, then up)`);
  }
  const unexpected = await setHarness(win, "window.reviewRigUnexpectedCalls");
  checks.unexpectedBridgeCalls = unexpected;
  if (unexpected.length > 0) {
    failure(`the page called bridge methods this rig does not model: ${unexpected.join(", ")}`);
  }
  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  // ── 16. more reviews than the deck was drawn for still lay out ────────────
  // The fixture has five areas. A vault can have fifteen, so ten long extra
  // cards are added to the deck: every card must take its own cell, the grid
  // must wrap rather than overflow, and a long name must ellipsize inside its
  // card instead of pushing the card past its column. The extras are removed
  // before the page is sampled again.
  const crowdedTabs = await win.webContents.executeJavaScript(`(() => {
    const tiles = document.querySelector(".review-deck__tiles");
    if (!tiles) return null;
    const extras = Array.from({ length: 10 }, (_, i) => {
      const card = document.createElement("div");
      card.className = "review-deck__tile";
      card.innerHTML =
        '<button type="button" role="tab" class="review-deck__tile-main">' +
        '<span class="review-deck__mark" aria-hidden></span>' +
        '<span class="review-deck__tile-name">An extraordinarily long area review name that could never fit inside one card ' + i + '</span>' +
        "</button>";
      tiles.append(card);
      return card;
    });
    const items = Array.from(tiles.querySelectorAll('[role="tab"]'));
    const boxes = items.map((el) => el.getBoundingClientRect());
    const overlaps = boxes.filter((a, i) =>
      boxes.some(
        (b, j) =>
          i !== j &&
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 &&
          b.top < a.bottom - 0.5,
      ),
    ).length;
    const drowned = boxes.some((b) => b.right > tiles.getBoundingClientRect().right + 1);
    const truncated = items.some((el) => {
      const label = el.querySelector(".review-deck__tile-name");
      return label && label.scrollWidth > label.clientWidth + 1;
    });
    const result = {
      count: items.length,
      rows: new Set(boxes.map((b) => Math.round(b.top))).size,
      overlaps,
      drowned,
      truncated,
    };
    for (const card of extras) card.remove();
    return result;
  })()`);
  checks.crowdedTabs = crowdedTabs;
  if (!crowdedTabs) {
    failure("the review deck was not on the page for the crowded-cards check");
  } else {
    if (crowdedTabs.count !== AREA_ROWS.length + 10) {
      failure(
        `the crowded deck held ${crowdedTabs.count} area cards, not ${AREA_ROWS.length + 10}`,
      );
    }
    if (crowdedTabs.overlaps > 0) {
      failure(`sixteen review cards overlapped in ${crowdedTabs.overlaps} places`);
    }
    if (crowdedTabs.drowned) {
      failure("a review card ran past the deck's own right edge");
    }
    // The ledger column ellipsises a long area name inside its 18rem pane.
    // The flush ribbon is one horizontally scrollable row, so its long names
    // are meant to scroll rather than truncate.
    if (crowdedTabs.rows > 1 && !crowdedTabs.truncated) {
      failure("a long area name did not truncate inside its card");
    }
    if (crowdedTabs.rows === 1 && crowdedTabs.overlaps > 0) {
      failure("the crowded ribbon's tabs overlap instead of sitting in one scrollable row");
    }
  }

  // ── 17. Focused Ribbon: the theme's second review layout ─────────────────
  // The operator's `chrome.reviewLayout` override is the same store
  // Customizations → Review layout writes; setting it and reloading proves
  // the choice paints the alternate reading column and flush ribbon.
  {
    await win.webContents.executeJavaScript(
      `localStorage.setItem("lifequest-chrome-override", JSON.stringify({ reviewLayout: "focused-ribbon" }))`,
    );
    await win.loadURL(`${url}?v=${Date.now()}-focused`);
    await waitFor(win, "Boolean(window.reviewRigReady)", "the focused ribbon render");
    await foldDock(win);
    await waitFor(
      win,
      `(document.querySelector(".shell__content")?.clientWidth ?? 0) > 1050`,
      "the focused sheet to take the window",
    );
    await frames(win);
    await frames(win);
    const focused = await sample(win);
    checks.focusedRibbon = focused;
    if (focused.layout?.reviewLayout !== "focused-ribbon") {
      failure(`the focused render published reviewLayout=${JSON.stringify(focused.layout?.reviewLayout)}`);
    }
    if (focused.railPresent !== true) {
      failure("the focused ribbon did not draw its review checklist ribbon");
    }
    if (!focused.rulesButton || !focused.analyticsLink) {
      failure("the focused ribbon workspace bar is missing Rules or Analytics");
    }
    if (!String(focused.workspaceProgress ?? "").includes(`1 / ${TOTAL_AREAS} areas complete`)) {
      failure(
        `the focused workspace summary reads ${JSON.stringify(focused.workspaceProgress)}, expected 1 / ${TOTAL_AREAS} areas complete`,
      );
    }
    if (!String(focused.tabRow?.count ?? 0) || focused.tabRow.rows !== 1 || focused.tabRow.overlaps > 0) {
      failure(
        `the focused ribbon tabs are not one clean row: ${JSON.stringify(focused.tabRow)}`,
      );
    }
    if (!focused.tabSeat || Math.abs(focused.tabSeat.gap) > 2 || focused.tabSeat.overlap) {
      failure(
        `the focused ribbon is not seated flush atop the sheet: ${JSON.stringify(focused.tabSeat)}`,
      );
    }
    if ((focused.layout?.sheetWidth ?? 0) > 58 * 16 + 1) {
      failure(
        `the focused reading column is ${focused.layout?.sheetWidth}px wide, past its 58rem measure`,
      );
    }
    const focusedReport = layoutReport(focused.layout);
    if (focusedReport.pageLeft !== null && focusedReport.pageRight !== null && focusedReport.innerCentre !== null) {
      const centre = (focusedReport.pageLeft + focusedReport.pageRight) / 2;
      if (Math.abs(centre - focusedReport.innerCentre) > 2) {
        failure(
          `the focused reading column is off the room's centre (${centre} vs ${focusedReport.innerCentre})`,
        );
      }
    }
    const topbarDetails = await win.webContents.executeJavaScript(`(() => {
      const bar = document.querySelector(".review-sheet__topbar");
      if (!bar) return null;
      return {
        present: true,
        scopeName: (bar.querySelector(".review-sheet__scope-name")?.textContent ?? "").trim(),
        hasStart: Boolean(bar.querySelector('[data-testid="review-start"]')),
        hasMarkDone: Boolean(bar.querySelector('[data-testid="review-mark-done"]')),
        hasNext: Boolean(bar.querySelector(".review-sheet__next")),
      };
    })()`);
    checks.focusedTopbar = topbarDetails;
    if (!topbarDetails?.present || !topbarDetails.scopeName || !topbarDetails.hasStart || !topbarDetails.hasMarkDone || !topbarDetails.hasNext) {
      failure(`the focused sheet's contextual top bar is incomplete: ${JSON.stringify(topbarDetails)}`);
    }
    await shot(win, "review-focused-ribbon.png");
    // Return the profile to the default layout so later runs start clean.
    await win.webContents.executeJavaScript(
      `localStorage.removeItem("lifequest-chrome-override")`,
    );
  }

  const report = {
    pass: errors.length === 0,
    failures: errors,
    checks,
    generatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "review.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `[review] ${errors.length === 0 ? "PASS" : "FAIL"} — ${errors.length} failure(s)`,
  );
  for (const message of errors) console.log(`  ✗ ${message}`);
  win.destroy();
  app.exit(errors.length === 0 ? 0 : 1);
}

setTimeout(() => {
  console.error("review rig timed out");
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "review.json"),
    `${JSON.stringify(
      { pass: false, failures: [...errors, "review rig timed out"], checks, generatedAt: new Date().toISOString() },
      null,
      2,
    )}\n`,
  );
  app.exit(1);
}, 120_000);

app
  .whenReady()
  .then(main)
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`review rig threw: ${message}`);
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, "review.json"),
      `${JSON.stringify(
        {
          pass: false,
          failures: [...errors, message],
          checks,
          generatedAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
    );
    app.exit(1);
  });
