import type { ColorId, IsoDate } from "./map/types.ts";
import type {
  CalendarProvider,
  ExternalCalendarEvent,
} from "./calendar-types.ts";

export type CalendarParseMeta = {
  calendarId: string;
  calendarName: string;
  provider: CalendarProvider;
  color: ColorId;
  domainSlug: string | null;
};

const MAX_OCCURRENCES_PER_EVENT = 400;

/**
 * Ceiling on events produced by one feed parse, across every VEVENT / item.
 * A feed is untrusted input: without this a 4 MB ICS of daily RRULEs expands
 * to millions of events and exhausts the main process.
 */
export const MAX_CALENDAR_EVENTS = 20_000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalIso(d: Date): IsoDate {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseIsoParts(iso: IsoDate): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y!, m!, d!];
}

function addDaysIso(iso: IsoDate, days: number): IsoDate {
  const [y, m, d] = parseIsoParts(iso);
  const dt = new Date(y, m - 1, d + days);
  return toLocalIso(dt);
}

function daysBetweenIso(a: IsoDate, b: IsoDate): number {
  const [ay, am, ad] = parseIsoParts(a);
  const [by, bm, bd] = parseIsoParts(b);
  const ta = Date.UTC(ay, am - 1, ad);
  const tb = Date.UTC(by, bm - 1, bd);
  return Math.round((tb - ta) / 86_400_000);
}

function unescapeIcsText(raw: string): string {
  return raw
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .trim();
}

/**
 * Parse an ICS DTSTART/DTEND value.
 * - `YYYYMMDD` (or `VALUE=DATE`) -> allDay
 * - `YYYYMMDDTHHMMSSZ` -> UTC instant converted to local date & minutes
 * - `YYYYMMDDTHHMMSS` (with or without TZID) -> local wall-clock date & minutes
 */
function parseIcsDateTime(
  value: string,
  params: string,
): { date: IsoDate; allDay: boolean; minutes: number; epochMs: number } | null {
  const v = value.trim();
  const isDateParam = /VALUE=DATE\b/i.test(params) && !/VALUE=DATE-TIME/i.test(params);

  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (dateOnly || isDateParam) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    const dt = new Date(y, mo - 1, d, 0, 0, 0);
    return { date: iso, allDay: true, minutes: 0, epochMs: dt.getTime() };
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!dtMatch) return null;
  const y = Number(dtMatch[1]);
  const mo = Number(dtMatch[2]);
  const d = Number(dtMatch[3]);
  const hh = Number(dtMatch[4]);
  const mm = Number(dtMatch[5]);
  const ss = Number(dtMatch[6]);
  const isUtc = dtMatch[7] === "Z";

  if (isUtc) {
    const dt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
    return {
      date: toLocalIso(dt),
      allDay: false,
      minutes: dt.getHours() * 60 + dt.getMinutes(),
      epochMs: dt.getTime(),
    };
  }
  const dt = new Date(y, mo - 1, d, hh, mm, ss);
  return {
    date: `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}`,
    allDay: false,
    minutes: hh * 60 + mm,
    epochMs: dt.getTime(),
  };
}

function parseIcsDurationMinutes(raw: string): number | null {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim(),
  );
  if (!m) return null;
  const weeks = Number(m[1] ?? 0);
  const days = Number(m[2] ?? 0);
  const hours = Number(m[3] ?? 0);
  const mins = Number(m[4] ?? 0);
  const secs = Number(m[5] ?? 0);
  const total = ((weeks * 7 + days) * 24 + hours) * 60 + mins + Math.round(secs / 60);
  return total > 0 ? total : null;
}

const ICS_WEEKDAYS: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function expandRruleDates(
  startDate: IsoDate,
  rruleRaw: string,
  windowStart: IsoDate,
  windowEnd: IsoDate,
): IsoDate[] {
  const parts: Record<string, string> = {};
  for (const token of rruleRaw.split(";")) {
    const [k, v] = token.split("=");
    if (k && v) parts[k.toUpperCase()] = v.toUpperCase();
  }
  const freq = parts.FREQ;
  if (!freq) return [startDate];

  const interval = Math.max(1, Number.parseInt(parts.INTERVAL ?? "1", 10) || 1);
  const count = parts.COUNT ? Math.max(1, Number.parseInt(parts.COUNT, 10) || 1) : null;
  let untilIso: IsoDate | null = null;
  if (parts.UNTIL) {
    const parsed = parseIcsDateTime(parts.UNTIL, "");
    if (parsed) untilIso = parsed.date;
  }
  const effectiveEnd = untilIso && untilIso < windowEnd ? untilIso : windowEnd;
  const byDaySet = parts.BYDAY
    ? new Set(
        parts.BYDAY.split(",")
          .map((s) => ICS_WEEKDAYS[s.slice(-2)])
          .filter((n): n is number => n !== undefined),
      )
    : null;

  const out: IsoDate[] = [];
  let generated = 0;
  const [sy, sm, sd] = parseIsoParts(startDate);

  if (freq === "DAILY") {
    let cur = startDate;
    while (cur <= effectiveEnd && out.length < MAX_OCCURRENCES_PER_EVENT) {
      if (count !== null && generated >= count) break;
      generated += 1;
      if (cur >= windowStart) out.push(cur);
      cur = addDaysIso(cur, interval);
    }
    return out;
  }

  if (freq === "WEEKLY") {
    const startDt = new Date(sy, sm - 1, sd);
    const startDow = startDt.getDay();
    const targetDays =
      byDaySet && byDaySet.size > 0
        ? Array.from(byDaySet).sort((a, b) => a - b)
        : [startDow];

    // Week-by-week from the Sunday of startDate's week.
    let weekSunday = addDaysIso(startDate, -startDow);
    let safety = 0;
    while (weekSunday <= effectiveEnd && out.length < MAX_OCCURRENCES_PER_EVENT && safety < 260) {
      safety += 1;
      for (const dow of targetDays) {
        const candidate = addDaysIso(weekSunday, dow);
        if (candidate < startDate) continue;
        if (candidate > effectiveEnd) break;
        if (count !== null && generated >= count) return out;
        generated += 1;
        if (candidate >= windowStart) out.push(candidate);
        if (out.length >= MAX_OCCURRENCES_PER_EVENT) return out;
      }
      weekSunday = addDaysIso(weekSunday, 7 * interval);
    }
    return out;
  }

  if (freq === "MONTHLY") {
    let offset = 0;
    while (out.length < MAX_OCCURRENCES_PER_EVENT && offset < 240) {
      const dt = new Date(sy, sm - 1 + offset, sd);
      // Skip months that overflowed (e.g. Feb 30 -> Mar 2).
      if (dt.getDate() === sd) {
        const iso = toLocalIso(dt);
        if (iso > effectiveEnd) break;
        if (count !== null && generated >= count) break;
        generated += 1;
        if (iso >= windowStart) out.push(iso);
      }
      offset += interval;
    }
    return out;
  }

  if (freq === "YEARLY") {
    let offset = 0;
    while (out.length < MAX_OCCURRENCES_PER_EVENT && offset < 30) {
      const dt = new Date(sy + offset, sm - 1, sd);
      if (dt.getMonth() === sm - 1 && dt.getDate() === sd) {
        const iso = toLocalIso(dt);
        if (iso > effectiveEnd) break;
        if (count !== null && generated >= count) break;
        generated += 1;
        if (iso >= windowStart) out.push(iso);
      }
      offset += interval;
    }
    return out;
  }

  return startDate >= windowStart && startDate <= windowEnd ? [startDate] : [];
}

/**
 * Parse an RFC 5545 iCalendar (`.ics`) feed into normalized `ExternalCalendarEvent`s.
 */
export function parseIcsEvents(
  icsText: string,
  meta: CalendarParseMeta,
  windowStart: IsoDate,
  windowEnd: IsoDate,
): ExternalCalendarEvent[] {
  // Unfold RFC 5545 continuation lines (CRLF/LF followed by single space or tab).
  const unfolded = icsText.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);

  const events: ExternalCalendarEvent[] = [];
  let inEvent = false;
  let props: Array<{ name: string; params: string; value: string }> = [];

  const flushEvent = () => {
    const get = (key: string) => props.find((p) => p.name === key);
    const status = get("STATUS")?.value.trim().toUpperCase();
    if (status === "CANCELLED") return;

    const dtStartProp = get("DTSTART");
    if (!dtStartProp) return;
    const start = parseIcsDateTime(dtStartProp.value, dtStartProp.params);
    if (!start) return;

    const dtEndProp = get("DTEND");
    const end = dtEndProp ? parseIcsDateTime(dtEndProp.value, dtEndProp.params) : null;
    const durProp = get("DURATION");
    const durationOverride = durProp ? parseIcsDurationMinutes(durProp.value) : null;

    const uid = get("UID")?.value.trim() || `ics-${start.date}-${events.length}`;
    const summary = unescapeIcsText(get("SUMMARY")?.value ?? "") || "(Untitled event)";
    const location = unescapeIcsText(get("LOCATION")?.value ?? "");
    const notes = unescapeIcsText(get("DESCRIPTION")?.value ?? "");
    const htmlLink = get("URL")?.value.trim() || undefined;
    const rrule = get("RRULE")?.value.trim() || null;

    const exdates = new Set<IsoDate>();
    for (const p of props) {
      if (p.name !== "EXDATE") continue;
      for (const part of p.value.split(",")) {
        const parsed = parseIcsDateTime(part, p.params);
        if (parsed) exdates.add(parsed.date);
      }
    }

    let spanDays = 0;
    let durationMinutes: number | undefined;

    if (start.allDay) {
      if (end) {
        // RFC 5545 DTEND for DATE values is exclusive.
        const rawDays = daysBetweenIso(start.date, end.date);
        spanDays = Math.max(0, rawDays - 1);
      }
    } else {
      if (end && end.epochMs > start.epochMs) {
        durationMinutes = Math.max(1, Math.round((end.epochMs - start.epochMs) / 60_000));
      } else if (durationOverride) {
        durationMinutes = durationOverride;
      } else {
        durationMinutes = 30;
      }
    }

    const dates = rrule
      ? expandRruleDates(start.date, rrule, windowStart, windowEnd)
      : [start.date];

    for (const occDate of dates) {
      if (events.length >= MAX_CALENDAR_EVENTS) return;
      if (exdates.has(occDate)) continue;
      const endDate = spanDays > 0 ? addDaysIso(occDate, spanDays) : undefined;
      if ((endDate ?? occDate) < windowStart || occDate > windowEnd) continue;

      events.push({
        id: `${meta.calendarId}:${uid}:${occDate}`,
        calendarId: meta.calendarId,
        externalUid: uid,
        title: summary,
        date: occDate,
        ...(endDate ? { endDate } : {}),
        allDay: start.allDay,
        ...(!start.allDay
          ? { startMinutes: start.minutes, durationMinutes: durationMinutes ?? 30 }
          : {}),
        ...(location ? { location } : {}),
        ...(notes ? { notes } : {}),
        ...(htmlLink && /^https?:\/\//i.test(htmlLink) ? { htmlLink } : {}),
        domainSlug: meta.domainSlug,
        provider: meta.provider,
        calendarName: meta.calendarName,
        color: meta.color,
      });
    }
  };

  for (const rawLine of lines) {
    if (events.length >= MAX_CALENDAR_EVENTS) break;
    const line = rawLine.trim();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      inEvent = true;
      props = [];
      continue;
    }
    if (upper === "END:VEVENT") {
      if (inEvent) flushEvent();
      inEvent = false;
      props = [];
      continue;
    }
    if (!inEvent) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const semi = head.indexOf(";");
    const name = (semi >= 0 ? head.slice(0, semi) : head).trim().toUpperCase();
    const params = semi >= 0 ? head.slice(semi + 1) : "";
    props.push({ name, params, value });
  }

  return events;
}

/**
 * Parse Google Calendar v3 `events.list` JSON payload (`singleEvents=true`).
 */
export function parseGoogleCalendarEvents(
  payload: unknown,
  meta: CalendarParseMeta,
): ExternalCalendarEvent[] {
  if (!payload || typeof payload !== "object") return [];
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];

  const events: ExternalCalendarEvent[] = [];
  for (const raw of items) {
    if (events.length >= MAX_CALENDAR_EVENTS) break;
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (item.status === "cancelled") continue;

    const uid = typeof item.id === "string" && item.id.trim() ? item.id.trim() : null;
    if (!uid) continue;

    const startObj = item.start as Record<string, unknown> | undefined;
    const endObj = item.end as Record<string, unknown> | undefined;
    if (!startObj || typeof startObj !== "object") continue;

    const title =
      typeof item.summary === "string" && item.summary.trim()
        ? item.summary.trim()
        : "(Untitled event)";
    const location =
      typeof item.location === "string" && item.location.trim()
        ? item.location.trim()
        : undefined;
    const notes =
      typeof item.description === "string" && item.description.trim()
        ? item.description.trim()
        : undefined;
    const htmlLink =
      typeof item.htmlLink === "string" && /^https?:\/\//i.test(item.htmlLink.trim())
        ? item.htmlLink.trim()
        : undefined;

    if (typeof startObj.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(startObj.date)) {
      const startDate = startObj.date;
      let endDate: IsoDate | undefined;
      if (typeof endObj?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(endObj.date)) {
        const span = daysBetweenIso(startDate, endObj.date) - 1;
        if (span > 0) endDate = addDaysIso(startDate, span);
      }
      events.push({
        id: `${meta.calendarId}:${uid}:${startDate}`,
        calendarId: meta.calendarId,
        externalUid: uid,
        title,
        date: startDate,
        ...(endDate ? { endDate } : {}),
        allDay: true,
        ...(location ? { location } : {}),
        ...(notes ? { notes } : {}),
        ...(htmlLink ? { htmlLink } : {}),
        domainSlug: meta.domainSlug,
        provider: meta.provider,
        calendarName: meta.calendarName,
        color: meta.color,
      });
      continue;
    }

    if (typeof startObj.dateTime === "string") {
      const startDt = new Date(startObj.dateTime);
      if (Number.isNaN(startDt.getTime())) continue;
      const endDt =
        typeof endObj?.dateTime === "string" ? new Date(endObj.dateTime) : null;
      const startDate = toLocalIso(startDt);
      const startMinutes = startDt.getHours() * 60 + startDt.getMinutes();
      const durationMinutes =
        endDt && !Number.isNaN(endDt.getTime()) && endDt.getTime() > startDt.getTime()
          ? Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / 60_000))
          : 30;

      events.push({
        id: `${meta.calendarId}:${uid}:${startDate}`,
        calendarId: meta.calendarId,
        externalUid: uid,
        title,
        date: startDate,
        allDay: false,
        startMinutes,
        durationMinutes,
        ...(location ? { location } : {}),
        ...(notes ? { notes } : {}),
        ...(htmlLink ? { htmlLink } : {}),
        domainSlug: meta.domainSlug,
        provider: meta.provider,
        calendarName: meta.calendarName,
        color: meta.color,
      });
    }
  }

  return events;
}
