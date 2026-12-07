import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatLocalIsoDate,
  formatLocalIsoDayMonth,
  isoWeekOf,
  periodTodayLocalIso,
  shiftLocalIsoDate,
  type IsoWeek,
} from "@lifequest/vault-core/pure";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Focus,
  Folder,
  FolderOpen,
  Sparkles,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { DayPicker } from "@/components/notes/DayPicker";
import { FocusModeOverlay } from "@/components/notes/FocusModeOverlay";
import {
  dailyNoteAutomationTestId,
  type AutomationRecord,
} from "@/lib/automations";
import { weekdayOf } from "@/lib/journal-date";
import { api } from "@/lib/ipc";
import { useDailyNoteDraft } from "@/state/useDailyNoteDraft";
import { useVault } from "@/state/VaultProvider";
import type { DailyNoteIndexEntry } from "@lifequest/vault-core";

/**
 * When a note was last written, for the strip's own column.
 *
 * The stamp is read at the moment the page asks for the journal, so a day's row
 * moves the instant its own write lands — which is what makes the column worth
 * having next to the date the note is *for*.
 */
function formatEditedAt(updatedAt: string | null): string {
  if (!updatedAt) return "—";
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A week of earlier notes — its ISO week and the days it holds. */
type WeekGroup = IsoWeek & { entries: DailyNoteIndexEntry[] };

/**
 * The weekly toggle's label, e.g. `W36 (31 Aug - 6 Sep)`.
 *
 * The year is only appended when the week belongs to a different year from the
 * one the operator is living in: a journal read years later still names the week
 * it is actually in, while this year's weeks stay short enough to scan.
 */
function weekLabel(week: IsoWeek, currentYear: number): string {
  const year = week.year === currentYear ? "" : ` ${week.year}`;
  return `W${week.week} (${formatLocalIsoDayMonth(week.start)} - ${formatLocalIsoDayMonth(week.end)}${year})`;
}

/** The full range a weekly toggle covers, for the pointer's own tooltip. */
function weekTitle(week: IsoWeek): string {
  return `${formatLocalIsoDate(week.start)} – ${formatLocalIsoDate(week.end)}`;
}

/**
 * One note for the day.
 *
 * The date is the identity: the page edits exactly one markdown file,
 * `notes/daily/{date}.md`, and there is no "new note" control because a second
 * note for a day cannot exist. Today is the landing date; past days are open so
 * a day that got away can still be written, and the future is closed — a journal
 * is written, not scheduled, and a review must never read a day that has not
 * happened yet.
 *
 * There is no save control. The page writes the day on its own: shortly after the
 * operator stops typing, when the pointer leaves the box, and when the day is
 * left. Ctrl/Cmd+S is the same write, for the operator who asks anyway. So the
 * status line is the whole of the page's contract — "Saving…", then "Saved", or
 * the vault's own reason when it refuses.
 *
 * The vault is the source of truth, so a load overwrites the draft and a write
 * takes the file's own normalized body back — and *that* is only ever a different
 * note: the vault trims the whitespace at the end of a body, the box's own form
 * has already dropped it, and so the ordinary write answers with the note it was
 * sent. The page compares the two as notes rather than as strings for exactly that
 * reason: an autosave is not allowed to reach into the box while the operator is
 * paused mid-sentence, re-cut the paragraph under the caret, close the writing line
 * and take the caret with it (`sameNote`).
 *
 * A day with no note is an empty editor, not an error — and the page prints
 * nothing in it. An empty day is an invitation because the caret is already
 * there, not because the box is labelled; a blank paragraph is a blank line, and
 * a note with several of them is not a page of repeated instructions.
 *
 * Under the box — or beside it, once the page is wide enough — is the journal
 * itself: one row per day, newest first, each row the date the note is *for*,
 * that date's weekday, and the moment the note was last written. This week's rows
 * stay open; every earlier week folds under its own `W36 (31 Aug - 6 Sep)` toggle,
 * and the week holding the day on screen opens itself. A future-dated file is on
 * disk but is not offered — a note is written, not scheduled — and a file that
 * names no usable day is reported as unreadable where it sits, in the same three
 * columns, rather than as a link.
 *
 * The page centres its one column on the workspace, and the box opens at twice
 * the height of the studio's other note boxes: a day is written at length. The
 * pager wears the box's own edges — Prev day on its leading edge, Next day on its
 * trailing edge — and the date sits centred between them, the day first and
 * "(Today)" as its parenthetical.
 *
 * A page with room for both puts the strip at the page's edge away from the chat
 * dock — left when the dock is right, right when it is left — and the box at the
 * other, so the journal's weight answers the companion across the page and the
 * spread between them grows with the window. The header rides the box's column,
 * not the strip's: the title, the pager and the date all sit over the day being
 * written, while the strip keeps its own heading.
 *
 * Leaving a day is gated on that day's own write *completing*. A write that fails
 * keeps the operator on the day they were writing, with the draft intact, because
 * nobody knows what reached the disk; a body the vault refuses does not, because
 * that is an answer rather than a loss — the day's file is untouched and the
 * refusal is on screen.
 *
 * The note is written in one box: `LiveMarkdownEditor` renders the day as prose
 * and opens the paragraph under the caret as its own markdown. There is no
 * second pane to keep in step, because there is no second surface at all — the
 * draft this page holds is the note, on every keystroke.
 *
 * Focus mode is the page stepping back: the day in a narrow sheet over a blurred
 * page, the title centred above the box and nothing else on the surface. It edits
 * the same draft through the same box, so it is a way of looking at the day
 * rather than a second note — closing it lands back on the page with the prose
 * wherever the operator left it.
 *
 * The page has two addresses, and they are two ways into one day rather than two
 * pages. The full page lives at `/documents/daily-journal`; `/notes/focus` is
 * the focus sheet's own address, and while that address is in the bar the app
 * keeps this page behind the paper (see `useSheetBackground`) and draws
 * `QuickJournalSheet` over it, so the shelf's Daily Journal row can open the day
 * from wherever the operator is without moving the page underneath. Arriving on
 * that address with nothing behind it — a stored link, a cold start — lands
 * here with `initialFocus`, the page opening the day's own focus mode, and
 * closing it hands the operator the journal: a focus route with the paper gone
 * would have nothing left to show, and the day belongs at
 * `/documents/daily-journal`, inside Documents.
 */
export default function DailyNotePage({
  initialFocus = false,
}: {
  /**
   * Open the day in focus mode on arrival: the focus address on a cold start is
   * the day itself, and the sheet is how a day is written.
   */
  initialFocus?: boolean;
} = {}) {
  const { snapshot } = useVault();
  const today = periodTodayLocalIso();

  const [history, setHistory] = useState<DailyNoteIndexEntry[]>([]);
  /** The earlier weeks whose days are on screen; every other week is folded. */
  const [openWeeks, setOpenWeeks] = useState<string[]>([]);
  /** Whether the day is being written in focus mode, over the page. */
  const [focusMode, setFocusMode] = useState(initialFocus);
  const navigate = useNavigate();

  /**
   * The focus address asks for the paper, and the page answers whenever it is
   * asked.
   *
   * `initialFocus` cannot be a mount-time fact alone: the journal's two
   * addresses render the same page, so walking from the full page to the focus
   * address reuses this component with a new prop rather than mounting it, and a
   * state seeded at mount would never hear the request. The prop is true only on
   * the focus address — the one a stored link or a cold start can still name,
   * because the shelf itself now opens the app-level sheet (see
   * `QuickJournalSheet`) — and closing the sheet there leaves for the journal's
   * own address, so this can re-open the paper only when the operator has just
   * asked for it: never in a loop after a close.
   */
  useEffect(() => {
    if (initialFocus) setFocusMode(true);
  }, [initialFocus]);

  const loadHistory = useCallback(async () => {
    try {
      const result = await api().dailyNoteList();
      if (result.ok) setHistory(result.value);
    } catch {
      // The history strip is a convenience; the editor is the page.
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  /**
   * The day this page is about: the draft, its autosave, its status line and
   * the day's acts — the same state the shelf's focus sheet writes through (see
   * `useDailyNoteDraft`). The page draws the journal around that day — the
   * pager, the earlier notes, the paper — and never keeps a second copy of the
   * note.
   */
  // `?date=` is the day a palette result or a stored link names. It seeds the
  // first load; the effect below follows a link that lands while the page is up.
  const [searchParams] = useSearchParams();
  const linkedDate = useMemo(() => {
    const raw = searchParams.get("date");
    return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
  }, [searchParams]);
  const note = useDailyNoteDraft({
    initialDate: linkedDate ?? undefined,
    onSaved: loadHistory,
  });
  const {
    date,
    label,
    weekday,
    draft,
    onChange,
    status,
    error,
    loading,
    loaded,
    flush,
    goToDay,
    manualAutomations,
    canRunAutomation,
    runningId,
    runAutomation,
  } = note;

  const appliedLinkedDate = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedDate || linkedDate === date) return;
    if (appliedLinkedDate.current === linkedDate) return;
    appliedLinkedDate.current = linkedDate;
    void goToDay(linkedDate);
  }, [linkedDate, date, goToDay]);

  const nextDate = useMemo(() => shiftLocalIsoDate(date, 1), [date]);
  const prevDate = useMemo(() => shiftLocalIsoDate(date, -1), [date]);
  const atToday = date >= today;

  /**
   * Leave focus mode.
   *
   * The sheet's box is the page's own draft, so closing it is not a save step —
   * but the last keystroke may still be inside the autosave debounce while the
   * surface that holds it is leaving, so the day is written on the way out, the
   * same way it is written when the pointer leaves the page's box.
   *
   * On the focus address (`initialFocus`) there is no page to land back on: the
   * day belongs to Documents, so the sheet is written out first and the journal's
   * own page is opened in its place. The write is awaited before the route moves,
   * so the page that arrives reads the day the operator just wrote rather than
   * the body that was on disk a moment before.
   */
  const closeFocusMode = useCallback(() => {
    setFocusMode(false);
    if (initialFocus) {
      void flush().finally(() =>
        navigate("/documents/daily-journal", { replace: true }),
      );
      return;
    }
    void flush();
  }, [flush, initialFocus, navigate]);

  // Focus mode writes the day the page is showing, so it waits for that day to
  // be in the box: opening a blank surface over a day still loading would look
  // like an empty page and then rewrite itself under the operator's hands.
  const canFocus = loaded;

  /**
   * Run one of the day's acts from the focus page.
   *
   * Focus mode is a sheet over the whole workspace, the dock included: a chat
   * opened from under the sheet would start behind the paper, where the
   * operator cannot see it. So the day's act leaves focus mode first — the page
   * and its dock are handed back — and the run proceeds on the same draft the
   * sheet was writing, for the same day.
   *
   * On the focus address that hand-back is a route change as well as a closed
   * sheet: the act is started on the day, the sheet's exit carries the operator
   * to the journal's own page, and the chat it opens is waiting in the dock when
   * the page arrives.
   */
  const runFocusAction = useCallback(
    (automation: AutomationRecord) => {
      closeFocusMode();
      void runAutomation(automation);
    },
    [closeFocusMode, runAutomation],
  );

  /**
   * The day's acts, as the focus page offers them.
   *
   * Focus mode is a page of paper, and a page of paper carries its own
   * controls at its foot rather than in a bar belonging to the window behind
   * it. So the same automations the page's title row offers are offered again
   * here — the same runs, on the same draft, against the same day. The page
   * keeps its own buttons: the two are two surfaces looking at one day, and
   * closing one must not take the other's control away. Pressing one of these
   * leaves the sheet, because the act's result is a chat in the dock behind it.
   */
  const focusActions = useMemo(
    () =>
      manualAutomations.map((automation) => ({
        id: automation.id,
        label: automation.name,
        title:
          automation.description ||
          "Open a new chat with this note in context",
        disabled: !canRunAutomation,
        busy: runningId === automation.id,
        busyLabel: "Opening chat…",
        icon: <Sparkles size={14} aria-hidden />,
        onPress: () => runFocusAction(automation),
      })),
    [canRunAutomation, manualAutomations, runFocusAction, runningId],
  );

  // The journal's own strip: days up to today, newest first. A file dated in the
  // future is on disk but is not offered — a note is written, not scheduled —
  // and a file that names no usable day is shown as unreadable, not as a link.
  const newestFirst = useMemo(
    () => history.filter((entry) => entry.date <= today).slice().reverse(),
    [history, today],
  );
  const todayHasNote = history.some((entry) => entry.date === today);

  // This week stays open: its days are what "Earlier notes" is for after today.
  // Every week before it folds under its own toggle, and a day that names no
  // real date has no week to sit in — it stays where it is, unreadable.
  const currentWeekStart = useMemo(() => isoWeekOf(today)?.start ?? today, [today]);
  const currentYear = Number(today.slice(0, 4));
  const weeks = useMemo(() => {
    const current: DailyNoteIndexEntry[] = [];
    const unreadable: DailyNoteIndexEntry[] = [];
    const grouped = new Map<string, WeekGroup>();
    for (const entry of newestFirst) {
      if (entry.error) {
        unreadable.push(entry);
        continue;
      }
      const week = isoWeekOf(entry.date);
      if (!week) {
        unreadable.push(entry);
        continue;
      }
      if (week.start === currentWeekStart) {
        current.push(entry);
        continue;
      }
      const found = grouped.get(week.start);
      if (found) found.entries.push(entry);
      else grouped.set(week.start, { ...week, entries: [entry] });
    }
    // A Map keeps insertion order, and `newestFirst` is already newest first, so
    // the weeks come out in the same order without a second sort.
    return { current, previous: [...grouped.values()], unreadable };
  }, [currentWeekStart, newestFirst]);

  // The index's own total: the notes it can actually open, which is what its
  // folder counts add up to. A file that names no usable day is reported, not
  // counted as a note.
  const noteCount =
    weeks.current.length +
    weeks.previous.reduce((total, week) => total + week.entries.length, 0);

  // Landing on a day outside this week opens the week that day belongs to, so
  // the day on screen is never folded away inside the list below it.
  const selectedWeekStart = useMemo(() => isoWeekOf(date)?.start ?? null, [date]);
  useEffect(() => {
    if (!selectedWeekStart || selectedWeekStart === currentWeekStart) return;
    setOpenWeeks((prev) =>
      prev.includes(selectedWeekStart) ? prev : [...prev, selectedWeekStart],
    );
  }, [currentWeekStart, selectedWeekStart]);

  const toggleWeek = useCallback((start: string) => {
    setOpenWeeks((prev) =>
      prev.includes(start) ? prev.filter((week) => week !== start) : [...prev, start],
    );
  }, []);

  /**
   * One day of the journal, as one file in the journal's folder tree.
   *
   * The three cells are the three the column header names — the day the note is
   * *for*, its weekday and when it was last written — and the file glyph in
   * front of the date is what makes the row read as a note rather than as a row
   * of a table: the folder glyphs above it name the weeks, and the two kinds of
   * row together read as the journal's own file tree.
   */
  const historyRow = (entry: DailyNoteIndexEntry) =>
    entry.error ? (
      <li
        key={entry.date}
        className="daily-note__history-row daily-note__history-unreadable"
        data-date={entry.date}
      >
        <span className="daily-note__history-date">
          <FileText
            size={11}
            className="daily-note__history-file"
            aria-hidden="true"
          />
          <span className="daily-note__history-date-text">{entry.date}</span>
        </span>
        <span className="daily-note__history-weekday">—</span>
        <span className="daily-note__history-edited">unreadable</span>
      </li>
    ) : (
      <li key={entry.date} className="daily-note__history-row" data-date={entry.date}>
        <button
          type="button"
          className="daily-note__history-day"
          aria-current={entry.date === date ? "true" : undefined}
          onClick={() => void goToDay(entry.date)}
        >
          <span className="daily-note__history-date">
            <FileText
              size={11}
              className="daily-note__history-file"
              aria-hidden="true"
            />
            <span className="daily-note__history-date-text">
              {formatLocalIsoDate(entry.date)}
              {entry.date === today ? " (Today)" : ""}
            </span>
          </span>
          <span className="daily-note__history-weekday">
            {weekdayOf(entry.date) ?? "—"}
          </span>
          <span className="daily-note__history-edited">
            {formatEditedAt(entry.updatedAt)}
          </span>
        </button>
      </li>
    );

  if (!snapshot) {
    return <p className="muted">No vault open.</p>;
  }

  return (
    <div className="daily-note">
      <div className="daily-note__layout">
        <header className="daily-note__header">
          {/* The title row: the page's name as a quiet label, and the day's
              chrome on the same line. The day's date is the page's one heading
              and rides below, centred over the prose it heads — a journal's page
              is headed by the day, not by the word "Daily Note", so the date
              takes the heading's size and the page's name steps down to a label.
              The keys here are the page's own and nothing else: the way back to
              today when off it, and focus mode. The day's verb — the automation
              that commits the note — belongs on the box's foot, under the prose it
              commits, not up here with the page's chrome. */}
          <div className="daily-note__title-row">
            {/* The page's name, in the shell's one grey eyebrow: the day below
                it is the page's heading, so the name is a label rather than a
                second title, and it wears the same rule and colour every other
                page's name wears. */}
            <WingEyebrow page="Daily Journal" />
            <div className="daily-note__actions">
              {/* The day's way back to today. It only exists on a day that is
                  not today, and it lives with the day's other acts rather than
                  down in the pager: the pager walks the journal a day at a time,
                  and this is a jump rather than a step. It is the leading end of
                  the cluster, so the acts read left to right as "back to today,
                  then on to the day". */}
              {date !== today ? (
                <Button
                  variant="outline"
                  className="daily-note__today"
                  data-testid="daily-note-today"
                  title="Go to today"
                  onClick={() => void goToDay(today)}
                >
                  Today
                </Button>
              ) : null}
              {/* Focus mode is the page's own key: it takes the day as it is and
                  writes it on its own. It is the trailing end of the page's
                  chrome, and it wears no frame — the icon is the whole control,
                  like the pager's steps and the calendar beside the day. */}
              <Button
                variant="ghost"
                className="daily-note__focus-mode"
                data-testid="daily-note-focus"
                aria-label="Focus mode"
                aria-haspopup="dialog"
                title="Focus mode — write the day on its own"
                onClick={() => setFocusMode(true)}
                disabled={!canFocus}
              >
                <Focus size={16} aria-hidden />
              </Button>
            </div>
          </div>
          {/* The day row: the journal's two steps, the day itself, and the
              calendar that jumps to another one. The arrows are keys rather
              than labelled buttons — the page has no words to spare in its
              chrome, and a day back or forward is the one thing the shapes say
              — and they carry no frame at all, so they read as the edge of the
              prose rather than as two more controls on it.

              Next day is drawn only when there is a day to go to: the future is
              closed, so on today its key would be a control with nothing behind
              it. It is not disabled and greyed — it is not there, and the row
              keeps its shape because the three tracks are declared. */}
          <div className="daily-note__pager">
            <Button
              variant="ghost"
              className="daily-note__pager-prev"
              data-testid="daily-note-prev"
              aria-label="Previous day"
              title="Previous day"
              onClick={() => {
                if (prevDate) void goToDay(prevDate);
              }}
              disabled={!prevDate}
            >
              <ChevronLeft size={20} aria-hidden />
            </Button>
            {/* The day is the page's heading — the one `h1` on the page — and the
                calendar beside it chooses another. The pair is centred over the
                prose as one block, so the key does not pull the date off the
                middle of the box. */}
            <div className="daily-note__day">
              <h1
                className="daily-note__date"
                data-testid="daily-note-day"
                data-date={date}
              >
                {weekday ? `${weekday}, ` : ""}
                {label}
                {date === today ? " (Today)" : ""}
              </h1>
              <DayPicker date={date} today={today} onSelect={(day) => void goToDay(day)} />
            </div>
            {atToday ? null : (
              <Button
                variant="ghost"
                className="daily-note__pager-next"
                data-testid="daily-note-next"
                aria-label="Next day"
                title="Next day"
                onClick={() => {
                  if (nextDate) void goToDay(nextDate);
                }}
                disabled={!nextDate}
              >
                <ChevronRight size={20} aria-hidden />
              </Button>
            )}
          </div>
        </header>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="daily-note__workspace">
          {loading ? (
            <p className="muted daily-note__loading">Loading the day…</p>
          ) : (
            <div className="daily-note__compose">
              <div
                className="daily-note__editor"
                // The pointer leaving the box — for another pane, another app — is
                // the operator stepping away, so the day is written then rather than
                // at the end of the debounce. Moving between paragraphs stays inside.
                onBlur={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget)) return;
                  void flush();
                }}
              >
                <LiveMarkdownEditor
                  testId="daily-note-editor"
                  value={draft}
                  onChange={onChange}
                  slug={`daily-note-${date}`}
                  ariaLabel={`Daily note for ${label}`}
                  autoFocusEmpty
                />
              </div>

              {/* The box's foot: the autosave line on the leading edge, and the
                  day's own act on the trailing one — under the prose it commits,
                  where the day's verb belongs, rather than up beside the page's
                  name. */}
              <div className="daily-note__footer">
                <p
                  className="daily-note__status muted"
                  data-testid="daily-note-status"
                  role="status"
                >
                  {status}
                </p>
                {manualAutomations.length > 0 ? (
                  <div className="daily-note__automations">
                    {manualAutomations.map((automation) => (
                      <Button
                        key={automation.id}
                        variant="raised"
                        className="daily-note__analyze"
                        data-testid={dailyNoteAutomationTestId(automation.id)}
                        onClick={() => void runAutomation(automation)}
                        disabled={!canRunAutomation}
                        title={
                          automation.description ||
                          "Open a new chat with this note in context"
                        }
                      >
                        <Sparkles size={14} aria-hidden />
                        {runningId === automation.id
                          ? "Opening chat…"
                          : automation.name}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* The journal index is one panel, not a loose table: a framed block
              on the page's edge whose header names it and whose rows are the
              journal's own file tree — a folder for every week, a file for every
              day. Encapsulating it is what makes it read as a navigation surface
              beside the day, rather than as a second paragraph of the page
              floating in the margin, and a folder tree is the one shape every
              operator already knows for "the days that came before this one". */}
          <section
            className="daily-note__history"
            aria-labelledby="daily-note-history-title"
          >
            <div className="daily-note__history-bar">
              <h2 id="daily-note-history-title">Earlier notes</h2>
              {noteCount > 0 ? (
                <span className="daily-note__history-total">
                  {noteCount} {noteCount === 1 ? "note" : "notes"}
                </span>
              ) : null}
            </div>
            {newestFirst.length === 0 ? (
              <p className="daily-note__history-empty muted">
                {todayHasNote
                  ? "Nothing yet."
                  : "No notes yet. Today's page is the first one."}
              </p>
            ) : (
              <>
                {/* The panel's one table header: the day written *about*, its
                    weekday, and when it was last written. It is decoration —
                    every row's own cells say the same thing — so it is hidden
                    from the reading order rather than announced twice. */}
                <div className="daily-note__history-head" aria-hidden="true">
                  <span>Date</span>
                  <span>Day</span>
                  <span>Last edited</span>
                </div>

                {/* This week is the open folder: its days are what "Earlier
                    notes" means right now, and folding them under a click would
                    hide the one week the operator is living in. It is drawn as a
                    folder with no toggle, so the tree still names the week. */}
                {weeks.current.length > 0 ? (
                  <div className="daily-note__history-group" data-group="current">
                    <div className="daily-note__history-folder">
                      <span
                        className="daily-note__week-caret"
                        aria-hidden="true"
                      />
                      <FolderOpen
                        size={12}
                        className="daily-note__history-folder-icon"
                        aria-hidden="true"
                      />
                      <span className="daily-note__history-folder-label">
                        This week
                      </span>
                      <span className="daily-note__history-folder-count">
                        {weeks.current.length}{" "}
                        {weeks.current.length === 1 ? "note" : "notes"}
                      </span>
                    </div>
                    <ul className="daily-note__history-list" data-week="current">
                      {weeks.current.map(historyRow)}
                    </ul>
                  </div>
                ) : null}

                {/* Every week before this one folds under its own folder. The
                    list is mounted only while the week is open, so a year of
                    folded weeks is a year of labels rather than a year of rows. */}
                {weeks.previous.map((week) => {
                  const open = openWeeks.includes(week.start);
                  const daysId = `daily-note-week-${week.start}-days`;
                  return (
                    <div
                      className="daily-note__week"
                      key={week.start}
                      data-week={week.start}
                    >
                      <button
                        type="button"
                        className="daily-note__week-toggle"
                        data-testid={`daily-note-week-${week.start}`}
                        aria-expanded={open}
                        aria-controls={open ? daysId : undefined}
                        title={weekTitle(week)}
                        onClick={() => toggleWeek(week.start)}
                      >
                        <span className="daily-note__week-caret" aria-hidden="true">
                          ›
                        </span>
                        {open ? (
                          <FolderOpen
                            size={12}
                            className="daily-note__history-folder-icon"
                            aria-hidden="true"
                          />
                        ) : (
                          <Folder
                            size={12}
                            className="daily-note__history-folder-icon"
                            aria-hidden="true"
                          />
                        )}
                        <span className="daily-note__week-label">
                          {weekLabel(week, currentYear)}
                        </span>
                        <span className="daily-note__week-count">
                          {week.entries.length}{" "}
                          {week.entries.length === 1 ? "note" : "notes"}
                        </span>
                      </button>
                      {open ? (
                        <ul className="daily-note__history-list" id={daysId}>
                          {week.entries.map(historyRow)}
                        </ul>
                      ) : null}
                    </div>
                  );
                })}

                {/* A file that names no usable day belongs to no week, so it is
                    reported where it sits rather than silently dropped. */}
                {weeks.unreadable.length > 0 ? (
                  <div className="daily-note__history-group" data-group="unreadable">
                    <div className="daily-note__history-folder">
                      <span
                        className="daily-note__week-caret"
                        aria-hidden="true"
                      />
                      <Folder
                        size={12}
                        className="daily-note__history-folder-icon"
                        aria-hidden="true"
                      />
                      <span className="daily-note__history-folder-label">
                        Unreadable files
                      </span>
                      <span className="daily-note__history-folder-count">
                        {weeks.unreadable.length}{" "}
                        {weeks.unreadable.length === 1 ? "file" : "files"}
                      </span>
                    </div>
                    <ul className="daily-note__history-list">
                      {weeks.unreadable.map(historyRow)}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
      {/* Focus mode is the same day in the same draft, without the page around
          it: a sheet over this one, so the page stays where it was behind the
          blurred scrim and closing hands it back untouched. Arriving on the
          focus address waits for the day to be in the box for the same reason the
          page's own key does: a paper opened over a day still loading would read
          as an empty page and then rewrite itself under the operator's hands. */}
      {focusMode && canFocus ? (
        <FocusModeOverlay
          date={date}
          dateLabel={label}
          weekday={weekday}
          value={draft}
          onChange={onChange}
          status={status}
          error={error}
          actions={focusActions}
          onClose={closeFocusMode}
        />
      ) : null}
    </div>
  );
}
