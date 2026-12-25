import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatLocalIsoDayMonth,
  isoWeekOf,
  periodTodayLocalIso,
  shiftLocalIsoDate,
} from "@lifequest/vault-core/pure";
import {
  ChevronLeft,
  ChevronRight,
  FileWarning,
  Focus,
  Sparkles,
} from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { DayPicker } from "@/components/notes/DayPicker";
import { FocusModeOverlay } from "@/components/notes/FocusModeOverlay";
import { monthGrid } from "@/components/map/monthGrid";
import {
  dailyNoteAutomationTestId,
  type AutomationRecord,
} from "@/lib/automations";
import { weekdayOf } from "@/lib/journal-date";
import { api } from "@/lib/ipc";
import { useDailyNoteDraft } from "@/state/useDailyNoteDraft";
import { useVault } from "@/state/VaultProvider";
import type { DailyNoteIndexEntry } from "@lifequest/vault-core";

const CAL_WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Maximum rows shown in the secondary recents list before "Show more". */
const INITIAL_MONTH_ROWS = 5;

function monthOf(iso: string): { year: number; month: number } {
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
  };
}

function isoOf(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function shortWeekday(iso: string): string {
  const full = weekdayOf(iso);
  return full ? full.slice(0, 3) : "—";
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
 * Beside the writing sheet (or below it when narrow) sits the Calendar &
 * Recents companion: an always-visible Monday-first month grid with presence
 * dots on written days, a compact feed of This week and Earlier this month (or
 * the browsed month's entries) with single-line prose excerpts, and one-click
 * year jump pills for older archives.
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
  const todayMonth = useMemo(() => monthOf(today), [today]);

  const [history, setHistory] = useState<DailyNoteIndexEntry[]>([]);
  /** Whether the day is being written in focus mode, over the page. */
  const [focusMode, setFocusMode] = useState(initialFocus);
  /** Month currently displayed in the companion calendar. */
  const [calMonth, setCalMonth] = useState(() => monthOf(today));
  /** Whether the secondary month list is expanded past its initial cap. */
  const [monthExpanded, setMonthExpanded] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (initialFocus) setFocusMode(true);
  }, [initialFocus]);

  const loadHistory = useCallback(async () => {
    try {
      const result = await api().dailyNoteList();
      if (result.ok) setHistory(result.value);
    } catch {
      // The companion index is a convenience; the editor is the page.
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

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

  // Keep the companion calendar synced to the selected day's month whenever the
  // operator steps or jumps to a day in another month.
  useEffect(() => {
    const target = monthOf(date);
    setCalMonth((prev) =>
      prev.year === target.year && prev.month === target.month ? prev : target,
    );
    setMonthExpanded(false);
  }, [date]);

  const nextDate = useMemo(() => shiftLocalIsoDate(date, 1), [date]);
  const prevDate = useMemo(() => shiftLocalIsoDate(date, -1), [date]);
  const atToday = date >= today;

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

  const canFocus = loaded;

  const runFocusAction = useCallback(
    (automation: AutomationRecord) => {
      closeFocusMode();
      void runAutomation(automation);
    },
    [closeFocusMode, runAutomation],
  );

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

  // Days up to today, newest first. Future-dated files are not offered.
  const newestFirst = useMemo(
    () => history.filter((entry) => entry.date <= today).slice().reverse(),
    [history, today],
  );

  const validEntries = useMemo(
    () => newestFirst.filter((entry) => !entry.error),
    [newestFirst],
  );
  const unreadableEntries = useMemo(
    () => newestFirst.filter((entry) => Boolean(entry.error)),
    [newestFirst],
  );

  const writtenDates = useMemo(
    () => new Set(validEntries.map((entry) => entry.date)),
    [validEntries],
  );

  const noteCount = validEntries.length;

  // Calendar grid for the browsed month.
  const canGoNextMonth =
    monthIndex(calMonth.year, calMonth.month) <
    monthIndex(todayMonth.year, todayMonth.month);

  const shiftCalMonth = useCallback(
    (step: -1 | 1) => {
      setCalMonth((current) => {
        const nextIdx = monthIndex(current.year, current.month) + step;
        if (nextIdx > monthIndex(todayMonth.year, todayMonth.month)) {
          return current;
        }
        return { year: Math.floor(nextIdx / 12), month: (nextIdx % 12) + 1 };
      });
      setMonthExpanded(false);
    },
    [todayMonth.month, todayMonth.year],
  );

  const calGrid = useMemo(
    () => monthGrid(calMonth.year, calMonth.month),
    [calMonth.month, calMonth.year],
  );

  const calMonthPrefix = `${calMonth.year}-${String(calMonth.month).padStart(2, "0")}-`;
  const isCurrentCalMonth =
    calMonth.year === todayMonth.year && calMonth.month === todayMonth.month;

  const calMonthEntries = useMemo(
    () => validEntries.filter((entry) => entry.date.startsWith(calMonthPrefix)),
    [calMonthPrefix, validEntries],
  );

  const elapsedDaysInCalMonth = isCurrentCalMonth
    ? Number(today.slice(8, 10))
    : daysInMonth(calMonth.year, calMonth.month);

  // This week's entries (shown when browsing the current month).
  const currentWeekStart = useMemo(
    () => isoWeekOf(today)?.start ?? today,
    [today],
  );
  const thisWeekEntries = useMemo(
    () =>
      validEntries.filter(
        (entry) => isoWeekOf(entry.date)?.start === currentWeekStart,
      ),
    [currentWeekStart, validEntries],
  );
  const thisWeekSet = useMemo(
    () => new Set(thisWeekEntries.map((entry) => entry.date)),
    [thisWeekEntries],
  );

  const earlierThisMonthEntries = useMemo(
    () => calMonthEntries.filter((entry) => !thisWeekSet.has(entry.date)),
    [calMonthEntries, thisWeekSet],
  );

  // Year summary pills for instant jumping across years.
  const yearSummaries = useMemo(() => {
    const counts = new Map<number, number>();
    counts.set(todayMonth.year, 0);
    for (const entry of validEntries) {
      const year = Number(entry.date.slice(0, 4));
      if (!Number.isNaN(year)) {
        counts.set(year, (counts.get(year) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([year, count]) => ({ year, count }));
  }, [todayMonth.year, validEntries]);

  const jumpToYear = useCallback(
    (year: number) => {
      if (year === todayMonth.year) {
        setCalMonth({ year: todayMonth.year, month: todayMonth.month });
        setMonthExpanded(false);
        return;
      }
      const latestInYear = validEntries.find((entry) =>
        entry.date.startsWith(`${year}-`),
      );
      if (latestInYear) {
        setCalMonth(monthOf(latestInYear.date));
      } else {
        setCalMonth({ year, month: 12 });
      }
      setMonthExpanded(false);
    },
    [todayMonth.month, todayMonth.year, validEntries],
  );

  const renderEntryRow = (entry: DailyNoteIndexEntry) => {
    const active = entry.date === date;
    const isToday = entry.date === today;
    return (
      <li key={entry.date} className="daily-note__recent-item" data-date={entry.date}>
        <button
          type="button"
          className={[
            "daily-note__recent-btn",
            active ? "is-active" : null,
          ]
            .filter(Boolean)
            .join(" ")}
          data-testid={`daily-note-recent-${entry.date}`}
          aria-current={active ? "true" : undefined}
          onClick={() => void goToDay(entry.date)}
        >
          <span className="daily-note__recent-top">
            <span className="daily-note__recent-date">
              {formatLocalIsoDayMonth(entry.date)}
              {isToday ? " · Today" : ""}
            </span>
            <span className="daily-note__recent-day">
              {shortWeekday(entry.date)}
            </span>
          </span>
          {entry.excerpt ? (
            <span className="daily-note__recent-excerpt">{entry.excerpt}</span>
          ) : null}
        </button>
      </li>
    );
  };

  if (!snapshot) {
    return <p className="muted">No vault open.</p>;
  }

  const secondaryEntries = isCurrentCalMonth
    ? earlierThisMonthEntries
    : calMonthEntries;
  const visibleSecondary = monthExpanded
    ? secondaryEntries
    : secondaryEntries.slice(0, INITIAL_MONTH_ROWS);
  const hiddenSecondaryCount = Math.max(
    0,
    secondaryEntries.length - visibleSecondary.length,
  );

  return (
    <div className="daily-note">
      <div className="daily-note__layout">
        <header className="daily-note__header">
          <p className="library-backlink">
            <Link to="/library">← Back to Library</Link>
          </p>
          <div className="daily-note__title-row">
            <WingEyebrow page="Daily Journal" />
            <div className="daily-note__actions">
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
              <DayPicker
                date={date}
                today={today}
                onSelect={(day) => void goToDay(day)}
              />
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

          {/* Calendar & Recents companion: spatial month calendar with written-day
              dots, compact recents with prose excerpts, and one-click year jumps. */}
          <aside
            className="daily-note__history"
            aria-labelledby="daily-note-history-title"
            data-testid="daily-note-companion"
          >
            <h2 id="daily-note-history-title" className="daily-note__sr-only">
              Journal calendar and recent notes
            </h2>

            <div className="daily-note__cal" data-testid="daily-note-cal">
              <div className="daily-note__cal-head">
                <span className="daily-note__cal-month" data-testid="daily-note-cal-month">
                  {MONTH_NAMES[calMonth.month - 1]} {calMonth.year}
                </span>
                <div className="daily-note__cal-nav">
                  <button
                    type="button"
                    className="daily-note__cal-arrow"
                    data-testid="daily-note-cal-prev"
                    aria-label="Previous month"
                    onClick={() => shiftCalMonth(-1)}
                  >
                    <ChevronLeft size={15} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="daily-note__cal-arrow"
                    data-testid="daily-note-cal-next"
                    aria-label="Next month"
                    disabled={!canGoNextMonth}
                    onClick={() => shiftCalMonth(1)}
                  >
                    <ChevronRight size={15} aria-hidden />
                  </button>
                </div>
              </div>

              <div className="daily-note__cal-dow" aria-hidden="true">
                {CAL_WEEKDAYS.map((dayLabel) => (
                  <span key={dayLabel}>{dayLabel}</span>
                ))}
              </div>

              <div className="daily-note__cal-grid">
                {calGrid.map((row, rowIndex) =>
                  row.map((cell, cellIndex) => {
                    if (!cell.inMonth || cell.day === undefined) {
                      return (
                        <span
                          key={`blank-${rowIndex}-${cellIndex}`}
                          className="daily-note__cal-blank"
                        />
                      );
                    }
                    const iso = isoOf(calMonth.year, calMonth.month, cell.day);
                    const isFuture = iso > today;
                    const isSelected = iso === date;
                    const isToday = iso === today;
                    const hasNote = writtenDates.has(iso);
                    return (
                      <button
                        key={iso}
                        type="button"
                        className={[
                          "daily-note__cal-cell",
                          isSelected ? "is-selected" : null,
                          isToday ? "is-today" : null,
                          isFuture ? "is-future" : null,
                          hasNote ? "has-note" : null,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        data-testid={`daily-note-cal-day-${iso}`}
                        data-date={iso}
                        aria-label={`${cell.day} ${MONTH_NAMES[calMonth.month - 1]} ${calMonth.year}${
                          isToday ? " (today)" : ""
                        }${hasNote ? ", has note" : ""}`}
                        aria-current={isSelected ? "date" : undefined}
                        disabled={isFuture}
                        onClick={() => void goToDay(iso)}
                      >
                        <span className="daily-note__cal-num">{cell.day}</span>
                        <span
                          className={
                            hasNote
                              ? "daily-note__cal-dot is-visible"
                              : "daily-note__cal-dot"
                          }
                          aria-hidden="true"
                        />
                      </button>
                    );
                  }),
                )}
              </div>

              <div className="daily-note__cal-meta">
                <span>
                  {calMonthEntries.length} of {elapsedDaysInCalMonth}{" "}
                  {elapsedDaysInCalMonth === 1 ? "day" : "days"} written
                </span>
                <span>
                  {noteCount} {noteCount === 1 ? "total" : "total"}
                </span>
              </div>
            </div>

            {noteCount === 0 && unreadableEntries.length === 0 ? (
              <p className="daily-note__history-empty muted">
                No notes yet. Today&apos;s page is the first one.
              </p>
            ) : (
              <div className="daily-note__recents">
                {isCurrentCalMonth && thisWeekEntries.length > 0 ? (
                  <div className="daily-note__section" data-group="this-week">
                    <div className="daily-note__section-head">
                      <span>This week</span>
                      <span>
                        {thisWeekEntries.length}{" "}
                        {thisWeekEntries.length === 1 ? "note" : "notes"}
                      </span>
                    </div>
                    <ul className="daily-note__recent-list">
                      {thisWeekEntries.map(renderEntryRow)}
                    </ul>
                  </div>
                ) : null}

                <div className="daily-note__section" data-group="month">
                  <div className="daily-note__section-head">
                    <span>
                      {isCurrentCalMonth
                        ? "Earlier this month"
                        : `${MONTH_NAMES[calMonth.month - 1]} ${calMonth.year}`}
                    </span>
                    <span>
                      {secondaryEntries.length}{" "}
                      {secondaryEntries.length === 1 ? "note" : "notes"}
                    </span>
                  </div>
                  {secondaryEntries.length === 0 ? (
                    <p className="daily-note__section-empty muted">
                      {isCurrentCalMonth
                        ? "No earlier notes this month."
                        : `No notes in ${MONTH_NAMES[calMonth.month - 1]} ${calMonth.year}.`}
                    </p>
                  ) : (
                    <>
                      <ul className="daily-note__recent-list">
                        {visibleSecondary.map(renderEntryRow)}
                      </ul>
                      {hiddenSecondaryCount > 0 ? (
                        <button
                          type="button"
                          className="daily-note__show-more"
                          onClick={() => setMonthExpanded(true)}
                        >
                          Show {hiddenSecondaryCount} more
                        </button>
                      ) : null}
                    </>
                  )}
                </div>

                {unreadableEntries.length > 0 ? (
                  <div className="daily-note__section" data-group="unreadable">
                    <div className="daily-note__section-head">
                      <span>Unreadable files</span>
                      <span>
                        {unreadableEntries.length}{" "}
                        {unreadableEntries.length === 1 ? "file" : "files"}
                      </span>
                    </div>
                    <ul className="daily-note__recent-list">
                      {unreadableEntries.map((entry) => (
                        <li
                          key={entry.date}
                          className="daily-note__unreadable-row"
                          data-date={entry.date}
                        >
                          <FileWarning size={12} aria-hidden />
                          <span>{entry.date}</span>
                          <span className="muted">unreadable</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}

            {yearSummaries.length > 0 ? (
              <div className="daily-note__years" data-testid="daily-note-years">
                <div className="daily-note__section-head">
                  <span>Jump by year</span>
                </div>
                <div className="daily-note__year-pills">
                  {yearSummaries.map(({ year, count }) => {
                    const active = calMonth.year === year;
                    return (
                      <button
                        key={year}
                        type="button"
                        className={[
                          "daily-note__year-pill",
                          active ? "is-active" : null,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        data-testid={`daily-note-year-${year}`}
                        aria-pressed={active}
                        onClick={() => jumpToYear(year)}
                      >
                        <span className="daily-note__year-num">{year}</span>
                        <span className="daily-note__year-count">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      </div>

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
          onOpenFullJournal={closeFocusMode}
          onClose={closeFocusMode}
        />
      ) : null}
    </div>
  );
}
