import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  externalEventsInYear,
  externalEventsOnDate,
  filterByLens,
  lensSlug,
  unlockedAreas,
  type DomainLens,
  type DomainRecord,
  type ExternalCalendarEvent,
  type Goal,
  type Result,
} from "@lifequest/vault-core/pure";
import {
  todayLocalIso,
  yearOf,
  type MapCommand,
  type MapEvent,
  type YearRecord,
} from "@lifequest/vault-core/map";
import { Button } from "@/components/ui/Button";
import { eventMarkColor } from "./eventColor";

export type CommandHandler = (
  command: MapCommand,
) => Promise<Result<unknown>>;

export const MONTH_NAMES = [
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
];

export const MONTH_SHORT = [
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

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function isoForDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatLongDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return `${WEEKDAY_SHORT[utc.getUTCDay()]}, ${day} ${MONTH_NAMES[month - 1]} ${year}`;
}

export function formatShortDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return `${day} ${MONTH_SHORT[month - 1]}`;
}

/** An event is assigned to an area: unlocked areas only, the base hidden. */
export function domainPickerOptions(
  domains: DomainRecord[],
  current: string | null,
): { slug: string; name: string }[] {
  const live = unlockedAreas(domains).map((d) => ({
    slug: d.slug,
    name: d.meta.name,
  }));
  if (current && !live.some((d) => d.slug === current)) {
    const stored = domains.find((d) => d.slug === current);
    live.push({ slug: current, name: stored?.meta.name ?? current });
  }
  return live;
}

export function goalPickerOptions(
  goals: Goal[],
  currentId: string | null,
): { id: string; label: string }[] {
  const options = goals
    .filter((g) => g.status === "open")
    .map((g) => ({ id: g.id, label: g.name }));
  if (!currentId) return options;
  const found = goals.find((g) => g.id === currentId);
  if (!found) {
    options.push({ id: currentId, label: `${currentId} (missing)` });
  } else if (found.status === "done") {
    options.push({ id: found.id, label: `${found.name} (done)` });
  }
  return options;
}

export function eventAreaName(
  slug: string | null,
  domains: DomainRecord[],
): string | null {
  if (!slug) return null;
  return domains.find((d) => d.slug === slug)?.meta.name ?? slug;
}

export function eventGoalName(
  id: string | null,
  goals: Goal[],
): string | null {
  if (!id) return null;
  const found = goals.find((g) => g.id === id);
  if (!found) return id;
  return found.status === "done" ? `${found.name} (done)` : found.name;
}

export function MapEventEditor({
  year,
  event,
  readOnly,
  goals,
  domains,
  onCommand,
  onClose,
}: {
  year: number;
  event: MapEvent;
  readOnly: boolean;
  goals: Goal[];
  domains: DomainRecord[];
  onCommand: CommandHandler;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(event.title);
  const [date, setDate] = useState(event.date);
  const [notes, setNotes] = useState(event.notes);
  const [domainValue, setDomainValue] = useState(event.domainSlug ?? "");
  const [goalValue, setGoalValue] = useState(event.goalId ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTitle(event.title);
    setDate(event.date);
    setNotes(event.notes);
    setDomainValue(event.domainSlug ?? "");
    setGoalValue(event.goalId ?? "");
  }, [
    event.id,
    event.title,
    event.date,
    event.notes,
    event.domainSlug,
    event.goalId,
  ]);

  const pickerDomains = domainPickerOptions(domains, event.domainSlug);
  const pickerGoals = goalPickerOptions(goals, event.goalId);

  async function save() {
    if (readOnly || busy) return;
    const trimmed = title.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const result = await onCommand({
        type: "updateEvent",
        year,
        id: event.id,
        title: trimmed,
        date,
        notes,
        domainSlug: domainValue === "" ? null : domainValue,
        goalId: goalValue === "" ? null : goalValue,
      });
      if (result.ok) onClose();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (readOnly || busy) return;
    setBusy(true);
    try {
      const result = await onCommand({
        type: "deleteEvent",
        year,
        id: event.id,
      });
      if (result.ok) onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="lm-editor"
      aria-label={`Edit ${event.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="lm-field lm-field--wide">
        <span>Title</span>
        <input
          className="lm-input"
          autoFocus
          value={title}
          disabled={readOnly}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="lm-field">
        <span>Date</span>
        <input
          className="lm-input"
          type="date"
          value={date}
          disabled={readOnly}
          min={`${year}-01-01`}
          max={`${year}-12-31`}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <label className="lm-field">
        <span>Area</span>
        <select
          className="lm-select"
          value={domainValue}
          disabled={readOnly}
          onChange={(e) => setDomainValue(e.target.value)}
        >
          <option value="">Unassigned</option>
          {pickerDomains.map((d) => (
            <option key={d.slug} value={d.slug}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="lm-field">
        <span>Goal</span>
        <select
          className="lm-select"
          value={goalValue}
          disabled={readOnly}
          onChange={(e) => setGoalValue(e.target.value)}
        >
          <option value="">None</option>
          {pickerGoals.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </label>
      <label className="lm-field lm-field--wide">
        <span>Notes</span>
        <textarea
          className="lm-textarea"
          value={notes}
          disabled={readOnly}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <div className="lm-editor__actions">
        {!readOnly && (
          <Button
            type="submit"
            variant="primary"
            className="lm-btn-sm"
            disabled={busy || !title.trim()}
          >
            Save
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="lm-btn-sm"
          onClick={onClose}
        >
          {readOnly ? "Close" : "Cancel"}
        </Button>
        {!readOnly && (
          <Button
            type="button"
            destructive
            className="lm-btn-sm lm-editor__delete"
            disabled={busy}
            onClick={() => void remove()}
          >
            Delete
          </Button>
        )}
      </div>
    </form>
  );
}

function EventCardBody({
  event,
  domains,
  goals,
}: {
  event: MapEvent;
  domains: DomainRecord[];
  goals: Goal[];
}) {
  const area = eventAreaName(event.domainSlug, domains);
  const goal = eventGoalName(event.goalId, goals);
  const notes = event.notes.trim();
  return (
    <>
      <span className="lm-event-card__row">
        <span
          className="lm-dot"
          style={{ background: eventMarkColor(event.domainSlug, domains) }}
          aria-hidden="true"
        />
        <span className="lm-event-card__title">{event.title}</span>
      </span>
      {area || goal ? (
        <span className="lm-event-card__chips">
          {area ? <span className="lm-chip">{area}</span> : null}
          {goal ? <span className="lm-chip lm-chip--goal">{goal}</span> : null}
        </span>
      ) : null}
      {notes ? <span className="lm-event-card__notes">{notes}</span> : null}
    </>
  );
}

type Props = {
  year: YearRecord;
  readOnly: boolean;
  onCommand: CommandHandler;
  onSelectMonth: (month: number) => void;
  goals: Goal[];
  domains: DomainRecord[];
  lens: DomainLens;
  selectedDate: string;
  onSelectDate: (date: string) => void;
  addRequest: number;
  externalEvents?: ExternalCalendarEvent[];
};

/** HH:MM (or All day) for a synced external event, in the panel's own words. */
function externalTimeLabel(ev: ExternalCalendarEvent): string {
  if (ev.allDay || ev.startMinutes === undefined) return "All day";
  const hh = String(Math.floor(ev.startMinutes / 60) % 24).padStart(2, "0");
  const mm = String(ev.startMinutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function EventPanel({
  year,
  readOnly,
  onCommand,
  onSelectMonth,
  goals,
  domains,
  lens,
  selectedDate,
  onSelectDate,
  addRequest,
  externalEvents = [],
}: Props) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [domainValue, setDomainValue] = useState(lensSlug(lens) ?? "");
  const [goalValue, setGoalValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const defaultArea = lensSlug(lens) ?? "";
  useEffect(() => {
    setDomainValue(defaultArea);
  }, [defaultArea, year.year]);

  useEffect(() => {
    if (addRequest > 0 && !readOnly) {
      setMoreOpen(false);
      inputRef.current?.focus();
    }
  }, [addRequest, readOnly]);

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

  const dayEvents = useMemo(
    () => visible.filter((event) => event.date === selectedDate),
    [visible, selectedDate],
  );

  const extInYear = useMemo(
    () =>
      filterByLens(externalEventsInYear(externalEvents, year.year), lens),
    [externalEvents, year.year, lens],
  );
  const dayExternal = useMemo(
    () => externalEventsOnDate(extInYear, selectedDate),
    [extInYear, selectedDate],
  );

  const today = todayLocalIso();
  const isCurrentYear = year.year === yearOf(today);
  const upcoming = useMemo(
    () =>
      visible.filter(
        (event) =>
          event.date !== selectedDate &&
          (!isCurrentYear || event.date >= today),
      ),
    [visible, selectedDate, isCurrentYear, today],
  );
  const showingAllYear = isCurrentYear && upcoming.length === 0 && visible.length > 0;
  const agenda = useMemo(
    () =>
      showingAllYear
        ? visible.filter((event) => event.date !== selectedDate)
        : upcoming,
    [showingAllYear, visible, selectedDate, upcoming],
  );

  const selectedMonth = Number(selectedDate.slice(5, 7));
  const monthName = MONTH_NAMES[selectedMonth - 1] ?? "January";
  const quickDomains = domainPickerOptions(domains, domainValue || null);
  const quickGoals = goalPickerOptions(goals, null);

  async function submitQuick() {
    const trimmed = title.trim();
    if (!trimmed || readOnly || busy) return;
    setBusy(true);
    try {
      const area = moreOpen ? domainValue : defaultArea;
      const result = await onCommand({
        type: "createEvent",
        year: year.year,
        title: trimmed,
        date: selectedDate,
        notes: moreOpen ? notes : "",
        domainSlug: area === "" ? null : area,
        goalId: moreOpen && goalValue !== "" ? goalValue : null,
      });
      if (result.ok) {
        setTitle("");
        setNotes("");
        setGoalValue("");
        setMoreOpen(false);
        setDomainValue(defaultArea);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="lm-peek studio-panel" aria-label="Selected day">
      <div className="lm-peek__head">
        <h2 className="lm-peek__date">{formatLongDate(selectedDate)}</h2>
        <Button
          variant="ghost"
          className="lm-btn-sm"
          onClick={() => onSelectMonth(selectedMonth)}
        >
          Open {monthName} →
        </Button>
      </div>

      {!readOnly && (
        <form
          className="lm-quick"
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuick();
          }}
        >
          <div className="lm-quick__row">
            <input
              ref={inputRef}
              className="lm-input lm-quick__input"
              value={title}
              placeholder={`+ Add event on ${selectedDate}…`}
              aria-label={`Add event on ${selectedDate}`}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              className={`lm-icon-btn lm-quick__toggle${moreOpen ? " is-open" : ""}`}
              aria-expanded={moreOpen}
              aria-label="Event options"
              title="Area, goal and notes"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </Button>
          </div>
          {moreOpen && (
            <div className="lm-quick__more">
              <label className="lm-field">
                <span>Area</span>
                <select
                  className="lm-select"
                  value={domainValue}
                  onChange={(e) => setDomainValue(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {quickDomains.map((d) => (
                    <option key={d.slug} value={d.slug}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="lm-field">
                <span>Goal</span>
                <select
                  className="lm-select"
                  value={goalValue}
                  onChange={(e) => setGoalValue(e.target.value)}
                >
                  <option value="">None</option>
                  {quickGoals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="lm-field lm-field--wide">
                <span>Notes</span>
                <textarea
                  className="lm-textarea"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
            </div>
          )}
        </form>
      )}

      <div className="lm-peek__day">
        {dayEvents.length === 0 && dayExternal.length === 0 ? (
          <p className="lm-peek__empty">No events on this day.</p>
        ) : (
          <div className="lm-peek__events">
            {dayEvents.map((event) => {
              if (!readOnly && expandedId === event.id) {
                return (
                  <div key={event.id} className="lm-event-card is-open">
                    <div className="lm-event-card__body">
                      <EventCardBody
                        event={event}
                        domains={domains}
                        goals={goals}
                      />
                    </div>
                    <MapEventEditor
                      year={year.year}
                      event={event}
                      readOnly={readOnly}
                      goals={goals}
                      domains={domains}
                      onCommand={onCommand}
                      onClose={() => setExpandedId(null)}
                    />
                  </div>
                );
              }
              if (readOnly) {
                return (
                  <div
                    key={event.id}
                    className="lm-event-card is-static"
                  >
                    <EventCardBody
                      event={event}
                      domains={domains}
                      goals={goals}
                    />
                  </div>
                );
              }
              return (
                <button
                  key={event.id}
                  type="button"
                  className="lm-event-card"
                  onClick={() => setExpandedId(event.id)}
                >
                  <EventCardBody event={event} domains={domains} goals={goals} />
                </button>
              );
            })}
            {dayExternal.map((ev) => (
              <div
                key={ev.id}
                className="lm-event-card is-static"
                data-external="true"
                title={`${ev.title} (${ev.calendarName})`}
              >
                <span className="lm-event-card__row">
                  <span
                    className="lm-dot"
                    style={{ background: `var(--map-${ev.color})` }}
                    aria-hidden="true"
                  />
                  <span className="lm-event-card__title">{ev.title}</span>
                </span>
                <span className="lm-event-card__chips">
                  <span className="lm-chip">{ev.calendarName}</span>
                  <span className="lm-chip">{externalTimeLabel(ev)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <section
        className="lm-agenda"
        aria-label={
          showingAllYear
            ? `Events in ${year.year}`
            : isCurrentYear
              ? "Upcoming events"
              : "Rest of year"
        }
      >
        <h3 className="lm-agenda__head">
          {showingAllYear
            ? `Events in ${year.year}`
            : isCurrentYear
              ? "Upcoming"
              : "Rest of year"}
        </h3>
        {agenda.length === 0 ? (
          <p className="lm-peek__empty">
            {isCurrentYear
              ? "No upcoming events."
              : "No other events this year."}
          </p>
        ) : (
          <ul className="lm-agenda__list">
            {agenda.map((event) => (
              <li key={event.id}>
                <button
                  type="button"
                  className="lm-agenda__row"
                  onClick={() => {
                    onSelectDate(event.date);
                    if (!readOnly) setExpandedId(event.id);
                  }}
                >
                  <span className="lm-agenda__date">
                    {formatShortDate(event.date)}
                  </span>
                  <span
                    className="lm-dot"
                    style={{
                      background: eventMarkColor(event.domainSlug, domains),
                    }}
                    aria-hidden="true"
                  />
                  <span className="lm-agenda__title">{event.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {extInYear.length > 0 ? (
        <div className="event-panel__synced" data-testid="lifemap-synced-events">
          <h3 className="event-panel__synced-title">
            Synced Calendar Events ({extInYear.length})
          </h3>
          <ul className="event-panel__synced-list">
            {extInYear.slice(0, 40).map((ev) => (
              <li key={ev.id} className="event-panel__synced-row">
                <span
                  className="event-mark event-mark--external"
                  style={{ background: `var(--map-${ev.color})` }}
                  aria-hidden
                />
                <div className="event-panel__synced-body">
                  <span className="event-panel__synced-name">{ev.title}</span>
                  <span className="event-panel__synced-meta muted">
                    {ev.date}
                    {ev.endDate ? `–${ev.endDate}` : ""}
                    {!ev.allDay && ev.startMinutes !== undefined
                      ? ` · ${String(Math.floor(ev.startMinutes / 60)).padStart(2, "0")}:${String(ev.startMinutes % 60).padStart(2, "0")}`
                      : " · All day"}
                    {" · "}
                    {ev.calendarName}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}
