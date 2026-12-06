/**
 * Drives the daily-note harness in a real Electron window and turns what the rail
 * and the page actually render into `e2e/artifacts/daily-note.{json,png}`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   node e2e/daily-note.electron.mjs
 *
 * Exit code 0 = every invariant held. The JSON report is the repeatable artifact:
 * same command, same claims, no eyeballing the app required. It ships with
 * pictures of the same run: the day's page holding a written note
 * (`daily-note.png`), the box with one paragraph open as its own markdown
 * (`daily-note-editing.png`), the writing line a save landed in without touching
 * it (`daily-note-midsentence.png`), the Review panel (`daily-note-panel.png`),
 * the journal index's own folder panel with a week opened
 * (`daily-note-history.png`), the rail after leaving Documents for the
 * Dashboard with the section folded (`daily-note-rail-folded.png`), the wide
 * page twice — the index and the box as one
 * centred block with the dock on its shipped side
 * (`daily-note-split-right.png`) and swapped (`daily-note-split-left.png`), and
 * the day's page with a soft-wrapped paragraph open as its writing line, the
 * line the arrow claims walk (`daily-note-arrows.png`).
 *
 * What this rig claims, and what makes each claim falsifiable:
 *
 *  1. The journal is a page inside **Documents**: the Home row is a section whose
 *     fold holds the day's page, indented under it, with an icon, a label and an
 *     href of `#/documents/daily-journal`, and the sub-page is the row that is lit
 *     on this route. The governed shelf's own **Daily Journal** row still exists —
 *     Directly under **Decisions**, in the cordoned group at the foot of the rail —
 *     and its address (`#/notes/focus`) is the quick sheet: it opens today's note
 *     over the page the operator is on. Reading the rail's own
 *     DOM order and hrefs is what makes both facts rather than intentions: move a
 *     row in `NAV_ITEMS` and the arrays this rig reads change.
 *  2. The note is ONE box. The page draws exactly one editor, no split grid and
 *     no preview pane, and at most one paragraph is open as markdown at a time.
 *     Counting the page's own `.note-live` / `.doc-editor__split` /
 *     `.doc-editor__preview` nodes is what makes "one box" falsifiable: put the
 *     second column back and these counts change.
 *  3. There is no save control, and nothing is written by landing on a day: the
 *     page draws no `[data-testid="daily-note-save"]` and the bridge's write
 *     ledger is empty after the first paint. Counting the control and the ledger
 *     is what makes "the day saves itself" falsifiable.
 *  4. The page lands on the local today, and an empty day opens its writing line
 *     with an invitation in it: blank body, "No note for this day yet", Next day
 *     inert (the future is closed) and Prev day live. The day reads as its date
 *     first, with "(Today)" as a parenthetical, and the pager puts Prev day on
 *     the box's leading edge, Next day on its trailing edge and the date on the
 *     box's centre.
 *  5. The day's chrome is the page's own, not the engine's: the earlier-notes
 *     rows paint no fill at rest, carry no bullets, and every button on the page
 *     wears the design's `--radius-control` step rather than a pill. Reading the
 *     *computed* radius and background of those nodes is what makes it
 *     falsifiable — the platform's default button fill is what the operator saw
 *     before this rule existed.
 *  6. Autosave. What is typed reaches the vault with no control pressed, inside
 *     the bridge's own ledger: one write, carrying that day and that body, made
 *     while the page was showing that day. Typing more writes again, and an idle
 *     page writes nothing at all — a write storm is the failure mode of an
 *     autosave, so the ledger is read twice with nothing in between.
 *  7. Live preview. What is typed reaches the file as markdown and the box as
 *     prose, in the same box: the ledger of writes carries `**Live preview**`,
 *     the DOM carries a `<strong>`, and no `*`/`_`/backtick is painted. The
 *     paragraph under the caret is the exception, and it is *its own* markdown —
 *     so opening the second paragraph leaves the first one rendered.
 *  8. That open paragraph sits in the same column the prose it replaced sat in,
 *     so the swap is in place rather than a pane appearing beside it.
 *  9. The write settles: the editor then holds the file's own canonical body, the
 *     status reads "Saved", and the day appears in the journal strip.
 * 10. A save that lands mid-sentence does not disturb the writing line. The
 *     operator paused, so the day was written under their hands: the line is
 *     still the line — open, holding the keystroke they left in it, caret and
 *     all — while the file holds the vault's own trimmed body and the page
 *     writes nothing more until they type again.
 * 11. An existing day loads: Prev day reads that date from the bridge and shows
 *     the seeded body, as prose rather than as an open writing line.
 * 12. A draft typed and cleared before the page writes leaves the day exactly as
 *     it was: no write at all reaches the bridge.
 * 13. Clearing a day that has a note is refused by the vault with a reason, the
 *     operator's draft is kept and the file is untouched — and the refusal is an
 *     *answer*, not a loss, so it does not hold the operator on the day.
 * 14. A write that *fails* is the other thing entirely. Nobody knows what reached
 *     the disk, so the page keeps the operator on the day they were writing until
 *     it lands, and Ctrl+S is the write that releases them.
 * 15. A refused write keeps the operator's draft — all of it — and says so; the
 *     page then stops asking the vault by itself, and Ctrl+S is what retries it.
 * 16. A future-dated file is never offered in the strip, and a file that names no
 *     real day is reported as unreadable where it sits rather than as a link.
 * 17. No bridge call this rig does not model, and no console error.
 * 18. At the default one-column width the box and the strip centre on the page's
 *     own content column, not the window's: the rail and the dock have already
 *     taken their tracks, and a page centred in the window would sit under one of
 *     them. In the two-column layout the header, pager and date ride the box's
 *     column, not the strip's.
 * 19. The box opens at twice the old 16rem floor — 32rem on an empty day — and
 *     its ceiling grew with it, because a day is written at length.
 * 20. The days before this week fold under a `W36 (31 Aug - 6 Sep)` label: the
 *     current week stays open, a folded week mounts no rows, and opening a week
 *     draws its days — including the far day's last-edited stamp.
 * 21. A page wide enough for two columns makes one block of the index and the box
 *     — the Documents page's own arrangement — centred on the page with the strip
 *     on the side away from the dock: as much room before the strip as after the
 *     box, and the gutter between the two as wide as the room between the box and
 *     the dock. Swapping the dock swaps only the strip's side. The header and
 *     pager keep their place over the box.
 * 22. The day's own automation — the built-in Analyze note control — sits on the
 *     box's foot now: inside the compose column's footer, below the editor and
 *     on its trailing edge, level with the autosave line, while Today and the
 *     square focus key keep the title row. It is one step down from the page's
 *     chrome: its label is 0.875rem against the page's 1rem, and its key is
 *     ~35.5px — at least 2px shorter than the title row's square keys — while it
 *     stays a key rather than an outline chip: the page's own square step, the
 *     skin's accent as a filled face and the primitive's bevel and lip. The
 *     whole run is judged in Nous, the palette the operator asked about, because
 *     a control that reads black-on-black in the theme they run is the defect
 *     this claim exists to catch.
 * 23. A skin switch takes the skin it left behind with it. The operator saw
 *     Graphite's raised Analyze key — on the page and on the focus page — wearing
 *     a thin orange halo after switching away from Forge, whose line accent
 *     writes ember-tinted shadows over the shipped ones; Graphite writes none and
 *     used to inherit them. So the rig loads Graphite cold and records its paint,
 *     then loads Forge, switches to Graphite through the titlebar's own menu, and
 *     requires every conditional token *and* every colour painted on those two
 *     keys to match the cold window. `chroma` (the channel spread of the paint,
 *     oklab's a/b included) must stay at zero in the colourless theme, so any
 *     warm ink left behind is a failure rather than a matter of eye.
 * 24. The arrows step a paragraph's VISUAL lines, not its logical newlines. In
 *     the day's own box a long single-line paragraph soft-wraps to W visual
 *     lines; the first W-1 ArrowDown presses keep the same writing line, the
 *     caret moving down it, and only the Wth leaves for the next paragraph at
 *     caret 0. Upward from the paragraph's end the same holds: W-1 presses stay
 *     inside with the caret moving up, and the Wth focuses the paragraph above.
 *     A Shift+Enter hard-broken paragraph whose two logical lines each wrap
 *     steps the same way in both directions — the asymmetric case the operator
 *     reported ("some skip to the bottom going down, go line by line going up;
 *     others do the opposite"). The walk changes no text and writes no new body.
 *     W is measured from the rendered box itself
 *     (`round(scrollHeight / lineHeight)`), never from the handler, so the claim
 *     is about the layout the operator sees rather than the page's own maths.
 *
 * 25. The journal index is ONE framed folder panel, a type step below the page:
 *     a rectangular card with a name band, a three-column header and the file
 *     tree's two shapes — a folder row for every week (the current week drawn as
 *     an open `This week` folder, older weeks as toggles) and a file row for
 *     every day, each indented under its week's folder glyph, unreadable files in
 *     their own group. The panel's heading and
 *     rows are read from their computed type sizes, the frame from its computed
 *     border and surface, each day's glyph must sit to the right of the folder it
 *     belongs to, and every row's box must sit inside the panel's own, so
 *     a loose table floating in the margin, a panel at the page's prose scale, or
 *     a row that escapes its frame all fail here. The artifact is the panel's own
 *     picture, cropped to its frame with a week opened.
 *
 * 26. The rail's sections follow the page. The Documents section opens around
 *     the journal and stays open while the operator moves between the library
 *     and the day; navigating to a page it does not hold — the Dashboard here —
 *     folds it, and coming back opens it again. Read from the rail's own
 *     `data-group-open` and its rendered sub-pages, so a section left unfolded
 *     beside a page it does not hold is the failure this catches.
 *
 * NOT covered here: that the note reaches disk as `notes/daily/{date}.md`, that a
 * second write edits one file, and that a review's period pack reads the window
 * back. Those are the vault-core half, in `daily-note-e2e`, which runs the same
 * writes against a real vault on disk.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing, and reports only which step it was on. A rig runs
// hidden beside every other rig in the suite, so it has to keep painting.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/daily-note.html";
// The palette the operator who asked for this feature runs. The driver names it
// in the URL and the harness persists it before its first render, so the
// screenshots below are the screen they will see, not the product default.
const SKIN = "nous";
const DEFAULT_SIZE = { width: 1280, height: 900 };

/** Read the rail and the page straight off the rendered DOM. */
const SAMPLE = `(() => {
  const text = (sel) => {
    const el = document.querySelector(sel);
    return el ? (el.textContent || "").trim() : null;
  };
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };
  const px = (value) => Number.parseFloat(value) || 0;
  const corners = (el) => {
    const style = getComputedStyle(el);
    return {
      radius: px(style.borderTopLeftRadius),
      height: Math.round(el.getBoundingClientRect().height),
      background: style.backgroundColor,
    };
  };
  // The governed shelf: Notebox, Decisions, Daily Journal, Automations,
  // Customizations. It is
  // the group with its own divider above it, at the foot of the rail, not the
  // wing's list above.
  const governed = document.querySelector('[data-nav-group="governance"]');
  const links = governed
    ? Array.from(governed.querySelectorAll(".nav-rail__link")).map((el) => ({
        label: (el.textContent || "").trim(),
        href: el.getAttribute("href"),
        icon: Boolean(el.querySelector("svg")),
        active: el.classList.contains("nav-rail__link--active"),
      }))
    : [];
  // The Documents section in the Home wing: the row itself (which opens the
  // library), its fold, and the pages the fold holds. The journal is a page in
  // here now, so this is where the rail has to say so.
  const documentsRow = document.querySelector('[data-nav-group-row="documents"]');
  const documents = documentsRow
    ? {
        href: documentsRow.querySelector(".nav-rail__link")?.getAttribute("href") ?? null,
        open: documentsRow.getAttribute("data-group-open"),
        // The fold's own state, read from the control rather than the panel: a
        // disclosure that paints closed must announce closed too.
        expanded:
          documentsRow
            .querySelector(".nav-rail__group-toggle")
            ?.getAttribute("aria-expanded") ?? null,
        fold: Boolean(documentsRow.querySelector(".nav-rail__group-toggle")),
        pages: Array.from(documentsRow.querySelectorAll(".nav-rail__link--sub")).map((el) => ({
          label: (el.textContent || "").trim(),
          href: el.getAttribute("href"),
          icon: Boolean(el.querySelector("svg")),
          active: el.classList.contains("nav-rail__link--active"),
          indent: Math.round(
            el.getBoundingClientRect().left -
              (documentsRow.querySelector(".nav-rail__link")?.getBoundingClientRect().left ?? 0),
          ),
        })),
      }
    : null;
  // The route the harness router is on, so a redirect is read back rather than
  // assumed (the rig mounts MemoryRouter, so the address is not in the window).
  const route = window.dailyNotePath ?? null;
  const box = document.querySelector(".note-live");
  const input = document.querySelector('[data-testid="daily-note-editor-input"]');
  const blocks = box ? Array.from(box.querySelectorAll("[data-note-block]")) : [];
  // What the operator reads as the note: the writing line as the raw markdown it
  // is, every other paragraph as the prose it renders to. An empty paragraph
  // shows its placeholder, which is not part of the note.
  const body = blocks
    .map((el) => {
      const area = el.querySelector("textarea");
      if (area) return area.value;
      if (el.querySelector(".note-live__placeholder")) return "";
      return el.textContent || "";
    })
    .join("\\n\\n")
    .trim();
  const rendered = blocks.filter((el) => !el.querySelector("textarea"));
  const day = document.querySelector('[data-testid="daily-note-day"]');
  const next = document.querySelector('[data-testid="daily-note-next"]');
  const prev = document.querySelector('[data-testid="daily-note-prev"]');
  const status = document.querySelector('[data-testid="daily-note-status"]');
  const historyList = document.querySelector(".daily-note__history-list");
  const historyHeading = document.querySelector(".daily-note__history h2");
  // The font row size is read from a day or, on a Monday with no note written
  // since, from the weekly toggle that is standing in for those days.
  const historyDay = document.querySelector(
    ".daily-note__history-day, .daily-note__week-toggle",
  );
  const cell = (el, sel) => {
    const found = el.querySelector(sel);
    return found ? (found.textContent || "").trim() : null;
  };
  const rows = Array.from(document.querySelectorAll(".daily-note__history-row")).map((el) => {
    const cells = [
      cell(el, ".daily-note__history-date"),
      cell(el, ".daily-note__history-weekday"),
      cell(el, ".daily-note__history-edited"),
    ];
    return {
      // The row as the operator reads it, with the three columns kept apart so a
      // claim can name the one it is about.
      text: cells.filter((value) => value !== null).join(" · "),
      date: cells[0],
      weekday: cells[1],
      edited: cells[2],
      // The day the row stands for, as its file names it.
      isoDate: el.getAttribute("data-date"),
      link: Boolean(el.querySelector("button.daily-note__history-day")),
      current: el.querySelector('[aria-current="true"]') !== null,
    };
  });
  const weeks = Array.from(document.querySelectorAll(".daily-note__week")).map((el) => {
    const toggle = el.querySelector(".daily-note__week-toggle");
    return {
      start: el.getAttribute("data-week"),
      label: toggle
        ? (toggle.querySelector(".daily-note__week-label")?.textContent || "").trim()
        : null,
      count: toggle
        ? (toggle.querySelector(".daily-note__week-count")?.textContent || "").trim()
        : null,
      expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
      rows: el.querySelectorAll(".daily-note__history-row").length,
    };
  });
  // Whether the strip's own column holds what it draws. A side column is much
  // narrower than the page-width strip, and the failure that matters there is a
  // date ellipsized into a different day or a stamp reaching out under the box.
  const stripFit = Array.from(
    document.querySelectorAll(".daily-note__history-row"),
  ).map((el) => {
    const dateEl = el.querySelector(".daily-note__history-date");
    const dateText = el.querySelector(".daily-note__history-date-text");
    const rowEl = el.querySelector(".daily-note__history-day") || el;
    return {
      isoDate: el.getAttribute("data-date"),
      width: rowEl.clientWidth,
      overflow: rowEl.scrollWidth - rowEl.clientWidth,
      // The cell's own ellipsis is the last word: a date that shrinks to
      // "22 Nov 2026 (Tod…" reads as a different day, so the inner text's own
      // overflow counts as clipped even though the cell reports none.
      dateClipped: Boolean(
        (dateEl && dateEl.scrollWidth > dateEl.clientWidth + 1) ||
          (dateText && dateText.scrollWidth > dateText.clientWidth + 1),
      ),
    };
  });
  const content = document.querySelector(".shell__content");
  const page = document.querySelector(".daily-note");
  const header = document.querySelector(".daily-note__header");
  const pager = document.querySelector(".daily-note__pager");
  const workspace = document.querySelector(".daily-note__workspace");
  const history = document.querySelector(".daily-note__history");
  const shell = document.querySelector(".shell");
  return {
    links,
    documents,
    route,
    heading: text(".daily-note .wing-eyebrow"),
    // The date IS the page's heading now, so it is read as one: the tag it is
    // painted as, and the size it is painted at. "Daily Note" is a label
    // above it, not a second heading.
    headingTag: (() => {
      const el = document.querySelector(".daily-note__header h1");
      return el ? el.tagName : null;
    })(),
    headingSize: (() => {
      const el = document.querySelector(".daily-note__header h1");
      return el ? px(getComputedStyle(el).fontSize) : null;
    })(),
    eyebrowSize: (() => {
      const el = document.querySelector(".daily-note .wing-eyebrow");
      return el ? px(getComputedStyle(el).fontSize) : null;
    })(),
    day: text('[data-testid="daily-note-day"]'),
    dayDate: day ? day.getAttribute("data-date") : null,
    body,
    status: status ? (status.textContent || "").trim() : null,
    // The page's chrome, as the engine resolves it: corner radius, fill at rest,
    // list markers, the strip's own columns and the size of the heading over them.
    // A pill, the platform's button fill, a bullet or a heading that never grew
    // all show up here and nowhere else.
    chrome: {
      saveControls: document.querySelectorAll('[data-testid="daily-note-save"]').length,
      statusLine: Boolean(status),
      step: px(
        getComputedStyle(document.documentElement).getPropertyValue("--radius-control"),
      ),
      pager: Array.from(document.querySelectorAll(".daily-note__pager .btn")).map(corners),
      history: Array.from(document.querySelectorAll(".daily-note__history-day")).map(corners),
      weekToggles: Array.from(document.querySelectorAll(".daily-note__week-toggle")).map(corners),
      historyListStyle: historyList ? getComputedStyle(historyList).listStyleType : null,
      historyHead: Array.from(
        document.querySelectorAll(".daily-note__history-head > *"),
      ).map((el) => (el.textContent || "").trim()),
      historyHeadingSize: historyHeading
        ? px(getComputedStyle(historyHeading).fontSize)
        : null,
      historyRowSize: historyDay ? px(getComputedStyle(historyDay).fontSize) : null,
      // The index panel itself: one framed block on the card ladder, and the
      // file tree's two row shapes inside it. A loose table would have no frame
      // and no folder rows; a panel whose rows escaped it would not be a block.
      historyPanel: history
        ? (() => {
            const style = getComputedStyle(history);
            const panelBox = rect(history);
            const groups = Array.from(
              history.querySelectorAll(".daily-note__history-group"),
            ).map((group) => ({
              name: group.getAttribute("data-group"),
              label: (
                group.querySelector(".daily-note__history-folder-label")?.textContent || ""
              ).trim(),
              count: (
                group.querySelector(".daily-note__history-folder-count")?.textContent || ""
              ).trim(),
              rows: group.querySelectorAll(".daily-note__history-row").length,
            }));
            const rowBoxes = Array.from(
              history.querySelectorAll(".daily-note__history-row"),
            ).map(rect);
            // The tree's nesting, read from the rendered boxes rather than from
            // the stylesheet: each folder glyph and the glyph of the first day
            // under it, both as offsets from the panel's own leading edge.
            const tree = Array.from(
              history.querySelectorAll("[data-group], .daily-note__week"),
            ).map((container) => {
              const folderIcon = container.querySelector(
                ".daily-note__history-folder-icon",
              );
              const fileIcon = container.querySelector(".daily-note__history-file");
              return {
                name:
                  container.getAttribute("data-group") ??
                  container.getAttribute("data-week"),
                folderIconLeft: folderIcon
                  ? Math.round(folderIcon.getBoundingClientRect().left - panelBox.left)
                  : null,
                firstFileIconLeft: fileIcon
                  ? Math.round(fileIcon.getBoundingClientRect().left - panelBox.left)
                  : null,
                rows: container.querySelectorAll(".daily-note__history-row").length,
              };
            });
            return {
              borderWidth: px(style.borderTopWidth),
              borderStyle: style.borderTopStyle,
              background: style.backgroundColor,
              radius: px(style.borderTopLeftRadius),
              bar: Boolean(history.querySelector(".daily-note__history-bar")),
              head: Boolean(history.querySelector(".daily-note__history-head")),
              rowsInside: rowBoxes.every(
                (r) =>
                  r.left >= panelBox.left - 1 &&
                  r.top >= panelBox.top - 1 &&
                  r.left + r.width <= panelBox.left + panelBox.width + 1 &&
                  r.top + r.height <= panelBox.top + panelBox.height + 1,
              ),
              fileIcons: history.querySelectorAll(".daily-note__history-file").length,
              folderIcons: history.querySelectorAll(
                ".daily-note__history-folder-icon",
              ).length,
              groups,
              weekFolderIcons: Array.from(
                history.querySelectorAll(".daily-note__week-toggle"),
              ).map((el) => Boolean(el.querySelector(".daily-note__history-folder-icon"))),
              dayFileIcons: Array.from(
                history.querySelectorAll(".daily-note__history-day"),
              ).map((el) => Boolean(el.querySelector(".daily-note__history-file"))),
              tree,
              rowHeight: historyDay
                ? Math.round(historyDay.getBoundingClientRect().height)
                : null,
            };
          })()
        : null,
    },
    // The bridge's own ledger, read as a count so a step can prove the page wrote
    // nothing while it sat still.
    writes: (window.dailyNoteWrites ?? []).length,
    nextDisabled: next ? next.disabled : null,
    prevDisabled: prev ? prev.disabled : null,
    // The two steps are keys: an arrow and nothing else. Their words, their
    // frames and — on today — their absence are all part of the contract, so
    // each is read rather than assumed.
    prevPresent: Boolean(prev),
    nextPresent: Boolean(next),
    prevText: prev ? (prev.textContent || "").trim() : null,
    nextText: next ? (next.textContent || "").trim() : null,
    prevLabel: prev ? prev.getAttribute("aria-label") : null,
    nextLabel: next ? next.getAttribute("aria-label") : null,
    prevBorder: prev ? getComputedStyle(prev).borderTopStyle : null,
    nextBorder: next ? getComputedStyle(next).borderTopStyle : null,
    // The calendar beside the day: the key, and whether it says it is open.
    calendar: (() => {
      const el = document.querySelector('[data-testid="daily-note-calendar"]');
      if (!el) return { present: false };
      return {
        present: true,
        label: el.getAttribute("aria-label"),
        expanded: el.getAttribute("aria-expanded"),
        border: getComputedStyle(el).borderTopStyle,
        text: (el.textContent || "").trim(),
      };
    })(),
    todayButton: Boolean(document.querySelector('[data-testid="daily-note-today"]')),
    // Where the shortcut back to today lives: in the header's own action
    // cluster, at its leading end — beside the day's other acts rather than
    // down in the pager.
    todayPlacement: (() => {
      const btn = document.querySelector('[data-testid="daily-note-today"]');
      const actions = document.querySelector(".daily-note__actions");
      const pager = document.querySelector(".daily-note__pager");
      if (!btn) return { present: false };
      const inActions = Boolean(actions && actions.contains(btn));
      const inPager = Boolean(pager && pager.contains(btn));
      // The acts are read through their own boxes: a key may be given a slot to
      // fill (focus mode is, so it can take the row's height and stay square),
      // so the order is the order of the acts rather than of the boxes.
      const focusBtn = document.querySelector('[data-testid="daily-note-focus"]');
      const order = actions
        ? Array.from(actions.children).map((el) => {
            const inner = el.matches("button") ? el : el.querySelector("button");
            return (
              (inner && inner.getAttribute("data-testid")) ??
              el.getAttribute("data-testid") ??
              el.className
            );
          })
        : [];
      const index = actions
        ? Array.from(actions.children).findIndex((el) => el.contains(btn))
        : -1;
      const focusIndex =
        actions && focusBtn
          ? Array.from(actions.children).findIndex((el) => el.contains(focusBtn))
          : -1;
      return {
        present: true,
        inActions,
        inPager,
        order,
        index,
        focusIndex,
        leftOfFocus: index >= 0 && focusIndex >= 0 && index < focusIndex,
      };
    })(),
    error: text(".form-error"),
    rows,
    // The weekly fold: one entry per earlier week, with the label it wears and
    // the rows it is showing right now. A collapsed week mounts no rows at all.
    weeks,
    // Every row's fit inside the column it was given.
    stripFit,
    // How the page is standing: one column or two, and which edge the strip took.
    // The centre is solved from the content box's client width rather than its
    // border box, so a vertical scrollbar does not read as an off-centre page.
    layout: {
      shellClass: shell ? shell.className : null,
      content: content
        ? {
            ...rect(content),
            clientWidth: content.clientWidth,
            centerX: rect(content).left + content.clientWidth / 2,
          }
        : null,
      page: page ? rect(page) : null,
      header: header ? rect(header) : null,
      pager: pager ? rect(pager) : null,
      prev: prev ? rect(prev) : null,
      next: next ? rect(next) : null,
      dayLabel: day ? rect(day) : null,
      // The day as the pager sees it: the heading and its calendar key together,
      // which is the block that must sit on the box's centre.
      dayBlock: pager
        ? (() => {
            const block = pager.querySelector(".daily-note__day");
            return block ? rect(block) : null;
          })()
        : null,
      workspace: workspace ? rect(workspace) : null,
      editor: box ? rect(box) : null,
      history: history ? rect(history) : null,
    },
    editorMinHeight: box ? px(getComputedStyle(box).minHeight) : null,
    // The box: one editor, one writing line, and no second surface anywhere.
    boxes: document.querySelectorAll(".note-live").length,
    splits: document.querySelectorAll(".doc-editor__split").length,
    previews: document.querySelectorAll(".doc-editor__preview").length,
    writingLines: document.querySelectorAll('[data-testid="daily-note-editor-input"]').length,
    blockCount: blocks.length,
    rendering: rendered.length,
    editing: Boolean(input),
    inputValue: input ? input.value : null,
    inputPlaceholder: input ? input.placeholder : null,
    // Where the caret is, which is the whole of what a save must not take. An
    // unfocused window still sets document.activeElement on a focused node, so
    // this is a real reading rather than a proxy for one.
    caretInBox: input ? document.activeElement === input : false,
    // An empty paragraph prints the page's placeholder, or nothing at all.
    placeholders: document.querySelectorAll(".note-live__placeholder").length,
    strong: text(".note-live .md-view strong"),
    renderedText: box ? (box.textContent || "").trim() : null,
    showsMarkers: box ? /\\*\\*|__|\`/.test(box.textContent || "") : null,
    boxRect: box ? rect(box) : null,
    inputRect: input ? rect(input) : null,
    renderedRect: rendered[0] ? rect(rendered[0]) : null,
  };
})()`;

/**
 * The calendar key's popover, read off the rendered DOM.
 *
 * Every day in the month is read back with its own date, whether it is drawn as
 * a day that can be chosen, and whether it is the day the page is on — the
 * operator's whole contract with this surface is "earlier days only", and that
 * is a claim about every cell rather than about the shape of the grid.
 */
const PICKER_SAMPLE = `(() => {
  const picker = document.querySelector('[data-testid="day-picker"]');
  if (!picker) return { open: false };
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const month = document.querySelector('[data-testid="day-picker-month"]');
  const nextMonth = document.querySelector('[data-testid="day-picker-next-month"]');
  const style = getComputedStyle(picker);
  const days = Array.from(picker.querySelectorAll('[data-testid^="day-picker-day-"]'));
  const trigger = document.querySelector('[data-testid="daily-note-calendar"]');
  return {
    open: true,
    box: rect(picker),
    trigger: trigger ? rect(trigger) : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    rowWidths: Array.from(picker.querySelectorAll(".day-picker__row")).map(
      (row) => row.children.length,
    ),
    role: picker.getAttribute("role"),
    label: picker.getAttribute("aria-label"),
    month: month ? (month.textContent ?? "").trim() : null,
    nextMonthDisabled: nextMonth ? nextMonth.disabled : null,
    position: style.position,
    radius: style.borderTopLeftRadius,
    days: days.map((el) => ({
      date: el.getAttribute("data-date"),
      day: Number((el.textContent ?? "").trim()),
      disabled: el.disabled,
      selected: el.getAttribute("aria-current") === "date",
      today: el.classList.contains("is-today"),
      background: getComputedStyle(el).backgroundColor,
      ariaLabel: el.getAttribute("aria-label"),
    })),
  };
})()`;

/** Read the Review page's Daily Note panel off the rendered DOM. */
const PANEL_SAMPLE = `(() => {
  const text = (sel) => {
    const el = document.querySelector(sel);
    return el ? (el.textContent || "").trim() : null;
  };
  const rows = Array.from(document.querySelectorAll(".review-notes__item")).map((el) => {
    const button = el.querySelector(".review-notes__day");
    const body = el.querySelector(".review-notes__body");
    return {
      testId: button ? button.getAttribute("data-testid") : null,
      label: button ? (button.querySelector(".review-notes__label")?.textContent || "").trim() : null,
      excerpt: button ? (button.querySelector(".review-notes__excerpt")?.textContent || "").trim() : null,
      expanded: button ? button.getAttribute("aria-expanded") : null,
      body: body ? (body.textContent || "").trim() : null,
    };
  });
  return {
    heading: text(".review-notes__header h2"),
    count: text(".review-notes__header .muted"),
    empty: text(".review-notes .muted"),
    rows,
    noteLinks: Array.from(document.querySelectorAll('.review-notes a[href]')).map((a) => a.getAttribute("href")),
    reviewPeriod: text('[data-testid="review-period"]'),
    onFire: text(".form-error"),
  };
})()`;

const errors = [];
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
        reject(new Error(`timed out waiting for ${label}`));
        return;
      }
      setTimeout(poll, 50);
    };
    void poll();
  });
}

/** Let the page sit still, so "nothing happened" is a claim about real time. */
function idle(win, ms) {
  return win.webContents.executeJavaScript(
    `new Promise((resolve) => setTimeout(resolve, ${ms}))`,
  );
}

/** Let the paint settle — two frames and longer than a quick transition
 *  (`--dur-quick: 120ms`) — so a reading is of the state, not of the motion
 *  towards it. The raised key runs its shadow on that transition when it turns
 *  live or when the palette underneath it changes. */
function settle(win) {
  return win.webContents
    .executeJavaScript(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    )
    .then(() => idle(win, 250));
}

const INPUT = `[data-testid="daily-note-editor-input"]`;
/** The page's autosave waits this long after the last keystroke; a rig that
 *  waits less than this would read a write as missing rather than as pending. */
const AUTOSAVE_SETTLE_MS = 2_000;

/**
 * Open a paragraph the way a person does — a click on the prose — and wait for
 * its writing line. The pointer route matters: this is the gesture the page's own
 * mousedown handling exists for, and it must not be skipped for a shortcut.
 */
async function openBlock(win, index) {
  await win.webContents.executeJavaScript(`(() => {
    const block = document.querySelectorAll("[data-note-block]")[${index}];
    if (!block) return false;
    block.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
    );
    return true;
  })()`);
  await waitFor(win, `Boolean(document.querySelector('${INPUT}'))`, `paragraph ${index} to open`);
}

/** Type into the writing line the way a person would, opening it if it is closed. */
async function type(win, value) {
  const open = await win.webContents.executeJavaScript(`Boolean(document.querySelector('${INPUT}'))`);
  if (!open) await openBlock(win, 0);
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.value;
  })()`);
}

/**
 * Type into the writing line with the caret in it, the way a person does when
 * they pause mid-sentence: `type` above writes the value without ever focusing
 * the box, which is right for the claims about what the vault receives and wrong
 * for this one — a save can only take a caret that is there to take.
 */
async function typeWithCaret(win, value) {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return null;
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.setSelectionRange(el.value.length, el.value.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return { value: el.value, focused: document.activeElement === el };
  })()`);
}

/** Leave the writing line the way clicking away would: the paragraph renders. */
async function leaveTheLine(win) {
  await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return;
    el.blur();
    // This window is shown without taking focus, so Chromium suppresses the
    // blur/focusout a real click-away delivers: a bare blur() moves the caret
    // out and fires nothing. The page is wired to the event, not to the move,
    // so the event is what this dispatches — the same one, on the same node.
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  })()`);
  await waitFor(win, `!document.querySelector('${INPUT}')`, "the writing line to close");
}

/** Press a key in the writing line the way a person would. */
function press(win, key) {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${INPUT}');
    if (!el) return false;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }),
    );
    return true;
  })()`);
}

/** Press a page shortcut, which the page listens for on the window. */
function pressShortcut(win, key) {
  return win.webContents.executeJavaScript(`(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: ${JSON.stringify(key)},
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  })()`);
}

/** The centre of a selector's box, in the CSS pixels `sendInputEvent` takes. */
async function centreOf(win, selector) {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return {
      x: Math.round(box.left + box.width / 2),
      y: Math.round(box.top + Math.min(box.height / 2, 12)),
    };
  })()`);
}

/** A real pointer press, through the window's own input pipeline. */
async function clickOn(win, selector) {
  const point = await centreOf(win, selector);
  if (!point) return false;
  win.webContents.sendInputEvent({
    type: "mouseDown",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
  win.webContents.sendInputEvent({
    type: "mouseUp",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
  return true;
}

/**
 * A key press the *browser* performs.
 *
 * The page intercepts the arrows at a paragraph's edge and lets the browser step
 * inside it; a synthetic `KeyboardEvent` reaches React but never runs the
 * browser's default action, so a caret step forced with one would prove nothing
 * about the operator's own arrow keys. The window's input pipeline is the only
 * one whose caret is theirs. `char` is sent for keys that insert text (the hard
 * break is a `char`), never for keys the page handles itself.
 */
function sendKey(win, keyCode, { modifiers = [], char = null } = {}) {
  win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
  if (char !== null) {
    win.webContents.sendInputEvent({ type: "char", keyCode: char, modifiers });
  }
  win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
}

/** The one writing line: which paragraph holds it, where the caret is, its text. */
function caretState(win) {
  return win.webContents.executeJavaScript(`(() => {
    const blocks = Array.from(document.querySelectorAll("[data-note-block]"));
    const area = document.querySelector('${INPUT}');
    if (!area) {
      return { open: false, block: -1, caret: null, focused: false, value: null, tag: null };
    }
    return {
      open: true,
      block: blocks.indexOf(area.closest("[data-note-block]")),
      caret: area.selectionStart,
      focused: document.activeElement === area,
      value: area.value,
      tag: area.dataset.arrowWalk ?? null,
    };
  })()`);
}

/** Open one paragraph and wait for ITS own box to be the writing line. */
async function openParagraph(win, index) {
  await win.webContents.executeJavaScript(`(() => {
    const block = document.querySelectorAll("[data-note-block]")[${index}];
    if (!block) return false;
    block.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
    );
    return true;
  })()`);
  await waitFor(
    win,
    `(() => {
      const block = document.querySelectorAll("[data-note-block]")[${index}];
      return Boolean(block && block.querySelector("textarea"));
    })()`,
    `paragraph ${index} to open as the writing line`,
  );
  return caretState(win);
}

/**
 * Put the caret at one edge of a paragraph and stamp the writing line, so a walk
 * can prove the SAME textarea received every press rather than a re-mount
 * sitting where it stood.
 */
async function placeCaret(win, index, edge, tag) {
  await openParagraph(win, index);
  await win.webContents.executeJavaScript(`(() => {
    const area = document.querySelector('${INPUT}');
    if (!area) return false;
    area.focus();
    const at = ${JSON.stringify(edge)} === "start" ? 0 : area.value.length;
    area.setSelectionRange(at, at);
    area.dataset.arrowWalk = ${JSON.stringify(tag)};
    return true;
  })()`);
  return caretState(win);
}

/** Wait for a key to land: the caret stepped, or the writing line moved. */
async function nextCaretStep(win, before) {
  const deadline = Date.now() + 1_500;
  let state = before;
  while (Date.now() < deadline) {
    state = await caretState(win);
    if (
      state.open &&
      state.focused &&
      (state.block !== before.block || state.caret !== before.caret)
    ) {
      return state;
    }
    await idle(win, 25);
  }
  return state;
}

/**
 * Walk a paragraph's visual lines with the arrow keys, recording every press:
 * the paragraph holding the writing line, the caret, and whether it is the same
 * textarea. `onPlaced` runs with the paragraph open at the edge the walk starts
 * from, before the first press — the state the artifact's picture wants.
 */
async function walkParagraphLines(win, index, direction, presses, tag, onPlaced) {
  const placed = await placeCaret(
    win,
    index,
    direction === "down" ? "start" : "end",
    tag,
  );
  const walk = {
    direction,
    placed: {
      block: placed.block,
      caret: placed.caret,
      focused: placed.focused,
      value: placed.value,
    },
    steps: [],
  };
  if (!placed.open || placed.block !== index || !placed.focused) return walk;
  if (onPlaced) await onPlaced(placed);
  let before = placed;
  for (let press = 1; press <= presses; press += 1) {
    sendKey(win, direction === "down" ? "Down" : "Up");
    const after = await nextCaretStep(win, before);
    walk.steps.push({
      press,
      block: after.block,
      caret: after.caret,
      focused: after.focused,
      sameLine: Boolean(after.open) && after.tag === tag,
    });
    before = after;
  }
  return walk;
}

/** Every paragraph's own markdown, read by opening it. Nothing is changed. */
async function paragraphSources(win) {
  const count = await win.webContents.executeJavaScript(
    'document.querySelectorAll("[data-note-block]").length',
  );
  const sources = [];
  for (let index = 0; index < count; index += 1) {
    await openParagraph(win, index);
    sources.push(
      await win.webContents.executeJavaScript(`document.querySelector('${INPUT}').value`),
    );
  }
  return sources;
}

/**
 * The box's own visual-line count: W = round(scrollHeight / lineHeight), read
 * from the rendered textarea with the caret in it. This is the number the claim
 * is about, and it is the layout's: a handler that miscounts cannot move it.
 */
function measureWritingLine(win) {
  return win.webContents.executeJavaScript(`(() => {
    const area = document.querySelector('${INPUT}');
    if (!area) return null;
    const style = getComputedStyle(area);
    const lineHeight = Number.parseFloat(style.lineHeight);
    return {
      value: area.value,
      lines: Math.round(area.scrollHeight / lineHeight),
      lineHeight,
      scrollHeight: area.scrollHeight,
      width: area.clientWidth,
      hardBreaks: (area.value.match(/\\n/g) ?? []).length,
    };
  })()`);
}

/**
 * A hard-broken paragraph's shape: its logical lines, and how many visual lines
 * each of them wraps to. The clone is a bare textarea wearing the box's own
 * computed type and width, so the measurement is the layout's — the page's
 * handler, fixed or not, never runs here.
 */
function measureHardBreakShape(win) {
  return win.webContents.executeJavaScript(`(() => {
    const area = document.querySelector('${INPUT}');
    if (!area) return null;
    const style = getComputedStyle(area);
    const wrappedLines = (text) => {
      const clone = document.createElement("textarea");
      clone.setAttribute("aria-hidden", "true");
      clone.style.cssText = [
        "position:absolute",
        "top:0",
        "left:-10000px",
        "visibility:hidden",
        "margin:0",
        "padding:0",
        "border:0",
        "box-sizing:content-box",
        "overflow:hidden",
        "resize:none",
        "white-space:pre-wrap",
        "width:" + area.clientWidth + "px",
        "font-family:" + style.fontFamily,
        "font-size:" + style.fontSize,
        "font-weight:" + style.fontWeight,
        "line-height:" + style.lineHeight,
        "letter-spacing:" + style.letterSpacing,
        "word-spacing:" + style.wordSpacing,
      ].join(";");
      clone.value = text;
      document.body.append(clone);
      const lineHeight = Number.parseFloat(getComputedStyle(clone).lineHeight);
      const lines = Math.round(clone.scrollHeight / lineHeight);
      clone.remove();
      return lines;
    };
    const logical = area.value.split("\\n");
    return {
      value: area.value,
      logicalLines: logical.length,
      wrapped: logical.map(wrappedLines),
      lines: Math.round(area.scrollHeight / Number.parseFloat(style.lineHeight)),
    };
  })()`);
}

/**
 * Wait for the calendar to draw a day's cell, without throwing when it does not:
 * the caller turns a missing cell into a named failure in the report, where a
 * wait that threw would take the report down with it.
 */
async function waitForCell(win, iso, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="day-picker-day-${iso}"]'))`,
    );
    if (found) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

function click(win, testId) {
  return win.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false; el.click(); return true; })()`,
  );
}

function sample(win) {
  return win.webContents.executeJavaScript(SAMPLE);
}

function pickerSample(win) {
  return win.webContents.executeJavaScript(PICKER_SAMPLE);
}

function writesOf(win) {
  return win.webContents.executeJavaScript("window.dailyNoteWrites");
}

/** The page's autosave is a timer: wait for the write it owes, not for a button. */
async function waitForWrite(win, count, label) {
  await waitFor(
    win,
    `(window.dailyNoteWrites ?? []).length > ${count}`,
    label,
    AUTOSAVE_SETTLE_MS + 8_000,
  );
  return writesOf(win);
}

/**
 * The chrome claim, in one place because three steps read it. Every button the
 * page draws wears the design's small radius step rather than the primitive's
 * pill, the earlier-notes rows paint no fill of their own, and the list carries
 * no markers — a row that is a platform button shows all three at once.
 */
function assertChrome(chrome, when) {
  if (chrome.saveControls !== 0) {
    failure(`${when}: the page draws ${chrome.saveControls} save control(s)`);
  }
  if (!chrome.statusLine) failure(`${when}: the page draws no autosave status line`);
  if (!chrome.step) {
    failure(`${when}: the design's --radius-control step could not be read`);
    return;
  }
  const buttons = [...chrome.pager, ...chrome.history, ...(chrome.weekToggles ?? [])];
  if (buttons.length === 0) failure(`${when}: the page drew no buttons to measure`);
  for (const button of buttons) {
    if (button.radius > chrome.step) {
      failure(
        `${when}: a button on the page is rounded to ${button.radius}px, past the ${chrome.step}px step — a pill`,
      );
    }
  }
  if (chrome.historyListStyle !== "none") {
    failure(`${when}: the earlier-notes list carries markers (${chrome.historyListStyle})`);
  }
  for (const row of chrome.history) {
    if (row.background !== "rgba(0, 0, 0, 0)") {
      failure(`${when}: an earlier-notes row paints ${row.background} at rest`);
    }
  }
}

/** The seven weekday names the page may print in its Day column. */
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function addIsoDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The ISO week the page claims a day belongs to, solved again here rather than
 * read back from the page: a label that came from the page's own helper could
 * agree with itself while both were wrong.
 */
function isoWeekFor(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1));
  const start = d.toISOString().slice(0, 10);
  const end = addIsoDays(start, 6);
  const thursday = new Date(`${start}T00:00:00Z`);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const year = thursday.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(
    ((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return { start, end, year, week };
}

function dayMonth(date) {
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

/** The label a weekly toggle must wear for the week holding `date`. */
function weekLabelFor(date, currentYear) {
  const week = isoWeekFor(date);
  const year = week.year === currentYear ? "" : ` ${week.year}`;
  return `W${week.week} (${dayMonth(week.start)} - ${dayMonth(week.end)}${year})`;
}

/**
 * The strip's own table, read as one claim about every row in it.
 *
 * Three columns on every row; no day that has not happened; and — the part worth
 * having — each readable row's Day column recomputed from that row's own date
 * rather than trusted, so a weekday drawn from the wrong day, or from the day the
 * page is showing instead of the day the row is about, shows up here.
 */
function assertRows(rows, today, when) {
  if (rows.length === 0) return failure(`${when}: the strip listed no day at all`);
  for (const row of rows) {
    if (!row.isoDate) {
      failure(`${when}: a row names no day: ${JSON.stringify(row.text)}`);
      continue;
    }
    if (row.isoDate > today) {
      failure(`${when}: a note for ${row.isoDate} was offered, and that day has not happened`);
    }
    if (!row.date) failure(`${when}: the row for ${row.isoDate} has no date cell`);
    if (!row.weekday) failure(`${when}: the row for ${row.isoDate} has no day cell`);
    if (!row.edited) failure(`${when}: the row for ${row.isoDate} has no last-edited cell`);
    if (!row.link) {
      // A file that names no usable day: reported where it sits, and not as a day.
      if (row.weekday !== "—") {
        failure(
          `${when}: the unreadable row claims ${JSON.stringify(row.weekday)} as its weekday`,
        );
      }
      continue;
    }
    const expected = WEEKDAYS[new Date(`${row.isoDate}T00:00:00`).getDay()];
    if (row.weekday !== expected) {
      failure(
        `${when}: ${row.isoDate} is a ${expected} and the row's Day column reads ${JSON.stringify(row.weekday)}`,
      );
    }
  }
  return undefined;
}

/**
 * The page's chrome stands on the box's own edges: the title and the pager share
 * the box's column, Prev day opens on the box's leading edge, Next day closes on
 * its trailing edge, and the date is centred over the prose in between.
 *
 * Reading the boxes rather than the computed styles is what makes this a layout
 * claim: a pager that merely reads in the right order can still sit over the
 * journal when the page widens, and this is the reading that catches that.
 */
function assertPagerOnBox(layout, when) {
  const { editor, header, prev, next, dayBlock } = layout;
  if (!editor || !header || !prev || !dayBlock) {
    return failure(`${when}: the box, header or day row could not be measured`);
  }
  if (Math.abs(header.left - editor.left) > 2 || Math.abs(header.width - editor.width) > 2) {
    failure(
      `${when}: the header spans ${header.left}…${header.left + header.width}, not the box's ${editor.left}…${editor.left + editor.width}`,
    );
  }
  if (Math.abs(prev.left - editor.left) > 2) {
    failure(
      `${when}: the step back opens at ${prev.left}, not on the box's leading edge ${editor.left}`,
    );
  }
  // The forward key is drawn only while there is a day to go to: on today it is
  // not there at all, so this edge is checked where the key exists.
  if (next) {
    const nextRight = next.left + next.width;
    const editorRight = editor.left + editor.width;
    if (Math.abs(nextRight - editorRight) > 2) {
      failure(
        `${when}: the step forward closes at ${nextRight}, not on the box's trailing edge ${editorRight}`,
      );
    }
  }
  // The day and its calendar are one block. The date is the heading, but it is
  // the block that centres over the prose, so the key cannot pull the day off
  // the middle of the box.
  const dayCentre = dayBlock.left + dayBlock.width / 2;
  const editorCentre = editor.left + editor.width / 2;
  if (Math.abs(dayCentre - editorCentre) > 2) {
    failure(
      `${when}: the day is centred at ${dayCentre}, ${dayCentre - editorCentre}px from the box's ${editorCentre}`,
    );
  }
  return undefined;
}

/**
 * One arrow walk's claim.
 *
 * With `lines` visual lines drawn in the paragraph, the first `lines - 1`
 * presses must step the caret inside it — same paragraph, same writing line, the
 * caret moving strictly in the arrow's direction and not yet reaching the
 * paragraph's far end — and the `lines`th must leave it for the neighbouring
 * paragraph (`to`), at caret `toCaret` where the claim names one. Every press is
 * in the report so a failure names the one that broke, not just the count.
 */
function assertVisualWalk({ when, walk, lines, direction, from, to, toCaret, length }) {
  const steps = walk.steps;
  const seen = steps
    .map((step) => `${step.press}: block ${step.block}@${step.caret}`)
    .join(" ");
  if (!walk.placed?.focused || walk.placed.block !== from) {
    return failure(`${when}: the paragraph never took the caret (${JSON.stringify(walk.placed)})`);
  }
  if (steps.length !== lines) {
    return failure(
      `${when}: walked ${steps.length} press(es) for the ${lines} visual line(s) the box draws — ${seen}`,
    );
  }
  for (let index = 0; index < steps.length - 1; index += 1) {
    const step = steps[index];
    const previous =
      index === 0 ? (direction === "down" ? 0 : length) : steps[index - 1].caret;
    if (step.block !== from) {
      return failure(
        `${when}: press ${step.press} left the paragraph (block ${step.block}, expected ${from}) — ${seen}`,
      );
    }
    if (!step.focused || !step.sameLine) {
      return failure(
        `${when}: press ${step.press} took the caret off the writing line — ${seen}`,
      );
    }
    const stepped = direction === "down" ? step.caret > previous : step.caret < previous;
    if (step.caret === null || !stepped) {
      return failure(
        `${when}: press ${step.press} did not step the caret ${direction} (was ${previous}, is ${step.caret}) — ${seen}`,
      );
    }
    const stillInside = direction === "down" ? step.caret < length : step.caret > 0;
    if (!stillInside) {
      return failure(
        `${when}: press ${step.press} moved the caret to the paragraph's ${
          direction === "down" ? "end" : "start"
        } (${step.caret} of ${length}) without leaving it — ${seen}`,
      );
    }
  }
  const last = steps[steps.length - 1];
  if (last.block !== to || !last.focused) {
    return failure(
      `${when}: the ${lines}th press did not leave for paragraph ${to} (block ${last.block}) — ${seen}`,
    );
  }
  if (toCaret !== null && last.caret !== toCaret) {
    return failure(
      `${when}: the ${lines}th press landed at caret ${last.caret} in paragraph ${to}, expected ${toCaret} — ${seen}`,
    );
  }
  return undefined;
}

/**
 * Read the tokens and the painted ink of the surfaces a skin switch must not
 * leave behind, plus how far any of that ink is from grey.
 *
 * A switch is only clean if the window lands on the same paint a *cold* window
 * in the target skin would have: `applySkin` writes the tokens the new palette
 * declares, and one that leaves a token to tokens.css must not inherit the one
 * the old palette wrote. So this sample is taken twice — once from a cold load
 * of the target skin, once after switching to it in the running window — and the
 * two are compared whole.
 *
 * `chroma` is the widest channel spread any colour in the paint names, with
 * oklab's a/b axes read as the chroma they are. A grey is 0; Forge's ember
 * shadows and fills are tens of units. It is the measurement that catches a warm
 * ink surviving into the colourless theme.
 */
const SKIN_SAMPLE = `(() => {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const tokens = {};
  for (const name of [
    "--shadow-xs",
    "--shadow-sm",
    "--shadow-md",
    "--shadow-nous",
    "--stroke-nous",
    "--bg-fill-tertiary",
    "--bg-fill-secondary",
  ]) {
    tokens[name] = {
      inline: root.style.getPropertyValue(name),
      computed: style.getPropertyValue(name).trim(),
    };
  }
  const spreadOf = (value) => {
    let worst = 0;
    for (const match of String(value).matchAll(/rgba?\\(([^)]+)\\)/g)) {
      const parts = match[1].split(",").map(Number);
      if (parts.length >= 4 && parts[3] === 0) continue;
      const channels = parts.slice(0, 3);
      worst = Math.max(worst, Math.max(...channels) - Math.min(...channels));
    }
    for (const match of String(value).matchAll(/color\\(srgb\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)/g)) {
      const channels = match.slice(1, 4).map((part) => Number(part) * 255);
      worst = Math.max(worst, Math.max(...channels) - Math.min(...channels));
    }
    for (const match of String(value).matchAll(/oklab\\(([\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)/g)) {
      worst = Math.max(worst, Math.hypot(Number(match[2]), Number(match[3])) * 255);
    }
    return worst;
  };
  const paint = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    const ink = [s.backgroundImage, s.borderColor, s.color, s.boxShadow].join(" ");
    return {
      backgroundImage: s.backgroundImage,
      borderColor: s.borderColor,
      color: s.color,
      boxShadow: s.boxShadow,
      disabled: el.disabled === true,
      chroma: Math.round(spreadOf(ink) * 100) / 100,
    };
  };
  return {
    skin: root.dataset.skin ?? null,
    mode: root.dataset.theme ?? null,
    tokens,
    page: paint(document.querySelector('[data-testid="daily-note-analyze"]')),
    focus: paint(document.querySelector(".focus-overlay__action")),
  };
})()`;

/** The quick-menu tiles are how the operator actually changes skin. */
async function switchToSkin(win, name) {
  const point = await win.webContents.executeJavaScript(`(() => {
    const control = document.querySelector(".theme-mode-toggle");
    if (!control) return null;
    const box = control.getBoundingClientRect();
    return {
      x: Math.round(box.left + box.width / 2),
      y: Math.round(box.top + box.height / 2),
    };
  })()`);
  if (!point) return false;
  win.webContents.sendInputEvent({ type: "mouseMove", x: point.x, y: point.y });
  const tile = `[data-skin=${JSON.stringify(name)}] .settings-menu__skin-option`;
  try {
    await waitFor(win, `Boolean(document.querySelector('${tile}'))`, `the ${name} tile`, 5_000);
  } catch {
    return false;
  }
  const chosen = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('${tile}');
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!chosen) return false;
  try {
    await waitFor(
      win,
      `document.documentElement.dataset.skin === ${JSON.stringify(name)}`,
      `the ${name} skin to land`,
    );
  } catch {
    return false;
  }
  // The menu stays where the pointer put it. Take the pointer away so the page
  // behind it is the page, and wait the close delay out.
  win.webContents.sendInputEvent({ type: "mouseMove", x: 2, y: 2 });
  try {
    await waitFor(
      win,
      `document.querySelector(".theme-quick-menu__popover") === null`,
      "the quick menu to close",
    );
  } catch {
    return false;
  }
  return true;
}

/** Open focus mode on the day the page holds, and wait for its act to be live. */
async function openFocusMode(win) {
  await click(win, "daily-note-focus");
  await waitFor(
    win,
    `Boolean(document.querySelector(".focus-overlay__action"))`,
    "the focus page's act",
  );
  await waitFor(
    win,
    `(document.querySelector(".focus-overlay__action") || {}).disabled === false`,
    "the focus page's act to be live",
  );
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  await idle(win, 250);
}

/** Leave focus mode through its own cross, and wait for the frame to go. */
async function closeFocusMode(win) {
  await win.webContents.executeJavaScript(`(() => {
    const cross = document.querySelector(".focus-overlay__close");
    if (cross) cross.click();
    return Boolean(cross);
  })()`);
  await waitFor(
    win,
    `!document.querySelector(".focus-overlay__panel")`,
    "focus mode to close",
  );
}

async function main() {
  const sessionPartition = `daily-note-${Date.now()}`;
  nativeTheme.themeSource = "dark";

  const win = new BrowserWindow({
    width: DEFAULT_SIZE.width,
    height: DEFAULT_SIZE.height,
    show: false,
    backgroundColor: "#1a1917",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: sessionPartition,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  await win.loadURL(`${url}?v=${Date.now()}&skin=${SKIN}`);
  await waitFor(win, "Boolean(window.dailyNoteReady)", "dailyNoteReady");

  const today = await win.webContents.executeJavaScript("window.dailyNoteToday");
  const yesterday = await win.webContents.executeJavaScript(
    "window.dailyNoteYesterday",
  );
  const twoBack = await win.webContents.executeJavaScript("window.dailyNoteTwoBack");
  const tomorrow = await win.webContents.executeJavaScript("window.dailyNoteTomorrow");
  const farDay = await win.webContents.executeJavaScript("window.dailyNoteFarDay");
  // The far day is seeded with a stamp from another year, so the strip's third
  // column can be read back against the journal without parsing a locale's date.
  const farDayYear = await win.webContents.executeJavaScript("window.dailyNoteFarDayYear");
  const checks = { today, yesterday, twoBack, tomorrow, farDay, farDayYear };

  // A harness that never applied the skin would draw a palette the operator does
  // not run, and every layout claim below would be about the wrong theme. This
  // rig names the palette it judges, so a harness that ignored the name is a
  // failure here rather than a quietly different set of screenshots.
  checks.skin = await win.webContents.executeJavaScript(
    "({ name: window.dailyNoteSkin, applied: document.documentElement.dataset.skin ?? null })",
  );
  if (!checks.skin.name || checks.skin.applied !== checks.skin.name) {
    failure(`the harness did not paint in the app's skin: ${JSON.stringify(checks.skin)}`);
  }
  if (checks.skin.name !== SKIN) {
    failure(
      `the rig asked for the ${JSON.stringify(SKIN)} skin and the page painted ${JSON.stringify(checks.skin.name)}`,
    );
  }

  // ── 1. the rail: the journal is a page inside Documents, and the shelf's ──
  //      Daily Journal row is the day in focus mode
  const landing = await sample(win);
  checks.rail = landing.links;
  checks.documents = landing.documents;
  checks.landingRoute = landing.route;

  // The page is where the rail says it is: /documents/daily-journal, inside the
  // Documents section, not the shelf.
  if (landing.route !== "/documents/daily-journal") {
    failure(`the journal's page is at ${JSON.stringify(landing.route)}, not /documents/daily-journal`);
  }

  // The shelf is the same cordoned five it was, and the journal's row opens the
  // focus address rather than the full page.
  const labels = landing.links.map((entry) => entry.label);
  if (labels[labels.length - 1] !== "Customizations") {
    failure(`the governed shelf does not end with Customizations: ${JSON.stringify(labels)}`);
  }
  if (labels[labels.length - 2] !== "Automations") {
    failure(`Customizations is not directly under Automations: ${JSON.stringify(labels)}`);
  }
  if (labels[labels.length - 3] !== "Daily Journal") {
    failure(`Automations is not directly under Daily Journal: ${JSON.stringify(labels)}`);
  }
  if (labels[labels.length - 4] !== "Decisions") {
    failure(`Daily Journal is not directly under Decisions: ${JSON.stringify(labels)}`);
  }
  const focusLink = landing.links.find((entry) => entry.label === "Daily Journal");
  if (!focusLink) {
    failure("the shelf carries no Daily Journal entry at all");
  } else {
    // The href is read as the route it names: this rig mounts MemoryRouter, so
    // the studio's HashRouter `#/notes/focus` appears here as `/notes/focus`.
    if (!(focusLink.href ?? "").endsWith("/notes/focus")) {
      failure(
        `the shelf's Daily Journal row points at ${JSON.stringify(focusLink.href)}, expected the focus address`,
      );
    }
    if (!focusLink.icon) failure("the shelf's Daily Journal row drew no icon");
    if (focusLink.active) {
      failure("the shelf's focus row is marked active on the journal's full page");
    }
  }

  // The Documents section: its row opens the library, its fold holds the pages
  // that live inside it, and the journal is the first of them.
  const documents = landing.documents;
  if (!documents) {
    failure("the rail's Home wing carries no Documents section");
  } else {
    if (!(documents.href ?? "").endsWith("/documents")) {
      failure(`the Documents row points at ${JSON.stringify(documents.href)}, not the library`);
    }
    if (!documents.fold) {
      failure("the Documents row has no fold, so its pages cannot be opened");
    }
    // Arriving on one of the section's pages opens the section: the operator
    // must be able to see the lit row, not just be on the route it names.
    if (documents.open !== "true" || documents.expanded !== "true") {
      failure(
        `the Documents section is ${JSON.stringify(documents.open)}/${JSON.stringify(documents.expanded)} on its own page; it should be open`,
      );
    }
    const page = (documents.pages ?? []).find((entry) => entry.label === "Daily Journal");
    if (!page) {
      failure(
        `the open Documents section lists no Daily Journal page: ${JSON.stringify(documents.pages)}`,
      );
    } else {
      if (!(page.href ?? "").endsWith("/documents/daily-journal")) {
        failure(
          `the journal's page under Documents points at ${JSON.stringify(page.href)}`,
        );
      }
      if (!page.icon) failure("the journal's page under Documents drew no icon");
      if (!page.active) {
        failure("the journal's page under Documents is not the lit row on its own route");
      }
      // Nested, not beside: the sub-page starts to the right of the row that
      // holds it, so the rail reads as a section rather than as another row.
      if (!(page.indent > 0)) {
        failure(`the journal's page under Documents is not indented (${page.indent}px)`);
      }
    }
  }

  // The fold closes without leaving the page, and opens again.
  const folded = await (async () => {
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-nav-group-row="documents"] .nav-rail__group-toggle').click()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const closed = await sample(win);
    await win.webContents.executeJavaScript(
      `document.querySelector('[data-nav-group-row="documents"] .nav-rail__group-toggle').click()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const reopened = await sample(win);
    return { closed, reopened };
  })();
  checks.documentsFold = {
    closedOpen: folded.closed.documents?.open ?? null,
    closedPages: (folded.closed.documents?.pages ?? []).length,
    closedRoute: folded.closed.route,
    reopenedOpen: folded.reopened.documents?.open ?? null,
    reopenedPages: (folded.reopened.documents?.pages ?? []).length,
  };
  if (checks.documentsFold.closedOpen !== "false" || checks.documentsFold.closedPages !== 0) {
    failure(
      `folding the Documents section left open=${checks.documentsFold.closedOpen} pages=${checks.documentsFold.closedPages}`,
    );
  }
  if (checks.documentsFold.closedRoute !== "/documents/daily-journal") {
    failure(
      `folding the Documents section left the page: route is ${JSON.stringify(checks.documentsFold.closedRoute)}`,
    );
  }
  if (checks.documentsFold.reopenedOpen !== "true" || checks.documentsFold.reopenedPages !== 1) {
    failure(
      `reopening the Documents section left open=${checks.documentsFold.reopenedOpen} pages=${checks.documentsFold.reopenedPages}`,
    );
  }

  // Walking to another Home page folds the section: the rail must not keep the
  // library open beside a page it does not hold. The walk is driven through the
  // rail's own links — the operator's gesture, not a routed shortcut — and the
  // destination stays in the same wing, so the Documents row is still on the
  // rail to be read.
  const navClick = async (href, label) => {
    const clicked = await win.webContents.executeJavaScript(`(() => {
      const link = Array.from(document.querySelectorAll(".nav-rail__link")).find(
        (a) => (a.getAttribute("href") ?? "").endsWith(${JSON.stringify(href)}),
      );
      if (!link) return false;
      link.click();
      return true;
    })()`);
    if (!clicked) failure(`the rail has no ${label} link to click (${href})`);
    return clicked;
  };

  await navClick("/home", "Dashboard");
  await waitFor(
    win,
    `window.dailyNotePath === "/home" && Boolean(document.querySelector('[data-testid="away-page"]'))`,
    "the away page",
  );
  await settle(win);
  const away = await sample(win);
  checks.documentsAway = {
    route: away.route,
    open: away.documents?.open ?? null,
    pages: (away.documents?.pages ?? []).length,
  };
  if (checks.documentsAway.open !== "false" || checks.documentsAway.pages !== 0) {
    failure(
      `the Documents section stayed open=${JSON.stringify(checks.documentsAway.open)} with ${checks.documentsAway.pages} page(s) on ${JSON.stringify(checks.documentsAway.route)} — a section must fold when the operator leaves it`,
    );
  }
  // The fold's own picture: the rail, cropped from the away state, so the
  // artifact shows Documents closed beside a page it does not hold.
  const foldedRailBox = await win.webContents.executeJavaScript(`(() => {
    const r = document.querySelector(".nav-rail")?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  })()`);
  if (!foldedRailBox) {
    failure("the rail's box could not be measured for its folded picture");
  } else {
    const foldedRailShot = await win.webContents.capturePage({
      x: Math.max(0, Math.round(foldedRailBox.x)),
      y: Math.max(0, Math.round(foldedRailBox.y)),
      width: Math.round(foldedRailBox.width),
      height: Math.round(foldedRailBox.height),
    });
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, "daily-note-rail-folded.png"),
      foldedRailShot.toPNG(),
    );
  }

  // Pressing Documents opens the library and its section, and the Daily Journal
  // under it stays open when the operator walks into the day: the two clicks
  // that used to leave the fold dangling are the ones measured.
  await navClick("/documents", "Documents");
  await waitFor(
    win,
    `window.dailyNotePath === "/documents" && Boolean(document.querySelector('[data-testid="document-library"]'))`,
    "the Documents library",
  );
  await settle(win);
  const reopenedLibrary = await sample(win);
  checks.documentsReopened = {
    route: reopenedLibrary.route,
    open: reopenedLibrary.documents?.open ?? null,
    pages: (reopenedLibrary.documents?.pages ?? []).length,
  };
  if (checks.documentsReopened.open !== "true" || checks.documentsReopened.pages === 0) {
    failure(
      `pressing Documents left the section open=${JSON.stringify(checks.documentsReopened.open)} with ${checks.documentsReopened.pages} page(s) on ${JSON.stringify(checks.documentsReopened.route)}`,
    );
  }

  await navClick("/documents/daily-journal", "Daily Journal");
  await waitFor(
    win,
    `Boolean(document.querySelector(".note-live"))`,
    "the journal to come back",
  );
  await settle(win);
  const backInSection = await sample(win);
  checks.documentsBack = {
    route: backInSection.route,
    open: backInSection.documents?.open ?? null,
    pages: (backInSection.documents?.pages ?? []).length,
    activePage:
      (backInSection.documents?.pages ?? []).find((page) => page.active)?.label ?? null,
  };
  if (
    checks.documentsBack.open !== "true" ||
    checks.documentsBack.pages === 0 ||
    checks.documentsBack.activePage !== "Daily Journal"
  ) {
    failure(
      `the Documents section is open=${JSON.stringify(checks.documentsBack.open)} with ${checks.documentsBack.pages} page(s) and ${JSON.stringify(checks.documentsBack.activePage)} lit back on ${JSON.stringify(checks.documentsBack.route)} — the section holding the page must be open, with its page selected`,
    );
  }

  const decisionsLink = landing.links.find((entry) => entry.label === "Decisions");
  if (decisionsLink && !decisionsLink.icon) failure("the Decisions entry lost its icon");
  const automationsLink = landing.links.find((entry) => entry.label === "Automations");
  if (!automationsLink) {
    failure("the rail carries no Automations entry at all");
  } else {
    if (!(automationsLink.href ?? "").endsWith("/automations")) {
      failure(
        `the Automations entry points at ${JSON.stringify(automationsLink.href)}, expected the automations route`,
      );
    }
    if (!automationsLink.icon) failure("the Automations entry drew no icon");
    if (automationsLink.active) failure("Automations is marked active on the journal route");
  }
  const customizationsLink = landing.links.find((entry) => entry.label === "Customizations");
  if (!customizationsLink) {
    failure("the rail carries no Customizations entry at all");
  } else {
    if (!(customizationsLink.href ?? "").endsWith("/customizations")) {
      failure(
        `the Customizations entry points at ${JSON.stringify(customizationsLink.href)}, expected the customizations route`,
      );
    }
    if (!customizationsLink.icon) failure("the Customizations entry drew no icon");
    if (customizationsLink.active) failure("Customizations is marked active on the journal route");
  }

  // The journal's old address still lands on the journal: pins, chat context and
  // stored page links all kept naming /notes.
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/notes")`);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const viaOldAddress = await sample(win);
  checks.oldAddress = viaOldAddress.route;
  if (viaOldAddress.route !== "/documents/daily-journal") {
    failure(
      `the old /notes address landed on ${JSON.stringify(viaOldAddress.route)}, not the journal`,
    );
  }

  // ── 2. the page lands on today, in ONE box, empty, and writes nothing ────
  checks.landing = landing;
  if (landing.heading !== "Daily Journal") {
    failure(`the page name read ${JSON.stringify(landing.heading)}`);
  }
  // The date is the page's ONE heading, and it is the big one: the name above
  // it is a label, so the name must read smaller than the day it sits over.
  if (landing.headingTag !== "H1") {
    failure(`the date is painted as a ${JSON.stringify(landing.headingTag)}, not the page's H1`);
  }
  if (!(landing.headingSize > landing.eyebrowSize)) {
    failure(
      `the date heading is ${landing.headingSize}px and the page name ${landing.eyebrowSize}px — the date is not the larger one`,
    );

  }
  // The date is the label; "Today" is a parenthetical on the end, not a prefix
  // that pushes the date off the centre of the box.
  if (!/^\w+day, \d{1,2} \w{3} \d{4} \(Today\)$/.test(landing.day ?? "")) {
    failure(`the day label read ${JSON.stringify(landing.day)}`);
  }
  if (landing.dayDate !== today) {
    failure(`the page landed on ${JSON.stringify(landing.dayDate)}, not today (${today})`);
  }
  if (landing.body !== "") {
    failure(`today's editor did not open empty: ${JSON.stringify(landing.body)}`);
  }
  if (landing.status !== "No note for this day yet") {
    failure(`an empty day reported ${JSON.stringify(landing.status)}`);
  }
  // A day saves itself: the page offers no control to press, and landing on a
  // day nobody has typed on writes nothing at all.
  assertChrome(landing.chrome, "at landing");
  // On a Monday every seeded note but the unreadable file falls into a previous
  // ISO week, which the strip folds: the rows to measure are then the weekly
  // toggles rather than the day buttons. Either way the strip drew something.
  if (landing.chrome.history.length === 0 && landing.chrome.weekToggles.length === 0) {
    failure("the strip of earlier notes drew no day and no folded week to measure");
  }
  // The strip is a table of three: the date the note is for, that date's weekday,
  // and when it was last written — and its heading stands a step over the rows.
  if (landing.chrome.historyHead.length !== 3) {
    failure(`the strip's header drew ${landing.chrome.historyHead.length} column(s), expected 3`);
  }
  if (!(landing.chrome.historyHeadingSize > landing.chrome.historyRowSize)) {
    failure(
      `the "Earlier notes" heading is ${landing.chrome.historyHeadingSize}px over ${landing.chrome.historyRowSize}px rows — not larger`,
    );
  }
  assertRows(landing.rows, today, "at landing");

  // ── 2a. the page is centred, and the box is twice its old height ─────────
  // Both sections hang off the content box's own centre, not the window's: the
  // rail and the dock have already taken their columns, and a page centred in
  // the window would sit under one of them.
  const contentCenter = landing.layout.content?.centerX ?? null;
  const centreOf = (box) => (box ? box.left + box.width / 2 : null);
  const editorCentre = centreOf(landing.layout.editor);
  const historyCentre = centreOf(landing.layout.history);
  checks.centering = {
    contentCenter,
    editorCentre,
    historyCentre,
    editorOffBy: editorCentre === null || contentCenter === null ? null : editorCentre - contentCenter,
    historyOffBy: historyCentre === null || contentCenter === null ? null : historyCentre - contentCenter,
  };
  if (contentCenter === null || editorCentre === null || historyCentre === null) {
    failure("the page's own layout boxes could not be read");
  } else {
    if (Math.abs(editorCentre - contentCenter) > 2) {
      failure(
        `the text box is centred at ${editorCentre}, ${editorCentre - contentCenter}px from the page's ${contentCenter}`,
      );
    }
    if (Math.abs(historyCentre - contentCenter) > 2) {
      failure(
        `the earlier-notes strip is centred at ${historyCentre}, ${historyCentre - contentCenter}px from the page's ${contentCenter}`,
      );
    }
  }
  assertPagerOnBox(landing.layout, "on the default page");

  // The old box was 16rem tall; the day's page opens at 32rem, and an empty day
  // is exactly the case that reads the floor rather than the prose's own height.
  checks.editorMinHeight = landing.editorMinHeight;
  if (!(landing.editorMinHeight >= 512)) {
    failure(`the day's box sets a ${landing.editorMinHeight}px floor, not the doubled 32rem`);
  }
  if (!(landing.boxRect && landing.boxRect.height >= 500)) {
    failure(
      `an empty day's box stands ${JSON.stringify(landing.boxRect?.height)}px tall, not the doubled height`,
    );
  }

  // ── 2b. previous weeks fold, and only the week asked for opens ───────────
  // This week's days stay in the list; every earlier week is a label with no
  // rows mounted until it is opened. The far day is ten weeks back, so it is a
  // claim about a folded week rather than about today's own list.
  const thisWeekStart = isoWeekFor(today).start;
  for (const week of landing.weeks) {
    if (!week.start) {
      failure("a weekly toggle carries no week to stand for");
      continue;
    }
    if (week.start >= thisWeekStart) {
      failure(`the current week (${week.start}) was folded under a toggle`);
    }
    if (week.expanded !== "false") {
      failure(`the week ${week.start} opened without being asked`);
    }
    if (week.rows !== 0) {
      failure(`the folded week ${week.start} drew ${week.rows} row(s)`);
    }
  }
  const farWeek = landing.weeks.find(
    (week) => week.start && farDay >= week.start && farDay <= addIsoDays(week.start, 6),
  );
  if (!farWeek) {
    failure(`the far day (${farDay}) has no weekly toggle to fold into`);
  } else {
    const expectedLabel = weekLabelFor(farDay, Number(today.slice(0, 4)));
    if (farWeek.label !== expectedLabel) {
      failure(
        `the week holding ${farDay} is labelled ${JSON.stringify(farWeek.label)}, expected ${JSON.stringify(expectedLabel)}`,
      );
    }
    if (farWeek.count !== "1 note") {
      failure(`the week holding ${farDay} is counted as ${JSON.stringify(farWeek.count)}`);
    }
    if (landing.rows.some((row) => row.isoDate === farDay)) {
      failure(`the far day (${farDay}) was drawn while its week was folded`);
    }
    await click(win, `daily-note-week-${farWeek.start}`);
    await waitFor(
      win,
      `document.querySelector('[data-testid="daily-note-week-${farWeek.start}"]').getAttribute("aria-expanded") === "true"`,
      "the far week to open",
    );
    const openedWeek = await sample(win);
    const openedFarWeek = openedWeek.weeks.find((week) => week.start === farWeek.start);
    const farRow = openedWeek.rows.find((row) => row.isoDate === farDay);
    // The last-edited column is the note's own stamp rather than a date the page
    // made up: the far day was seeded from 2019, which no page could invent from
    // today's clock.
    if (!farRow) {
      failure(`the far day (${farDay}) is missing after opening its week`);
    } else if (!(farRow.edited ?? "").includes(farDayYear)) {
      failure(
        `the last-edited column reads ${JSON.stringify(farRow.edited)} for a note stamped ${farDayYear}`,
      );
    }
    if (openedFarWeek?.rows !== 1) {
      failure(`the opened week shows ${JSON.stringify(openedFarWeek?.rows)} row(s), expected 1`);
    }
    assertRows(openedWeek.rows, today, "with a previous week open");
    await click(win, `daily-note-week-${farWeek.start}`);
    await waitFor(
      win,
      `document.querySelector('[data-testid="daily-note-week-${farWeek.start}"]').getAttribute("aria-expanded") === "false"`,
      "the far week to fold again",
    );
    const closedWeek = await sample(win);
    const closedFarWeek = closedWeek.weeks.find((week) => week.start === farWeek.start);
    if (closedFarWeek?.rows !== 0) {
      failure(`the week folded again but still drew ${JSON.stringify(closedFarWeek?.rows)} row(s)`);
    }
    checks.farWeek = {
      start: farWeek.start,
      label: farWeek.label,
      count: farWeek.count,
      openedRows: openedFarWeek?.rows ?? null,
      row: farRow ?? null,
      closedRows: closedFarWeek?.rows ?? null,
    };
  }
  checks.weekGroups = landing.weeks;

  if (landing.writes !== 0) {
    failure(`the page wrote ${landing.writes} time(s) before anything was typed`);
  }
  // The steps are keys — an arrow, no frame — and the forward one is not drawn
  // at all on today: with no day to go to there is nothing to click, so the row
  // leaves no empty control for the operator to try.
  if (landing.nextPresent !== false) {
    failure("a step forward was drawn on today, where there is no day to go to");
  }
  if (landing.nextDisabled === false) {
    failure("Next day was live on today — the future is reachable");
  }
  if (landing.prevPresent !== true || landing.prevDisabled !== false) {
    failure("the step back was missing or inert on today, so no past day can be opened");
  }
  if (landing.prevText !== "") {
    failure(`the step back still wears words: ${JSON.stringify(landing.prevText)}`);
  }
  if (landing.prevBorder !== "none") {
    failure(`the step back still wears a ${landing.prevBorder} frame`);
  }
  if (landing.prevLabel !== "Previous day") {
    failure(`the step back is labelled ${JSON.stringify(landing.prevLabel)} to a screen reader`);
  }
  if (!landing.calendar.present) {
    failure("the day wore no calendar to choose another one by");
  } else {
    if (landing.calendar.text !== "") {
      failure(`the calendar key still wears words: ${JSON.stringify(landing.calendar.text)}`);
    }
    if (landing.calendar.expanded !== "false") {
      failure(`a closed calendar key reported aria-expanded=${JSON.stringify(landing.calendar.expanded)}`);
    }
  }
  if (landing.todayButton) {
    failure("the Today control was offered while already on today");
  }
  if (landing.error) failure(`an error was on screen at landing: ${JSON.stringify(landing.error)}`);

  // One box: exactly one editor, no split grid, no second pane, one writing
  // line. The operator writes on one surface or the page is wrong.
  checks.box = {
    boxes: landing.boxes,
    splits: landing.splits,
    previews: landing.previews,
    writingLines: landing.writingLines,
  };
  if (landing.boxes !== 1) {
    failure(`the page drew ${landing.boxes} editor boxes, expected exactly 1`);
  }
  if (landing.splits !== 0) {
    failure("the split editor grid is still on the page");
  }
  if (landing.previews !== 0) {
    failure("a preview pane is still on the page; the note should render in place");
  }
  if (landing.writingLines > 1) {
    failure(`the box opened ${landing.writingLines} writing lines at once`);
  }
  // An empty page is an invitation because the caret is already in it, and because
  // it says nothing: the page carries no placeholder text, so a blank paragraph is
  // a blank line rather than another copy of an instruction.
  if (landing.editing !== true) {
    failure("an empty day did not open its writing line");
  }
  if (landing.inputValue !== "") {
    failure(`the empty day's writing line held ${JSON.stringify(landing.inputValue)}`);
  }
  if (landing.inputPlaceholder) {
    failure(`the writing line carries a placeholder: ${JSON.stringify(landing.inputPlaceholder)}`);
  }
  if (landing.placeholders !== 0) {
    failure(`an empty day printed the page's placeholder ${landing.placeholders} time(s)`);
  }

  // ── 2b. a blank paragraph is blank, however many there are ───────────────
  // The operator opens two more blank paragraphs, which is where a placeholder
  // used to be repeated once per line. Nothing is printed, and nothing is written:
  // opening a line is not writing a note.
  await press(win, "Enter");
  await waitFor(
    win,
    `document.querySelectorAll("[data-note-block]").length === 2`,
    "a second blank paragraph",
  );
  await press(win, "Enter");
  await waitFor(
    win,
    `document.querySelectorAll("[data-note-block]").length === 3`,
    "a third blank paragraph",
  );
  const blanks = await sample(win);
  checks.emptyParagraphs = blanks;
  if (blanks.placeholders !== 0) {
    failure(`a blank paragraph printed the page's placeholder ${blanks.placeholders} time(s)`);
  }
  if ((blanks.renderedText ?? "") !== "") {
    failure(`an empty note painted ${JSON.stringify(blanks.renderedText)}`);
  }
  if (blanks.inputPlaceholder) {
    failure(`the open blank paragraph carries a placeholder: ${JSON.stringify(blanks.inputPlaceholder)}`);
  }
  if (blanks.writes !== 0) {
    failure(`opening blank paragraphs wrote the day (${blanks.writes} write(s))`);
  }
  await leaveTheLine(win);
  const collapsed = await sample(win);
  if (collapsed.blockCount !== 1) {
    failure(`an empty note settled into ${collapsed.blockCount} blocks, expected 1`);
  }

  // ── 3. typing writes the day with nothing pressed ────────────────────────
  const typed =
    "Rig day: wrote the note, and the review read it back.\n\n**Live preview**: the box renders as it is written.";
  const firstParagraph = "Rig day: wrote the note, and the review read it back.";
  const secondParagraph = "Live preview: the box renders as it is written.";
  const secondSource = "**Live preview**: the box renders as it is written.";
  await type(win, typed);
  const dirty = await sample(win);
  checks.afterTyping = dirty;
  // Nothing was pressed between the keystroke and this read: a page that needs a
  // control says so here, as "No note for this day yet" or as a live Save.
  if (dirty.status !== "Saving…") {
    failure(`typing did not mark the day as on its way to the vault: ${JSON.stringify(dirty.status)}`);
  }
  if (dirty.inputValue !== typed) {
    failure(
      `the writing line does not hold the note's own markdown: ${JSON.stringify(dirty.inputValue)}`,
    );
  }
  if (dirty.boxes !== 1 || dirty.rendering !== 0) {
    failure(
      `a newly written note is not one open line: boxes ${dirty.boxes}, rendered ${dirty.rendering}`,
    );
  }

  const firstWrites = await waitForWrite(win, 0, "the day to write itself");
  checks.firstWrite = firstWrites;
  if (firstWrites.length !== 1) {
    failure(`the first autosave wrote ${firstWrites.length} times, expected 1`);
  }
  if (firstWrites[0]?.date !== today) {
    failure(`the autosave wrote ${JSON.stringify(firstWrites[0]?.date)} instead of today (${today})`);
  }
  // The write names the day the page was showing when it made it: prose carried
  // onto another date is the one way an autosave can lose a day.
  if (firstWrites[0]?.shown !== firstWrites[0]?.date) {
    failure(
      `a write landed on ${JSON.stringify(firstWrites[0]?.date)} while the page showed ${JSON.stringify(firstWrites[0]?.shown)}`,
    );
  }
  // The file gets the markdown, the box got the prose: one note, two readings,
  // and neither is a copy of the other.
  if ((firstWrites[0]?.body ?? "").trimEnd() !== typed) {
    failure(`the autosave carried the wrong body: ${JSON.stringify(firstWrites[0]?.body)}`);
  }

  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-status"]').textContent.trim() === "Saved"`,
    "the page to report the write",
  );
  const saved = await sample(win);
  checks.afterSave = saved;
  // The latest row is today's note, and it reads date first with "(Today)" as
  // the parenthetical — the same way the heading above the box reads it.
  const savedTodayRow = saved.rows.find((row) => row.isoDate === today);
  if (!savedTodayRow) {
    failure(`the journal strip does not list the day just written: ${JSON.stringify(saved.rows)}`);
  } else if (!/^\d{1,2} \w{3} \d{4} \(Today\)$/.test(savedTodayRow.date ?? "")) {
    failure(
      `today's journal row reads ${JSON.stringify(savedTodayRow.date)}, not its date first with "(Today)"`,
    );
  }

  // The operator leaves the line, and the note settles into the paragraphs the
  // file holds: what was typed as markdown is now prose in the same box.
  await leaveTheLine(win);
  const written = await sample(win);
  checks.afterWriting = written;
  if (written.blockCount !== 2) {
    failure(`the note settled into ${written.blockCount} paragraph(s), expected 2`);
  }
  if (written.editing) failure("the writing line stayed open after the operator left it");
  if (written.strong !== "Live preview") {
    failure(`the box did not render the bold span: ${JSON.stringify(written.strong)}`);
  }
  if (written.showsMarkers) {
    failure("raw markdown markers are painted in the box");
  }
  if (!(written.renderedText ?? "").includes(secondParagraph)) {
    failure(`the rendered paragraph read ${JSON.stringify(written.renderedText)}`);
  }

  // ── 3b. opening one paragraph leaves the rest prose ─────────────────────
  // The heart of one box with live preview: the line under the caret shows its
  // own markdown, and only that line.
  await openBlock(win, 1);
  const opened = await sample(win);
  checks.openedParagraph = opened;
  if (opened.inputValue !== secondSource) {
    failure(
      `the opened paragraph is not its own markdown: ${JSON.stringify(opened.inputValue)}`,
    );
  }
  if (opened.writingLines !== 1) {
    failure(`opening a paragraph opened ${opened.writingLines} writing lines`);
  }
  if (opened.rendering !== 1) {
    failure(`opening one paragraph left ${opened.rendering} rendered, expected 1`);
  }
  if (!(opened.renderedText ?? "").includes(firstParagraph)) {
    failure("the paragraph above went raw along with the one under the caret");
  }
  // In place, not beside: the writing line occupies the column the prose held.
  if (!opened.inputRect || !opened.renderedRect) {
    failure("the box did not report both a writing line and a rendered paragraph");
  } else {
    if (opened.inputRect.left !== opened.renderedRect.left) {
      failure(
        `the writing line sits at x=${opened.inputRect.left} and the prose at x=${opened.renderedRect.left}: two columns`,
      );
    }
    if (opened.inputRect.left < (opened.boxRect?.left ?? 0)) {
      failure("the writing line escaped the box it belongs to");
    }
  }
  // The swap caught on camera: the second paragraph is its own markdown while the
  // first is still prose, in the one box.
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const editingShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, "daily-note-editing.png"), editingShot.toPNG());
  await leaveTheLine(win);

  // ── 3c. Enter starts the next paragraph, and that paragraph writes itself ──
  // The structural half of writing: a paragraph break is a new block, so the
  // file gets the blank line markdown needs without the operator typing one. The
  // paragraph then reaches the vault the same way the first one did.
  await openBlock(win, 1);
  await press(win, "Enter");
  const afterEnter = await sample(win);
  checks.afterEnter = afterEnter;
  if (afterEnter.blockCount !== 3) {
    failure(`Enter made ${afterEnter.blockCount} blocks, expected 3`);
  }
  if (afterEnter.inputValue !== "") {
    failure(`Enter did not open an empty paragraph: ${JSON.stringify(afterEnter.inputValue)}`);
  }
  const third = "A third paragraph, written after Enter.";
  await type(win, third);
  await leaveTheLine(win);
  const thirdWrites = await waitForWrite(win, firstWrites.length, "the third paragraph to write itself");
  checks.afterThirdParagraph = await sample(win);
  const threeUp = checks.afterThirdParagraph;
  if (thirdWrites.length !== firstWrites.length + 1) {
    failure(
      `writing one paragraph made ${thirdWrites.length - firstWrites.length} write(s), expected 1`,
    );
  }
  if (threeUp.blockCount !== 3 || threeUp.rendering !== 3) {
    failure(
      `the note did not settle into three rendered paragraphs: ${threeUp.blockCount} block(s), ${threeUp.rendering} rendered`,
    );
  }
  if (!(threeUp.renderedText ?? "").includes(third)) {
    failure(`the third paragraph did not render: ${JSON.stringify(threeUp.renderedText)}`);
  }
  if (!(thirdWrites[thirdWrites.length - 1]?.body ?? "").includes(third)) {
    failure(
      `the third paragraph did not reach the vault: ${JSON.stringify(thirdWrites[thirdWrites.length - 1]?.body)}`,
    );
  }

  // ── 3d. an idle page writes nothing ─────────────────────────────────────
  // The failure mode of an autosave is a write storm: a render, a focus move or
  // a timer that re-fires would show up as a growing ledger with no operator.
  const idleBefore = (await writesOf(win)).length;
  await idle(win, AUTOSAVE_SETTLE_MS);
  const idleAfter = (await writesOf(win)).length;
  checks.idleWrites = { before: idleBefore, after: idleAfter };
  if (idleAfter !== idleBefore) {
    failure(`an untouched page wrote ${idleAfter - idleBefore} more time(s) on its own`);
  }

  // ── 3e. a save landing mid-sentence leaves the writing line alone ────────
  // The debounce fires because the operator paused, and the ordinary pause is
  // mid-sentence: the line under the caret ends in a space that is not a typo,
  // it is the next word not being typed yet. The vault trims the end of a body —
  // that is the vault's business — and the page must not hand that trim back to
  // the box. A body the box did not emit is a body it re-cuts: the paragraph
  // closes, the prose renders, and the caret is gone in the middle of a sentence.
  //
  // The caret is read as `document.activeElement`, so the field is focused first:
  // this is the one claim in the rig that is about the writing line itself rather
  // than about what reached the vault.
  await openBlock(win, 2);
  const midSentence = "Mid-sentence: the day was written before the word was.";
  const typedMid = `${midSentence} `;
  const beforeMid = (await writesOf(win)).length;
  const midCaret = await typeWithCaret(win, typedMid);
  checks.midSentenceTyping = midCaret;
  if (!midCaret?.focused) {
    failure("the writing line never took the caret, so this step would prove nothing");
  }
  if (midCaret?.value !== typedMid) {
    failure(
      `the writing line did not take what was typed: ${JSON.stringify(midCaret?.value)}`,
    );
  }
  const midWrites = await waitForWrite(win, beforeMid, "the mid-sentence save to land");
  checks.midSentenceWrites = midWrites;
  if (midWrites.length !== beforeMid + 1) {
    failure(
      `a pause mid-sentence made ${midWrites.length - beforeMid} write(s), expected 1`,
    );
  }
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-status"]').textContent.trim() === "Saved"`,
    "the mid-sentence save to be reported",
  );
  const midSaved = await sample(win);
  checks.midSentenceAfterSave = midSaved;
  if (!midSaved.editing) {
    failure("a save landing mid-sentence closed the writing line the operator was in");
  }
  if (midSaved.inputValue !== typedMid) {
    failure(
      `a save landing mid-sentence rewrote the operator's line: ${JSON.stringify(midSaved.inputValue)}`,
    );
  }
  if (!midSaved.caretInBox) {
    failure("a save landing mid-sentence took the caret out of the box");
  }
  // The file still holds the note in the vault's own form: the trailing space is
  // trimmed out of the *file*, which is the vault's answer, while the box keeps
  // the keystroke that is still being typed on.
  const midOnDisk = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(today)}) ?? {}).bodyMarkdown ?? null`,
  );
  checks.midSentenceOnDisk = midOnDisk;
  const midExpected = `${firstParagraph}\n\n${secondSource}\n\n${midSentence}\n`;
  if (midOnDisk !== midExpected) {
    failure(
      `the mid-sentence save wrote ${JSON.stringify(midOnDisk)}, expected ${JSON.stringify(midExpected)}`,
    );
  }
  // And the trim the vault applied is not a change the page owes it back: a box
  // left "dirty" by a trailing space would write the same day again every
  // `AUTOSAVE_DELAY_MS` for as long as the operator thought about the next word.
  const midQuietBefore = (await writesOf(win)).length;
  await idle(win, AUTOSAVE_SETTLE_MS);
  const midQuietAfter = (await writesOf(win)).length;
  checks.midSentenceQuiet = { before: midQuietBefore, after: midQuietAfter };
  if (midQuietAfter !== midQuietBefore) {
    failure(
      `a line the vault trimmed was written ${midQuietAfter - midQuietBefore} more time(s) on its own`,
    );
  }
  // The moment on camera: the writing line still open with the operator's own
  // keystroke in it and the caret in it, over a status line that already reads
  // "Saved" — the day written without the box being touched.
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const midShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, "daily-note-midsentence.png"), midShot.toPNG());
  await leaveTheLine(win);

  // ── 4. an existing day loads, as prose ──────────────────────────────────
  await click(win, "daily-note-prev");
  await waitFor(
    win,
    `(document.querySelector('[data-testid="daily-note-editor"]')?.textContent ?? "").includes("Yesterday: a walk")`,
    "yesterday's note to load",
  );
  const previous = await sample(win);
  checks.previousDay = previous;
  // The day that is not today is the only state the shortcut back to today is
  // on screen in, so it gets its own picture: a review of the day's acts that
  // only ever saw today would never see the three-button row.
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const pastDayShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, "daily-note-past-day.png"), pastDayShot.toPNG());
  if (previous.dayDate !== yesterday) {
    failure(`Prev day landed on ${JSON.stringify(previous.dayDate)}, not ${yesterday}`);
  }
  if (previous.body !== "Yesterday: a walk, then the rig.") {
    failure(`yesterday's note did not load: ${JSON.stringify(previous.body)}`);
  }
  if (previous.status !== "Saved") {
    failure(`a day with a saved note reported ${JSON.stringify(previous.status)}`);
  }
  if (previous.nextPresent !== true || previous.nextDisabled !== false) {
    failure("the step forward was missing or inert on a past day, so today cannot be reached forward");
  }
  if (previous.nextText !== "") {
    failure(`the step forward still wears words: ${JSON.stringify(previous.nextText)}`);
  }
  if (previous.nextBorder !== "none") {
    failure(`the step forward still wears a ${previous.nextBorder} frame`);
  }
  if (previous.nextLabel !== "Next day") {
    failure(`the step forward is labelled ${JSON.stringify(previous.nextLabel)} to a screen reader`);
  }
  if (previous.editing) {
    failure("a day with a note opened its writing line instead of reading as prose");
  }
  // The extra Today shortcut joins the leading side without moving the date off
  // the box's centre.
  if (!previous.todayButton) {
    failure("a past day drew no shortcut back to today");
  }
  // The shortcut lives with the day's other acts, at the leading end of the
  // cluster — to the LEFT of focus mode, which is the cluster's trailing key.
  const todayPlacement = previous.todayPlacement ?? {};
  if (todayPlacement.present !== true) {
    failure("a past day drew no shortcut back to today");
  } else {
    if (todayPlacement.inActions !== true) {
      failure("the shortcut back to today is not in the header's action cluster");
    }
    if (todayPlacement.inPager) {
      failure("the shortcut back to today is still down in the pager");
    }
    if (todayPlacement.leftOfFocus !== true) {
      failure(
        `the shortcut back to today is not left of focus mode — the cluster reads ${JSON.stringify(todayPlacement.order)}`,
      );
    }
  }
  assertPagerOnBox(previous.layout, "on a past day");

  // ── 5. a draft typed and cleared leaves the day exactly as it was ────────
  // Autosave is a timer, not a keystroke: prose that is gone before the timer
  // fires must never reach the disk, or "I changed my mind" would write a note.
  await click(win, "daily-note-prev");
  // The wait is on the day being loaded, not on any decoration in the box: an
  // empty day is empty, and it says so by painting nothing at all.
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") === ${JSON.stringify(twoBack)}` +
      ` && (document.querySelector('[data-testid="daily-note-editor"]')?.textContent ?? "").trim() === ""`,
    "an empty day two days back",
  );
  const emptyDay = await sample(win);
  checks.emptyDay = emptyDay;
  if (emptyDay.body !== "") failure(`an empty day read ${JSON.stringify(emptyDay.body)}`);
  if (emptyDay.editing) failure("an empty day opened its writing line before it was clicked");
  if (emptyDay.placeholders !== 0) {
    failure(`an empty day printed the page's placeholder ${emptyDay.placeholders} time(s)`);
  }
  const writesBeforeBlank = (await writesOf(win)).length;
  await type(win, "typo");
  await type(win, "");
  await idle(win, AUTOSAVE_SETTLE_MS);
  const clearedBack = await sample(win);
  checks.afterClearedDraft = clearedBack;
  const writesAfterBlank = (await writesOf(win)).length;
  if (writesAfterBlank !== writesBeforeBlank) {
    failure(
      `a draft typed and cleared still wrote the day (${writesAfterBlank - writesBeforeBlank} write(s))`,
    );
  }
  if (clearedBack.body !== "") {
    failure(`a draft typed and cleared left ${JSON.stringify(clearedBack.body)} on the page`);
  }
  if (clearedBack.status !== "No note for this day yet") {
    failure(`an untouched empty day reported ${JSON.stringify(clearedBack.status)}`);
  }

  // ── 5b. clearing a day's prose is refused ────────────────────────────────
  // The vault's rule, seen from the page: a note must have something in it. The
  // day keeps its prose on disk and the operator is told why in words.
  await click(win, "daily-note-today");
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") === ${JSON.stringify(today)}`,
    "the Today control to return to today",
  );
  await click(win, "daily-note-prev");
  await waitFor(
    win,
    `(document.querySelector('[data-testid="daily-note-editor"]')?.textContent ?? "").includes("Yesterday: a walk")`,
    "yesterday's note to load again",
  );
  const beforeClear = (await writesOf(win)).length;
  await type(win, "");
  await leaveTheLine(win);
  await waitFor(
    win,
    `(window.dailyNoteWrites ?? []).length > ${beforeClear}`,
    "the clear attempt to reach the bridge",
  );
  await waitFor(
    win,
    "Boolean(document.querySelector('.form-error'))",
    "the refusal to be shown",
  );
  const cleared = await sample(win);
  checks.clearRefused = cleared;
  if (!(cleared.error ?? "").includes("needs something written")) {
    failure(`clearing a note was refused without the reason: ${JSON.stringify(cleared.error)}`);
  }
  if (cleared.body !== "") {
    failure(`the cleared draft was not kept as the operator left it: ${JSON.stringify(cleared.body)}`);
  }
  if (cleared.status !== "Not saved") {
    failure(`a refused day reported ${JSON.stringify(cleared.status)} instead of "Not saved"`);
  }
  const stillThere = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(yesterday)}) ?? {}).bodyMarkdown ?? null`,
  );
  checks.afterClearAttempt = stillThere;
  if (!(stillThere ?? "").includes("Yesterday: a walk")) {
    failure("a refused clear emptied the day on disk anyway");
  }

  // ── 5b. clearing a day's prose is refused, and the day is left as it was ──
  // The vault's rule, seen from the page: a note must have something in it. The
  // day keeps its prose on disk and the operator is told why in words. A refusal
  // is an *answer*, not a loss — the file is untouched — so the page does not
  // hold the operator on the day; leaving is the test, and the day's own file is
  // where "nothing was lost" is read.
  await click(win, "daily-note-prev");
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") !== ${JSON.stringify(yesterday)}`,
    "the operator to leave a day the vault refused",
  );
  // The refusal was about the day that was left: it goes with the day rather than
  // following the operator onto the next one.
  await waitFor(
    win,
    "!document.querySelector('.form-error')",
    "the refusal to clear as its day is left",
  );
  const left = await sample(win);
  checks.afterRefusedLeave = left;
  if (left.dayDate !== twoBack) {
    failure(
      `leaving a refused day landed on ${JSON.stringify(left.dayDate)}, expected ${twoBack}`,
    );
  }
  if (left.error) {
    failure(`a refusal followed the operator off the day: ${JSON.stringify(left.error)}`);
  }
  const keptOnDisk = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(yesterday)}) ?? {}).bodyMarkdown ?? null`,
  );
  if (!(keptOnDisk ?? "").includes("Yesterday: a walk")) {
    failure("the refused clear was still on disk after the operator left the day");
  }

  // ── 5c. a write that *fails* is not an answer, so the day is held ────────
  // The vault declining a body is a fact; a bridge that drops the call is not, and
  // nobody knows what reached the disk. This is the one case where leaving could
  // lose prose, so it is the one case where leaving is refused.
  const heldProse = "Two days back: the bridge dropped this once.";
  const beforeFailure = (await writesOf(win)).length;
  await win.webContents.executeJavaScript("window.dailyNoteThrowWrite = true");
  await type(win, heldProse);
  await waitFor(
    win,
    `(window.dailyNoteWrites ?? []).length > ${beforeFailure}`,
    "the dropped write to reach the bridge",
  );
  await waitFor(
    win,
    "Boolean(document.querySelector('.form-error'))",
    "the dropped write to be reported",
  );
  const failed = await sample(win);
  checks.writeFailed = failed;
  if (!(failed.error ?? "").includes("dropped")) {
    failure(`a dropped write was not reported in words: ${JSON.stringify(failed.error)}`);
  }
  if (!(failed.body ?? "").startsWith(heldProse)) {
    failure(`a dropped write lost the operator's text: ${JSON.stringify(failed.body)}`);
  }
  await click(win, "daily-note-today");
  await idle(win, 800);
  const held = await sample(win);
  checks.dayHeld = held;
  if (held.dayDate !== twoBack) {
    failure(
      `the page left a day whose write had failed: it is on ${JSON.stringify(held.dayDate)}, expected ${twoBack}`,
    );
  }
  if (!(held.body ?? "").startsWith(heldProse)) {
    failure("a held-back day did not keep the draft the operator typed");
  }

  // The bridge comes back, and Ctrl+S is the write that releases the day.
  await win.webContents.executeJavaScript("window.dailyNoteThrowWrite = false");
  const beforeRecovery = (await writesOf(win)).length;
  await pressShortcut(win, "s");
  await waitFor(
    win,
    `(window.dailyNoteWrites ?? []).length > ${beforeRecovery}`,
    "the re-sent write to land",
  );
  await waitFor(win, `!document.querySelector('.form-error')`, "the failure to clear");
  const recovered = await sample(win);
  checks.writeRecovered = recovered;
  if (!(recovered.body ?? "").startsWith(heldProse)) {
    failure(`the re-sent write lost the operator's text: ${JSON.stringify(recovered.body)}`);
  }
  if (recovered.status !== "Saved") {
    failure(`the re-sent write left the day reporting ${JSON.stringify(recovered.status)}`);
  }
  const heldOnDisk = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(twoBack)}) ?? {}).bodyMarkdown ?? null`,
  );
  if (!(heldOnDisk ?? "").startsWith(heldProse)) {
    failure("the re-sent write never reached the day's file");
  }
  // Released: the day the write failed on can now be left.
  await click(win, "daily-note-today");
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") === ${JSON.stringify(today)}`,
    "the operator to reach today once the write landed",
  );

  // ── 6. the future is closed, and unreadable days are not links ───────────
  // The wait is on the note, not on the day label: the label flips the moment the
  // date changes, so waiting on it would sample the box before the read landed.
  await click(win, "daily-note-today");
  await waitFor(
    win,
    `(document.querySelector('[data-testid="daily-note-editor"]')?.textContent ?? "").includes("Rig day: wrote the note")`,
    "today's note to come back",
  );
  const back = await sample(win);
  checks.backToToday = back;
  if (back.dayDate !== today) {
    failure(`returning to today landed on ${JSON.stringify(back.dayDate)}`);
  }
  if (back.nextPresent !== false) failure("a step forward was drawn again on today");
  if (!(back.body ?? "").includes(firstParagraph)) {
    failure(`returning to today lost the note: ${JSON.stringify(back.body)}`);
  }
  if (!(back.body ?? "").includes(secondParagraph)) {
    failure(`returning to today lost a paragraph: ${JSON.stringify(back.body)}`);
  }
  const futureRow = back.rows.find((row) => row.isoDate === tomorrow);
  if (futureRow) {
    failure(`a future-dated note was offered in the strip: ${JSON.stringify(futureRow)}`);
  }
  assertRows(back.rows, today, "after returning to today");
  const unreadable = back.rows.find((row) => row.link === false);
  checks.unreadableRow = unreadable ?? null;
  if (!unreadable) {
    failure("the file that names no real day was not reported as unreadable");
  } else if (unreadable.link) {
    failure("the unreadable day was offered as a link");
  }

  // ── 7. a refused write keeps the draft, and Ctrl+S is the retry ──────────
  // The operator opens today's first paragraph and replaces it. The rest of the
  // note must survive the refusal too: "keeps the draft" means all of it.
  const refused = "Rig day: the vault refused this once.";
  const beforeRefusal = (await writesOf(win)).length;
  await win.webContents.executeJavaScript("window.dailyNoteFailWrite = true");
  await type(win, refused);
  await waitFor(
    win,
    `(window.dailyNoteWrites ?? []).length > ${beforeRefusal}`,
    "the refused autosave to reach the bridge",
  );
  await waitFor(
    win,
    "Boolean(document.querySelector('.form-error'))",
    "the refusal to be shown",
  );
  const refusedSample = await sample(win);
  checks.refusedWrite = refusedSample;
  if (!(refusedSample.error ?? "").includes("refused")) {
    failure(`the refusal was not reported in words: ${JSON.stringify(refusedSample.error)}`);
  }
  if (!(refusedSample.body ?? "").startsWith(refused)) {
    failure(`a refused write lost the operator's text: ${JSON.stringify(refusedSample.body)}`);
  }
  if (!(refusedSample.body ?? "").includes(secondParagraph)) {
    failure(`a refused write lost the rest of the note: ${JSON.stringify(refusedSample.body)}`);
  }
  if (refusedSample.status !== "Not saved") {
    failure(`a refused day reported ${JSON.stringify(refusedSample.status)} instead of "Not saved"`);
  }

  // And it stops there. The vault said no to this exact body: a page that keeps
  // asking is a page that will hammer a broken vault.
  const refusedWrites = (await writesOf(win)).length;
  await idle(win, AUTOSAVE_SETTLE_MS);
  const quiet = (await writesOf(win)).length;
  checks.refusedQuiet = { before: refusedWrites, after: quiet };
  if (quiet !== refusedWrites) {
    failure(`the page retried a body the vault had refused ${quiet - refusedWrites} more time(s)`);
  }

  const beforeRetry = (await writesOf(win)).length;
  await win.webContents.executeJavaScript("window.dailyNoteFailWrite = false");
  await pressShortcut(win, "s");
  await waitFor(
    win,
    `(window.dailyNoteWrites ?? []).length > ${beforeRetry}`,
    "the retry to land",
  );
  const retried = await sample(win);
  checks.afterRetry = retried;
  if (!(retried.body ?? "").startsWith(refused)) {
    failure(`the retry did not keep the operator's text: ${JSON.stringify(retried.body)}`);
  }
  if (retried.error) failure(`the refusal stayed on screen after a successful write`);
  if (retried.status !== "Saved") {
    failure(`the retry left the day reporting ${JSON.stringify(retried.status)}`);
  }

  // ── 8. the Review page shows the days the period covers ──────────────────
  // The same journal, read through the window the review's period names: the
  // operator sees the days the companion's period pack was given, and only those.
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/review/weekly")`);
  await waitFor(
    win,
    `Boolean(document.querySelector(".review-notes__header"))`,
    "the review panel to render",
  );
  await waitFor(
    win,
    `(() => { const el = document.querySelector(".review-notes .muted"); return !el || !el.textContent.includes("Reading"); })()`,
    "the panel's window read to settle",
  );
  const panel = await win.webContents.executeJavaScript(PANEL_SAMPLE);
  checks.panel = panel;
  const windowCall = await win.webContents.executeJavaScript(
    "window.dailyNoteWindowCalls[window.dailyNoteWindowCalls.length - 1]",
  );
  checks.panelWindow = windowCall;
  // What the panel must show, computed from the journal and the window the page
  // itself asked for: the set is a fact about the run's own day, not a constant.
  const journalDates = await win.webContents.executeJavaScript(
    "[...window.dailyNoteJournal.keys()]",
  );
  const expectedDays = journalDates
    .filter((date) => date >= windowCall.start && date <= windowCall.end)
    .filter((date) => date <= today)
    .sort()
    .reverse();
  checks.panelExpectedDays = expectedDays;
  if (panel.heading !== "Daily notes in this period") {
    failure(`the panel heading read ${JSON.stringify(panel.heading)}`);
  }
  if (panel.rows.length !== expectedDays.length) {
    failure(
      `the panel listed ${panel.rows.length} day(s), expected ${expectedDays.length} (${JSON.stringify(expectedDays)})`,
    );
  }
  if (
    JSON.stringify(panel.rows.map((row) => row.testId)) !==
    JSON.stringify(expectedDays.map((date) => `review-note-${date}`))
  ) {
    failure(
      `the panel's days are not the period's, newest first: ${JSON.stringify(panel.rows.map((r) => r.testId))}`,
    );
  }
  if (panel.rows.some((row) => row.body !== null)) {
    failure("a collapsed day had already rendered its body");
  }
  if (panel.rows.some((row) => !row.excerpt)) {
    failure("a collapsed day showed no excerpt");
  }
  if (String(panel.count) !== String(expectedDays.length)) {
    failure(`the panel's count read ${JSON.stringify(panel.count)}`);
  }
  if (panel.onFire !== null) {
    failure(`the review panel reported an error: ${JSON.stringify(panel.onFire)}`);
  }

  // Opening a day renders that day's markdown and nothing else's. The expected
  // text is the journal's own body for that date, read from the harness, so the
  // claim is about the note the page was given rather than a string in the rig.
  const firstDay = expectedDays[0];
  const firstBody = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(firstDay)}) ?? {}).bodyMarkdown ?? ""`,
  );
  const firstLine = String(firstBody).split("\n").find((line) => line.trim() !== "") ?? "";
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="review-note-${firstDay}"]').click()`,
  );
  await waitFor(
    win,
    `document.querySelector('[data-testid="review-note-${firstDay}"]').getAttribute("aria-expanded") === "true"`,
    "the day to open",
  );
  const openedPanel = await win.webContents.executeJavaScript(PANEL_SAMPLE);
  checks.panelOpened = openedPanel;
  const openedRow = openedPanel.rows.find((row) => row.testId === `review-note-${firstDay}`);
  const stillClosed = openedPanel.rows.filter((row) => row.testId !== `review-note-${firstDay}`);
  if (!(openedRow?.body ?? "").includes(firstLine.replace(/^#\s*/, ""))) {
    failure(
      `an opened day did not render its note: ${JSON.stringify(openedRow?.body)} for ${JSON.stringify(firstLine)}`,
    );
  }
  if (stillClosed.some((row) => row.body !== null)) {
    failure("opening one day rendered another day's body");
  }

  // The panel's own artifact: one day open, the rest one line each. Written here
  // rather than at the end so it shows the state this rig just proved.
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const panelShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, "daily-note-panel.png"), panelShot.toPNG());

  // ── 8b. a period with no notes says so, and offers the way in ────────────
  await win.webContents.executeJavaScript("window.dailyNoteEmptyWindow = true");
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/review/monthly")`);
  await waitFor(
    win,
    `(() => { const el = document.querySelector(".review-notes"); return el && /No daily notes in this period/.test(el.textContent); })()`,
    "the empty period to be reported",
  );
  const empty = await win.webContents.executeJavaScript(PANEL_SAMPLE);
  checks.panelEmpty = empty;
  if (empty.rows.length !== 0) failure("an empty period listed days");
  if (!empty.noteLinks.some((href) => (href ?? "").endsWith("/documents/daily-journal"))) {
    failure(`the empty panel offered no way to the day's page: ${JSON.stringify(empty.noteLinks)}`);
  }
  await win.webContents.executeJavaScript("window.dailyNoteEmptyWindow = false");

  // Back to the day's own page: the screenshot is the surface the feature exists
  // for, and the panel's claim is already in the report.
  await win.webContents.executeJavaScript(`window.dailyNoteGoto("/notes")`);
  await waitFor(
    win,
    `Boolean(document.querySelector(".note-live"))`,
    "the day's page to come back",
  );

  // ── 8c. wide page: the strip and the box are one centred block ────────────
  // At the default 1280px window the page is one column: read that first, so the
  // wide claim below is a change and not a layout that was always two columns.
  if (
    !landing.layout.editor ||
    !landing.layout.history ||
    !(landing.layout.history.top >= landing.layout.editor.top + landing.layout.editor.height)
  ) {
    failure(
      `at the default width the strip did not sit under the box: ${JSON.stringify(landing.layout)}`,
    );
  }

  const twoColumns = (sample, when) => {
    const layout = sample.layout;
    if (!layout.editor || !layout.history || !layout.page) {
      failure(`${when}: the page drew no box, no strip or no page to place them on`);
      return;
    }
    const chatLeft = (layout.shellClass ?? "").includes("shell--chat-left");
    const boxRight = layout.editor.left + layout.editor.width;
    const stripRight = layout.history.left + layout.history.width;
    const pageRight = layout.page.left + layout.page.width;
    // The strip and the box are one block in the middle of the page — the
    // Documents page's arrangement — so the room before the strip and the room
    // past the box are the same. Spread to the page's two edges, those two
    // numbers would differ by the whole gutter.
    const before = chatLeft
      ? layout.editor.left - layout.page.left
      : layout.history.left - layout.page.left;
    const after = chatLeft ? pageRight - stripRight : pageRight - boxRight;
    if (Math.abs(before - after) > 2) {
      failure(
        `${when}: the block is not centred — ${before}px before it and ${after}px after it`,
      );
    }
    if (Math.abs(layout.history.top - layout.editor.top) > 4) {
      failure(
        `${when}: the strip (top ${layout.history.top}) did not share a top edge with the box (top ${layout.editor.top})`,
      );
    }
    // The header and pager belong over the box, not over the strip.
    assertPagerOnBox(layout, when);
    // A side index, not a second focus: narrower than the box, on the side away
    // from the dock.
    if (layout.history.width >= layout.editor.width) {
      failure(
        `${when}: the strip is ${layout.history.width}px wide, not narrower than the box's ${layout.editor.width}px`,
      );
    }
    const gutter = chatLeft ? layout.history.left - boxRight : layout.editor.left - stripRight;
    if (gutter < 24) {
      failure(
        `${when}: the strip stands ${gutter}px from the box, inside the page's own gutter`,
      );
    }
    // The space between the strip and the box is the space between the box and
    // the dock: the same share of the page's room, not a fixed gutter beside a
    // margin that grows with the window.
    if (Math.abs(gutter - before) > 2) {
      failure(
        `${when}: ${gutter}px between the strip and the box, against ${before}px between the box and the dock`,
      );
    }
    // The strip's column holds every row it draws: a date cut short reads as a
    // different day, and a stamp that overflows reaches under the box.
    if (sample.stripFit.length === 0) {
      failure(`${when}: the strip drew no row to measure inside its column`);
    }
    for (const row of sample.stripFit) {
      if (row.dateClipped) {
        failure(`${when}: the row for ${row.isoDate} clips its date in a ${row.width}px column`);
      }
      if (row.overflow > 0) {
        failure(
          `${when}: the row for ${row.isoDate} overflows its column by ${row.overflow}px`,
        );
      }
    }
  };

  // The wide-page rule is a container query on the page: 78rem of page, not of
  // window. The one wide sidebar takes more of the frame than the old icon rail
  // did, so the window it takes to give the page that width is wider too.
  win.setContentSize(2000, 1040);
  await waitFor(
    win,
    `window.innerWidth >= 1990 && Boolean(document.querySelector(".shell"))`,
    "the wide window",
  );
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const wideRight = await sample(win);
  checks.wideRight = wideRight.layout;
  if (!(wideRight.layout.shellClass ?? "").includes("shell--chat-right")) {
    failure(`the wide page was not in the shipped dock arrangement: ${wideRight.layout.shellClass}`);
  }
  twoColumns(wideRight, "with the chat on the right");
  const wideRightShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(artifactsDir, "daily-note-split-right.png"),
    wideRightShot.toPNG(),
  );

  // The index's own picture: one older week opened, so the artifact shows both
  // shapes of the journal's file tree — a folder row and the files beneath it —
  // rather than only the folded labels. The panel is the subject, so the shot is
  // cropped to its own frame and a little air.
  const openedIndexWeek = await win.webContents.executeJavaScript(
    `(() => {
      const toggle = document.querySelector(".daily-note__week-toggle");
      if (!toggle) return false;
      toggle.click();
      return true;
    })()`,
  );
  if (!openedIndexWeek) failure("the journal index drew no folder row to open");
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const indexSample = await sample(win);
  if (!indexSample.chrome.historyPanel) {
    failure("the journal index drew no panel for its picture");
  }
  const indexBox = indexSample.layout.history;
  if (!indexBox) {
    failure("the journal index's own box could not be measured for its picture");
  } else {
    const air = 10;
    const historyShot = await win.webContents.capturePage({
      x: Math.max(0, Math.round(indexBox.left - air)),
      y: Math.max(0, Math.round(indexBox.top - air)),
      width: Math.round(indexBox.width + air * 2),
      height: Math.round(indexBox.height + air * 2),
    });
    fs.writeFileSync(
      path.join(artifactsDir, "daily-note-history.png"),
      historyShot.toPNG(),
    );
  }

  // Swap the dock to the leading edge: the strip changes sides with it, so the
  // box stays between the companion and the journal rather than under it. The
  // switch lives in the dock's own bottom action bar.
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="chat-side-switch"]').click()`,
  );
  await waitFor(
    win,
    `document.querySelector(".shell").classList.contains("shell--chat-left")`,
    "the chat dock to swap sides",
  );
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const wideLeft = await sample(win);
  checks.wideLeft = wideLeft.layout;
  twoColumns(wideLeft, "with the chat on the left");
  const wideLeftShot = await win.webContents.capturePage();
  fs.writeFileSync(
    path.join(artifactsDir, "daily-note-split-left.png"),
    wideLeftShot.toPNG(),
  );

  // Put the workspace back the way the rest of the run found it.
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-testid="chat-side-switch"]').click()`,
  );
  await waitFor(
    win,
    `document.querySelector(".shell").classList.contains("shell--chat-right")`,
    "the chat dock to return to the trailing edge",
  );

  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  await waitFor(
    win,
    `window.innerWidth <= ${DEFAULT_SIZE.width + 10}`,
    "the window to return to its default size",
  );
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );

  // ── 9. nothing unexpected, nothing on fire ───────────────────────────────
  // The full ledger of writes this run made, read after the last one.
  checks.writes = await writesOf(win);
  // Every write names the day the page was showing when it made it, for the whole
  // run rather than for the first write alone.
  const strayedWrite = checks.writes.find((write) => write.shown !== write.date);
  if (strayedWrite) {
    failure(
      `a write landed on a day the page was not showing: ${JSON.stringify(strayedWrite)}`,
    );
  }
  // What the journal holds at the end, keyed by day: the writes above say what
  // the page asked for, this says what the vault kept.
  checks.journal = await win.webContents.executeJavaScript(
    "Object.fromEntries([...window.dailyNoteJournal].map(([date, note]) => [date, note.bodyMarkdown]))",
  );
  const unexpected = await win.webContents.executeJavaScript("window.dailyNoteUnexpectedCalls");
  checks.unexpectedBridgeCalls = unexpected;
  if (unexpected.length > 0) {
    failure(`the page called bridge methods this rig does not model: ${unexpected.join(", ")}`);
  }
  checks.calls = await win.webContents.executeJavaScript("window.dailyNoteCalls");
  checks.consoleErrors = consoleErrors;
  if (consoleErrors.length > 0) failure(`console errors: ${consoleErrors.join(" | ")}`);

  // ── 10. the day's act stands by the page's name, above the box ─────────────
  // The operator asked for the Analyze note control to come up from the box's
  // foot and stand in the title row beside the page's name — above the prose it
  // commits, where it reads as the day's own verb rather than as a stray control
  // under the writing. Its quieter label (0.875rem, not the page's own 1rem) and
  // shorter key (~35.5px, not the ~39.6px the title row's square keys wear) still
  // keep it one step down from the page's own keys. Today and focus mode stay
  // where they were. The position is measured from the boxes the page draws —
  // inside the header, above the editor, on the title row's own line — and the
  // raised face in the palette the page is painted in, because a key that sits
  // quietly still has to read as a key.
  const automation = await win.webContents.executeJavaScript(`(() => {
    const row = document.querySelector(".daily-note__automations");
    const actions = document.querySelector(".daily-note__actions");
    const footer = document.querySelector(".daily-note__footer");
    const status = document.querySelector('[data-testid="daily-note-status"]');
    const editor = document.querySelector(".daily-note__editor");
    const compose = document.querySelector(".daily-note__compose");
    const header = document.querySelector(".daily-note__header");
    const titleRow = document.querySelector(".daily-note__title-row");
    const focus = document.querySelector(".daily-note__focus-mode");
    const button = document.querySelector('[data-testid="daily-note-analyze"]');
    const noteBox = document.querySelector(".daily-note__editor .note-live");
    if (!row || !editor || !button) return { present: false };
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    // A color-mix() resolves to either rgb() or color(srgb …) depending on the
    // engine's serializer; both are read to channel values here so the chroma
    // and the lift are measured on the paint, not on the token's spelling.
    const channels = (value) => {
      const mixed = String(value).match(/color\\(srgb\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)/);
      if (mixed) return [mixed[1], mixed[2], mixed[3]].map((v) => Math.round(Number(v) * 255));
      const rgb = String(value).match(/[\\d.]+/g) ?? [];
      return rgb.slice(0, 3).map(Number);
    };
    const root = getComputedStyle(document.documentElement);
    const rowBox = rect(row);
    const editorBox = rect(editor);
    const statusBox = status ? rect(status) : null;
    const focusBox = focus ? rect(focus) : null;
    const buttonBox = rect(button);
    const style = getComputedStyle(button);
    // The face is read off the painted gradient (a real property, so the engine
    // has resolved its colors) rather than off the custom property that fed it.
    const stops = String(style.backgroundImage).match(/(?:rgb|color\\(srgb)[^)]*\\)/g) ?? [];
    const fillTop = channels(stops[0] ?? "");
    const fillBottom = channels(stops[1] ?? stops[0] ?? "");
    const sheet = document.querySelector(".shell__main") ?? document.body;
    const page = channels(getComputedStyle(sheet).backgroundColor);
    return {
      present: true,
      inHeader: Boolean(header && header.contains(row)),
      inTitleRow: Boolean(titleRow && titleRow.contains(row)),
      inActions: Boolean(actions && actions.contains(row)),
      inCompose: Boolean(compose && compose.contains(row)),
      inFooter: Boolean(footer && footer.contains(row)),
      footerHasStatus: Boolean(footer && status && footer.contains(status)),
      // The autosave line keeps the foot's leading edge; the act takes its
      // trailing one, level with it.
      statusLeftOfRow: Boolean(statusBox && statusBox.right <= rowBox.left + 1),
      levelWithStatus: Boolean(
        statusBox &&
          Math.abs(
            (rowBox.top + rowBox.bottom) / 2 - (statusBox.top + statusBox.bottom) / 2,
          ) <= 8,
      ),
      // The title row keeps the page's own keys: focus mode is still up there.
      // Today is read by the day claims, which see it only off today.
      focusInTitleRow: Boolean(focus && actions && actions.contains(focus)),
      focusInHeader: Boolean(focus && header && header.contains(focus)),
      analyzeInActions: Boolean(actions && actions.contains(button)),
      belowBox: rowBox.top >= editorBox.bottom - 1,
      gapBelowBox: Math.round((rowBox.top - editorBox.bottom) * 10) / 10,
      aboveBox: rowBox.bottom <= editorBox.top + 1,
      gapAboveBox: Math.round(editorBox.top - rowBox.bottom),
      levelWithTitleRow: Boolean(
        titleRow &&
          Math.abs(
            (rowBox.top + rowBox.bottom) / 2 -
              (titleRow.getBoundingClientRect().top +
                titleRow.getBoundingClientRect().bottom) / 2,
          ) <= 4,
      ),
      // The cluster ends on the editor's own trailing edge, not the window's.
      rightEdgeOffBy: Math.round((rowBox.right - editorBox.right) * 10) / 10,
      insideBoxColumn:
        rowBox.left >= editorBox.left - 1 && rowBox.right <= editorBox.right + 1,
      // The act's size: a step down from the page's own type, and a shorter key
      // than the title row's square ones, measured from its box and styles.
      fontSize: Number.parseFloat(style.fontSize),
      pageFontSize: Number.parseFloat(root.fontSize),
      lineHeight: Number.parseFloat(style.lineHeight),
      paddingBlockTop: Number.parseFloat(style.paddingTop),
      paddingBlockBottom: Number.parseFloat(style.paddingBottom),
      height: Math.round(buttonBox.height * 100) / 100,
      focusHeight: focusBox ? Math.round(focusBox.height * 100) / 100 : null,
      heightBelowFocus: focusBox
        ? Math.round((focusBox.height - buttonBox.height) * 100) / 100
        : null,
      buttonRadius: parseFloat(style.borderTopLeftRadius),
      step: parseFloat(root.getPropertyValue("--radius-control")),
      // The day is a document: its box is square, not a rounded card.
      noteRadius: noteBox
        ? parseFloat(getComputedStyle(noteBox).borderTopLeftRadius)
        : null,
      backgroundImage: style.backgroundImage,
      boxShadow: style.boxShadow,
      color: style.color,
      disabled: button.disabled,
      label: (button.textContent || "").trim(),
      fillTop,
      fillBottom,
      page,
      // How far the face is from grey (a hue that is actually there) and from
      // the page it sits on (a face, not a hole cut in the sheet).
      faceChroma: fillTop.length === 3 ? Math.max(...fillTop) - Math.min(...fillTop) : 0,
      faceLift:
        fillTop.length === 3 && page.length === 3
          ? Math.abs(fillTop[0] - page[0]) +
            Math.abs(fillTop[1] - page[1]) +
            Math.abs(fillTop[2] - page[2])
          : 0,
      distinctStops: JSON.stringify(fillTop) !== JSON.stringify(fillBottom),
    };
  })()`);
  checks.automation = automation;
  if (!automation.present) {
    failure("the day's Analyze note button is not on the page at all");
  } else {
    // The act stands in the title row now, beside the page's name — and the
    // page's own keys stay where they were.
    if (automation.inHeader || automation.inTitleRow) {
      failure("the day's automation is still up in the title row, beside the page's name");
    }
    if (!automation.inCompose || !automation.inFooter) {
      failure("the day's automation is not in the box's foot inside the compose column");
    }
    if (automation.analyzeInActions) {
      failure("the day's automation is in the title row's action cluster");
    }
    if (!automation.focusInTitleRow || !automation.focusInHeader) {
      failure("focus mode did not stay in the title row as the page's own key");
    }
    if (!automation.belowBox) {
      failure(
        `the day's automation sits ${automation.gapBelowBox}px above the box's bottom edge, not under it`,
      );
    }
    if (Math.abs(automation.rightEdgeOffBy) > 2) {
      failure(
        `the day's automation ends ${automation.rightEdgeOffBy}px from the box's trailing edge, not on it`,
      );
    }
    if (!automation.footerHasStatus || !automation.statusLeftOfRow) {
      failure(
        "the box's foot does not keep the autosave line on its leading edge beside the day's act",
      );
    }
    if (!automation.levelWithStatus) {
      failure("the day's automation is not level with the autosave line it shares the foot with");
    }
    // One step down: the label is the 0.875rem rung, not the page's own 1rem.
    if (!(automation.fontSize >= 13 && automation.fontSize <= 14.5)) {
      failure(
        `the Analyze note label is ${automation.fontSize}px, not the 0.875rem step (13–14.5px)`,
      );
    }
    if (!(automation.fontSize <= 0.9 * automation.pageFontSize)) {
      failure(
        `the Analyze note label is ${automation.fontSize}px against the page's ${automation.pageFontSize}px base — not a step down`,
      );
    }
    // And a shorter key than the title row's square ones.
    if (!(automation.height >= 33 && automation.height <= 37)) {
      failure(
        `the Analyze note button is ${automation.height}px tall, not the ~35.5px key`,
      );
    }
    if (automation.focusHeight === null) {
      failure("the focus key's box could not be measured to compare the act's height");
    } else if (!(automation.height <= automation.focusHeight - 2)) {
      failure(
        `the Analyze note button is ${automation.height}px against the ${automation.focusHeight}px focus key — not at least 2px shorter`,
      );
    }
    if (!(automation.buttonRadius <= automation.step)) {
      failure(
        `the Analyze note button is rounded to ${automation.buttonRadius}px, past the ${automation.step}px step`,
      );
    }
    if (automation.disabled) {
      failure("the Analyze note button is disabled on a day that holds a written note");
    }
    if (!/linear-gradient/.test(automation.backgroundImage)) {
      failure(
        `the Analyze note button paints ${JSON.stringify(automation.backgroundImage)} instead of a filled face`,
      );
    }
    if (automation.boxShadow === "none" || !/inset/.test(automation.boxShadow)) {
      failure(
        `the Analyze note button wears ${JSON.stringify(automation.boxShadow)} — no bevel`,
      );
    }
    if (!(automation.faceChroma >= 24)) {
      failure(
        `the Analyze note button's face is ${JSON.stringify(automation.fillTop)} — grey, not the skin's accent`,
      );
    }
    if (!(automation.faceLift >= 40)) {
      failure(
        `the Analyze note button's face ${JSON.stringify(automation.fillTop)} is too close to the page ${JSON.stringify(automation.page)} to read as a control`,
      );
    }
    if (!automation.distinctStops) {
      failure("the Analyze note button's face is one flat stop, not a lit key");
    }
  }

  // ── 12. the calendar: this month, and only the days that have happened ──
  // The pager walks a day at a time; the calendar is how the operator reaches
  // the note they half remember. It opens on the month the page is on, reaches
  // back as far as they like, and cannot walk forward past today.
  await click(win, "daily-note-calendar");
  await waitFor(
    win,
    `Boolean(document.querySelector('[data-testid="day-picker"]'))`,
    "the calendar to open",
  );
  const picker = await pickerSample(win);
  checks.calendar = picker;
  // The artifact for this claim: the calendar open over the day, its month in
  // the header and every day after today drawn inert.
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const calendarShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, "daily-note-calendar.png"), calendarShot.toPNG());
  if (!picker.open) {
    failure("the calendar key opened nothing");
  } else {
    if (picker.role !== "dialog" || picker.label !== "Choose a day") {
      failure(
        `the calendar opened as ${JSON.stringify(picker.role)} labelled ${JSON.stringify(picker.label)}`,
      );
    }
    if (picker.position !== "fixed") {
      failure(`the calendar is ${JSON.stringify(picker.position)} rather than floating over the page`);
    }
    // The month hangs under the key it was opened from, and it stays inside the
    // window: a picker that opened over the calendar key or off the edge would
    // be a menu the operator cannot read.
    const { box, trigger: keyBox, viewport, rowWidths } = picker;
    if (!box || !keyBox || !viewport) {
      failure("the calendar's own box, its key's box or the window could not be measured");
    } else {
      if (box.top < keyBox.bottom - 1) {
        failure(
          `the calendar opens at ${box.top}, over the key it hangs from (${keyBox.bottom})`,
        );
      }
      if (box.left < 0 || box.top < 0 || box.right > viewport.width || box.bottom > viewport.height) {
        failure(
          `the calendar spills outside the window: ${box.left}…${box.right} × ${box.top}…${box.bottom} in ${viewport.width} × ${viewport.height}`,
        );
      }
      if (Math.abs(box.right - keyBox.right) > 8) {
        failure(
          `the calendar's trailing edge is ${box.right}, ${box.right - keyBox.right}px from its key's ${keyBox.right}`,
        );
      }
    }
    const rows = rowWidths ?? [];
    if (rows.length === 0) {
      failure("the calendar drew no week rows");
    }
    for (const width of rows) {
      if (width !== 7) {
        failure(`a week row of the calendar holds ${width} cells, not the seven days`);
      }
    }
    const monthLabel = new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${today}T00:00:00Z`));
    if (picker.month !== monthLabel) {
      failure(
        `the calendar opened on ${JSON.stringify(picker.month)}, not on the month the page is in (${JSON.stringify(monthLabel)})`,
      );
    }
    if (picker.nextMonthDisabled !== true) {
      failure("the calendar walks forward into months that hold no day it can choose");
    }
    const futureDays = picker.days.filter((day) => day.date > today);
    const liveFutureDays = futureDays.filter((day) => !day.disabled);
    if (futureDays.length === 0) {
      failure("the calendar drew no future days in this month, so the closed future was not tested");
    }
    if (liveFutureDays.length > 0) {
      failure(
        `the calendar offers ${liveFutureDays.map((day) => day.date).join(", ")} — days that have not happened`,
      );
    }
    // The month on screen is today's, which is the claim above. Yesterday can
    // belong to the month before it — this rig runs on the 1st of a month too —
    // so the calendar is stepped back to the month that draws it, the same two
    // presses the operator would make, and only then is the day chosen. What is
    // claimed stays the same: a day the calendar drew lands the page on it.
    let drawnDays = picker.days;
    if (!drawnDays.some((day) => day.date === yesterday)) {
      await click(win, "day-picker-prev-month");
      if (!(await waitForCell(win, yesterday))) {
        failure("the calendar drew no cell for yesterday, this month or the one before");
      }
      drawnDays = (await pickerSample(win)).days;
    }
    const chosen = drawnDays.find((day) => day.date === yesterday);
    if (!chosen) {
      failure("the calendar drew no cell for yesterday");
    } else if (chosen.disabled) {
      failure("the calendar refuses yesterday, a day that has happened");
    }
    const onScreen = picker.days.find((day) => day.today);
    if (!onScreen) {
      failure("the calendar did not mark today");
    } else if (onScreen.disabled) {
      failure("the calendar refuses today, the day the page is on");
    } else if (!onScreen.selected) {
      failure("the calendar did not mark the day the page is showing");
    } else if (onScreen.background === "rgba(0, 0, 0, 0)") {
      failure("the day the page is showing is painted like every other day");
    }
  }
  // The key reports that it is open, so the row says where the calendar hangs.
  const openKey = await sample(win);
  if (openKey.calendar.expanded !== "true") {
    failure(
      `the open calendar key reported aria-expanded=${JSON.stringify(openKey.calendar.expanded)}`,
    );
  }
  // Choosing a day the calendar drew lands the page on it — a day the pager
  // would have taken a press per day to reach.
  await click(win, `day-picker-day-${yesterday}`);
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") === ${JSON.stringify(yesterday)}`,
    "the calendar to land the page on yesterday",
  );
  await waitFor(
    win,
    `(document.querySelector('[data-testid="daily-note-editor"]')?.textContent ?? "").includes("Yesterday: a walk")`,
    "the chosen day's note to load",
  );
  const picked = await sample(win);
  checks.calendarPick = picked;
  if (picked.dayDate !== yesterday) {
    failure(`the calendar chose ${JSON.stringify(picked.dayDate)}, not yesterday`);
  }
  if (await pickerSample(win).then((state) => state.open)) {
    failure("the calendar stayed open after a day was chosen");
  }
  if (!picked.todayButton) {
    failure("after choosing a past day the shortcut back to today was not offered");
  }
  // Back to today for the artifacts.
  await click(win, "daily-note-today");
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-day"]').getAttribute("data-date") === ${JSON.stringify(today)}`,
    "the page to return to today",
  );

  // The artifact for this claim: the day's page with the note written, the act
  // on the box's foot under the prose, in the operator's own palette.
  await win.webContents.executeJavaScript(
    `document.querySelector(".daily-note__automations").scrollIntoView({ block: "nearest" })`,
  );
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const analyzeShot = await win.webContents.capturePage();
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(path.join(artifactsDir, "daily-note-analyze.png"), analyzeShot.toPNG());

  // The screenshot is today's page holding a written note — the state the
  // feature exists for.
  await win.webContents.executeJavaScript(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(artifactsDir, "daily-note.png"), image.toPNG());

  // ── 13. a skin switch leaves no ink of the skin it left behind ───────────
  // The operator's report: in Graphite, the Daily Note's raised Analyze key wore
  // a thin orange halo, and the focus page's key the same — the ember glow of
  // Forge, the palette they had switched away from. The test is the comparison a
  // cold window gives: load Graphite and note its paint, then load Forge, switch
  // to Graphite through the titlebar's own menu, and require every token and
  // every painted colour to match the cold window, with no warm chroma left in
  // either raised key.
  const GRAPHITE_NOTE = "Graphite day: the act and the sheet stay grey.";
  const noteIn = async (skin, label) => {
    await win.loadURL(`${url}?v=${Date.now()}&skin=${skin}`);
    await waitFor(win, "Boolean(window.dailyNoteReady)", `a ${label} page`);
    await type(win, GRAPHITE_NOTE);
    await waitFor(
      win,
      `(document.querySelector('[data-testid="daily-note-analyze"]') || {}).disabled === false`,
      `the ${label} act to be live`,
    );
    // The key grows its shadow back on the primitive's own transition when it
    // turns live, so the sample is taken after that has landed; a reading in the
    // middle would measure the transition, not the palette.
    await settle(win);
  };

  await noteIn("graphite", "cold Graphite");
  const coldPage = await win.webContents.executeJavaScript(SKIN_SAMPLE);
  await openFocusMode(win);
  const coldFocus = await win.webContents.executeJavaScript(SKIN_SAMPLE);
  await closeFocusMode(win);

  await noteIn("forge", "Forge");
  const switched = await switchToSkin(win, "graphite");
  const graphite = {
    switched,
    skin: null,
    cold: { page: coldPage, focus: coldFocus },
    live: null,
    tokenMismatches: [],
    paintMismatches: [],
  };
  checks.graphiteSwitch = graphite;
  if (!switched) {
    failure("the titlebar's theme menu could not switch the window from Forge to Graphite");
  } else {
    // The switch repaints over the raised key's shadow transition too: read the
    // settled window, which is the window the operator is left sitting in.
    await settle(win);
    const livePage = await win.webContents.executeJavaScript(SKIN_SAMPLE);
    await win.webContents.executeJavaScript(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    const graphiteShot = await win.webContents.capturePage();
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(
      path.join(artifactsDir, "daily-note-graphite.png"),
      graphiteShot.toPNG(),
    );
    await openFocusMode(win);
    const liveFocus = await win.webContents.executeJavaScript(SKIN_SAMPLE);
    const focusShot = await win.webContents.capturePage();
    fs.writeFileSync(
      path.join(artifactsDir, "daily-note-graphite-focus.png"),
      focusShot.toPNG(),
    );
    await closeFocusMode(win);

    graphite.skin = livePage.skin;
    graphite.live = { page: livePage, focus: liveFocus };
    if (livePage.skin !== "graphite" || livePage.mode !== coldPage.mode) {
      failure(
        `the switch left the window in ${JSON.stringify(livePage.skin)}/${JSON.stringify(livePage.mode)}, not Graphite/${JSON.stringify(coldPage.mode)}`,
      );
    }
    // A palette that hands a token to tokens.css must hand it back to tokens.css:
    // every one of these is written inline by Forge's line accent and by nothing
    // in Graphite, so a cold Graphite window carries none of it and a switch has
    // to land on the same values.
    for (const name of Object.keys(coldPage.tokens)) {
      const cold = coldPage.tokens[name].computed;
      const live = livePage.tokens[name].computed;
      if (cold !== live) {
        graphite.tokenMismatches.push(`${name}: ${JSON.stringify(live)} (cold ${JSON.stringify(cold)})`);
      }
    }
    // And the surfaces the operator named: the paint on the page's raised key and
    // on the focus page's must be the cold window's paint, not a memory of Forge.
    if (!coldPage.page || !coldFocus.focus) {
      failure("a cold Graphite window did not draw both raised keys, so the switch had nothing to be measured against");
    }
    if (coldPage.page) {
      for (const property of ["backgroundImage", "borderColor", "color", "boxShadow"]) {
        if (coldPage.page[property] !== livePage.page?.[property]) {
          graphite.paintMismatches.push(
            `page ${property}: ${JSON.stringify(livePage.page?.[property])} (cold ${JSON.stringify(coldPage.page[property])})`,
          );
        }
      }
    }
    if (coldFocus.focus) {
      for (const property of ["backgroundImage", "borderColor", "color", "boxShadow"]) {
        if (coldFocus.focus[property] !== liveFocus.focus?.[property]) {
          graphite.paintMismatches.push(
            `focus ${property}: ${JSON.stringify(liveFocus.focus?.[property])} (cold ${JSON.stringify(coldFocus.focus[property])})`,
          );
        }
      }
    }
    if (graphite.tokenMismatches.length > 0) {
      failure(
        `the Forge palette survived the switch to Graphite: ${graphite.tokenMismatches.join("; ")}`,
      );
    }
    if (graphite.paintMismatches.length > 0) {
      failure(
        `a raised key still paints like Forge after the switch to Graphite: ${graphite.paintMismatches.join("; ")}`,
      );
    }
    // The colourless theme's key is grey. Any warm ink at all is the bleed back.
    for (const [surface, paint] of [
      ["the page's Analyze key", livePage.page],
      ["the focus page's Analyze key", liveFocus.focus],
    ]) {
      if (!paint) {
        failure(`${surface} could not be read in Graphite`);
      } else if (paint.disabled) {
        failure(`${surface} is inert in Graphite, so its raised face was never painted`);
      } else if (paint.chroma > 2) {
        failure(
          `${surface} paints ${paint.chroma} units of chroma in Graphite (${JSON.stringify(paint.boxShadow)}) — colour in the colourless theme`,
        );
      }
    }
  }

  // ── 14. the arrows step VISUAL lines, and only leave from the true edges ───
  // The operator's report: in the day's box, some paragraphs skipped to their
  // bottom going down and went line by line going up, and others did the
  // opposite. A paragraph is one textarea and the textarea soft-wraps, so a
  // wrapped paragraph is several visual lines the old handler could not see: it
  // stepped by the text's own newlines and left a wrapped paragraph on the first
  // press. The claim is the operator's walk: a press steps one visual line, and
  // only from the paragraph's true first / last visual line does it leave, into
  // the neighbouring paragraph. The arrows are the browser's own key events
  // (`sendKey`), never a synthetic event whose default action never happens; W
  // is read from the rendered box itself, never from the handler's arithmetic.
  //
  // The scenario is built through the UI on a fresh day, with no harness
  // seeding: click into today's empty writing line, type a long single-line
  // paragraph that wraps to W >= 3, a hard-broken paragraph (Shift+Enter) whose
  // two logical lines each wrap, and short paragraphs either side for the
  // arrows to land in.
  await win.loadURL(`${url}?v=${Date.now()}&skin=${SKIN}`);
  await waitFor(win, "Boolean(window.dailyNoteReady)", "a fresh day's page");
  const arrowsLanding = await sample(win);
  checks.arrowsLanding = {
    dayDate: arrowsLanding.dayDate,
    editing: arrowsLanding.editing,
    body: arrowsLanding.body,
  };
  if (arrowsLanding.dayDate !== today) {
    failure(
      `the arrow walk opened ${JSON.stringify(arrowsLanding.dayDate)}, not today (${today})`,
    );
  }
  if (!arrowsLanding.editing || arrowsLanding.body !== "") {
    failure(
      `the arrow walk needs today's empty writing line: editing ${JSON.stringify(arrowsLanding.editing)}, body ${JSON.stringify(arrowsLanding.body)}`,
    );
  }
  // A person opens the day by clicking into the box; the pointer press is the
  // real one, so the page's own mousedown handling decides where the caret goes.
  if (!(await clickOn(win, INPUT))) {
    failure("the day's writing line could not be clicked into");
  }
  await waitFor(
    win,
    `document.activeElement === document.querySelector(${JSON.stringify(INPUT)})`,
    "the clicked writing line to take the caret",
  );

  const opening = "Opening short paragraph.";
  // Well past one line: at the box's own width this wraps to four visual lines,
  // and the claim below is about every one of them.
  const longLine =
    "The quick brown fox jumps over the lazy dog and keeps running through the meadow while the sun sets behind the hills and the river carries the last light of the day toward the sea where the boats are waiting.";
  const hardFirst =
    "The first hard-broken line goes on long enough that it wraps across more than one visual line in the editor without any newline of its own inside it.";
  const hardSecond =
    "The second hard-broken line also runs long enough to wrap over another visual line or two, which is the asymmetry the operator reported.";
  const closing = "Closing short paragraph.";
  const typedBlocks = [opening, longLine, `${hardFirst}\n${hardSecond}`, closing];
  const typedBody = typedBlocks.join("\n\n");

  const typeParagraph = async (text) => {
    const line = await typeWithCaret(win, text);
    if (!line?.focused) {
      failure(
        `the writing line lost the caret while typing ${JSON.stringify(text.slice(0, 24))}…`,
      );
    }
  };
  const enterParagraph = async (count) => {
    sendKey(win, "Enter");
    await waitFor(
      win,
      `document.querySelectorAll("[data-note-block]").length === ${count}`,
      `${count} paragraphs`,
    );
  };

  await typeParagraph(opening);
  await enterParagraph(2);
  await typeParagraph(longLine);
  await enterParagraph(3);
  // The hard break is a real Shift+Enter: the page leaves it to the browser, so
  // the newline lands inside the line the way the operator's own does.
  await typeParagraph(hardFirst);
  sendKey(win, "Enter", { modifiers: ["shift"], char: "\r" });
  await waitFor(
    win,
    `document.querySelector(${JSON.stringify(INPUT)}).value === ${JSON.stringify(`${hardFirst}\n`)}`,
    "the Shift+Enter hard break",
  );
  win.webContents.insertText(hardSecond);
  await waitFor(
    win,
    `document.querySelector(${JSON.stringify(INPUT)}).value === ${JSON.stringify(`${hardFirst}\n${hardSecond}`)}`,
    "the hard-broken paragraph's second line",
  );
  await enterParagraph(4);
  await typeParagraph(closing);

  // The day writes itself, and the walk must not be a second draft: the body
  // the vault receives is exactly the four paragraphs, read back off the
  // harness's own ledger so "autosaved exactly the typed body" is a fact about
  // this run rather than a string in the rig.
  const typedWrites = await waitForWrite(win, 0, "the typed day to autosave");
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-status"]').textContent.trim() === "Saved"`,
    "the typed day to report Saved",
  );
  checks.arrowsTyped = { blocks: typedBlocks, body: typedBody, writes: typedWrites };
  if (typedWrites.length !== 1) {
    failure(`typing the arrow scenario wrote the day ${typedWrites.length} time(s), expected 1`);
  }
  const typedWrite = typedWrites[typedWrites.length - 1];
  if ((typedWrite?.body ?? null) !== typedBody) {
    failure(
      `the arrow scenario's autosave carried ${JSON.stringify(typedWrite?.body)}, expected ${JSON.stringify(typedBody)}`,
    );
  }
  if (typedWrite?.date !== today) {
    failure(
      `the arrow scenario's autosave wrote ${JSON.stringify(typedWrite?.date)}, not today (${today})`,
    );
  }
  if (typedWrite?.shown !== typedWrite?.date) {
    failure(
      `a write landed on ${JSON.stringify(typedWrite?.date)} while the page showed ${JSON.stringify(typedWrite?.shown)}`,
    );
  }
  const arrowsOnDisk = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(today)}) ?? {}).bodyMarkdown ?? null`,
  );
  checks.arrowsOnDisk = arrowsOnDisk;
  if (arrowsOnDisk !== `${typedBody}\n`) {
    failure(
      `the vault holds ${JSON.stringify(arrowsOnDisk)} for the typed day, expected ${JSON.stringify(`${typedBody}\n`)}`,
    );
  }

  // The note's own paragraphs, read back before the walk: the source the
  // traversal must not change, compared again after it.
  const sourcesBefore = await paragraphSources(win);
  checks.arrowsSourcesBefore = sourcesBefore;
  if (JSON.stringify(sourcesBefore) !== JSON.stringify(typedBlocks)) {
    failure(
      `the day's paragraphs read ${JSON.stringify(sourcesBefore)}, expected the typed ${JSON.stringify(typedBlocks)}`,
    );
  }

  // W: the long paragraph's own visual lines, measured from the rendered box.
  await openParagraph(win, 1);
  await idle(win, 100);
  const longMeasure = await measureWritingLine(win);
  checks.arrowsLong = longMeasure;
  if (longMeasure?.value !== longLine) {
    failure(
      `the long paragraph opened as ${JSON.stringify((longMeasure?.value ?? "").slice(0, 40))}…, not the typed line`,
    );
  }
  if (longMeasure?.hardBreaks !== 0) {
    failure(
      `the long paragraph carries ${JSON.stringify(longMeasure?.hardBreaks)} newline(s), so it is not one soft-wrapped line`,
    );
  }
  if (!(longMeasure?.lines >= 3)) {
    failure(
      `the long paragraph drew ${JSON.stringify(longMeasure?.lines)} visual line(s), not the 3 the claim needs`,
    );
  }
  const longLines = longMeasure?.lines ?? 0;
  if (longLines > 0) {
    const downWalk = await walkParagraphLines(win, 1, "down", longLines, "long-down");
    checks.arrowsLongDown = downWalk;
    assertVisualWalk({
      when: "walking the long wrapped paragraph down",
      walk: downWalk,
      lines: longLines,
      direction: "down",
      from: 1,
      to: 2,
      toCaret: 0,
      length: longLine.length,
    });

    const upWalk = await walkParagraphLines(
      win,
      1,
      "up",
      longLines,
      "long-up",
      async () => {
        // The artifact: the wrapped paragraph open as its writing line, caret on
        // its own last visual line — the line an arrow press is supposed to step
        // through rather than out of.
        await win.webContents.executeJavaScript(
          "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
        );
        const shot = await win.webContents.capturePage();
        fs.mkdirSync(artifactsDir, { recursive: true });
        fs.writeFileSync(
          path.join(artifactsDir, "daily-note-arrows.png"),
          shot.toPNG(),
        );
        checks.arrowsShot = path.join("e2e", "artifacts", "daily-note-arrows.png");
      },
    );
    checks.arrowsLongUp = upWalk;
    assertVisualWalk({
      when: "walking the long wrapped paragraph up",
      walk: upWalk,
      lines: longLines,
      direction: "up",
      from: 1,
      to: 0,
      toCaret: null,
      length: longLine.length,
    });
  }

  // The hard-broken paragraph: two logical lines (one Shift+Enter), each
  // wrapping into more than one visual line, so the old handler's first-line /
  // last-line test reads the wrong edge in each direction — the operator's
  // asymmetry.
  await openParagraph(win, 2);
  await idle(win, 100);
  const hardShape = await measureHardBreakShape(win);
  checks.arrowsHardBreak = hardShape;
  if (!hardShape) {
    failure("the hard-broken paragraph could not be measured");
  } else {
    if (hardShape.logicalLines !== 2) {
      failure(
        `the hard-broken paragraph holds ${hardShape.logicalLines} logical line(s), not the 2 the claim needs`,
      );
    }
    for (const [index, wrapped] of hardShape.wrapped.entries()) {
      if (!(wrapped >= 2)) {
        failure(
          `the hard-broken paragraph's logical line ${index + 1} draws ${wrapped} visual line(s), not the 2+ the claim needs`,
        );
      }
    }
    if (!(hardShape.lines >= 4)) {
      failure(
        `the hard-broken paragraph drew ${JSON.stringify(hardShape.lines)} visual line(s), not the 4 the claim needs`,
      );
    }
  }
  const hardLines = hardShape?.lines ?? 0;
  if (hardLines > 0) {
    const hardDown = await walkParagraphLines(win, 2, "down", hardLines, "hard-down");
    checks.arrowsHardDown = hardDown;
    assertVisualWalk({
      when: "walking the hard-broken paragraph down",
      walk: hardDown,
      lines: hardLines,
      direction: "down",
      from: 2,
      to: 3,
      toCaret: 0,
      length: `${hardFirst}\n${hardSecond}`.length,
    });

    const hardUp = await walkParagraphLines(win, 2, "up", hardLines, "hard-up");
    checks.arrowsHardUp = hardUp;
    assertVisualWalk({
      when: "walking the hard-broken paragraph up",
      walk: hardUp,
      lines: hardLines,
      direction: "up",
      from: 2,
      to: 1,
      toCaret: null,
      length: `${hardFirst}\n${hardSecond}`.length,
    });
  }

  // The walk changed no text, and the day on disk is still exactly the body that
  // was typed — the arrows move a caret, not a document.
  const sourcesAfter = await paragraphSources(win);
  checks.arrowsSourcesAfter = sourcesAfter;
  if (JSON.stringify(sourcesAfter) !== JSON.stringify(sourcesBefore)) {
    failure(
      `the arrow walk changed the note: ${JSON.stringify(sourcesAfter)} differs from ${JSON.stringify(sourcesBefore)}`,
    );
  }
  await waitFor(
    win,
    `document.querySelector('[data-testid="daily-note-status"]').textContent.trim() === "Saved"`,
    "the day to be Saved after the walk",
  );
  await idle(win, AUTOSAVE_SETTLE_MS);
  const afterWrites = await writesOf(win);
  checks.arrowsWrites = afterWrites;
  const wandered = afterWrites.find(
    (write) => write.body !== typedBody || write.date !== today,
  );
  if (wandered) {
    failure(`the arrow walk wrote ${JSON.stringify(wandered)} instead of the typed day`);
  }
  if (afterWrites.length !== typedWrites.length) {
    failure(
      `the arrow walk added ${afterWrites.length - typedWrites.length} write(s) for text it did not change`,
    );
  }
  const stillOnDisk = await win.webContents.executeJavaScript(
    `(window.dailyNoteJournal.get(${JSON.stringify(today)}) ?? {}).bodyMarkdown ?? null`,
  );
  checks.arrowsOnDiskAfter = stillOnDisk;
  if (stillOnDisk !== `${typedBody}\n`) {
    failure(
      `the day's file holds ${JSON.stringify(stillOnDisk)} after the walk, expected the typed body`,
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
    path.join(artifactsDir, "daily-note.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  console.log(`rail:      ${JSON.stringify(labels)}`);
  console.log(
    `box:       ${landing.boxes} editor, ${landing.splits} split, ${landing.previews} preview pane`,
  );
  console.log(`chrome:    ${landing.chrome.saveControls} save control, radius step ${landing.chrome.step}px`);
  console.log(`landing:   ${JSON.stringify(landing.day)} — ${JSON.stringify(landing.status)}`);
  console.log(`written:   ${threeUp.blockCount} paragraph(s), <strong> ${JSON.stringify(threeUp.strong)}`);
  console.log(`autosave:  ${checks.writes.length} write(s) over the run, ${checks.afterSave.status}`);
  console.log(`opened:    ${JSON.stringify(opened.inputValue)}`);
  console.log(`clear:     ${JSON.stringify(cleared.error)}`);
  console.log(`refused:   ${JSON.stringify(refusedSample.error)}`);
  console.log(`panel:     ${JSON.stringify(windowCall)} → ${JSON.stringify(panel.rows.map((r) => r.testId))}`);
  console.log(`panel 0:   ${JSON.stringify(empty.empty)}`);
  console.log(`failures:  ${errors.length === 0 ? "none" : errors.join("; ")}`);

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
  console.error("daily-note rig timed out");
  app.exit(1);
}, 120_000);
