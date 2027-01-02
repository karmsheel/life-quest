/**
 * How much room the routed page is allowed to take.
 *
 * AN ULTRA-WIDE WINDOW GROWS MAT, NOT A WIDER FORM
 *
 * The sheet is the page's canvas and it is fluid on purpose: the operator's
 * monitor is the window, and a page that ignored the room it was given would
 * waste it. But "use the room" and "stretch every row across it" are different
 * claims, and only the first one is true of most pages. A customisation card
 * two thousand pixels wide is not a wider card, it is a longer line to read
 * across and a save button a bicycle ride from the name it saves; the same goes
 * for an automation row, a Notebox capture and a goals list. The operator's own
 * words: only the dashboards keep extending — everything else should reach a
 * width and stop, with the extra room becoming padding on both sides.
 *
 * So a routed page answers one question here: is it a BOARD, or is it a PAGE?
 *
 *  - a board (`"board"`) is a surface laid out to be taken in at a glance and
 *    read *across*: the Dashboard's pin grid, the Task Manager's columns, a
 *    data table, the page canvas, the document workspace and the journal's
 *    two-column spread, the Life Map's year, a review's page-and-deck. These
 *    get better with every pixel, and several of them already answer the room
 *    with their own container queries — capping them here would take a layout
 *    away rather than tidy one.
 *  - a page (`"page"`) is a list, a form, a workshop or a reading surface. It
 *    stops at `--page-measure` (see `.shell__content[data-page-measure]` in
 *    `global.css`) and centres, so a wide monitor gives it margin rather than a
 *    longer line.
 *
 * The default is `"page"`: a new surface is narrow until someone says why it
 * should be a board, which is the opposite of the old behaviour where every new
 * route silently inherited the whole sheet.
 *
 * `data-page-measure` is published on `.shell__content` by `AppShell`, beside
 * the classes that publish the shell's other facts, so the stylesheet and the
 * rigs read one attribute instead of re-deriving the rule from a route.
 */
export type PageMeasure = "board" | "page";

/**
 * The boards, by path. Matched against the router's own `pathname` — the one
 * `AppShell` is given, which is the background page while a sheet is up.
 *
 * A trailing `(\/|$)` keeps a detail route under the same surface (`/data/…`,
 * `/pages/…`, `/documents/…`, `/projects/…`) on the same side of the line as
 * its index, because the detail view is the same room with a record open in it.
 */
const BOARD_PATHS: RegExp[] = [
  // The Dashboard's pin board.
  /^\/home$/,
  // The Task Manager's kanban columns, and the board's own 90rem ceiling.
  /^\/act$/,
  // An individual project HQ holds a scoped Kanban board, pipeline intake and
  // Gantt roadmap, so it reads across the sheet while prose keeps its own measure.
  /^\/projects\/.+/,
  // The Life Map's year grid.
  /^\/chart$/,
  // A data table and one database's records.
  /^\/data(\/|$)/,
  // The page library and the page canvas.
  /^\/pages(\/|$)/,
  // The document workspace, the journal (whose own container query asks for
  // 78rem to stand the earlier-notes strip beside the page) and its focus route.
  /^\/documents(\/|$)/,
  /^\/notes(\/|$)/,
  // A review's page-and-deck spread, designed at 80rem with a 21rem rail.
  /^\/review(\/|$)/,
  // Define wing: Living Manuscript + Evolution Ledger split, and Vision's
  // unified outline + manuscript spread need full sheet width.
  /^\/beliefs(\/|$)/,
  /^\/principles(\/|$)/,
  /^\/purpose(\/|$)/,
  /^\/vision(\/|$)/,
  /^\/strategy(\/|$)/,
  /^\/ideal-state$/,
];

/** Whether the routed page is a board (fluid) or a page (held to the measure). */
export function pageMeasureFor(pathname: string): PageMeasure {
  return BOARD_PATHS.some((pattern) => pattern.test(pathname))
    ? "board"
    : "page";
}
