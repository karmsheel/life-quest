import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { liveAreaSlugs, requireLiveArea } from "./area-fence.ts";
import { atomicWriteFile } from "./atomic-write.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { appendLog } from "./log.ts";
import { COLOR_IDS } from "./map/palette.ts";
import type { ColorId } from "./map/types.ts";
import { vaultPaths } from "./paths.ts";
import { USER_ACTOR, type Result } from "./types.ts";
import {
  isCalendarProvider,
  type CalendarProvider,
  type ExternalCalendarConfig,
  type ExternalCalendarEvent,
  type ExternalCalendarState,
} from "./calendar-types.ts";

type CalendarsFile = {
  calendars: ExternalCalendarConfig[];
};

type CalendarCacheFile = {
  /** Keyed by calendar connection id. */
  byCalendar: Record<string, ExternalCalendarEvent[]>;
};

const VALID_COLORS = new Set<string>(COLOR_IDS);

function withCalendarLock<T>(rootPath: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(`${fileLockKey(rootPath)}\u0000calendars`, fn);
}

function normalizeColor(raw: unknown): ColorId {
  return typeof raw === "string" && VALID_COLORS.has(raw) ? (raw as ColorId) : "blue";
}

function normalizeConfig(raw: unknown): ExternalCalendarConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id.trim()) return null;
  if (!isCalendarProvider(r.provider)) return null;
  if (typeof r.name !== "string" || !r.name.trim()) return null;
  return {
    id: r.id.trim(),
    provider: r.provider,
    name: r.name.trim(),
    color: normalizeColor(r.color),
    calendarId: typeof r.calendarId === "string" ? r.calendarId.trim() : "",
    domainSlug: typeof r.domainSlug === "string" && r.domainSlug.trim() ? r.domainSlug.trim() : null,
    enabled: r.enabled !== false,
    readOnly: true,
    lastSyncedAt: typeof r.lastSyncedAt === "string" ? r.lastSyncedAt : null,
    lastError: typeof r.lastError === "string" ? r.lastError : null,
    eventCount: typeof r.eventCount === "number" && Number.isFinite(r.eventCount) ? r.eventCount : 0,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date(0).toISOString(),
  };
}

function normalizeCachedEvent(
  raw: unknown,
  parent: ExternalCalendarConfig,
): ExternalCalendarEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.id !== "string" || !e.id) return null;
  if (typeof e.title !== "string" || !e.title) return null;
  if (typeof e.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return null;
  const allDay = e.allDay === true;
  return {
    id: e.id,
    calendarId: parent.id,
    externalUid: typeof e.externalUid === "string" ? e.externalUid : e.id,
    title: e.title,
    date: e.date,
    ...(typeof e.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.endDate)
      ? { endDate: e.endDate }
      : {}),
    allDay,
    ...(!allDay && typeof e.startMinutes === "number" && Number.isInteger(e.startMinutes)
      ? {
          startMinutes: Math.max(0, Math.min(1439, e.startMinutes)),
          durationMinutes:
            typeof e.durationMinutes === "number" && Number.isInteger(e.durationMinutes) && e.durationMinutes >= 1
              ? e.durationMinutes
              : 30,
        }
      : {}),
    ...(typeof e.location === "string" && e.location ? { location: e.location } : {}),
    ...(typeof e.notes === "string" && e.notes ? { notes: e.notes } : {}),
    ...(typeof e.htmlLink === "string" && /^https?:\/\//i.test(e.htmlLink)
      ? { htmlLink: e.htmlLink }
      : {}),
    domainSlug: parent.domainSlug,
    provider: parent.provider,
    calendarName: parent.name,
    color: parent.color,
  };
}

async function readCalendarsFile(rootPath: string): Promise<CalendarsFile> {
  try {
    const raw = await fs.readFile(vaultPaths(rootPath).calendarsJson, "utf8");
    const parsed = JSON.parse(raw) as Partial<CalendarsFile>;
    const calendars = Array.isArray(parsed.calendars)
      ? parsed.calendars
          .map(normalizeConfig)
          .filter((c): c is ExternalCalendarConfig => c !== null)
      : [];
    return { calendars };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { calendars: [] };
    throw e;
  }
}

async function writeCalendarsFile(rootPath: string, data: CalendarsFile): Promise<void> {
  const paths = vaultPaths(rootPath);
  await fs.mkdir(paths.lifequestDir, { recursive: true });
  await atomicWriteFile(paths.calendarsJson, `${JSON.stringify(data, null, 2)}\n`);
}

async function readCacheFile(rootPath: string): Promise<CalendarCacheFile> {
  try {
    const raw = await fs.readFile(vaultPaths(rootPath).calendarCacheJson, "utf8");
    const parsed = JSON.parse(raw) as Partial<CalendarCacheFile>;
    const byCalendar =
      parsed.byCalendar && typeof parsed.byCalendar === "object" && !Array.isArray(parsed.byCalendar)
        ? (parsed.byCalendar as Record<string, ExternalCalendarEvent[]>)
        : {};
    return { byCalendar };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { byCalendar: {} };
    throw e;
  }
}

async function writeCacheFile(rootPath: string, data: CalendarCacheFile): Promise<void> {
  const paths = vaultPaths(rootPath);
  await fs.mkdir(paths.lifequestDir, { recursive: true });
  await atomicWriteFile(paths.calendarCacheJson, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Whether a calendar bound to `domainSlug` is in view. A calendar filed to an
 * area is hidden — config and cached events alike — once that area is locked or
 * archived, or no longer exists; a vault-wide calendar (null) is always in view.
 */
function calendarInView(live: ReadonlySet<string>, domainSlug: string | null): boolean {
  return domainSlug === null || live.has(domainSlug);
}

function buildState(
  file: CalendarsFile,
  cache: CalendarCacheFile,
  live: ReadonlySet<string>,
): ExternalCalendarState {
  const calendars = file.calendars.filter((cal) => calendarInView(live, cal.domainSlug));
  const events: ExternalCalendarEvent[] = [];
  for (const cal of calendars) {
    if (!cal.enabled) continue;
    const rawList = cache.byCalendar[cal.id];
    if (!Array.isArray(rawList)) continue;
    for (const raw of rawList) {
      const normalized = normalizeCachedEvent(raw, cal);
      if (normalized) events.push(normalized);
    }
  }
  return { calendars, events };
}

export async function loadCalendarState(
  rootPath: string,
): Promise<Result<ExternalCalendarState>> {
  try {
    const [file, cache, live] = await Promise.all([
      readCalendarsFile(rootPath),
      readCacheFile(rootPath),
      liveAreaSlugs(rootPath),
    ]);
    return { ok: true, value: buildState(file, cache, live) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function addCalendarConnection(
  rootPath: string,
  input: {
    provider: CalendarProvider;
    name: string;
    color?: ColorId;
    calendarId?: string;
    domainSlug?: string | null;
  },
): Promise<Result<ExternalCalendarConfig>> {
  return withCalendarLock(rootPath, async () => {
    try {
      if (!isCalendarProvider(input.provider)) {
        return { ok: false, error: `Unsupported calendar provider: ${String(input.provider)}` };
      }
      const name = input.name.trim();
      if (!name) return { ok: false, error: "Calendar name is required" };
      const domainSlug = input.domainSlug?.trim() ? input.domainSlug.trim() : null;
      if (domainSlug !== null) {
        const live = await requireLiveArea(rootPath, domainSlug);
        if (!live.ok) return { ok: false, error: live.error };
      }

      const file = await readCalendarsFile(rootPath);
      const config: ExternalCalendarConfig = {
        id: randomUUID(),
        provider: input.provider,
        name,
        color: normalizeColor(input.color),
        calendarId:
          input.provider === "google"
            ? (input.calendarId?.trim() || "primary")
            : "",
        domainSlug,
        enabled: true,
        readOnly: true,
        lastSyncedAt: null,
        lastError: null,
        eventCount: 0,
        createdAt: new Date().toISOString(),
      };
      file.calendars.push(config);
      await writeCalendarsFile(rootPath, file);
      await appendLog(rootPath, {
        domainSlug,
        type: "calendar.connected",
        summary: `Connected ${config.provider === "google" ? "Google Calendar" : "ICS calendar"} "${config.name}"`,
        payload: { id: config.id, provider: config.provider },
        actor: USER_ACTOR,
      }).catch(() => undefined);
      return { ok: true, value: config };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function updateCalendarConnection(
  rootPath: string,
  id: string,
  patch: {
    name?: string;
    color?: ColorId;
    calendarId?: string;
    domainSlug?: string | null;
    enabled?: boolean;
  },
): Promise<Result<ExternalCalendarConfig>> {
  return withCalendarLock(rootPath, async () => {
    try {
      const file = await readCalendarsFile(rootPath);
      const idx = file.calendars.findIndex((c) => c.id === id);
      if (idx < 0) return { ok: false, error: `Calendar not found: ${id}` };
      const cur = file.calendars[idx]!;
      // A calendar in a locked or archived area is hidden. Only a patch that
      // names its area (moving it to the vault or a live area) may touch it.
      if (
        patch.domainSlug === undefined &&
        !calendarInView(await liveAreaSlugs(rootPath), cur.domainSlug)
      ) {
        return { ok: false, error: `Calendar not found: ${id}` };
      }
      const next: ExternalCalendarConfig = { ...cur };

      if (patch.name !== undefined) {
        const trimmed = patch.name.trim();
        if (!trimmed) return { ok: false, error: "Calendar name is required" };
        next.name = trimmed;
      }
      if (patch.color !== undefined) next.color = normalizeColor(patch.color);
      if (patch.calendarId !== undefined && cur.provider === "google") {
        next.calendarId = patch.calendarId.trim() || "primary";
      }
      if (patch.domainSlug !== undefined) {
        const slug = patch.domainSlug?.trim() ? patch.domainSlug.trim() : null;
        if (slug !== null) {
          const live = await requireLiveArea(rootPath, slug);
          if (!live.ok) return { ok: false, error: live.error };
        }
        next.domainSlug = slug;
      }
      if (patch.enabled !== undefined) next.enabled = patch.enabled === true;

      file.calendars[idx] = next;
      await writeCalendarsFile(rootPath, file);
      return { ok: true, value: next };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function removeCalendarConnection(
  rootPath: string,
  id: string,
): Promise<Result<true>> {
  return withCalendarLock(rootPath, async () => {
    try {
      const file = await readCalendarsFile(rootPath);
      const existing = file.calendars.find((c) => c.id === id);
      if (!existing) return { ok: false, error: `Calendar not found: ${id}` };
      if (!calendarInView(await liveAreaSlugs(rootPath), existing.domainSlug)) {
        return { ok: false, error: `Calendar not found: ${id}` };
      }
      file.calendars = file.calendars.filter((c) => c.id !== id);
      await writeCalendarsFile(rootPath, file);

      const cache = await readCacheFile(rootPath);
      if (id in cache.byCalendar) {
        delete cache.byCalendar[id];
        await writeCacheFile(rootPath, cache);
      }
      await appendLog(rootPath, {
        domainSlug: existing.domainSlug,
        type: "calendar.disconnected",
        summary: `Disconnected calendar "${existing.name}"`,
        payload: { id: existing.id, provider: existing.provider },
        actor: USER_ACTOR,
      }).catch(() => undefined);
      return { ok: true, value: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export function recordCalendarSyncResult(
  rootPath: string,
  id: string,
  outcome:
    | { ok: true; events: ExternalCalendarEvent[]; syncedAt: string }
    | { ok: false; error: string; syncedAt: string },
): Promise<Result<ExternalCalendarState>> {
  return withCalendarLock(rootPath, async () => {
    try {
      const file = await readCalendarsFile(rootPath);
      const idx = file.calendars.findIndex((c) => c.id === id);
      if (idx < 0) return { ok: false, error: `Calendar not found: ${id}` };
      const cache = await readCacheFile(rootPath);
      const live = await liveAreaSlugs(rootPath);
      const cur = file.calendars[idx]!;
      if (!calendarInView(live, cur.domainSlug)) {
        return { ok: false, error: `Calendar not found: ${id}` };
      }

      if (outcome.ok) {
        cache.byCalendar[id] = outcome.events;
        file.calendars[idx] = {
          ...cur,
          lastSyncedAt: outcome.syncedAt,
          lastError: null,
          eventCount: outcome.events.length,
        };
        await writeCacheFile(rootPath, cache);
      } else {
        file.calendars[idx] = {
          ...cur,
          lastError: outcome.error,
        };
      }
      await writeCalendarsFile(rootPath, file);
      return { ok: true, value: buildState(file, cache, live) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
