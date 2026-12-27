import type { ColorId, IsoDate } from "./map/types.ts";

export type CalendarProvider = "google" | "ics-url";

export const CALENDAR_PROVIDERS = [
  "google",
  "ics-url",
] as const satisfies readonly CalendarProvider[];

export function isCalendarProvider(value: unknown): value is CalendarProvider {
  return (
    typeof value === "string" &&
    (CALENDAR_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * One connected external calendar stored in `.lifequest/calendars.json`.
 *
 * Non-secret metadata ONLY (`LAWS/SECRETS.md`, `LAWS/CALENDARS.md`):
 * - For `google`, the OAuth access token lives in OS secure storage (`secrets.ts`).
 * - For `ics-url`, the feed URL itself may embed a private secret token, so the
 *   URL lives in OS secure storage and NEVER enters the vault.
 */
export type ExternalCalendarConfig = {
  id: string;
  provider: CalendarProvider;
  name: string;
  color: ColorId;
  /** Google Calendar ID (e.g. "primary" or calendar email); empty for ICS URLs. */
  calendarId: string;
  /** Optional live area slug so Life Map's area lens can scope synced events. */
  domainSlug: string | null;
  enabled: boolean;
  /** Read-only sync contract (v1). */
  readOnly: true;
  lastSyncedAt: string | null;
  lastError: string | null;
  eventCount: number;
  createdAt: string;
};

/**
 * One normalized external event cached in `.lifequest/calendar-cache.json`.
 *
 * Read-only projection rendered onto Life Map (year/month) and Daily Schedule
 * (timed events become immovable anchors on the clock).
 */
export type ExternalCalendarEvent = {
  id: string;
  calendarId: string;
  externalUid: string;
  title: string;
  /** Local ISO date YYYY-MM-DD. */
  date: IsoDate;
  /** Inclusive end ISO date for multi-day events. */
  endDate?: IsoDate;
  allDay: boolean;
  /** Minutes from local midnight (0..1439) for timed events. */
  startMinutes?: number;
  /** Positive duration in minutes for timed events. */
  durationMinutes?: number;
  location?: string;
  notes?: string;
  htmlLink?: string;
  /** Resolved from parent calendar config on load. */
  domainSlug: string | null;
  provider: CalendarProvider;
  calendarName: string;
  color: ColorId;
};

export type ExternalCalendarState = {
  calendars: ExternalCalendarConfig[];
  events: ExternalCalendarEvent[];
};

export type CalendarAddInput = {
  provider: CalendarProvider;
  name: string;
  color?: ColorId;
  /** Google Calendar ID (defaults to "primary" for google provider). */
  calendarId?: string;
  domainSlug?: string | null;
  /**
   * Secret credential stored ONLY in OS secure storage (`secrets.ts`):
   * - For `google`: OAuth Bearer access token
   * - For `ics-url`: full https:// ICS feed URL
   */
  secret: string;
};

export type CalendarUpdateInput = {
  name?: string;
  color?: ColorId;
  calendarId?: string;
  domainSlug?: string | null;
  enabled?: boolean;
  /** Optional replacement secret (stored in OS secure storage only). */
  secret?: string;
};

/** Return all external events covering `date` (including multi-day spans). */
export function externalEventsOnDate(
  events: readonly ExternalCalendarEvent[],
  date: IsoDate,
): ExternalCalendarEvent[] {
  return events
    .filter((ev) => ev.date <= date && date <= (ev.endDate ?? ev.date))
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      const sa = a.startMinutes ?? 0;
      const sb = b.startMinutes ?? 0;
      return sa - sb || a.title.localeCompare(b.title);
    });
}

/** Return all external events intersecting a given year and 1-indexed month. */
export function externalEventsInMonth(
  events: readonly ExternalCalendarEvent[],
  year: number,
  month: number,
): ExternalCalendarEvent[] {
  const mm = String(month).padStart(2, "0");
  const start = `${year}-${mm}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const end = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;
  return events
    .filter((ev) => ev.date <= end && (ev.endDate ?? ev.date) >= start)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startMinutes ?? 0) - (b.startMinutes ?? 0) || a.title.localeCompare(b.title));
}

/** Return all external events intersecting a given calendar year. */
export function externalEventsInYear(
  events: readonly ExternalCalendarEvent[],
  year: number,
): ExternalCalendarEvent[] {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  return events
    .filter((ev) => ev.date <= end && (ev.endDate ?? ev.date) >= start)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startMinutes ?? 0) - (b.startMinutes ?? 0) || a.title.localeCompare(b.title));
}
