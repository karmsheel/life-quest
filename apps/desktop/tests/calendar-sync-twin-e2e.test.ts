import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  addCalendarConnection,
  applyMapCommand,
  createDomain,
  createVault,
  externalEventsOnDate,
  loadCalendarState,
  recordCalendarSyncResult,
  removeCalendarConnection,
  todayLocalIso,
} from "@lifequest/vault-core";
import {
  adapterBaseUrls,
  resetAdapterBaseUrls,
  setAdapterBaseUrls,
  setAdapterEgressAllowPrivateNetwork,
} from "../electron/adapter-endpoints.ts";
import { fetchExternalCalendarEvents } from "../electron/calendar-transport.ts";
import { startCalendarTwin } from "../e2e/twins/calendars.mjs";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/calendar-sync-twin.json");

describe("External calendar sync digital twin (Google Calendar + ICS URL)", () => {
  it("syncs Google Calendar and ICS URL via sealed transports, never leaks secrets to vault, and anchors Daily Schedule cascade", async () => {
    const today = todayLocalIso();
    const ymd = today.replace(/-/g, "");
    const secretToken = "ya29.twin-secret-google-token-9911";
    const secretIcsPath = "private-token-xyz987/personal.ics";

    const icsPayload = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//LifeQuest Twin//EN",
      "BEGIN:VEVENT",
      "UID:ics-dentist-1",
      `DTSTART:${ymd}T123000`,
      `DTEND:${ymd}T132000`,
      "SUMMARY:Dentist checkup",
      "LOCATION:Downtown Clinic",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:ics-allday-1",
      `DTSTART;VALUE=DATE:${ymd}`,
      `DTEND;VALUE=DATE:${ymd}`,
      "SUMMARY:Quarterly Offsite",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:ics-cancelled-1",
      `DTSTART:${ymd}T150000`,
      `DTEND:${ymd}T160000`,
      "SUMMARY:Cancelled standup",
      "STATUS:CANCELLED",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const twin = await startCalendarTwin({
      expectedBearer: secretToken,
      googleCalendars: {
        primary: [
          {
            id: "gcal-arch-sync",
            status: "confirmed",
            summary: "Architecture sync with Sam",
            location: "Google Meet",
            start: { dateTime: `${today}T09:00:00` },
            end: { dateTime: `${today}T09:50:00` },
          },
          {
            id: "gcal-cancelled",
            status: "cancelled",
            summary: "Should be skipped",
            start: { dateTime: `${today}T11:00:00` },
            end: { dateTime: `${today}T11:30:00` },
          },
        ],
      },
      icsFeeds: {
        [secretIcsPath]: icsPayload,
      },
    });

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lq-cal-twin-"));
    const vaultRoot = path.join(tmpRoot, "vault");
    const origFetch = globalThis.fetch;

    // Network fence: fail immediately if any fetch leaves the loopback twin.
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!target.startsWith(twin.url)) {
        throw new Error(`Blocked non-twin outbound fetch: ${target}`);
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      assert.equal(adapterBaseUrls().googleCalendar, "https://www.googleapis.com");
      setAdapterBaseUrls({ googleCalendar: twin.url });
      setAdapterEgressAllowPrivateNetwork(true);

      const created = await createVault(vaultRoot, "Cal Twin Vault");
      assert.equal(created.ok, true);
      const dom = await createDomain(vaultRoot, { name: "Engineering", slug: "engineering" });
      assert.equal(dom.ok, true, dom.ok ? "" : dom.error);

      // 1. Add + sync Google Calendar
      const gAdded = await addCalendarConnection(vaultRoot, {
        provider: "google",
        name: "Work Google",
        color: "blue",
        calendarId: "primary",
        domainSlug: "engineering",
      });
      assert.equal(gAdded.ok, true);
      const gFetched = await fetchExternalCalendarEvents(gAdded.value, secretToken, today);
      assert.equal(gFetched.ok, true, gFetched.ok ? "" : gFetched.error);
      assert.equal(gFetched.value.length, 1);
      assert.equal(gFetched.value[0]!.title, "Architecture sync with Sam");
      assert.equal(gFetched.value[0]!.startMinutes, 540);
      assert.equal(gFetched.value[0]!.durationMinutes, 50);

      const gRecorded = await recordCalendarSyncResult(vaultRoot, gAdded.value.id, {
        ok: true,
        events: gFetched.value,
        syncedAt: new Date().toISOString(),
      });
      assert.equal(gRecorded.ok, true);

      // 2. Add + sync ICS URL
      const icsUrl = `${twin.url}/ics/${secretIcsPath}`;
      const iAdded = await addCalendarConnection(vaultRoot, {
        provider: "ics-url",
        name: "Personal ICS",
        color: "teal",
      });
      assert.equal(iAdded.ok, true);
      const iFetched = await fetchExternalCalendarEvents(iAdded.value, icsUrl, today);
      assert.equal(iFetched.ok, true, iFetched.ok ? "" : iFetched.error);
      assert.equal(iFetched.value.length, 2);
      assert.ok(iFetched.value.some((e) => e.title === "Dentist checkup" && e.startMinutes === 750 && e.durationMinutes === 50));
      assert.ok(iFetched.value.some((e) => e.title === "Quarterly Offsite" && e.allDay === true));

      const iRecorded = await recordCalendarSyncResult(vaultRoot, iAdded.value.id, {
        ok: true,
        events: iFetched.value,
        syncedAt: new Date().toISOString(),
      });
      assert.equal(iRecorded.ok, true);

      // 3. Verify vault files NEVER contain the Google token or private ICS URL
      const calJsonRaw = fs.readFileSync(path.join(vaultRoot, ".lifequest", "calendars.json"), "utf8");
      const cacheJsonRaw = fs.readFileSync(path.join(vaultRoot, ".lifequest", "calendar-cache.json"), "utf8");
      assert.ok(!calJsonRaw.includes(secretToken), "Google token leaked into calendars.json");
      assert.ok(!calJsonRaw.includes(secretIcsPath), "Private ICS URL leaked into calendars.json");
      assert.ok(!cacheJsonRaw.includes(secretToken), "Google token leaked into calendar-cache.json");
      assert.ok(!cacheJsonRaw.includes(secretIcsPath), "Private ICS URL leaked into calendar-cache.json");

      // 4. Verify secretFetch refuses redirects on credentialed Google calls
      const trapAdded = await addCalendarConnection(vaultRoot, {
        provider: "google",
        name: "Redirect Trap",
        color: "red",
        calendarId: "redirect-trap",
      });
      assert.equal(trapAdded.ok, true);
      const trapFetched = await fetchExternalCalendarEvents(trapAdded.value, secretToken, today);
      assert.equal(trapFetched.ok, false);
      assert.match(trapFetched.error, /redirect/i);

      // 5. Verify Daily Schedule cascade flows AROUND synced external anchor (12:30-13:20)
      const loadedState = await loadCalendarState(vaultRoot);
      assert.equal(loadedState.ok, true);
      const todayExt = externalEventsOnDate(loadedState.value.events, today);
      const anchors = todayExt
        .filter((e) => !e.allDay && typeof e.startMinutes === "number" && typeof e.durationMinutes === "number")
        .map((e) => ({ startMinutes: e.startMinutes!, durationMinutes: e.durationMinutes! }));

      await applyMapCommand(vaultRoot, { type: "ensureLiveDay", date: today }, "user", today);
      const a1 = await applyMapCommand(vaultRoot, { type: "addLiveAdHoc", date: today, text: "Deep work A" }, "user", today);
      assert.equal(a1.ok, true);
      const a2 = await applyMapCommand(vaultRoot, { type: "addLiveAdHoc", date: today, text: "Deep work B" }, "user", today);
      assert.equal(a2.ok, true);
      const dayAfterAdd = a2.value.liveDays[today]!;
      const id1 = dayAfterAdd.leftover[0]!.id;
      const id2 = dayAfterAdd.leftover[1]!.id;

      // Place block 1 at 11:00 (660) for 60m, block 2 at 12:00 (720) for 30m
      await applyMapCommand(
        vaultRoot,
        { type: "placeLiveBlock", date: today, leftoverId: id1, startMinutes: 660, durationMinutes: 60, anchors },
        "user",
        today,
      );
      await applyMapCommand(
        vaultRoot,
        { type: "placeLiveBlock", date: today, leftoverId: id2, startMinutes: 720, durationMinutes: 30, anchors },
        "user",
        today,
      );
      // Extend block 1 by +30m (now 11:00–12:30): block 2 would hit Dentist anchor (12:30–13:20),
      // so block 2 MUST jump cleanly to 13:20 (800)!
      const extended = await applyMapCommand(
        vaultRoot,
        { type: "updateLiveBlock", date: today, blockId: id1, durationMinutes: 90, anchors },
        "user",
        today,
      );
      assert.equal(extended.ok, true);
      const block2 = extended.value.liveDays[today]!.blocks.find((b) => b.id === id2);
      assert.equal(block2?.startMinutes, 800, `Expected block 2 to cascade past Dentist anchor to 800 (13:20), got ${block2?.startMinutes}`);

      // 6. Verify disconnect purges cached events
      const removed = await removeCalendarConnection(vaultRoot, iAdded.value.id);
      assert.equal(removed.ok, true);
      const afterRemove = await loadCalendarState(vaultRoot);
      assert.equal(afterRemove.ok, true);
      assert.ok(!afterRemove.value.events.some((e) => e.calendarId === iAdded.value.id));

      // Record verifiable artifact
      fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
      fs.writeFileSync(
        ARTIFACT,
        `${JSON.stringify(
          {
            pass: true,
            date: today,
            twinRequests: twin.requests.length,
            googleSyncedCount: gFetched.value.length,
            icsSyncedCount: iFetched.value.length,
            redirectRefused: !trapFetched.ok,
            cascadedAroundAnchorStartMinutes: block2?.startMinutes,
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      globalThis.fetch = origFetch;
      setAdapterEgressAllowPrivateNetwork(false);
      resetAdapterBaseUrls();
      await twin.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
