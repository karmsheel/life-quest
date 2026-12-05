import { isDarkBackground, mix } from "./color.ts";
import type { ForgeSkin, SkinColors } from "./types.ts";

/**
 * The Nous theme, from Hermes Desktop's bundled presets
 * (`apps/shared/src/theme-presets.ts` + `apps/desktop/src/themes/presets.ts`),
 * where it is the product identity `DEFAULT_SKIN_NAME`. LifeQuest carries the
 * name and the blue inks, and the night palette is Hermes's verbatim. The day
 * neutrals are deliberately re-seated: beside Forge's day mat, Hermes's
 * near-white grey read as pale, so the day ladder sinks to Forge's luminance
 * band while keeping Nous's cool hue (see the day palette below).
 *
 * It ships no font opinion: Hermes's theme model keeps layout, sizing, radius
 * and typography out of the palette (`types.ts`: "Everything else ...
 * lives in styles.css"), and the theme declares only the system stacks. It also
 * carries no imagery and no second accent, so the skin has no CSS layer.
 */

/* ── Nous ────────────────────────────────────────────────────────────────────
 * "GitHub chrome, Nous blue accent." A fork of the GitHub VS Code theme with
 * only the accent family re-seeded. Night keeps every upstream neutral; day
 * drops its near-white greys into Forge's day band (`#eaedf2` mat, `#eceff3`
 * rail, `#edf0f4` quiet fill, `#c9d1d9` hairline) so the two light themes sit
 * at the same depth. The sheet, the inks and the blue family stay Nous's.
 *
 * Two seeds, one hue. `#0053fd` is the brand colour and reads 5.4:1 on the
 * light sidebar, but only 3.6:1 on the near-black dark one, so dark carries
 * `#4a84fe` — the same hue (263°) lifted to clear AA at 5.9:1.
 *
 * The soft surfaces (`secondary`, `accent`, `userBubble`) are the author's
 * OKLab blends of those seeds into their backgrounds, which is what keeps a
 * saturated blue from drifting violet on its way to white. They are literals
 * here because they are literals upstream; `mixOklab` in `color.ts` is what the
 * rest of our derived tokens use, for the same reason.
 */
const NOUS_BLUE = "#0053fd";
const NOUS_BLUE_DARK = "#4a84fe";

/**
 * The night ladder, re-seated for LifeQuest.
 *
 * GitHub Dark Default puts its cards **below** its page (`#010409` under
 * `#0d1117`), the inverse of LifeQuest's Dark Ladder. The palette is otherwise
 * Hermes's, but the two surfaces trade places: GitHub's darkest ink becomes the
 * page and its canvas default the card step above it, so the page is the
 * darkest surface in the window and Nous night reads as deep as Forge's. The
 * mat the rail and titlebar wear is the same blend Forge uses for its quiet
 * band — between the page and the cards, never below the page.
 */
const NOUS_NIGHT_PAGE = "#010409";
const NOUS_NIGHT_CARD = "#0d1117";
const NOUS_NIGHT_BAND = mix(NOUS_NIGHT_PAGE, NOUS_NIGHT_CARD, 0.36);

export const nousSkin: ForgeSkin = {
  name: "nous",
  label: "Nous",
  description: "GitHub chrome, Nous blue accent",
  /**
   * `background` and `card` are Hermes's **swapped**, and that is deliberate.
   *
   * LifeQuest's light ladder sinks the mat below the sheet: `colors.background`
   * becomes `--canvas-base` (the rail and titlebar) and `colors.card` becomes
   * `--background` (the sheet). Hermes has no such ladder — its `background` is
   * the page and its `card` is the raised surface. Read straight across, Nous
   * would paint a *white rail around a grey sheet*: GitHub's layout inverted.
   * So Hermes's page white goes in `card` and its grey sidebar goes in
   * `background`, which renders the layout GitHub actually has.
   */
  colors: {
    /**
     * Hermes's day page white is the sheet; its grey sidebar is the mat. The
     * greys here are **not** upstream literals any more: the operator's Forge
     * day mat is a real step off white, and beside it Nous's `#f6f8fa` read as
     * almost white. The day neutrals therefore sink to Forge's luminance band
     * (`#eaedf2` mat, `#edf0f4` quiet fill, `#c9d1d9` hairline) while staying
     * cool and on Nous's hue. The white sheet and the blue inks are unchanged,
     * so it still reads as Nous — just no longer paler than the app beside it.
     */
    background: "#eaedf2", // the mat/rail tone, re-seated to Forge's day band
    foreground: "#1f2328",
    card: "#ffffff", // Hermes `background` — the sheet stays white
    cardForeground: "#1f2328",
    muted: "#edf0f4",
    mutedForeground: "#5f6771",
    popover: "#ffffff",
    popoverForeground: "#1f2328",
    primary: NOUS_BLUE,
    primaryForeground: "#ffffff",
    secondary: "#deeaff",
    secondaryForeground: "#1f2328",
    accent: "#d3e1f7",
    accentForeground: "#1f2328",
    border: "#c9d1d9",
    input: "#ffffff",
    ring: NOUS_BLUE,
    midground: NOUS_BLUE,
    midgroundForeground: "#ffffff",
    composerRing: NOUS_BLUE,
    destructive: "#cf222e",
    destructiveForeground: "#ffffff",
    sidebarBackground: "#eceff3",
    sidebarBorder: "#c9d1d9",
    userBubble: "#dae7fd",
    userBubbleBorder: "#c9d1d9",
  },
  darkColors: {
    background: NOUS_NIGHT_PAGE,
    foreground: "#e6edf3",
    card: NOUS_NIGHT_CARD,
    cardForeground: "#e6edf3",
    muted: NOUS_NIGHT_BAND,
    mutedForeground: "#7d8590",
    popover: "#161b22",
    popoverForeground: "#e6edf3",
    primary: NOUS_BLUE_DARK,
    primaryForeground: "#161616",
    secondary: "#1d2e4f",
    secondaryForeground: "#e6edf3",
    accent: "#17243a",
    accentForeground: "#e6edf3",
    border: "#30363d",
    input: "#0d1117",
    ring: NOUS_BLUE_DARK,
    midground: NOUS_BLUE_DARK,
    midgroundForeground: "#161616",
    composerRing: NOUS_BLUE_DARK,
    destructive: "#f85149",
    destructiveForeground: "#ffffff",
    sidebarBackground: "#010409",
    sidebarBorder: "#30363d",
    userBubble: "#07162c",
    userBubbleBorder: "#30363d",
  },
};

/* ── Graphite ───────────────────────────────────────────────────────────────
 * The old dark-only `mono` grown into the two-palette Graphite theme: paper by
 * day, charcoal and ash by night. Every token is neutral — including the
 * semantic success/info inks, which is the one place the old mono still leaked
 * colour — so the theme is what it says it is at both times of day.
 */
export const graphiteSkin: ForgeSkin = {
  name: "graphite",
  label: "Graphite",
  description: "Paper and graphite by day, charcoal and ash by night — no colour at all",
  colors: {
    background: "#E7E7E7",
    foreground: "#1B1B1B",
    card: "#FAFAFA",
    cardForeground: "#1B1B1B",
    muted: "#EFEFEF",
    mutedForeground: "#6B6B6B",
    popover: "#FFFFFF",
    popoverForeground: "#1B1B1B",
    primary: "#2E2E2E",
    primaryForeground: "#F7F7F7",
    secondary: "#DCDCDC",
    secondaryForeground: "#242424",
    accent: "#D4D4D4",
    accentForeground: "#141414",
    border: "#C8C8C8",
    input: "#BEBEBE",
    ring: "#5A5A5A",
    midground: "#5A5A5A",
    midgroundForeground: "#FFFFFF",
    destructive: "#3F3F3F",
    destructiveForeground: "#FFFFFF",
    sidebarBackground: "#E3E3E3",
    sidebarBorder: "#CDCDCD",
    success: "#4E4E4E",
    info: "#4E4E4E",
  },
  darkColors: {
    background: "#0E0E0E",
    foreground: "#EAEAEA",
    card: "#141414",
    cardForeground: "#EAEAEA",
    muted: "#1E1E1E",
    mutedForeground: "#808080",
    popover: "#181818",
    popoverForeground: "#EAEAEA",
    primary: "#EAEAEA",
    primaryForeground: "#0E0E0E",
    secondary: "#262626",
    secondaryForeground: "#C8C8C8",
    accent: "#222222",
    accentForeground: "#D8D8D8",
    border: "#2A2A2A",
    input: "#2A2A2A",
    ring: "#9A9A9A",
    midground: "#9A9A9A",
    midgroundForeground: "#0E0E0E",
    destructive: "#A0A0A0",
    destructiveForeground: "#0E0E0E",
    sidebarBackground: "#0A0A0A",
    sidebarBorder: "#202020",
    success: "#C0C0C0",
    info: "#C0C0C0",
  },
};

/* ── Forge ──────────────────────────────────────────────────────────────────
 * "Cooling steel and ash, one ember burning through." Forge always had the right
 * ingredients — near-black steel, a single ember — but it mixed the ember into
 * every structural line and tinted fill, so the whole window sat in the same
 * muddy brown. This is the Nous recipe applied to Forge's palette: deep neutral
 * greys do the structure, the ladder does the depth, and the ember is spent on
 * one thing — the highlight.
 *
 * The ladder is the shipped one. At night the page is the deepest ink, cards and
 * popovers step up off it, and the rail wears the quiet band between them. By
 * day the mat sinks below the paper. The neutral greys carry a trace of warmth
 * (the forge is cooling, not cold), but they are greys: every border, seam and
 * quiet fill is a neutral step, never a brown wash.
 *
 * Two ember seeds, one hue, exactly as Nous has two blues. `#B4471F` is the day
 * brand: dark enough for white text and for links on paper. Dark takes the same
 * hue to `#FFA45C` — the shipped Forge *highlight* pushed one step toward its
 * saturated seed so the raised key's 14px label clears AA when the primary is
 * mixed 56% into the page. The highlight itself (`#FFB56B`) stays on the
 * surfaces it was tuned for: the Q emblem, accent text and the tinted fills.
 * `primaryForeground` is then a near-black ember ink, not white: the glow is the
 * surface, and the text is the coal.
 *
 * The tinted surfaces are the one place the ember is allowed to mix into the
 * greys. They are declared here as literals, the way Nous declares its blue
 * surfaces, so the selected row and the composer stay ember-tinted without the
 * border, the rail, the page or the cards picking the tint up.
 */
const FORGE_HIGHLIGHT = "#FFB56B";
const FORGE_EMBER = "#FFA45C";
const FORGE_EMBER_DEEP = "#B4471F";
const FORGE_EMBER_INK = "#241307";
const FORGE_EMBER_TEXT = "#FFC78E";

const FORGE_LIGHT = {
  /** The mat: warm grey paper, one step under the sheet. */
  background: "#F0EDE7",
  /** The sheet and cards: the lit surface. */
  card: "#FBFAF8",
  foreground: "#1B1917",
  muted: "#F2F0EC",
  mutedForeground: "#6B6660",
  popover: "#FFFFFF",
  primary: FORGE_EMBER_DEEP,
  primaryForeground: "#FFFFFF",
  /** The ember mixed into paper, never a brown border. */
  secondary: "#FBE7D9",
  secondaryForeground: "#7A3415",
  accent: "#F6DBC8",
  accentForeground: "#6F2F12",
  border: "#D8D0C6",
  input: "#CDBBAE",
  ring: "#C2531F",
  destructive: "#B3261E",
  sidebarBackground: "#F2EFE9",
  sidebarBorder: "#D8D0C6",
  userBubble: "#FFFFFF",
  userBubbleBorder: "#1B1917",
  success: "#2F7A4A",
  info: "#3D6F94",
} as const;

const FORGE_DARK = {
  /** The page: the deepest ink in the window. */
  background: "#0A0A0B",
  /** Cards and panels: one clear step up, still nearly black. */
  card: "#141416",
  foreground: "#F4F2EF",
  /** The quiet band between the page and the cards; the rail wears it. */
  muted: "#101012",
  mutedForeground: "#918D88",
  popover: "#1B1B1E",
  primary: FORGE_EMBER,
  primaryForeground: FORGE_EMBER_INK,
  /** The ember in the dark: a deep coal-brown fill, ember text. */
  secondary: "#33200F",
  secondaryForeground: FORGE_EMBER_TEXT,
  accent: "#402713",
  accentForeground: FORGE_HIGHLIGHT,
  border: "#36353A",
  input: "#3E3D43",
  ring: FORGE_EMBER,
  destructive: "#D93A3F",
  sidebarBackground: "#0A0A0B",
  sidebarBorder: "#36353A",
  userBubble: "#2A160A",
  userBubbleBorder: "#4A2A16",
  success: "#74C69D",
  info: "#8AB4F8",
} as const;

export const forgeSkin: ForgeSkin = {
  name: "forge",
  label: "Forge",
  description: "Cooling steel and ash around one ember highlight",
  colors: {
    background: FORGE_LIGHT.background,
    foreground: FORGE_LIGHT.foreground,
    card: FORGE_LIGHT.card,
    cardForeground: FORGE_LIGHT.foreground,
    muted: FORGE_LIGHT.muted,
    mutedForeground: FORGE_LIGHT.mutedForeground,
    popover: FORGE_LIGHT.popover,
    popoverForeground: FORGE_LIGHT.foreground,
    primary: FORGE_LIGHT.primary,
    primaryForeground: FORGE_LIGHT.primaryForeground,
    secondary: FORGE_LIGHT.secondary,
    secondaryForeground: FORGE_LIGHT.secondaryForeground,
    accent: FORGE_LIGHT.accent,
    accentForeground: FORGE_LIGHT.accentForeground,
    border: FORGE_LIGHT.border,
    input: FORGE_LIGHT.input,
    ring: FORGE_LIGHT.ring,
    midground: FORGE_LIGHT.ring,
    composerRing: FORGE_LIGHT.ring,
    destructive: FORGE_LIGHT.destructive,
    destructiveForeground: "#FFFFFF",
    sidebarBackground: FORGE_LIGHT.sidebarBackground,
    sidebarBorder: FORGE_LIGHT.sidebarBorder,
    // Day composer / user bubble: paper white with a firm dark outline
    userBubble: FORGE_LIGHT.userBubble,
    userBubbleBorder: FORGE_LIGHT.userBubbleBorder,
    composerForeground: FORGE_LIGHT.foreground,
    composerPlaceholder: "#8A8279",
    success: FORGE_LIGHT.success,
    info: FORGE_LIGHT.info,
  },
  darkColors: {
    background: FORGE_DARK.background,
    foreground: FORGE_DARK.foreground,
    card: FORGE_DARK.card,
    cardForeground: FORGE_DARK.foreground,
    // The quiet band the mat reads: the rail and the titlebar wear the dock's own
    // bottom action row's ink, a step under the cards and clear of the page.
    muted: FORGE_DARK.muted,
    mutedForeground: FORGE_DARK.mutedForeground,
    popover: FORGE_DARK.popover,
    popoverForeground: FORGE_DARK.foreground,
    primary: FORGE_DARK.primary,
    primaryForeground: FORGE_DARK.primaryForeground,
    secondary: FORGE_DARK.secondary,
    secondaryForeground: FORGE_DARK.secondaryForeground,
    accent: FORGE_DARK.accent,
    accentForeground: FORGE_DARK.accentForeground,
    border: FORGE_DARK.border,
    input: FORGE_DARK.input,
    ring: FORGE_DARK.ring,
    midground: FORGE_EMBER_TEXT,
    // The line/shadows use the mid ember rather than the highlight: the focus
    // ring can glow, but a hairline at full `#FFB56B` would draw every seam.
    composerRing: "#E86A33",
    destructive: FORGE_DARK.destructive,
    destructiveForeground: "#FFFFFF",
    sidebarBackground: FORGE_DARK.sidebarBackground,
    sidebarBorder: FORGE_DARK.sidebarBorder,
    userBubble: FORGE_DARK.userBubble,
    userBubbleBorder: FORGE_DARK.userBubbleBorder,
    success: FORGE_DARK.success,
    info: FORGE_DARK.info,
    /**
     * The brand's own lockup inks, and the one palette that overrides the
     * derived trio: both words in the same light cream, the Q emblem in the
     * highlight. They are the colours the operator settled the mark on, lifted
     * to the theme's own ember so the emblem is the same light as the accent.
     * The day palette derives (dark ink for both words, brand primary for the
     * emblem) so it never paints cream on paper. Every other skin derives from
     * its own palette.
     */
    logoLife: "#F8E5C8",
    logoIcon: FORGE_HIGHLIGHT,
    logoUest: "#F8E5C8",
  },
};

export const BUILTIN_SKINS: Record<string, ForgeSkin> = {
  forge: forgeSkin,
  nous: nousSkin,
  graphite: graphiteSkin,
};

export const BUILTIN_SKIN_LIST = Object.values(BUILTIN_SKINS);

export const DEFAULT_SKIN_NAME = "forge";

/**
 * The theme the window hands itself to when the one it is wearing cannot paint
 * the colour mode it is being asked for — a one-palette installed theme met by a
 * day/night switch. Nous ships both palettes, so the switch always lands on a
 * theme that can show the answer instead of leaving a light palette in the dark.
 */
export const FALLBACK_SKIN_NAME = "nous";

/**
 * Names that moved when themes were renamed or retired. Storage is read through
 * this map before validation: an operator who was wearing `mono` or the later
 * `grayscale` opens on Graphite, one who was wearing `forge-os` opens on Forge,
 * a theme taken out of the product hands the window back to the fallback theme
 * the day/night switch uses, and no old name leaves a hole in the quick menu.
 */
const LEGACY_SKIN_NAMES: Record<string, string> = {
  mono: "graphite",
  grayscale: "graphite",
  "forge-os": "forge",
  "nous-classic": FALLBACK_SKIN_NAME,
  midnight: FALLBACK_SKIN_NAME,
  ember: FALLBACK_SKIN_NAME,
  cyberpunk: FALLBACK_SKIN_NAME,
};

export function resolveLegacySkinName(name: string | null): string | null {
  if (!name) return null;
  return LEGACY_SKIN_NAMES[name] ?? name;
}

export const BUILTIN_SKIN_NAMES = BUILTIN_SKIN_LIST.map((s) => s.name);

export function isBuiltinSkinName(value: string | null): value is string {
  return Boolean(value && BUILTIN_SKINS[value]);
}

export function resolveSkinPalette(skin: ForgeSkin, mode: "light" | "dark"): SkinColors {
  if (mode === "dark" && skin.darkColors) return skin.darkColors;
  return skin.colors;
}

/** Whether a skin has a palette appropriate for the given color mode. */
export function skinSupportsMode(skin: ForgeSkin, mode: "light" | "dark"): boolean {
  const dark = isDarkBackground(resolveSkinPalette(skin, mode).background);
  return mode === "dark" ? dark : !dark;
}

export function filterSkinsForMode(skins: ForgeSkin[], mode: "light" | "dark"): ForgeSkin[] {
  return skins.filter((skin) => skinSupportsMode(skin, mode));
}

/** Whether a skin has distinct palettes for both day and night. */
export function skinSupportsBothModes(skin: ForgeSkin): boolean {
  return skinSupportsMode(skin, "light") && skinSupportsMode(skin, "dark");
}

export function filterSkinsForPreference(
  skins: ForgeSkin[],
  preference: "system" | "light" | "dark",
): ForgeSkin[] {
  if (preference === "system") {
    return skins.filter(skinSupportsBothModes);
  }
  return filterSkinsForMode(skins, preference);
}

