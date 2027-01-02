import { useMemo, useState, type CSSProperties } from "react";
import {
  externalEventsInYear,
  externalEventsOnDate,
  filterByLens,
  lensSlug,
  type DomainLens,
  type DomainRecord,
  type ExternalCalendarEvent,
  type Goal,
} from "@lifequest/vault-core/pure";
import {
  daysInMonth,
  todayLocalIso,
  weekdayOf,
  yearOf,
  type MapEvent,
  type YearRecord,
} from "@lifequest/vault-core/map";
import {
  MapEventEditor,
  MONTH_NAMES,
  MONTH_SHORT,
  eventAreaName,
  eventGoalName,
  formatLongDate,
  formatShortDate,
  isoForDate,
  type CommandHandler,
} from "./EventPanel";
import { eventMarkColor } from "./eventColor";

const QUARTER_GROUPS = [
  { id: "Q1", months: [1, 2, 3] },
  { id: "Q2", months: [4, 5, 6] },
  { id: "Q3", months: [7, 8, 9] },
  { id: "Q4", months: [10, 11, 12] },
];

type Props = {
  year: YearRecord;
  onSelectMonth: (month: number) => void;
  onCommand: CommandHandler;
  domains: DomainRecord[];
  goals: Goal[];
  lens: DomainLens;
  externalEvents?: ExternalCalendarEvent[];
};

export function TimelineView({
  year,
  onSelectMonth,
  onCommand,
  domains,
  goals,
  lens,
  externalEvents = [],
}: Props) {
  const readOnly = year.status === "archive";
  const today = todayLocalIso();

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

  /** Synced external calendar occurrences for this year, under the same lens. */
  const visibleExternal = useMemo(
    () => filterByLens(externalEventsInYear(externalEvents, year.year), lens),
    [externalEvents, year.year, lens],
  );

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (year.year === yearOf(today)) return today;
    const first = filterByLens(year.events, lens)
      .slice()
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
      )[0];
    return first?.date ?? `${year.year}-01-01`;
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitQuick() {
    const trimmed = title.trim();
    if (!trimmed || readOnly || busy) return;
    setBusy(true);
    try {
      const result = await onCommand({
        type: "createEvent",
        year: year.year,
        title: trimmed,
        date: selectedDate,
        notes: "",
        domainSlug: lensSlug(lens) ?? null,
        goalId: null,
      });
      if (result.ok) setTitle("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={readOnly ? "lm-timeline is-archive" : "lm-timeline"}>
      <div
        className="lm-spine"
        role="group"
        aria-label={`${year.year} timeline`}
      >
        {QUARTER_GROUPS.map((group) => (
          <section key={group.id} className="lm-spine__group">
            <h3 className="lm-spine__qhead">
              {group.id}
              <span>
                {MONTH_SHORT[group.months[0]! - 1]} –{" "}
                {MONTH_SHORT[group.months[2]! - 1]}
              </span>
            </h3>
            {group.months.map((month) => {
              const count = daysInMonth(year.year, month);
              const monthName = MONTH_NAMES[month - 1] ?? "Month";
              return (
                <div key={month} className="lm-spine__row">
                  <button
                    type="button"
                    className="lm-spine__month"
                    title={`Open ${monthName} sheet`}
                    onClick={() => onSelectMonth(month)}
                  >
                    {MONTH_SHORT[month - 1] ?? monthName}
                  </button>
                  <div
                    className="lm-spine__days"
                    role="group"
                    aria-label={`${monthName} ${year.year} days`}
                  >
                    {Array.from({ length: 31 }, (_, index) => {
                      const day = index + 1;
                      if (day > count) {
                        return (
                          <span
                            key={`blank-${month}-${day}`}
                            className="lm-spine__blank"
                            aria-hidden="true"
                          />
                        );
                      }
                      const date = isoForDate(year.year, month, day);
                      const events = byDate.get(date) ?? [];
                      const extOnDay = externalEventsOnDate(
                        visibleExternal,
                        date,
                      );
                      const totalEvents = events.length + extOnDay.length;
                      const weekend = weekdayOf(date) >= 5;
                      const isToday = date === today;
                      const isSelected = date === selectedDate;
                      const mark =
                        events.length > 0
                          ? eventMarkColor(events[0]!.domainSlug, domains)
                          : extOnDay.length > 0
                            ? `var(--map-${extOnDay[0]!.color})`
                            : null;
                      const className = [
                        "lm-spine__day",
                        weekend ? "is-weekend" : "",
                        totalEvents > 0 ? "is-event" : "",
                        isToday ? "is-today" : "",
                        isSelected ? "is-selected" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <button
                          key={date}
                          type="button"
                          className={className}
                          data-date={date}
                          aria-label={`${monthName} ${day}${
                            isToday ? ", today" : ""
                          }${
                            totalEvents > 0
                              ? `, ${totalEvents} event${
                                  totalEvents === 1 ? "" : "s"
                                }`
                              : ""
                          }`}
                          aria-pressed={isSelected}
                          style={
                            mark
                              ? ({ "--lm-mark": mark } as CSSProperties)
                              : undefined
                          }
                          title={
                            totalEvents > 0
                              ? `${monthName} ${day}: ${[
                                  ...events.map((event) => event.title),
                                  ...extOnDay.map(
                                    (ev) => `${ev.title} (${ev.calendarName})`,
                                  ),
                                ].join(", ")}`
                              : `${monthName} ${day}`
                          }
                          onClick={() => setSelectedDate(date)}
                        >
                          <span aria-hidden="true">{day}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>

      <aside className="lm-milestones studio-panel" aria-label="Milestones">
        <div className="lm-milestones__head studio-panel__head">
          <h2>Milestones</h2>
          <span className="lm-milestones__target">
            {formatLongDate(selectedDate)}
          </span>
        </div>

        {!readOnly && (
          <form
            className="lm-quick lm-milestones__quick"
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuick();
            }}
          >
            <input
              className="lm-input lm-quick__input"
              value={title}
              placeholder={`+ Add event on ${formatShortDate(selectedDate)}…`}
              aria-label={`Add event on ${selectedDate}`}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </form>
        )}

        {visible.length === 0 && visibleExternal.length === 0 ? (
          <p className="lm-peek__empty">No events this year.</p>
        ) : (
          <ul className="lm-milestones__list">
            {visible.map((event) => {
              const open = !readOnly && expandedId === event.id;
              const area = eventAreaName(event.domainSlug, domains);
              const goal = eventGoalName(event.goalId, goals);
              const body = (
                <>
                  <span className="lm-milestones__date">
                    {formatShortDate(event.date)}
                  </span>
                  <span
                    className="lm-dot"
                    style={{
                      background: eventMarkColor(event.domainSlug, domains),
                    }}
                    aria-hidden="true"
                  />
                  <span className="lm-milestones__title">{event.title}</span>
                  {area ? <span className="lm-chip">{area}</span> : null}
                  {goal ? (
                    <span className="lm-chip lm-chip--goal">{goal}</span>
                  ) : null}
                </>
              );
              return (
                <li
                  key={event.id}
                  className={`lm-milestone${
                    event.date === selectedDate ? " is-selected" : ""
                  }${open ? " is-open" : ""}`}
                >
                  {open ? (
                    <>
                      <div className="lm-milestones__row is-static">{body}</div>
                      <MapEventEditor
                        year={year.year}
                        event={event}
                        readOnly={readOnly}
                        goals={goals}
                        domains={domains}
                        onCommand={onCommand}
                        onClose={() => setExpandedId(null)}
                      />
                    </>
                  ) : readOnly ? (
                    <div className="lm-milestones__row is-static">{body}</div>
                  ) : (
                    <button
                      type="button"
                      className="lm-milestones__row"
                      onClick={() => setExpandedId(event.id)}
                    >
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
            {visibleExternal.map((ev) => (
              <li
                key={ev.id}
                className={`lm-milestone${
                  ev.date === selectedDate ? " is-selected" : ""
                }`}
                data-external="true"
              >
                <div
                  className="lm-milestones__row is-static"
                  title={`${ev.title} (${ev.calendarName})`}
                >
                  <span className="lm-milestones__date">
                    {formatShortDate(ev.date)}
                  </span>
                  <span
                    className="lm-dot"
                    style={{ background: `var(--map-${ev.color})` }}
                    aria-hidden="true"
                  />
                  <span className="lm-milestones__title">{ev.title}</span>
                  <span className="lm-chip">{ev.calendarName}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </section>
  );
}
