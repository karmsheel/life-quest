import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  filterByLens,
  lensSlug,
  type DomainLens,
  type DomainRecord,
  type Goal,
} from "@lifequest/vault-core/pure";
import {
  todayLocalIso,
  yearOf,
  type MapEvent,
  type YearRecord,
} from "@lifequest/vault-core/map";
import { Button } from "@/components/ui/Button";
import {
  MONTH_NAMES,
  MONTH_SHORT,
  MapEventEditor,
  formatLongDate,
  isoForDate,
  type CommandHandler,
} from "./EventPanel";
import { eventMarkColor } from "./eventColor";
import { monthGrid } from "./monthGrid";

const WEEKDAY_INITIALS = ["M", "T", "W", "T", "F", "S", "S"];

type Props = {
  year: YearRecord;
  onSelectMonth: (month: number) => void;
  onCommand: CommandHandler;
  domains: DomainRecord[];
  goals: Goal[];
  lens: DomainLens;
};

export function QuarterView({
  year,
  onSelectMonth,
  onCommand,
  domains,
  goals,
  lens,
}: Props) {
  const readOnly = year.status === "archive";
  const today = todayLocalIso();
  const todayYear = yearOf(today);
  const defaultQuarter =
    year.year === todayYear
      ? Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1
      : 1;

  const [quarter, setQuarter] = useState(defaultQuarter);
  const [selectedDate, setSelectedDate] = useState(() =>
    year.year === todayYear ? today : `${year.year}-01-01`,
  );
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const visible = useMemo(
    () =>
      filterByLens(year.events, lens)
        .slice()
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
        ),
    [year.events, lens],
  );

  const byDate = useMemo(() => {
    const map = new Map<string, MapEvent[]>();
    for (const event of visible) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    return map;
  }, [visible]);

  const byMonth = useMemo(() => {
    const months = Array.from({ length: 12 }, () => [] as MapEvent[]);
    for (const event of visible) {
      const month = Number(event.date.slice(5, 7));
      if (month >= 1 && month <= 12) months[month - 1]!.push(event);
    }
    return months;
  }, [visible]);

  const months = [
    (quarter - 1) * 3 + 1,
    (quarter - 1) * 3 + 2,
    (quarter - 1) * 3 + 3,
  ];

  return (
    <section className={readOnly ? "lm-quarter is-archive" : "lm-quarter"}>
      <div className="lm-scrubber" role="group" aria-label="Months">
        {MONTH_SHORT.map((label, index) => {
          const month = index + 1;
          const inQuarter = Math.floor((month - 1) / 3) + 1 === quarter;
          const monthEvents = byMonth[index] ?? [];
          return (
            <button
              key={month}
              type="button"
              className={`lm-scrubber__month${inQuarter ? " is-in-quarter" : ""}`}
              aria-pressed={inQuarter}
              aria-label={`${MONTH_NAMES[index]} ${year.year}, ${
                monthEvents.length
              } event${monthEvents.length === 1 ? "" : "s"}`}
              title={MONTH_NAMES[index]}
              onClick={() => setQuarter(Math.floor((month - 1) / 3) + 1)}
            >
              <span className="lm-scrubber__label">{label}</span>
              <span className="lm-scrubber__dots" aria-hidden="true">
                {monthEvents.slice(0, 3).map((event) => (
                  <span
                    key={event.id}
                    className="lm-scrubber__dot"
                    style={{
                      background: eventMarkColor(event.domainSlug, domains),
                    }}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="lm-quarter__bar">
        <div className="lm-quarter__nav" role="group" aria-label="Quarter">
          <Button
            variant="ghost"
            className="lm-icon-btn"
            aria-label="Previous quarter"
            onClick={() => setQuarter((q) => (q === 1 ? 4 : q - 1))}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </Button>
          <span className="lm-quarter__label">
            Q{quarter} {year.year}
          </span>
          <Button
            variant="ghost"
            className="lm-icon-btn"
            aria-label="Next quarter"
            onClick={() => setQuarter((q) => (q === 4 ? 1 : q + 1))}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </Button>
        </div>
        <p className="lm-quarter__range">
          {MONTH_NAMES[months[0]! - 1]} – {MONTH_NAMES[months[2]! - 1]}{" "}
          {year.year}
        </p>
      </div>

      <div className="lm-quarter__months">
        {months.map((month) => (
          <QuarterMonthCard
            key={month}
            year={year}
            month={month}
            monthEvents={byMonth[month - 1] ?? []}
            byDate={byDate}
            today={today}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            onSelectMonth={onSelectMonth}
            onCommand={onCommand}
            domains={domains}
            goals={goals}
            lens={lens}
            readOnly={readOnly}
            expandedId={expandedId}
            setExpandedId={setExpandedId}
          />
        ))}
      </div>
    </section>
  );
}

function QuarterMonthCard({
  year,
  month,
  monthEvents,
  byDate,
  today,
  selectedDate,
  onSelectDate,
  onSelectMonth,
  onCommand,
  domains,
  goals,
  lens,
  readOnly,
  expandedId,
  setExpandedId,
}: {
  year: YearRecord;
  month: number;
  monthEvents: MapEvent[];
  byDate: Map<string, MapEvent[]>;
  today: string;
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onSelectMonth: (month: number) => void;
  onCommand: CommandHandler;
  domains: DomainRecord[];
  goals: Goal[];
  lens: DomainLens;
  readOnly: boolean;
  expandedId: string | null;
  setExpandedId: (id: string | null) => void;
}) {
  const data = year.months[month - 1] ?? {
    objectives: "",
    notes: "",
    days: {},
  };
  const [objective, setObjective] = useState(data.objectives);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setObjective(data.objectives);
  }, [data.objectives]);

  const monthName = MONTH_NAMES[month - 1] ?? "Month";
  const monthPrefix = `${year.year}-${String(month).padStart(2, "0")}-`;
  const targetDate = selectedDate.startsWith(monthPrefix)
    ? selectedDate
    : isoForDate(year.year, month, 1);
  const grid = monthGrid(year.year, month);

  async function submitAdd() {
    const trimmed = title.trim();
    if (!trimmed || readOnly || busy) return;
    setBusy(true);
    try {
      const result = await onCommand({
        type: "createEvent",
        year: year.year,
        title: trimmed,
        date: targetDate,
        notes: "",
        domainSlug: lensSlug(lens) ?? null,
        goalId: null,
      });
      if (result.ok) setTitle("");
    } finally {
      setBusy(false);
    }
  }

  async function commitObjective() {
    if (readOnly || objective === data.objectives) return;
    const result = await onCommand({
      type: "setMonthObjectives",
      year: year.year,
      month,
      text: objective,
    });
    if (!result.ok) setObjective(data.objectives);
  }

  return (
    <div className="lm-qmonth">
      <div className="lm-qmonth__head">
        <h3 className="lm-qmonth__name">{monthName}</h3>
        <Button
          variant="ghost"
          className="lm-btn-sm"
          onClick={() => onSelectMonth(month)}
        >
          Open sheet →
        </Button>
      </div>

      <div
        className="lm-qcal"
        role="grid"
        aria-label={`${monthName} ${year.year}`}
      >
        <div className="lm-qcal__weekdays" aria-hidden="true">
          {WEEKDAY_INITIALS.map((label, index) => (
            <span key={index}>{label}</span>
          ))}
        </div>
        <div className="lm-qcal__days">
          {grid.flatMap((row, rowIndex) =>
            row.map((cell, cellIndex) => {
              if (!cell.inMonth || cell.day == null) {
                return (
                  <span
                    key={`empty-${rowIndex}-${cellIndex}`}
                    className="lm-qcal__empty"
                    aria-hidden="true"
                  />
                );
              }
              const date = isoForDate(year.year, month, cell.day);
              const events = byDate.get(date) ?? [];
              const isToday = date === today;
              const isSelected = date === selectedDate;
              const className = [
                "lm-qcal__day",
                isToday ? "is-today" : "",
                isSelected ? "is-selected" : "",
                events.length > 0 ? "has-events" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button
                  key={date}
                  type="button"
                  className={className}
                  data-date={date}
                  aria-label={`${monthName} ${cell.day}${
                    isToday ? ", today" : ""
                  }${
                    events.length > 0
                      ? `, ${events.length} event${
                          events.length === 1 ? "" : "s"
                        }`
                      : ""
                  }`}
                  aria-pressed={isSelected}
                  title={
                    events.length > 0
                      ? events.map((event) => event.title).join("\n")
                      : undefined
                  }
                  onClick={() => onSelectDate(date)}
                >
                  <span className="lm-qcal__num">{cell.day}</span>
                  {events.length > 0 && (
                    <span className="lm-qcal__dots" aria-hidden="true">
                      {events.slice(0, 2).map((event) => (
                        <span
                          key={event.id}
                          className="lm-qcal__dot"
                          style={{
                            background: eventMarkColor(
                              event.domainSlug,
                              domains,
                            ),
                          }}
                        />
                      ))}
                    </span>
                  )}
                </button>
              );
            }),
          )}
        </div>
      </div>

      <div className="lm-qmonth__events">
        <h4 className="lm-qmonth__subhead">Events</h4>
        {monthEvents.length === 0 ? (
          <p className="lm-qmonth__empty">No events this month.</p>
        ) : (
          <ul className="lm-qmonth__list">
            {monthEvents.map((event) => {
              if (!readOnly && expandedId === event.id) {
                return (
                  <li key={event.id} className="lm-qmonth__item is-open">
                    <MapEventEditor
                      year={year.year}
                      event={event}
                      readOnly={readOnly}
                      goals={goals}
                      domains={domains}
                      onCommand={onCommand}
                      onClose={() => setExpandedId(null)}
                    />
                  </li>
                );
              }
              const body = (
                <>
                  <span
                    className="lm-dot"
                    style={{
                      background: eventMarkColor(event.domainSlug, domains),
                    }}
                    aria-hidden="true"
                  />
                  <span className="lm-qmonth__event-title">{event.title}</span>
                  <span className="lm-qmonth__event-day">
                    {Number(event.date.slice(8))}
                  </span>
                </>
              );
              return (
                <li key={event.id} className="lm-qmonth__item">
                  {readOnly ? (
                    <div className="lm-qmonth__event is-static">{body}</div>
                  ) : (
                    <button
                      type="button"
                      className="lm-qmonth__event"
                      onClick={() => setExpandedId(event.id)}
                    >
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {!readOnly && (
        <form
          className="lm-qmonth__addform"
          onSubmit={(e) => {
            e.preventDefault();
            void submitAdd();
          }}
        >
          <input
            className="lm-input lm-qmonth__add"
            value={title}
            placeholder={`+ Add event in ${monthName}…`}
            aria-label={`Add event on ${formatLongDate(targetDate)}`}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
        </form>
      )}

      <label className="lm-qmonth__objective-wrap">
        <span className="lm-qmonth__subhead">Main objective</span>
        <textarea
          className="lm-objective"
          value={objective}
          disabled={readOnly}
          rows={2}
          placeholder={readOnly ? "" : "What does this month move?"}
          onChange={(e) => setObjective(e.target.value)}
          onBlur={() => void commitObjective()}
        />
      </label>
    </div>
  );
}
