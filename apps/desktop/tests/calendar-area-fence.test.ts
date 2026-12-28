/**
 * Connected external calendars obey the area fence, and the calendar parsers
 * stay bounded.
 *
 * Failure modes this file pins down, written down before the fix:
 *
 *  1. `loadCalendarState` (the `calendar:list` read) still lists a calendar —
 *     config and cached events alike — whose area was archived or locked after
 *     it was connected, and the renderer draws those events on Daily Schedule.
 *  2. `recordCalendarSyncResult` still writes and returns events for a hidden
 *     calendar, so a sync keeps the hidden area's cache fresh.
 *  3. `updateCalendarConnection` and `removeCalendarConnection` still mutate a
 *     hidden calendar by id; moving it out to the vault (`domainSlug: null`) or
 *     to a live area is the only change the fence lets through.
 *  4. A new connection still cannot bind to a non-live area (already gated).
 *  5. A calendar bound to the vault or to a live area stays in view untouched.
 *  6. `parseIcsEvents` amplifies a small feed with no total cap: 100 VEVENTs
 *     with a daily RRULE over four years expand to 40,000 events, so a 4 MB
 *     feed reaches millions and exhausts main-process memory.
 *  7. `parseGoogleCalendarEvents` accepts an unbounded `items` array the same
 *     way.
 *
 * Artifact: `e2e/artifacts/calendar-area-fence.json`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  addCalendarConnection,
  archiveDomain,
  closeVaultCache,
  createVault,
  invalidateAreaFence,
  loadCalendarState,
  parseGoogleCalendarEvents,
  parseIcsEvents,
  recordCalendarSyncResult,
  removeCalendarConnection,
  unlockDomain,
  unsafeAdminDomainPaths,
  updateCalendarConnection,
  type ExternalCalendarEvent,
  type Result,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/calendar-area-fence.json");

function must<T>(res: Result<T>): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

function event(
  calendarId: string,
  uid: string,
  title: string,
  domainSlug: string | null,
): ExternalCalendarEvent {
  return {
    id: `${calendarId}:${uid}:2026-12-28`,
    calendarId,
    externalUid: uid,
    title,
    date: "2026-12-28",
    allDay: false,
    startMinutes: 600,
    durationMinutes: 60,
    domainSlug,
    provider: "ics-url",
    calendarName: "Feed",
    color: "blue",
  };
}

describe("connected calendar area fence", () => {
  it("hides an archived or locked area's calendar and events, and refuses sync/update/remove on it", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-cal-fence-"));
    must(await createVault(root, "Calendar Fence"));

    must(await unlockDomain(root, "career"));
    must(await unlockDomain(root, "financial"));

    const careerCal = must(
      await addCalendarConnection(root, {
        provider: "ics-url",
        name: "Career feed",
        domainSlug: "career",
      }),
    );
    const financeCal = must(
      await addCalendarConnection(root, {
        provider: "ics-url",
        name: "Finance feed",
        domainSlug: "financial",
      }),
    );
    const vaultCal = must(
      await addCalendarConnection(root, {
        provider: "ics-url",
        name: "Vault feed",
      }),
    );

    const syncedAt = new Date().toISOString();
    must(
      await recordCalendarSyncResult(root, careerCal.id, {
        ok: true,
        events: [event(careerCal.id, "c1", "Career interview", "career")],
        syncedAt,
      }),
    );
    must(
      await recordCalendarSyncResult(root, financeCal.id, {
        ok: true,
        events: [event(financeCal.id, "f1", "Tax deadline", "financial")],
        syncedAt,
      }),
    );
    must(
      await recordCalendarSyncResult(root, vaultCal.id, {
        ok: true,
        events: [event(vaultCal.id, "v1", "Dentist", null)],
        syncedAt,
      }),
    );

    const before = must(await loadCalendarState(root));
    assert.equal(before.calendars.length, 3, "all three calendars should be visible while live");
    assert.equal(before.events.length, 3, "all three events should be visible while live");

    // Archive one area: its calendar and cached events leave the read.
    must(await archiveDomain(root, "career"));
    const afterArchive = must(await loadCalendarState(root));
    assert.deepEqual(
      afterArchive.calendars.map((c) => c.name).sort(),
      ["Finance feed", "Vault feed"],
      "the archived area's calendar is still listed",
    );
    assert.ok(
      afterArchive.events.every((e) => e.calendarId !== careerCal.id),
      "the archived area's cached events are still returned",
    );
    assert.equal(afterArchive.events.length, 2);

    // A sync result for the hidden calendar is refused and changes nothing.
    const recordedHidden = await recordCalendarSyncResult(root, careerCal.id, {
      ok: true,
      events: [event(careerCal.id, "c2", "Career follow-up", "career")],
      syncedAt,
    });
    assert.equal(recordedHidden.ok, false, "a hidden calendar accepted a sync result");
    const afterHiddenSync = must(await loadCalendarState(root));
    assert.equal(
      afterHiddenSync.events.some((e) => e.title === "Career follow-up"),
      false,
      "a hidden calendar's events were refreshed into the cache",
    );

    // Updating or removing the hidden calendar by id is refused.
    const updatedHidden = await updateCalendarConnection(root, careerCal.id, {
      name: "Renamed while hidden",
      enabled: true,
    });
    assert.equal(updatedHidden.ok, false, "a hidden calendar accepted an update");
    const removedHidden = await removeCalendarConnection(root, careerCal.id);
    assert.equal(removedHidden.ok, false, "a hidden calendar was removable");

    // Binding a NEW calendar to the archived area is refused.
    const rebound = await addCalendarConnection(root, {
      provider: "ics-url",
      name: "Rebound",
      domainSlug: "career",
    });
    assert.equal(rebound.ok, false, "a new calendar bound to the archived area");

    // Lock the other area on disk (unlockedAt: null): same fence.
    const metaPath = unsafeAdminDomainPaths(root, "financial").json;
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as { unlockedAt: string | null };
    meta.unlockedAt = null;
    fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    invalidateAreaFence(root);
    const afterLock = must(await loadCalendarState(root));
    assert.deepEqual(
      afterLock.calendars.map((c) => c.name),
      ["Vault feed"],
      "the locked area's calendar is still listed",
    );
    assert.deepEqual(
      afterLock.events.map((e) => e.title),
      ["Dentist"],
      "the locked area's cached events are still returned",
    );

    // Moving the hidden calendar out to the vault scope is the allowed change.
    const movedOut = await updateCalendarConnection(root, careerCal.id, { domainSlug: null });
    assert.equal(movedOut.ok, true, movedOut.ok ? "" : movedOut.error);
    const afterMove = must(await loadCalendarState(root));
    assert.ok(
      afterMove.calendars.some((c) => c.id === careerCal.id && c.domainSlug === null),
      "the calendar moved to the vault scope did not reappear",
    );

    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    fs.writeFileSync(
      ARTIFACT,
      `${JSON.stringify(
        {
          pass: true,
          before: { calendars: before.calendars.length, events: before.events.length },
          afterArchive: {
            calendars: afterArchive.calendars.map((c) => c.name),
            events: afterArchive.events.map((e) => e.title),
          },
          recordedHiddenOk: recordedHidden.ok,
          updatedHiddenOk: updatedHidden.ok,
          removedHiddenOk: removedHidden.ok,
          reboundOk: rebound.ok,
          afterLock: {
            calendars: afterLock.calendars.map((c) => c.name),
            events: afterLock.events.map((e) => e.title),
          },
          movedOutOk: movedOut.ok,
        },
        null,
        2,
      )}\n`,
    );

    closeVaultCache(root);
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows keeps the SQLite cache handle until the process exits.
    }
  });
});

describe("calendar parser bounds", () => {
  it("caps the total occurrences an ICS feed can expand to and the Google items it accepts", () => {
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0"];
    for (let i = 0; i < 100; i += 1) {
      lines.push(
        "BEGIN:VEVENT",
        `UID:ev-${i}`,
        "DTSTART:20250101T090000",
        "DTEND:20250101T100000",
        "RRULE:FREQ=DAILY;COUNT=400",
        `SUMMARY:Event ${i}`,
        "END:VEVENT",
      );
    }
    lines.push("END:VCALENDAR");
    const ics = lines.join("\r\n");
    const meta = {
      calendarId: "cal",
      calendarName: "Feed",
      provider: "ics-url" as const,
      color: "blue" as const,
      domainSlug: null,
    };
    const icsEvents = parseIcsEvents(ics, meta, "2025-01-01", "2028-12-31");
    assert.equal(
      icsEvents.length,
      20_000,
      `an ICS feed expanded to ${icsEvents.length} events — expected the 20,000 cap`,
    );

    const items = Array.from({ length: 25_000 }, (_, i) => ({
      id: `g-${i}`,
      status: "confirmed",
      summary: `Event ${i}`,
      start: { date: "2026-12-28" },
    }));
    const googleEvents = parseGoogleCalendarEvents(
      { items },
      { ...meta, provider: "google", calendarId: "primary" },
    );
    assert.equal(
      googleEvents.length,
      20_000,
      `a Google payload expanded to ${googleEvents.length} events — expected the 20,000 cap`,
    );

    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    let artifact: Record<string, unknown> = {};
    try {
      artifact = JSON.parse(fs.readFileSync(ARTIFACT, "utf8")) as Record<string, unknown>;
    } catch {
      artifact = {};
    }
    artifact.parserBounds = {
      icsInputBytes: Buffer.byteLength(ics),
      icsEvents: icsEvents.length,
      googleItems: items.length,
      googleEvents: googleEvents.length,
    };
    fs.writeFileSync(ARTIFACT, `${JSON.stringify(artifact, null, 2)}\n`);
  });
});
