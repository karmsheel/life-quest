import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import {
  eventsInMonth,
  todayLocalIso,
  type MapEvent,
  type YearRecord,
} from "@lifequest/vault-core/map";
import {
  externalEventsInMonth,
  externalEventsOnDate,
  filterByLens,
  lensSlug,
  type DomainLens,
  type DomainRecord,
  type ExternalCalendarEvent,
  type Goal,
  type Result,
} from "@lifequest/vault-core/pure";
import { Button } from "@/components/ui/Button";
import {
  MapEventEditor,
  MONTH_NAMES,
  MONTH_SHORT,
  formatLongDate,
  isoForDate,
  type CommandHandler,
} from "./EventPanel";
import { eventMarkColor } from "./eventColor";
import { monthGrid } from "./monthGrid";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Props = {
  year: YearRecord;
  month: number;
  onBack: () => void;
  onSelectMonth: (month: number) => void;
  onCommand: CommandHandler;
  domains: DomainRecord[];
  goals: Goal[];
  lens: DomainLens;
  externalEvents?: ExternalCalendarEvent[];
};

export function MonthPage({
  year,
  month,
  onBack,
  onSelectMonth,
  onCommand,
  domains,
  goals,
  lens,
  externalEvents = [],
}: Props) {
  const readOnly = year.status === "archive";
  const today = todayLocalIso();
  const data = year.months[month - 1] ?? {
    objectives: "",
    notes: "",
    days: {},
  };
  const grid = monthGrid(year.year, month);
  const monthName = MONTH_NAMES[month - 1] ?? "Month";

  const events = useMemo(
    () =>
      filterByLens(eventsInMonth(year, month), lens)
        .slice()
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
        ),
    [year, month, lens],
  );

  const byDate = useMemo(() => {
    const map = new Map<string, MapEvent[]>();
    for (const event of events) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    return map;
  }, [events]);

  const extInMonth = useMemo(
    () =>
      filterByLens(
        externalEventsInMonth(externalEvents, year.year, month),
        lens,
      ),
    [externalEvents, year.year, month, lens],
  );

  const [expandedEvent, setExpandedEvent] = useState<string | null>(null);
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [busyAdd, setBusyAdd] = useState(false);

  const prevMonth = month === 1 ? 12 : month - 1;
  const nextMonth = month === 12 ? 1 : month + 1;

  async function submitQuickAdd(date: string) {
    const trimmed = draftTitle.trim();
    if (!trimmed || readOnly || busyAdd) return;
    setBusyAdd(true);
    try {
      const result = await onCommand({
        type: "createEvent",
        year: year.year,
        title: trimmed,
        date,
        notes: "",
        domainSlug: lensSlug(lens) ?? null,
        goalId: null,
      });
      if (result.ok) {
        setDraftTitle("");
        setAddingDate(null);
      }
    } finally {
      setBusyAdd(false);
    }
  }

  function commit(day: number, text: string): Promise<Result<unknown>> {
    return onCommand({
      type: "setMonthDay",
      year: year.year,
      month,
      day,
      text,
    });
  }

  const objectiveCommand = (text: string): Promise<Result<unknown>> =>
    onCommand({
      type: "setMonthObjectives",
      year: year.year,
      month,
      text,
    });

  const notesCommand = (text: string): Promise<Result<unknown>> =>
    onCommand({ type: "setMonthNotes", year: year.year, month, text });

  return (
    <section className={readOnly ? "lm-sheet is-archive" : "lm-sheet"}>
      <div className="lm-sheet__bar">
        <Button variant="ghost" className="lm-btn-sm lm-sheet__back" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" />
          Back to Life Map
        </Button>
        <h2 className="lm-sheet__title">
          {monthName} {year.year}
        </h2>
        <div className="lm-sheet__nav">
          <Button
            variant="ghost"
            className="lm-icon-btn"
            aria-label={`Previous month (${MONTH_NAMES[prevMonth - 1]})`}
            onClick={() => onSelectMonth(prevMonth)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            className="lm-icon-btn"
            aria-label={`Next month (${MONTH_NAMES[nextMonth - 1]})`}
            onClick={() => onSelectMonth(nextMonth)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="lm-sheet__grid">
        {WEEKDAYS.map((label) => (
          <div key={label} className="lm-sheet__weekday">
            {label}
          </div>
        ))}
        {grid.flatMap((row, rowIndex) =>
          row.map((cell, cellIndex) => {
            if (!cell.inMonth || cell.day == null) {
              return (
                <div
                  key={`inert-${rowIndex}-${cellIndex}`}
                  className="lm-sheet__day is-inert"
                  aria-hidden="true"
                />
              );
            }
            const day = cell.day;
            const date = isoForDate(year.year, month, day);
            const dayEvents = byDate.get(date) ?? [];
            const extOnDay = externalEventsOnDate(extInMonth, date);
            const isToday = date === today;
            const openEvent =
              expandedEvent &&
              dayEvents.some((event) => event.id === expandedEvent)
                ? expandedEvent
                : null;
            const openEventRecord = openEvent
              ? dayEvents.find((event) => event.id === openEvent) ?? null
              : null;
            return (
              <div
                key={date}
                className={`lm-sheet__day${isToday ? " is-today" : ""}${
                  cellIndex >= 5 ? " is-weekend" : ""
                }`}
                data-date={date}
              >
                <div className="lm-sheet__dayhead">
                  <span className="lm-sheet__daynum">{day}</span>
                  {!readOnly && (
                    <button
                      type="button"
                      className="lm-sheet__addbtn"
                      aria-label={`Add event on ${formatLongDate(date)}`}
                      title={`Add event on ${day} ${MONTH_SHORT[month - 1]}`}
                      onClick={() => {
                        setExpandedEvent(null);
                        setAddingDate(date);
                        setDraftTitle("");
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>

                {(dayEvents.length > 0 || extOnDay.length > 0) && (
                  <div className="lm-sheet__events">
                    {dayEvents.map((event) => {
                      const dot = (
                        <span
                          className="lm-dot lm-dot--sm"
                          style={{
                            background: eventMarkColor(
                              event.domainSlug,
                              domains,
                            ),
                          }}
                          aria-hidden="true"
                        />
                      );
                      if (readOnly) {
                        return (
                          <div
                            key={event.id}
                            className="lm-sheet__event is-static"
                          >
                            {dot}
                            <span className="lm-sheet__event-title">
                              {event.title}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <button
                          key={event.id}
                          type="button"
                          className="lm-sheet__event"
                          aria-expanded={expandedEvent === event.id}
                          onClick={() => {
                            setAddingDate(null);
                            setExpandedEvent(
                              expandedEvent === event.id ? null : event.id,
                            );
                          }}
                        >
                          {dot}
                          <span className="lm-sheet__event-title">
                            {event.title}
                          </span>
                        </button>
                      );
                    })}
                    {extOnDay.map((ev) => (
                      <div
                        key={ev.id}
                        className="lm-sheet__event is-static"
                        data-external="true"
                        title={`${ev.title} (${ev.calendarName})`}
                      >
                        <span
                          className="lm-dot lm-dot--sm"
                          style={{ background: `var(--map-${ev.color})` }}
                          aria-hidden="true"
                        />
                        <span className="lm-sheet__event-title">
                          {ev.title}
                        </span>
                        <span className="lm-sheet__event-cal">
                          {ev.calendarName}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {addingDate === date && !readOnly && (
                  <form
                    className="lm-sheet__addform"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitQuickAdd(date);
                    }}
                  >
                    <input
                      autoFocus
                      className="lm-input lm-sheet__addinput"
                      value={draftTitle}
                      placeholder={`Event on ${day} ${MONTH_SHORT[month - 1]}…`}
                      aria-label={`New event title on ${date}`}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setAddingDate(null);
                          setDraftTitle("");
                        }
                      }}
                    />
                    <div className="lm-sheet__addactions">
                      <Button
                        type="submit"
                        variant="primary"
                        className="lm-btn-sm"
                        disabled={!draftTitle.trim() || busyAdd}
                      >
                        Add
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className="lm-btn-sm"
                        onClick={() => {
                          setAddingDate(null);
                          setDraftTitle("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}

                <DayText
                  value={data.days[String(day)] ?? ""}
                  readOnly={readOnly}
                  onCommit={(text) => commit(day, text)}
                />

                {openEventRecord && !readOnly && (
                  <div
                    className={`lm-sheet__pop${
                      cellIndex >= 4 ? " lm-sheet__pop--right" : ""
                    }`}
                    role="dialog"
                    aria-label={`Edit ${openEventRecord.title}`}
                  >
                    <MapEventEditor
                      year={year.year}
                      event={openEventRecord}
                      readOnly={readOnly}
                      goals={goals}
                      domains={domains}
                      onCommand={onCommand}
                      onClose={() => setExpandedEvent(null)}
                    />
                  </div>
                )}
              </div>
            );
          }),
        )}
      </div>

      <div className="lm-sheet__foot">
        <MonthField
          label="Main Objectives"
          value={data.objectives}
          readOnly={readOnly}
          onCommit={objectiveCommand}
        />
        <MonthField
          label="Notes"
          value={data.notes}
          readOnly={readOnly}
          onCommit={notesCommand}
        />
      </div>
    </section>
  );
}

function DayText({
  value,
  readOnly,
  onCommit,
}: {
  value: string;
  readOnly: boolean;
  onCommit: (text: string) => Promise<Result<unknown>>;
}) {
  const [text, setText] = useState(value);

  useEffect(() => {
    setText(value);
  }, [value]);

  return (
    <textarea
      className="lm-sheet__note"
      value={text}
      readOnly={readOnly}
      rows={2}
      aria-label="Day note"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (readOnly || text === value) return;
        const next = text;
        void (async () => {
          const result = await onCommit(next);
          if (!result.ok) setText(value);
        })();
      }}
    />
  );
}

function MonthField({
  label,
  value,
  readOnly,
  onCommit,
}: {
  label: string;
  value: string;
  readOnly: boolean;
  onCommit: (text: string) => Promise<Result<unknown>>;
}) {
  const [text, setText] = useState(value);

  useEffect(() => {
    setText(value);
  }, [value]);

  return (
    <label className="lm-sheet__card">
      <span className="lm-sheet__card-label">{label}</span>
      <textarea
        className="lm-sheet__card-text"
        value={text}
        readOnly={readOnly}
        rows={4}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (readOnly || text === value) return;
          const next = text;
          void (async () => {
            const result = await onCommit(next);
            if (!result.ok) setText(value);
          })();
        }}
      />
    </label>
  );
}
