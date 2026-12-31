import type { ThemeFile } from "./theme-file.ts";

/**
 * The bundled preset themes — the gallery a fresh profile opens with alongside
 * the built-in Default studio.
 *
 * These are examples, not defaults: data-only theme files, exactly like an
 * operator- or companion-authored one (a complete palette, chrome placements,
 * material steps, scene layer, and composition). The app copies each into the
 * profile's `themes/` directory and, from then on, it is an ordinary theme file
 * the operator owns: wear it, modify it, save a copy, edit it, or remove it.
 *
 * Bundled files refresh on upgrade: seeding records each preset's name and the
 * hash of the bytes it last handed over (`theme-state.json`'s `seededShowcase`
 * and `seededShowcaseHashes`), so a newer release replaces a bundled file that
 * is still byte-for-byte what LifeQuest wrote. A file the operator edited —
 * its bytes match neither the recorded hash nor a legacy hash below — is left
 * untouched, and a preset the operator removed stays gone: a recorded name is
 * never re-added. `LEGACY_SHOWCASE_HASHES` carries the revisions that shipped
 * before hash tracking, so a profile that predates it still upgrades when its
 * bundled files were never edited.
 *
 * Three non-overlapping presets ship beside Default so each one shows a
 * distinct corner of the contract:
 *  - **Paper Trail** — daylight editorial: sharp corners, compact density,
 *    titlebar wings, and a stack composition.
 *  - **Control Room** — dense instrument panel: narrow rail, 3-column masthead
 *    grid, inline compact agent picker, hairline grid backdrop, zero motion.
 *  - **Observatory** — atmospheric workspace (consolidating the earlier Solar
 *    System, Helios, and Night Shift examples): daylight & night observatory
 *    palettes, floating narrow rail, translucent orbit sky, haloed canvas,
 *    side-rail agent picker, focused review ribbon, and compact titlebar-left
 *    telemetry.
 *
 * They stay in `shared/` so main (seeding), the renderer, and the rigs share
 * the exact same data. Each carries both `colors` and `darkColors` so toggling
 * Light/Dark mode always resolves cleanly.
 */
export const SHOWCASE_THEMES: readonly ThemeFile[] = [
  /**
   * Daylight editorial: warm paper, sharp corners, compact density, titlebar
   * wings, and a stack composition (brief at top, area list at foot).
   */
  {
    name: "showcase-paper-trail",
    label: "Paper Trail",
    description:
      "A daylight editorial studio: warm paper, sharp corners, hairline edges, compact density, and titlebar wings.",
    colors: {
      background: "#f4efe4",
      foreground: "#2b2620",
      card: "#fbf7ee",
      cardForeground: "#2b2620",
      muted: "#e7e0d2",
      mutedForeground: "#544d41",
      popover: "#fbf7ee",
      popoverForeground: "#2b2620",
      primary: "#8a3b1f",
      primaryForeground: "#fdf9f1",
      secondary: "#ded5c4",
      secondaryForeground: "#2b2620",
      accent: "#1f5568",
      accentForeground: "#f2fbfd",
      border: "#cfc5b2",
      input: "#ffffff",
      ring: "#1f5568",
      destructive: "#a3241f",
      destructiveForeground: "#fff5f3",
    },
    darkColors: {
      background: "#211d18",
      foreground: "#efe7d8",
      card: "#2b261f",
      cardForeground: "#efe7d8",
      muted: "#2f2a22",
      mutedForeground: "#c4b9a5",
      popover: "#2b261f",
      popoverForeground: "#efe7d8",
      primary: "#e8a06a",
      primaryForeground: "#2a1608",
      secondary: "#3a332a",
      secondaryForeground: "#efe7d8",
      accent: "#8fd0d8",
      accentForeground: "#062126",
      border: "#443b30",
      input: "#16130f",
      ring: "#8fd0d8",
      destructive: "#ff8a7a",
      destructiveForeground: "#2a0a06",
    },
    chrome: {
      wingSwitcher: { place: "titlebar-left", variant: "labels" },
      domainSwitcher: {
        place: "titlebar-center",
        variant: "segmented",
        frame: "pill",
      },
      navRail: { place: "left", width: "default" },
      chatDock: { side: "right" },
      titlebar: { size: "compact" },
    },
    material: {
      radius: "sharp",
      shadow: "flat",
      typeScale: "default",
      density: "compact",
      motion: "calm",
      backdrop: "wash",
    },
    scene: {
      background: { preset: "plain", intensity: "calm" },
      frames: { canvas: "hairline", cards: "outline" },
    },
    composition: {
      layout: "stack",
      widgets: [
        {
          type: "brief",
          region: "page.masthead",
          data: "weekly.files",
          label: "This week",
          caption: "Seven days of work, at a glance.",
          tone: "accent",
        },
        {
          type: "list",
          region: "page.footer",
          data: "domains.names",
          label: "Domains",
          limit: 4,
          tone: "muted",
        },
      ],
    },
  },
  /**
   * Instrument panel: hairline grid, compact sharp corners, narrow rail,
   * inline compact agent picker, and three masthead readouts.
   */
  {
    name: "showcase-control-room",
    label: "Control Room",
    description:
      "An instrument panel: hairline grid, sharp corners, inline compact agents, and three masthead readouts with zero motion.",
    colors: {
      background: "#e9edf2",
      foreground: "#1c2430",
      card: "#f5f7fa",
      cardForeground: "#1c2430",
      muted: "#dde3ea",
      mutedForeground: "#45525f",
      popover: "#f5f7fa",
      popoverForeground: "#1c2430",
      primary: "#145c66",
      primaryForeground: "#eefafb",
      secondary: "#d3dbe4",
      secondaryForeground: "#1c2430",
      accent: "#a3520a",
      accentForeground: "#fff8ef",
      border: "#c2ccd7",
      input: "#ffffff",
      ring: "#145c66",
      destructive: "#9c2626",
      destructiveForeground: "#fff5f4",
    },
    darkColors: {
      background: "#11161d",
      foreground: "#e2e8f0",
      card: "#1a212b",
      cardForeground: "#e2e8f0",
      muted: "#151c25",
      mutedForeground: "#a3b0c0",
      popover: "#1a212b",
      popoverForeground: "#e2e8f0",
      primary: "#f0b45a",
      primaryForeground: "#241703",
      secondary: "#253040",
      secondaryForeground: "#e2e8f0",
      accent: "#6fd2e0",
      accentForeground: "#052026",
      border: "#2c3846",
      input: "#10161d",
      ring: "#6fd2e0",
      destructive: "#f2786a",
      destructiveForeground: "#2a0906",
    },
    chrome: {
      wingSwitcher: { place: "rail-top", variant: "initials" },
      domainSwitcher: {
        place: "titlebar-center",
        variant: "segmented",
        frame: "pill",
      },
      navRail: { place: "left", width: "narrow" },
      chatDock: { side: "right" },
      titlebar: { size: "tall" },
      agentPicker: {
        mode: "custom",
        recipe: { roster: "inline", ring: "hairline", size: "compact" },
      },
    },
    material: {
      radius: "sharp",
      shadow: "soft",
      typeScale: "compact",
      density: "compact",
      motion: "none",
      backdrop: "grid",
    },
    scene: {
      background: { preset: "plain", intensity: "calm" },
      frames: { canvas: "hairline", cards: "outline" },
    },
    composition: {
      layout: "grid",
      columns: 3,
      widgets: [
        {
          type: "badge",
          region: "page.masthead",
          data: "decisions.count",
          label: "Decisions",
          tone: "warning",
        },
        {
          type: "meter",
          region: "page.masthead",
          data: "weekly.files",
          label: "Week",
          max: 7,
          tone: "success",
        },
        {
          type: "quickAction",
          region: "page.masthead",
          route: "automations",
          label: "Automations",
          tone: "accent",
        },
      ],
    },
  },
  /**
   * Atmospheric orbit studio: consolidates Solar System, Helios, and Night
   * Shift into one cohesive look — daylight astral-slate & deep night
   * palettes, floating rail, translucent orbit sky, haloed canvas, side-rail
   * agent picker, focused review ribbon, and compact titlebar-left telemetry.
   */
  {
    name: "showcase-observatory",
    label: "Observatory",
    description:
      "An atmospheric studio: floating rail, translucent orbit sky, haloed canvas, side-rail agents, focused review ribbon, and titlebar telemetry.",
    colors: {
      background: "#eef2f8",
      foreground: "#151e30",
      card: "#f7f9fd",
      cardForeground: "#151e30",
      muted: "#e2e8f3",
      mutedForeground: "#42506b",
      popover: "#f7f9fd",
      popoverForeground: "#151e30",
      primary: "#8f5b0a",
      primaryForeground: "#fffaf0",
      secondary: "#d6e0f0",
      secondaryForeground: "#151e30",
      accent: "#145c7d",
      accentForeground: "#f2fbff",
      border: "#c5d1e4",
      input: "#ffffff",
      ring: "#145c7d",
      destructive: "#a3241f",
      destructiveForeground: "#fff5f3",
    },
    darkColors: {
      background: "#080d18",
      foreground: "#e6ebf7",
      card: "#131b2e",
      cardForeground: "#e6ebf7",
      muted: "#0d1422",
      mutedForeground: "#aab6cf",
      popover: "#141d31",
      popoverForeground: "#e6ebf7",
      primary: "#f0c674",
      primaryForeground: "#241a05",
      secondary: "#1d2740",
      secondaryForeground: "#e6ebf7",
      accent: "#7fc8e8",
      accentForeground: "#061a24",
      border: "#243049",
      input: "#0b1222",
      ring: "#7fc8e8",
      destructive: "#f4796b",
      destructiveForeground: "#2a0906",
    },
    chrome: {
      wingSwitcher: { place: "floating-left", variant: "icons" },
      domainSwitcher: {
        place: "titlebar-center",
        variant: "pill",
        frame: "pill",
      },
      navRail: { place: "floating", width: "narrow" },
      chatDock: { side: "right" },
      titlebar: { size: "tall" },
      agentPicker: { mode: "side-rail" },
      reviewLayout: "focused-ribbon",
    },
    material: {
      radius: "round",
      shadow: "deep",
      typeScale: "default",
      density: "airy",
      motion: "calm",
      backdrop: "wash",
    },
    scene: {
      background: {
        preset: "orbit",
        intensity: "default",
        panels: { navRail: "medium", chat: "medium" },
      },
      frames: { canvas: "halo", cards: "raised" },
    },
    composition: {
      layout: "stack",
      widgets: [
        {
          type: "clock",
          region: "titlebar.left",
          label: "Time",
          format: "24h",
          tone: "accent",
        },
        {
          type: "badge",
          region: "titlebar.left",
          data: "decisions.count",
          label: "Decisions",
          tone: "muted",
        },
        {
          type: "meter",
          region: "titlebar.left",
          data: "weekly.files",
          label: "Week",
          max: 7,
          tone: "success",
        },
      ],
    },
  },
];

/**
 * Retired bundled presets that shipped before the three-preset gallery
 * consolidation (`29e4292f`), carried here solely as upgrade targets for
 * existing profiles that still keep an untouched copy on disk.
 *
 * Fresh profiles never seed these, and a profile that removed one never gets it
 * back. When an existing profile still holds an untouched legacy copy of
 * `showcase-helios.json` or `showcase-night-shift.json`, seeding upgrades it
 * in place — replacing the legacy `polar` / `page.orbit` ring that floated over
 * the main page with the same compact `titlebar.left` telemetry stack
 * Observatory uses — while leaving any operator-edited file untouched.
 */
export const RETIRED_SHOWCASE_THEMES: readonly ThemeFile[] = [
  /**
   * Solar HUD: warm dust, orbit sky, haloed sheet, and compact titlebar-left
   * telemetry (replacing the legacy six-widget polar ring on `page.orbit`).
   */
  {
    name: "showcase-helios",
    label: "Helios",
    description:
      "A solar HUD: warm dust, a haloed sheet, and compact titlebar telemetry.",
    colors: {
      background: "#120b06",
      foreground: "#ffeeda",
      card: "#1f1409",
      cardForeground: "#ffeeda",
      muted: "#171008",
      mutedForeground: "#d9b98f",
      popover: "#1b1109",
      popoverForeground: "#ffeeda",
      primary: "#ffb341",
      primaryForeground: "#241201",
      secondary: "#2c1c0d",
      secondaryForeground: "#ffeeda",
      accent: "#ff7d4d",
      accentForeground: "#2a0d02",
      border: "#3d2717",
      input: "#241608",
      ring: "#ffb341",
      destructive: "#ff6b5a",
      destructiveForeground: "#2a0603",
    },
    darkColors: {
      background: "#0b0704",
      foreground: "#ffeeda",
      card: "#1a1008",
      cardForeground: "#ffeeda",
      muted: "#120c06",
      mutedForeground: "#d9b98f",
      popover: "#1b1109",
      popoverForeground: "#ffeeda",
      primary: "#ffb341",
      primaryForeground: "#241201",
      secondary: "#2c1c0d",
      secondaryForeground: "#ffeeda",
      accent: "#ff7d4d",
      accentForeground: "#2a0d02",
      border: "#3d2717",
      input: "#120c06",
      ring: "#ffb341",
      destructive: "#ff6b5a",
      destructiveForeground: "#2a0603",
    },
    chrome: {
      wingSwitcher: { place: "floating-left", variant: "icons" },
      domainSwitcher: {
        place: "titlebar-center",
        variant: "pill",
        frame: "pill",
      },
      navRail: { place: "floating", width: "wide" },
      chatDock: { side: "right" },
      titlebar: { size: "tall" },
    },
    material: {
      radius: "round",
      shadow: "deep",
      typeScale: "airy",
      density: "airy",
      motion: "calm",
      backdrop: "wash",
    },
    scene: {
      background: { preset: "orbit", intensity: "default" },
      frames: { canvas: "halo", cards: "raised" },
    },
    composition: {
      layout: "stack",
      widgets: [
        {
          type: "clock",
          region: "titlebar.left",
          label: "Time",
          format: "24h",
          tone: "accent",
        },
        {
          type: "badge",
          region: "titlebar.left",
          data: "decisions.count",
          label: "Decisions",
          tone: "muted",
        },
        {
          type: "meter",
          region: "titlebar.left",
          data: "weekly.files",
          label: "Week",
          max: 7,
          tone: "success",
        },
      ],
    },
  },
  /**
   * Night watch: starfield behind the page, floating narrow rail, named agent
   * chip, and compact titlebar-left telemetry (replacing the legacy four-widget
   * polar ring on `page.orbit`).
   */
  {
    name: "showcase-night-shift",
    label: "Night Shift",
    description:
      "A calm night watch: a starfield behind the page, a floating rail, and compact titlebar telemetry. Deep palette, round corners, quiet motion.",
    colors: {
      background: "#0e1424",
      foreground: "#e6ebf7",
      card: "#172036",
      cardForeground: "#e6ebf7",
      muted: "#121a2d",
      mutedForeground: "#aab6cf",
      popover: "#182137",
      popoverForeground: "#e6ebf7",
      primary: "#f0c674",
      primaryForeground: "#241a05",
      secondary: "#232e47",
      secondaryForeground: "#e6ebf7",
      accent: "#7fc8e8",
      accentForeground: "#061a24",
      border: "#2a3550",
      input: "#111a2e",
      ring: "#7fc8e8",
      destructive: "#f4796b",
      destructiveForeground: "#2a0906",
    },
    darkColors: {
      background: "#080d18",
      foreground: "#e6ebf7",
      card: "#131b2e",
      cardForeground: "#e6ebf7",
      muted: "#0d1422",
      mutedForeground: "#aab6cf",
      popover: "#141d31",
      popoverForeground: "#e6ebf7",
      primary: "#f0c674",
      primaryForeground: "#241a05",
      secondary: "#1d2740",
      secondaryForeground: "#e6ebf7",
      accent: "#7fc8e8",
      accentForeground: "#061a24",
      border: "#243049",
      input: "#0b1222",
      ring: "#7fc8e8",
      destructive: "#f4796b",
      destructiveForeground: "#2a0906",
    },
    chrome: {
      wingSwitcher: { place: "rail-top", variant: "icons" },
      domainSwitcher: {
        place: "below-titlebar",
        variant: "pill",
        frame: "pill",
      },
      navRail: { place: "floating", width: "narrow" },
      chatDock: { side: "right" },
      titlebar: { size: "compact" },
      agentPicker: { mode: "named-chip" },
    },
    material: {
      radius: "round",
      shadow: "deep",
      typeScale: "default",
      density: "default",
      motion: "calm",
      backdrop: "plain",
    },
    scene: {
      background: { preset: "starfield", intensity: "calm" },
      frames: { canvas: "none", cards: "theme" },
    },
    composition: {
      layout: "stack",
      widgets: [
        {
          type: "clock",
          region: "titlebar.left",
          label: "Time",
          format: "24h",
          tone: "accent",
        },
        {
          type: "badge",
          region: "titlebar.left",
          data: "decisions.count",
          label: "Decisions",
          tone: "muted",
        },
        {
          type: "meter",
          region: "titlebar.left",
          data: "weekly.files",
          label: "Week",
          max: 7,
          tone: "success",
        },
      ],
    },
  },
];

/**
 * SHA-256 hex digests of bundled revisions that shipped before
 * `theme-state.json` tracked content hashes.
 *
 * A profile from one of those releases carries a preset name in
 * `seededShowcase` (or an untouched retired preset file on disk) with no
 * recorded hash. If the file on disk still hashes to one of the values below,
 * it was never edited, so seeding refreshes it to the current bundled bytes;
 * any other content is the operator's and stays.
 *
 * Digests are over `${JSON.stringify(theme, null, 2)}\n` with `\n` endings.
 */
export const LEGACY_SHOWCASE_HASHES: Readonly<Record<string, readonly string[]>> = {
  "showcase-paper-trail": [
    "0573c511465cb2c4d941a17fe3c510cd1e9a5648292d3444b29cf66528e411d1",
    "de9eaa3d32f9e2ffc6d3bb8d8258b9cbdecfb0cceda00461d7bb51c4548929a9",
    "6769c6de19d286dcb46e0ad85fb17c2ca074090e65ef2fa7e872b94f8d3331ef",
  ],
  "showcase-control-room": [
    "9091e642264d2f318100c1def1f02ceac8cafb63d8c5bb78b197972b443a9921",
    "6bac9dd0bc3b1e8571fb11876e772c2108f7470f22046be7f1b867905a7f0a3e",
    "53e7b818ec8683633899a2fce5a919fa18ec52fa2b18df6fdc893fe6b6bb34ba",
    "68edf49dfdccb67a65a8303f110da523a387aa8a0d877e24f9e17287e0c97e69",
    "bb06da7992ae0e4dd0b305f4f60ddaff236c96c23fdf7b8a605ae26da68087b2",
  ],
  "showcase-observatory": [
    "0971c72d0c3377476d4c89d6d6cf3550fdd40aff2253c7e8036b3516e7cb1666",
    "ca975e235d5df33f305e9c880cd3469c3d3350e8c73c2e5e9a26f868827da040",
    "dfdf7b4c7acaba22fb3955ab98a7381e2b9a103ed267c9b7b6cf02efdfd171b3",
  ],
  "showcase-helios": [
    "cb0af00267eab03b2f89d2d58ac873c5c9282f93bf1779188fd7974692461c24",
    "3a7e7ad766c4d1b7bfc4f6c2986c74a47e4962ba64f5f74f22cdf47b7e3e869d",
  ],
  "showcase-night-shift": [
    "92c849546a2aa75c8837e1c35ad9e2a4d85554293a78725eb5ac6b0185c69c8f",
    "a50e5781a292e20cfad1e06d54ab4b2400b602c3be5f4eed500827d50b4ad7fe",
    "b1a4d482374fab4b55efb0ed00a555613cda933805e596cdad8d2abcac41f227",
  ],
};
