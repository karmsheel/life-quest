import type { ThemeFile } from "./theme-file.ts";

/**
 * The bundled preset themes — the gallery a fresh profile opens with alongside
 * the built-in Default studio.
 *
 * These are examples, not defaults: data-only theme files, exactly like an
 * operator- or companion-authored one (a complete palette, chrome placements,
 * material steps, scene layer, and composition). The app copies each into the
 * profile's `themes/` directory once, and from then on it is an ordinary theme
 * file the operator owns: wear it, modify it, save a copy, edit it, or remove
 * it — a deleted preset stays deleted because seeding remembers every name it
 * has handed over (`theme-state.json`'s `seededShowcase`).
 *
 * Three non-overlapping presets ship beside Default so each one shows a
 * distinct corner of the contract:
 *  - **Paper Trail** — daylight editorial: sharp corners, compact density,
 *    titlebar wings, and a stack composition.
 *  - **Control Room** — dense instrument panel: narrow rail, 3-column masthead
 *    grid, inline compact agent picker, hairline grid backdrop, zero motion.
 *  - **Observatory** — atmospheric workspace (consolidating the earlier Solar
 *    System, Helios, and Night Shift examples): floating narrow rail, orbit
 *    sky, haloed sheet, named-chip agent picker, and a polar ring of quick
 *    actions.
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
   * Shift into one cohesive look — deep night palette, floating rail, named
   * agent chip, orbit sky, haloed canvas, and a polar ring of quick actions.
   */
  {
    name: "showcase-observatory",
    label: "Observatory",
    description:
      "A calm atmospheric studio: floating rail, orbit sky, haloed canvas, named agent chip, and a polar ring of quick actions.",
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
      wingSwitcher: { place: "floating-left", variant: "icons" },
      domainSwitcher: {
        place: "titlebar-center",
        variant: "pill",
        frame: "pill",
      },
      navRail: { place: "floating", width: "narrow" },
      chatDock: { side: "right" },
      titlebar: { size: "tall" },
      agentPicker: { mode: "named-chip" },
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
      background: { preset: "orbit", intensity: "calm" },
      frames: { canvas: "halo", cards: "raised" },
    },
    composition: {
      layout: "polar",
      radius: "wide",
      widgets: [
        {
          type: "quickAction",
          region: "page.orbit",
          route: "home",
          label: "Home",
          tone: "accent",
        },
        {
          type: "quickAction",
          region: "page.orbit",
          route: "goals",
          label: "Goals",
          tone: "accent",
        },
        {
          type: "quickAction",
          region: "page.orbit",
          route: "projects",
          label: "Projects",
          tone: "warning",
        },
        {
          type: "quickAction",
          region: "page.orbit",
          route: "notes",
          label: "Notes",
          tone: "warning",
        },
        {
          type: "badge",
          region: "page.orbit",
          data: "decisions.count",
          label: "Decisions",
          tone: "muted",
        },
        {
          type: "meter",
          region: "page.orbit",
          data: "weekly.files",
          label: "Week",
          max: 7,
          tone: "success",
        },
      ],
    },
  },
];
