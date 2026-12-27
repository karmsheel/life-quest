import { useState } from "react";
import { Calendar, RefreshCw } from "lucide-react";
import { CalendarSyncPanel } from "@/components/map/CalendarSyncPanel";
import { Dashboard } from "@/components/map/Dashboard";
import { MonthPage } from "@/components/map/MonthPage";
import { DoctrineStrip } from "@/components/doctrine/DoctrineStrip";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { useConfirm } from "@/components/ui/useConfirm";
import { useExternalCalendars } from "@/lib/useExternalCalendars";
import { useVault } from "@/state/VaultProvider";
import { useMapYear } from "@/state/MapYearProvider";
import { api } from "@/lib/ipc";
import { findYear, liveYears, todayLocalIso, yearOf, type MapCommand, type YearRecord } from "@lifequest/vault-core/map";

export default function ChartPage() {
  return <ChartContent />;
}

function yearHasContent(year: YearRecord): boolean {
  if (year.events.length > 0) return true;
  if (Object.keys(year.detachedWeeks).length > 0) return true;
  return year.months.some(
    (m) =>
      m.objectives.trim() !== "" ||
      m.notes.trim() !== "" ||
      Object.values(m.days).some((t) => t.trim() !== ""),
  );
}

function ChartContent() {
  const { snapshot, refresh } = useVault();
  const lens = useDomainLens();
  const { yearNum, month, setYearNum, setMonth } = useMapYear();
  const map = snapshot?.map ?? null;
  const extCal = useExternalCalendars();
  const [calendarsOpen, setCalendarsOpen] = useState(false);
  /** The year's delete asks in the app's own dialog, not the platform's. */
  const { ask, dialog } = useConfirm();

  async function onCommand(command: MapCommand) {
    const result = await api().mapApply(command);
    if (result.ok) await refresh();
    return result;
  }

  if (snapshot?.mapError && !map) {
    return <p className="form-error" role="alert">{snapshot.mapError}</p>;
  }
  if (!snapshot || !map || yearNum == null) return <p className="muted">Loading map…</p>;

  const selected = findYear(map, yearNum);
  const todayYear = yearOf(todayLocalIso());
  const live = liveYears(map);
  const addYear =
    live.length >= 3
      ? null
      : [todayYear, todayYear + 1, todayYear + 2].find((y) => !findYear(map, y)) ??
        null;

  return (
    <div className="life-map studio-sheet">
      <header className="life-map__chrome studio-sheet__head">
        <div className="life-map__title">
          <WingEyebrow page="Life Map" />
          <h1 className="studio-sheet__title">Life Map</h1>
          <p className="studio-sheet__lead">
            The year, its months, and the events that mark them.
          </p>
        </div>
        <div className="studio-sheet__actions">
          <label>
            Year
            <select
              value={yearNum}
              onChange={(e) => setYearNum(Number(e.target.value))}
            >
              {map.years
                .slice()
                .sort((a, b) =>
                  a.status === b.status
                    ? a.status === "live"
                      ? a.year - b.year
                      : b.year - a.year
                    : a.status === "live"
                      ? -1
                      : 1,
                )
                .map((y) => (
                  <option key={y.year} value={y.year}>
                    {y.status === "archive" ? `${y.year} (archive)` : String(y.year)}
                  </option>
                ))}
            </select>
          </label>
          {selected?.status === "archive" && (
            <button type="button" onClick={() => void onCommand({ type: "deleteYear", year: selected.year })}>
              Delete archive
            </button>
          )}
          {selected?.status === "live" && selected.year !== todayYear && (
            <button
              type="button"
              onClick={() => {
                const year = selected.year;
                // An empty year goes on the click: there is nothing in it to lose
                // and so nothing to ask about. One with content asks first, and
                // the question is where that content is named.
                if (!yearHasContent(selected)) {
                  void onCommand({ type: "deleteYear", year });
                  return;
                }
                ask({
                  title: "Delete year",
                  message: `Delete ${year}? It has events, month text, or detached weeks.`,
                  confirmLabel: "Delete year",
                  destructive: true,
                  run: () => void onCommand({ type: "deleteYear", year }),
                });
              }}
            >
              Delete year
            </button>
          )}
          {addYear != null && (
            <button type="button" onClick={() => void onCommand({ type: "createYear", year: addYear })}>
              Add {addYear}
            </button>
          )}
          <button
            type="button"
            className="life-map__cal-btn"
            onClick={() => setCalendarsOpen((v) => !v)}
            aria-expanded={calendarsOpen}
            data-testid="lifemap-calendars-toggle"
          >
            <Calendar size={14} aria-hidden />
            Calendars{extCal.calendars.length > 0 ? ` (${extCal.calendars.length})` : ""}
          </button>
          {extCal.calendars.length > 0 && (
            <button
              type="button"
              className="life-map__cal-btn"
              disabled={extCal.syncing}
              onClick={() => void extCal.syncCalendars()}
              data-testid="lifemap-calendars-sync"
            >
              <RefreshCw size={13} className={extCal.syncing ? "spin" : undefined} aria-hidden />
              {extCal.syncing ? "Syncing…" : "Sync"}
            </button>
          )}
        </div>
      </header>
      {calendarsOpen && (
        <CalendarSyncPanel
          calendars={extCal.calendars}
          domains={snapshot.domains}
          syncing={extCal.syncing}
          error={extCal.error}
          onAdd={extCal.addCalendar}
          onUpdate={extCal.updateCalendar}
          onRemove={extCal.removeCalendar}
          onSync={extCal.syncCalendars}
          onClose={() => setCalendarsOpen(false)}
        />
      )}
      <DoctrineStrip kind="what" />
      {selected && month == null && (
        <Dashboard
          year={selected}
          onSelectMonth={setMonth}
          onCommand={onCommand}
          domains={snapshot.domains}
          goals={snapshot.goals}
          lens={lens}
          externalEvents={extCal.events}
        />
      )}
      {selected && month != null && (
        <MonthPage
          year={selected}
          month={month}
          onBack={() => setMonth(null)}
          onCommand={onCommand}
          domains={snapshot.domains}
          lens={lens}
          externalEvents={extCal.events}
        />
      )}
      {dialog}
    </div>
  );
}
