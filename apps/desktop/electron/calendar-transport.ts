import {
  fetchPublicText,
  parseGoogleCalendarEvents,
  parseIcsEvents,
  type ExternalCalendarConfig,
  type ExternalCalendarEvent,
  type Result,
} from "@lifequest/vault-core";
import {
  adapterBaseUrls,
  adapterEgressAllowPrivateNetwork,
} from "./adapter-endpoints.ts";
import { secretFetch } from "./secret-transport.ts";

const FETCH_TIMEOUT_MS = 15_000;
const ICS_MAX_BYTES = 4 * 1024 * 1024;

/**
 * Strip secret-bearing path/query segments from error text before persisting
 * `lastError` into `.lifequest/calendars.json`. Private ICS URLs (Google,
 * iCloud, Fastmail) carry their auth token inside the path or query string.
 */
function sanitizeCalendarError(raw: string, secret: string): string {
  let msg = raw;
  if (secret) {
    msg = msg.split(secret).join("[redacted-calendar-url]");
  }
  return msg.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
    try {
      const u = new URL(match);
      return `${u.origin}/[redacted]`;
    } catch {
      return "[redacted-url]";
    }
  });
}

function defaultSyncWindow(todayIso: string): { start: string; end: string } {
  const year = Number(todayIso.slice(0, 4)) || new Date().getFullYear();
  return {
    start: `${year - 1}-01-01`,
    end: `${year + 2}-12-31`,
  };
}

/**
 * Pull read-only events from a connected Google Calendar or ICS URL feed.
 *
 * Security invariants (`LAWS/SECRETS.md`, `LAWS/CALENDARS.md`):
 * - Google Calendar calls go strictly through `secretFetch` (manual redirects
 *   refused, origin locked to `adapterBaseUrls().googleCalendar`, plain http to
 *   non-local hosts refused before the token is read).
 * - ICS URLs go through `fetchPublicText` (`egress.ts`, blocking private IPs &
 *   metadata endpoints in production, allowing loopback twins only under the
 *   E2E seam).
 */
export async function fetchExternalCalendarEvents(
  config: ExternalCalendarConfig,
  secret: string,
  todayIso: string,
): Promise<Result<ExternalCalendarEvent[]>> {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) {
    return {
      ok: false,
      error:
        config.provider === "google"
          ? "Missing Google Calendar access token in secure storage."
          : "Missing ICS feed URL in secure storage.",
    };
  }

  const window = defaultSyncWindow(todayIso);
  const meta = {
    calendarId: config.id,
    calendarName: config.name,
    provider: config.provider,
    color: config.color,
    domainSlug: config.domainSlug,
  };

  try {
    if (config.provider === "google") {
      const baseUrl = adapterBaseUrls().googleCalendar;
      const calKey = encodeURIComponent(config.calendarId || "primary");
      const timeMin = encodeURIComponent(`${window.start}T00:00:00Z`);
      const timeMax = encodeURIComponent(`${window.end}T23:59:59Z`);
      const url = `${baseUrl}/calendar/v3/calendars/${calKey}/events?singleEvents=true&orderBy=startTime&maxResults=500&timeMin=${timeMin}&timeMax=${timeMax}`;

      const res = await secretFetch({
        url,
        endpointBase: baseUrl,
        binding: {
          boundEndpoint: baseUrl,
          resolveSecret: () => trimmedSecret,
        },
        init: {
          method: "GET",
          headers: { Accept: "application/json" },
        },
        timeoutMs: FETCH_TIMEOUT_MS,
      });

      if (!res.ok) {
        return {
          ok: false,
          error: `Google Calendar sync failed (HTTP ${res.status}).`,
        };
      }

      const json = (await res.json()) as unknown;
      return {
        ok: true,
        value: parseGoogleCalendarEvents(json, meta),
      };
    }

    if (config.provider === "ics-url") {
      const res = await fetchPublicText(trimmedSecret, {
        timeoutMs: FETCH_TIMEOUT_MS,
        maxBytes: ICS_MAX_BYTES,
        allowPrivateNetwork: adapterEgressAllowPrivateNetwork(),
        headers: { Accept: "text/calendar, text/plain;q=0.9, */*;q=0.1" },
      });

      if (res.status < 200 || res.status >= 300) {
        return {
          ok: false,
          error: `ICS feed sync failed (HTTP ${res.status}).`,
        };
      }

      if (!/BEGIN:VCALENDAR/i.test(res.body)) {
        return {
          ok: false,
          error: "ICS feed response did not contain a VCALENDAR payload.",
        };
      }

      return {
        ok: true,
        value: parseIcsEvents(res.body, meta, window.start, window.end),
      };
    }

    return { ok: false, error: `Unsupported calendar provider: ${String(config.provider)}` };
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      error: sanitizeCalendarError(raw, trimmedSecret),
    };
  }
}
