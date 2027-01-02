import "@/styles/schedule.css";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  eventsOnDate,
  findYear,
  liveDayView,
  todayLocalIso,
  yearOf,
  type DayType,
  type FixedAnchorSlot,
  type LiveBlock,
  type MapCommand,
} from "@lifequest/vault-core/map";
import {
  externalEventsOnDate,
  filterByLens,
  isCalendarDate,
  shiftLocalIsoDate,
  type ExternalCalendarEvent,
} from "@lifequest/vault-core/pure";
import { CalendarSyncPanel } from "@/components/map/CalendarSyncPanel";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/ipc";
import { useExternalCalendars } from "@/lib/useExternalCalendars";
import { useVault } from "@/state/VaultProvider";

const PX_PER_HOUR = 56;
const PX_PER_MIN = PX_PER_HOUR / 60;
const SNAP_MINUTES = 15;
const DURATION_PRESETS = [15, 30, 45, 60, 90, 120] as const;

function formatMinutes(mins: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(mins)));
  const hours = Math.floor(clamped / 60) % 24;
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function parseTimeInput(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function formatDayHeading(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(d);
}

function formatDurationBadge(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function snapTo(mins: number, step = SNAP_MINUTES): number {
  return Math.max(0, Math.min(23 * 60 + 45, Math.round(mins / step) * step));
}

function findNextOpenSlot(
  blocks: readonly LiveBlock[],
  anchors: readonly FixedAnchorSlot[],
  durationMinutes: number,
  preferredStart: number,
): number {
  const busy = [
    ...blocks.map((b) => ({ start: b.startMinutes, end: b.startMinutes + b.durationMinutes })),
    ...anchors.map((a) => ({ start: a.startMinutes, end: a.startMinutes + a.durationMinutes })),
  ].sort((a, b) => a.start - b.start);

  let cursor = snapTo(preferredStart);
  let moved = true;
  while (moved) {
    moved = false;
    for (const slot of busy) {
      if (cursor < slot.end && cursor + durationMinutes > slot.start) {
        cursor = slot.end;
        moved = true;
      }
    }
  }
  return Math.min(23 * 60, cursor);
}

type DragPreview = {
  blockId: string;
  mode: "move" | "resize";
  startMinutes: number;
  durationMinutes: number;
};

export default function DailySchedulePage() {
  const { snapshot, refresh } = useVault();
  const [params, setParams] = useSearchParams();
  const map = snapshot?.map ?? null;
  const today = todayLocalIso();

  const dateParam = params.get("date");
  const date = dateParam && isCalendarDate(dateParam) ? dateParam : today;
  const placeTaskParam = params.get("placeTask");

  const extCal = useExternalCalendars();
  const lens = useDomainLens();
  const [calendarsOpen, setCalendarsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [placeStart, setPlaceStart] = useState<number>(540);
  const [placeDuration, setPlaceDuration] = useState<number>(30);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [adHocText, setAdHocText] = useState("");
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const clockGridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setNowMinutes(now.getHours() * 60 + now.getMinutes());
    };
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const view = useMemo(() => {
    if (!map) return null;
    return liveDayView(map, date);
  }, [map, date]);

  const day = view?.day ?? null;
  const leftover = view?.leftover ?? [];

  const sortedBlocks = useMemo(() => {
    if (!day) return [];
    return [...day.blocks].sort(
      (a, b) =>
        a.startMinutes - b.startMinutes ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  }, [day]);

  // Synced external events obey the same area lens as the Life Map pages: a
  // locked or archived area's anchors never reach the clock.
  const dayExternalEvents = useMemo(
    () => filterByLens(externalEventsOnDate(extCal.events, date), lens),
    [extCal.events, date, lens],
  );

  const timedExternalEvents = useMemo(
    () =>
      dayExternalEvents.filter(
        (ev): ev is ExternalCalendarEvent & { startMinutes: number; durationMinutes: number } =>
          !ev.allDay &&
          typeof ev.startMinutes === "number" &&
          typeof ev.durationMinutes === "number",
      ),
    [dayExternalEvents],
  );

  const allDayExternalEvents = useMemo(
    () => dayExternalEvents.filter((ev) => ev.allDay || ev.startMinutes === undefined),
    [dayExternalEvents],
  );

  const dayMapEvents = useMemo(() => {
    if (!map) return [];
    const yr = findYear(map, yearOf(date));
    return yr ? eventsOnDate(yr, date) : [];
  }, [map, date]);

  const fixedAnchors: FixedAnchorSlot[] = useMemo(
    () =>
      timedExternalEvents.map((ev) => ({
        startMinutes: ev.startMinutes,
        durationMinutes: ev.durationMinutes,
      })),
    [timedExternalEvents],
  );

  const nextSlotStart = useMemo(() => {
    const base =
      sortedBlocks.length > 0
        ? Math.max(...sortedBlocks.map((b) => b.startMinutes + b.durationMinutes))
        : date === today
          ? Math.max(540, snapTo(nowMinutes))
          : 540;
    return findNextOpenSlot(sortedBlocks, fixedAnchors, 30, base);
  }, [sortedBlocks, fixedAnchors, date, today, nowMinutes]);

  // Pre-open placement if arriving from Task Manager's "+ Clock" action.
  useEffect(() => {
    if (!placeTaskParam) return;
    if (leftover.some((item) => item.id === placeTaskParam)) {
      setPlacingId(placeTaskParam);
      setPlaceStart(nextSlotStart);
      setPlaceDuration(30);
    }
  }, [placeTaskParam, leftover, nextSlotStart]);

  useEffect(() => {
    if (map && !map.liveDays[date]) {
      void (async () => {
        const result = await api().mapApply({ type: "ensureLiveDay", date });
        if (result.ok) {
          setError(null);
          await refresh();
        } else {
          setError(result.error);
        }
      })();
    }
  }, [map, date, refresh]);

  async function apply(command: MapCommand): Promise<void> {
    const result = await api().mapApply(command);
    if (result.ok) {
      setError(null);
      await refresh();
    } else {
      setError(result.error);
    }
  }

  function setActiveDate(nextIso: string) {
    setSelectedBlockId(null);
    setPlacingId(null);
    const next = new URLSearchParams(params);
    if (nextIso === today) next.delete("date");
    else next.set("date", nextIso);
    next.delete("placeTask");
    setParams(next, { replace: true });
  }

  const dayTypes: DayType[] = map?.dayTypes ?? [];
  const selectedDayTypeId = day?.dayTypeId ?? null;

  // Dynamic time-axis bounds: default 07:00–21:00, expanding cleanly if blocks sit outside.
  const { startHour, endHour } = useMemo(() => {
    let minM = 7 * 60;
    let maxM = 21 * 60;
    for (const b of sortedBlocks) {
      minM = Math.min(minM, b.startMinutes);
      maxM = Math.max(maxM, b.startMinutes + b.durationMinutes);
    }
    for (const ev of timedExternalEvents) {
      minM = Math.min(minM, ev.startMinutes);
      maxM = Math.max(maxM, ev.startMinutes + ev.durationMinutes);
    }
    const sh = Math.max(0, Math.floor(minM / 60));
    const eh = Math.min(24, Math.max(sh + 8, Math.ceil(maxM / 60) + 1));
    return { startHour: sh, endHour: eh };
  }, [sortedBlocks, timedExternalEvents]);

  const axisStartMinutes = startHour * 60;
  const totalHours = endHour - startHour;
  const hours = useMemo(
    () => Array.from({ length: totalHours }, (_, i) => startHour + i),
    [startHour, totalHours],
  );

  const scheduledMinutes = useMemo(
    () => sortedBlocks.reduce((acc, b) => acc + b.durationMinutes, 0),
    [sortedBlocks],
  );

  const tasksById = useMemo(
    () => new Map((map?.tasks ?? []).map((t) => [t.id, t])),
    [map?.tasks],
  );

  const areaNameBySlug = useMemo(
    () => new Map((snapshot?.domains ?? []).map((d) => [d.slug, d.meta.name])),
    [snapshot?.domains],
  );

  const taskLeftover = useMemo(
    () => leftover.filter((item) => item.kind === "task"),
    [leftover],
  );
  const templateLeftover = useMemo(
    () =>
      leftover.filter(
        (item) => item.kind === "stored" && item.source.type === "template",
      ),
    [leftover],
  );
  const adHocLeftover = useMemo(
    () =>
      leftover.filter(
        (item) => item.kind === "stored" && item.source.type === "ad-hoc",
      ),
    [leftover],
  );

  function handleTypeChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value;
    void apply({
      type: "setLiveDayType",
      date,
      dayTypeId: value === "" ? null : value,
    });
  }

  function handleOpenPlace(id: string) {
    setPlacingId(id);
    setPlaceStart(nextSlotStart);
    setPlaceDuration(30);
  }

  function handleQuickSlot(item: { id: string; kind: "stored" | "task" }) {
    const start = findNextOpenSlot(sortedBlocks, fixedAnchors, 30, nextSlotStart);
    if (item.kind === "task") {
      void apply({
        type: "placeLiveBlock",
        date,
        taskId: item.id,
        startMinutes: start,
        durationMinutes: 30,
        anchors: fixedAnchors,
      });
    } else {
      void apply({
        type: "placeLiveBlock",
        date,
        leftoverId: item.id,
        startMinutes: start,
        durationMinutes: 30,
        anchors: fixedAnchors,
      });
    }
    setPlacingId(null);
  }

  function handlePlaceConfirm(item: { id: string; kind: "stored" | "task" }) {
    const start = Math.max(0, Math.round(placeStart));
    const dur = Math.max(1, Math.round(placeDuration));
    if (item.kind === "task") {
      void apply({
        type: "placeLiveBlock",
        date,
        taskId: item.id,
        startMinutes: start,
        durationMinutes: dur,
        anchors: fixedAnchors,
      });
    } else {
      void apply({
        type: "placeLiveBlock",
        date,
        leftoverId: item.id,
        startMinutes: start,
        durationMinutes: dur,
        anchors: fixedAnchors,
      });
    }
    setPlacingId(null);
  }

  function handleCompleteLeftover(item: {
    id: string;
    kind: "stored" | "task";
    done: boolean;
  }) {
    if (item.kind === "task") {
      void apply({
        type: "updateTask",
        id: item.id,
        column: item.done ? "today" : "done",
      });
    } else {
      void apply({
        type: "completeLiveLeftover",
        date,
        leftoverId: item.id,
      });
    }
  }

  function handleCompleteBlock(blockId: string) {
    void apply({ type: "completeLiveBlock", date, blockId });
  }

  function handleUnplaceBlock(blockId: string) {
    if (selectedBlockId === blockId) setSelectedBlockId(null);
    void apply({ type: "unplaceLiveBlock", date, blockId });
  }

  function handleUpdateBlock(
    blockId: string,
    patch: { startMinutes?: number; durationMinutes?: number },
  ) {
    void apply({
      type: "updateLiveBlock",
      date,
      blockId,
      ...patch,
      anchors: fixedAnchors,
    });
  }

  function handleAddAdHoc(e?: FormEvent) {
    e?.preventDefault();
    const text = adHocText.trim();
    if (!text) return;
    void apply({ type: "addLiveAdHoc", date, text });
    setAdHocText("");
  }

  function handleClockSlotClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!placingId) return;
    const target = e.target as HTMLElement;
    if (target.closest(".schedule-block") || target.closest(".schedule-ext-block")) {
      return;
    }
    const grid = clockGridRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const offsetY = Math.max(0, e.clientY - rect.top);
    const clickedMins = snapTo(axisStartMinutes + offsetY / PX_PER_MIN);
    setPlaceStart(clickedMins);
  }

  function startBlockDrag(
    e: ReactPointerEvent<HTMLElement>,
    block: LiveBlock,
    mode: "move" | "resize",
  ) {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    if (mode === "move" && el.closest("button, input, select, label")) return;
    e.preventDefault();
    e.stopPropagation();

    const originY = e.clientY;
    const origStart = block.startMinutes;
    const origDur = block.durationMinutes;
    let moved = false;
    let latestStart = origStart;
    let latestDur = origDur;

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - originY;
      if (!moved && Math.abs(dy) < 5) return;
      moved = true;
      const deltaMins = Math.round(dy / PX_PER_MIN / SNAP_MINUTES) * SNAP_MINUTES;
      if (mode === "move") {
        latestStart = Math.max(0, Math.min(23 * 60 + 45, origStart + deltaMins));
        latestDur = origDur;
      } else {
        latestStart = origStart;
        latestDur = Math.max(15, Math.min(12 * 60, origDur + deltaMins));
      }
      setDragPreview({
        blockId: block.id,
        mode,
        startMinutes: latestStart,
        durationMinutes: latestDur,
      });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setDragPreview(null);
      if (moved && (latestStart !== origStart || latestDur !== origDur)) {
        handleUpdateBlock(block.id, {
          startMinutes: latestStart,
          durationMinutes: latestDur,
        });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  const selectedBlock = useMemo(
    () => sortedBlocks.find((b) => b.id === selectedBlockId) ?? null,
    [sortedBlocks, selectedBlockId],
  );

  if (snapshot?.mapError && !snapshot.map) {
    return (
      <p className="form-error" role="alert">
        {snapshot.mapError}
      </p>
    );
  }

  const enabledCalendars = extCal.calendars.filter((c) => c.enabled);
  const nowVisible =
    date === today &&
    nowMinutes >= axisStartMinutes &&
    nowMinutes <= endHour * 60;

  return (
    <div className="schedule studio-sheet" data-testid="daily-schedule-page">
      <header className="schedule__head studio-sheet__head">
        <div className="schedule__heading">
          <WingEyebrow page="Daily Schedule" />
          <h1 className="studio-sheet__title" data-testid="schedule-date-heading">
            {formatDayHeading(date)}
          </h1>
          <p className="studio-sheet__lead">
            Drag blocks on the clock or extend a bottom edge — later blocks cascade
            around fixed calendar anchors.
          </p>
        </div>

        <div className="schedule__controls studio-sheet__actions">
          <button
            type="button"
            className={`schedule__sync-pill${enabledCalendars.length > 0 ? " is-connected" : ""}`}
            onClick={() => setCalendarsOpen((v) => !v)}
            aria-expanded={calendarsOpen}
            data-testid="schedule-calendars-toggle"
          >
            <Calendar size={13} aria-hidden />
            {enabledCalendars.length > 0
              ? `${enabledCalendars.length} calendar${enabledCalendars.length === 1 ? "" : "s"}`
              : "Connect calendars"}
          </button>

          {enabledCalendars.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              disabled={extCal.syncing}
              onClick={() => void extCal.syncCalendars()}
              aria-label="Sync external calendars"
              data-testid="schedule-calendars-sync"
            >
              <RefreshCw
                size={13}
                className={extCal.syncing ? "spin" : undefined}
                aria-hidden
              />
            </Button>
          ) : null}

          <div
            className="ui-segmented schedule__date-nav"
            role="group"
            aria-label="Schedule date navigation"
          >
            <button
              type="button"
              className="ui-segmented__option"
              aria-label="Previous day"
              onClick={() => setActiveDate(shiftLocalIsoDate(date, -1) ?? date)}
              data-testid="schedule-prev-day"
            >
              <ChevronLeft size={14} aria-hidden />
            </button>
            <button
              type="button"
              className={`ui-segmented__option${date === today ? " is-active" : ""}`}
              onClick={() => setActiveDate(today)}
              data-testid="schedule-today-btn"
            >
              {date === today ? "Today" : date}
            </button>
            <button
              type="button"
              className="ui-segmented__option"
              aria-label="Next day"
              onClick={() => setActiveDate(shiftLocalIsoDate(date, 1) ?? date)}
              data-testid="schedule-next-day"
            >
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>

          <select
            aria-label="Day type"
            className="schedule__daytype-select"
            value={selectedDayTypeId ?? ""}
            onChange={handleTypeChange}
            data-testid="schedule-daytype-select"
          >
            <option value="">Day type: None</option>
            {dayTypes.map((dt) => (
              <option key={dt.id} value={dt.id}>
                Day type: {dt.name}
              </option>
            ))}
            {selectedDayTypeId &&
              !dayTypes.some((dt) => dt.id === selectedDayTypeId) && (
                <option value={selectedDayTypeId}>
                  {selectedDayTypeId} (missing)
                </option>
              )}
          </select>
        </div>
      </header>

      {calendarsOpen && snapshot ? (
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
      ) : null}

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {allDayExternalEvents.length > 0 || dayMapEvents.length > 0 ? (
        <div className="schedule__allday" data-testid="schedule-allday-strip">
          <span className="schedule__allday-label">All day</span>
          <div className="schedule__allday-chips">
            {dayMapEvents.map((ev) => (
              <span key={ev.id} className="schedule__allday-chip">
                {ev.title} · Life Map
              </span>
            ))}
            {allDayExternalEvents.map((ev) => (
              <span
                key={ev.id}
                className="schedule__allday-chip schedule__allday-chip--ext"
                style={{ borderLeftColor: `var(--map-${ev.color})` }}
              >
                {ev.title} · {ev.calendarName}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="schedule-desk">
        {/* Left: Time-Axis Visual Clock */}
        <section
          className="studio-panel schedule-clock"
          aria-labelledby="schedule-clock-heading"
          data-testid="schedule-clock-panel"
        >
          <div className="studio-panel__head schedule-clock__head">
            <h2 id="schedule-clock-heading">
              <Clock size={14} aria-hidden />
              <span>
                Clock · {formatMinutes(axisStartMinutes)}–{formatMinutes(endHour * 60)}
              </span>
            </h2>
            <div className="schedule-clock__summary">
              {timedExternalEvents.length > 0 ? (
                <span className="schedule-chip schedule-chip--ext">
                  {timedExternalEvents.length} external
                </span>
              ) : null}
              <span className="schedule-chip schedule-chip--accent">
                {formatDurationBadge(scheduledMinutes)} planned
              </span>
              <span className="studio-panel__count">{sortedBlocks.length}</span>
            </div>
          </div>

          {selectedBlock ? (
            <div className="schedule-inspector" data-testid="schedule-block-editor">
              <div className="schedule-inspector__title">
                <strong>{selectedBlock.text}</strong>
                <span className="muted">
                  {formatMinutes(selectedBlock.startMinutes)}–
                  {formatMinutes(
                    selectedBlock.startMinutes + selectedBlock.durationMinutes,
                  )}
                </span>
              </div>
              <div className="schedule-inspector__controls">
                <label className="schedule-inspector__field">
                  <span>Start</span>
                  <input
                    type="time"
                    value={formatMinutes(selectedBlock.startMinutes)}
                    aria-label="Block start time"
                    data-testid="schedule-edit-start"
                    onChange={(e) => {
                      const mins = parseTimeInput(e.target.value);
                      if (mins !== null) {
                        handleUpdateBlock(selectedBlock.id, { startMinutes: mins });
                      }
                    }}
                  />
                </label>
                <label className="schedule-inspector__field">
                  <span>Minutes</span>
                  <input
                    type="number"
                    min={5}
                    max={720}
                    step={5}
                    value={selectedBlock.durationMinutes}
                    aria-label="Block duration minutes"
                    data-testid="schedule-edit-duration"
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isInteger(val) && val >= 5) {
                        handleUpdateBlock(selectedBlock.id, { durationMinutes: val });
                      }
                    }}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    handleUpdateBlock(selectedBlock.id, {
                      durationMinutes: Math.max(15, selectedBlock.durationMinutes - 15),
                    })
                  }
                  data-testid="schedule-nudge-minus"
                >
                  −15m
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    handleUpdateBlock(selectedBlock.id, {
                      durationMinutes: selectedBlock.durationMinutes + 15,
                    })
                  }
                  data-testid="schedule-nudge-plus"
                >
                  +15m
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => handleUnplaceBlock(selectedBlock.id)}
                  data-testid="schedule-editor-unplace"
                >
                  <Undo2 size={13} aria-hidden /> Unplace
                </Button>
              </div>
            </div>
          ) : null}

          <div className="schedule-clock__scroll">
            <div
              ref={clockGridRef}
              className={`schedule-axis${placingId ? " is-picking" : ""}`}
              style={{ height: `${totalHours * PX_PER_HOUR}px` }}
              onClick={handleClockSlotClick}
            >
              {hours.map((hour, idx) => (
                <div
                  key={hour}
                  className="schedule-axis__hour"
                  style={{ top: `${idx * PX_PER_HOUR}px`, height: `${PX_PER_HOUR}px` }}
                >
                  <span className="schedule-axis__label">
                    {String(hour).padStart(2, "0")}:00
                  </span>
                </div>
              ))}

              {nowVisible ? (
                <div
                  className="schedule-axis__now"
                  style={{ top: `${(nowMinutes - axisStartMinutes) * PX_PER_MIN}px` }}
                >
                  <span className="schedule-axis__now-dot" aria-hidden />
                  <span className="schedule-axis__now-tag">
                    {formatMinutes(nowMinutes)}
                  </span>
                </div>
              ) : null}

              {/* Fixed read-only external calendar anchors */}
              {timedExternalEvents.map((ev) => {
                const top = (ev.startMinutes - axisStartMinutes) * PX_PER_MIN;
                const height = Math.max(24, ev.durationMinutes * PX_PER_MIN - 2);
                return (
                  <div
                    key={ev.id}
                    className="schedule-ext-block"
                    data-testid="schedule-ext-block"
                    style={{
                      top: `${top}px`,
                      height: `${height}px`,
                      borderLeftColor: `var(--map-${ev.color})`,
                    }}
                    title={`${ev.title} (${ev.calendarName} · read-only)`}
                  >
                    <div className="schedule-ext-block__main">
                      <span className="schedule-ext-block__title">{ev.title}</span>
                      <span className="schedule-ext-block__meta">
                        {formatMinutes(ev.startMinutes)}–
                        {formatMinutes(ev.startMinutes + ev.durationMinutes)} ·{" "}
                        {ev.calendarName}
                        {ev.location ? ` · ${ev.location}` : ""}
                      </span>
                    </div>
                    <span className="schedule-ext-block__badge">
                      <Lock size={10} aria-hidden />
                      {ev.provider === "google" ? "Google" : "ICS"}
                    </span>
                  </div>
                );
              })}

              {/* Local scheduled blocks */}
              {sortedBlocks.map((block) => {
                const preview =
                  dragPreview?.blockId === block.id ? dragPreview : null;
                const displayStart = preview?.startMinutes ?? block.startMinutes;
                const displayDur = preview?.durationMinutes ?? block.durationMinutes;
                const top = (displayStart - axisStartMinutes) * PX_PER_MIN;
                const height = Math.max(24, displayDur * PX_PER_MIN - 2);
                const isSelected = selectedBlockId === block.id;
                const sourceKind = block.source.type;
                const linkedTask =
                  block.source.type === "task"
                    ? tasksById.get(block.source.taskId)
                    : undefined;
                const areaLabel = linkedTask?.links.domainSlug
                  ? areaNameBySlug.get(linkedTask.links.domainSlug)
                  : null;

                return (
                  <article
                    key={block.id}
                    className={`schedule-block schedule-block--${sourceKind}${
                      displayDur <= 35 ? " schedule-block--compact" : ""
                    }${block.done ? " is-done" : ""}${
                      isSelected ? " is-selected" : ""
                    }${preview ? " is-dragging" : ""}`}
                    data-testid="schedule-block"
                    data-block-id={block.id}
                    style={{ top: `${top}px`, height: `${height}px` }}
                    onPointerDown={(e) => startBlockDrag(e, block, "move")}
                    onClick={() =>
                      setSelectedBlockId((cur) => (cur === block.id ? null : block.id))
                    }
                  >
                    <div className="schedule-block__body">
                      <button
                        type="button"
                        className={`schedule-check${block.done ? " is-checked" : ""}`}
                        aria-label={`Mark "${block.text}" ${block.done ? "not done" : "done"}`}
                        aria-pressed={block.done}
                        data-testid="schedule-block-done"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCompleteBlock(block.id);
                        }}
                      >
                        {block.done ? <Check size={11} aria-hidden /> : null}
                      </button>
                      <div className="schedule-block__text">
                        <span className="schedule-block__title">{block.text}</span>
                        <span className="schedule-block__meta">
                          {formatMinutes(displayStart)}–
                          {formatMinutes(displayStart + displayDur)} ·{" "}
                          {formatDurationBadge(displayDur)}
                          {sourceKind === "task"
                            ? ` · Task${areaLabel ? ` · ${areaLabel}` : ""}`
                            : sourceKind === "template"
                              ? " · Day template"
                              : " · Ad-hoc"}
                        </span>
                      </div>
                    </div>
                    <div className="schedule-block__actions">
                      <button
                        type="button"
                        className="schedule-block__unplace"
                        title="Return to Unplaced Pool"
                        aria-label={`Unplace ${block.text}`}
                        data-testid="schedule-block-unplace"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUnplaceBlock(block.id);
                        }}
                      >
                        <Undo2 size={12} aria-hidden />
                      </button>
                    </div>
                    <div
                      className="schedule-block__resize"
                      title="Drag to resize duration"
                      onPointerDown={(e) => startBlockDrag(e, block, "resize")}
                    />
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: Structured Unplaced Pool */}
        <section
          className="studio-panel schedule-pool"
          aria-labelledby="schedule-leftover-heading"
          data-testid="schedule-pool-panel"
        >
          <div className="studio-panel__head">
            <h2 id="schedule-leftover-heading">Unplaced Pool</h2>
            <span className="studio-panel__count">{leftover.length}</span>
          </div>

          <div className="schedule-pool__groups">
            <PoolGroup
              title="Today's Tasks (from Act)"
              emptyText="No unplaced Today tasks."
              items={taskLeftover}
              placingId={placingId}
              placeStart={placeStart}
              placeDuration={placeDuration}
              nextSlotStart={nextSlotStart}
              onPlaceStartChange={setPlaceStart}
              onPlaceDurationChange={setPlaceDuration}
              onOpenPlace={handleOpenPlace}
              onQuickSlot={handleQuickSlot}
              onConfirmPlace={handlePlaceConfirm}
              onCancelPlace={() => setPlacingId(null)}
              onToggleDone={handleCompleteLeftover}
              subtitleOf={(item) => {
                const task = tasksById.get(item.id);
                const area = task?.links.domainSlug
                  ? areaNameBySlug.get(task.links.domainSlug)
                  : null;
                return area ?? null;
              }}
            />

            <PoolGroup
              title="Day Type Template"
              emptyText={
                selectedDayTypeId
                  ? "All template items are placed."
                  : "Pick a day type above to load its template."
              }
              items={templateLeftover}
              placingId={placingId}
              placeStart={placeStart}
              placeDuration={placeDuration}
              nextSlotStart={nextSlotStart}
              onPlaceStartChange={setPlaceStart}
              onPlaceDurationChange={setPlaceDuration}
              onOpenPlace={handleOpenPlace}
              onQuickSlot={handleQuickSlot}
              onConfirmPlace={handlePlaceConfirm}
              onCancelPlace={() => setPlacingId(null)}
              onToggleDone={handleCompleteLeftover}
            />

            <PoolGroup
              title="Ad-hoc"
              emptyText="No ad-hoc items yet."
              items={adHocLeftover}
              placingId={placingId}
              placeStart={placeStart}
              placeDuration={placeDuration}
              nextSlotStart={nextSlotStart}
              onPlaceStartChange={setPlaceStart}
              onPlaceDurationChange={setPlaceDuration}
              onOpenPlace={handleOpenPlace}
              onQuickSlot={handleQuickSlot}
              onConfirmPlace={handlePlaceConfirm}
              onCancelPlace={() => setPlacingId(null)}
              onToggleDone={handleCompleteLeftover}
              onDeleteAdHoc={(id) =>
                void apply({ type: "deleteLiveAdHoc", date, leftoverId: id })
              }
            />
          </div>

          <form
            className="schedule-pool__add"
            onSubmit={handleAddAdHoc}
            data-testid="schedule-adhoc-form"
          >
            <input
              type="text"
              value={adHocText}
              onChange={(e) => setAdHocText(e.target.value)}
              placeholder="Add untimed item to this day…"
              aria-label="Add schedule item"
              data-testid="schedule-adhoc-input"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!adHocText.trim()}
              data-testid="schedule-adhoc-submit"
            >
              <Plus size={14} aria-hidden /> Add
            </Button>
          </form>
        </section>
      </div>
    </div>
  );
}

type PoolItem = {
  id: string;
  text: string;
  done: boolean;
  kind: "stored" | "task";
};

function PoolGroup({
  title,
  emptyText,
  items,
  placingId,
  placeStart,
  placeDuration,
  nextSlotStart,
  onPlaceStartChange,
  onPlaceDurationChange,
  onOpenPlace,
  onQuickSlot,
  onConfirmPlace,
  onCancelPlace,
  onToggleDone,
  onDeleteAdHoc,
  subtitleOf,
}: {
  title: string;
  emptyText: string;
  items: PoolItem[];
  placingId: string | null;
  placeStart: number;
  placeDuration: number;
  nextSlotStart: number;
  onPlaceStartChange: (mins: number) => void;
  onPlaceDurationChange: (mins: number) => void;
  onOpenPlace: (id: string) => void;
  onQuickSlot: (item: PoolItem) => void;
  onConfirmPlace: (item: PoolItem) => void;
  onCancelPlace: () => void;
  onToggleDone: (item: PoolItem) => void;
  onDeleteAdHoc?: (id: string) => void;
  subtitleOf?: (item: PoolItem) => string | null;
}) {
  return (
    <div className="schedule-group">
      <div className="schedule-group__head">
        <h3>{title}</h3>
        <span className="schedule-group__count">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="muted schedule-group__empty">{emptyText}</p>
      ) : (
        <ul className="schedule-group__list">
          {items.map((item) => {
            const sub = subtitleOf?.(item);
            const isPlacing = placingId === item.id;
            return (
              <li
                key={item.id}
                className={`schedule-pool-row${item.done ? " is-done" : ""}${
                  isPlacing ? " is-placing" : ""
                }`}
                data-testid="schedule-pool-item"
                data-item-id={item.id}
              >
                <div className="schedule-pool-row__top">
                  <button
                    type="button"
                    className={`schedule-check${item.done ? " is-checked" : ""}`}
                    aria-label={`Mark "${item.text}" ${item.done ? "not done" : "done"}`}
                    aria-pressed={item.done}
                    onClick={() => onToggleDone(item)}
                  >
                    {item.done ? <Check size={11} aria-hidden /> : null}
                  </button>
                  <div className="schedule-pool-row__text">
                    <span className="schedule-pool-row__title">{item.text}</span>
                    {sub ? (
                      <span className="schedule-pool-row__sub muted">{sub}</span>
                    ) : null}
                  </div>
                  <div className="schedule-pool-row__actions">
                    {onDeleteAdHoc ? (
                      <button
                        type="button"
                        className="schedule-icon-btn"
                        aria-label={`Remove ${item.text}`}
                        onClick={() => onDeleteAdHoc(item.id)}
                      >
                        <Trash2 size={13} aria-hidden />
                      </button>
                    ) : null}
                    {!isPlacing ? (
                      <>
                        <Button
                          type="button"
                          variant="primary"
                          className="schedule-slot-btn"
                          onClick={() => onQuickSlot(item)}
                          data-testid="schedule-quick-slot"
                          title={`Place at next open slot (${formatMinutes(nextSlotStart)})`}
                        >
                          Slot {formatMinutes(nextSlotStart)}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="schedule-slot-btn"
                          onClick={() => onOpenPlace(item.id)}
                          data-testid="schedule-place-open"
                        >
                          Pick…
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>

                {isPlacing ? (
                  <div className="schedule-place-bar" data-testid="schedule-place-bar">
                    <label>
                      <span>Start</span>
                      <input
                        type="time"
                        value={formatMinutes(placeStart)}
                        aria-label="Start time"
                        data-testid="schedule-place-start"
                        onChange={(e) => {
                          const mins = parseTimeInput(e.target.value);
                          if (mins !== null) onPlaceStartChange(mins);
                        }}
                      />
                    </label>
                    <label>
                      <span>Duration</span>
                      <select
                        value={placeDuration}
                        aria-label="Duration"
                        data-testid="schedule-place-duration"
                        onChange={(e) => onPlaceDurationChange(Number(e.target.value))}
                      >
                        {DURATION_PRESETS.map((m) => (
                          <option key={m} value={m}>
                            {formatDurationBadge(m)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => onConfirmPlace(item)}
                      data-testid="schedule-place-confirm"
                    >
                      Place
                    </Button>
                    <Button type="button" variant="ghost" onClick={onCancelPlace}>
                      Cancel
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
