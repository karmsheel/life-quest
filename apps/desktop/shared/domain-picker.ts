/**
 * The area lens, as data.
 *
 * The area lens is the control whose only job is "which part of the life is on
 * screen". The app ships six major modes:
 *
 *   life-mark     centre + circle + names + segment   the default (top center)
 *   named-strip   leading + chip + names + segment    LIFE first, one row (top center)
 *   initials      centre + circle + initials + segment  letters, LIFE circle (top center)
 *   icons         leading + chip + icons + segment    icons for LIFE & areas (top center)
 *   stack         stack + chip + names + segment      vertical stack (top left of page)
 *   dropdown      dropdown + chip + names + segment   single rectangular picker (top left)
 *
 * Three independent options ride across the modes:
 *   - `location`: where the lens sits on the page/title bar (`top-left`,
 *     `top-center`, `top-right`, `bottom-left`, `bottom-center`, `bottom-right`).
 *     Defaults to `top-left` for `stack` and `dropdown`, and `top-center` for
 *     the horizontal strip modes.
 *   - `indicator`: mutually exclusive area visual mark (`none`, `dots`,
 *     `icons`, `colored-icons`). Colored dots and icons are never combined.
 *   - `areaIcons`: per-area icon overrides (slug → closed icon id), layered
 *     over sensible defaults for LIFE and every area.
 *
 * Legacy themes that name `mode: "custom"`, axis overrides in `recipe`,
 * `showDots: true`, or older files that only set `domainSwitcher.variant`,
 * still parse and resolve cleanly so nothing already on disk breaks.
 *
 * This module is in `shared/` because three callers need the same rules: the
 * renderer, main's theme parser, and the E2E rigs. It touches neither the
 * vault nor the DOM.
 */

/** The six major modes the app ships and offers in the UI. */
export const DOMAIN_PICKER_MODES = [
  "life-mark",
  "named-strip",
  "initials",
  "icons",
  "stack",
  "dropdown",
] as const;
export type DomainPickerMode = (typeof DOMAIN_PICKER_MODES)[number];

/**
 * What a theme file may name: any shipped mode, plus legacy `custom` so older
 * theme files keep validating cleanly.
 */
export const DOMAIN_PICKER_CHOICES = [...DOMAIN_PICKER_MODES, "custom"] as const;
export type DomainPickerChoiceMode = (typeof DOMAIN_PICKER_CHOICES)[number];

/** The six page/titlebar positions the operator can anchor the area lens to. */
export const DOMAIN_PICKER_LOCATIONS = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const;
export type DomainPickerLocation = (typeof DOMAIN_PICKER_LOCATIONS)[number];

export const DOMAIN_PICKER_LOCATION_LABELS: Readonly<
  Record<DomainPickerLocation, string>
> = {
  "top-left": "Top left",
  "top-center": "Top center",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom center",
  "bottom-right": "Bottom right",
};

/**
 * Mutually exclusive visual mark for areas: none, colored dots, monochrome
 * icons, or area-colored icons. Dots and icons are never shown together.
 */
export const DOMAIN_PICKER_INDICATORS = [
  "none",
  "dots",
  "icons",
  "colored-icons",
] as const;
export type DomainPickerIndicator = (typeof DOMAIN_PICKER_INDICATORS)[number];

export const DOMAIN_PICKER_INDICATOR_LABELS: Readonly<
  Record<DomainPickerIndicator, string>
> = {
  none: "None",
  dots: "Colored dots",
  icons: "Icons",
  "colored-icons": "Colored icons",
};

export const DOMAIN_PICKER_ARRANGEMENTS = [
  "centre",
  "leading",
  "stack",
  "dropdown",
] as const;
export type DomainPickerArrangement =
  (typeof DOMAIN_PICKER_ARRANGEMENTS)[number];

export const DOMAIN_PICKER_MARKS = ["circle", "chip"] as const;
export type DomainPickerMark = (typeof DOMAIN_PICKER_MARKS)[number];

export const DOMAIN_PICKER_LABELS = ["names", "initials", "icons"] as const;
export type DomainPickerLabels = (typeof DOMAIN_PICKER_LABELS)[number];

export const DOMAIN_PICKER_CHIPS = ["segment", "pill"] as const;
export type DomainPickerChips = (typeof DOMAIN_PICKER_CHIPS)[number];

/** Closed icon vocabulary for the Icons mode, icon markers, and customization. */
export const AREA_ICON_IDS = [
  "compass",
  "heart-pulse",
  "heart",
  "activity",
  "dumbbell",
  "brain",
  "book-open",
  "graduation-cap",
  "lightbulb",
  "wallet",
  "coins",
  "landmark",
  "trending-up",
  "briefcase",
  "building-2",
  "rocket",
  "target",
  "users",
  "home",
  "sun",
  "sparkles",
  "leaf",
  "flame",
  "palette",
  "music",
  "camera",
  "pen-tool",
  "globe",
  "plane",
  "shield",
  "star",
  "zap",
  "coffee",
  "wrench",
  "layers",
  "folder",
] as const;
export type AreaIconId = (typeof AREA_ICON_IDS)[number];

const AREA_SLUG_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Sensible defaults for LIFE and every seeded area. */
export const DEFAULT_AREA_ICONS: Readonly<Record<string, AreaIconId>> = {
  life: "compass",
  health: "heart-pulse",
  mind: "brain",
  intellectual: "brain",
  financial: "wallet",
  finance: "wallet",
  business: "briefcase",
  relationships: "users",
  spiritual: "sun",
  career: "rocket",
};

const FALLBACK_AREA_ICONS: readonly AreaIconId[] = [
  "star",
  "layers",
  "target",
  "sparkles",
  "leaf",
  "flame",
  "globe",
  "zap",
];

const AREA_ICON_HINTS: ReadonlyArray<readonly [RegExp, AreaIconId]> = [
  [/fitness|gym|workout|sport|run|body/, "dumbbell"],
  [/health|sleep|med|nutrition|vital/, "heart-pulse"],
  [/mind|intellect|think|psych|mental/, "brain"],
  [/learn|study|read|book|edu|school/, "book-open"],
  [/money|financ|budget|wealth|invest|tax/, "wallet"],
  [/business|company|startup|venture|work/, "briefcase"],
  [/career|job|growth|promo/, "rocket"],
  [/relation|family|friend|social|love|communit/, "users"],
  [/spirit|faith|meditat|soul|zen/, "sun"],
  [/home|house|living|chore/, "home"],
  [/art|design|creat|paint|draw/, "palette"],
  [/music|audio|guitar|piano/, "music"],
  [/photo|film|video|camera/, "camera"],
  [/writ|journal|blog|note/, "pen-tool"],
  [/travel|trip|adventure|flight/, "plane"],
  [/hobby|craft|build|maker|project/, "wrench"],
];

/** Default icon id for an area slug (or `"life"` for the union overview). */
export function defaultAreaIconId(slug: string, name?: string): AreaIconId {
  const cleanSlug = slug.trim().toLowerCase();
  if (cleanSlug in DEFAULT_AREA_ICONS) {
    return DEFAULT_AREA_ICONS[cleanSlug]!;
  }
  const haystack = `${cleanSlug} ${(name ?? "").trim().toLowerCase()}`;
  for (const [pattern, icon] of AREA_ICON_HINTS) {
    if (pattern.test(haystack)) return icon;
  }
  let hash = 0;
  for (let i = 0; i < cleanSlug.length; i += 1) {
    hash = (hash * 31 + cleanSlug.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_AREA_ICONS[hash % FALLBACK_AREA_ICONS.length]!;
}

/** Resolved icon id for an area, honouring any operator/theme override. */
export function resolveAreaIconId(
  slug: string,
  overrides?: Readonly<Record<string, AreaIconId>> | null,
  name?: string,
): AreaIconId {
  const cleanSlug = slug.trim().toLowerCase();
  const picked = overrides?.[cleanSlug];
  if (picked && (AREA_ICON_IDS as readonly string[]).includes(picked)) {
    return picked;
  }
  return defaultAreaIconId(cleanSlug, name);
}

/** The four layout axes, resolved from a mode (and any legacy recipe axes). */
export type DomainPickerRecipe = {
  arrangement: DomainPickerArrangement;
  mark: DomainPickerMark;
  labels: DomainPickerLabels;
  chips: DomainPickerChips;
};

/** The six major modes, spelled out. */
export const DOMAIN_PICKER_PRESETS: Readonly<
  Record<DomainPickerMode, DomainPickerRecipe>
> = {
  "life-mark": {
    arrangement: "centre",
    mark: "circle",
    labels: "names",
    chips: "segment",
  },
  "named-strip": {
    arrangement: "leading",
    mark: "chip",
    labels: "names",
    chips: "segment",
  },
  initials: {
    arrangement: "centre",
    mark: "circle",
    labels: "initials",
    chips: "segment",
  },
  icons: {
    arrangement: "leading",
    mark: "chip",
    labels: "icons",
    chips: "segment",
  },
  stack: {
    arrangement: "stack",
    mark: "chip",
    labels: "names",
    chips: "segment",
  },
  dropdown: {
    arrangement: "dropdown",
    mark: "chip",
    labels: "names",
    chips: "segment",
  },
};

/** Base recipe when a legacy theme names `mode: "custom"`. */
export const DOMAIN_PICKER_CUSTOM_BASE: DomainPickerRecipe =
  DOMAIN_PICKER_PRESETS["life-mark"];

/** Default location for a mode when no explicit `location` is chosen. */
export function defaultDomainPickerLocation(
  choice?: Partial<DomainPickerChoice> | null,
): DomainPickerLocation {
  const recipe = resolveDomainPicker(choice);
  if (recipe.arrangement === "stack" || recipe.arrangement === "dropdown") {
    return "top-left";
  }
  return "top-center";
}

/** Resolved location for a choice: explicit `location` or the mode's default. */
export function resolveDomainPickerLocation(
  choice?: Partial<DomainPickerChoice> | null,
): DomainPickerLocation {
  return choice?.location ?? defaultDomainPickerLocation(choice);
}

/**
 * Resolved area indicator: `none`, `dots`, `icons`, or `colored-icons`.
 *
 * Legacy `showDots: true` maps to `"dots"`. In `icons` mode, `"dots"` is never
 * combined with icons and resolves to `"none"` (plain icons); `"colored-icons"`
 * tints the icons themselves.
 */
export function resolveDomainPickerIndicator(
  choice?: Partial<DomainPickerChoice> | null,
): DomainPickerIndicator {
  const raw: DomainPickerIndicator =
    choice?.indicator ?? (choice?.showDots ? "dots" : "none");
  const recipe = resolveDomainPicker(choice);
  if (recipe.labels === "icons" && raw === "dots") {
    return "none";
  }
  return raw;
}

/**
 * One theme's (or one operator's) pick.
 *
 * `mode` selects one of the six major modes; `location` moves the lens across
 * the page/title bar; `indicator` selects `none`, `dots`, `icons`, or
 * `colored-icons`; `areaIcons` holds per-area icon overrides keyed by slug
 * (including `"life"`). `recipe` and `showDots` are kept for backwards
 * compatibility with older theme files and stored overrides.
 */
export type DomainPickerChoice = {
  mode: DomainPickerChoiceMode;
  /** Legacy axis overrides for existing theme files. */
  recipe?: Partial<DomainPickerRecipe>;
  /** Where the area lens sits on the page / title bar. */
  location?: DomainPickerLocation;
  /** Visual area mark: none, colored dots, icons, or colored icons. */
  indicator?: DomainPickerIndicator;
  /** @deprecated Legacy alias for `indicator: "dots"`. */
  showDots?: boolean;
  /** Per-area icon overrides keyed by area slug (and `"life"` for overview). */
  areaIcons?: Record<string, AreaIconId>;
};

/**
 * A partial update to `DomainPickerChoice`. `location: null` resets location
 * back to the mode's default; `areaIcons: null` resets every custom icon;
 * `{ [slug]: null }` resets one area.
 */
export type DomainPickerPatch = Omit<
  Partial<DomainPickerChoice>,
  "areaIcons" | "location"
> & {
  location?: DomainPickerLocation | null;
  areaIcons?: Record<string, AreaIconId | null> | null;
};

/** What the lens wears when no theme and no operator says otherwise. */
export const DEFAULT_DOMAIN_PICKER: DomainPickerChoice = { mode: "life-mark" };

/**
 * The variant an older theme file used for this same shape, before the lens
 * had its own picker config. `undefined` is the segmented default.
 */
export type LegacyDomainVariant = "segmented" | "pill" | "icons" | "list";

/** Map a legacy variant-only theme onto the shape it already drew. */
export function choiceFromLegacyVariant(
  variant?: LegacyDomainVariant | null,
): DomainPickerChoice {
  switch (variant) {
    case "pill":
      return { mode: "life-mark", recipe: { chips: "pill" } };
    case "icons":
      return { mode: "initials" };
    case "list":
      return { mode: "stack" };
    default:
      return { mode: "life-mark" };
  }
}

/** Human words for each mode, shared by Customizations, Settings, and docs. */
export const DOMAIN_PICKER_MODE_LABELS: Readonly<
  Record<DomainPickerChoiceMode, string>
> = {
  "life-mark": "Life mark",
  "named-strip": "Named strip",
  initials: "Initials",
  icons: "Icons",
  stack: "Stack",
  dropdown: "Dropdown",
  custom: "Custom",
};

export const DOMAIN_PICKER_MODE_BLURBS: Readonly<
  Record<DomainPickerChoiceMode, string>
> = {
  "life-mark":
    "A round LIFE button in the centre, with the area names on either side.",
  "named-strip":
    "LIFE leads one row of chips, the same shape as the areas. No circle.",
  initials:
    "The centred LIFE circle, and each area as its letter — the strip stays short.",
  icons:
    "Compact icons for LIFE and each area, customizable in component settings.",
  stack:
    "A vertical stack anchored at the top-left of the page by default, LIFE on top.",
  dropdown:
    "One compact block at the top-left of the title bar; click to switch areas.",
  custom: "A legacy custom recipe from a saved theme file.",
};

export const DOMAIN_PICKER_AXIS_LABELS: Readonly<
  Record<keyof DomainPickerRecipe, Record<string, string>>
> = {
  arrangement: {
    centre: "Centre",
    leading: "Leading",
    stack: "Stack",
    dropdown: "Dropdown",
  },
  mark: { circle: "Circle", chip: "Chip" },
  labels: { names: "Names", initials: "Initials", icons: "Icons" },
  chips: { segment: "Segment", pill: "Pill" },
};

/** Resolve a choice into its layout recipe. */
export function resolveDomainPicker(
  choice?: Partial<DomainPickerChoice> | null,
): DomainPickerRecipe {
  const mode = choice?.mode ?? DEFAULT_DOMAIN_PICKER.mode;
  const base =
    mode === "custom"
      ? DOMAIN_PICKER_CUSTOM_BASE
      : (DOMAIN_PICKER_PRESETS[mode as DomainPickerMode] ??
        DOMAIN_PICKER_CUSTOM_BASE);
  return { ...base, ...(choice?.recipe ?? {}) };
}

function mergeAreaIcons(
  base?: Readonly<Record<string, AreaIconId | null>> | null,
  patch?: Readonly<Record<string, AreaIconId | null>> | null,
): Record<string, AreaIconId> | undefined {
  if (patch === null) return undefined;
  const next: Record<string, AreaIconId> = {};
  if (base) {
    for (const [slug, icon] of Object.entries(base)) {
      if (icon !== null) next[slug] = icon;
    }
  }
  if (patch) {
    for (const [slug, icon] of Object.entries(patch)) {
      if (icon === null) {
        delete next[slug];
      } else {
        next[slug] = icon;
      }
    }
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function normalizeIndicator(
  source?: DomainPickerPatch | Partial<DomainPickerChoice> | null,
): DomainPickerIndicator | undefined {
  if (!source) return undefined;
  if (source.indicator !== undefined) return source.indicator;
  if (source.showDots !== undefined) return source.showDots ? "dots" : "none";
  return undefined;
}

/**
 * Layer an operator override (or patch) over a theme's choice.
 *
 * Switching modes drops stale legacy recipe axes while preserving `location`,
 * `indicator`, and `areaIcons` unless explicitly overridden.
 */
export function layerDomainPicker(
  theme?: Partial<DomainPickerChoice> | null,
  override?: DomainPickerPatch | null,
): DomainPickerChoice {
  const mode = override?.mode ?? theme?.mode ?? DEFAULT_DOMAIN_PICKER.mode;
  const recipe =
    override?.mode !== undefined
      ? { ...(override.recipe ?? {}) }
      : { ...(theme?.recipe ?? {}), ...(override?.recipe ?? {}) };
  const location =
    override?.location === null
      ? undefined
      : (override?.location ?? theme?.location);
  const indicator =
    normalizeIndicator(override) ?? normalizeIndicator(theme);
  const areaIcons = mergeAreaIcons(theme?.areaIcons, override?.areaIcons);
  const resolved: DomainPickerChoice = { mode };
  if (Object.keys(recipe).length > 0) resolved.recipe = recipe;
  if (location !== undefined) resolved.location = location;
  if (indicator !== undefined) resolved.indicator = indicator;
  if (areaIcons) resolved.areaIcons = areaIcons;
  return resolved;
}

/**
 * Accumulate one operator pick onto what the override already holds.
 *
 * Preserves `mode` as absent when the operator only changed `location`,
 * `indicator`, or `areaIcons`, so the active theme's mode stays in charge.
 */
export function mergeDomainPickerOverride(
  current?: DomainPickerPatch | null,
  patch?: DomainPickerPatch | null,
): Partial<DomainPickerChoice> {
  const recipe =
    patch?.mode !== undefined
      ? { ...(patch.recipe ?? {}) }
      : { ...(current?.recipe ?? {}), ...(patch?.recipe ?? {}) };
  const mode = patch?.mode ?? current?.mode;
  const currentLocation =
    current?.location === null ? undefined : current?.location;
  const location =
    patch?.location === null
      ? undefined
      : (patch?.location ?? currentLocation);
  const indicator =
    normalizeIndicator(patch) ?? normalizeIndicator(current);
  const areaIcons = mergeAreaIcons(current?.areaIcons, patch?.areaIcons);
  const merged: Partial<DomainPickerChoice> = {};
  if (mode !== undefined) merged.mode = mode;
  if (Object.keys(recipe).length > 0) merged.recipe = recipe;
  if (location !== undefined) merged.location = location;
  if (indicator !== undefined) merged.indicator = indicator;
  if (areaIcons) merged.areaIcons = areaIcons;
  return merged;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate one closed-enum axis and name the field when it is not a member. */
function readAxis<T extends string>(
  value: unknown,
  allowed: readonly T[],
  path: string,
): { ok: true; value: T } | { ok: false; error: string } {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    return { ok: false, error: `${path} must be one of ${allowed.join(", ")}` };
  }
  return { ok: true, value: value as T };
}

function parseSharedFields(
  raw: Record<string, unknown>,
  path: string,
):
  | {
      ok: true;
      recipe?: Partial<DomainPickerRecipe>;
      location?: DomainPickerLocation;
      indicator?: DomainPickerIndicator;
      areaIcons?: Record<string, AreaIconId>;
    }
  | { ok: false; error: string } {
  const out: {
    recipe?: Partial<DomainPickerRecipe>;
    location?: DomainPickerLocation;
    indicator?: DomainPickerIndicator;
    areaIcons?: Record<string, AreaIconId>;
  } = {};

  const recipe = raw.recipe;
  if (recipe !== undefined) {
    if (!isRecord(recipe)) {
      return { ok: false, error: `${path}.recipe must be an object` };
    }
    const axes: Partial<DomainPickerRecipe> = {};
    if (recipe.arrangement !== undefined) {
      const arrangement = readAxis(
        recipe.arrangement,
        DOMAIN_PICKER_ARRANGEMENTS,
        `${path}.recipe.arrangement`,
      );
      if (!arrangement.ok) return arrangement;
      axes.arrangement = arrangement.value;
    }
    if (recipe.mark !== undefined) {
      const mark = readAxis(
        recipe.mark,
        DOMAIN_PICKER_MARKS,
        `${path}.recipe.mark`,
      );
      if (!mark.ok) return mark;
      axes.mark = mark.value;
    }
    if (recipe.labels !== undefined) {
      const labels = readAxis(
        recipe.labels,
        DOMAIN_PICKER_LABELS,
        `${path}.recipe.labels`,
      );
      if (!labels.ok) return labels;
      axes.labels = labels.value;
    }
    if (recipe.chips !== undefined) {
      const chips = readAxis(
        recipe.chips,
        DOMAIN_PICKER_CHIPS,
        `${path}.recipe.chips`,
      );
      if (!chips.ok) return chips;
      axes.chips = chips.value;
    }
    if (Object.keys(axes).length > 0) out.recipe = axes;
  }

  if (raw.location !== undefined) {
    const loc = readAxis(
      raw.location,
      DOMAIN_PICKER_LOCATIONS,
      `${path}.location`,
    );
    if (!loc.ok) return loc;
    out.location = loc.value;
  }

  if (raw.indicator !== undefined) {
    const ind = readAxis(
      raw.indicator,
      DOMAIN_PICKER_INDICATORS,
      `${path}.indicator`,
    );
    if (!ind.ok) return ind;
    out.indicator = ind.value;
  } else if (raw.showDots !== undefined) {
    if (typeof raw.showDots !== "boolean") {
      return { ok: false, error: `${path}.showDots must be a boolean` };
    }
    out.indicator = raw.showDots ? "dots" : "none";
  }

  if (raw.areaIcons !== undefined) {
    if (!isRecord(raw.areaIcons)) {
      return { ok: false, error: `${path}.areaIcons must be an object` };
    }
    const icons: Record<string, AreaIconId> = {};
    for (const [slug, icon] of Object.entries(raw.areaIcons)) {
      if (!AREA_SLUG_KEY.test(slug)) {
        return {
          ok: false,
          error: `${path}.areaIcons key "${slug}" must be a lowercase area slug`,
        };
      }
      const checked = readAxis(icon, AREA_ICON_IDS, `${path}.areaIcons.${slug}`);
      if (!checked.ok) return checked;
      icons[slug] = checked.value;
    }
    if (Object.keys(icons).length > 0) out.areaIcons = icons;
  }

  return { ok: true, ...out };
}

/**
 * Read `chrome.domainPicker` from a theme file into a validated choice.
 *
 * Theme files require `mode`; `location`, `indicator`, `areaIcons`, and legacy
 * `recipe`/`showDots` are optional.
 */
export function parseDomainPickerChoice(
  raw: unknown,
  path: string,
): { ok: true; value: DomainPickerChoice } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `${path} must be an object` };
  }
  const mode = readAxis(raw.mode, DOMAIN_PICKER_CHOICES, `${path}.mode`);
  if (!mode.ok) return mode;

  const shared = parseSharedFields(raw, path);
  if (!shared.ok) return shared;

  const value: DomainPickerChoice = { mode: mode.value };
  if (shared.recipe) value.recipe = shared.recipe;
  if (shared.location !== undefined) value.location = shared.location;
  if (shared.indicator !== undefined) value.indicator = shared.indicator;
  if (shared.areaIcons) value.areaIcons = shared.areaIcons;
  return { ok: true, value };
}

/**
 * Read an operator override from localStorage.
 *
 * Unlike a theme file, an override may name only `location`, `indicator`, or
 * `areaIcons` without pinning a `mode`.
 */
export function parseDomainPickerOverride(
  raw: unknown,
  path: string,
):
  | { ok: true; value: Partial<DomainPickerChoice> }
  | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `${path} must be an object` };
  }
  const value: Partial<DomainPickerChoice> = {};
  if (raw.mode !== undefined) {
    const mode = readAxis(raw.mode, DOMAIN_PICKER_CHOICES, `${path}.mode`);
    if (!mode.ok) return mode;
    value.mode = mode.value;
  }
  const shared = parseSharedFields(raw, path);
  if (!shared.ok) return shared;
  if (shared.recipe) value.recipe = shared.recipe;
  if (shared.location !== undefined) value.location = shared.location;
  if (shared.indicator !== undefined) value.indicator = shared.indicator;
  if (shared.areaIcons) value.areaIcons = shared.areaIcons;
  return { ok: true, value };
}
