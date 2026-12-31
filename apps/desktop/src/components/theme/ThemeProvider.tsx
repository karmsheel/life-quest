import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  applyThemePreference,
  getStoredTheme,
  resolveThemePreference,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "@/lib/theme";
import { applySkin } from "@/lib/themes/apply-skin";
import {
  getStoredSkinFavorites,
  persistSkinFavorites,
  toggleSkinFavorite,
  withoutSkinFavorite,
} from "@/lib/themes/favorites";
import {
  DEFAULT_SKIN_NAME,
  FALLBACK_SKIN_NAME,
  isBuiltinSkinName,
  skinSupportsMode,
} from "@/lib/themes/presets";
import { listAllSkins, resolveSkin } from "@/lib/themes/registry";
import { getStoredSkinName, persistSkinName } from "@/lib/themes/storage";
import {
  installTheme,
  uninstallTheme,
  type InstallResult,
} from "@/lib/themes/user-themes";
import type { ForgeSkin } from "@/lib/themes/types";
import {
  applyChrome,
  applyMaterial,
  applyScene,
  BACKDROPS,
  BACKGROUND_IMAGE_BLURS,
  BACKGROUND_IMAGE_DIMS,
  BACKGROUND_IMAGE_FITS,
  BACKGROUND_IMAGE_POSITIONS,
  BACKGROUND_IMAGE_FILE,
  CHAT_DOCK_SIDES,
  DEFAULT_BACKGROUND_IMAGE,
  DEFAULT_THEME_CHROME,
  DEFAULT_THEME_MATERIAL,
  DEFAULT_THEME_SCENE,
  DENSITIES,
  DOMAIN_PLACES,
  DOMAIN_FRAMES,
  DOMAIN_VARIANTS,
  layerChrome,
  layerComposition,
  layerScene,
  MOTIONS,
  PANEL_OCCLUSIONS,
  parseThemeFile,
  RADII,
  NAV_RAIL_PLACES,
  NAV_RAIL_WIDTHS,
  resolveChrome,
  resolveMaterial,
  resolveScene,
  SCENE_BACKDROPS,
  SCENE_CANVAS_FRAMES,
  SCENE_CARD_FRAMES,
  SCENE_INTENSITIES,
  SHADOWS,
  TITLEBAR_SIZES,
  TYPE_SCALES,
  mergeAgentPickerOverride,
  mergeDomainPickerOverride,
  parseAgentPickerChoice,
  parseDomainPickerOverride,
  REVIEW_LAYOUTS,
  WING_PLACES,
  WING_VARIANTS,
  type CompositionOverride,
  type ThemeBackgroundImage,
  type ThemeBackgroundPanels,
  type ThemeChrome,
  type ThemeChromeOverride,
  type ThemeComposition,
  type ThemeFile,
  type ThemeMaterial,
  type ThemeScene,
  type ThemeSceneOverride,
} from "@/lib/themes/theme-file";

/**
 * The v1 spike kept the worn theme's name in localStorage. Main now owns that
 * answer (`theme-state.json`) so the companion's `get_theme` can read it; this
 * key is read once at startup and migrated.
 */
const LEGACY_THEME_FILE_STORAGE_KEY = "lifequest-theme-file";
/**
 * How long a theme the companion just wrote is shown before it hands the window
 * back. Ten seconds is long enough to look at, short enough that a bad write
 * cannot strand the operator in a shell they cannot navigate.
 */
const THEME_PREVIEW_MS = 10_000;

/**
 * The operator's own material overrides, kept per window like the skin.
 *
 * A theme (or the companion that wrote it) chooses the material, but the
 * operator is the one looking at it: Settings → Appearance can tune any of the
 * six axes and the choice is layered over whatever theme is worn. It is not a
 * theme file and never enters the vault; `Reset` returns to the theme's own
 * material.
 */
const MATERIAL_OVERRIDE_STORAGE_KEY = "lifequest-material-override";

/** The operator's own chrome picks, per window, layered over the theme's. */
const CHROME_OVERRIDE_STORAGE_KEY = "lifequest-chrome-override";

/**
 * The operator's own scene pick, per window, layered over the theme's.
 *
 * A scene is decoration the operator is the one looking at; a theme may name a
 * sky, but Settings can quiet it without editing the file. Never a theme file.
 */
const SCENE_OVERRIDE_STORAGE_KEY = "lifequest-scene-override";

/**
 * The operator's own composition pick, per window: wear the theme's widgets, or
 * hide them. One axis on purpose — a composition is opt-out, never a drag-and-
 * drop editor — and Reset hands it back to the theme like the other layers.
 */
const COMPOSITION_OVERRIDE_STORAGE_KEY = "lifequest-composition-override";

/** Optional palette override when picking a named palette over a theme with locked colors. */
const PALETTE_OVERRIDE_STORAGE_KEY = "lifequest-palette-override";

function readStoredPaletteOverride(): string | null {
  try {
    const raw = localStorage.getItem(PALETTE_OVERRIDE_STORAGE_KEY);
    if (raw && /^[a-z0-9][a-z0-9-]{1,39}$/.test(raw)) return raw;
    return null;
  } catch {
    return null;
  }
}

function persistPaletteOverride(palette: string | null): void {
  try {
    if (!palette) {
      localStorage.removeItem(PALETTE_OVERRIDE_STORAGE_KEY);
    } else {
      localStorage.setItem(PALETTE_OVERRIDE_STORAGE_KEY, palette);
    }
  } catch {
    /* ignore */
  }
}

const MATERIAL_ENUMS = {
  radius: RADII,
  density: DENSITIES,
  motion: MOTIONS,
  shadow: SHADOWS,
  typeScale: TYPE_SCALES,
  backdrop: BACKDROPS,
} as const;

function readStoredMaterialOverride(): Partial<ThemeMaterial> {
  try {
    const raw = JSON.parse(
      localStorage.getItem(MATERIAL_OVERRIDE_STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    const override: Partial<ThemeMaterial> = {};
    for (const [key, allowed] of Object.entries(MATERIAL_ENUMS)) {
      const value = raw[key];
      if (typeof value === "string" && (allowed as readonly string[]).includes(value)) {
        (override as Record<string, string>)[key] = value;
      }
    }
    return override;
  } catch {
    return {};
  }
}

function readStoredChromeOverride(): ThemeChromeOverride {
  try {
    const raw = JSON.parse(
      localStorage.getItem(CHROME_OVERRIDE_STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    const override: ThemeChromeOverride = {};
    const pick = <T extends string>(
      value: unknown,
      allowed: readonly T[],
    ): T | undefined =>
      typeof value === "string" && (allowed as readonly string[]).includes(value)
        ? (value as T)
        : undefined;
    if (isRecord(raw.wingSwitcher)) {
      const wing = {
        ...(pick(raw.wingSwitcher.place, WING_PLACES)
          ? { place: pick(raw.wingSwitcher.place, WING_PLACES)! }
          : {}),
        ...(pick(raw.wingSwitcher.variant, WING_VARIANTS)
          ? { variant: pick(raw.wingSwitcher.variant, WING_VARIANTS)! }
          : {}),
      };
      if (Object.keys(wing).length > 0) override.wingSwitcher = wing;
    }
    if (isRecord(raw.domainSwitcher)) {
      const domain = {
        ...(pick(raw.domainSwitcher.place, DOMAIN_PLACES)
          ? { place: pick(raw.domainSwitcher.place, DOMAIN_PLACES)! }
          : {}),
        ...(pick(raw.domainSwitcher.variant, DOMAIN_VARIANTS)
          ? { variant: pick(raw.domainSwitcher.variant, DOMAIN_VARIANTS)! }
          : {}),
        ...(pick(raw.domainSwitcher.frame, DOMAIN_FRAMES)
          ? { frame: pick(raw.domainSwitcher.frame, DOMAIN_FRAMES)! }
          : {}),
      };
      if (Object.keys(domain).length > 0) override.domainSwitcher = domain;
    }
    if (isRecord(raw.chatDock)) {
      const side = pick(raw.chatDock.side, CHAT_DOCK_SIDES);
      if (side) override.chatDock = { side };
    }
    if (isRecord(raw.titlebar)) {
      const size = pick(raw.titlebar.size, TITLEBAR_SIZES);
      if (size) override.titlebar = { size };
    }
    if (isRecord(raw.navRail)) {
      const place = pick(raw.navRail.place, NAV_RAIL_PLACES);
      const width = pick(raw.navRail.width, NAV_RAIL_WIDTHS);
      if (place || width) {
        override.navRail = {
          ...(place ? { place } : {}),
          ...(width ? { width } : {}),
        };
      }
    }
    /*
     * The picker's branch is the one stored value that is not a flat bag of
     * enums, so it goes back through the same parser a theme file does: the
     * stored JSON is a previous version's word, and a stale or hand-edited mode
     * name must be dropped rather than trusted into the dock. A refusal here is
     * silence, not an error surface — localStorage is not a file the operator
     * edits, so the honest recovery is the default look.
     */
    if (isRecord(raw.agentPicker)) {
      const parsed = parseAgentPickerChoice(raw.agentPicker, "agentPicker");
      if (parsed.ok) override.agentPicker = parsed.value;
    }
    /*
     * Same rule as the agent picker: a stored mode the parser does not know
     * is dropped, and the lens falls back to the variant's shape rather than
     * wearing a word the renderer has never drawn.
     */
    if (isRecord(raw.domainPicker)) {
      const parsed = parseDomainPickerOverride(raw.domainPicker, "domainPicker");
      if (parsed.ok && Object.keys(parsed.value).length > 0) {
        override.domainPicker = parsed.value;
      }
    }
    const reviewLayout = pick(raw.reviewLayout, REVIEW_LAYOUTS);
    if (reviewLayout) override.reviewLayout = reviewLayout;
    return override;
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function persistChromeOverride(override: ThemeChromeOverride): void {
  try {
    if (Object.keys(override).length === 0) {
      localStorage.removeItem(CHROME_OVERRIDE_STORAGE_KEY);
    } else {
      localStorage.setItem(CHROME_OVERRIDE_STORAGE_KEY, JSON.stringify(override));
    }
  } catch {
    /* ignore */
  }
}

function persistMaterialOverride(override: Partial<ThemeMaterial>): void {
  try {
    if (Object.keys(override).length === 0) {
      localStorage.removeItem(MATERIAL_OVERRIDE_STORAGE_KEY);
    } else {
      localStorage.setItem(MATERIAL_OVERRIDE_STORAGE_KEY, JSON.stringify(override));
    }
  } catch {
    /* ignore */
  }
}


/**
 * Read the operator's stored picture override.
 *
 * `null` is a real value — the operator removed the theme's picture, which is
 * how a theme that names one can be hidden without editing its file — so it
 * must survive the read. A malformed object (a bad file name or an unknown
 * axis) is dropped entirely rather than half-trusted: the override then says
 * nothing about the picture, exactly as if the operator never picked one.
 */
function readStoredBackgroundImage(
  value: unknown,
): ThemeBackgroundImage | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const file = value.file;
  if (typeof file !== "string" || !BACKGROUND_IMAGE_FILE.test(file)) {
    return undefined;
  }
  const pick = <T extends string>(
    candidate: unknown,
    allowed: readonly T[],
  ): T | undefined =>
    typeof candidate === "string" && (allowed as readonly string[]).includes(candidate)
      ? (candidate as T)
      : undefined;
  // A declared axis that is not in its allow-list makes the whole object
  // untrustworthy; an absent axis falls back to the model's default.
  const fit =
    value.fit === undefined
      ? DEFAULT_BACKGROUND_IMAGE.fit
      : pick(value.fit, BACKGROUND_IMAGE_FITS);
  const position =
    value.position === undefined
      ? DEFAULT_BACKGROUND_IMAGE.position
      : pick(value.position, BACKGROUND_IMAGE_POSITIONS);
  const dim =
    value.dim === undefined
      ? DEFAULT_BACKGROUND_IMAGE.dim
      : pick(value.dim, BACKGROUND_IMAGE_DIMS);
  const blur =
    value.blur === undefined
      ? DEFAULT_BACKGROUND_IMAGE.blur
      : pick(value.blur, BACKGROUND_IMAGE_BLURS);
  if (!fit || !position || !dim || !blur) return undefined;
  return { file, fit, position, dim, blur };
}

/**
 * Read the operator's stored panel shades.
 *
 * Partial by design: a theme file — and so an override — may name one panel and
 * leave the other to the theme. Each axis is validated on its own, so an
 * unknown word is dropped rather than poisoning its sibling.
 */
function readStoredBackgroundPanels(
  value: unknown,
): Partial<ThemeBackgroundPanels> | undefined {
  if (!isRecord(value)) return undefined;
  const pick = <T extends string>(
    candidate: unknown,
    allowed: readonly T[],
  ): T | undefined =>
    typeof candidate === "string" && (allowed as readonly string[]).includes(candidate)
      ? (candidate as T)
      : undefined;
  const panels: Partial<ThemeBackgroundPanels> = {};
  const navRail = pick(value.navRail, PANEL_OCCLUSIONS);
  if (navRail) panels.navRail = navRail;
  const chat = pick(value.chat, PANEL_OCCLUSIONS);
  if (chat) panels.chat = chat;
  return Object.keys(panels).length > 0 ? panels : undefined;
}

function readStoredSceneOverride(): ThemeSceneOverride {
  try {
    const raw = JSON.parse(
      localStorage.getItem(SCENE_OVERRIDE_STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    const override: ThemeSceneOverride = {};
    if (isRecord(raw.frames)) {
      const canvas = raw.frames.canvas;
      const cards = raw.frames.cards;
      override.frames = {
        ...(typeof canvas === "string" &&
        (SCENE_CANVAS_FRAMES as readonly string[]).includes(canvas)
          ? { canvas: canvas as ThemeScene["frames"]["canvas"] }
          : {}),
        ...(typeof cards === "string" &&
        (SCENE_CARD_FRAMES as readonly string[]).includes(cards)
          ? { cards: cards as ThemeScene["frames"]["cards"] }
          : {}),
      };
      if (Object.keys(override.frames).length === 0) delete override.frames;
    }
    if (isRecord(raw.background)) {
      const preset = raw.background.preset;
      const intensity = raw.background.intensity;
      const image = readStoredBackgroundImage(raw.background.image);
      const panels = readStoredBackgroundPanels(raw.background.panels);
      override.background = {
        ...(typeof preset === "string" &&
        (SCENE_BACKDROPS as readonly string[]).includes(preset)
          ? { preset: preset as ThemeScene["background"]["preset"] }
          : {}),
        ...(typeof intensity === "string" &&
        (SCENE_INTENSITIES as readonly string[]).includes(intensity)
          ? { intensity: intensity as ThemeScene["background"]["intensity"] }
          : {}),
        // `undefined` is "the stored pick says nothing about a picture";
        // `null` is the operator hiding the theme's picture and must survive.
        ...(image !== undefined ? { image } : {}),
        // Panel shades are partial: the operator may have moved only one.
        ...(panels !== undefined ? { panels } : {}),
      };
      if (Object.keys(override.background).length === 0) delete override.background;
    }
    return override;
  } catch {
    return {};
  }
}

function readStoredCompositionOverride(): CompositionOverride {
  try {
    const raw = JSON.parse(
      localStorage.getItem(COMPOSITION_OVERRIDE_STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    return raw.enabled === false ? { enabled: false } : {};
  } catch {
    return {};
  }
}

function persistCompositionOverride(override: CompositionOverride): void {
  try {
    if (override.enabled === false) {
      localStorage.setItem(
        COMPOSITION_OVERRIDE_STORAGE_KEY,
        JSON.stringify({ enabled: false }),
      );
    } else {
      localStorage.removeItem(COMPOSITION_OVERRIDE_STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
}

function persistSceneOverride(override: ThemeSceneOverride): void {
  try {
    if (Object.keys(override).length === 0) {
      localStorage.removeItem(SCENE_OVERRIDE_STORAGE_KEY);
    } else {
      localStorage.setItem(SCENE_OVERRIDE_STORAGE_KEY, JSON.stringify(override));
    }
  } catch {
    /* ignore */
  }
}

/**
 * One saved version of a theme file, as main lists it.
 *
 * This is the undo history the preview gate never had: before a write replaces
 * a file, main snapshots the bytes it is about to replace. The snapshots live
 * under `userData/theme-history/`, not in `themes/`, so neither the list nor the
 * watcher can mistake a saved version for a theme.
 */
export interface ThemeHistoryVersion {
  /** Opaque main-side id — the restore call's argument, never a path. */
  id: string;
  /** ISO timestamp of the snapshot; the row shows it as relative time. */
  savedAt: string;
  /** The snapshot's own theme label, so a row says which look it was. */
  label: string;
  /** Size of the snapshot, so a row hints at what came back. */
  bytes: number;
}

interface ThemeContextValue {
  preference: ThemePreference;
  resolved: "light" | "dark";
  setPreference: (preference: ThemePreference) => void;
  skin: ForgeSkin;
  skinName: string;
  setSkin: (skinName: string) => void;
  /** Every theme this window can wear: the shipped ones, then the installed ones. */
  availableSkins: ForgeSkin[];
  /** The themes the operator brought in, in install order. */
  installedSkins: ForgeSkin[];
  /**
   * The starred names — the quick settings menu's whole list. Never empty by
   * default: an install that has never curated anything has every theme starred.
   */
  favoriteSkins: string[];
  isSkinFavorite: (skinName: string) => boolean;
  toggleSkinFavorite: (skinName: string) => void;
  /** Prove a parsed theme JSON and add it to what this window can wear. */
  installSkin: (raw: unknown) => InstallResult;
  /** Take an installed theme back out, unstarring it and leaving it if it is worn. */
  uninstallSkin: (skinName: string) => void;
  /**
   * The v2 theme file this window is wearing. `null` means the shell's default
   * chrome — a window that has never been given a theme file.
   */
  themeFile: ThemeFile | null;
  /** Where the shell's own components live, resolved from `themeFile` + overrides. */
  chrome: ThemeChrome;
  /** The operator's own chrome picks, layered over the theme's. */
  chromeOverride: ThemeChromeOverride;
  /** Change one or more chrome fields and wear the result at once. */
  setChromeOverride: (patch: ThemeChromeOverride) => void;
  /** Drop every operator chrome override and hand layout back to the theme. */
  resetChromeOverride: () => void;
  /** The material layer the window is actually wearing (theme + overrides). */
  material: ThemeMaterial;
  /** The operator's own material picks, layered over the theme's. */
  materialOverride: Partial<ThemeMaterial>;
  /** Set one or more material axes and wear the result at once. */
  setMaterialOverride: (patch: Partial<ThemeMaterial>) => void;
  /** Drop every operator override and hand the axes back to the theme. */
  resetMaterialOverride: () => void;
  /** The scene layer the window is actually wearing (theme + operator pick). */
  scene: ThemeScene;
  /** The operator's own scene pick, layered over the theme's. */
  sceneOverride: ThemeSceneOverride;
  /**
   * An object URL for the picture the window is wearing, from the app profile's
   * `backgrounds/`; null when there is no picture or its bytes could not be read
   * (the drawn preset still paints). Revoked when it is replaced.
   */
  sceneImageUrl: string | null;
  /**
   * Where the worn picture's bytes are. `none` = no picture named, `loading` =
   * in flight, `ready` = the URL is set, `missing` = the read was refused (a
   * theme may name a file this profile does not hold). The scene layer uses
   * this to fall back to the theme's drawn sky instead of leaving a hole.
   */
  sceneImageStatus: "none" | "loading" | "ready" | "missing";
  /** Set the background preset or intensity and wear the result at once. */
  setSceneOverride: (patch: ThemeSceneOverride) => void;
  /** Drop the operator's scene pick and hand the backdrop back to the theme. */
  resetSceneOverride: () => void;
  /**
   * Drop only the operator's picture pick (fit/position/dim/blur included) and
   * hand the picture — or the sky, when the theme has none — back to the theme.
   * The preset and intensity picks stay.
   */
  resetBackgroundOverride: () => void;
  /** The composition the window is wearing (theme + operator pick); null = none. */
  composition: ThemeComposition | null;
  /** The operator's own composition pick: wear the theme's widgets, or hide them. */
  compositionOverride: CompositionOverride;
  /** Wear the theme's widgets or hide them — the one composition axis. */
  setCompositionOverride: (override: CompositionOverride) => void;
  /** Drop the operator's pick and hand composition back to the theme. */
  resetCompositionOverride: () => void;
  /** A file the companion just wrote: worn, but not yet kept. */
  themePreview: { file: string; label: string } | null;
  /** Why the newest theme file was refused, if it was. */
  themeError: string | null;
  keepThemePreview: () => void;
  revertThemePreview: () => void;
  /**
   * Paint a draft theme without writing, keeping or previewing it — the
   * Customizations studio's live look while the operator edits. `null` ends draft
   * mode and hands the window back the kept theme; when a save has just left a
   * preview running, that preview keeps the window instead.
   */
  setDraftTheme: (theme: ThemeFile | null) => void;
  /**
   * Bumped when a write lands on disk while a draft is open. The draft cannot
   * survive that (the operator is editing bytes that just changed), so the
   * provider drops it and the page shows a notice instead of fighting the write.
   */
  draftDiscarded: number;
  /** Every valid theme file in the profile, in name order — the Settings list. */
  themeFiles: { file: string; theme: ThemeFile }[];
  /** The file the operator kept, as stored in main so the tools can read it. */
  keptFile: string | null;
  /** Wear one file as a preview (ten-second countdown). */
  applyThemeFile: (file: string) => void;
  /** Wear one file and keep it at once — the Settings "Keep" action. */
  keepThemeFile: (file: string) => void;
  /** Remove a theme file from the profile, clearing the kept name if it was it. */
  removeThemeFile: (file: string) => Promise<void>;
  /** Read the profile's themes/ directory again. */
  refreshThemeFiles: () => Promise<void>;
  /** Open the profile's themes/ directory in the OS file manager. */
  openThemesFolder: () => Promise<void>;
  /**
   * Write the theme this window is wearing as one JSON file: palette, material
   * and chrome. Returns the saved path, null when the operator cancelled.
   */
  exportCurrentTheme: () => Promise<{ path: string } | null>;
  /** Read one theme file's raw JSON text — the Customizations editor's load. */
  readThemeFile: (file: string) => Promise<string | null>;
  /**
   * Save an edited theme file. Main parses it with the same shared rules, so a
   * refusal names the field before anything reaches disk, and a changed file
   * previews through the same gate as a companion write.
   */
  writeThemeFile: (file: string, raw: string) => Promise<boolean>;
  /**
   * The saved versions of one theme file, newest first; `null` when main could
   * not read them (the refusal is in `themeError`).
   */
  readThemeHistory: (file: string) => Promise<ThemeHistoryVersion[] | null>;
  /**
   * Put one saved version back through main. Main re-validates the snapshot and
   * writes it through the same store, so a restore is itself undoable; the write
   * then previews through the watcher like any other change.
   */
  restoreThemeVersion: (file: string, id: string) => Promise<boolean>;
  /**
   * Bring a theme JSON in from disk. Main owns the file dialog and the parse
   * gate; the copy is an ordinary write, so it previews and never auto-keeps.
   * Returns the copied file and its label, or `null` when cancelled or refused.
   */
  importTheme: () => Promise<{ file: string; label: string } | null>;
  /** Stop wearing the kept file: the window returns to the shell's default look. */
  clearKeptTheme: () => Promise<void>;
  /** Named palette overriding a theme's own palette, or null when inheriting/default. */
  paletteOverride: string | null;
  /** True whenever any layer override sits on top of the active theme. */
  isModified: boolean;
  /** Short plain-English list of which parts have been modified from the active theme. */
  modificationSummary: string[];
  /** Drop every override (chrome, material, scene, composition, palette) in one step. */
  resetAllOverrides: () => void;
  /**
   * Snapshot the current resolved studio look (active theme + live overrides + palette)
   * into a new saved theme file, keep it cleanly, and clear overrides.
   */
  saveCurrentAsTheme: (
    label: string,
  ) => Promise<{ ok: true; file: string } | { ok: false; error: string }>;
  /** Active vault id fed from VaultProvider via DomainThemeBridge. */
  activeVaultId: string | null;
  /** Active area slug fed from VaultProvider via DomainThemeBridge (`null` on Life lens). */
  activeAreaSlug: string | null;
  /** Per-area theme assignments for the currently open vault (`areaSlug -> themeFile`). */
  areaThemesForVault: Record<string, string>;
  /** The theme file currently active for this area (area override if set, else global `keptFile`). */
  effectiveKeptFile: string | null;
  /** Called by DomainThemeBridge whenever the open vault or active area lens changes. */
  setActiveAreaContext: (vaultId: string | null, areaSlug: string | null) => void;
  /** Assign a theme file to one area of the open vault (`null` resets to Default/inherit). */
  setAreaTheme: (areaSlug: string, file: string | null) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function overlayColor(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith("rgb")) return trimmed;
  return null;
}

/**
 * Hand the native caption strip the fill the CSS titlebar is wearing. Exported for
 * the E2E harnesses that stand in for `ThemeProvider`'s stored-preference path:
 * they apply a skin directly (`applySkin`), and the overlay has to follow the same
 * way it does when the provider itself repaints.
 */
export function syncTitleBarOverlay() {
  const chrome = window.lifequest?.windowChrome;
  if (!chrome) return;
  const styles = getComputedStyle(document.documentElement);
  // The native caption buttons sit in the same strip the CSS paints, so the
  // overlay takes the titlebar's own fill — not the mat, which the rail wears.
  // `--canvas-base` is the fallback for a document whose skin never landed (the
  // day rule makes the two the same ink anyway).
  const color =
    overlayColor(styles.getPropertyValue("--titlebar-bg")) ??
    overlayColor(styles.getPropertyValue("--canvas-base"));
  const symbolColor = overlayColor(styles.getPropertyValue("--foreground"));
  if (!color || !symbolColor) return;
  void chrome.setTitleBarOverlay({ color, symbolColor }).catch(() => {
    /* overlay unsupported */
  });
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(getStoredTheme);
  const [resolved, setResolved] = useState<"light" | "dark">(() =>
    resolveThemePreference(getStoredTheme()),
  );
  const [skinName, setSkinNameState] = useState(getStoredSkinName);
  /*
   * `null` means the operator has never curated: every theme is starred, which is
   * what puts the full set in the quick settings menu on a fresh install. The
   * first star they clear or add persists an explicit list (see `favoriteSkins`).
   */
  const [storedFavorites, setStoredFavorites] = useState<string[] | null>(
    getStoredSkinFavorites,
  );
  const [availableSkins, setAvailableSkins] = useState<ForgeSkin[]>(listAllSkins);

  const installedSkins = useMemo(
    () => availableSkins.filter((skin) => !isBuiltinSkinName(skin.name)),
    [availableSkins],
  );

  const favoriteSkins = useMemo(
    () => storedFavorites ?? availableSkins.map((skin) => skin.name),
    [availableSkins, storedFavorites],
  );

  /**
   * The skin the window can actually wear in `mode`.
   *
   * A one-palette theme has no answer for the other half of the day/night
   * switch. Rather than paint a day palette at night, the window hands itself to
   * the fallback theme — Nous, which ships both palettes — so the switch always
   * lands on a theme that can show the answer. Callers persist the name they get
   * back, not the one they asked about.
   */
  const skinForMode = useCallback((name: string, mode: "light" | "dark") => {
    const skin = resolveSkin(name);
    return skinSupportsMode(skin, mode) ? skin.name : FALLBACK_SKIN_NAME;
  }, []);

  /*
   * The v2 theme file: chrome placement and material, loaded from the app
   * profile's `themes/` directory. The palette stays the skin's, so a theme file
   * may add colour on top but never has to own the whole look.
   */
  const [themeFile, setThemeFile] = useState<ThemeFile | null>(null);
  const [chrome, setChrome] = useState<ThemeChrome>(DEFAULT_THEME_CHROME);
  const [chromeOverride, setChromeOverrideState] = useState<ThemeChromeOverride>(
    readStoredChromeOverride,
  );
  const chromeOverrideRef = useRef<ThemeChromeOverride>(chromeOverride);
  const [material, setMaterial] = useState<ThemeMaterial>(DEFAULT_THEME_MATERIAL);
  const [materialOverride, setMaterialOverrideState] = useState<
    Partial<ThemeMaterial>
  >(readStoredMaterialOverride);
  /** Read from paintTheme without making it depend on override changes. */
  const materialOverrideRef = useRef<Partial<ThemeMaterial>>(materialOverride);
  const [scene, setScene] = useState<ThemeScene>(DEFAULT_THEME_SCENE);
  const [sceneOverride, setSceneOverrideState] = useState<ThemeSceneOverride>(
    readStoredSceneOverride,
  );
  const sceneOverrideRef = useRef<ThemeSceneOverride>(sceneOverride);
  /** The blob URL the picture layer paints, and its source bytes' file name. */
  const [sceneImageUrl, setSceneImageUrl] = useState<string | null>(null);
  /** Whether that URL is absent, being read, loaded, or refused. */
  const [sceneImageStatus, setSceneImageStatus] = useState<
    "none" | "loading" | "ready" | "missing"
  >("none");
  const [composition, setComposition] = useState<ThemeComposition | null>(null);
  const [compositionOverride, setCompositionOverrideState] =
    useState<CompositionOverride>(readStoredCompositionOverride);
  const compositionOverrideRef = useRef<CompositionOverride>(compositionOverride);
  const [paletteOverride, setPaletteOverrideState] = useState<string | null>(
    readStoredPaletteOverride,
  );
  const paletteOverrideRef = useRef<string | null>(paletteOverride);
  const [areaThemes, setAreaThemes] = useState<
    Record<string, Record<string, string>>
  >({});
  const areaThemesRef = useRef<Record<string, Record<string, string>>>({});
  const [activeVaultId, setActiveVaultId] = useState<string | null>(null);
  const [activeAreaSlug, setActiveAreaSlug] = useState<string | null>(null);
  const activeVaultIdRef = useRef<string | null>(null);
  const activeAreaSlugRef = useRef<string | null>(null);
  const resolvedRef = useRef<"light" | "dark">(resolved);
  resolvedRef.current = resolved;
  const skinNameRef = useRef<string>(skinName);
  skinNameRef.current = skinName;
  const [themePreview, setThemePreview] = useState<{
    file: string;
    label: string;
  } | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);
  /**
   * The studio's draft: painted like a preview, but never written, kept or
   * counted down. `themeFile` holds the draft while `draftActiveRef` is set;
   * `keptTheme` is untouched until the operator saves or cancels.
   */
  const [draftDiscarded, setDraftDiscarded] = useState(0);
  const draftActiveRef = useRef(false);
  const [themeFiles, setThemeFiles] = useState<
    { file: string; theme: ThemeFile }[]
  >([]);
  const [keptFile, setKeptFile] = useState<string | null>(null);
  const themePreviewTimer = useRef<number | null>(null);
  /** Last mtime seen per file, so a hot reload can name what actually changed. */
  const themeMtimes = useRef<Map<string, number>>(new Map());
  /**
   * Whether a read of the directory has come back yet. The first one is the
   * session's baseline: it records what was on disk when the window opened, and
   * it never previews — see `loadThemeFiles`.
   */
  const themeBaseline = useRef(false);
  /** The theme this window reverts to; the rendered `themeFile` moves on preview. */
  const keptTheme = useRef<ThemeFile | null>(null);
  /** The kept file name, readable from callbacks that must not go stale. */
  const keptFileRef = useRef<string | null>(null);
  /** The theme currently painted, read from callbacks that must not go stale. */
  const paintedTheme = useRef<ThemeFile | null>(null);
  const previewRef = useRef<{ file: string; label: string } | null>(null);
  /**
   * Counts local worn-theme actions (preview, keep, clear, revert, remove,
   * save, area assignment). A directory read that started before one of them
   * is older than the operator's choice: it must not reset `keptFile` or
   * repaint the stale theme over the new one. Without this, a slow read (for
   * example the Customizations page's mount refresh, widened by the vault
   * extension list) finishing after a tile click used to undo the click.
   */
  const themeActionSeq = useRef(0);

  /**
   * Paint one theme: resolve its defaults, write the material layer, and layer
   * its palette over the skin it sits on.
   *
   * The palette is layered rather than replaced: a theme file is allowed to name
   * three colours and inherit the rest, which is what makes a small theme file
   * possible at all. It is also repainted when the theme names *no* colours —
   * including when the window wears no theme at all, which is where the
   * Customizations "Active" switch-off lands. Without that paint the last theme's
   * palette stayed on the document until the operator picked another skin, so
   * switching a customization off looked like nothing had happened.
   */
  /**
   * Paint the palette half of the active look through one consistent path so
   * toggling Day/Night or switching Palettes never silently wipes a theme's
   * colors and switching a theme off always restores the active palette.
   */
  const paintPalette = useCallback(
    (
      next: ThemeFile | null,
      activeSkinName: string,
      activeMode: "light" | "dark",
      activePaletteOverride: string | null,
    ) => {
      if (activePaletteOverride) {
        applySkin(resolveSkin(activePaletteOverride), activeMode);
      } else if (next?.colors) {
        const base = resolveSkin(next.palette ?? activeSkinName);
        applySkin(
          {
            ...base,
            colors: { ...base.colors, ...next.colors },
            ...(next.darkColors && base.darkColors
              ? { darkColors: { ...base.darkColors, ...next.darkColors } }
              : {}),
          } as ForgeSkin,
          activeMode,
        );
      } else if (next?.palette) {
        applySkin(resolveSkin(next.palette), activeMode);
      } else {
        applySkin(resolveSkin(activeSkinName), activeMode);
      }
      syncTitleBarOverlay();
    },
    [],
  );

  const paintTheme = useCallback(
    (next: ThemeFile | null) => {
      paintedTheme.current = next;
      const nextMaterial = resolveMaterial({
        ...next?.material,
        ...materialOverrideRef.current,
      });
      const nextChrome = layerChrome(
        next?.chrome,
        chromeOverrideRef.current,
      );
      setChrome(nextChrome);
      applyChrome(nextChrome, document.documentElement);
      setMaterial(nextMaterial);
      applyMaterial(nextMaterial, document.documentElement);
      const nextScene = layerScene(next?.scene, sceneOverrideRef.current);
      setScene(nextScene);
      applyScene(nextScene, document.documentElement);
      setComposition(
        layerComposition(next?.composition, compositionOverrideRef.current),
      );
      paintPalette(
        next,
        skinNameRef.current,
        resolvedRef.current,
        paletteOverrideRef.current,
      );
    },
    [paintPalette],
  );

  /** Stop the countdown and give the window back the theme it had kept. */
  const revertThemePreview = useCallback(() => {
    themeActionSeq.current += 1;
    if (themePreviewTimer.current !== null) {
      window.clearTimeout(themePreviewTimer.current);
      themePreviewTimer.current = null;
    }
    previewRef.current = null;
    setThemePreview(null);
    setThemeError(null);
    setThemeFile(keptTheme.current);
    paintTheme(keptTheme.current);
  }, [paintTheme]);

  /**
   * Paint a draft, or end draft mode. The draft is the studio's live look: it
   * goes through the same `paintTheme` every theme does, but it is never
   * written, never kept and never counted down — there is no preview bar, no
   * timer, and no change to `keptTheme`.
   *
   * Ending a draft has one deliberate subtlety: a save has just written the
   * file and its own preview is counting down, so ending draft mode must not
   * repaint the kept theme over that preview. If a preview is live, only the
   * draft flag is cleared and the write keeps the window.
   */
  const setDraftTheme = useCallback(
    (next: ThemeFile | null) => {
      if (next) {
        // A preview already on screen is evidence of a write the operator has
        // not decided about. The draft replaces it: stop the countdown and
        // drop the bar, but do not repaint the kept theme in between — the
        // operator is looking at what they are building, not a flash of the
        // look they kept.
        if (themePreviewTimer.current !== null) {
          window.clearTimeout(themePreviewTimer.current);
          themePreviewTimer.current = null;
        }
        previewRef.current = null;
        setThemePreview(null);
        setThemeError(null);
        draftActiveRef.current = true;
        setThemeFile(next);
        paintTheme(next);
        return;
      }
      draftActiveRef.current = false;
      // A save leaves its own preview running; ending draft mode must only
      // clear the flag or the operator loses the ten-second look they just made.
      if (previewRef.current) return;
      setThemeFile(keptTheme.current);
      paintTheme(keptTheme.current);
    },
    [paintTheme],
  );

  /**
   * Change one or more material axes. This is an operator preference, not a
   * theme write: it is layered over every theme (including previews) and
   * persisted per window, so trying a theme does not silently drop the
   * operator's own picks.
   */
  const setMaterialOverride = useCallback(
    (patch: Partial<ThemeMaterial>) => {
      const next = { ...materialOverrideRef.current, ...patch };
      materialOverrideRef.current = next;
      setMaterialOverrideState(next);
      persistMaterialOverride(next);
      paintTheme(paintedTheme.current);
    },
    [paintTheme],
  );

  const resetMaterialOverride = useCallback(() => {
    materialOverrideRef.current = {};
    setMaterialOverrideState({});
    persistMaterialOverride({});
    paintTheme(paintedTheme.current);
  }, [paintTheme]);

  /**
   * Change the scene layer. Layered over the theme for every paint (including
   * previews) and persisted per window, exactly as material and chrome are.
   *
   * The picture patch is a whole object, and `image: null` is a real value: it
   * is how the operator hides a picture the theme carries, so it must survive
   * the spread (`{ ...previous, image: null }` keeps the null rather than
   * treating it as "empty" and dropping the key).
   */
  const setSceneOverride = useCallback(
    (patch: ThemeSceneOverride) => {
      const next: ThemeSceneOverride = {
        background: {
          ...sceneOverrideRef.current.background,
          ...patch.background,
        },
        frames: {
          ...sceneOverrideRef.current.frames,
          ...patch.frames,
        },
      };
      if (Object.keys(next.background ?? {}).length === 0) delete next.background;
      if (Object.keys(next.frames ?? {}).length === 0) delete next.frames;
      sceneOverrideRef.current = next;
      setSceneOverrideState(next);
      persistSceneOverride(next);
      paintTheme(paintedTheme.current);
    },
    [paintTheme],
  );

  const resetSceneOverride = useCallback(() => {
    sceneOverrideRef.current = {};
    setSceneOverrideState({});
    persistSceneOverride({});
    paintTheme(paintedTheme.current);
  }, [paintTheme]);

  /**
   * Drop the operator's background picks — the picture and the two panel
   * shades — and nothing else.
   *
   * These are one rung of the scene, so the section's one Reset hands the whole
   * background back to the theme while the operator's preset and intensity
   * picks stay. `scene.background` only disappears when it held nothing else.
   */
  const resetBackgroundOverride = useCallback(() => {
    const current = sceneOverrideRef.current;
    const background = current.background;
    if (!background) return;
    if (!("image" in background) && !("panels" in background)) return;
    const { image: _image, panels: _panels, ...rest } = background;
    const next: ThemeSceneOverride = { ...current };
    if (Object.keys(rest).length === 0) {
      delete next.background;
    } else {
      next.background = rest;
    }
    sceneOverrideRef.current = next;
    setSceneOverrideState(next);
    persistSceneOverride(next);
    paintTheme(paintedTheme.current);
  }, [paintTheme]);

  /**
   * Load the worn picture's bytes from the app profile and hand the layer an
   * object URL.
   *
   * The file is a name, never a path: main resolves it inside its own
   * `backgrounds/` directory and this effect only turns the returned bytes into
   * a blob URL the CSS can paint. Keyed on the file name so a changed picture
   * (or a theme swap naming another one) reloads once; the previous URL is
   * revoked on change and unmount, and a resolve that lands after the key moved
   * on is dropped rather than painting a stale picture.
   *
   * A refusal (a theme may name a file this profile does not hold) sets
   * `missing` rather than throwing: the scene layer falls back to the theme's
   * drawn sky, so a picture that is gone costs the page its wallpaper, never
   * its shell.
   */
  useEffect(() => {
    const file = scene.background.image?.file ?? null;
    if (!file) {
      setSceneImageUrl(null);
      setSceneImageStatus("none");
      return;
    }
    const bridge = window.lifequest;
    if (!bridge?.themeReadBackground) {
      setSceneImageUrl(null);
      setSceneImageStatus("missing");
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    // Clear the previous picture while the new bytes are in flight: its URL is
    // revoked by the cleanup below, so painting it would be painting a hole.
    setSceneImageUrl(null);
    setSceneImageStatus("loading");
    void (async () => {
      try {
        const answer = await bridge.themeReadBackground!(file);
        if (cancelled) return;
        if (!answer.ok) {
          setSceneImageStatus("missing");
          return;
        }
        const blob = new Blob([answer.value.bytes as BlobPart], {
          type: answer.value.mime,
        });
        url = URL.createObjectURL(blob);
        setSceneImageUrl(url);
        setSceneImageStatus("ready");
      } catch {
        if (!cancelled) setSceneImageStatus("missing");
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [scene.background.image?.file]);

  /**
   * The operator's one composition axis: wear the theme's widgets, or hide
   * them. Layered for every paint (previews included) and persisted per window,
   * so trying a theme never silently keeps or drops the operator's pick.
   */
  const setCompositionOverride = useCallback(
    (override: CompositionOverride) => {
      const next: CompositionOverride =
        override.enabled === false ? { enabled: false } : {};
      compositionOverrideRef.current = next;
      setCompositionOverrideState(next);
      persistCompositionOverride(next);
      paintTheme(paintedTheme.current);
    },
    [paintTheme],
  );

  const resetCompositionOverride = useCallback(() => {
    compositionOverrideRef.current = {};
    setCompositionOverrideState({});
    persistCompositionOverride({});
    paintTheme(paintedTheme.current);
  }, [paintTheme]);

  /**
   * Change the wing/domain placement, variant or rail width. Layered over the
   * theme for every paint (including previews) and persisted per window.
   */
  const setChromeOverride = useCallback(
    (patch: ThemeChromeOverride) => {
      const next: ThemeChromeOverride = {
        wingSwitcher: {
          ...chromeOverrideRef.current.wingSwitcher,
          ...patch.wingSwitcher,
        },
        domainSwitcher: {
          ...chromeOverrideRef.current.domainSwitcher,
          ...patch.domainSwitcher,
        },
        navRail: { ...chromeOverrideRef.current.navRail, ...patch.navRail },
        chatDock: { ...chromeOverrideRef.current.chatDock, ...patch.chatDock },
        titlebar: { ...chromeOverrideRef.current.titlebar, ...patch.titlebar },
        // A patch log, not a resolution (see `mergeAgentPickerOverride`): the
        // mode is stored only when the operator chose one, so an axis-only pick
        // leaves the theme's mode in charge — otherwise Settings' Size row
        // would flatten a theme's `named-chip` to the default `one-mark`.
        agentPicker: mergeAgentPickerOverride(
          chromeOverrideRef.current.agentPicker,
          patch.agentPicker,
        ),
        // A patch log, same as the agent picker: an axis-only pick must not
        // invent a mode and flatten the theme's choice to life mark.
        domainPicker: mergeDomainPickerOverride(
          chromeOverrideRef.current.domainPicker,
          patch.domainPicker,
        ),
        reviewLayout: patch.reviewLayout ?? chromeOverrideRef.current.reviewLayout,
      };
      // Drop empty branches so "no overrides" stays a clean empty object.
      for (const key of Object.keys(next) as (keyof ThemeChromeOverride)[]) {
        if (key === "reviewLayout") {
          if (next.reviewLayout === undefined) delete next.reviewLayout;
          continue;
        }
        if (Object.keys(next[key] ?? {}).length === 0) delete next[key];
      }
      chromeOverrideRef.current = next;
      setChromeOverrideState(next);
      persistChromeOverride(next);
      paintTheme(paintedTheme.current);
    },
    [paintTheme],
  );

  const resetChromeOverride = useCallback(() => {
    chromeOverrideRef.current = {};
    setChromeOverrideState({});
    persistChromeOverride({});
    paintTheme(paintedTheme.current);
  }, [paintTheme]);

  /** Wear one file as a preview; after ten seconds it reverts by itself. */
  const showPreview = useCallback(
    (next: { file: string; theme: ThemeFile }) => {
      themeActionSeq.current += 1;
      if (themePreviewTimer.current !== null) {
        window.clearTimeout(themePreviewTimer.current);
      }
      const preview = { file: next.file, label: next.theme.label };
      previewRef.current = preview;
      setThemePreview(preview);
      setThemeError(null);
      setThemeFile(next.theme);
      paintTheme(next.theme);
      themePreviewTimer.current = window.setTimeout(() => {
        themePreviewTimer.current = null;
        revertThemePreview();
      }, THEME_PREVIEW_MS);
    },
    [paintTheme, revertThemePreview],
  );

  /**
   * Keep the previewed theme: persisted by file name in main (so the companion's
   * `get_theme` sees the same answer), worn from now on.
   */
  const keepThemePreview = useCallback(() => {
    const preview = previewRef.current;
    if (!preview) return;
    themeActionSeq.current += 1;
    if (themePreviewTimer.current !== null) {
      window.clearTimeout(themePreviewTimer.current);
      themePreviewTimer.current = null;
    }
    keptTheme.current = paintedTheme.current;
    keptFileRef.current = preview.file;
    setKeptFile(preview.file);
    void window.lifequest?.themeSetKept?.(preview.file);
    previewRef.current = null;
    setThemePreview(null);
    setThemeError(null);
  }, []);

  /**
   * Read the directory, paint what the operator kept, and preview anything the
   * companion just wrote. `preview: false` is Settings' and the studio's own
   * read: a kept theme is worn without the ten-second countdown.
   *
   * The session's *first* read is its baseline, whatever asked for it. Until
   * one read has come back there is nothing to compare a file against — the
   * mtime map starts empty, so every file on disk looks new — and a
   * `theme:changed` can arrive before that read finishes: the watcher is armed
   * when the window is created, and an OS that reports on a fresh watch (or a
   * cold start whose first read is slow) delivers the change while the window
   * is still opening. Such a change is folded into the baseline instead of
   * previewed, because a theme that was already on disk when the window opened
   * is not a write the operator just made. Only a change seen *after* the
   * baseline previews.
   *
   * What is kept lives in main (`theme-state.json`), not in this window: the
   * companion's `get_theme` runs in main and must see the same answer the
   * operator does. The v1 spike's localStorage key is read once and migrated.
   */
  const loadThemeFiles = useCallback(
    async (options?: { preview?: boolean }) => {
      const bridge = window.lifequest;
      if (!bridge?.themesList) return;
      const actionSeqAtStart = themeActionSeq.current;
      let answer: Awaited<ReturnType<typeof bridge.themesList>>;
      try {
        answer = await bridge.themesList();
      } catch {
        return;
      }
      if (!answer.ok) {
        setThemeError(answer.error);
        return;
      }

      let keptName: string | null = null;
      let loadedAreaThemes: Record<string, Record<string, string>> =
        areaThemesRef.current;
      try {
        const state = await bridge.themeGetState?.();
        if (state?.ok) {
          keptName = state.value.keptFile;
          if (state.value.areaThemes) {
            loadedAreaThemes = state.value.areaThemes;
          }
        }
      } catch {
        /* main state unreadable: fall through to the legacy key */
      }
      if (themeActionSeq.current !== actionSeqAtStart) {
        // A local action landed while the read was in flight: keep what the
        // window already chose instead of the older state this read returned.
        keptName = keptFileRef.current;
        loadedAreaThemes = areaThemesRef.current;
      }
      areaThemesRef.current = loadedAreaThemes;
      setAreaThemes(loadedAreaThemes);
      if (!keptName) {
        try {
          const legacy = localStorage.getItem(LEGACY_THEME_FILE_STORAGE_KEY);
          if (legacy) {
            keptName = legacy;
            void bridge.themeSetKept?.(legacy);
            localStorage.removeItem(LEGACY_THEME_FILE_STORAGE_KEY);
          }
        } catch {
          /* ignore */
        }
      }
      keptFileRef.current = keptName;
      setKeptFile(keptName);

      const known = themeMtimes.current;
      let changed: { file: string; theme: ThemeFile } | null = null;
      let keptChanged = false;
      let kept: { file: string; theme: ThemeFile } | null = null;
      let failure: string | null = null;
      const seen = new Set<string>();
      const valid: { file: string; theme: ThemeFile }[] = [];

      for (const entry of answer.value) {
        seen.add(entry.file);
        const previous = known.get(entry.file);
        if ("error" in entry) {
          if (previous !== undefined || entry.file === keptName) {
            failure = `${entry.file}: ${entry.error}`;
          }
          continue;
        }
        const isNewOrChanged = previous === undefined || previous !== entry.mtime;
        const invalid = (detail: string) => {
          if (isNewOrChanged || entry.file === keptName) {
            failure = `${entry.file}: ${detail}`;
          }
        };
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(entry.raw);
        } catch {
          invalid("not valid JSON");
          continue;
        }
        known.set(entry.file, entry.mtime);
        const parsed = parseThemeFile(parsedJson);
        if (!parsed.ok) {
          invalid(parsed.error);
          continue;
        }
        valid.push({ file: entry.file, theme: parsed.theme });
        if (entry.file === keptName) {
          kept = { file: entry.file, theme: parsed.theme };
          if (previous !== undefined && previous !== entry.mtime) {
            keptChanged = true;
          }
        } else if (isNewOrChanged) {
          changed = { file: entry.file, theme: parsed.theme };
        }
      }
      for (const file of [...known.keys()]) {
        if (!seen.has(file)) known.delete(file);
      }
      const sortedValid = valid.sort((a, b) => a.file.localeCompare(b.file));
      setThemeFiles(sortedValid);

      const currentVaultId = activeVaultIdRef.current;
      const currentArea = activeAreaSlugRef.current;
      const areaAssignedFile =
        currentVaultId && currentArea
          ? (loadedAreaThemes[currentVaultId]?.[currentArea] ?? null)
          : null;
      const effectiveEntry = areaAssignedFile
        ? (sortedValid.find((entry) => entry.file === areaAssignedFile) ?? kept)
        : kept;

      /*
       * The first read of the session establishes the baseline: from here on a
       * file's mtime can be compared with what was on disk when the window
       * opened. The read that does it never previews — everything it sees is
       * the launch, not a write — so an event that beat it here costs one
       * listing instead of ten seconds of somebody else's theme.
       */
      const baseline = !themeBaseline.current;
      themeBaseline.current = true;

      keptTheme.current = effectiveEntry?.theme ?? null;
      /*
       * A draft owns the shell while the studio is open. If the directory moved
       * underneath it — an external write, the companion, another window — the
       * draft is editing bytes that no longer exist. Drop it, hand the shell
       * back the kept theme and bump the counter so the page can say why, then
       * carry on with the read: the change still previews like any other write.
       */
      if (draftActiveRef.current && (changed !== null || keptChanged)) {
        draftActiveRef.current = false;
        setThemeFile(effectiveEntry?.theme ?? null);
        paintTheme(effectiveEntry?.theme ?? null);
        setDraftDiscarded((count) => count + 1);
      }
      if (options?.preview === false || baseline) {
        // A live preview owns the window: Settings opening (or any other
        // preview-disabled read) must not repaint the kept theme under it while
        // the preview bar is still counting down.
        if (previewRef.current) return;
        // A draft owns it too: the studio is still editing, so a Settings-driven
        // read must not snap the shell back to the kept look mid-draft.
        if (draftActiveRef.current) {
          if (failure) setThemeError(failure);
          return;
        }
        // A preview-disabled read still parses every file. Never swallow the
        // refusal it found: the file it just learned the mtime of will not look
        // "changed" on the next watcher tick, so this is the only chance to say
        // why a theme the operator wrote was not worn.
        if (failure) setThemeError(failure);
        setThemeFile(effectiveEntry?.theme ?? null);
        paintTheme(effectiveEntry?.theme ?? null);
        return;
      }
      if (keptChanged) {
        revertThemePreview();
        return;
      }
      if (changed) showPreview(changed);
      if (failure) setThemeError(failure);
    },
    [paintTheme, revertThemePreview, showPreview],
  );

  /** Wear one file at once (Settings "Try" and the notification its own path). */
  const applyThemeFile = useCallback(
    (file: string) => {
      const entry = themeFiles.find((candidate) => candidate.file === file);
      if (entry) showPreview({ file: entry.file, theme: entry.theme });
    },
    [showPreview, themeFiles],
  );

  /** Wear one file and persist it without waiting out the preview. */
  const keepThemeFile = useCallback(
    (file: string) => {
      const entry = themeFiles.find((candidate) => candidate.file === file);
      if (!entry) return;
      themeActionSeq.current += 1;
      if (themePreviewTimer.current !== null) {
        window.clearTimeout(themePreviewTimer.current);
        themePreviewTimer.current = null;
      }
      // Switching to a deliberate Theme clears any palette override left over
      // from the previous theme so the chosen theme wears its own colors.
      if (paletteOverrideRef.current !== null) {
        paletteOverrideRef.current = null;
        setPaletteOverrideState(null);
        persistPaletteOverride(null);
      }
      keptTheme.current = entry.theme;
      keptFileRef.current = file;
      setKeptFile(file);
      void window.lifequest?.themeSetKept?.(file);
      previewRef.current = null;
      setThemePreview(null);
      setThemeError(null);
      setThemeFile(entry.theme);
      paintTheme(entry.theme);
    },
    [paintTheme, themeFiles],
  );

  /** Delete one file from the profile; a kept name that pointed at it is cleared. */
  const removeThemeFile = useCallback(
    async (file: string) => {
      const bridge = window.lifequest;
      const answer = await bridge?.themeDelete?.(file);
      if (!answer || !answer.ok) {
        setThemeError(answer?.error ?? "could not remove the theme");
        return;
      }
      themeActionSeq.current += 1;
      if (keptFileRef.current === file) {
        keptFileRef.current = null;
        setKeptFile(null);
        keptTheme.current = null;
        setThemeFile(null);
        paintTheme(null);
      }
      themeMtimes.current.delete(file);
      await loadThemeFiles({ preview: false });
    },
    [loadThemeFiles, paintTheme],
  );

  const refreshThemeFiles = useCallback(
    () => loadThemeFiles({ preview: false }),
    [loadThemeFiles],
  );

  const openThemesFolder = useCallback(async () => {
    const answer = await window.lifequest?.themeOpenFolder?.();
    if (answer && !answer.ok) setThemeError(answer.error);
  }, []);

  const exportCurrentTheme = useCallback(async () => {
    const worn = paintedTheme.current ?? themeFile;
    const base = resolveSkin(skinName);
    const exported = {
      name: worn?.name ?? "current",
      label: worn?.label ?? "Current theme",
      ...(worn?.description ? { description: worn.description } : {}),
      colors: base.colors,
      ...(base.darkColors ? { darkColors: base.darkColors } : {}),
      chrome,
      chromeOverride,
      material,
      scene,
      sceneOverride,
      ...(worn?.composition ? { composition: worn.composition } : {}),
      compositionOverride,
    };
    const answer = await window.lifequest?.themeExport?.(exported);
    if (!answer) return null;
    if (!answer.ok) {
      setThemeError(answer.error);
      return null;
    }
    return answer.value;
  }, [
    chrome,
    compositionOverride,
    material,
    scene,
    sceneOverride,
    skinName,
    themeFile,
  ]);

  /** Read one file for the Customizations editor. */
  const readThemeFile = useCallback(async (file: string) => {
    const answer = await window.lifequest?.themeRead?.(file);
    if (!answer || !answer.ok) {
      setThemeError(answer?.error ?? "could not read the theme file");
      return null;
    }
    return answer.value;
  }, []);

  /**
   * Save an edited file. The write is cleared from the mtime map before the
   * read so the file that just changed proves as "changed" even when the
   * operator saves twice inside one second.
   *
   * In draft mode a successful save *is* the end of the draft: clear the flag
   * before the read so the write previews as an ordinary change instead of
   * being mistaken for an external edit that steals the operator's draft.
   */
  const writeThemeFile = useCallback(
    async (file: string, raw: string) => {
      const answer = await window.lifequest?.themeWrite?.(file, raw);
      if (!answer || !answer.ok) {
        setThemeError(answer?.error ?? "could not write the theme file");
        return false;
      }
      draftActiveRef.current = false;
      themeMtimes.current.delete(file);
      await loadThemeFiles();
      return true;
    },
    [loadThemeFiles],
  );

  /** List one file's saved versions — the editor's History section. */
  const readThemeHistory = useCallback(async (file: string) => {
    const answer = await window.lifequest?.themeHistory?.(file);
    if (!answer || !answer.ok) {
      setThemeError(answer?.error ?? "could not read the theme history");
      return null;
    }
    return answer.value.versions;
  }, []);

  /**
   * Restore one saved version. The write lands on disk in main, so this window
   * has not "seen" it yet: drop the remembered mtime and read the directory
   * again, which is exactly the path a companion write takes — the restored
   * bytes preview for ten seconds and can be kept like any other write.
   */
  const restoreThemeVersion = useCallback(
    async (file: string, id: string) => {
      const answer = await window.lifequest?.themeRestore?.(file, id);
      if (!answer || !answer.ok) {
        setThemeError(answer?.error ?? "could not restore the theme version");
        return false;
      }
      themeMtimes.current.delete(file);
      await loadThemeFiles();
      return true;
    },
    [loadThemeFiles],
  );

  /**
   * Import a theme file. The dialog, the parse gate and the copy all live in
   * main; this window only asks. A successful copy is a new file, so the same
   * directory read that follows a write finds it and previews it — import must
   * never auto-keep a look the operator has not seen yet.
   */
  const importTheme = useCallback(async () => {
    const answer = await window.lifequest?.themeImport?.();
    if (!answer) return null;
    if (!answer.ok) {
      setThemeError(answer.error);
      return null;
    }
    const imported = answer.value;
    // `null` value is the operator cancelling the file dialog, not a failure.
    if (!imported) return null;
    themeMtimes.current.delete(imported.file);
    await loadThemeFiles();
    return imported;
  }, [loadThemeFiles]);

  /** Hand the window back its default look — the Customizations page's Default pick / off switch. */
  const clearKeptTheme = useCallback(async () => {
    await window.lifequest?.themeSetKept?.(null);
    themeActionSeq.current += 1;
    if (paletteOverrideRef.current !== null) {
      paletteOverrideRef.current = null;
      setPaletteOverrideState(null);
      persistPaletteOverride(null);
    }
    keptFileRef.current = null;
    keptTheme.current = null;
    setKeptFile(null);
    if (previewRef.current) return;
    setThemeFile(null);
    paintTheme(null);
  }, [paintTheme]);

  /** Drop every operator override at once so the active Theme returns to clean. */
  const resetAllOverrides = useCallback(() => {
    chromeOverrideRef.current = {};
    setChromeOverrideState({});
    persistChromeOverride({});
    materialOverrideRef.current = {};
    setMaterialOverrideState({});
    persistMaterialOverride({});
    sceneOverrideRef.current = {};
    setSceneOverrideState({});
    persistSceneOverride({});
    compositionOverrideRef.current = {};
    setCompositionOverrideState({});
    persistCompositionOverride({});
    paletteOverrideRef.current = null;
    setPaletteOverrideState(null);
    persistPaletteOverride(null);
    paintTheme(paintedTheme.current);
  }, [paintTheme]);

  /**
   * Snapshot the current resolved studio look (active theme + overrides +
   * active palette) into a new theme file, keep it cleanly, and clear overrides.
   */
  const saveCurrentAsTheme = useCallback(
    async (
      rawLabel: string,
    ): Promise<{ ok: true; file: string } | { ok: false; error: string }> => {
      const label = rawLabel.trim();
      if (label.length < 2) {
        return {
          ok: false,
          error: "Give the theme a name of at least two characters.",
        };
      }
      const baseSlug = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32)
        .replace(/-+$/g, "");
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(baseSlug)) {
        return {
          ok: false,
          error: "Use letters or digits so the theme makes a usable file name.",
        };
      }
      let file = `${baseSlug}.json`;
      let suffix = 2;
      while (themeFiles.some((entry) => entry.file === file)) {
        file = `${baseSlug.slice(0, 30)}-${suffix}.json`;
        suffix += 1;
      }
      const worn = paintedTheme.current;
      const cleanScene: ThemeFile["scene"] = {
        background: {
          preset: scene.background.preset,
          intensity: scene.background.intensity,
          ...(scene.background.image ? { image: scene.background.image } : {}),
          panels: scene.background.panels,
        },
        frames: scene.frames,
      };
      const snapshotTheme: ThemeFile = {
        name: file.replace(/\.json$/i, ""),
        label,
        description: worn
          ? `Saved from ${worn.label} in Customizations.`
          : `Saved from Default (${resolveSkin(skinNameRef.current).label}) in Customizations.`,
        ...(paletteOverrideRef.current
          ? { palette: paletteOverrideRef.current }
          : worn?.colors
            ? {
                colors: worn.colors,
                ...(worn.darkColors ? { darkColors: worn.darkColors } : {}),
              }
            : { palette: worn?.palette ?? skinNameRef.current }),
        chrome,
        material,
        scene: cleanScene,
        ...(composition ? { composition } : {}),
      };
      const answer = await window.lifequest?.themeWrite?.(
        file,
        `${JSON.stringify(snapshotTheme, null, 2)}\n`,
      );
      if (!answer || !answer.ok) {
        const err = answer?.error ?? "Could not save theme.";
        setThemeError(err);
        return { ok: false, error: err };
      }
      // Clear overrides and keep the newly saved theme cleanly (no 10s revert).
      chromeOverrideRef.current = {};
      setChromeOverrideState({});
      persistChromeOverride({});
      materialOverrideRef.current = {};
      setMaterialOverrideState({});
      persistMaterialOverride({});
      sceneOverrideRef.current = {};
      setSceneOverrideState({});
      persistSceneOverride({});
      compositionOverrideRef.current = {};
      setCompositionOverrideState({});
      persistCompositionOverride({});
      paletteOverrideRef.current = null;
      setPaletteOverrideState(null);
      persistPaletteOverride(null);
      if (themePreviewTimer.current !== null) {
        window.clearTimeout(themePreviewTimer.current);
        themePreviewTimer.current = null;
      }
      previewRef.current = null;
      setThemePreview(null);
      setThemeError(null);
      themeActionSeq.current += 1;
      keptFileRef.current = file;
      keptTheme.current = snapshotTheme;
      setKeptFile(file);
      await window.lifequest?.themeSetKept?.(file);
      setThemeFile(snapshotTheme);
      paintTheme(snapshotTheme);
      await loadThemeFiles({ preview: false });
      return { ok: true, file };
    },
    [chrome, composition, loadThemeFiles, material, paintTheme, scene, themeFiles],
  );

  const setActiveAreaContext = useCallback(
    (vaultId: string | null, areaSlug: string | null) => {
      activeVaultIdRef.current = vaultId;
      activeAreaSlugRef.current = areaSlug;
      setActiveVaultId(vaultId);
      setActiveAreaSlug(areaSlug);
    },
    [],
  );

  const setAreaTheme = useCallback(
    async (areaSlug: string, file: string | null) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      const answer = await window.lifequest?.themeSetAreaTheme?.(
        vaultId,
        areaSlug,
        file,
      );
      if (!answer || !answer.ok) {
        setThemeError(answer?.error ?? "Could not update area theme.");
        return;
      }
      themeActionSeq.current += 1;
      areaThemesRef.current = answer.value.areaThemes;
      setAreaThemes(answer.value.areaThemes);
    },
    [],
  );

  const areaThemesForVault = useMemo(
    () => (activeVaultId ? (areaThemes[activeVaultId] ?? {}) : {}),
    [activeVaultId, areaThemes],
  );

  const effectiveKeptFile = useMemo(() => {
    if (activeAreaSlug) {
      const assigned = areaThemesForVault[activeAreaSlug];
      if (assigned && themeFiles.some((entry) => entry.file === assigned)) {
        return assigned;
      }
    }
    return keptFile;
  }, [activeAreaSlug, areaThemesForVault, keptFile, themeFiles]);

  // Whenever the active area or per-area mapping changes, repaint the studio
  // with that area's assigned theme (unless a draft or 10s preview owns the window).
  useEffect(() => {
    if (draftActiveRef.current || previewRef.current) return;
    const entry = effectiveKeptFile
      ? (themeFiles.find((candidate) => candidate.file === effectiveKeptFile) ?? null)
      : null;
    const target = entry?.theme ?? null;
    if (keptTheme.current === target && paintedTheme.current === target) return;
    keptTheme.current = target;
    setThemeFile(target);
    paintTheme(target);
  }, [effectiveKeptFile, paintTheme, themeFiles]);

  // Hold the latest reader in a ref and subscribe once. `loadThemeFiles`
  // changes identity whenever theme state changes; depending on it re-ran this
  // effect, and each re-run did a *preview-disabled* read — which records file
  // mtimes, so a write that landed between a state change and that read was
  // silently consumed instead of previewed. The watcher must be a stable
  // channel: writing a theme is the authoring loop's only input.
  const loadThemeFilesRef = useRef(loadThemeFiles);
  useEffect(() => {
    loadThemeFilesRef.current = loadThemeFiles;
  }, [loadThemeFiles]);

  useEffect(() => {
    void loadThemeFilesRef.current({ preview: false });
    const unsubscribe = window.lifequest?.onThemesChanged?.(() => {
      void loadThemeFilesRef.current();
    });
    return () => {
      unsubscribe?.();
      if (themePreviewTimer.current !== null) {
        window.clearTimeout(themePreviewTimer.current);
        themePreviewTimer.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    applyThemePreference(preference);
    const mode = resolveThemePreference(preference);
    resolvedRef.current = mode;
    setResolved(mode);
    paintPalette(
      paintedTheme.current,
      skinName,
      mode,
      paletteOverrideRef.current,
    );
  }, [paintPalette, preference, skinName]);

  useLayoutEffect(() => {
    if (preference !== "system") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const mode = resolveThemePreference("system");
      const worn = skinForMode(skinName, mode);
      resolvedRef.current = mode;
      setResolved(mode);
      if (worn !== skinName) {
        skinNameRef.current = worn;
        setSkinNameState(worn);
        persistSkinName(worn);
      }
      paintPalette(
        paintedTheme.current,
        worn,
        mode,
        paletteOverrideRef.current,
      );
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [paintPalette, preference, skinForMode, skinName]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    applyThemePreference(next);
    const mode = resolveThemePreference(next);
    const worn = skinForMode(skinName, mode);
    resolvedRef.current = mode;
    setResolved(mode);
    if (worn !== skinName) {
      skinNameRef.current = worn;
      setSkinNameState(worn);
      persistSkinName(worn);
    }
    paintPalette(
      paintedTheme.current,
      worn,
      mode,
      paletteOverrideRef.current,
    );
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }, [paintPalette, skinForMode, skinName]);

  const setSkin = useCallback(
    (nextName: string) => {
      const skin = resolveSkin(nextName);
      // The picker only offers palettes that match the current mode, so this is a
      // guard rather than a path: the window must never wear a palette in a colour
      // mode it cannot paint.
      const worn = skinForMode(skin.name, resolved);
      skinNameRef.current = worn;
      setSkinNameState(worn);
      persistSkinName(worn);
      // If wearing a Theme that carries its own colors or named palette, picking
      // a different Palette explicitly overrides it (marking the Theme Modified).
      // On Default (or a layout-only theme), it simply changes the base Palette.
      const currentTheme = paintedTheme.current;
      const overridesThemePalette = Boolean(
        currentTheme &&
          (currentTheme.colors ||
            (currentTheme.palette && currentTheme.palette !== worn)),
      );
      const nextPaletteOverride = overridesThemePalette ? worn : null;
      paletteOverrideRef.current = nextPaletteOverride;
      setPaletteOverrideState(nextPaletteOverride);
      persistPaletteOverride(nextPaletteOverride);
      paintPalette(currentTheme, worn, resolved, nextPaletteOverride);
    },
    [paintPalette, resolved, skinForMode],
  );

  const skin = useMemo(() => resolveSkin(skinName), [skinName]);

  /**
   * What the curated list is before the operator has curated anything: every
   * theme this window can wear. Passed into the state updater rather than read
   * from the render's `favoriteSkins`, so two presses that arrive in the same tick
   * compose — the second one sees the list the first one left behind.
   */
  const baseFavorites = availableSkins.map((available) => available.name);

  /** Star or unstar one theme; the first press materialises the default list. */
  const toggleFavoriteSkin = useCallback(
    (name: string) => {
      setStoredFavorites((current) => toggleSkinFavorite(current ?? baseFavorites, name));
    },
    // `baseFavorites` is rebuilt every render; keyed on the skins it is made of.
    [availableSkins],
  );

  const isSkinFavorite = useCallback(
    (name: string) => favoriteSkins.includes(name),
    [favoriteSkins],
  );

  /**
   * Installing wants the theme visible straight away, so it joins the starred
   * list as it lands — a theme you cannot reach from the quick menu reads as one
   * that did not install. Unstarring it is one press, in the same grid.
   */
  const installSkin = useCallback(
    (raw: unknown): InstallResult => {
      const result = installTheme(raw);
      if (!result.ok) return result;
      const worn = listAllSkins();
      setAvailableSkins(worn);
      setStoredFavorites((current) => {
        const base = current ?? availableSkins.map((available) => available.name);
        return base.includes(result.skin.name)
          ? base
          : [...base, result.skin.name];
      });
      return result;
    },
    [availableSkins],
  );

  /**
   * Removing a theme has to leave the window wearable: an explicit starred list
   * loses the name, and a theme being worn hands the window back to the default
   * rather than to a skin that no longer exists.
   */
  const uninstallSkin = useCallback(
    (name: string) => {
      uninstallTheme(name);
      setAvailableSkins(listAllSkins());
      setStoredFavorites((current) =>
        current ? withoutSkinFavorite(current, name) : current,
      );
      if (skinName === name) {
        skinNameRef.current = DEFAULT_SKIN_NAME;
        setSkinNameState(DEFAULT_SKIN_NAME);
        persistSkinName(DEFAULT_SKIN_NAME);
        if (paletteOverrideRef.current === name) {
          paletteOverrideRef.current = null;
          setPaletteOverrideState(null);
          persistPaletteOverride(null);
        }
        paintPalette(
          paintedTheme.current,
          DEFAULT_SKIN_NAME,
          resolved,
          paletteOverrideRef.current,
        );
      }
    },
    [paintPalette, resolved, skinName],
  );

  /*
   * The star list is written from the state it settles on, never from inside the
   * updater: React may run an updater twice, and a write in there would be a
   * second one.
   */
  useEffect(() => {
    if (storedFavorites) persistSkinFavorites(storedFavorites);
  }, [storedFavorites]);

  const modificationSummary = useMemo(() => {
    const parts: string[] = [];
    if (paletteOverride) parts.push("Palette");
    if (chromeOverride.wingSwitcher) parts.push("Wing switcher");
    if (chromeOverride.agentPicker) parts.push("Agent picker");
    if (chromeOverride.domainPicker) parts.push("Area lens");
    if (chromeOverride.reviewLayout) parts.push("Review layout");
    if (
      chromeOverride.domainSwitcher ||
      chromeOverride.navRail ||
      chromeOverride.chatDock ||
      chromeOverride.titlebar
    ) {
      parts.push("Layout");
    }
    if (Object.keys(materialOverride).length > 0) parts.push("Feel & motion");
    if (Object.keys(sceneOverride).length > 0) parts.push("Atmosphere");
    if (compositionOverride.enabled === false) parts.push("Widgets");
    return parts;
  }, [
    chromeOverride,
    compositionOverride,
    materialOverride,
    paletteOverride,
    sceneOverride,
  ]);

  const isModified = modificationSummary.length > 0;

  // Mirror live mode, palette, modified flag, active area, and overrides to
  // main so the companion's `get_theme` tool sees what the operator is wearing.
  useEffect(() => {
    const sync = window.lifequest?.themeSyncLive;
    if (!sync) return;
    const timer = window.setTimeout(() => {
      void sync({
        mode: preference,
        resolvedMode: resolved,
        palette: paletteOverride ?? themeFile?.palette ?? skinName,
        modified: isModified,
        activeArea: activeAreaSlug,
        activeThemeFile: effectiveKeptFile,
        overrides: {
          ...(Object.keys(chromeOverride).length > 0
            ? { chrome: chromeOverride }
            : {}),
          ...(Object.keys(materialOverride).length > 0
            ? { material: materialOverride }
            : {}),
          ...(Object.keys(sceneOverride).length > 0
            ? { scene: sceneOverride }
            : {}),
          ...(compositionOverride.enabled === false
            ? { composition: compositionOverride }
            : {}),
          ...(paletteOverride ? { palette: paletteOverride } : {}),
        },
      }).catch(() => {
        /* best-effort mirror for companion context */
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    activeAreaSlug,
    chromeOverride,
    compositionOverride,
    effectiveKeptFile,
    isModified,
    materialOverride,
    paletteOverride,
    preference,
    resolved,
    sceneOverride,
    skinName,
    themeFile?.palette,
  ]);

  const value = useMemo(
    () => ({
      preference,
      resolved,
      setPreference,
      skin,
      skinName,
      setSkin,
      availableSkins,
      installedSkins,
      favoriteSkins,
      isSkinFavorite,
      toggleSkinFavorite: toggleFavoriteSkin,
      installSkin,
      uninstallSkin,
      themeFile,
      chrome,
      chromeOverride,
      material,
      materialOverride,
      resetChromeOverride,
      setChromeOverride,
      setMaterialOverride,
      resetMaterialOverride,
      scene,
      sceneOverride,
      sceneImageUrl,
      sceneImageStatus,
      setSceneOverride,
      resetSceneOverride,
      resetBackgroundOverride,
      composition,
      compositionOverride,
      setCompositionOverride,
      resetCompositionOverride,
      themePreview,
      themeError,
      keepThemePreview,
      revertThemePreview,
      setDraftTheme,
      draftDiscarded,
      themeFiles,
      keptFile,
      applyThemeFile,
      keepThemeFile,
      removeThemeFile,
      refreshThemeFiles,
      openThemesFolder,
      exportCurrentTheme,
      readThemeFile,
      writeThemeFile,
      readThemeHistory,
      restoreThemeVersion,
      importTheme,
      clearKeptTheme,
      paletteOverride,
      isModified,
      modificationSummary,
      resetAllOverrides,
      saveCurrentAsTheme,
      activeVaultId,
      activeAreaSlug,
      areaThemesForVault,
      effectiveKeptFile,
      setActiveAreaContext,
      setAreaTheme,
    }),
    [
      activeAreaSlug,
      activeVaultId,
      areaThemesForVault,
      availableSkins,
      chrome,
      chromeOverride,
      effectiveKeptFile,
      favoriteSkins,
      installSkin,
      installedSkins,
      isModified,
      isSkinFavorite,
      applyThemeFile,
      modificationSummary,
      paletteOverride,
      resetAllOverrides,
      resetChromeOverride,
      saveCurrentAsTheme,
      setActiveAreaContext,
      setAreaTheme,
      setChromeOverride,
      exportCurrentTheme,
      readThemeFile,
      writeThemeFile,
      readThemeHistory,
      restoreThemeVersion,
      importTheme,
      clearKeptTheme,
      keepThemeFile,
      keepThemePreview,
      keptFile,
      material,
      materialOverride,
      openThemesFolder,
      preference,
      resetMaterialOverride,
      resetSceneOverride,
      resetBackgroundOverride,
      resetCompositionOverride,
      setMaterialOverride,
      setSceneOverride,
      setCompositionOverride,
      scene,
      sceneOverride,
      sceneImageUrl,
      sceneImageStatus,
      composition,
      compositionOverride,
      refreshThemeFiles,
      removeThemeFile,
      themeFiles,
      resolved,
      revertThemePreview,
      setPreference,
      setSkin,
      skin,
      skinName,
      themeError,
      themeFile,
      themePreview,
      setDraftTheme,
      draftDiscarded,
      toggleFavoriteSkin,
      uninstallSkin,
    ],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return ctx;
}

/**
 * The theme, or `null` where there is no provider.
 *
 * The E2E harness pages mount real surfaces with no shell around them — the
 * dock's `ChatPanel` is one — and a component that also lives there must still
 * draw. The rule is the same one `useOptionalCompanion` follows for pages that
 * mount a surface before its provider: read the context if it is there, and let
 * the caller decide what the honest fallback is. Shell-only components keep
 * using `useTheme`, which is loud when the provider is missing.
 */
export function useOptionalTheme(): ThemeContextValue | null {
  return useContext(ThemeContext);
}
