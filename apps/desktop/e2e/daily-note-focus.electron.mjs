/**
 * Drives Daily Note "focus mode" in a real Electron window and turns what the
 * page and the sheet actually render into `e2e/artifacts/daily-note-focus.{json,png}`.
 *
 * Dev server up, then:
 *
 *   node_modules/.bin/electron e2e/daily-note-focus.electron.mjs
 *
 * Exit code 0 = every step ran. The JSON report is the repeatable artifact: the
 * test file (`tests/daily-note-focus-ui-e2e.test.ts`) holds the assertions, this
 * file holds the interactions and the measurements, so a failure names a state
 * rather than a line of driver code.
 *
 * The page is the EXISTING daily-note harness (`e2e/daily-note.html`), so the
 * surface under test is the shipped one: the real shell, the real rail, the real
 * Daily Note page and the real `LiveMarkdownEditor`, with only the IPC bridge
 * stubbed. The driver waits on `window.dailyNoteReady` before it samples, so a
 * slow first Vite transform is never mistaken for a page that never painted.
 *
 * What is measured that a screenshot cannot show: the page's own keys — the focus
 * key's place at the trailing end of the title row's cluster, its bare glyph —
 * no frame, no fill — the height it shares with the cluster's token, and the
 * cluster's order ("back to today", then focus mode) both on today and off it;
 * the day's act on the box's foot — under the editor it commits, level with the
 * autosave line, outside the keys cluster, one type step down from the page's
 * chrome, inert on an empty day and live on a written one; the sheet's own frame, panel measure and centring in a
 * 1280px window; the title's centre against the panel's centre; the cross's
 * corner; the scrim's computed backdrop-filter and its dim; that the page behind
 * is still mounted; that the page of paper is headed by the day's date and footed
 * by the autosave band and the day's own acts, each in its own place; which of the
 * three dismissals closed it; that a sentence typed in the modal reaches the
 * day's autosave ledger on the day the page was showing, then reads back in the
 * page editor behind; and that pressing the day's act on the page of paper leaves
 * the sheet and puts the act's chat, with its first turn on screen, in the dock
 * behind.
 *
 * ── How this rig can fail (written before the assertions) ────────────────────
 *
 *  1. The page's keys are not the page's: focus mode is missing, is not in the
 *     header's title row, is not in the actions cluster, is not that cluster's
 *     last key, is not the icon-only bare button it claims to be (a labelled
 *     word, a drawn frame or fill, no aria-label, no icon, or an icon squeezed to
 *     a sliver), is not the height of the cluster's own token, or the cluster's
 *     right edge is not on the title row's trailing edge.
 *  1a. The day's act is not where the page puts it: Analyze note is missing, in
 *     the title row's keys cluster, up beside the heading instead of under the
 *     box, outside the box's own column, not one type step down in label and
 *     height, or live on a day with nothing written in it (or inert on a written
 *     one).
 *  2. Clicking it paints no sheet, or the sheet is not the shared frame: the
 *     root must carry both `data-focus-overlay` and `data-sheet-overlay`, and the
 *     panel must be `.focus-overlay__panel`.
 *  3. The panel is not a page of paper: not the page's own measure, narrower
 *     than the writing column it replaced, or not centred horizontally.
 *  4. The title is not "Daily Journal", not centred over the panel, or not at the
 *     panel's top; the cross is not inside the panel, not in its top-right,
 *     or not labelled "Close focus mode".
 *  4a. The page shows two headings: the sheet's own title is still painted
 *     above the date, so the page is headed twice instead of once.
 *  4b. The date is not the page's one heading: not centred on the panel's true
 *     centre, not a heading, or not above the prose it heads.
 *  4c. The paper's corner label is missing, outside the panel, reading anything
 *     other than "Daily Journal", not in the shell's eyebrow case, not above the
 *     date, not on the close control's line, or not clearing the left border and
 *     the top border by the same air. Or the date starts so close under it that
 *     the head reads as one crowded line.
 *  4d. The page is still a card: the panel, or the clip inside it, keeps a
 *     corner radius.
 *  5. The scrim does not blur or does not dim (no `blur(...)` in the computed
 *     backdrop-filter, an opaque background).
 *  6. Focus mode replaces the page instead of covering it: `.daily-note` or
 *     `.nav-rail` leaves the DOM, so closing would not hand the page back.
 *  7. The modal editor is not the shared one box: `[data-testid=
 *     "daily-note-focus-editor"]` must be a `.note-live` inside
 *     `.focus-overlay__note`, and the sheet must draw exactly one of them.
 *  8. The body does not lock while it is up (`document.body.style.overflow`).
 *  9. Any of the three exits fails: the cross does not close it, a real press on
 *     the scrim does not close it, Escape does not close it — or the press
 *     lands on the panel, in which case the scrim test proved nothing.
 * 10. Typing in the modal does not write the SAME draft: the sentence never
 *     reaches `window.dailyNoteWrites`, reaches it for a day other than
 *     `window.dailyNoteToday`, or is written while the page shows another day.
 * 11. Closing loses the draft: the page editor behind must hold the sentence as
 *     prose or as its open writing line.
 * 12. The page of paper is not headed by the day, or the date sits under the
 *     prose rather than over it.
 * 13. The page of paper has no foot, the foot sits above the prose, the
 *     autosave band is missing or collapses when it has no words (so the page
 *     jumps when the notification lands), or the day's own acts are missing.
 * 13a. The page's key does not sit on the page's bottom inset: it clears the
 *     right border and the bottom border by different distances.
 * 14. Pressing the day's act (Analyze note) inside the sheet leaves focus mode
 *     up, or opens no chat — or opens one the operator cannot see: the dock is
 *     collapsed, the pane is on another surface, the thread is not the act's,
 *     or its turn was never sent with the day's note as context.
 * 15. A console error happened, or the page reached a bridge method this rig
 *     does not model (`window.dailyNoteUnexpectedCalls`).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme } from "electron";

// An occluded window stops painting, and a window that stops painting stops
// firing requestAnimationFrame: a rig that waits on a frame then hangs until its
// watchdog instead of failing.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const artifactsDir = path.join(here, "artifacts");
const url =
  process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173/e2e/daily-note.html";
const DEFAULT_SIZE = { width: 1280, height: 900 };
/** The page of paper's own measure: 56rem at the app's 16px root. */
const PANEL_MEASURE = 56 * 16;
/** The sentence typed in the modal: distinctive, and no markdown of its own. */
const SENTENCE = "Focus mode: the note was written with the day on one surface.";
/**
 * What the shelf's paper writes over the journal's own page: a sentence no other
 * step types, so the page behind it can be read for *this* write.
 */
const SHELF_SENTENCE =
  "Shelf paper: the journal's page behind the scrim took this sentence back.";
/** The sheet's exit motion outlives the close request; the unmount is after it. */
const EXIT_MS = 140;
/** The page's autosave is a timer; a rig that waits less would read it as lost. */
const AUTOSAVE_SETTLE_MS = 700;

/**
 * Read the trigger, the page behind, and the sheet (when one is up) straight off
 * the rendered DOM. The same sample is taken from every state, so a state that
 * should be closed and one that should be open differ only by what is mounted.
 */
const SAMPLE = `(() => {
  const round = (n) => Math.round(n * 100) / 100;
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: round(r.left),
      top: round(r.top),
      right: round(r.right),
      bottom: round(r.bottom),
      width: round(r.width),
      height: round(r.height),
    };
  };
  const centre = (b) => (b ? { x: round(b.left + b.width / 2), y: round(b.top + b.height / 2) } : null);
  const text = (el) => ((el && el.textContent) || "").trim();

  const header = document.querySelector(".daily-note__header");
  const titleRow = document.querySelector(".daily-note__title-row");
  const actions = document.querySelector(".daily-note__actions");
  const trigger = document.querySelector('[data-testid="daily-note-focus"]');
  const automations = document.querySelector(".daily-note__automations");
  const analyze = automations ? automations.querySelector("button") : null;
  // The box and its foot: the day's act belongs to the foot now, judged against
  // the editor's own trailing edge in the same viewport. (pageEditor below is
  // the box's own note-live element; this is the column that holds it.)
  const compose = document.querySelector(".daily-note__compose");
  const editorWrap = document.querySelector(".daily-note__editor");
  const pageFooter = document.querySelector(".daily-note__footer");
  const pageStatus = document.querySelector('[data-testid="daily-note-status"]');

  const overlay = document.querySelector("[data-focus-overlay]");
  const panel = document.querySelector(".focus-overlay__panel");
  const chrome = document.querySelector(".focus-overlay__chrome");
  // The sheet's title is looked up by its id, not by its class: the frame gives
  // it the visually-hidden class instead of the title class when the title is
  // hidden, and the id is what labels the dialog either way.
  const sheetTitle = document.querySelector("#sheet-overlay-title");
  const close = document.querySelector(".focus-overlay__close");
  const sheetBody = document.querySelector(".focus-overlay__body");
  const note = document.querySelector(".focus-overlay__note");
  const editor = document.querySelector('[data-testid="daily-note-focus-editor"]');
  const focusInput = document.querySelector('[data-testid="daily-note-focus-editor-input"]');
  const overlayStyle = overlay ? getComputedStyle(overlay) : null;

  // The page of paper: the day's date at the top, the prose in the middle, and
  // the foot under it with the autosave band and the day's own acts.
  const pageDate = document.querySelector('[data-testid="focus-overlay-date"]');
  const foot = document.querySelector(".focus-overlay__foot");
  const statusLine = document.querySelector('[data-testid="focus-overlay-status"]');
  const focusActions = document.querySelector(".focus-overlay__actions");
  const focusAction = focusActions ? focusActions.querySelector("button") : null;
  // The surface's name at the paper's corner: the shell's one wing eyebrow,
  // scoped to the sheet so the Daily Note page's own eyebrow behind it is not
  // mistaken for this one.
  const eyebrow = panel ? panel.querySelector('[data-testid="wing-eyebrow"]') : null;
  // The clip: the frame moved its corner cut inside the panel (settings' search
  // straddles the panel's top border), so a square page has to square both.
  const panelClip = panel ? panel.querySelector(".sheet-overlay__clip") : null;
  // The label's TEXT line, not its band: the eyebrow shares the close control's
  // 1.75rem band so its optical centre can be tested there, but the air the
  // operator sees at the corner is the painted line, so that is what the corner
  // claim is measured from.
  const eyebrowLine = (() => {
    if (!eyebrow) return null;
    const range = document.createRange();
    range.selectNodeContents(eyebrow);
    const r = range.getBoundingClientRect();
    return { left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom) };
  })();

  // The dock, where an act's chat lands: the panel itself, the shell's own
  // "dock is open" class, the thread header that names the chat, and the turn
  // bubbles the page's act put there.
  const chatPanel = document.querySelector(".chat-panel");
  const shell = document.querySelector(".shell");
  const chatHeading = document.querySelector(".chat-panel__heading--thread");
  const chatUserMessages = Array.from(
    document.querySelectorAll(
      ".chat-panel__message--user .chat-panel__message-content",
    ),
  ).map((el) => (el.textContent || "").trim());

  const page = document.querySelector(".daily-note");
  const rail = document.querySelector(".nav-rail");
  const pageEditor = document.querySelector(".daily-note__editor .note-live");
  // What the operator would read as the note behind the sheet: the writing line
  // as its raw markdown when one is open, every other paragraph as its prose.
  const pageBlocks = pageEditor
    ? Array.from(pageEditor.querySelectorAll("[data-note-block]"))
    : [];
  const pageBody = pageBlocks
    .map((el) => {
      const area = el.querySelector("textarea");
      if (area) return area.value;
      if (el.querySelector(".note-live__placeholder")) return "";
      return el.textContent || "";
    })
    .join("\\n\\n")
    .trim();

  const triggerBox = box(trigger);
  const automationsBox = box(automations);
  const analyzeBox = box(analyze);
  const panelBox = box(panel);
  const footBox = box(foot);
  const editorBox = box(editorWrap);
  const pageFooterBox = box(pageFooter);
  const titleRowBox = box(titleRow);
  const actionsBox = box(actions);

  return {
    // The document's own path and the router's: the rig mounts MemoryRouter, so
    // the address under test is only readable from the router's location.
    path: location.pathname,
    route: window.dailyNotePath ?? null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    bodyOverflowStyle: document.body.style.overflow,
    pageMounted: Boolean(page),
    railMounted: Boolean(rail),
    // The page the app kept behind the sheet, and which page it is: the shelf's
    // Daily Journal row is quick access, so opening it may change the address but
    // must never change the page under the paper.
    backgroundPath: window.dailyNoteBackgroundPath ?? null,
    background: {
      reviewMounted: Boolean(document.querySelector('[data-testid="review-layout"]')),
      journalMounted: Boolean(page),
    },
    pageEditorMounted: Boolean(pageEditor),
    pageEditorOpenLine: Boolean(pageEditor && pageEditor.querySelector("textarea")),
    pageEditorBody: pageEditor ? pageBody : null,
    trigger: trigger
      ? {
          present: true,
          tag: trigger.tagName,
          box: triggerBox,
          centre: centre(triggerBox),
          ariaLabel: trigger.getAttribute("aria-label"),
          titleAttr: trigger.getAttribute("title"),
          text: (trigger.textContent || "").trim(),
          svg: Boolean(trigger.querySelector("svg")),
          // The icon's *own* box, not just its presence: the trigger is icon-only,
          // so an icon squeezed to a sliver by a padding override is a control
          // that looks like an empty square however present the <svg> is.
          svgBox: box(trigger.querySelector("svg")),
          disabled: Boolean(trigger.disabled),
          inHeader: Boolean(header && header.contains(trigger)),
          inTitleRow: Boolean(titleRow && titleRow.contains(trigger)),
          inActions: Boolean(actions && actions.contains(trigger)),
          // Focus mode is the page's own key: the cluster holds the way back to
          // today (only off today) and this key, and nothing else. It is the
          // trailing end of the title row's chrome; the day's verb — the act that
          // commits the note — is not beside it any more.
          lastInActions: Boolean(
            actions && actions.contains(trigger) && actions.lastElementChild === trigger,
          ),
          // The cluster's own dims, resolved from the stylesheet through a probe
          // rather than copied into the rig: a key that stopped wearing the
          // token would fail against the token the sheet still resolves to.
          actHeight: (() => {
            if (!actions) return null;
            const probe = document.createElement("div");
            probe.style.height = "var(--daily-note-act-height)";
            actions.appendChild(probe);
            const resolved = parseFloat(getComputedStyle(probe).height);
            probe.remove();
            return Number.isFinite(resolved) ? round(resolved) : null;
          })(),
          // The bare key: no frame and no fill, in a box that stands the height
          // of the cluster's token and no wider than it is tall.
          borderStyle: getComputedStyle(trigger).borderStyle,
          borderWidth: parseFloat(getComputedStyle(trigger).borderTopWidth),
          radius: parseFloat(getComputedStyle(trigger).borderTopLeftRadius),
          // No frame, no fill: the icon is the whole control now.
          background: getComputedStyle(trigger).backgroundColor,
        }
      : { present: false },
    // The box the page's own keys sit on: the trailing end of the title row.
    actionCluster: actionsBox
      ? {
          box: actionsBox,
          rightGap: titleRowBox
            ? round(Math.abs(actionsBox.right - titleRowBox.right))
            : null,
        }
      : null,
    automations: automations
      ? {
          present: true,
          box: automationsBox,
          centre: centre(automationsBox),
          analyzeBox,
          analyzeTestId: analyze ? analyze.getAttribute("data-testid") : null,
          analyzeText: analyze ? text(analyze) : null,
          analyzeDisabled: analyze ? Boolean(analyze.disabled) : null,
          // The operator asked for the act one step down from the page's chrome:
          // a smaller label and a shorter key. Both are read off the painted
          // control, not off the class that was meant to set them.
          analyzeFontSize: analyze ? parseFloat(getComputedStyle(analyze).fontSize) : null,
          analyzeHeight: analyzeBox ? round(analyzeBox.height) : null,
          // Where the act's cluster is: on the box's foot, under the prose it
          // commits and level with the autosave line, which keeps the foot's
          // leading edge. It is NOT one of the page's keys — the focus key keeps
          // the title row's trailing end.
          inHeader: Boolean(header && header.contains(automations)),
          inTitleRow: Boolean(titleRow && titleRow.contains(automations)),
          inActions: Boolean(actions && actions.contains(automations)),
          inCompose: Boolean(compose && compose.contains(automations)),
          inFooter: Boolean(pageFooter && pageFooter.contains(automations)),
          aboveBox: Boolean(editorBox && automationsBox.bottom <= editorBox.top + 1),
          belowBox: Boolean(editorBox && automationsBox.top >= editorBox.bottom - 1),
        }
      : {
          present: false,
          box: null,
          centre: null,
          analyzeBox: null,
          analyzeTestId: null,
          analyzeText: null,
          analyzeDisabled: null,
          analyzeFontSize: null,
          analyzeHeight: null,
          inHeader: false,
          inTitleRow: false,
          inActions: false,
          inCompose: false,
          inFooter: false,
          aboveBox: false,
          belowBox: false,
        },
    // The box's own column and the foot under it: the act is placed against the
    // editor, so the editor's rendered box is part of the claim's evidence.
    editorBox,
    pageFooter: pageFooter
      ? {
          present: true,
          box: pageFooterBox,
          belowEditor: Boolean(editorBox && pageFooterBox.top >= editorBox.bottom - 1),
          statusInFooter: Boolean(pageStatus && pageFooter.contains(pageStatus)),
          statusText: pageStatus ? text(pageStatus) : null,
        }
      : {
          present: false,
          box: null,
          belowEditor: false,
          statusInFooter: false,
          statusText: null,
        },
    // The cluster's own order, as the DOM has it: the page's keys read left to
    // right as "back to today (when off it), then focus mode". The day's act is
    // not among them. A slot wrapping a key is read through to the key it holds,
    // so the order is the order of the keys rather than of the boxes holding them.
    actionOrder: actions
      ? Array.from(actions.children).map((el) => {
          const inner = el.matches("button") ? el : el.querySelector("button");
          return (
            (inner && inner.getAttribute("data-testid")) ??
            el.getAttribute("data-testid") ??
            el.className
          );
        })
      : [],
    titleRow: box(titleRow),
    overlay: overlay
      ? {
          present: true,
          className: overlay.className,
          dataFocusOverlay: overlay.hasAttribute("data-focus-overlay"),
          dataSheetOverlay: overlay.hasAttribute("data-sheet-overlay"),
          box: box(overlay),
          position: overlayStyle.position,
          zIndex: overlayStyle.zIndex,
          backdropFilter:
            overlayStyle.backdropFilter || overlayStyle.webkitBackdropFilter || null,
          background: overlayStyle.backgroundColor,
        }
      : null,
    panel: panel
      ? {
          box: panelBox,
          centre: centre(panelBox),
          className: panel.className,
          inOverlay: Boolean(overlay && overlay.contains(panel)),
          // The page's one edge: focus mode has no inner frame, so the sheet's
          // own border is the only line the operator sees around the prose.
          borderTopWidth: parseFloat(getComputedStyle(panel).borderTopWidth),
          borderTopStyle: getComputedStyle(panel).borderTopStyle,
          // A page of paper, not a card: the focus sheet's corners are cut
          // corners. Read off the painted panel and the clip inside it, so a
          // rule that squared one and not the other would fail.
          cornerRadius: parseFloat(getComputedStyle(panel).borderTopLeftRadius),
          clipRadius: panelClip
            ? parseFloat(getComputedStyle(panelClip).borderTopLeftRadius)
            : null,
        }
      : null,
    // The page's corner label: the surface's name, on the close control's line.
    eyebrow: eyebrow
      ? {
          text: text(eyebrow),
          box: box(eyebrow),
          centre: centre(box(eyebrow)),
          inPanel: Boolean(panel && panel.contains(eyebrow)),
          textTransform: getComputedStyle(eyebrow).textTransform,
          // It is a label above the heading, not a second heading on the same
          // line: the date has to start clear of it.
          aboveDate: Boolean(pageDate && box(eyebrow).bottom <= box(pageDate).top),
          // The label and the cross are one band across the head: their optical
          // centres are the same line, read off the painted boxes.
          levelWithClose: close
            ? round(Math.abs(centre(box(eyebrow)).y - centre(box(close)).y))
            : null,
          // The air at the paper's corner, read from the panel's own edges: the
          // label is asked to clear the left border and the top border by the
          // same distance. The top is the text's line, not the band it shares
          // with the cross, because the band's own leading is not what the eye
          // reads as air.
          leftGap: panelBox ? round(box(eyebrow).left - panelBox.left) : null,
          topGap: panelBox && eyebrowLine ? round(eyebrowLine.top - panelBox.top) : null,
          line: eyebrowLine,
        }
      : null,
    chrome: chrome
      ? {
          box: box(chrome),
          inPanel: Boolean(panel && panel.contains(chrome)),
          borderBottom: getComputedStyle(chrome).borderBottomWidth,
        }
      : null,
    title: sheetTitle
      ? {
          box: box(sheetTitle),
          centre: centre(box(sheetTitle)),
          text: text(sheetTitle),
          inPanel: Boolean(panel && panel.contains(sheetTitle)),
          topOffset: panelBox ? round(box(sheetTitle).top - panelBox.top) : null,
          className: sheetTitle.className,
          // The sheet's title is the frame's accessible name, not a piece of
          // chrome: it is hidden from view but must still be in the document,
          // because the dialog is labelled by it.
          hiddenFromView: Boolean(
            sheetTitle.classList.contains("visually-hidden") ||
              getComputedStyle(sheetTitle).position === "absolute",
          ),
          // A hidden title paints nothing: its box must not be a visible strip
          // of the panel above the date. "Paints nothing" is read from the
          // rendered box rather than from the class, so a rule that hid the
          // title some other way would still be caught.
          visibleBox: (() => {
            const b = box(sheetTitle);
            if (!b) return null;
            const style = getComputedStyle(sheetTitle);
            const clipped =
              style.overflow === "hidden" &&
              (b.width <= 2 || b.height <= 2 || style.clipPath !== "none");
            return { ...b, clipped: clipped || b.width <= 2 || b.height <= 2 };
          })(),
        }
      : null,
    close: close
      ? {
          box: box(close),
          centre: centre(box(close)),
          ariaLabel: close.getAttribute("aria-label"),
          titleAttr: close.getAttribute("title"),
          inPanel: Boolean(panel && panel.contains(close)),
          topOffset: panelBox ? round(box(close).top - panelBox.top) : null,
        }
      : null,
    body: sheetBody
      ? { box: box(sheetBody), inPanel: Boolean(panel && panel.contains(sheetBody)) }
      : null,
    // The page's heading: the day, centred over the prose.
    pageDate: pageDate
      ? {
          box: box(pageDate),
          centre: centre(box(pageDate)),
          text: text(pageDate),
          inPanel: Boolean(panel && panel.contains(pageDate)),
          tag: pageDate.tagName,
          // The date has to sit above the prose it heads, not under it.
          aboveNote: Boolean(note && box(pageDate).bottom <= box(note).top + 1),
          // It is the page's ONE heading, so it is centred on the page's true
          // centre — the same centre the sheet's own title used to hold.
          centredOnPanel: Boolean(
            panelBox && Math.abs(centre(box(pageDate)).x - panelBox.left - panelBox.width / 2) <= 2,
          ),
          textAlign: getComputedStyle(pageDate).textAlign,
          fontSize: getComputedStyle(pageDate).fontSize,
        }
      : null,
    note: note ? { box: box(note), inPanel: Boolean(panel && panel.contains(note)) } : null,
    // The page's foot: the autosave band and the day's own acts, below the prose.
    foot: foot
      ? {
          box: footBox,
          inPanel: Boolean(panel && panel.contains(foot)),
          belowNote: Boolean(note && footBox.top >= box(note).bottom - 1),
        }
      : null,
    statusLine: statusLine
      ? {
          box: box(statusLine),
          text: text(statusLine),
          inFoot: Boolean(foot && foot.contains(statusLine)),
          // The band is reserved whether or not it has words: a page whose foot
          // changes height when the notification lands jumps under the hand.
          minHeight: getComputedStyle(statusLine).minHeight,
        }
      : null,
    focusActions: focusActions
      ? {
          present: true,
          box: box(focusActions),
          inFoot: Boolean(foot && foot.contains(focusActions)),
          actionBox: box(focusAction),
          actionTestId: focusAction ? focusAction.getAttribute("data-testid") : null,
          actionText: focusAction ? text(focusAction) : null,
          actionDisabled: focusAction ? Boolean(focusAction.disabled) : null,
          actionSvg: focusAction ? Boolean(focusAction.querySelector("svg")) : null,
          // The key's own corner air: the page's foot sits on the bottom inset,
          // so the button clears the right border and the bottom border by the
          // same distance.
          actionRightGap: focusAction ? round(panelBox.right - box(focusAction).right) : null,
          actionBottomGap: focusAction
            ? round(panelBox.bottom - box(focusAction).bottom)
            : null,
          // The sheet is portalled out of the page, so the page's radius step
          // has to be restated inside it: the act at the foot must be the same
          // rounded rectangle as the page's own keys, not the primitive's pill.
          actionRadius: focusAction
            ? parseFloat(getComputedStyle(focusAction).borderTopLeftRadius)
            : null,
        }
      : { present: false, box: null, inFoot: false, actionBox: null, actionTestId: null },
    editor: editor
      ? {
          box: box(editor),
          className: editor.className,
          noteLive: editor.classList.contains("note-live"),
          inNote: Boolean(note && note.contains(editor)),
          inPanel: Boolean(panel && panel.contains(editor)),
          inputValue: focusInput ? focusInput.value : null,
          // The editor is the page, not a box set into one: it must paint no
          // border and no fill of its own, or focus mode draws a second
          // rectangle around the prose inside the sheet's own edge.
          borderTopWidth: parseFloat(getComputedStyle(editor).borderTopWidth),
          borderTopStyle: getComputedStyle(editor).borderTopStyle,
          backgroundColor: getComputedStyle(editor).backgroundColor,
        }
      : null,
    focusInput: focusInput
      ? {
          value: focusInput.value,
          focused: document.activeElement === focusInput,
          ariaLabel: focusInput.getAttribute("aria-label"),
        }
      : null,
    noteLiveInsideOverlay: overlay ? overlay.querySelectorAll(".note-live").length : 0,
    // The dock behind the sheet: whether the act's chat is actually on screen
    // for the operator, and what it says. A narrow panel is the collapsed dock's
    // floating mark, not a chat, so "visible" is read from a real box.
    chat: {
      mounted: Boolean(chatPanel),
      open: Boolean(shell && shell.classList.contains("shell--chat-open")),
      visible: Boolean(chatPanel && chatPanel.getBoundingClientRect().width > 0),
      surface: chatPanel ? chatPanel.getAttribute("data-chat-surface") : null,
      title: chatHeading ? text(chatHeading) : null,
      userMessages: chatUserMessages,
    },
    chatCalls: (window.dailyNoteChatCalls ?? []).map((call) => ({
      sessionId: call.sessionId,
      input: call.input,
      automationContext: call.instructionsContext?.automationContext ?? null,
      pageRoute: call.instructionsContext?.pageContext?.route ?? null,
    })),
    writes: (window.dailyNoteWrites ?? []).length,
    unexpectedCalls: [...(window.dailyNoteUnexpectedCalls ?? [])],
  };
})()`;

const states = {};
const steps = {};
const failures = [];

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

async function main() {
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
  win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
  win.showInactive();

  const consoleErrors = [];
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") consoleErrors.push(event.message);
  });

  const run = (expression, userGesture = false) =>
    win.webContents.executeJavaScript(expression, userGesture);

  const sample = async () => {
    const value = await run(SAMPLE);
    if (!value) throw new Error("harness returned no sample");
    return value;
  };

  const settle = async (ms = 260) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await run(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))",
    );
    return sample();
  };

  const record = (name, value) => {
    states[name] = value;
    return value;
  };

  const step = (name, value) => {
    steps[name] = value;
    return value;
  };

  /**
   * A named claim, measured in the driver because the red run has to be able to
   * fail here: the report's `failures` are what the test file refuses, and a
   * claim that cannot fail in the driver cannot prove its own falsifiability.
   * Each name is a state of the page, and the detail carries the numbers.
   */
  const claim = (name, condition, detail) => {
    if (!condition) failures.push(`${name}: ${detail}`);
    return Boolean(condition);
  };

  const screenshots = [];
  const shot = async (name) => {
    const image = await win.webContents.capturePage();
    const file = path.join(artifactsDir, name);
    fs.mkdirSync(artifactsDir, { recursive: true });
    const png = image.toPNG();
    fs.writeFileSync(file, png);
    screenshots.push(name);
    const size = image.getSize();
    return { file: name, bytes: png.length, width: size.width, height: size.height };
  };

  const click = (selector) =>
    run(
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.click();
        return true;
      })()`,
      true,
    );

  const overlayPresent = () =>
    run("Boolean(document.querySelector('[data-focus-overlay]'))");

  /** Escape from the body: a real key event bubbles through document to window. */
  const pressEscape = () =>
    run(
      `(() => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
        );
        return true;
      })()`,
      true,
    );

  /**
   * A real press at a window point: what is under it, and a mousedown on it. The
   * press the sheet's scrim handler answers must start on the overlay itself, so
   * the hit is read and recorded — a press that lands on the panel closes
   * nothing and proves nothing.
   */
  const pressAt = (x, y) =>
    run(
      `(() => {
        const el = document.elementFromPoint(${x}, ${y});
        if (!el) return { hit: null, isOverlay: false, isPanel: false };
        const info = {
          hit: String(el.className || el.tagName),
          tag: el.tagName,
          isOverlay: el.hasAttribute("data-focus-overlay"),
          isPanel: Boolean(el.closest && el.closest(".focus-overlay__panel")),
        };
        el.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: ${x},
            clientY: ${y},
          })
        );
        return info;
      })()`,
      true,
    );

  /** Open focus mode from the page's own trigger, and wait for the sheet to paint. */
  const openFocus = async () => {
    const opened = await click('[data-testid="daily-note-focus"]');
    if (!opened) throw new Error("the page has no focus-mode trigger to press");
    await waitFor(win, "Boolean(document.querySelector('[data-focus-overlay]'))", "focus mode to open");
    return settle();
  };

  /** Close it and wait out the frame's exit motion before sampling the page. */
  const waitClosed = async (label) => {
    await waitFor(
      win,
      "!document.querySelector('[data-focus-overlay]')",
      label,
      EXIT_MS + 5_000,
    );
    return settle();
  };

  /**
   * The day's act was pressed in the sheet: the sheet must leave, and the chat
   * it opens must be on screen in the dock behind it — the two facts the act is
   * asked for. The chat is awaited by its own user turn, because a dock that
   * merely reopened on the previous thread would show a panel with no bubble.
   */
  const waitForActChat = async () => {
    await waitFor(
      win,
      "!document.querySelector('[data-focus-overlay]')",
      "the sheet to leave when the day's act is pressed",
      EXIT_MS + 5_000,
    );
    await waitFor(
      win,
      `(() => {
        const panel = document.querySelector(".chat-panel");
        const shell = document.querySelector(".shell");
        return Boolean(
          panel &&
            shell &&
            shell.classList.contains("shell--chat-open") &&
            panel.getBoundingClientRect().width > 0 &&
            panel.querySelector(".chat-panel__message--user"),
        );
      })()`,
      "the act's chat to open in the dock",
      15_000,
    );
    return settle();
  };

  /**
   * The modal editor opens the caret on the last paragraph (`autoEdit`). If it
   * is not already open, press a paragraph the way a person would and wait for
   * the writing line.
   */
  const ensureFocusLine = async () => {
    if (await run(`Boolean(document.querySelector('[data-testid="daily-note-focus-editor-input"]'))`)) {
      return true;
    }
    await run(
      `(() => {
        const block = document.querySelector('.focus-overlay__note [data-note-block]');
        if (!block) return false;
        block.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })
        );
        return true;
      })()`,
      true,
    );
    await waitFor(
      win,
      "Boolean(document.querySelector('[data-testid=\"daily-note-focus-editor-input\"]'))",
      "the modal editor's writing line",
      4_000,
    );
    return true;
  };

  /**
   * Type into the modal the way a keyboard does: the textarea's own value setter,
   * then the `input` event React listens for. Assigning `value` directly leaves
   * React's state behind and the next render undoes it.
   */
  const typeInFocus = (value) =>
    run(
      `(() => {
        const el = document.querySelector('[data-testid="daily-note-focus-editor-input"]');
        if (!el) return null;
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        ).set;
        setter.call(el, ${JSON.stringify(value)});
        el.setSelectionRange(el.value.length, el.value.length);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return { value: el.value, focused: document.activeElement === el };
      })()`,
      true,
    );

  /**
   * Catch the autosave band while the write is in flight.
   *
   * The page's autosave is a debounce, so the "Saving…" words arrive only in
   * the moment between the last keystroke and the write landing — a rig that
   * sampled once after settling would read the band at rest and never see the
   * notification at all.
   *
   * Two things make this catch work, and both are about the same race:
   *
   *  - The poll is on the band's own text, NOT a full `sample()`. `sample()`
   *    waits on three animation frames, which is slow enough to step straight
   *    over the window the notification lives in and read the band at rest
   *    forever.
   *  - The poll takes the band with it. The words vanish the instant the write
   *    lands, so a poll that saw the words and then called `sample()` would
   *    read the band empty by the time the sample landed — the notification
   *    would be caught and lost in the same breath. So the poll reads the
   *    words and the band's box together, in one call, and returns that.
   */
  const catchSavingBand = async () => {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const caught = await run(
        `(() => {
          const el = document.querySelector('[data-testid="focus-overlay-status"]');
          if (!el) return null;
          const text = (el.textContent || "").trim();
          if (!text.includes("Saving") && !text.includes("Not saved")) return null;
          const r = el.getBoundingClientRect();
          const round = (n) => Math.round(n * 100) / 100;
          return {
            text,
            box: {
              left: round(r.left),
              top: round(r.top),
              right: round(r.right),
              bottom: round(r.bottom),
              width: round(r.width),
              height: round(r.height),
            },
            minHeight: getComputedStyle(el).minHeight,
            inFoot: Boolean(el.closest(".focus-overlay__foot")),
          };
        })()`,
      );
      if (caught && caught.text) return caught;
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    return null;
  };

  /** The day's autosave ledger, read as the write the focus editor's sentence owes. */
  const waitForFocusWrite = (today) =>
    waitFor(
      win,
      `(window.dailyNoteWrites ?? []).some(
        (write) =>
          write &&
          write.date === ${JSON.stringify(today)} &&
          (write.body ?? "").includes(${JSON.stringify(SENTENCE)})
      )`,
      "the sentence typed in focus mode to autosave on the shown day",
      AUTOSAVE_SETTLE_MS + 12_000,
    );

  const report = {
    url,
    ranAt: new Date().toISOString(),
    window: { ...DEFAULT_SIZE },
    fixture: { sentence: SENTENCE, shelfSentence: SHELF_SENTENCE },
    checks: {},
    states,
    steps,
    screenshots,
    consoleErrors,
    unexpectedCalls: [],
    failures,
    pass: false,
  };

  try {
    await win.loadURL(url);
    await waitFor(win, "Boolean(window.dailyNoteReady)", "dailyNoteReady", 30_000);
    win.setContentSize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);
    await new Promise((resolve) => setTimeout(resolve, 250));

    const today = await run("window.dailyNoteToday");
    report.checks.today = today;
    if (!today) throw new Error("the harness named no today");

    // 0 — the shelf's Daily Journal row is quick access, not a navigation: from
    //     the Review page, pressing it opens today's paper over that page, and
    //     closing hands the Review page back where it was. The page behind the
    //     sheet must stay the page the operator was reading — not the journal's
    //     full page, which is where the row used to take them.
    await run(`window.dailyNoteGoto("/review/daily")`);
    await waitFor(
      win,
      `Boolean(document.querySelector('[data-testid="review-layout"]'))`,
      "the Review page the shelf was pressed from",
    );
    const pressedRow = await run(
      `(() => {
        const row = document.querySelector('[data-nav-group="governance"] a[href$="/notes/focus"]');
        if (!row) return false;
        row.click();
        return true;
      })()`,
      true,
    );
    claim("shelf-row-pressed", pressedRow === true, "the rail draws no Daily Journal row in the shelf");
    await waitFor(
      win,
      `Boolean(document.querySelector('[data-focus-overlay]'))`,
      "the shelf's focus sheet to open",
    );
    const onFocusAddress = record("focusAddress", await settle());
    claim(
      "focus-address-opens-sheet",
      onFocusAddress.route === "/notes/focus" &&
        onFocusAddress.overlay !== null &&
        onFocusAddress.overlay?.dataFocusOverlay === true,
      `route=${JSON.stringify(onFocusAddress.route)} overlay=${Boolean(onFocusAddress.overlay)} focus=${onFocusAddress.overlay?.dataFocusOverlay}`,
    );
    // The paper arrived loaded: a sheet over a day still loading would read as an
    // empty page and then rewrite itself under the operator's hands.
    claim(
      "focus-address-loaded-day",
      onFocusAddress.route === "/notes/focus" &&
        Boolean(onFocusAddress.pageDate?.inPanel) &&
        (onFocusAddress.pageDate?.text ?? "").trim().length > 0,
      `date=${JSON.stringify(onFocusAddress.pageDate?.text)} inPanel=${onFocusAddress.pageDate?.inPanel}`,
    );
    // The page underneath is the Review page the operator was on, still mounted.
    claim(
      "focus-address-keeps-background",
      onFocusAddress.backgroundPath === "/review/daily" &&
        onFocusAddress.background.reviewMounted === true &&
        onFocusAddress.background.journalMounted === false,
      `background=${JSON.stringify(onFocusAddress.backgroundPath)} review=${onFocusAddress.background.reviewMounted} journal=${onFocusAddress.background.journalMounted}`,
    );
    // The picture of the shipped quick access: the shelf's paper over the Review
    // page the operator was reading, with that page still behind the scrim.
    step("quickAccessShot", await shot("daily-note-quick-access.png"));
    // Escape is the third way out everywhere else; here it also has to land the
    // operator back on the page they pressed the row from.
    await pressEscape();
    await waitFor(
      win,
      `!document.querySelector('[data-focus-overlay]')`,
      "the shelf's focus sheet to close",
    );
    await waitFor(
      win,
      `window.dailyNotePath === "/review/daily"`,
      "the Review page after the sheet closed",
    );
    const afterFocusAddress = record("afterFocusAddress", await settle());
    claim(
      "focus-address-closes-to-background",
      afterFocusAddress.route === "/review/daily" &&
        afterFocusAddress.overlay === null &&
        afterFocusAddress.background.reviewMounted === true &&
        afterFocusAddress.railMounted === true,
      `route=${JSON.stringify(afterFocusAddress.route)} overlay=${Boolean(afterFocusAddress.overlay)} review=${afterFocusAddress.background.reviewMounted} rail=${afterFocusAddress.railMounted}`,
    );

    // The rest of the run is the journal's own page, the surface the day's keys
    // live on.
    await run(`window.dailyNoteGoto("/documents/daily-journal")`);
    await waitFor(
      win,
      `window.dailyNotePath === "/documents/daily-journal" &&
       Boolean(document.querySelector('[data-testid="daily-note-editor"]'))`,
      "the journal's full page to load",
    );

    // 1 — the page as it stands: the page's own keys on the title row, and the
    //     day's act on the box's foot under them. These are claims, measured here
    //     so the red run can fail on them: the act sits under the prose it
    //     commits, on the box's trailing edge, level with the autosave line.
    record("landing", await settle());
    const landing = states.landing;
    if (!landing.trigger.present) throw new Error("the page draws no focus-mode trigger");
    step("triggerPresent", true);

    const landingTrigger = landing.trigger;
    const dayAct = landing.automations;
    const pageEditorBox = landing.editorBox;
    claim(
      "focus-key-title-row",
      landingTrigger.inTitleRow === true &&
        landingTrigger.inActions === true &&
        landingTrigger.lastInActions === true &&
        landingTrigger.disabled === false &&
        typeof landingTrigger.actHeight === "number" &&
        Math.abs(landingTrigger.box.width - landingTrigger.box.height) <= 1 &&
        Math.abs(landingTrigger.box.height - landingTrigger.actHeight) <= 1 &&
        Math.abs(landingTrigger.box.width - landingTrigger.actHeight) <= 1 &&
        // No frame and no fill at rest: the icon is the whole control, so the
        // key must paint neither a border nor a background of its own.
        (landingTrigger.borderStyle === "none" || landingTrigger.borderWidth === 0) &&
        landingTrigger.background === "rgba(0, 0, 0, 0)" &&
        landing.actionCluster !== null &&
        landing.actionCluster.rightGap <= 2,
      `the focus key reads inTitleRow=${landingTrigger.inTitleRow} inActions=${landingTrigger.inActions} ` +
        `last=${landingTrigger.lastInActions} box=${landingTrigger.box?.width}x${landingTrigger.box?.height} ` +
        `token=${landingTrigger.actHeight} border=${landingTrigger.borderStyle}/${landingTrigger.borderWidth} ` +
        `background=${landingTrigger.background} ` +
        `disabled=${landingTrigger.disabled} cluster-right-gap=${landing.actionCluster?.rightGap}`,
    );
    claim(
      "focus-cluster-only-today-and-focus",
      Array.isArray(landing.actionOrder) &&
        landing.actionOrder.at(-1) === "daily-note-focus" &&
        !landing.actionOrder.some((entry) => /analyze|automations/.test(String(entry))),
      `the title row's cluster reads ${JSON.stringify(landing.actionOrder)} — the day's act is not the page's key`,
    );
    // The day's act sits on the box's foot: under the editor it commits, on the
    // box's trailing edge, level with the autosave line and outside the page's
    // keys — the focus key keeps the title row's trailing end.
    claim(
      "day-act-under-box",
      dayAct.present === true &&
        dayAct.inFooter === true &&
        dayAct.inCompose === true &&
        dayAct.inHeader === false &&
        dayAct.inTitleRow === false &&
        dayAct.inActions === false &&
        Boolean(dayAct.box && pageEditorBox) &&
        dayAct.box.top >= pageEditorBox.bottom - 1 &&
        dayAct.box.left >= pageEditorBox.left - 1 &&
        dayAct.box.right <= pageEditorBox.right + 2 &&
        landing.pageFooter?.present === true &&
        landing.pageFooter?.belowEditor === true &&
        landing.pageFooter?.statusInFooter === true,
      `the day's act ${dayAct.present ? `is at x[${dayAct.box?.left},${dayAct.box?.right}] y${dayAct.box?.top} inFooter=${dayAct.inFooter} inCompose=${dayAct.inCompose} inHeader=${dayAct.inHeader} inTitleRow=${dayAct.inTitleRow} inActions=${dayAct.inActions}` : "is missing"}; ` +
        `editor ${pageEditorBox ? `x[${pageEditorBox.left},${pageEditorBox.right}] bottom=${pageEditorBox.bottom}` : "missing"}; ` +
        `footer=${JSON.stringify(landing.pageFooter?.box)} belowEditor=${landing.pageFooter?.belowEditor} statusInFooter=${landing.pageFooter?.statusInFooter}`,
    );
    claim(
      "day-act-size",
      dayAct.present === true &&
        dayAct.analyzeFontSize >= 13 &&
        dayAct.analyzeFontSize <= 14.5 &&
        dayAct.analyzeHeight >= 33 &&
        dayAct.analyzeHeight <= 37,
      `the day's act is ${dayAct.analyzeFontSize}px label / ${dayAct.analyzeHeight}px tall; expected 13–14.5 / 33–37`,
    );
    claim(
      "day-act-disabled-on-empty-day",
      dayAct.present === true && dayAct.analyzeDisabled === true,
      `today has no note yet, so the day's act must be inert — disabled=${dayAct.analyzeDisabled}`,
    );
    // The picture of the moved act: the page at rest, the heading with the
    // day's act beside it, and the box under them.
    step("footerShot", await shot("daily-note-footer.png"));

    // Off today, the title row's cluster reads "back to today, then focus mode":
    // the page's other key is the way back, and the act that commits the note is
    // still on the box's foot. Yesterday's seeded note is also the written day the
    // act has to be live on — an empty day is the only day it is inert.
    step("prevDayClick", await click('[data-testid="daily-note-prev"]'));
    await waitFor(
      win,
      `document.querySelector('[data-testid="daily-note-day"]')?.getAttribute("data-date") !== ${JSON.stringify(today)} &&
       !document.querySelector(".daily-note__loading") &&
       (document.querySelector('[data-testid="daily-note-focus"]') || {}).disabled === false`,
      "the day before today to load",
    );
    const offToday = record("offToday", await settle());
    claim(
      "focus-cluster-off-today",
      Array.isArray(offToday.actionOrder) &&
        offToday.actionOrder.length === 2 &&
        offToday.actionOrder[0] === "daily-note-today" &&
        offToday.actionOrder[1] === "daily-note-focus" &&
        offToday.trigger.present === true &&
        offToday.trigger.inTitleRow === true &&
        offToday.trigger.lastInActions === true &&
        offToday.automations.inFooter === true &&
        offToday.automations.inActions === false,
      `off today the title row reads ${JSON.stringify(offToday.actionOrder)} ` +
        `(focus last=${offToday.trigger.present ? offToday.trigger.lastInActions : "missing"}), ` +
        `the day's act inFooter=${offToday.automations.inFooter} inActions=${offToday.automations.inActions}`,
    );
    claim(
      "day-act-enabled-on-written-day",
      offToday.automations.present === true &&
        offToday.automations.inFooter === true &&
        offToday.automations.analyzeDisabled === false,
      `on yesterday's written note the day's act reads inFooter=${offToday.automations.inFooter} disabled=${offToday.automations.analyzeDisabled}`,
    );
    step("todayClick", await click('[data-testid="daily-note-today"]'));
    await waitFor(
      win,
      `document.querySelector('[data-testid="daily-note-day"]')?.getAttribute("data-date") === ${JSON.stringify(today)} &&
       !document.querySelector(".daily-note__loading") &&
       (document.querySelector('[data-testid="daily-note-focus"]') || {}).disabled === false`,
      "today to finish loading after the trip off it",
    );
    record("backToToday", await settle());

    // 2 — open it from the app, not from a URL: that is how it is reached.
    const openedSample = await openFocus();
    record("opened", openedSample);
    step("openedClick", true);

    // 3 — the cross is a dismissal.
    step("crossClick", await click(".focus-overlay__close"));
    record("closedByCross", await waitClosed("the sheet to leave after the cross"));

    // 4 — a real press on the scrim is another. The point is outside the panel
    //     and already read: it must be the overlay itself, not the panel.
    const reopenedForScrim = await openFocus();
    record("reopenedForScrim", reopenedForScrim);
    if (!reopenedForScrim.panel) throw new Error("the reopened sheet painted no panel to measure");
    const scrimPoint = {
      x: Math.round(reopenedForScrim.panel.box.left / 2),
      y: Math.round(reopenedForScrim.panel.box.top + 40),
    };
    step("scrimPoint", scrimPoint);
    step("scrimHit", await pressAt(scrimPoint.x, scrimPoint.y));
    record("closedByScrim", await waitClosed("the sheet to leave after the scrim press"));

    // 5 — and Escape is the third.
    const reopenedForEscape = await openFocus();
    record("reopenedForEscape", reopenedForEscape);
    step("escapeSent", await pressEscape());
    record("closedByEscape", await waitClosed("the sheet to leave after Escape"));

    // 6 — typing in the modal writes the SAME draft the page holds, for the day
    //     the page is showing, and closing hands that draft back to the page.
    const reopenedForTyping = await openFocus();
    record("reopenedForTyping", reopenedForTyping);
    step("typedLineOpen", await ensureFocusLine());

    // The autosave band, caught while the write is still in flight: the page's
    // foot must show "Saving…" in a band that was already there.
    //
    // The catch runs CONCURRENTLY with the typing, not after it. The band shows
    // its words only while the draft is dirty, and the dirty window is the
    // page's autosave debounce — about 700ms. Typing first and catching after
    // spends a third of that window on the typing's own settle, so the catch
    // can arrive after the write landed and read the band at rest forever.
    // Polling in parallel means the rig is already watching when the words land.
    const savingCatch = catchSavingBand();
    step("typed", await typeInFocus(SENTENCE));
    record("typedModal", await settle());
    if (!states.typedModal.overlay) {
      throw new Error("the modal closed while the sentence was being typed into it");
    }

    const savingSample = await savingCatch;
    if (!savingSample) {
      throw new Error(
        "the saving notification never appeared on the page's foot while a write was in flight",
      );
    }
    record("saving", savingSample);
    step("savingBandText", savingSample.text ?? null);
    step("savingBandHeight", savingSample.box?.height ?? null);
    step("savingBandInFoot", savingSample.inFoot ?? null);
    step("restBandHeight", reopenedForTyping.statusLine?.box?.height ?? null);

    await waitForFocusWrite(today);
    const writes = await run("(window.dailyNoteWrites ?? []).slice()");
    report.checks.writes = writes;
    const written = writes.find(
      (write) => write && write.date === today && (write.body ?? "").includes(SENTENCE),
    );
    step("focusWrite", written ?? null);
    record("savedByFocus", await settle());

    // The picture of the shipped surface: the panel, its centred title and the
    // editor, over the blurred page — captured while the sheet is still up.
    const shotInfo = await shot("daily-note-focus.png");
    step("screenshot", { ...shotInfo, whileOpen: Boolean(states.savedByFocus.overlay) });
    step("screenshotWhileOpen", Boolean(states.savedByFocus.overlay));

    // 7 — the day's own act, pressed on the page of paper: Analyze note leaves
    //     focus mode and hands the operator the chat it opens, in the dock
    //     behind — the operator sees the agent start on the note, not a sheet
    //     with a chat hidden under it.
    step(
      "analyzeClicked",
      await click('[data-testid="focus-overlay-action-daily-note-analyze"]'),
    );
    record("analyzeFromFocus", await waitForActChat());
    step("analyzeShot", await shot("daily-note-focus-analyze.png"));

    // The page the sheet was covering is back, with the same draft behind it.
    record("pageAfterFocus", await settle());

    // 6 — the shelf's paper over the journal's own page: it writes one day, and
    //     the page underneath takes that body back when the paper leaves. Two
    //     surfaces, one file — the page must never come back holding the note it
    //     loaded before the sheet wrote.
    const shelfPressed = await run(
      `(() => {
        const row = document.querySelector('[data-nav-group="governance"] a[href$="/notes/focus"]');
        if (!row) return false;
        row.click();
        return true;
      })()`,
      true,
    );
    claim(
      "shelf-over-journal-pressed",
      shelfPressed === true,
      "the rail draws no Daily Journal row in the shelf",
    );
    await waitFor(
      win,
      `Boolean(document.querySelector('[data-focus-overlay]')) &&
       (document.querySelector('[data-testid="focus-overlay-date"]')?.textContent ?? "").trim().length > 0`,
      "the shelf's paper over the journal's own page",
    );
    step("shelfOverJournalOpened", await settle());
    await ensureFocusLine();
    const typedShelf = await run(
      `(() => {
        const el = document.querySelector('[data-testid="daily-note-focus-editor-input"]');
        if (!el) return null;
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        ).set;
        const next = el.value.trim()
          ? el.value.trim() + " " + ${JSON.stringify(SHELF_SENTENCE)}
          : ${JSON.stringify(SHELF_SENTENCE)};
        setter.call(el, next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return next;
      })()`,
      true,
    );
    claim(
      "shelf-over-journal-typed",
      typeof typedShelf === "string" && typedShelf.includes(SHELF_SENTENCE),
      `the shelf's writing line holds ${JSON.stringify(typedShelf)}`,
    );
    await waitFor(
      win,
      `(window.dailyNoteWrites ?? []).some((write) => String(write?.body ?? "").includes(${JSON.stringify(SHELF_SENTENCE)}))`,
      "the shelf's write to land",
      15_000,
    );
    await pressEscape();
    await waitClosed("the shelf's paper to leave the journal page");
    await waitFor(
      win,
      `window.dailyNotePath === "/documents/daily-journal" &&
       (() => {
         const editor = document.querySelector(".daily-note__editor .note-live");
         return Boolean(editor && (editor.textContent ?? "").includes(${JSON.stringify(SHELF_SENTENCE)}));
       })()`,
      "the journal's page to take the shelf's body",
      8_000,
    );
    const shelfOverJournal = record("shelfOverJournal", await settle());
    claim(
      "shelf-writes-the-page-behind",
      shelfOverJournal.route === "/documents/daily-journal" &&
        shelfOverJournal.overlay === null &&
        String(shelfOverJournal.pageEditorBody ?? "").includes(SHELF_SENTENCE),
      `route=${JSON.stringify(shelfOverJournal.route)} overlay=${Boolean(shelfOverJournal.overlay)} body=${JSON.stringify(String(shelfOverJournal.pageEditorBody ?? "").slice(-90))}`,
    );

    report.unexpectedCalls = await run(
      "(window.dailyNoteUnexpectedCalls ?? []).slice()",
    );
    report.pass = true;
  } catch (error) {
    failures.push(
      `threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
  }

  report.pass = report.pass && failures.length === 0;

  const reportFile = path.join(artifactsDir, "daily-note-focus.json");
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  const table = [
    [
      "state",
      "page",
      "sheet",
      "body-overflow",
      "panel-width",
      "date",
      "foot",
      "band",
      "writes",
    ],
  ];
  for (const [name, state] of Object.entries(states)) {
    // A state can be null when a catch missed its window: the summary table is
    // printed after the report is written, so a crash here would leave a good
    // report behind a non-zero exit — a failure the reader cannot account for.
    if (!state) {
      table.push([name, "—", "—", "—", "—", "—", "—", "—", "—"]);
      continue;
    }
    table.push([
      name,
      state.pageMounted ? "mounted" : "gone",
      state.overlay ? "open" : "closed",
      state.bodyOverflowStyle || "—",
      state.panel ? String(state.panel.box.width) : "—",
      state.pageDate ? String(state.pageDate.text).slice(0, 22) : "—",
      state.foot ? (state.foot.belowNote ? "below" : "above") : "—",
      // The caught band is its own shape (text + box, taken in one poll); the
      // sampled states carry the band under `statusLine`.
      state.statusLine
        ? JSON.stringify(state.statusLine.text)
        : state.text
          ? JSON.stringify(state.text)
          : "—",
      String(state.writes ?? "—"),
    ]);
  }
  const widths = table[0].map((_, i) =>
    Math.max(...table.map((row) => String(row[i]).length)),
  );
  for (const row of table) {
    console.log(row.map((cell, i) => String(cell).padEnd(widths[i])).join("  "));
  }

  const landingSummary = states.landing;
  if (landingSummary?.trigger?.present) {
    const key = landingSummary.trigger;
    const act = landingSummary.automations;
    console.log(
      `page keys: focus ${key.box.width}x${key.box.height} (cluster token ${key.actHeight}px), ` +
        `title-row cluster ${JSON.stringify(landingSummary.actionOrder)} / off today ${JSON.stringify(states.offToday?.actionOrder)}`,
    );
    console.log(
      `day act:   ${act.present ? `${act.analyzeFontSize}px label, ${act.analyzeHeight}px tall, ` : "MISSING, "}` +
        `header=${act.inHeader} title-row=${act.inTitleRow}` +
        `${act.box && landingSummary.editorBox ? `, ${Math.round((landingSummary.editorBox.top - act.box.bottom) * 100) / 100}px above the box` : ""}, ` +
        `empty-day disabled=${act.analyzeDisabled}, written-day disabled=${states.offToday?.automations.analyzeDisabled}`,
    );
  }

  console.log(`report: ${reportFile}`);
  for (const failure of failures) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "daily note focus: PASS" : "daily note focus: FAIL");

  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`daily-note-focus: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
