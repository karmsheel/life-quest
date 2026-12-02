/**
 * The words a journal page prints around a date.
 *
 * Both surfaces that write a day need the same two facts — the day spelled out
 * ("6 November 2026") and its weekday ("Thursday") — and they must spell them
 * the same way, because the focus sheet and the page it was opened over are two
 * views of one note. The sheet is the only surface without a page's own
 * formatters beside it, so the weekday lives here rather than in either.
 */
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** The weekday of a local ISO date, or null when the string is not a date. */
export function weekdayOf(date: string): string | null {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return WEEKDAYS[parsed.getDay()] ?? null;
}
