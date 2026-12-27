# Connected calendars — Laws

Connected external calendars (Google Calendar and ICS URL feeds) are read-only
projections layered onto the Life Map and Daily Schedule.

## MUST / MUST NOT

- External calendar credentials — Google OAuth access tokens and private ICS
  feed URLs — MUST be stored only in OS secure storage and MUST NOT be written
  into the vault folder or sent back to the renderer.
- Every Google Calendar API request MUST route through the sealed outbound
  secret transport (`secretFetch`), refusing plain HTTP to non-local hosts and
  refusing redirects.
- Every ICS URL request MUST route through the vault egress guard
  (`fetchPublicText`), refusing private-network and metadata addresses in
  production.
- Persisted calendar sync errors (`lastError` in `.lifequest/calendars.json`)
  MUST NOT contain raw secret URLs or credentials.
- Synced external events MUST be read-only in v1: connecting or syncing an
  external calendar MUST NOT mutate native `MapEvent` records or write back to
  the remote calendar.
- Timed external calendar events projected onto Daily Schedule MUST act as fixed
  anchors: placing or cascading local schedule blocks MUST flow around them and
  MUST NOT move or overwrite them.
- Disconnecting a calendar MUST remove its cached events from
  `.lifequest/calendar-cache.json` and clear its secret from OS secure storage.
- External calendar sync MUST be verifiable offline against a loopback digital
  twin without contacting a live Google or third-party calendar account.
