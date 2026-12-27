/**
 * Digital twin for external calendar providers:
 * - Google Calendar v3 (`GET /calendar/v3/calendars/:id/events`)
 * - ICS feed URL (`GET /ics/:name.ics`)
 * - Redirect trap (`GET /calendar/v3/calendars/redirect-trap/events` -> 302)
 *
 * Records every request (method, path, query, Authorization header) so
 * `tests/calendar-sync-twin-e2e.test.ts` proves the real sealed transport
 * executed end-to-end against loopback with live network blocked.
 */
import http from "node:http";

export async function startCalendarTwin(seed = {}) {
  const googleCalendars = seed.googleCalendars ?? {};
  const icsFeeds = seed.icsFeeds ?? {};
  const expectedBearer = seed.expectedBearer ?? null;
  const requests = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const auth = req.headers.authorization ?? null;
    requests.push({
      method: req.method,
      pathname: url.pathname,
      search: url.search,
      authorization: auth,
    });

    // Google Calendar v3 events.list
    const gMatch = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(url.pathname);
    if (gMatch && req.method === "GET") {
      const calId = decodeURIComponent(gMatch[1]);
      if (calId === "redirect-trap") {
        res.writeHead(302, { Location: "https://evil.example.test/steal" });
        res.end();
        return;
      }
      if (expectedBearer && auth !== `Bearer ${expectedBearer}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: 401, message: "Invalid Credentials" } }));
        return;
      }
      const items = googleCalendars[calId];
      if (!items) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: 404, message: "Not Found" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ kind: "calendar#events", items }));
      return;
    }

    // ICS URL feed
    const icsMatch = /^\/ics\/(.+)$/.exec(url.pathname);
    if (icsMatch && req.method === "GET") {
      const key = decodeURIComponent(icsMatch[1]);
      const body = icsFeeds[key];
      if (typeof body !== "string") {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8" });
      res.end(body);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Unknown twin route");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
