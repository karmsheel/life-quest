import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, GripVertical, X } from "lucide-react";
import type {
  ChecklistItem,
  DayType,
  DefaultWeek as DefaultWeekData,
  MapCommand,
  StoreState,
  Weekday,
  YearRecord,
} from "@lifequest/vault-core/map";
import type { Result } from "@lifequest/vault-core/pure";

export type OnCommand = (command: MapCommand) => Promise<Result<unknown>>;

export const WEEKDAYS: { label: string; short: string; value: Weekday }[] = [
  { label: "Monday", short: "Mon", value: 0 },
  { label: "Tuesday", short: "Tue", value: 1 },
  { label: "Wednesday", short: "Wed", value: 2 },
  { label: "Thursday", short: "Thu", value: 3 },
  { label: "Friday", short: "Fri", value: 4 },
  { label: "Saturday", short: "Sat", value: 5 },
  { label: "Sunday", short: "Sun", value: 6 },
];

type Props = {
  state: StoreState;
  year: YearRecord;
  onCommand: OnCommand;
};

function library(state: StoreState, year: YearRecord): {
  types: DayType[];
  week: DefaultWeekData;
} {
  if (year.status === "archive" && year.snapshot) {
    return { types: year.snapshot.dayTypes, week: year.snapshot.defaultWeek };
  }
  return { types: state.dayTypes, week: state.defaultWeek };
}

/** Move one row to another index, returning a new array. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return items;
  }
  const copy = items.slice();
  const [row] = copy.splice(from, 1);
  copy.splice(to, 0, row);
  return copy;
}

/**
 * The day-type selector pill shared by Weekly rhythm and This week.
 *
 * A click opens an anchored popover listing every day type (plus
 * `None (open day)`) with its colour dot; choosing one runs the caller's
 * command and closes the popover. No native `<select>`.
 */
export function DayTypePicker({
  types,
  value,
  disabled = false,
  align = "start",
  label,
  onChange,
}: {
  types: DayType[];
  value: string | null;
  disabled?: boolean;
  align?: "start" | "end";
  label: string;
  onChange: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const selected = value ? types.find((t) => t.id === value) ?? null : null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function choose(id: string | null) {
    setOpen(false);
    if (id !== value) onChange(id);
  }

  return (
    <div
      className={`bp-picker${align === "end" ? " bp-picker--end" : ""}`}
      ref={wrapRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className="bp-picker__trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((was) => !was)}
      >
        {selected ? (
          <>
            <span
              className="bp-picker__dot"
              data-map-color={selected.color}
              aria-hidden
            />
            <span className="bp-picker__name">{selected.name}</span>
          </>
        ) : (
          <span className="bp-picker__name bp-picker__name--none">Open day</span>
        )}
        <ChevronDown className="bp-picker__chevron" size={13} aria-hidden />
      </button>
      {open && (
        <div className="bp-picker__menu" role="listbox" aria-label={label}>
          <button
            type="button"
            role="option"
            aria-selected={value === null}
            className={`bp-picker__option bp-picker__option--none${
              value === null ? " is-selected" : ""
            }`}
            onClick={() => choose(null)}
          >
            <span className="bp-picker__dot bp-picker__dot--none" aria-hidden />
            <span className="bp-picker__name">None (open day)</span>
            {value === null && <Check size={12} aria-hidden />}
          </button>
          {types.map((type) => (
            <button
              key={type.id}
              type="button"
              role="option"
              aria-selected={type.id === value}
              className={`bp-picker__option${type.id === value ? " is-selected" : ""}`}
              onClick={() => choose(type.id)}
            >
              <span
                className="bp-picker__dot"
                data-map-color={type.color}
                aria-hidden
              />
              <span className="bp-picker__name">{type.name}</span>
              {type.id === value && <Check size={12} aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * A frameless inline text input: quiet at rest, underlined on hover, boxed on
 * focus. Commits on blur or Enter; Escape restores the stored value.
 */
export function InlineText({
  value,
  readOnly,
  ariaLabel,
  placeholder,
  className,
  onCommit,
}: {
  value: string;
  readOnly: boolean;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  onCommit: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  const cancelledRef = useRef(false);

  useEffect(() => {
    setText(value);
  }, [value]);

  function commit() {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setText(value);
      return;
    }
    const trimmed = text.trim();
    if (!readOnly && trimmed && trimmed !== value) onCommit(trimmed);
    else setText(value);
  }

  return (
    <input
      className={`bp-inline-text${className ? ` ${className}` : ""}`}
      value={text}
      title={text}
      disabled={readOnly}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          cancelledRef.current = true;
          setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function DefaultWeek({ state, year, onCommand }: Props) {
  const readOnly = year.status === "archive";
  const { types, week } = library(state, year);

  return (
    <section className="bp-section">
      <div className="bp-week-grid">
        {WEEKDAYS.map(({ label, short, value }) => {
          const typeId = week.dayTypeByWeekday[value] ?? null;
          const type = typeId ? types.find((t) => t.id === typeId) ?? null : null;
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
              <span className="bp-day-card__weekday">{short.toUpperCase()}</span>
              <DayTypePicker
                types={types}
                value={typeId}
                disabled={readOnly}
                align={value >= 5 ? "end" : "start"}
                label={`${label} day type`}
                onChange={(dayTypeId) => {
                  void onCommand({
                    type: "setDefaultWeekdayType",
                    weekday: value,
                    dayTypeId,
                  });
                }}
              />
              {type ? (
                type.items.length > 0 ? (
                  <ul className="bp-day-card__items">
                    {type.items.map((item) => (
                      <li key={item.id}>{item.text}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="bp-empty">No template items</p>
                )
              ) : (
                <p className="bp-empty">Open day</p>
              )}
              {type && (
                <span className="bp-day-card__count">
                  {type.items.length} template{" "}
                  {type.items.length === 1 ? "item" : "items"}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <WeeklyItemsCard
        items={week.weeklyItems}
        readOnly={readOnly}
        onChange={(items) => {
          void onCommand({ type: "setDefaultWeeklyItems", items });
        }}
      />
    </section>
  );
}

function WeeklyItemsCard({
  items,
  readOnly,
  onChange,
}: {
  items: ChecklistItem[];
  readOnly: boolean;
  onChange: (items: ChecklistItem[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  function add() {
    const text = draft.trim();
    if (!text || readOnly) return;
    onChange([...items, { id: crypto.randomUUID(), text }]);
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
    <div className="bp-panel">
      <h2 className="bp-panel__title">Weekly-only items</h2>
      {items.length === 0 ? (
        <p className="bp-empty">No weekly items yet.</p>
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
              <InlineText
                value={item.text}
                readOnly={readOnly}
                ariaLabel="Weekly item text"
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
            placeholder="+ Add weekly item…"
            aria-label="New weekly item"
            onChange={(e) => setDraft(e.target.value)}
          />
        </form>
      )}
    </div>
  );
}
