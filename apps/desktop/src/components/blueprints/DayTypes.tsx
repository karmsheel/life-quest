import { useEffect, useRef, useState } from "react";
import { GripVertical, Trash2, X } from "lucide-react";
import { COLOR_IDS, dayTypeInUse } from "@lifequest/vault-core/map";
import type {
  ChecklistItem,
  ColorId,
  DayType,
  StoreState,
  YearRecord,
} from "@lifequest/vault-core/map";
import { Button } from "@/components/ui/Button";
import { InlineText, moveItem, type OnCommand } from "./DefaultWeek";

type Props = {
  state: StoreState;
  year: YearRecord;
  onCommand: OnCommand;
};

function typesFor(state: StoreState, year: YearRecord): DayType[] {
  if (year.status === "archive" && year.snapshot) return year.snapshot.dayTypes;
  return state.dayTypes;
}

export function DayTypes({ state, year, onCommand }: Props) {
  const readOnly = year.status === "archive";
  const types = typesFor(state, year);
  const [name, setName] = useState("");
  const [pickedColor, setPickedColor] = useState<ColorId | null>(null);
  const nextColor =
    COLOR_IDS.find((id) => !types.some((t) => t.color === id)) ?? COLOR_IDS[0];
  const color = pickedColor ?? nextColor;

  function create() {
    const trimmed = name.trim();
    if (!trimmed || readOnly) return;
    void onCommand({ type: "createDayType", name: trimmed, color });
    setName("");
    setPickedColor(null);
  }

  return (
    <section className="bp-section">
      {types.length === 0 ? (
        <p className="bp-empty">No day types yet.</p>
      ) : (
        <ul className="arch-type-list bp-type-list">
          {types.map((type) => (
            <li key={type.id} className="bp-type-item">
              <TypeEditor
                state={state}
                type={type}
                others={types.filter((t) => t.id !== type.id)}
                readOnly={readOnly}
                onCommand={onCommand}
              />
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <form
          className="bp-type-create"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <ColorPicker
            color={color}
            label="New day type color"
            onChange={setPickedColor}
          />
          <input
            className="bp-type-create__input"
            value={name}
            placeholder="+ New day type"
            aria-label="New day type name"
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            className="bp-btn-sm"
            disabled={!name.trim()}
          >
            Create
          </Button>
        </form>
      )}
    </section>
  );
}

function TypeEditor({
  state,
  type,
  others,
  readOnly,
  onCommand,
}: {
  state: StoreState;
  type: DayType;
  others: DayType[];
  readOnly: boolean;
  onCommand: OnCommand;
}) {
  const [replacing, setReplacing] = useState(false);
  const [replacementId, setReplacementId] = useState(others[0]?.id ?? "");

  useEffect(() => {
    if (!others.some((t) => t.id === replacementId)) {
      setReplacementId(others[0]?.id ?? "");
    }
  }, [others, replacementId]);

  function setItems(items: ChecklistItem[]) {
    void onCommand({ type: "updateDayType", id: type.id, items });
  }

  function requestDelete() {
    if (readOnly) return;
    if (dayTypeInUse(state, type.id)) {
      setReplacing(true);
      return;
    }
    void onCommand({ type: "deleteDayType", id: type.id });
  }

  function confirmReplace() {
    void onCommand({
      type: "deleteDayType",
      id: type.id,
      replacementId: replacementId || undefined,
    });
    setReplacing(false);
  }

  return (
    <div className="arch-type-card bp-type-card">
      <div className="bp-type-card__head">
        <ColorPicker
          color={type.color}
          disabled={readOnly}
          label={`${type.name} color`}
          onChange={(nextColor) => {
            if (nextColor !== type.color) {
              void onCommand({
                type: "updateDayType",
                id: type.id,
                color: nextColor,
              });
            }
          }}
        />
        <InlineText
          value={type.name}
          readOnly={readOnly}
          ariaLabel="Day type name"
          className="bp-type-card__name"
          onCommit={(nextName) => {
            if (nextName !== type.name) {
              void onCommand({
                type: "updateDayType",
                id: type.id,
                name: nextName,
              });
            }
          }}
        />
        {!readOnly && (
          <button
            type="button"
            className="bp-icon-btn bp-type-card__delete"
            aria-label={`Delete ${type.name}`}
            title={`Delete ${type.name}`}
            onClick={requestDelete}
          >
            <Trash2 size={14} aria-hidden />
          </button>
        )}
      </div>
      {replacing && (
        <div
          className="bp-replace"
          role="group"
          aria-label={`Replace ${type.name}`}
        >
          <span className="bp-replace__label">In use — replace with</span>
          {others.length === 0 ? (
            <span className="bp-replace__note">
              Reassign the default week and live detached weeks first.
            </span>
          ) : (
            <select
              className="bp-replace__select"
              value={replacementId}
              aria-label="Replacement day type"
              onChange={(e) => setReplacementId(e.target.value)}
            >
              {others.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <Button
            variant="primary"
            destructive
            className="bp-btn-sm"
            disabled={others.length === 0}
            onClick={confirmReplace}
          >
            Replace &amp; delete
          </Button>
          <Button
            variant="ghost"
            className="bp-btn-sm"
            onClick={() => setReplacing(false)}
          >
            Cancel
          </Button>
        </div>
      )}
      <ChecklistEditor
        items={type.items}
        readOnly={readOnly}
        onChange={setItems}
      />
    </div>
  );
}

function ChecklistEditor({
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
    <div className="bp-checklist">
      {items.length === 0 ? (
        <p className="bp-empty">No items yet.</p>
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
            placeholder="+ Add item…"
            aria-label="New checklist item"
            onChange={(e) => setDraft(e.target.value)}
          />
        </form>
      )}
    </div>
  );
}

function ColorPicker({
  color,
  disabled = false,
  label,
  onChange,
}: {
  color: ColorId;
  disabled?: boolean;
  label: string;
  onChange: (color: ColorId) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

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

  return (
    <div className="bp-color" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="bp-swatch-btn"
        data-map-color={color}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      />
      {open && (
        <div className="bp-swatch-menu" role="group" aria-label={label}>
          {COLOR_IDS.map((id) => (
            <button
              key={id}
              type="button"
              className={`bp-swatch-menu__swatch${
                id === color ? " is-selected" : ""
              }`}
              data-map-color={id}
              aria-label={id}
              aria-pressed={id === color}
              onClick={() => {
                setOpen(false);
                if (id !== color) onChange(id);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
