import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, GripVertical, X } from "lucide-react";
import {
  addDays,
  eventsOnDate,
  mondayOnOrBefore,
  resolveWeek,
  todayLocalIso,
} from "@lifequest/vault-core/map";
import type {
  DayType,
  GridBlock,
  MapEvent,
  Priority,
  ResolvedWeek,
  StoreState,
  WeekItem,
  Weekday,
  YearRecord,
} from "@lifequest/vault-core/map";
import { filterByLens } from "@lifequest/vault-core/pure";
import { eventMarkColor } from "@/components/map/eventColor";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { Button } from "@/components/ui/Button";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/SegmentedControl";
import { useVault } from "@/state/VaultProvider";
import {
  DayTypePicker,
  InlineText,
  moveItem,
  WEEKDAYS,
  type OnCommand,
} from "./DefaultWeek";
import { weekOptions } from "./weekList";

type Props = {
  state: StoreState;
  year: YearRecord;
  onCommand: OnCommand;
};

type WeekMode = "checklist" | "time-blocks";

const MODE_OPTIONS: SegmentedOption<WeekMode>[] = [
  { value: "checklist", label: "Checklist" },
  { value: "time-blocks", label: "Time blocks" },
];

const PRIORITY_ORDER: Priority[] = ["optional", "semi-optional", "required"];

const PRIORITY_GLYPH: Record<Priority, string> = {
  optional: "○",
  "semi-optional": "◐",
  required: "●",
};

const PRIORITY_LABEL: Record<Priority, string> = {
  optional: "optional",
  "semi-optional": "semi-optional",
  required: "required",
};

function nextPriority(priority: Priority): Priority {
  const index = PRIORITY_ORDER.indexOf(priority);
  return PRIORITY_ORDER[(index + 1) % PRIORITY_ORDER.length];
}

const GRID_START = 360;
const GRID_END = 1320;
const SLOT = 30;

const SLOTS: number[] = [];
for (let m = GRID_START; m < GRID_END; m += SLOT) SLOTS.push(m);

type QuickPick = {
  weekday: Weekday;
  start: number;
  left: number;
  top: number;
  width: number;
};

function typesFor(state: StoreState, year: YearRecord): DayType[] {
  if (year.status === "archive" && year.snapshot) return year.snapshot.dayTypes;
  return state.dayTypes;
}

function defaultMonday(year: number): string {
  const opts = weekOptions(year);
  const todayMonday = mondayOnOrBefore(todayLocalIso());
  if (opts.some((o) => o.monday === todayMonday)) return todayMonday;
  return opts[0]?.monday ?? "";
}

function formatMinutes(m: number): string {
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function blockAt(
  grid: GridBlock[],
  weekday: Weekday,
  start: number,
): GridBlock | undefined {
  return grid.find(
    (b) =>
      b.weekday === weekday &&
      start >= b.startMinutes &&
      start < b.startMinutes + b.durationMinutes,
  );
}

function itemLabel(week: ResolvedWeek, itemId: string): string {
  for (const day of week.days) {
    const found = day.find((i) => i.id === itemId);
    if (found) return found.text;
  }
  return week.weeklyItems.find((i) => i.id === itemId)?.text ?? itemId;
}

function weekEvents(year: YearRecord, monday: string): MapEvent[] {
  const seen = new Map<string, MapEvent>();
  for (let i = 0; i < 7; i++) {
    for (const event of eventsOnDate(year, addDays(monday, i))) {
      seen.set(event.id, event);
    }
  }
  return [...seen.values()];
}

function quickPickItems(
  week: ResolvedWeek,
  weekday: Weekday,
): { id: string; text: string; tag: string }[] {
  return [
    ...week.days[weekday].map((i) => ({ id: i.id, text: i.text, tag: "" })),
    ...week.weeklyItems.map((i) => ({ id: i.id, text: i.text, tag: "Weekly" })),
  ];
}

export function RealWeek({ state, year, onCommand }: Props) {
  const { snapshot } = useVault();
  const lens = useDomainLens();
  const domains = snapshot?.domains ?? [];
  const readOnly = year.status === "archive";
  const types = typesFor(state, year);
  const options = useMemo(() => weekOptions(year.year), [year.year]);
  const [monday, setMonday] = useState(() => defaultMonday(year.year));
  const [mode, setMode] = useState<WeekMode>("checklist");
  const [placingId, setPlacingId] = useState("");
  const [quickPick, setQuickPick] = useState<QuickPick | null>(null);
  const [weekMenuOpen, setWeekMenuOpen] = useState(false);
  const weekNavRef = useRef<HTMLDivElement | null>(null);
  const quickPickRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMonday(defaultMonday(year.year));
    setPlacingId("");
    setQuickPick(null);
  }, [year.year]);

  useEffect(() => {
    setPlacingId("");
    setQuickPick(null);
  }, [monday]);

  useEffect(() => {
    if (!weekMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!weekNavRef.current?.contains(event.target as Node)) {
        setWeekMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setWeekMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [weekMenuOpen]);

  useEffect(() => {
    if (!quickPick) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!quickPickRef.current?.contains(event.target as Node)) {
        setQuickPick(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setQuickPick(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [quickPick]);

  const week = monday ? resolveWeek(state, year.year, monday) : null;
  const events = monday
    ? filterByLens(weekEvents(year, monday), lens)
        .slice()
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || a.title.localeCompare(b.title),
        )
    : [];

  const placeable = week
    ? [
        ...week.days.flatMap((items, di) =>
          items.map((i) => ({
            id: i.id,
            text: i.text,
            tag: WEEKDAYS[di].short,
          })),
        ),
        ...week.weeklyItems.map((i) => ({
          id: i.id,
          text: i.text,
          tag: "Weekly",
        })),
      ]
    : [];

  const weekIndex = options.findIndex((o) => o.monday === monday);

  function stepWeek(dir: -1 | 1) {
    const next = options[weekIndex + dir];
    if (next) setMonday(next.monday);
  }

  function openQuickPick(weekday: Weekday, start: number, trigger: HTMLElement) {
    const rect = trigger.getBoundingClientRect();
    const width = 208;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const estimated = 220;
    const below = rect.bottom + 4;
    const top =
      below + estimated > vh - 8 ? Math.max(8, rect.top - estimated - 4) : below;
    setQuickPick({ weekday, start, left, top, width });
  }

  return (
    <section className="bp-section">
      <div className="bp-toolbar">
        <div className="bp-week-nav" ref={weekNavRef}>
          <Button
            variant="ghost"
            className="bp-icon-btn"
            aria-label="Previous week"
            disabled={weekIndex <= 0}
            onClick={() => stepWeek(-1)}
          >
            <ChevronLeft size={15} aria-hidden />
          </Button>
          <button
            type="button"
            className="bp-week-nav__range"
            aria-haspopup="listbox"
            aria-expanded={weekMenuOpen}
            onClick={() => setWeekMenuOpen((was) => !was)}
          >
            {monday ? `${monday} – ${addDays(monday, 6)}` : "No weeks"}
          </button>
          <Button
            variant="ghost"
            className="bp-icon-btn"
            aria-label="Next week"
            disabled={weekIndex < 0 || weekIndex >= options.length - 1}
            onClick={() => stepWeek(1)}
          >
            <ChevronRight size={15} aria-hidden />
          </Button>
          {weekMenuOpen && (
            <div className="bp-week-nav__menu" role="listbox" aria-label="Week">
              {options.map((opt) => (
                <button
                  key={opt.monday}
                  type="button"
                  role="option"
                  aria-selected={opt.monday === monday}
                  className={`bp-picker__option${
                    opt.monday === monday ? " is-selected" : ""
                  }`}
                  onClick={() => {
                    setMonday(opt.monday);
                    setWeekMenuOpen(false);
                  }}
                >
                  <span className="bp-picker__name">{opt.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {week && (
          <span
            className={`bp-badge ${
              week.inheriting ? "is-inheriting" : "is-detached"
            }`}
          >
            {week.inheriting ? "Following default" : "Customized"}
          </span>
        )}
        {week && !week.inheriting && !readOnly && (
          <Button
            variant="ghost"
            className="bp-btn-sm"
            onClick={() => {
              void onCommand({ type: "resetWeek", year: year.year, monday });
            }}
          >
            Reset
          </Button>
        )}
        <div className="bp-toolbar__spacer" />
        <SegmentedControl
          value={mode}
          options={MODE_OPTIONS}
          onChange={setMode}
          ariaLabel="Week view"
          size="sm"
        />
      </div>

      {events.length > 0 && (
        <div className="bp-events">
          <span className="bp-events__label">Events this week</span>
          <ul className="bp-events__list">
            {events.map((event) => (
              <li key={event.id} className="bp-event-pill">
                <span
                  className="event-mark"
                  style={{
                    background: eventMarkColor(event.domainSlug, domains),
                  }}
                  aria-hidden
                />
                <span className="bp-event-pill__date">{event.date}</span>
                <span>{event.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {week && mode === "checklist" && (
        <>
          <div className="bp-week-grid">
            {WEEKDAYS.map(({ label, short, value }) => {
              const dayTypeId = week.dayTypeByWeekday[value] ?? null;
              const type = dayTypeId
                ? types.find((t) => t.id === dayTypeId) ?? null
                : null;
              return (
                <div
                  key={value}
                  className={`bp-day-card${type ? " has-type" : ""}`}
                >
                  {type && (
                    <span
                      className="bp-day-card__accent"
                      data-map-color={type.color}
                      aria-hidden
                    />
                  )}
                  <span className="bp-day-card__weekday">
                    {short.toUpperCase()}
                  </span>
                  <DayTypePicker
                    types={types}
                    value={dayTypeId}
                    disabled={readOnly}
                    align={value >= 5 ? "end" : "start"}
                    label={`${label} day type`}
                    onChange={(nextId) => {
                      void onCommand({
                        type: "setWeekDayType",
                        year: year.year,
                        monday,
                        weekday: value,
                        dayTypeId: nextId,
                      });
                    }}
                  />
                  <WeekItemsEditor
                    items={week.days[value]}
                    prioritiesActive={week.prioritiesActive}
                    readOnly={readOnly}
                    ariaLabel="New checklist item"
                    onChange={(items) => {
                      void onCommand({
                        type: "setWeekDayItems",
                        year: year.year,
                        monday,
                        weekday: value,
                        items,
                      });
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="bp-panel">
            <h2 className="bp-panel__title">Weekly-only items</h2>
            <WeekItemsEditor
              items={week.weeklyItems}
              prioritiesActive={week.prioritiesActive}
              readOnly={readOnly}
              ariaLabel="New weekly item"
              onChange={(items) => {
                void onCommand({
                  type: "setWeekWeeklyItems",
                  year: year.year,
                  monday,
                  items,
                });
              }}
            />
          </div>
        </>
      )}

      {week && mode === "time-blocks" && (
        <div className="bp-blocks">
          <div className="bp-chips" role="group" aria-label="Items to place">
            {placeable.length === 0 ? (
              <p className="bp-empty">
                No items to place yet. Add checklist items first.
              </p>
            ) : (
              placeable.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`bp-chip${placingId === p.id ? " is-active" : ""}`}
                  aria-pressed={placingId === p.id}
                  disabled={readOnly}
                  onClick={() =>
                    setPlacingId((cur) => (cur === p.id ? "" : p.id))
                  }
                >
                  <span className="bp-chip__tag">{p.tag}</span>
                  <span className="bp-chip__text">{p.text}</span>
                </button>
              ))
            )}
          </div>
          <p className="bp-hint">
            06:00–22:00 in 30-minute slots. Pick an item, then click a slot to
            place it. Click a block to clear it.
          </p>
          <div className="bp-grid-wrap">
            <div className="bp-grid" role="grid" aria-label="Week time blocks">
              <div className="bp-grid__head">
                <div className="bp-grid__time" />
                {WEEKDAYS.map((d) => (
                  <div key={d.value} className="bp-grid__day">
                    {d.short}
                  </div>
                ))}
              </div>
              {SLOTS.map((start) => (
                <div key={start} className="bp-grid__row">
                  <div className="bp-grid__time">{formatMinutes(start)}</div>
                  {WEEKDAYS.map((d) => {
                    const block = blockAt(week.grid, d.value, start);
                    const isStart = block?.startMinutes === start;
                    const label = block ? itemLabel(week, block.itemId) : "";
                    return (
                      <div key={d.value} className="bp-grid__cell">
                        <button
                          type="button"
                          className={`bp-grid__slot${
                            block ? " is-block" : ""
                          }${isStart ? " is-start" : ""}`}
                          disabled={readOnly}
                          aria-label={
                            block
                              ? `Clear ${label} at ${formatMinutes(start)} ${d.short}`
                              : placingId
                                ? `Place at ${formatMinutes(start)} ${d.short}`
                                : `Choose an item for ${formatMinutes(start)} ${d.short}`
                          }
                          onClick={(e) => {
                            if (block) {
                              void onCommand({
                                type: "clearGridBlock",
                                year: year.year,
                                monday,
                                itemId: block.itemId,
                                weekday: d.value,
                              });
                              return;
                            }
                            if (placingId) {
                              void onCommand({
                                type: "placeGridBlock",
                                year: year.year,
                                monday,
                                block: {
                                  itemId: placingId,
                                  weekday: d.value,
                                  startMinutes: start,
                                  durationMinutes: SLOT,
                                },
                              });
                              return;
                            }
                            openQuickPick(d.value, start, e.currentTarget);
                          }}
                        >
                          {isStart ? label : ""}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {quickPick && week && (
        <div
          ref={quickPickRef}
          className="bp-quickpick"
          style={{
            left: quickPick.left,
            top: quickPick.top,
            width: quickPick.width,
          }}
          role="menu"
          aria-label={`Items for ${WEEKDAYS[quickPick.weekday].label} at ${formatMinutes(quickPick.start)}`}
        >
          {quickPickItems(week, quickPick.weekday).length === 0 ? (
            <p className="bp-quickpick__empty">No items for this day.</p>
          ) : (
            quickPickItems(week, quickPick.weekday).map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className="bp-picker__option"
                onClick={() => {
                  const target = quickPick;
                  setQuickPick(null);
                  void onCommand({
                    type: "placeGridBlock",
                    year: year.year,
                    monday,
                    block: {
                      itemId: item.id,
                      weekday: target.weekday,
                      startMinutes: target.start,
                      durationMinutes: SLOT,
                    },
                  });
                }}
              >
                {item.tag && (
                  <span className="bp-quickpick__tag">{item.tag}</span>
                )}
                <span className="bp-picker__name">{item.text}</span>
              </button>
            ))
          )}
        </div>
      )}
    </section>
  );
}

function WeekItemsEditor({
  items,
  prioritiesActive,
  readOnly,
  ariaLabel,
  onChange,
}: {
  items: WeekItem[];
  prioritiesActive: boolean;
  readOnly: boolean;
  ariaLabel: string;
  onChange: (items: WeekItem[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  function add() {
    const text = draft.trim();
    if (!text || readOnly) return;
    onChange([
      ...items,
      { id: crypto.randomUUID(), text, priority: "optional" },
    ]);
    setDraft("");
  }

  function drop(index: number) {
    if (dragIndex != null && dragIndex !== index) {
      onChange(moveItem(items, dragIndex, index));
    }
    setDragIndex(null);
    setOverIndex(null);
  }

  return (
    <div className="bp-checklist">
      {items.length === 0 ? (
        <p className="bp-empty">No items.</p>
      ) : (
        <ul className="bp-list">
          {items.map((item, index) => (
            <li
              key={item.id}
              className={`bp-row${dragIndex === index ? " is-dragging" : ""}${
                overIndex === index && dragIndex !== index ? " is-drop-target" : ""
              }`}
              draggable={!readOnly}
              onDragStart={(e) => {
                if (readOnly) return;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", item.id);
                setDragIndex(index);
              }}
              onDragOver={(e) => {
                if (readOnly || dragIndex == null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setOverIndex(index);
              }}
              onDrop={(e) => {
                if (readOnly) return;
                e.preventDefault();
                drop(index);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setOverIndex(null);
              }}
            >
              {!readOnly && (
                <span className="bp-row__grip" aria-hidden>
                  <GripVertical size={14} />
                </span>
              )}
              {prioritiesActive && (
                <button
                  type="button"
                  className="bp-priority"
                  data-priority={item.priority}
                  disabled={readOnly}
                  aria-label={`Priority: ${PRIORITY_LABEL[item.priority]}. Click to set ${PRIORITY_LABEL[nextPriority(item.priority)]}.`}
                  title={`${PRIORITY_LABEL[item.priority]} — click to change`}
                  onClick={() =>
                    onChange(
                      items.map((i) =>
                        i.id === item.id
                          ? { ...i, priority: nextPriority(i.priority) }
                          : i,
                      ),
                    )
                  }
                >
                  {PRIORITY_GLYPH[item.priority]}
                </button>
              )}
              <InlineText
                value={item.text}
                readOnly={readOnly}
                ariaLabel="Item text"
                onCommit={(text) =>
                  onChange(
                    items.map((i) => (i.id === item.id ? { ...i, text } : i)),
                  )
                }
              />
              {!readOnly && (
                <button
                  type="button"
                  className="bp-row__remove"
                  aria-label={`Remove ${item.text}`}
                  onClick={() => onChange(items.filter((i) => i.id !== item.id))}
                >
                  <X size={13} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <form
          className="bp-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            className="bp-add__input"
            value={draft}
            placeholder="+ item…"
            aria-label={ariaLabel}
            onChange={(e) => setDraft(e.target.value)}
          />
        </form>
      )}
    </div>
  );
}
