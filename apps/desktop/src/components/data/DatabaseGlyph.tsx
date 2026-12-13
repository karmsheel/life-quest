/**
 * The pixel glyph a database wears on the Data page.
 *
 * WHY HAND-DRAWN PIXELS
 *
 * A database card needs one mark at 20px that says "ledger" or "crew" before the
 * name is read, and the app's icon set (`lucide-react`) is line art at a stroke
 * width — next to 0.9rem type it reads as UI chrome, not as a subject. These are
 * drawn on an integer 16×16 grid out of `<rect>` primitives with
 * `shapeRendering="crispEdges"` and painted `currentColor`, so:
 *
 *  - the mark picks up the card's own ink in every skin and every mode (there is
 *    no second palette to keep in sync),
 *  - it stays sharp at any size the page hands it, because a rectangle on the
 *    pixel grid has no antialiased edge to fuzz,
 *  - and the catalog is data, not artwork to import: `DATABASE_GLYPH_IDS` is the
 *    one list, so an id stored in `registry.json` can be validated against it and
 *    a retired id simply falls back to the name-matched glyph.
 *
 * The auto-matcher is deliberate about ORDER: the first rule that matches wins,
 * so the specific reading (`financial:accounts` is a bank) is asked before the
 * generic one (`money`), and `sleep` reaches the heart before `log` reaches the
 * calendar. Every regex is written against `"<name> <id>"` lower-cased once.
 */
import { useEffect, useId, useRef, useState } from "react";

export const DATABASE_GLYPH_IDS = [
  "table",
  "folder",
  "loop",
  "device",
  "people",
  "wrench",
  "flask",
  "broadcast",
  "calendar",
  "library",
  "bolt",
  "funnel",
  "coin",
  "pin",
  "gem",
  "chip",
  "bank",
  "receipt",
  "chart",
  "trend",
  "heart",
  "book",
  "checklist",
  "box",
  "tag",
  "globe",
  "clock",
  "flame",
] as const;

export type DatabaseGlyphId = (typeof DATABASE_GLYPH_IDS)[number];

/** One painted run of pixels: `[x, y, width, height]` on the 16×16 grid. */
type Pixels = ReadonlyArray<readonly [number, number, number, number]>;

const GLYPHS: Record<DatabaseGlyphId, Pixels> = {
  // A spreadsheet: a frame, one rule across, one rule down.
  table: [
    [2, 2, 12, 2],
    [2, 12, 12, 2],
    [2, 2, 2, 12],
    [12, 2, 2, 12],
    [2, 7, 12, 1],
    [7, 2, 1, 12],
  ],
  folder: [
    [2, 4, 6, 2],
    [2, 6, 12, 2],
    [2, 8, 2, 5],
    [12, 8, 2, 5],
    [2, 12, 12, 2],
  ],
  // A cycle: a ring with its corners stepped into arrow nubs.
  loop: [
    [4, 3, 8, 2],
    [11, 5, 2, 6],
    [4, 11, 8, 2],
    [3, 5, 2, 6],
    [2, 3, 3, 2],
    [11, 11, 3, 2],
  ],
  // A monitor on a stand.
  device: [
    [2, 2, 12, 2],
    [2, 4, 2, 7],
    [12, 4, 2, 7],
    [2, 10, 12, 2],
    [7, 12, 2, 2],
    [5, 14, 6, 1],
  ],
  // Two figures: one in front, one behind at the shoulder.
  people: [
    [3, 3, 4, 4],
    [1, 8, 7, 5],
    [9, 4, 3, 3],
    [8, 8, 7, 4],
  ],
  // A diagonal shaft into a jaw.
  wrench: [
    [3, 11, 2, 2],
    [4, 10, 2, 2],
    [5, 9, 2, 2],
    [6, 8, 2, 2],
    [7, 7, 2, 2],
    [8, 6, 2, 2],
    [9, 2, 3, 3],
    [11, 4, 3, 2],
    [10, 5, 3, 2],
  ],
  // A neck into a widening body.
  flask: [
    [7, 2, 2, 3],
    [6, 5, 4, 1],
    [5, 6, 6, 1],
    [5, 7, 6, 1],
    [4, 8, 8, 1],
    [4, 9, 8, 1],
    [3, 10, 10, 2],
    [2, 12, 12, 2],
  ],
  // A mast with its signal ticks.
  broadcast: [
    [7, 2, 2, 9],
    [6, 11, 4, 2],
    [4, 13, 8, 2],
    [4, 3, 1, 2],
    [11, 3, 1, 2],
    [2, 6, 1, 2],
    [13, 6, 1, 2],
  ],
  calendar: [
    [4, 1, 2, 3],
    [10, 1, 2, 3],
    [2, 3, 12, 2],
    [2, 5, 2, 8],
    [12, 5, 2, 8],
    [2, 11, 12, 2],
    [2, 6, 12, 1],
    [5, 8, 2, 2],
    [9, 8, 2, 2],
  ],
  // Three volumes on a shelf.
  library: [
    [2, 4, 3, 9],
    [6, 2, 3, 11],
    [10, 5, 3, 8],
    [2, 13, 12, 1],
  ],
  bolt: [
    [8, 1, 4, 3],
    [6, 4, 4, 3],
    [4, 7, 5, 2],
    [8, 9, 5, 3],
    [6, 12, 4, 3],
  ],
  funnel: [
    [2, 3, 12, 2],
    [4, 5, 8, 2],
    [6, 7, 4, 2],
    [7, 9, 2, 5],
    [6, 14, 4, 1],
  ],
  // A coin with its own mark on the face.
  coin: [
    [4, 2, 8, 2],
    [2, 4, 2, 8],
    [12, 4, 2, 8],
    [4, 12, 8, 2],
    [7, 4, 2, 8],
    [6, 6, 4, 1],
    [6, 9, 4, 1],
  ],
  pin: [
    [6, 2, 4, 2],
    [4, 4, 2, 2],
    [10, 4, 2, 2],
    [4, 6, 8, 2],
    [5, 8, 6, 2],
    [6, 10, 4, 2],
    [7, 12, 2, 3],
    [7, 5, 2, 2],
  ],
  gem: [
    [6, 2, 4, 2],
    [4, 4, 8, 2],
    [3, 6, 10, 2],
    [5, 8, 6, 2],
    [6, 10, 4, 2],
    [7, 12, 2, 2],
  ],
  // A package with its pins and one core.
  chip: [
    [4, 4, 8, 8],
    [2, 5, 2, 2],
    [2, 9, 2, 2],
    [12, 5, 2, 2],
    [12, 9, 2, 2],
    [5, 2, 2, 2],
    [9, 2, 2, 2],
    [5, 12, 2, 2],
    [9, 12, 2, 2],
    [7, 7, 2, 2],
  ],
  // A pediment over three columns.
  bank: [
    [6, 2, 4, 2],
    [4, 4, 8, 2],
    [2, 6, 12, 2],
    [3, 8, 2, 5],
    [7, 8, 2, 5],
    [11, 8, 2, 5],
    [2, 13, 12, 1],
  ],
  // A slip with a torn foot and three lines of ink.
  receipt: [
    [4, 2, 8, 11],
    [4, 13, 3, 1],
    [8, 13, 4, 1],
    [6, 5, 4, 1],
    [6, 7, 4, 1],
    [6, 9, 4, 1],
  ],
  chart: [
    [3, 9, 2, 5],
    [7, 5, 2, 9],
    [11, 7, 2, 7],
    [2, 14, 12, 1],
  ],
  trend: [
    [2, 12, 2, 2],
    [4, 10, 2, 2],
    [6, 8, 2, 2],
    [8, 6, 2, 2],
    [10, 4, 2, 2],
    [10, 2, 4, 2],
  ],
  heart: [
    [3, 3, 4, 3],
    [9, 3, 4, 3],
    [2, 5, 12, 3],
    [3, 8, 10, 2],
    [5, 10, 6, 2],
    [7, 12, 2, 2],
  ],
  book: [
    [2, 2, 2, 13],
    [4, 2, 8, 11],
    [6, 5, 4, 1],
    [6, 7, 4, 1],
    [6, 9, 4, 1],
    [2, 13, 10, 1],
  ],
  checklist: [
    [2, 3, 2, 2],
    [5, 3, 9, 2],
    [2, 7, 2, 2],
    [5, 7, 9, 2],
    [2, 11, 2, 2],
    [5, 11, 9, 2],
  ],
  // A carton with one strip of tape.
  box: [
    [2, 4, 12, 3],
    [2, 7, 12, 6],
    [7, 4, 2, 9],
  ],
  tag: [
    [2, 4, 9, 7],
    [11, 5, 2, 2],
    [11, 7, 2, 2],
    [4, 6, 2, 2],
  ],
  globe: [
    [5, 2, 6, 2],
    [2, 5, 2, 6],
    [12, 5, 2, 6],
    [5, 12, 6, 2],
    [7, 2, 2, 12],
    [2, 7, 12, 1],
  ],
  clock: [
    [5, 2, 6, 2],
    [2, 5, 2, 6],
    [12, 5, 2, 6],
    [5, 12, 6, 2],
    [7, 4, 2, 5],
    [9, 8, 3, 2],
  ],
  flame: [
    [7, 1, 3, 3],
    [5, 4, 4, 3],
    [9, 5, 3, 3],
    [4, 7, 4, 3],
    [9, 8, 3, 3],
    [3, 10, 10, 4],
  ],
};

export function isDatabaseGlyphId(value: unknown): value is DatabaseGlyphId {
  return (
    typeof value === "string" &&
    (DATABASE_GLYPH_IDS as readonly string[]).includes(value)
  );
}

/**
 * What a name (and the id it was minted under) looks like, in the order the page
 * should read it. Specific before generic: `accounts` is a bank, not a coin;
 * `sleep` is a heart, not a calendar; `budget` is money.
 */
const KEYWORD_RULES: ReadonlyArray<readonly [RegExp, DatabaseGlyphId]> = [
  [/project|initiative/, "folder"],
  [/loop|feedback|code/, "loop"],
  [/device|equipment|hardware|gear/, "device"],
  [/crew|member|team|people|contact|person/, "people"],
  [/tool|software|kit/, "wrench"],
  [/experiment|lab\b|laboratory|test|trial/, "flask"],
  [/channel|broadcast|social|media|post/, "broadcast"],
  [/health|sleep|workout|fitness|exercise|body/, "heart"],
  [/daily|outcome|day\b|habit|journal|log/, "calendar"],
  [/library|content|note|doc|article|wiki/, "library"],
  [/power|energy|electric|outage/, "bolt"],
  [/funnel|audience|lead|pipeline|funnel/, "funnel"],
  [/bank|account/, "bank"],
  [/transaction|receipt|ledger|expense|invoice|payment/, "receipt"],
  [/holding|invest|stock|portfolio|trade/, "trend"],
  [/budget|fund|grant|money|salary|income|cost|price/, "coin"],
  [/spot|place|location|travel|trip|address/, "pin"],
  [/asset|monetiz|value|jewel|collection/, "gem"],
  [/token|\bai\b|model|api\b|compute|server/, "chip"],
  [/metric|stat|analytic|measur|score/, "chart"],
  [/task|todo|checklist|chore|routine|errand/, "checklist"],
  [/inventory|stock|supply|item|storage/, "box"],
  [/categor|label|genre|type\b/, "tag"],
  [/country|region|city|customer|market/, "globe"],
  [/schedule|session|timer|time|period/, "clock"],
  [/streak|goal|passion|fire|motivation/, "flame"],
];

/**
 * The glyph for a database: the operator's pick when it is still in the catalog,
 * otherwise the first name rule that matches, otherwise the plain table.
 *
 * The explicit id is validated rather than trusted — a vault written by an older
 * build can name a glyph that has since been retired, and a card that draws
 * nothing is worse than a card that draws the default.
 */
export function resolveDatabaseGlyphId(
  name: string,
  dbId: string,
  explicitIcon?: string | null,
): DatabaseGlyphId {
  if (isDatabaseGlyphId(explicitIcon)) return explicitIcon;
  const haystack = `${name} ${dbId}`.toLowerCase();
  for (const [pattern, glyph] of KEYWORD_RULES) {
    if (pattern.test(haystack)) return glyph;
  }
  return "table";
}

export type DatabaseGlyphProps = {
  /** The id the vault holds, if the operator has picked one. */
  icon?: string | null;
  /** The database's name and id, for the auto-matcher. */
  name: string;
  databaseId: string;
  size?: number;
  className?: string;
};

/** One database's mark. `aria-hidden`: the card's name is the label. */
export function DatabaseGlyph({
  icon,
  name,
  databaseId,
  size = 20,
  className,
}: DatabaseGlyphProps) {
  const glyph = resolveDatabaseGlyphId(name, databaseId, icon);
  return (
    <svg
      className={className ? `database-glyph ${className}` : "database-glyph"}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-glyph={glyph}
    >
      {GLYPHS[glyph].map(([x, y, w, h]) => (
        <rect key={`${x}-${y}-${w}-${h}`} x={x} y={y} width={w} height={h} />
      ))}
    </svg>
  );
}

export type DatabaseGlyphPickerProps = {
  /** The id the vault holds (null/undefined: auto). */
  icon?: string | null;
  /** The glyph the card is currently drawing, so "auto" can name it. */
  resolved: DatabaseGlyphId;
  onPick: (icon: string | null) => void;
  onClose: () => void;
};

/**
 * The glyph picker: one compact grid of every catalog mark plus the way back to
 * the name-matched one.
 *
 * It is a popover, not a dialog: it hangs off the glyph tile it changes, closes
 * on Escape or an outside press, and picking a mark closes it too. The current
 * mark carries `aria-pressed`, and "Reset to auto" is only offered when there is
 * an override to clear — a control that does nothing is not a control.
 */
export function DatabaseGlyphPicker({
  icon,
  resolved,
  onPick,
  onClose,
}: DatabaseGlyphPickerProps) {
  const labelId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const [focusIndex, setFocusIndex] = useState(() =>
    Math.max(0, DATABASE_GLYPH_IDS.indexOf(resolved)),
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (!boxRef.current) return;
      if (boxRef.current.contains(event.target as Node)) return;
      // The tile that opened this popover is outside the box, and its own click
      // would close and reopen in one gesture without this exemption.
      const trigger = (event.target as HTMLElement | null)?.closest(
        "[data-glyph-trigger]",
      );
      if (trigger) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [onClose]);

  useEffect(() => {
    const buttons = boxRef.current?.querySelectorAll<HTMLButtonElement>(
      "[data-glyph-option]",
    );
    buttons?.[focusIndex]?.focus();
  }, [focusIndex]);

  return (
    <div
      className="database-glyph-popover"
      ref={boxRef}
      role="group"
      aria-labelledby={labelId}
      data-testid="database-glyph-picker"
    >
      <p className="database-glyph-popover__title" id={labelId}>
        Glyph
      </p>
      <div className="database-glyph-popover__grid">
        {DATABASE_GLYPH_IDS.map((id, index) => (
          <button
            key={id}
            type="button"
            className="database-glyph-popover__option"
            data-glyph-option
            data-glyph-id={id}
            aria-label={id}
            aria-pressed={icon === id}
            onFocus={() => setFocusIndex(index)}
            onClick={() => onPick(id)}
          >
            <svg
              viewBox="0 0 16 16"
              width={16}
              height={16}
              shapeRendering="crispEdges"
              fill="currentColor"
              aria-hidden="true"
            >
              {GLYPHS[id].map(([x, y, w, h]) => (
                <rect key={`${x}-${y}-${w}-${h}`} x={x} y={y} width={w} height={h} />
              ))}
            </svg>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="database-glyph-popover__reset"
        data-testid="database-glyph-reset"
        onClick={() => onPick(null)}
        disabled={!icon}
      >
        Reset to auto
      </button>
      <p className="database-glyph-popover__hint">
        Now drawing <strong>{resolved}</strong>.
      </p>
    </div>
  );
}
