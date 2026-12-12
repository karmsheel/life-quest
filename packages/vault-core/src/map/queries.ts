import { addDays, compareIso, daysInMonth } from "./dates.ts";
import type { IsoDate, MapEvent, StoreState, YearRecord } from "./types.ts";

export function eventsInMonth(year: YearRecord, month: number): MapEvent[] {
  const prefix = `${year.year}-${String(month).padStart(2, "0")}-`;
  return year.events.filter((e) => e.date.startsWith(prefix));
}

export function eventsOnDate(year: YearRecord, date: IsoDate): MapEvent[] {
  return year.events.filter((e) => e.date === date);
}

/**
 * How far ahead the dashboard's "what is coming" reading looks, in days.
 *
 * ONE constant for the whole horizon: the deadline surface draws open goal
 * deadlines inside this window and Life Map events inside the same window, so the
 * two halves of one card cannot drift into two different weeks. Today counts as
 * inside it, and the window is inclusive of `today + N` — fourteen days of
 * "soon" is not what an operator means by this week.
 */
export const UPCOMING_EVENTS_WINDOW_DAYS = 7;

/** An event the horizon covers, with how far away it is. */
export type UpcomingEvent = {
  event: MapEvent;
  /** Calendar days from `today`: 0 is today, 1 tomorrow, never negative here. */
  daysAway: number;
};

/**
 * The Life Map events falling between today and `windowDays` from today.
 *
 * The Life Map is not a database: its events live on the year records inside
 * `.lifequest/map.json`, one `events[]` per year, which is why a saved view can
 * never reach them. The rule is here, in the pure readers beside `eventsInMonth`,
 * so the horizon and the past-date exclusion are decided once and can be read
 * outside the renderer.
 *
 * A past-dated event is excluded even when it falls inside the window's
 * arithmetic: "what is coming" is a forward reading, and an event that has already
 * happened is the map's history, not the dashboard's next week. Today is included
 * — the day is not over. No write path: this reads a map the app already loaded.
 */
export function upcomingEvents(
  state: Pick<StoreState, "years">,
  today: IsoDate,
  windowDays: number = UPCOMING_EVENTS_WINDOW_DAYS,
): UpcomingEvent[] {
  const last = addDays(today, windowDays);
  const out: UpcomingEvent[] = [];
  for (const year of state.years) {
    for (const event of year.events) {
      if (compareIso(event.date, today) < 0) continue;
      if (compareIso(event.date, last) > 0) continue;
      out.push({ event, daysAway: daysBetween(today, event.date) });
    }
  }
  return out.sort(
    (a, b) =>
      compareIso(a.event.date, b.event.date) || a.event.title.localeCompare(b.event.title),
  );
}

/**
 * Calendar days from one local date to another, in UTC date arithmetic so a
 * daylight-saving change inside the span cannot turn 1 day into 0.999.
 */
function daysBetween(from: IsoDate, to: IsoDate): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

export function dashboardDays(
  year: YearRecord,
  month: number,
): { day: number; events: MapEvent[] }[] {
  const n = daysInMonth(year.year, month);
  const out: { day: number; events: MapEvent[] }[] = [];
  for (let day = 1; day <= n; day++) {
    const date = `${year.year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    out.push({ day, events: eventsOnDate(year, date) });
  }
  return out;
}
