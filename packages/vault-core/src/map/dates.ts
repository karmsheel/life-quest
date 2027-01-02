import { isCalendarDate, todayLocalIso as localToday } from "../calendar-date.ts";
import type { IsoDate, Weekday } from "./types.ts";

export function isIsoDate(value: string): boolean {
  return isCalendarDate(value);
}

export function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

export function compareIso(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isDateInYear(date: IsoDate, year: number): boolean {
  return isIsoDate(date) && yearOf(date) === year;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function utc(date: IsoDate): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function weekdayOf(date: IsoDate): Weekday {
  const day = utc(date).getUTCDay();
  return ((day + 6) % 7) as Weekday;
}

function toIso(dt: Date): IsoDate {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function mondayOnOrBefore(date: IsoDate): IsoDate {
  const dt = utc(date);
  const day = dt.getUTCDay();
  const back = day === 0 ? 6 : day - 1;
  dt.setUTCDate(dt.getUTCDate() - back);
  return toIso(dt);
}

export function mondaysInYear(year: number): IsoDate[] {
  const first = mondayOnOrBefore(`${year}-01-01`);
  const start = yearOf(first) === year ? first : addDays(first, 7);
  const out: IsoDate[] = [];
  let cur = start;
  while (yearOf(cur) === year) {
    out.push(cur);
    cur = addDays(cur, 7);
  }
  return out;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const dt = utc(date);
  dt.setUTCDate(dt.getUTCDate() + days);
  return toIso(dt);
}

/** Whole calendar days from `from` to `to` (`to > from` is positive). */
export function diffDays(from: IsoDate, to: IsoDate): number {
  const msPerDay = 86_400_000;
  return Math.round((utc(to).getTime() - utc(from).getTime()) / msPerDay);
}

export function todayLocalIso(now = new Date()): IsoDate {
  return localToday(now);
}
