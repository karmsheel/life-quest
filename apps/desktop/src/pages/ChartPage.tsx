import { useEffect, useRef, useState } from "react";
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  RefreshCw,
} from "lucide-react";
import "@/styles/life-map.css";
import { CalendarSyncPanel } from "@/components/map/CalendarSyncPanel";
import { Dashboard } from "@/components/map/Dashboard";
import { MonthPage } from "@/components/map/MonthPage";
import { QuarterView } from "@/components/map/QuarterView";
import { TimelineView } from "@/components/map/TimelineView";
import { DoctrineStrip } from "@/components/doctrine/DoctrineStrip";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/useConfirm";
import { useExternalCalendars } from "@/lib/useExternalCalendars";
import { useVault } from "@/state/VaultProvider";
import { useMapYear } from "@/state/MapYearProvider";
import { api } from "@/lib/ipc";
import {
  findYear,
  liveYears,
  todayLocalIso,
  yearOf,
  type MapCommand,
  type YearRecord,
} from "@lifequest/vault-core/map";
import type { Result } from "@lifequest/vault-core/pure";

type MapView = "year" | "quarter" | "timeline";

const VIEW_OPTIONS: { id: MapView; label: string }[] = [
  { id: "year", label: "Year" },
  { id: "quarter", label: "Quarter" },
  { id: "timeline", label: "Timeline" },
];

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
  const { ask, dialog } = useConfirm();
  const [view, setView] = useState<MapView>("year");
  const [commandError, setCommandError] = useState<string | null>(null);
  const [addRequest, setAddRequest] = useState(0);
  const switchRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCommandError(null);
  }, [yearNum]);

  async function onCommand(command: MapCommand): Promise<Result<unknown>> {
    try {
      const result = await api().mapApply(command);
      if (result.ok) {
        setCommandError(null);
        await refresh();
      } else {
        setCommandError(result.error);
      }
      return result;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to apply change";
      setCommandError(message);
      return { ok: false, error: message };
    }
  }

  if (snapshot?.mapError && !map) {
    return (
      <p className="form-error" role="alert">
        {snapshot.mapError}
      </p>
    );
  }
  if (!snapshot || !map || yearNum == null) {
    return <p className="muted">Loading map…</p>;
  }

  const selected = findYear(map, yearNum);
  if (!selected) return <p className="muted">Loading map…</p>;

  const todayYear = yearOf(todayLocalIso());
  const live = liveYears(map);
  const addYear =
    live.length >= 3
      ? null
      : ([todayYear, todayYear + 1, todayYear + 2].find(
          (y) => !findYear(map, y),
        ) ?? null);
  const readOnly = selected.status === "archive";

  const orderedYears = map.years.slice().sort((a, b) => {
    if (a.status === b.status) {
      return a.status === "live" ? a.year - b.year : b.year - a.year;
    }
    return a.status === "live" ? -1 : 1;
  });

  function selectYear(year: number) {
    setCommandError(null);
    setYearNum(year);
  }

  function selectView(next: MapView) {
    setView(next);
    requestAnimationFrame(() => {
      switchRef.current
        ?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
        ?.focus();
    });
  }

  function openQuickAdd() {
    if (readOnly) return;
    if (month != null) setMonth(null);
    if (view !== "year") setView("year");
    setAddRequest((count) => count + 1);
  }

  function deleteYearRecord(year: number, askFirst: boolean) {
    const run = () => {
      void (async () => {
        const result = await onCommand({ type: "deleteYear", year });
        if (result.ok) setMonth(null);
      })();
    };
    if (askFirst) {
      ask({
        title: "Delete year",
        message: `Delete ${year}? It has events, month text, or detached weeks.`,
        confirmLabel: "Delete year",
        destructive: true,
        run,
      });
      return;
    }
    run();
  }

  function requestDeleteSelected(record: YearRecord) {
    const year = record.year;
    if (record.status === "archive") {
      deleteYearRecord(year, false);
      return;
    }
    if (year === todayYear) return;
    deleteYearRecord(year, yearHasContent(record));
  }

  function addNewYear(year: number) {
    void (async () => {
      const result = await onCommand({ type: "createYear", year });
      if (result.ok) setYearNum(year);
    })();
  }

  const actions: { label: string; onSelect: () => void; danger?: boolean }[] =
    [];
  if (addYear != null) {
    actions.push({
      label: `Add ${addYear}`,
      onSelect: () => addNewYear(addYear),
    });
  }
  if (selected.status === "live" && selected.year !== todayYear) {
    actions.push({
      label: "Delete year",
      onSelect: () => requestDeleteSelected(selected),
      danger: true,
    });
  }
  if (selected.status === "archive") {
    actions.push({
      label: "Delete archive",
      onSelect: () => requestDeleteSelected(selected),
      danger: true,
    });
  }

  return (
    <div className="life-map studio-sheet">
      <header className="studio-sheet__head lm-head">
        <div className="life-map__title lm-head__title">
          <WingEyebrow page="Life Map" />
          <h1 className="studio-sheet__title">Life Map</h1>
          <p className="studio-sheet__lead">
            Click any day to inspect or log an event. Click a month to open its
            calendar sheet.
          </p>
        </div>
        <div className="studio-sheet__actions lm-head__actions">
          {month == null && (
            <div
              ref={switchRef}
              className="ui-segmented lm-view-switch"
              role="tablist"
              aria-label="Life Map view"
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                e.preventDefault();
                const order = VIEW_OPTIONS.map((option) => option.id);
                const index = order.indexOf(view);
                const delta = e.key === "ArrowRight" ? 1 : -1;
                const next =
                  order[(index + delta + order.length) % order.length];
                if (next) selectView(next);
              }}
            >
              {VIEW_OPTIONS.map((option) => {
                const active = view === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`ui-segmented__option${
                      active ? " is-active" : ""
                    }`}
                    onClick={() => selectView(option.id)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          )}
          <YearStepper
            orderedYears={orderedYears}
            currentYear={selected.year}
            isArchive={readOnly}
            onSelect={selectYear}
          />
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
          {!readOnly && month == null && (
            <Button
              variant="primary"
              className="lm-btn-sm lm-add-event"
              onClick={openQuickAdd}
            >
              + Event
            </Button>
          )}
          {actions.length > 0 && <ActionsMenu items={actions} />}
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

      {commandError ? (
        <p className="lm-banner lm-banner--error" role="alert">
          {commandError}
        </p>
      ) : null}
      {readOnly ? (
        <p className="lm-banner lm-banner--archive">Read-only archive</p>
      ) : null}
      <DoctrineStrip kind="what" />

      {month == null && view === "year" && (
        <Dashboard
          key={`year-${selected.year}`}
          year={selected}
          onSelectMonth={setMonth}
          onCommand={onCommand}
          domains={snapshot.domains}
          goals={snapshot.goals}
          lens={lens}
          addRequest={addRequest}
          externalEvents={extCal.events}
        />
      )}
      {month == null && view === "quarter" && (
        <QuarterView
          key={`quarter-${selected.year}`}
          year={selected}
          onSelectMonth={setMonth}
          onCommand={onCommand}
          domains={snapshot.domains}
          goals={snapshot.goals}
          lens={lens}
          externalEvents={extCal.events}
        />
      )}
      {month == null && view === "timeline" && (
        <TimelineView
          key={`timeline-${selected.year}`}
          year={selected}
          onSelectMonth={setMonth}
          onCommand={onCommand}
          domains={snapshot.domains}
          goals={snapshot.goals}
          lens={lens}
          externalEvents={extCal.events}
        />
      )}
      {month != null && (
        <MonthPage
          key={`month-${selected.year}-${month}`}
          year={selected}
          month={month}
          onBack={() => setMonth(null)}
          onSelectMonth={setMonth}
          onCommand={onCommand}
          domains={snapshot.domains}
          goals={snapshot.goals}
          lens={lens}
          externalEvents={extCal.events}
        />
      )}
      {dialog}
    </div>
  );
}

function YearStepper({
  orderedYears,
  currentYear,
  isArchive,
  onSelect,
}: {
  orderedYears: YearRecord[];
  currentYear: number;
  isArchive: boolean;
  onSelect: (year: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const pickRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!pickRef.current?.contains(event.target as Node)) close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    const menu = menuRef.current;
    (
      menu?.querySelector<HTMLButtonElement>('[aria-current="true"]') ??
      menu?.querySelector<HTMLButtonElement>('[role="menuitem"]')
    )?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const index = orderedYears.findIndex((y) => y.year === currentYear);

  function step(delta: number) {
    if (orderedYears.length <= 1) return;
    const nextIndex =
      (index + delta + orderedYears.length) % orderedYears.length;
    const next = orderedYears[nextIndex];
    if (next) onSelect(next.year);
  }

  return (
    <div className="lm-year-stepper" role="group" aria-label="Year">
      <Button
        variant="ghost"
        className="lm-icon-btn"
        aria-label="Previous year"
        title="Previous year"
        disabled={orderedYears.length <= 1}
        onClick={() => step(-1)}
      >
        <ChevronLeft size={16} aria-hidden="true" />
      </Button>
      <div className="lm-year-pick" ref={pickRef}>
        <button
          ref={triggerRef}
          type="button"
          className="lm-year-btn"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Year ${currentYear}${
            isArchive ? ", archive" : ""
          }. Choose a year`}
          onClick={() => setOpen((wasOpen) => !wasOpen)}
        >
          <span>{currentYear}</span>
          {isArchive && <span className="lm-year-btn__tag">archive</span>}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {open && (
          <div
            ref={menuRef}
            className="lm-popover lm-year-menu"
            role="menu"
            aria-label="Years"
          >
            {orderedYears.map((record) => {
              const active = record.year === currentYear;
              return (
                <button
                  key={record.year}
                  type="button"
                  role="menuitem"
                  aria-current={active ? "true" : undefined}
                  className={`lm-menu__item${active ? " is-active" : ""}`}
                  onClick={() => {
                    close(true);
                    onSelect(record.year);
                  }}
                >
                  <span>{record.year}</span>
                  {record.status === "archive" ? (
                    <span className="lm-menu__hint">archive</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <Button
        variant="ghost"
        className="lm-icon-btn"
        aria-label="Next year"
        title="Next year"
        disabled={orderedYears.length <= 1}
        onClick={() => step(1)}
      >
        <ChevronRight size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}

function ActionsMenu({
  items,
}: {
  items: { label: string; onSelect: () => void; danger?: boolean }[];
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) {
      wrapRef.current
        ?.querySelector<HTMLButtonElement>(".lm-actions__trigger")
        ?.focus();
    }
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    menuRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
      ?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="lm-actions" ref={wrapRef}>
      <Button
        variant="ghost"
        className="lm-icon-btn lm-actions__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Year actions"
        title="Year actions"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </Button>
      {open && (
        <div
          ref={menuRef}
          className="lm-popover lm-actions-menu"
          role="menu"
          aria-label="Year actions"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`lm-menu__item${
                item.danger ? " lm-menu__item--danger" : ""
              }`}
              onClick={() => {
                close(true);
                item.onSelect();
              }}
            >
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
