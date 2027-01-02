import { useMemo, useState } from "react";
import {
  externalEventsInYear,
  externalEventsOnDate,
  filterByLens,
  type DomainLens,
  type DomainRecord,
  type ExternalCalendarEvent,
  type Goal,
} from "@lifequest/vault-core/pure";
import {
  todayLocalIso,
  yearOf,
  type MapEvent,
  type YearRecord,
} from "@lifequest/vault-core/map";
import {
  EventPanel,
  MONTH_NAMES,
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
  addRequest: number;
  externalEvents?: ExternalCalendarEvent[];
};

export function Dashboard({
  year,
  onSelectMonth,
  onCommand,
  domains,
  goals,
  lens,
  addRequest,
  externalEvents = [],
}: Props) {
  const readOnly = year.status === "archive";
  const today = todayLocalIso();

  const visible = useMemo(
    () => filterByLens(year.events, lens),
    [year.events, lens],
  );

  /** Synced external calendar occurrences for this year, under the same lens. */
  const visibleExternal = useMemo(
    () => filterByLens(externalEventsInYear(externalEvents, year.year), lens),
    [externalEvents, year.year, lens],
  );

  const byDate = useMemo(() => {
    const map = new Map<string, MapEvent[]>();
    for (const event of visible) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.title.localeCompare(b.title));
    }
    return map;
  }, [visible]);

  const countsByMonth = useMemo(() => {
    const counts = Array.from({ length: 12 }, () => 0);
    for (const event of visible) {
      const month = Number(event.date.slice(5, 7));
      if (month >= 1 && month <= 12) counts[month - 1] += 1;
    }
    for (const event of visibleExternal) {
      const month = Number(event.date.slice(5, 7));
      if (month >= 1 && month <= 12) counts[month - 1] += 1;
    }
    return counts;
  }, [visible, visibleExternal]);

  const defaultDate = useMemo(() => {
    if (yearOf(today) === year.year) return today;
    const sorted = visible
      .slice()
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
      );
    return sorted[0]?.date ?? `${year.year}-01-01`;
  }, [today, visible, year.year]);

  const [selectedDate, setSelectedDate] = useState(defaultDate);

  return (
    <section className={readOnly ? "lm-year is-archive" : "lm-year"}>
      <div
        className="quarters lm-year-wall"
        role="group"
        aria-label={`${year.year} months`}
      >
        {MONTH_NAMES.map((name, index) => {
          const month = index + 1;
          const grid = monthGrid(year.year, month);
          const count = countsByMonth[index];
          return (
            <div key={month} className="quarter lm-month-card">
              <button
                type="button"
                className="lm-month-card__name"
                onClick={() => onSelectMonth(month)}
                title={`Open ${name} ${year.year}`}
              >
                <span>{name}</span>
                {count > 0 && (
                  <span
                    className="lm-month-card__count"
                    aria-label={`${count} events`}
                  >
                    {count}
                  </span>
                )}
              </button>
              <div
                className="lm-mini"
                role="grid"
                aria-label={`${name} ${year.year}`}
              >
                <div className="lm-mini__weekdays" aria-hidden="true">
                  {WEEKDAY_INITIALS.map((label, index) => (
                    <span key={index}>{label}</span>
                  ))}
                </div>
                <div className="lm-mini__days">
                  {grid.flatMap((row, rowIndex) =>
                    row.map((cell, cellIndex) => {
                      if (!cell.inMonth || cell.day == null) {
                        return (
                          <span
                            key={`empty-${rowIndex}-${cellIndex}`}
                            className="lm-mini__empty"
                            aria-hidden="true"
                          />
                        );
                      }
                      const date = isoForDate(year.year, month, cell.day);
                      const events = byDate.get(date) ?? [];
                      const extOnDay = externalEventsOnDate(visibleExternal, date);
                      const totalEvents = events.length + extOnDay.length;
                      const isToday = date === today;
                      const isSelected = date === selectedDate;
                      const className = [
                        "lm-mini__day",
                        isToday ? "is-today" : "",
                        isSelected ? "is-selected" : "",
                        totalEvents > 0 ? "has-events" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <button
                          key={date}
                          type="button"
                          className={className}
                          data-date={date}
                          aria-label={`${name} ${cell.day}${
                            isToday ? ", today" : ""
                          }${
                            totalEvents > 0
                              ? `, ${totalEvents} event${
                                  totalEvents === 1 ? "" : "s"
                                }`
                              : ""
                          }`}
                          aria-pressed={isSelected}
                          title={
                            totalEvents > 0
                              ? [
                                  ...events.map((event) => event.title),
                                  ...extOnDay.map(
                                    (ev) => `${ev.title} (${ev.calendarName})`,
                                  ),
                                ].join("\n")
                              : undefined
                          }
                          onClick={() => setSelectedDate(date)}
                        >
                          <span className="lm-mini__num">{cell.day}</span>
                          {totalEvents > 0 && (
                            <span className="lm-mini__dots" aria-hidden="true">
                              {events.slice(0, 3).map((event) => (
                                <span
                                  key={event.id}
                                  className="lm-mini__dot"
                                  style={{
                                    background: eventMarkColor(
                                      event.domainSlug,
                                      domains,
                                    ),
                                  }}
                                />
                              ))}
                              {extOnDay
                                .slice(0, Math.max(0, 3 - Math.min(events.length, 3)))
                                .map((ev) => (
                                  <span
                                    key={ev.id}
                                    className="lm-mini__dot lm-mini__dot--external"
                                    style={{ background: `var(--map-${ev.color})` }}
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
            </div>
          );
        })}
      </div>
      <EventPanel
        year={year}
        readOnly={readOnly}
        onCommand={onCommand}
        onSelectMonth={onSelectMonth}
        goals={goals}
        domains={domains}
        lens={lens}
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
        addRequest={addRequest}
        externalEvents={visibleExternal}
      />
    </section>
  );
}
