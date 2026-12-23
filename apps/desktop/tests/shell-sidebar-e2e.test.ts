import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { BUILTIN_SKIN_LIST, filterSkinsForMode } from "../src/lib/themes/presets.ts";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/shell-sidebar.json");

/**
 * One colour as rounded 0^2255 channels, whichever form it arrived in: a token
 * hex from the report, or a computed `rgb()`/`color(srgb ...)` background.
 */
function channels(value: string | null | undefined): number[] | null {
  const text = String(value ?? "").trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const number = parseInt(hex[1], 16);
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
  if (rgb) {
    const parts = rgb[1].split(/[,/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null;
    return parts.slice(0, 3).map((part) => Math.round(part));
  }
  const srgb = /^color\(srgb\s+([^)]+)\)$/.exec(text);
  if (srgb) {
    const parts = srgb[1].split(/[/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null;
    return parts.slice(0, 3).map((part) => Math.round(part * 255));
  }
  return null;
}

/** The same ink, however each side serialised it. */
function sameColor(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = channels(a);
  const right = channels(b);
  return Boolean(left && right) && left.every((v, i) => v === right![i]);
}

/** Visible lens order: the first half of the areas, LIFE, then the rest. */
function centredLensLabels(areas: readonly string[]): string[] {
  const mid = Math.ceil(areas.length / 2);
  return [...areas.slice(0, mid), "LIFE", ...areas.slice(mid)];
}

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

/** A computed `::before`/`::after` as the driver read it off the lens. */
type Fillet = {
  content: string;
  display: string;
  backgroundImage: string;
  width: string;
  height: string;
  bottom: string;
  left: string;
  right: string;
};

type State = {
  viewport: { width: number; height: number };
  tokens: {
    track: number;
    collapsedTrack: number;
    frame: number;
    titlebarHeight: number;
    topbarHeight: number;
    radiusSm: string;
  };
  theme: {
    dataTheme: string | null;
    skin: string | null;
    canvasBase: string;
    accent: string;
    /** The palette's mid ink, which the vault chip's quiet label wears. */
    muted: string;
    /** The rail's soft neutral surface, which the vault chip's fill wears. */
    bgSubtle: string;
    titlebarBg: string;
    background: string;
    card: string;
    bgPanel: string;
    mutedSurface: string;
  };
  cards: Record<string, string>;
  dockActions: string | null;
  rail: {
    box: Box;
    marginTop: string;
    borderRightWidth: string;
    borderTopWidth: string;
    borderBottomWidth: string;
    borderLeftWidth: string;
    borderRadius: string;
    background: string;
    backdropFilter: string;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
  } | null;
  railDisplay: string | null;
  /**
   * The header: the lockup, the build number under it, and (thin) the expand
   * emblem. Wide it holds two visible controls — the lockup and the update
   * badge; thin only the emblem is drawn.
   */
  header: {
    box: Box;
    background: string;
    appRegion: string;
    controls: { tag: string; label: string | null }[];
    /**
     * The build number's slot, under the centred lockup. Wide it is on screen
     * and its `.update-badge` is the header's second control; thin the slot is
     * `display:none` and the badge's box collapses.
     */
    version: {
      box: Box;
      display: string;
      flexDirection: string;
      badge: {
        tag: string;
        box: Box;
        text: string;
        label: string | null;
        display: string;
        inHeader: boolean;
        inSlot: boolean;
      } | null;
    } | null;
  } | null;
  /** The lockup's box: the reference for the header's centring claim. */
  railBrand: Box | null;
  /**
   * The lockup's own button: the rail's second collapse control. Wide it shares
   * the header with the build number; thin the button is hidden with the
   * wordmark it wraps.
   */
  brandToggle: {
    label: string | null;
    box: Box;
    display: string;
    ariaExpanded: string | null;
    ariaControls: string | null;
    title: string | null;
    hasLogo: boolean;
    /** Resting fill: transparent — the pointer is the mark's only hover cue. */
    background: string;
    appRegion: string;
  } | null;
  railToggle: {
    label: string | null;
    box: Box;
    ariaExpanded: string | null;
    ariaControls: string | null;
    /** The lucide icon class currently drawn in the toggle. */
    icon: string | null;
    /** True when the control wears the studio's pure Q emblem (the thin rail). */
    hasEmblem: boolean;
    appRegion: string;
    /** True when it is the last visible control in the rail (the foot's end). */
    isLastControl: boolean;
  } | null;
  titlebarToggle: { label: string | null; box: Box } | null;
  titlebarClass: string | null;
  /** The shell's arrangement class, and the first grid track it laid out. */
  shellClass: string | null;
  shellNavCollapsed: boolean;
  firstLink: Box | null;
  /** Negative regression claim: the titlebar must render no vault chip. */
  titlebarVault: { box: Box; text: string } | null;
  /**
   * The rail's foot: one row. The row carries the Log, the vault chip and — wide
   * — the square collapse toggle at its trailing end. Thin, the same row stacks
   * and the toggle is absent (the expand emblem lives in the header). `meta` is
   * the retired caption row, sampled only to prove it renders nowhere.
   */
  foot: {
    box: Box;
    display: string;
    flexDirection: string;
    children: { tag: string; className: string; box: Box }[];
    footRow: Box | null;
    footRowDirection: string | null;
    meta: { box: Box; display: string } | null;
    collapse: {
      box: Box;
      label: string | null;
      inFootRow: boolean;
    } | null;
    logRow: Box | null;
  } | null;
  /** The vault chip's home since round 2: the rail's foot, not the titlebar. */
  vaultChip: {
    box: Box;
    tag: string;
    title: string | null;
    ariaLabel: string | null;
    haspopup: string | null;
    ariaExpanded: string | null;
    background: string;
    color: string;
    radius: string;
    name: { text: string; display: string | null } | null;
    initials: { text: string; display: string | null } | null;
    chevronDisplay: string | null;
    inRail: boolean;
    inFoot: boolean;
    isLastControl: boolean;
  } | null;
  legacyBrand: boolean;
  leadingText: string;
  titlebarBackground: string | null;
  chats: {
    box: Box;
    display: string;
    inRail: boolean;
    title: string;
    newChat: boolean;
    scrollRegion: string;
  } | null;
  /** The divider directly above the chats section: a wide-rail fixture. */
  chatsDivider: { display: string; box: Box } | null;
  /** The rail's text labels, and the rows that carry them. */
  railLabels: { count: number; display: string | null };
  railRows: {
    title: string | null;
    ariaLabel: string | null;
    label: string;
    labelDisplay: string | null;
    icon: string | null;
    iconBox: Box | null;
    badge: boolean;
    justifyContent: string;
    box: Box;
  }[];
  wingSection: Box | null;
  bottomSection: Box | null;
  main: Box | null;
  mainBackground: string | null;
  /**
   * The sheet's first element child. It must be the page column: the retired
   * `.top-bar` used to sit here, between the strip and the page.
   */
  mainFirstChild: { tag: string | null; className: string } | null;
  /** Negative regression claim: the retired `.top-bar` is gone from the DOM. */
  legacyTopBar: boolean;
  /** The window's strip, from the window's leading edge to its trailing edge. */
  titlebar: Box | null;
  /**
   * The domain tab raised into the window strip: its page ink, its no-drag
   * carve-out, its two bottom fillets where the page flares into the strip, its
   * rounded top corners matching them, and the two gaps that hold it clear of the
   * rail and of the trailing cluster.
   */
  lens: {
    box: Box;
    background: string;
    appRegion: string;
    inTitlebar: boolean;
    firstChild: boolean;
    fromRail: number | null;
    toTrailing: number | null;
    borderTopLeftRadius: string;
    borderTopRightRadius: string;
    borderBottomLeftRadius: string;
    borderBottomRightRadius: string;
    before: Fillet | null;
    after: Fillet | null;
  } | null;
  /** `data-nav-collapsed` on the strip: the rail's width the strip reports. */
  titlebarNavCollapsed: string | null;
  /** The trailing cluster (theme, shortcuts, settings, window controls). */
  trailing: Box | null;
  /** The page column: its top edge is where the retired band used to end. */
  shellContent: Box | null;
  /**
   * The lens's segmented control. Its outer `.ui-segmented` frame is gone inside
   * the page-ink tab; the fill and the active tab's line still carry it.
   */
  lensTabs: {
    selector: string;
    box: Box;
    borderTopWidth: string;
    borderRightWidth: string;
    borderBottomWidth: string;
    borderLeftWidth: string;
    background: string;
    activeBorderWidth: string | null;
    activeBackground: string | null;
    optionCount: number;
  } | null;
  /** The real domain switcher inside the lens, and the options it offers. */
  domainLens: {
    box: Box;
    inLens: boolean;
    labels: string[];
    optionCount: number;
    height: number;
  } | null;
  /**
   * The first-run band: with fewer than two unlocked areas the lens is one inert
   * word, "LIFE", in the same tab. Absent when the segmented control rendered.
   */
  quietLens: {
    text: string;
    box: Box;
    inLens: boolean;
    offsetFromLensCentreX: number;
    height: number;
    gapAbove: number;
    gapBelow: number;
  } | null;
  /** The quiet state's negative claim: no `.domain-switcher__tabs` in the lens. */
  lensHasTabs: boolean;
  /**
   * The rail's first level: the five-wing switcher and the band it sits in.
   * The band's own bottom border is measured because it must stay unpainted —
   * the hairline in that row belongs to the dock's tab strip.
   */
  wingsBand: { box: Box; display: string; borderBottomWidth: string } | null;
  wingSwitcher: {
    box: Box;
    inRail: boolean;
    role: string | null;
    ariaLabel: string | null;
    labels: string[];
    active: string | null;
    optionCount: number;
    /** Wide the control is horizontal; thin it stacks its options. */
    flexDirection: string;
    /** Square block: the frame and every tab carry no corner radius. */
    borderRadius: string;
    /** The frame's one outline, and the fill it sets the wings on. */
    borderTopWidth: string;
    borderTopColor: string;
    background: string;
    padding: { top: number; right: number; bottom: number; left: number };
    options: {
      label: string;
      active: boolean;
      box: Box;
      borderRadius: string;
      /** Transparent on every tab: the frame is the only outline. */
      borderTopWidth: string;
      borderTopColor: string;
      background: string;
      padding: { top: number; right: number; bottom: number; left: number };
      /** Overflow test: a word wider than its content box scrolls. */
      scrollWidth: number;
      clientWidth: number;
    }[];
  } | null;
  /** The active wing's rows, as the rail renders them under the switcher. */
  wingRows: { label: string | null; href: string | null; active: boolean }[];
  chatHeader: {
    box: Box;
    borderBottomWidth: string;
    borderBottomColor: string;
    background: string;
  } | null;
  /**
   * The thread's name row's content: the chip box hung under the tab strip, with
   * the label's own type size. A row that regressed to the old band would still
   * have a `chatHeader`; the chip is what makes it the new row.
   */
  chatChip: {
    box: Box;
    display: string;
    borderTopWidth: string;
    borderRightWidth: string;
    borderBottomWidth: string;
    borderLeftWidth: string;
    backgroundColor: string;
    /** The name's computed ink, and the dock's muted token resolved beside it. */
    color: string;
    mutedColor: string;
    tagName: string;
    role: string | null;
    label: { text: string; fontSizePx: number } | null;
  } | null;
  chatStrip: {
    box: Box;
    borderBottomWidth: string;
    background: string;
  } | null;
  sheet: {
    box: Box;
    borderRadius: string;
    borderTopWidth: string;
    borderRightWidth: string;
    borderBottomWidth: string;
    borderLeftWidth: string;
    background: string;
    boxShadow: string;
  } | null;
  corner: { insideRail: boolean; insideTitlebar: boolean } | null;
  /** The tray's tracks: the collapse narrows the first, it does not remove a pane. */
  shell: {
    className: string;
    gridTemplateColumns: string;
    gridColumns: number[];
    gap: string;
    box: Box;
  } | null;
  overflow: { scrollWidth: number; clientWidth: number };
};

type Ladder = {
  dataTheme: string | null;
  skin: string | null;
  tokens: State["theme"];
  surfaces: {
    chrome: string | null;
    titlebar: string | null;
    page: string | null;
    dock: string | null;
    dockActions: string | null;
    card: string | null;
    viewCard: string | null;
  };
  luminance: Record<keyof Ladder["surfaces"], number>;
};

/** One scroller as the driver measured it. */
type ScrollRegion = {
  selector: string;
  box: Box;
  gutterX: number;
  gutterY: number;
  overflowsY: boolean;
  hovered: boolean;
  barWidth: string | null;
  thumbBackground: string | null;
  thumbRadius: string | null;
  trackBackground: string | null;
};

/** The app's own scrollbar, on the two scrollers the driver measured. */
type ScrollChrome = {
  sheet: ScrollRegion;
  transcript: ScrollRegion;
  thumbToken: string;
  mutedForeground: string;
  accent: string;
  primary: string;
};

type Report = {
  pass: boolean;
  failures: string[];
  vaultName: string;
  /** The live domains the harness handed the shell, in lens order. */
  domains: string[];
  tokens: State["tokens"];
  expanded: State;
  collapsed: State;
  restored: State;
  /** Collapsed from the lockup, then reopened from the foot. */
  brandCollapse: State;
  brandRestored: State;
  /** The quiet `Life` lens at 0 and 1 unlocked areas. */
  quiet: { none: State; one: State };
  /** The rail switcher's own trip: Define, then back to Home. */
  wingSwitch: { defined: State; home: State };
  day: State;
  ladder: { night: Ladder; day: Ladder; skins: Record<string, Ladder> };
  /** Every native-titlebar hand-off the provider made, oldest first. */
  overlay: { color: string; symbolColor: string }[];
  scroll: {
    day: ScrollChrome;
    night: Record<string, ScrollChrome>;
    hover: {
      pointerOut: { sheet: string | null; transcript: string | null };
      overSheet: { sheet: string | null; transcript: string | null };
      overTranscript: { sheet: string | null; transcript: string | null };
      forcedByDebugger: boolean;
      forceError: string | null;
    };
    pseudoReadable: boolean;
  };
  reclaimedPx: number;
  screenshots: string[];
};

/** A colour's alpha from `rgb()`/`rgba()` or `color(srgb r g b / a)`. */
function alphaOf(value: string | null): number {
  const text = (value ?? "").trim();
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
  const srgb = /^color\(srgb\s+([^)]+)\)$/.exec(text);
  const parts = (rgb ?? srgb)?.[1]
    .split(/[,/ ]+/)
    .filter(Boolean)
    .map(Number);
  if (!parts) return Number.NaN;
  return parts.length > 3 ? parts[3] : 1;
}

/**
 * Whether a computed `background-image` paints `ink` — the page canvas, for the
 * lens's bottom fillets. The gradient's stops serialise as their own colour
 * strings, so the ink is looked for among them rather than substring-matched
 * against the whole gradient (whose stop positions would let a naive `includes`
 * pass on geometry alone).
 */
function gradientPaints(image: string | null, ink: string): boolean {
  if (!image || !ink || image === "none") return false;
  const stops = image.match(/rgba?\([^)]*\)|color\([^)]*\)/g) ?? [];
  return stops.includes(ink);
}

/**
 * The sidebar rig measures the real shell in a real Electron window, so it needs
 * the Vite dev server. With the server down the test skips; `npm run dev` in
 * another shell turns it on.
 */
function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

/** Alpha of a computed `rgb()`/`rgba()` colour — an opaque `rgb()` is 1. */
function alpha(color: string): number {
  const rgba = /^rgba\(([^)]+)\)$/.exec(color);
  if (!rgba) return 1;
  const parts = rgba[1].split(",");
  return parts.length > 3 ? parseFloat(parts[3]) : 1;
}

/** The `rgb()` Chromium computes for a palette's `#rrggbb` fill. */
function computedHex(hex: string): string {
  const clean = hex.trim().replace(/^#/, "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/shell-sidebar.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("shell sidebar (docked rail)", () => {
  it("docks the rail flush to the window and narrows it to the icon column in place", async (t) => {
    if (!(await devServerUp())) {
      t.skip(
        `dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`,
      );
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;

    // The driver's own failures first: a report that threw before the first
    // sample has no geometry to destructure, and the TypeError would hide the
    // step it broke on.
    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);

    const { track, collapsedTrack, titlebarHeight, topbarHeight } = report.tokens;

    // Restated here so the numbers are asserted by the suite, not only inside
    // the driver — and so a regression names the geometry it broke.
    const { expanded, collapsed, restored } = report;

    assert.ok(expanded.rail, "expanded shell rendered no .nav-rail");
    assert.equal(expanded.rail.box.left, 0, "rail kept a left inset");
    assert.equal(expanded.rail.box.top, 0, "rail kept a top inset");
    assert.equal(
      expanded.rail.box.bottom,
      expanded.viewport.height,
      "rail stopped short of the window bottom",
    );
    assert.equal(expanded.rail.box.width, track, "rail width left the track");
    assert.equal(expanded.rail.borderRadius, "0px", "rail kept a rounded corner");
    // The rail is a pane, not a card, and it draws exactly one line: the
    // rail|sheet seam on its trailing edge, inside its own box. Border widths
    // are read back in CSS px, which Chromium snaps to whole device px — on a
    // 125%-scaled display a 1px hairline computes as 0.8px — so the claim is
    // "greater than zero, at most 1". Its other three edges paint nothing: a line
    // there would box the sidebar in or double the seam.
    assert.ok(
      parseFloat(expanded.rail.borderRightWidth) > 0 &&
        parseFloat(expanded.rail.borderRightWidth) <= 1,
      `the rail lost the seam with the sheet (${expanded.rail.borderRightWidth})`,
    );
    for (const [side, width] of [
      ["top", expanded.rail.borderTopWidth],
      ["bottom", expanded.rail.borderBottomWidth],
      ["left", expanded.rail.borderLeftWidth],
    ] as const) {
      assert.equal(
        width,
        "0px",
        `rail grew a ${side} border (${width}) — only the trailing edge draws the rail|sheet seam`,
      );
    }
    assert.equal(
      expanded.tokens.collapsedTrack,
      56,
      `--shell-nav-width-collapsed resolved to ${expanded.tokens.collapsedTrack}px, not the 56px icon column`,
    );

    assert.ok(expanded.header, "rail rendered no topband");
    assert.equal(expanded.header.box.top, 0, "topband left the window edge");
    // The header is still taller than the titlebar row: it carries the rail-content
    // inset above the mark, so the lockup is not squeezed against the window's top.
    assert.ok(
      expanded.header.box.bottom > titlebarHeight,
      `the rail's header ends at ${expanded.header.box.bottom}px, not below the ${titlebarHeight}px titlebar row`,
    );
    // The topband carries the lockup and the build number now: two visible
    // controls. The lockup is a second door to the same collapse the foot's
    // square control works; the update badge is the app's manual update
    // affordance, moved up from the retired caption row.
    assert.equal(
      expanded.header.controls.length,
      2,
      `topband holds ${expanded.header.controls.length} controls, expected the lockup and the build number`,
    );
    assert.ok(
      expanded.header.controls.some(
        (control) => control.label === "Collapse sidebar",
      ),
      `the topband's controls (${JSON.stringify(expanded.header.controls)}) do not include the lockup's collapse control`,
    );
    assert.ok(
      expanded.header.controls.some((control) =>
        (control.label ?? "").startsWith("Version "),
      ),
      `the topband's controls (${JSON.stringify(expanded.header.controls)}) do not include the build number`,
    );
    assert.ok(expanded.brandToggle, "the lockup is not wrapped in a collapse control");
    assert.equal(
      expanded.brandToggle!.label,
      "Collapse sidebar",
      `the lockup's control is named ${JSON.stringify(expanded.brandToggle!.label)}`,
    );
    // No `title`: the mark carries no tooltip. The pointer and the accessible
    // name are the control's whole affordance.
    assert.equal(
      expanded.brandToggle!.title,
      null,
      `the lockup's control carries a tooltip title (${JSON.stringify(expanded.brandToggle!.title)})`,
    );
    assert.equal(
      expanded.brandToggle!.ariaExpanded,
      "true",
      `the lockup's control reports aria-expanded=${JSON.stringify(expanded.brandToggle!.ariaExpanded)}`,
    );
    assert.equal(
      expanded.brandToggle!.ariaControls,
      "nav-rail",
      "the lockup's control does not name the rail it controls",
    );
    assert.equal(
      expanded.brandToggle!.hasLogo,
      true,
      "the lockup's control does not contain the mark",
    );
    assert.equal(
      expanded.brandToggle!.background,
      "rgba(0, 0, 0, 0)",
      `the lockup's control draws a hover fill at rest (${expanded.brandToggle!.background})`,
    );
    // The mark is the hit target, so the button's box must hold the painted logo,
    // and the carve-out must be on the button: the header around it is the window's
    // drag band, and a drag region wins hit-testing over the DOM.
    assert.ok(
      expanded.brandToggle!.box.left <= expanded.railBrand!.left &&
        expanded.brandToggle!.box.right >= expanded.railBrand!.right,
      `the lockup button (${JSON.stringify(expanded.brandToggle!.box)}) does not hold the mark (${JSON.stringify(expanded.railBrand)})`,
    );
    assert.equal(
      expanded.brandToggle!.appRegion,
      "no-drag",
      `the lockup's control is ${expanded.brandToggle!.appRegion}; a press would start a window drag`,
    );
    assert.equal(
      expanded.header.appRegion,
      "drag",
      `the header is ${expanded.header.appRegion}, not the window's drag band`,
    );
    assert.ok(expanded.railBrand, "the rig did not measure the rail's lockup");
    const lockupBox = expanded.railBrand!;
    const lockupCentre = (lockupBox.left + lockupBox.right) / 2;
    const railCentre = (expanded.rail!.box.left + expanded.rail!.box.right) / 2;
    const topInset = lockupBox.top - expanded.rail!.box.top;
    // The request: the mark is centred on the sidebar, not anchored to its leading
    // edge. Its painted (ink-tight) box must sit on the column's centre line.
    assert.ok(
      Math.abs(lockupCentre - railCentre) <= 1 &&
        lockupBox.left >= expanded.rail!.box.left &&
        lockupBox.right <= expanded.rail!.box.right,
      `the lockup's centre is at ${lockupCentre}px, not the rail's ${railCentre}px centre line (lockup ${JSON.stringify(lockupBox)})`,
    );
    // The build number's home is the header's second line now, under the centred
    // lockup — not the foot's caption row. The slot and the badge are measured as
    // boxes: the slot is centred on the column, sits directly under the lockup,
    // and closes the header, and the badge is a control inside it.
    const versionSlot = expanded.header!.version;
    assert.ok(versionSlot, "the header rendered no .nav-rail__version slot");
    assert.equal(
      versionSlot!.display,
      "flex",
      `the version slot is ${versionSlot!.display}, not a laid-out line under the lockup`,
    );
    assert.ok(versionSlot!.badge, "the version slot rendered no update badge");
    assert.match(
      versionSlot!.badge!.text,
      /^v\d/,
      `the build number reads ${JSON.stringify(versionSlot!.badge!.text)}, not v<version>`,
    );
    assert.ok(
      (versionSlot!.badge!.label ?? "").startsWith("Version "),
      `the badge's accessible name is ${JSON.stringify(versionSlot!.badge!.label)}, not "Version …"`,
    );
    assert.equal(
      versionSlot!.badge!.inHeader,
      true,
      "the update badge left the rail's header",
    );
    assert.equal(
      versionSlot!.badge!.inSlot,
      true,
      "the update badge is not inside the version slot",
    );
    const versionCentre =
      (versionSlot!.box.left + versionSlot!.box.right) / 2;
    assert.ok(
      Math.abs(versionCentre - railCentre) <= 1,
      `the version slot's centre is at ${versionCentre}px, not the rail's ${railCentre}px centre line (slot ${JSON.stringify(versionSlot!.box)})`,
    );
    assert.ok(
      versionSlot!.box.top >= lockupBox.bottom - 1 &&
        versionSlot!.box.top - lockupBox.bottom <= 8,
      `the version slot (${JSON.stringify(versionSlot!.box)}) is not directly under the lockup (${JSON.stringify(lockupBox)})`,
    );
    assert.ok(
      versionSlot!.box.bottom <= expanded.header!.box.bottom,
      `the version slot (${JSON.stringify(versionSlot!.box)}) leaves the header (${JSON.stringify(expanded.header!.box)})`,
    );
    assert.ok(
      versionSlot!.badge!.box.left >= versionSlot!.box.left - 1 &&
        versionSlot!.badge!.box.right <= versionSlot!.box.right + 1 &&
        versionSlot!.badge!.box.top >= versionSlot!.box.top - 1 &&
        versionSlot!.badge!.box.bottom <= versionSlot!.box.bottom + 1,
      `the badge (${JSON.stringify(versionSlot!.badge!.box)}) is not inside the version slot (${JSON.stringify(versionSlot!.box)})`,
    );
    // The old equal-top-and-bottom air cannot hold now that the second line
    // spends the space; what holds is the order: the rail's inset above the
    // lockup, the version under it, then the band's own breath.
    const versionToBand =
      (expanded.wingSwitcher?.box.top ?? 0) - versionSlot!.box.bottom;
    assert.ok(
      topInset >= 12 && versionToBand >= 8,
      `the air above the lockup (${topInset}px) or below the version (${versionToBand}px) collapsed (lockup ${JSON.stringify(lockupBox)}, version ${JSON.stringify(versionSlot!.box)}, switcher ${JSON.stringify(expanded.wingSwitcher?.box)})`,
    );
    // The toggle sits in the foot, at the sidebar's bottom trailing corner, level
    // with the Log and the chip — and it is the last control in the column.
    assert.ok(
      (expanded.railToggle?.box.top ?? 0) >= (expanded.foot?.box.top ?? 0) - 1 &&
        (expanded.railToggle?.box.bottom ?? 0) <=
          (expanded.foot?.box.bottom ?? 0) + 1,
      `the collapse toggle (${JSON.stringify(expanded.railToggle?.box)}) is not in the rail's foot (${JSON.stringify(expanded.foot?.box)})`,
    );
    assert.ok(
      Math.abs(
        (expanded.rail!.box.bottom ?? 0) -
          (expanded.railToggle?.box.bottom ?? 0),
      ) <= 16,
      `the collapse toggle (${JSON.stringify(expanded.railToggle?.box)}) is not at the sidebar's bottom`,
    );
    assert.equal(
      expanded.railToggle?.isLastControl,
      true,
      "a visible control follows the collapse toggle in the rail",
    );
    assert.equal(
      expanded.railToggle?.label,
      "Collapse sidebar",
      "the rail's toggle is not the collapse control",
    );
    assert.equal(
      expanded.railToggle?.ariaExpanded,
      "true",
      `the rail's toggle reports aria-expanded=${JSON.stringify(expanded.railToggle?.ariaExpanded)} while the rail is wide`,
    );
    assert.equal(
      expanded.railToggle?.ariaControls,
      "nav-rail",
      "the rail's toggle does not name the rail it controls",
    );
    assert.match(
      expanded.railToggle?.icon ?? "",
      /lucide-panel-left-close/,
      `the wide rail's toggle is not the collapse icon (${JSON.stringify(expanded.railToggle?.icon)})`,
    );
    assert.ok(
      (expanded.railToggle?.box.right ?? 0) <= (expanded.rail?.box.right ?? 0),
      `the rail's toggle (${JSON.stringify(expanded.railToggle?.box)}) leaves the rail's box (${JSON.stringify(expanded.rail?.box)})`,
    );
    // The reported bug: a second toggle in the titlebar, over the vault chip.
    // There is no such element in the wide state either — the rail keeps its own.
    assert.equal(
      expanded.titlebarToggle,
      null,
      `a titlebar toggle exists while the rail is wide (${JSON.stringify(expanded.titlebarToggle)})`,
    );
    // The wide rail is the full column: its labels, the wing switcher's band and
    // the chats section are on screen. A thin-rail rule leaking into this state
    // would hide them while the geometry checks above still passed.
    assert.ok(
      expanded.railLabels.count > 0 && expanded.railLabels.display !== "none",
      `the wide rail has no text labels (${expanded.railLabels.count} labels, display ${JSON.stringify(expanded.railLabels.display)})`,
    );
    assert.notEqual(
      expanded.wingsBand?.display,
      "none",
      "the wide rail hid the wing switcher's band",
    );
    assert.notEqual(
      expanded.chats?.display,
      "none",
      "the wide rail hid the chats section",
    );
    assert.notEqual(
      expanded.chatsDivider?.display,
      "none",
      "the wide rail hid the divider above the chats section",
    );
    assert.ok(expanded.firstLink, "rail rendered no nav rows");
    assert.ok(
      expanded.firstLink.top >= expanded.header.box.bottom,
      "nav rows overlap the topband",
    );

    // The rail's first level: the five-wing switcher in a band of its own, above
    // the wing's rows and under the header's breathing room. The band paints no
    // line of its own — the rail's band never had a rule of its own.
    assert.ok(expanded.wingSwitcher, "the rail rendered no wing switcher");
    assert.equal(
      expanded.wingSwitcher.inRail,
      true,
      "the wing switcher left the rail",
    );
    assert.equal(
      expanded.wingSwitcher.role,
      "radiogroup",
      `the wing switcher is not a radiogroup (${expanded.wingSwitcher.role})`,
    );
    assert.equal(
      expanded.wingSwitcher.optionCount,
      5,
      `the wing switcher rendered ${expanded.wingSwitcher.optionCount} options`,
    );
    assert.deepEqual(
      expanded.wingSwitcher.labels,
      ["Home", "Define", "Plan", "Act", "Review"],
      "the wing switcher is not the five wings in order",
    );
    assert.equal(
      expanded.wingSwitcher.active,
      "Home",
      `the active wing tab reads ${JSON.stringify(expanded.wingSwitcher.active)}`,
    );
    // Wide, the five wings stay one horizontal segmented control. The vertical
    // stack is the thin rail's layout and must not leak into this state.
    assert.equal(
      expanded.wingSwitcher.flexDirection,
      "row",
      `the wide wing switcher is ${expanded.wingSwitcher.flexDirection}, not one row`,
    );
    assert.ok(expanded.wingsBand, "the rail drew no band for the wing switcher");
    // The rail's band keeps the 44px the dock's tab strip wears, but it is the
    // rail's own band now: the header's equal inset above the lockup pushed it
    // down, so it follows the header inside the rail's column rather than sitting
    // level with the dock's strip across the pane seam.
    assert.ok(
      expanded.wingsBand.box.top >= expanded.header.box.bottom,
      `the rail's band starts at ${expanded.wingsBand.box.top}px, above the header's bottom (${expanded.header.box.bottom}px)`,
    );
    assert.equal(
      expanded.wingsBand.box.height,
      topbarHeight,
      `the rail's band is ${expanded.wingsBand.box.height}px, not the ${topbarHeight}px band`,
    );
    assert.ok(
      expanded.wingSwitcher.box.top >= expanded.wingsBand.box.top &&
        expanded.wingSwitcher.box.bottom <= expanded.wingsBand.box.bottom,
      `the switcher (${JSON.stringify(expanded.wingSwitcher.box)}) does not sit inside its band (${JSON.stringify(expanded.wingsBand)})`,
    );
    assert.ok(
      expanded.firstLink.top >= expanded.wingsBand.box.bottom - 1,
      `the wing's first row starts at ${expanded.firstLink.top}px, above the switcher's band bottom at ${expanded.wingsBand.box.bottom}px`,
    );
    assert.equal(
      expanded.wingsBand.borderBottomWidth,
      "0px",
      `the sidebar's band paints a line across the rail (${expanded.wingsBand.borderBottomWidth}); the rail's band has no rule of its own`,
    );
    // The switcher is a rectangular block, not the shared pill: square corners
    // on the frame and on every tab, the rail's own padding as its only margin —
    // one thin gap either side, equal — which is what centres it in the column.
    assert.equal(
      expanded.wingSwitcher.borderRadius,
      "0px",
      `the wide wing switcher kept a rounded frame (${expanded.wingSwitcher.borderRadius})`,
    );
    for (const option of expanded.wingSwitcher.options) {
      assert.equal(
        option.borderRadius,
        "0px",
        `the wide wing switcher's "${option.label}" tab kept a rounded corner (${option.borderRadius})`,
      );
    }
    // One outline, not two. The frame draws the control's edge; the selected
    // wing is marked by the raised fill alone, because the shared active border
    // sat three pixels inside the frame's line and read as a second, nested
    // outline around the wing.
    assert.equal(
      expanded.wingSwitcher.borderTopWidth,
      "1px",
      `the wide wing switcher's frame draws no outline (${expanded.wingSwitcher.borderTopWidth})`,
    );
    assert.ok(
      alphaOf(expanded.wingSwitcher.borderTopColor) > 0,
      `the wide wing switcher's frame line is invisible (${expanded.wingSwitcher.borderTopColor})`,
    );
    for (const option of expanded.wingSwitcher.options) {
      assert.equal(
        alphaOf(option.borderTopColor),
        0,
        `the wide wing switcher's "${option.label}" tab paints a second outline inside the frame (${option.borderTopColor})`,
      );
    }
    const selectedWing = expanded.wingSwitcher.options.find(
      (option) => option.active,
    );
    assert.ok(selectedWing, "the wide wing switcher marks no active tab");
    assert.notEqual(
      selectedWing.background,
      expanded.wingSwitcher.background,
      `the selected wing (${selectedWing.background}) is the frame's own fill (${expanded.wingSwitcher.background}); without its line it would not read as selected`,
    );
    assert.ok(
      Math.abs(
        expanded.wingSwitcher.box.left -
          expanded.rail!.box.left -
          (expanded.rail!.box.right - expanded.wingSwitcher.box.right),
      ) <= 1 &&
        expanded.wingSwitcher.box.left - expanded.rail!.box.left >= 3 &&
        expanded.rail!.box.right - expanded.wingSwitcher.box.right >= 3 &&
        expanded.wingSwitcher.box.left === expanded.wingsBand.box.left &&
        expanded.wingSwitcher.box.right === expanded.wingsBand.box.right,
      `the switcher (${JSON.stringify(expanded.wingSwitcher.box)}) is not the band's centred block in the rail (${JSON.stringify(expanded.rail!.box)}), band ${JSON.stringify(expanded.wingsBand.box)}`,
    );
    for (const option of expanded.wingSwitcher.options) {
      assert.ok(
        option.padding.top >= 5 &&
          option.padding.bottom >= 5 &&
          option.padding.left >= 3 &&
          option.padding.right >= 3,
        `the wide wing switcher's "${option.label}" tab has tight padding (${JSON.stringify(option.padding)})`,
      );
      assert.ok(
        option.scrollWidth <= option.clientWidth,
        `the wide wing switcher's "${option.label}" word overflows its ${option.clientWidth}px tab (${option.scrollWidth}px)`,
      );
    }
    assert.ok(
      (expanded.railToggle?.box.right ?? 0) > track * 0.7 &&
        (expanded.railToggle?.box.right ?? 0) <= track,
      `the collapse toggle sits at ${JSON.stringify(expanded.railToggle?.box)} in a ${track}px column, not at its trailing edge`,
    );
    // The toggle's place is the bottom of the column, not the top: its bottom edge
    // is the rail's own bottom inset away from the window's bottom.
    assert.ok(
      Math.abs(
        (expanded.rail?.box.bottom ?? 0) - (expanded.railToggle?.box.bottom ?? 0),
      ) <= 16,
      `the collapse toggle (${JSON.stringify(expanded.railToggle?.box)}) does not close the rail's column (${JSON.stringify(expanded.rail?.box)})`,
    );
    assert.equal(
      expanded.corner?.insideRail,
      true,
      "the window's top-left corner is not painted by the rail",
    );

    // Round 2: the titlebar no longer names the vault. The chip moved into the
    // rail's foot, the strip's leading half is an empty drag handle, and the
    // titlebar carries no nav-column reservation classes.
    assert.equal(
      expanded.titlebarVault,
      null,
      `a .window-titlebar__vault is still in the strip (${JSON.stringify(expanded.titlebarVault)})`,
    );
    assert.equal(
      expanded.leadingText,
      "",
      `the strip still carries text: "${expanded.leadingText}"`,
    );
    assert.equal(
      expanded.legacyBrand,
      false,
      "the app mark or wordmark is still in the titlebar",
    );

    // The chip's new home: the rail's foot. Wide, the foot is one row — the Log
    // and the chip split the room the collapse toggle leaves — and the chip shows
    // the vault's full name. The build number moved to the header, so the foot
    // carries no second row and no `.nav-rail__meta`.
    assert.ok(expanded.foot, "the rail rendered no footer group");
    assert.ok(expanded.vaultChip, "the rail rendered no vault chip");
    const foot = expanded.foot!;
    const chip = expanded.vaultChip!;
    assert.equal(
      foot.children.length,
      1,
      `the foot carries ${foot.children.length} children, expected the one foot row — the caption row is gone`,
    );
    assert.match(
      foot.children[0].className,
      /nav-rail__foot-row/,
      "the foot's only child is not the foot row",
    );
    assert.equal(foot.display, "flex", `the wide foot is not flex (${foot.display})`);
    assert.equal(
      foot.flexDirection,
      "column",
      `the wide foot is ${foot.flexDirection}, not a column of one row`,
    );
    assert.ok(foot.footRow, "the foot rendered no foot row");
    assert.equal(
      foot.meta,
      null,
      `the foot still renders the retired caption row (${JSON.stringify(foot.meta)})`,
    );
    assert.equal(
      foot.footRowDirection,
      "row",
      `the wide foot row is ${foot.footRowDirection}, not one line`,
    );
    // The square toggle is in the row, to the RIGHT of the chip and on its line.
    assert.ok(foot.collapse, "the wide foot row renders no collapse toggle");
    assert.equal(
      foot.collapse!.inFootRow,
      true,
      "the collapse toggle is not inside the foot row",
    );
    assert.equal(
      foot.collapse!.label,
      "Collapse sidebar",
      `the foot row's toggle is named ${JSON.stringify(foot.collapse!.label)}, not the collapse control`,
    );
    assert.ok(
      foot.collapse!.box.left >= chip.box.right - 1 &&
        foot.collapse!.box.right <= foot.footRow!.right + 1 &&
        Math.abs(
          (foot.collapse!.box.top + foot.collapse!.box.bottom) / 2 -
            (chip.box.top + chip.box.bottom) / 2,
        ) <= 1,
      `the toggle (${JSON.stringify(foot.collapse!.box)}) is not right of the chip (${JSON.stringify(chip.box)}) on the foot row (${JSON.stringify(foot.footRow)})`,
    );
    assert.equal(chip.inRail, true, "the vault chip left the rail");
    assert.equal(chip.inFoot, true, "the vault chip left the rail's foot");
    // Equal shares of the foot row.
    assert.ok(
      Math.abs(foot.logRow!.width - chip.box.width) <= 1,
      `the Log (${foot.logRow!.width}px) and the chip (${chip.box.width}px) are not equal panes of the foot row`,
    );
    assert.ok(
      foot.logRow!.width >= foot.footRow!.width * 0.4 &&
        chip.box.width >= foot.footRow!.width * 0.4,
      `the foot row's controls (${foot.logRow!.width}px / ${chip.box.width}px) do not split its ${foot.footRow!.width}px width`,
    );
    // Same row: one vertical centre and one height.
    assert.ok(
      Math.abs(
        (foot.logRow!.top + foot.logRow!.bottom) / 2 -
          (chip.box.top + chip.box.bottom) / 2,
      ) <= 1,
      `the Log (${JSON.stringify(foot.logRow)}) and the chip (${JSON.stringify(chip.box)}) do not share a row`,
    );
    assert.ok(
      Math.abs(foot.logRow!.height - chip.box.height) <= 1,
      `the chip (${chip.box.height}px) and the Log row (${foot.logRow!.height}px) are not the same height`,
    );
    assert.equal(
      chip.name?.text,
      report.vaultName,
      `the chip is not showing the vault's name (${JSON.stringify(chip.name?.text)})`,
    );
    assert.notEqual(
      chip.name?.display,
      "none",
      "the wide chip hid the vault's name",
    );
    assert.equal(
      chip.initials?.display,
      "none",
      "the wide chip shows the thin rail's initials mark",
    );
    assert.notEqual(chip.chevronDisplay, "none", "the wide chip lost its chevron");
    assert.equal(chip.tag, "button", `the chip is a ${chip.tag}, not a button`);
    assert.equal(
      chip.haspopup,
      "dialog",
      "the chip does not raise the vault switcher dialog",
    );
    assert.equal(chip.ariaExpanded, "false", "the chip says its dialog is already open");
    assert.equal(
      chip.title,
      "Switch vault",
      `the chip's title is ${JSON.stringify(chip.title)}`,
    );
    assert.ok(
      (chip.ariaLabel ?? "").includes(report.vaultName),
      `the chip's accessible name (${JSON.stringify(chip.ariaLabel)}) does not carry the vault's name`,
    );
    // Quiet neutral fill and the palette's mid ink: the chip is still a shape on
    // the mat — not the rail's own surface, not the old square strip tab — but
    // changing the vault is a rare errand, so it must not wear the accent the
    // page's real actions wear.
    assert.ok(
      alpha(chip.background) > 0.05 &&
        chip.background === expanded.theme.bgSubtle &&
        chip.background !== expanded.rail!.background &&
        chip.background !== expanded.theme.accent,
      `the chip's fill (${chip.background}) is not the quiet --bg-subtle (${expanded.theme.bgSubtle}) on the rail (${expanded.rail!.background})`,
    );
    assert.equal(
      chip.color,
      expanded.theme.muted,
      `the chip's ink (${chip.color}) is not the muted ink (${expanded.theme.muted}), not the accent (${expanded.theme.accent})`,
    );
    assert.notEqual(
      chip.radius,
      "0px",
      "the chip kept the old square strip tab's corners",
    );
    assert.equal(
      chip.radius,
      expanded.tokens.radiusSm,
      `the chip's radius (${chip.radius}) is not --radius-sm (${expanded.tokens.radiusSm})`,
    );
    assert.ok(
      chip.box.left >= expanded.rail!.box.left &&
        chip.box.right <= expanded.rail!.box.right,
      `the chip (${JSON.stringify(chip.box)}) leaves the rail (${JSON.stringify(expanded.rail!.box)})`,
    );
    assert.equal(
      chip.isLastControl,
      false,
      "the vault chip is still the rail's last control — the collapse toggle now closes the foot",
    );
    assert.equal(
      expanded.railToggle?.isLastControl,
      true,
      "a visible control follows the collapse toggle in the rail",
    );
    // The sidebar is one wide column: the chats section sits inside it, between
    // the wing's rows and the icons at the foot. The sheet abuts the column.
    assert.ok(expanded.chats, "the sidebar rendered no chats section");
    assert.equal(expanded.chats.inRail, true, "the chats section left the sidebar");
    assert.equal(
      expanded.chats.box.left >= (expanded.rail?.box.left ?? 0) &&
        expanded.chats.box.right <= (expanded.rail?.box.right ?? 0),
      true,
      `the chats section (${JSON.stringify(expanded.chats.box)}) is not inside the sidebar (${JSON.stringify(expanded.rail?.box)})`,
    );
    assert.equal(expanded.chats.title, "Chats", "the chats section has no heading");
    assert.equal(expanded.chats.newChat, true, "the chats section offers no New chat");
    assert.equal(
      expanded.chats.scrollRegion,
      "auto",
      "the chats list does not scroll inside the sidebar",
    );
    assert.ok(
      expanded.wingSection && expanded.bottomSection,
      "the sidebar did not render its top and bottom groups",
    );
    assert.equal(
      expanded.chats.box.top >= expanded.wingSection!.bottom - 1,
      true,
      `the chats section starts at ${expanded.chats.box.top}px, above the wing's rows (${expanded.wingSection!.bottom}px)`,
    );
    assert.equal(
      expanded.chats.box.bottom <= expanded.bottomSection!.top + 1,
      true,
      `the chats section ends at ${expanded.chats.box.bottom}px, below the foot's start (${expanded.bottomSection!.top}px)`,
    );
    assert.equal(
      expanded.main?.left,
      track,
      "the sheet is not flush to the sidebar's trailing edge",
    );
    assert.equal(
      expanded.main?.right,
      expanded.chat.box.left,
      "the sheet left a gap between itself and the dock",
    );
    assert.equal(
      expanded.main?.bottom,
      expanded.viewport.height,
      "the sheet stopped short of the window bottom",
    );
    // The chip can no longer be measured against the sheet's leading edge — it
    // lives at the foot of the rail. What replaces that claim is where the foot
    // sits: the rail's last band, under the chats section.
    assert.ok(expanded.foot && expanded.chats && expanded.rail, "the rail rendered no foot or chats section");
    assert.ok(
      expanded.foot!.box.top >= expanded.chats!.box.bottom - 1 &&
        expanded.foot!.box.bottom <= expanded.rail!.box.bottom + 1 &&
        expanded.foot!.box.left >= expanded.rail!.box.left &&
        expanded.foot!.box.right <= expanded.rail!.box.right,
      `the foot (${JSON.stringify(expanded.foot!.box)}) is not the rail's last band under the chats (${JSON.stringify(expanded.chats!.box)})`,
    );

    // The rail's box reaches over the titlebar row and paints the mat there, so
    // the sidebar runs to the window's top. Round 2 removed the strip's column
    // reservation (the chip that needed it is in the rail now), so the claim here
    // is the paint order alone: the titlebar carries no nav-column classes and the
    // rail still owns the window's top-left corner. The night ladder asserts the
    // strip's own step below the mat.
    assert.equal(
      expanded.header?.background,
      "rgba(0, 0, 0, 0)",
      `the rail's topband drew a fill of its own (${expanded.header?.background}) instead of showing the rail's mat`,
    );
    assert.equal(
      expanded.header?.box.top,
      0,
      `the rail's topband starts at ${expanded.header?.box.top}px, not the window's top`,
    );
    assert.ok(
      (expanded.header?.box.bottom ?? 0) > titlebarHeight,
      `the rail's topband ends at ${expanded.header?.box.bottom}px, not below the titlebar's ${titlebarHeight}px — its content needs the inset above it`,
    );
    assert.equal(
      (expanded.titlebarClass ?? "").includes("window-titlebar--nav-column") ||
        (expanded.titlebarClass ?? "").includes("window-titlebar--nav-collapsed"),
      false,
      `the titlebar still reserves the rail's column (${expanded.titlebarClass})`,
    );
    assert.notEqual(
      expanded.titlebarBackground,
      expanded.rail?.background,
      `the titlebar still wears the mat's ink (${expanded.titlebarBackground}) at night`,
    );
    assert.equal(
      sameColor(expanded.rail?.background, report.ladder.night.tokens.canvasBase),
      true,
      `the rail (${expanded.rail?.background}) is not painting --canvas-base (${report.ladder.night.tokens.canvasBase})`,
    );
    assert.equal(
      expanded.rail?.backdropFilter,
      "none",
      `the rail is still frosted (${expanded.rail?.backdropFilter})`,
    );
    // The native caption strip is painted by the OS in the same row: the provider
    // (and the harness's stand-in for its stored-preference repaint) must hand it
    // the titlebar's own fill, or the window controls sit on the old ink.
    const lastOverlay = report.overlay?.at(-1) ?? null;
    assert.ok(lastOverlay, "the provider never handed the native overlay a fill");
    assert.equal(
      computedHex(lastOverlay.color),
      expanded.titlebarBackground,
      `the native caption strip (${lastOverlay.color}) is not wearing the titlebar's fill (${expanded.titlebarBackground})`,
    );

    // The sheet's own chrome: square, and carrying the studio's one hairline —
    // its trailing edge, the seam with the dock.
    assert.ok(expanded.sheet, "the shell rendered no workspace sheet");
    // Square on all four corners: the sheet is a pane, not a card, and no corner
    // of it is notched out of the mat.
    for (const [corner, radius] of [
      ["top left", expanded.sheet.borderTopLeftRadius],
      ["top right", expanded.sheet.borderTopRightRadius],
      ["bottom right", expanded.sheet.borderBottomRightRadius],
      ["bottom left", expanded.sheet.borderBottomLeftRadius],
    ] as const) {
      assert.equal(
        radius,
        "0px",
        `the sheet grew a radius on its ${corner} corner (${radius})`,
      );
    }
    assert.ok(
      parseFloat(expanded.sheet.borderRightWidth) > 0 &&
        parseFloat(expanded.sheet.borderRightWidth) <= 1,
      `the sheet lost the seam with the dock (${expanded.sheet.borderRightWidth})`,
    );
    for (const [side, width] of [
      ["top", expanded.sheet.borderTopWidth],
      ["bottom", expanded.sheet.borderBottomWidth],
      ["left", expanded.sheet.borderLeftWidth],
    ] as const) {
      assert.equal(
        width,
        "0px",
        `the sheet grew a line on its ${side} edge (${width})`,
      );
    }
    assert.equal(
      expanded.sheet.box.top,
      titlebarHeight,
      `the sheet's top edge is not directly under the strip (${expanded.sheet.box.top}px vs ${titlebarHeight}px)`,
    );
    // The rail|sheet seam is one line, drawn by the rail's trailing edge; the
    // sheet's leading edge stays unpainted so the seam is not a two-pixel band.
    // The dock paints none of its own on any edge.
    assert.ok(
      parseFloat(expanded.rail.borderRightWidth) > 0 &&
        parseFloat(expanded.rail.borderRightWidth) <= 1 &&
        expanded.sheet.borderLeftWidth === "0px",
      `rail right ${expanded.rail.borderRightWidth}, sheet left ${expanded.sheet.borderLeftWidth}`,
    );
    assert.equal(
      expanded.chat.borderTopWidth === "0px" &&
        expanded.chat.borderRightWidth === "0px" &&
        expanded.chat.borderBottomWidth === "0px" &&
        expanded.chat.borderLeftWidth === "0px",
      true,
      `dock t/r/b/l ${expanded.chat.borderTopWidth}/${expanded.chat.borderRightWidth}/${expanded.chat.borderBottomWidth}/${expanded.chat.borderLeftWidth}`,
    );
    // The sheet's retired band. The page now starts at the strip's bottom edge,
    // and the dock's tab strip wears the band the header used to. It keeps that
    // 44px on its own: the rail's wing band moved down with the rail's taller
    // header, so the two chrome rows are no longer claimed to stay level across
    // the seam. Below the strip the thread's name row is a chip, not a second
    // band, and the strip's own bottom rule is the only line across that seam.
    assert.ok(expanded.chatStrip, "the dock rendered no tab strip band");
    assert.equal(
      expanded.chatStrip.box.top,
      titlebarHeight,
      `the dock tab strip starts at ${expanded.chatStrip.box.top}px, not the strip's bottom edge (${titlebarHeight}px)`,
    );
    assert.equal(
      expanded.chatStrip.box.bottom,
      titlebarHeight + topbarHeight,
      `the dock tab strip ends at ${expanded.chatStrip.box.bottom}px, not ${titlebarHeight + topbarHeight}px down`,
    );
    assert.ok(
      parseFloat(expanded.chatStrip.borderBottomWidth) > 0 &&
        parseFloat(expanded.chatStrip.borderBottomWidth) <= 1,
      `the dock tab strip lost its underline (${expanded.chatStrip.borderBottomWidth})`,
    );
    // The dock's name row is the chip now, not the old 44px band: the seam is
    // unchanged (header top == strip bottom), the row paints no hairline (the
    // strip's bottom rule is the only line), the row is a chip's height rather
    // than a band's, and the chip hangs flush off the strip inside it. The
    // failure this catches: the name row regressed to a full band, the old
    // underline came back, or the chip left the strip's bottom edge.
    assert.ok(expanded.chatHeader, "the dock rendered no name row");
    assert.equal(
      expanded.chatHeader.box.top,
      expanded.chatStrip.box.bottom,
      `the dock name row starts at ${expanded.chatHeader.box.top}px, not directly under the tab strip (${expanded.chatStrip.box.bottom}px)`,
    );
    assert.equal(
      expanded.chatHeader.borderBottomWidth,
      "0px",
      `the dock name row brought back a hairline (${expanded.chatHeader.borderBottomWidth}); ` +
        `the strip's bottom rule is the only line between the tabs and the transcript`,
    );
    assert.ok(
      expanded.chatHeader.box.height < topbarHeight,
      `the dock name row grew back to a ${expanded.chatHeader.box.height}px band (the old band was ${topbarHeight}px)`,
    );
    assert.ok(expanded.chatChip, "the thread rendered no name chip");
    assert.ok(
      expanded.chatHeader.box.height >= expanded.chatChip!.box.height,
      `the name row (${expanded.chatHeader.box.height}px) is shorter than its chip (${expanded.chatChip!.box.height}px)`,
    );
    assert.ok(
      Math.abs(expanded.chatChip!.box.top - expanded.chatStrip.box.bottom) <= 1,
      `the chip's top edge is ${expanded.chatChip!.box.top}px, not flush with the strip's bottom edge (${expanded.chatStrip.box.bottom}px)`,
    );
    assert.ok(
      expanded.chatChip!.display === "inline-flex" || expanded.chatChip!.display === "flex",
      `the name chip is a ${expanded.chatChip!.display} box, not an inline/flex box sized to its text`,
    );
    // The name is plain text now: no box, no outline, and the quiet ink rather
    // than the transcript's bright foreground. The row it hangs in is the only
    // box, and the strip's bottom rule is the only line.
    assert.equal(
      expanded.chatChip!.tagName,
      "button",
      `the name is a ${expanded.chatChip!.tagName}, not the button the whole name is`,
    );
    for (const [side, width] of [
      ["top", expanded.chatChip!.borderTopWidth],
      ["right", expanded.chatChip!.borderRightWidth],
      ["bottom", expanded.chatChip!.borderBottomWidth],
      ["left", expanded.chatChip!.borderLeftWidth],
    ] as const) {
      assert.equal(
        parseFloat(width),
        0,
        `the name's ${side} border came back (${width}); the name carries no outline`,
      );
    }
    assert.equal(
      expanded.chatChip!.color,
      expanded.chatChip!.mutedColor,
      `the name wears ${expanded.chatChip!.color}, not the dock's neutral gray (${expanded.chatChip!.mutedColor})`,
    );
    assert.ok(
      Math.abs(expanded.chatHeader.box.width - expanded.chat.box.width) <= 1,
      `the name row is ${expanded.chatHeader.box.width}px wide in a ${expanded.chat.box.width}px dock`,
    );
    assert.ok(
      expanded.chatChip!.box.left >= expanded.chatHeader.box.left - 1 &&
        expanded.chatChip!.box.right <= expanded.chatHeader.box.right + 1 &&
        expanded.chatChip!.box.top >= expanded.chatHeader.box.top - 1 &&
        expanded.chatChip!.box.bottom <= expanded.chatHeader.box.bottom + 1,
      `the chip (${JSON.stringify(expanded.chatChip!.box)}) is not inside the name row (${JSON.stringify(expanded.chatHeader.box)})`,
    );

    // The domain tab raised into the window strip. The sheet's `.top-bar` is gone
    // from the DOM, the page begins where the strip ends (44px higher than it did),
    // and the strip's first child is the page-ink lens holding the real switcher:
    // no-drag, flush top and bottom, centred on the strip between the rail and
    // the trailing controls.
    assert.equal(expanded.legacyTopBar, false, "a .top-bar is still in the tree");
    assert.ok(expanded.mainFirstChild, "the sheet rendered no first child");
    assert.match(
      expanded.mainFirstChild!.className,
      /shell__content/,
      `the sheet's first child is not the page column (${JSON.stringify(expanded.mainFirstChild)})`,
    );
    assert.ok(expanded.titlebar, "the shell rendered no .window-titlebar");
    assert.ok(expanded.shellContent, "the shell rendered no page column");
    assert.equal(
      expanded.shellContent!.top,
      expanded.titlebar!.bottom,
      `the page starts at ${expanded.shellContent!.top}px, not at the strip's bottom edge (${expanded.titlebar!.bottom}px)`,
    );
    assert.equal(
      expanded.shellContent!.top,
      titlebarHeight,
      `the page still starts ${expanded.shellContent!.top - titlebarHeight}px below the strip; the retired band used to put it ${topbarHeight}px further down`,
    );
    assert.equal(
      expanded.titlebarNavCollapsed,
      null,
      `the wide strip reports data-nav-collapsed=${JSON.stringify(expanded.titlebarNavCollapsed)}`,
    );
    assert.ok(expanded.lens, "the strip rendered no .window-titlebar__lens");
    const lens = expanded.lens!;
    assert.equal(lens.inTitlebar, true, "the lens is not inside the strip");
    assert.equal(lens.firstChild, true, "the lens is not the strip's first child");
    assert.equal(
      lens.box.top,
      expanded.titlebar!.top,
      `the lens starts at ${lens.box.top}px, not at the strip's top (${expanded.titlebar!.top}px)`,
    );
    assert.equal(
      lens.box.height,
      titlebarHeight,
      `the lens is ${lens.box.height}px high, not the strip's ${titlebarHeight}px`,
    );
    assert.equal(
      lens.box.bottom,
      expanded.shellContent!.top,
      `the lens ends at ${lens.box.bottom}px, not at the page's top edge (${expanded.shellContent!.top}px)`,
    );
    // The tab balances between the rail and the controls: the strip is five
    // tracks, so the two gaps are equal shares of what the rail, the tab and the
    // cluster leave. Equal *tracks* would not do — the rail is 256px and the
    // cluster 132px, so a window-centred tab leaves a smaller gap on the rail's
    // side.
    assert.ok(
      lens.fromRail !== null &&
        lens.toTrailing !== null &&
        Math.abs(lens.fromRail - lens.toTrailing) <= 1,
      `the lens's rail gap ${lens.fromRail}px and trailing gap ${lens.toTrailing}px are not equal`,
    );
    // Centred, not merely overlapping: the tab keeps positive slack to the rail
    // beside it and to the trailing controls it must not bury.
    assert.ok(
      lens.fromRail !== null && lens.fromRail > 0,
      `the lens runs into the rail (gap ${lens.fromRail}px)`,
    );
    assert.ok(
      lens.toTrailing !== null && lens.toTrailing > 0,
      `the lens runs into the trailing controls (gap ${lens.toTrailing}px)`,
    );
    assert.ok(
      lens.box.left >= expanded.rail!.box.right,
      `the lens starts at ${lens.box.left}px, left of the rail's ${expanded.rail!.box.right}px edge`,
    );
    assert.ok(
      expanded.trailing,
      "the strip rendered no trailing cluster to measure the tab against",
    );
    assert.ok(
      lens.box.right <= expanded.trailing!.left,
      `the lens ends at ${lens.box.right}px, past the trailing cluster's ${expanded.trailing!.left}px edge`,
    );
    // In the switcher state the control's own fill is the pill: the page-ink tab
    // and its flares retire, so the lens box itself paints nothing and is square.
    assert.equal(
      lens.background,
      "rgba(0, 0, 0, 0)",
      `the lens still paints a page-ink frame (${lens.background})`,
    );
    assert.equal(
      lens.appRegion,
      "no-drag",
      `the lens is ${lens.appRegion}; a click in the tab would start a window drag`,
    );
    assert.equal(
      lens.before?.display,
      "none",
      `the leading flare still paints in the switcher state (${lens.before?.display})`,
    );
    assert.equal(
      lens.after?.display,
      "none",
      `the trailing flare still paints in the switcher state (${lens.after?.display})`,
    );
    for (const corner of [
      ["top-left", lens.borderTopLeftRadius],
      ["top-right", lens.borderTopRightRadius],
      ["bottom-left", lens.borderBottomLeftRadius],
      ["bottom-right", lens.borderBottomRightRadius],
    ] as const) {
      assert.equal(
        corner[1],
        "0px",
        `the switcher-state lens's ${corner[0]} corner is ${corner[1]}, not square`,
      );
    }
    // The pill's own fill carries the shape: square top line flush with the strip,
    // bottom corners rounded at 8px so it sits on the page edge.
    assert.equal(
      expanded.lensTabs?.borderTopLeftRadius,
      "0px",
      `the switcher pill's top-left corner is ${expanded.lensTabs?.borderTopLeftRadius}`,
    );
    assert.equal(
      expanded.lensTabs?.borderTopRightRadius,
      "0px",
      `the switcher pill's top-right corner is ${expanded.lensTabs?.borderTopRightRadius}`,
    );
    assert.equal(
      expanded.lensTabs?.borderBottomLeftRadius,
      "8px",
      `the switcher pill's bottom-left corner is ${expanded.lensTabs?.borderBottomLeftRadius}, not 8px`,
    );
    assert.equal(
      expanded.lensTabs?.borderBottomRightRadius,
      "8px",
      `the switcher pill's bottom-right corner is ${expanded.lensTabs?.borderBottomRightRadius}, not 8px`,
    );
    const lensSwitcher = expanded.domainLens;
    assert.ok(lensSwitcher, "the lens rendered no domain switcher");
    assert.equal(
      lensSwitcher!.inLens,
      true,
      "the domain switcher is not inside the lens",
    );
    assert.ok(
      lensSwitcher!.box.top >= lens.box.top &&
        lensSwitcher!.box.bottom <= lens.box.bottom,
      `the switcher (${JSON.stringify(lensSwitcher!.box)}) leaves the lens (${JSON.stringify(lens.box)})`,
    );
    assert.ok(
      lensSwitcher!.height > 0 && lensSwitcher!.height <= titlebarHeight,
      `the switcher is ${lensSwitcher!.height}px high, over the ${titlebarHeight}px strip`,
    );
    assert.deepEqual(
      lensSwitcher!.labels,
      centredLensLabels(report.domains),
      `the lens offers ${JSON.stringify(lensSwitcher!.labels)}, not LIFE centred between the vault's areas ${JSON.stringify(report.domains)}`,
    );
    assert.equal(
      lensSwitcher!.optionCount,
      report.domains.length + 1,
      `the lens exposes ${lensSwitcher!.optionCount} options, not Life plus the vault's ${report.domains.length} areas`,
    );
    // The lens's own segmented control: no outer frame inside the page-ink tab,
    // with the fill and the active tab's line still carrying it.
    assert.ok(
      expanded.lensTabs,
      "the rig did not measure the lens's segmented control",
    );
    const lensTabs = expanded.lensTabs!;
    assert.equal(
      [
        lensTabs.borderTopWidth,
        lensTabs.borderRightWidth,
        lensTabs.borderBottomWidth,
        lensTabs.borderLeftWidth,
      ].join("/"),
      "0px/0px/0px/0px",
      "the lens's control still wears the shared .ui-segmented outer frame",
    );
    assert.ok(
      alphaOf(lensTabs.background) > 0.05,
      `the lens's control lost its fill too, so it vanishes into the tab (${lensTabs.background})`,
    );
    assert.equal(
      lensTabs.optionCount,
      report.domains.length + 1,
      `the lens's control renders ${lensTabs.optionCount} options, expected Life plus the vault's ${report.domains.length} areas`,
    );
    assert.notEqual(
      lensTabs.activeBorderWidth,
      "0px",
      "the lens's active tab lost the line that marks it as the current one",
    );
    assert.ok(
      alphaOf(lensTabs.activeBackground) > 0.05,
      `the lens's active tab lost its fill (${lensTabs.activeBackground})`,
    );

    // The first-run band: the switcher is hidden below two unlocked areas, so the
    // same tab carries one inert word instead of a control. The driver opens the
    // same harness with `?areas=none` (0 unlocked) and `?areas=one` (1 unlocked);
    // both must render the quiet label, centred, in the strip's height, with no
    // segmented control — the rule is "hidden below two", not "hidden when empty".
    const quietModes = [
      { mode: "none", unlocked: 0, state: report.quiet?.none },
      { mode: "one", unlocked: 1, state: report.quiet?.one },
    ];
    for (const { mode, unlocked, state } of quietModes) {
      const label = `${mode} (${unlocked} unlocked area${unlocked === 1 ? "" : "s"})`;
      assert.ok(state, `the rig did not record the quiet lens at ${label}`);
      const quiet = state!.quietLens;
      assert.ok(quiet, `the lens rendered no quiet Life label at ${label}`);
      assert.equal(quiet!.inLens, true, `the quiet label is not inside the lens at ${label}`);
      assert.equal(
        quiet!.text,
        "LIFE",
        `the quiet label reads ${JSON.stringify(quiet!.text)}, not "LIFE" at ${label}`,
      );
      assert.equal(state!.lensHasTabs, false, `a segmented control rendered at ${label}`);
      assert.equal(state!.lensTabs, null, `the rig measured a segmented control at ${label}`);
      assert.equal(state!.domainLens?.optionCount ?? 0, 0, `the quiet lens offered options at ${label}`);
      assert.ok(
        Math.abs(quiet!.offsetFromLensCentreX) <= 2,
        `the quiet label is ${quiet!.offsetFromLensCentreX}px off the lens's centre line at ${label}`,
      );
      assert.ok(
        quiet!.height > 0 && quiet!.height <= report.tokens.titlebarHeight,
        `the quiet label is ${quiet!.height}px high in a ${report.tokens.titlebarHeight}px strip at ${label}`,
      );
      assert.ok(
        quiet!.gapAbove >= 0 && quiet!.gapBelow >= 0,
        `the quiet label leaves its tab's band: ${quiet!.gapAbove}px above, ${quiet!.gapBelow}px below at ${label}`,
      );
      assert.ok(
        (state!.lens?.fromRail ?? 0) > 0 && (state!.lens?.toTrailing ?? 0) > 0,
        `the quiet lens is not the strip's centred tab: ${JSON.stringify(
          state!.lens && {
            fromRail: state!.lens.fromRail,
            toTrailing: state!.lens.toTrailing,
          },
        )} at ${label}`,
      );
    }

    // The switcher is live where it now sits: clicking Define in the rail turns
    // the rows under it into the Define pages, and Home brings the Home pages
    // back. Read off the shipping rail, so a switcher that renders but does not
    // navigate cannot pass.
    const { wingSwitch } = report;
    assert.ok(
      wingSwitch?.defined && wingSwitch?.home,
      "the rig did not record the rail switcher's trip",
    );
    assert.equal(
      wingSwitch.defined.wingSwitcher?.active,
      "Define",
      `after clicking Define the active wing tab reads ${JSON.stringify(wingSwitch.defined.wingSwitcher?.active)}`,
    );
    assert.deepEqual(
      wingSwitch.defined.wingRows.map((row) => row.label),
      ["Dream", "Vision", "Ideal State"],
      "the Define wing's rows did not replace the Home wing's under the switcher",
    );
    assert.equal(
      wingSwitch.home.wingSwitcher?.active,
      "Home",
      `after clicking Home the active wing tab reads ${JSON.stringify(wingSwitch.home.wingSwitcher?.active)}`,
    );
    assert.deepEqual(
      wingSwitch.home.wingRows.map((row) => row.label),
      ["Dashboard", "Databases", "Pages", "Documents", "Agents", "Library", "Skills"],
      "the Home wing's rows did not come back",
    );

    // Collapsed: the rail narrows to the icon column IN PLACE and keeps its one
    // toggle. The reported bug — a second toggle in the titlebar over the vault
    // chip — is a negative claim now: that element must not exist in either state.
    assert.ok(
      collapsed.rail !== null && collapsed.railDisplay !== "none",
      `collapsing left the rail off the layout (rail ${collapsed.rail ? `display:${collapsed.railDisplay}` : "missing"})`,
    );
    assert.equal(
      collapsed.rail!.box.width,
      collapsedTrack,
      `the thin rail is ${collapsed.rail!.box.width}px, not the ${collapsedTrack}px icon column`,
    );
    assert.equal(
      collapsed.shellNavCollapsed,
      true,
      "the shell did not take the nav-collapsed arrangement",
    );
    assert.equal(
      collapsed.shell?.gridColumns[0],
      collapsedTrack,
      `the shell's first track is ${collapsed.shell?.gridColumns[0]}px, not the ${collapsedTrack}px icon column`,
    );
    // Same pane, same three window edges, same single trailing hairline: the
    // collapse changes the column's width and nothing about the panel's shape.
    assert.equal(collapsed.rail!.box.left, 0, "the thin rail kept a left inset");
    assert.equal(collapsed.rail!.box.top, 0, "the thin rail kept a top inset");
    assert.equal(
      collapsed.rail!.box.bottom,
      expanded.viewport.height,
      "the thin rail stopped short of the window bottom",
    );
    assert.equal(
      collapsed.rail!.borderRadius,
      "0px",
      "the thin rail kept a rounded corner",
    );
    assert.ok(
      parseFloat(collapsed.rail!.borderRightWidth) > 0 &&
        parseFloat(collapsed.rail!.borderRightWidth) <= 1 &&
        collapsed.rail!.borderLeftWidth === "0px" &&
        collapsed.rail!.borderTopWidth === "0px" &&
        collapsed.rail!.borderBottomWidth === "0px",
      `the thin rail's borders t/r/b/l are ${collapsed.rail!.borderTopWidth}/${collapsed.rail!.borderRightWidth}/${collapsed.rail!.borderBottomWidth}/${collapsed.rail!.borderLeftWidth}`,
    );
    // The way back belongs at the top of the thin column: the square collapse
    // control moves into the header and centres as the pure Q emblem, while the
    // lockup's button leaves with the wordmark.
    assert.equal(
      collapsed.header?.controls.length,
      1,
      `the thin rail's topband holds ${collapsed.header?.controls.length} controls, expected the expand control`,
    );
    assert.equal(
      collapsed.brandToggle?.display,
      "none",
      `the thin rail still shows the lockup's button (${JSON.stringify(collapsed.brandToggle?.display)})`,
    );
    assert.equal(
      collapsed.railToggle?.label,
      "Expand sidebar",
      `the thin rail's toggle is not the expand control (${JSON.stringify(collapsed.railToggle?.label)})`,
    );
    assert.equal(
      collapsed.railToggle?.ariaExpanded,
      "false",
      `the rail's toggle reports aria-expanded=${JSON.stringify(collapsed.railToggle?.ariaExpanded)} while the rail is thin`,
    );
    assert.equal(
      collapsed.railToggle?.ariaControls,
      "nav-rail",
      "the thin rail's toggle does not name the rail it controls",
    );
    assert.equal(
      collapsed.railToggle?.icon ?? "",
      "",
      `the thin rail's toggle still draws a Lucide glyph (${JSON.stringify(collapsed.railToggle?.icon)})`,
    );
    assert.equal(
      collapsed.railToggle?.hasEmblem,
      true,
      "the thin rail's toggle does not wear the studio's pure emblem",
    );
    assert.ok(
      Math.abs(
        ((collapsed.railToggle?.box.left ?? 0) +
          (collapsed.railToggle?.box.right ?? 0)) /
          2 -
          (collapsed.rail!.box.left + collapsed.rail!.box.right) / 2,
      ) <= 1,
      `the toggle (${JSON.stringify(collapsed.railToggle?.box)}) is not centred in the ${collapsedTrack}px rail (${JSON.stringify(collapsed.rail!.box)})`,
    );
    assert.equal(
      collapsed.titlebarToggle,
      null,
      `a titlebar toggle re-appeared when the rail narrowed (${JSON.stringify(collapsed.titlebarToggle)})`,
    );
    // The lens balances between the rail and the controls, so thinning the rail
    // hands half of the freed icon column to each gap and moves the tab left. It
    // must not stay pinned to a window centre line.
    assert.equal(
      collapsed.titlebarNavCollapsed,
      "true",
      `the collapsed strip does not report data-nav-collapsed (${JSON.stringify(collapsed.titlebarNavCollapsed)})`,
    );
    assert.ok(collapsed.lens, "the thin strip rendered no domain lens");
    assert.ok(
      collapsed.lens!.fromRail !== null &&
        collapsed.lens!.toTrailing !== null &&
        Math.abs(collapsed.lens!.fromRail - collapsed.lens!.toTrailing) <= 1,
      `the thin-rail gaps are ${collapsed.lens!.fromRail}px / ${collapsed.lens!.toTrailing}px, not equal`,
    );
    assert.ok(
      collapsed.lens!.box.left < lens.box.left - 1,
      `the lens stayed at ${lens.box.left}px -> ${collapsed.lens!.box.left}px when the rail narrowed; it must follow the freed room`,
    );
    assert.ok(
      collapsed.lens!.fromRail !== null && collapsed.lens!.fromRail > 0,
      `the collapsed lens runs into the thin rail (gap ${collapsed.lens!.fromRail}px)`,
    );
    assert.ok(
      collapsed.lens!.toTrailing !== null && collapsed.lens!.toTrailing > 0,
      `the collapsed lens runs into the trailing controls (gap ${collapsed.lens!.toTrailing}px)`,
    );
    assert.equal(
      collapsed.lens!.box.top,
      0,
      `the collapsed lens starts at ${collapsed.lens!.box.top}px, not the strip's top`,
    );
    assert.equal(
      collapsed.lens!.box.bottom,
      collapsed.shellContent!.top,
      `the collapsed lens ends at ${collapsed.lens!.box.bottom}px, not at the page's top edge (${collapsed.shellContent!.top}px)`,
    );
    assert.equal(
      collapsed.lens!.background,
      "rgba(0, 0, 0, 0)",
      `the collapsed lens still paints a page-ink frame (${collapsed.lens!.background})`,
    );
    // The chip travels with the rail: thin, it stacks under the Log's icon and
    // reduces to the vault's initials. It is still the same button — the full
    // vault name stays in its accessible name, so nothing is lost but paint.
    assert.equal(
      collapsed.titlebarVault,
      null,
      `a .window-titlebar__vault appeared when the rail narrowed (${JSON.stringify(collapsed.titlebarVault)})`,
    );
    assert.equal(
      collapsed.leadingText,
      "",
      `the strip carries text once the rail is thin: "${collapsed.leadingText}"`,
    );
    assert.ok(
      collapsed.foot && collapsed.vaultChip && collapsed.rail,
      "the thin rail lost its foot or its vault chip",
    );
    assert.equal(
      collapsed.foot!.display,
      "flex",
      `the thin foot is not flex (${collapsed.foot!.display})`,
    );
    assert.equal(
      collapsed.foot!.flexDirection,
      "column",
      `the thin foot is ${collapsed.foot!.flexDirection}, not a column`,
    );
    assert.ok(collapsed.foot!.logRow, "the thin foot lost the Log row");
    assert.equal(
      collapsed.foot!.children.length,
      1,
      `the thin foot carries ${collapsed.foot!.children.length} children, expected the one foot row`,
    );
    assert.equal(
      collapsed.foot!.footRowDirection,
      "column",
      `the thin foot row is ${collapsed.foot!.footRowDirection}, not stacked`,
    );
    assert.ok(
      collapsed.foot!.logRow!.bottom <= collapsed.vaultChip!.box.top + 1,
      `the Log row (${JSON.stringify(collapsed.foot!.logRow)}) is not above the chip (${JSON.stringify(collapsed.vaultChip!.box)})`,
    );
    // The way back is not in the foot at this width: the square control left it,
    // and the foot has no caption row to hide. The build number's header slot is
    // hidden with the words, so its badge paints no box.
    assert.equal(
      collapsed.foot!.collapse,
      null,
      `an expand control is still in the thin foot (${JSON.stringify(collapsed.foot!.collapse)})`,
    );
    assert.equal(
      collapsed.foot!.meta,
      null,
      `the thin rail still renders the retired caption row (${JSON.stringify(collapsed.foot!.meta)})`,
    );
    assert.equal(
      collapsed.header!.version?.display,
      "none",
      `the thin rail still shows the version slot (display: ${JSON.stringify(collapsed.header!.version?.display)})`,
    );
    assert.ok(
      Boolean(collapsed.header!.version?.badge) &&
        collapsed.header!.version!.badge!.box.width === 0 &&
        collapsed.header!.version!.badge!.box.height === 0,
      `the thin rail still paints its build number: ${JSON.stringify(collapsed.header!.version?.badge?.box)}`,
    );
    // ... and it leads the column from the topband instead, above the wing tabs.
    assert.ok(
      Boolean(collapsed.header && collapsed.railToggle && collapsed.wingsBand) &&
        collapsed.railToggle!.box.top >= collapsed.header!.box.top &&
        collapsed.railToggle!.box.bottom <= collapsed.header!.box.bottom + 1 &&
        collapsed.wingsBand!.box.top >= collapsed.header!.box.bottom - 1,
      `the expand control (${JSON.stringify(collapsed.railToggle?.box)}) is not in the topband (${JSON.stringify(collapsed.header?.box)}) above the band (${JSON.stringify(collapsed.wingsBand?.box)})`,
    );
    // A small square mark in the icon column, not the wide row's half-width chip.
    assert.ok(
      collapsed.vaultChip!.box.width > 0 &&
        collapsed.vaultChip!.box.height > 0 &&
        Math.abs(
          collapsed.vaultChip!.box.width - collapsed.vaultChip!.box.height,
        ) <= 1 &&
        collapsed.vaultChip!.box.width >= 24 &&
        collapsed.vaultChip!.box.width <= 32,
      `the thin chip is ${collapsed.vaultChip!.box.width}x${collapsed.vaultChip!.box.height}px, not the ~28px mark`,
    );
    assert.ok(
      collapsed.vaultChip!.box.left >= collapsed.rail!.box.left &&
        collapsed.vaultChip!.box.right <= collapsed.rail!.box.right,
      `the thin chip (${JSON.stringify(collapsed.vaultChip!.box)}) leaves the rail (${JSON.stringify(collapsed.rail!.box)})`,
    );
    assert.equal(
      collapsed.vaultChip!.initials?.text,
      "HV",
      `the thin chip shows ${JSON.stringify(collapsed.vaultChip!.initials?.text)} instead of the vault's initials "HV"`,
    );
    assert.notEqual(
      collapsed.vaultChip!.initials?.display,
      "none",
      "the thin chip hid the initials",
    );
    assert.equal(
      collapsed.vaultChip!.name?.display,
      "none",
      "the thin chip still draws the full vault name",
    );
    assert.equal(
      collapsed.vaultChip!.chevronDisplay,
      "none",
      "the thin chip still draws its chevron",
    );
    assert.equal(
      collapsed.vaultChip!.tag,
      "button",
      `the thin chip is a ${collapsed.vaultChip!.tag}, not a button`,
    );
    assert.equal(
      collapsed.vaultChip!.haspopup,
      "dialog",
      "the thin chip does not raise the vault switcher dialog",
    );
    assert.equal(
      collapsed.vaultChip!.ariaExpanded,
      "false",
      "the thin chip says its dialog is already open",
    );
    assert.equal(
      collapsed.vaultChip!.title,
      "Switch vault",
      `the thin chip's title is ${JSON.stringify(collapsed.vaultChip!.title)}`,
    );
    assert.ok(
      (collapsed.vaultChip!.ariaLabel ?? "").includes(report.vaultName),
      `the thin chip's accessible name (${JSON.stringify(collapsed.vaultChip!.ariaLabel)}) lost the vault's name`,
    );
    assert.ok(
      alpha(collapsed.vaultChip!.background) > 0.05 &&
        collapsed.vaultChip!.background === collapsed.theme.bgSubtle &&
        collapsed.vaultChip!.background !== collapsed.rail!.background,
      `the thin chip's fill (${collapsed.vaultChip!.background}) is not the quiet --bg-subtle (${collapsed.theme.bgSubtle}) on the rail (${collapsed.rail!.background})`,
    );
    assert.notEqual(
      collapsed.vaultChip!.radius,
      "0px",
      "the thin chip kept the old square strip tab's corners",
    );
    assert.equal(
      collapsed.vaultChip!.isLastControl,
      true,
      "the vault chip is not the thin rail's last control any more",
    );
    assert.equal(
      collapsed.railToggle?.isLastControl,
      false,
      "the expand control is still counted as the thin rail's last control",
    );
    assert.equal(
      collapsed.railToggle?.hasEmblem,
      true,
      "the thin rail's expand control does not wear the studio's pure emblem",
    );
    assert.equal(
      collapsed.main?.left,
      collapsedTrack,
      `the sheet starts at ${collapsed.main?.left}px, not the thin rail's ${collapsedTrack}px`,
    );
    assert.equal(
      collapsed.corner?.insideRail,
      true,
      "the window's top-left corner is not painted by the thin rail",
    );
    assert.equal(
      report.reclaimedPx,
      track - collapsedTrack,
      `unexpected reclaimed width ${report.reclaimedPx}px, expected the rail's own difference ${track - collapsedTrack}px`,
    );
    assert.equal(
      collapsed.chat.box.left - (collapsed.main?.right ?? 0),
      0,
      "collapsing the rail opened a gap between the sheet and the dock",
    );

    // The thin rail keeps its first level of navigation: the five-wing switcher
    // turns vertical in the icon column rather than disappearing. The labelled
    // chats section and the row labels still leave, and the page rows stay.
    assert.notEqual(
      collapsed.wingsBand,
      null,
      "the thin rail lost its wing switcher's band",
    );
    assert.notEqual(
      collapsed.wingsBand!.display,
      "none",
      `the thin rail hid the wing switcher's band (${collapsed.wingsBand!.display})`,
    );
    assert.ok(
      collapsed.wingSwitcher,
      "the thin rail rendered no wing switcher",
    );
    assert.equal(
      collapsed.wingSwitcher!.flexDirection,
      "column",
      `the thin wing switcher is ${collapsed.wingSwitcher!.flexDirection}, not vertical`,
    );
    assert.equal(
      collapsed.wingSwitcher!.optionCount,
      5,
      `the thin wing switcher rendered ${collapsed.wingSwitcher!.optionCount} options`,
    );
    assert.deepEqual(
      collapsed.wingSwitcher!.labels,
      ["Home", "Define", "Plan", "Act", "Review"],
      "the thin wing switcher is not the five wings in order",
    );
    // All five in ONE column, inside the rail: same left/right edge, strictly
    // increasing tops, every box on screen. A control merely set to
    // `flex-direction: column` with no vertical room would fail the last part.
    const stacked = collapsed.wingSwitcher!.options;
    assert.equal(
      stacked.length,
      5,
      `the thin wing switcher exposed ${stacked.length} option boxes`,
    );
    for (const [index, option] of stacked.entries()) {
      assert.ok(
        option.box.width > 0 && option.box.height > 0,
        `the thin wing switcher's "${option.label}" option has no box`,
      );
      assert.ok(
        option.box.left >= collapsed.rail!.box.left &&
          option.box.right <= collapsed.rail!.box.right,
        `the wing option "${option.label}" (${JSON.stringify(option.box)}) leaves the rail`,
      );
      assert.ok(
        Math.abs(option.box.left - stacked[0].box.left) <= 1 &&
          Math.abs(option.box.right - stacked[0].box.right) <= 1,
        `the wing option "${option.label}" is not in the same column as the first`,
      );
      if (index > 0) {
        assert.ok(
          option.box.top >= stacked[index - 1].box.bottom,
          `the wing options "${stacked[index - 1].label}" and "${option.label}" overlap vertically`,
        );
      }
    }
    assert.equal(
      collapsed.wingSwitcher!.active,
      "Home",
      `the thin wing switcher marks ${JSON.stringify(collapsed.wingSwitcher!.active)} as active`,
    );
    assert.equal(
      stacked.filter((option) => option.active).length,
      1,
      "the thin wing switcher marks more than one wing as active",
    );
    // Square in the thin layout too, and still centred: the icon column's own
    // padding is the thin, equal margin on either side of the block.
    assert.equal(
      collapsed.wingSwitcher!.borderRadius,
      "0px",
      `the thin wing switcher kept a rounded frame (${collapsed.wingSwitcher!.borderRadius})`,
    );
    for (const option of stacked) {
      assert.equal(
        option.borderRadius,
        "0px",
        `the thin wing switcher's "${option.label}" tab kept a rounded corner (${option.borderRadius})`,
      );
    }
    assert.ok(
      Math.abs(
        collapsed.wingSwitcher!.box.left -
          collapsed.rail!.box.left -
          (collapsed.rail!.box.right - collapsed.wingSwitcher!.box.right),
      ) <= 1 &&
        collapsed.wingSwitcher!.box.left - collapsed.rail!.box.left >= 3 &&
        collapsed.rail!.box.right - collapsed.wingSwitcher!.box.right >= 3 &&
        collapsed.wingSwitcher!.box.left === collapsed.wingsBand!.box.left &&
        collapsed.wingSwitcher!.box.right === collapsed.wingsBand!.box.right,
      `the thin switcher (${JSON.stringify(collapsed.wingSwitcher!.box)}) is not the band's centred block in the rail (${JSON.stringify(collapsed.rail!.box)}), band ${JSON.stringify(collapsed.wingsBand!.box)}`,
    );
    // In 56px the words are the tight dimension: every tab must keep enough
    // padding for its rule to sit clear of its label, and no label may overflow.
    for (const option of stacked) {
      assert.ok(
        option.padding.top >= 5 &&
          option.padding.bottom >= 5 &&
          option.padding.left >= 1 &&
          option.padding.right >= 1,
        `the thin wing switcher's "${option.label}" tab has tight padding (${JSON.stringify(option.padding)})`,
      );
      assert.ok(
        option.scrollWidth <= option.clientWidth,
        `the thin wing switcher's "${option.label}" word overflows its ${option.clientWidth}px tab (${option.scrollWidth}px)`,
      );
    }
    // The band sits under the rail's header, and the active wing's page icons
    // begin underneath it.
    assert.ok(collapsed.firstLink, "the thin rail rendered no page rows");
    assert.ok(
      collapsed.wingsBand!.box.top >= (collapsed.header?.box.bottom ?? 0) - 1,
      `the thin band (${JSON.stringify(collapsed.wingsBand!.box)}) starts above the header's bottom (${collapsed.header?.box.bottom}px)`,
    );
    assert.ok(
      collapsed.firstLink!.top >= collapsed.wingsBand!.box.bottom - 1,
      `the thin rail's first page row (${collapsed.firstLink!.top}px) starts above the wing switcher's band (${collapsed.wingsBand!.box.bottom}px)`,
    );
    assert.equal(
      collapsed.chats?.display,
      "none",
      `the thin rail still shows the chats section (${collapsed.chats?.display})`,
    );
    assert.equal(
      collapsed.chatsDivider?.display,
      "none",
      `the thin rail still shows the divider above the chats section (${collapsed.chatsDivider?.display})`,
    );
    assert.equal(
      collapsed.railLabels.display,
      "none",
      `the thin rail still shows its row labels (${collapsed.railLabels.count} labels, display ${JSON.stringify(collapsed.railLabels.display)})`,
    );
    assert.ok(collapsed.railRows.length > 0, "the thin rail has no nav rows");
    assert.equal(
      collapsed.railRows.length,
      expanded.railRows.length,
      `the thin rail kept ${collapsed.railRows.length} of the wide rail's ${expanded.railRows.length} rows`,
    );
    for (const row of collapsed.railRows) {
      assert.notEqual(
        row.icon,
        null,
        `the thin rail's row "${row.ariaLabel}" lost its icon`,
      );
      assert.equal(
        row.labelDisplay,
        "none",
        `the row "${row.ariaLabel}" still draws its label`,
      );
      assert.ok(row.title, `the thin rail's row "${row.label}" lost its title`);
      assert.ok(
        row.ariaLabel,
        `the thin rail's row "${row.label}" lost its accessible name`,
      );
      assert.ok(row.iconBox, `the thin rail's row "${row.ariaLabel}" has no icon`);
      assert.ok(
        Math.abs(
          (row.iconBox!.left + row.iconBox!.right) / 2 -
            (collapsed.rail!.box.left + collapsed.rail!.box.right) / 2,
        ) <= 1,
        `the row "${row.ariaLabel}" does not centre its icon in the ${collapsedTrack}px column`,
      );
    }

    // Round trip: same rail box, same offsets, from the rail's own toggle — the
    // way back is where the way in was.
    assert.deepEqual(
      restored.rail?.box,
      expanded.rail?.box,
      "reopening did not restore the rail box",
    );
    assert.equal(
      restored.main?.left,
      expanded.main?.left,
      "reopening did not restore the sheet offset",
    );
    // The strip's state signal and the lens's offset come back with the rail: the
    // tab travels with the chrome in both directions.
    assert.equal(
      restored.titlebarNavCollapsed,
      null,
      `reopening left data-nav-collapsed=${JSON.stringify(restored.titlebarNavCollapsed)} on the strip`,
    );
    assert.deepEqual(
      restored.lens?.box,
      expanded.lens?.box,
      "reopening did not restore the lens's wide offset",
    );
    assert.deepEqual(
      restored.vaultChip?.box,
      expanded.vaultChip?.box,
      "reopening did not restore the chip's box in the rail's foot",
    );
    assert.equal(
      restored.foot?.flexDirection,
      "column",
      `reopening left the foot in ${restored.foot?.flexDirection} instead of its one-row column`,
    );
    assert.equal(
      restored.foot?.children.length,
      1,
      `reopening left the foot with ${restored.foot?.children.length} children, expected the one foot row`,
    );
    assert.equal(
      restored.foot?.meta,
      null,
      `reopening brought the retired caption row back (${JSON.stringify(restored.foot?.meta)})`,
    );
    assert.equal(
      restored.foot?.footRowDirection,
      "row",
      `reopening left the foot row ${restored.foot?.footRowDirection}, not one line`,
    );
    assert.notEqual(
      restored.header?.version?.display,
      "none",
      `reopening left the version slot ${JSON.stringify(restored.header?.version?.display)}`,
    );
    assert.match(
      restored.header?.version?.badge?.text ?? "",
      /^v\d/,
      `reopening left the build number as ${JSON.stringify(restored.header?.version?.badge?.text)}`,
    );
    assert.equal(
      restored.vaultChip?.name?.display,
      "block",
      "reopening did not bring the chip's full name back",
    );
    assert.equal(
      restored.vaultChip?.initials?.display,
      "none",
      "reopening left the thin rail's initials mark showing",
    );
    assert.equal(
      restored.wingSwitcher?.flexDirection,
      "row",
      `reopening left the wing switcher ${restored.wingSwitcher?.flexDirection} instead of horizontal`,
    );
    assert.equal(
      restored.shellNavCollapsed,
      false,
      "reopening did not leave the nav-collapsed arrangement",
    );
    assert.equal(
      restored.shell?.gridColumns[0],
      track,
      `reopening left the shell's first track at ${restored.shell?.gridColumns[0]}px, not ${track}px`,
    );
    assert.equal(
      restored.railToggle?.label,
      "Collapse sidebar",
      "reopening left the rail's toggle in the expand state",
    );
    assert.notEqual(
      restored.railLabels.display,
      "none",
      "reopening did not bring the rail's labels back",
    );

    // The lockup is a second door to the same collapse: a press on the mark folds
    // the rail, and the foot's emblem brings it back. The two controls drive one
    // state pair, so neither can drift into its own idea of what collapsed is.
    const brandCollapse = report.brandCollapse;
    const brandRestored = report.brandRestored;
    assert.ok(brandCollapse, "the rig wrote no lockup-collapsed sample");
    assert.equal(
      brandCollapse.shellNavCollapsed,
      true,
      "a press on the lockup did not collapse the rail",
    );
    assert.equal(
      brandCollapse.rail?.box.width,
      collapsedTrack,
      `the lockup-collapsed rail is ${brandCollapse.rail?.box.width}px, not the ${collapsedTrack}px icon column`,
    );
    assert.equal(
      brandCollapse.header?.controls.length,
      1,
      `the lockup's press left the topband with ${brandCollapse.header?.controls.length} controls, expected the expand control`,
    );
    assert.equal(
      brandCollapse.railToggle?.label,
      "Expand sidebar",
      `the thin rail's topband holds ${JSON.stringify(brandCollapse.railToggle?.label)}, not the expand control`,
    );
    assert.equal(
      brandCollapse.brandToggle?.display,
      "none",
      "the lockup's button is still drawn in the thin rail",
    );
    assert.ok(brandRestored, "the rig wrote no lockup-restored sample");
    assert.equal(
      brandRestored.shellNavCollapsed,
      false,
      "the foot did not reopen the lockup-collapsed rail",
    );
    // Wide again, the header carries the lockup and the build number: two
    // controls, the version slot back on screen.
    assert.equal(
      brandRestored.header?.controls.length,
      2,
      `reopening from the foot left the topband with ${brandRestored.header?.controls.length} controls, expected the lockup and the build number`,
    );
    assert.notEqual(
      brandRestored.header?.version?.display,
      "none",
      "reopening from the foot did not bring the build number back",
    );
    assert.equal(
      brandRestored.brandToggle?.label,
      "Collapse sidebar",
      "reopening did not bring the lockup's control back in its collapse state",
    );

    // The dock's own contract: square, flush right and bottom, on the sheet's
    // surface rather than a frosted one, and painting no line of its own on any
    // edge — the sheet's trailing hairline is the seam's only divider.
    const { height: viewportHeight, width: viewportWidth } = expanded.viewport;
    assert.equal(
      viewportWidth - expanded.chat.box.right,
      0,
      "the chat panel kept a right inset",
    );
    assert.equal(
      expanded.chat.box.bottom,
      viewportHeight,
      "the chat panel stopped short of the window bottom",
    );
    assert.equal(expanded.chat.borderRadius, "0px", "the chat panel kept its radius");
    for (const [edge, width] of [
      ["top", expanded.chat.borderTopWidth],
      ["right", expanded.chat.borderRightWidth],
      ["bottom", expanded.chat.borderBottomWidth],
      ["left", expanded.chat.borderLeftWidth],
    ] as const) {
      assert.equal(
        width,
        "0px",
        `the chat panel grew a line on its ${edge} edge (${width})`,
      );
    }
    assert.equal(
      expanded.chat.box.top,
      titlebarHeight,
      `the panel's top edge is not level with the sheet's (${expanded.chat.box.top}px vs ${titlebarHeight}px)`,
    );
    assert.equal(
      expanded.chat.backdropFilter,
      "none",
      "the chat panel is still frosted",
    );
    assert.equal(
      sameColor(expanded.chat.background, expanded.mainBackground),
      true,
      `the chat panel (${expanded.chat.background}) is not on the page canvas (${expanded.mainBackground})`,
    );
    assert.equal(expanded.chat.boxShadow, "none", "the chat panel still floats on a shadow");

    // The night ladder, restated on the numbers the driver wrote down: the studio
    // is a frame around the darkest page. The page canvas is the floor, the cards
    // step up off it, and the chrome band wears the palette's quiet band. A skin
    // may move the inks; it may not move them in this order.
    const { ladder } = report;
    assert.ok(ladder, "report carries no colour ladder");
    assert.equal(ladder.night.dataTheme, "dark", "the rig did not run at night");
    assert.equal(ladder.night.skin, "forge", "the night rig is not on Forge");
    for (const surface of [
      "chrome",
      "titlebar",
      "page",
      "dock",
      "dockActions",
      "card",
      "viewCard",
    ] as const) {
      assert.equal(
        Number.isFinite(ladder.night.luminance[surface]),
        true,
        `no luminance for the night ${surface} (${ladder.night.surfaces[surface]})`,
      );
    }
    assert.ok(
      ladder.night.luminance.chrome > ladder.night.luminance.page,
      `the chrome band is not lighter than the page canvas: mat ${ladder.night.surfaces.chrome} (${ladder.night.luminance.chrome}) vs page ${ladder.night.surfaces.page} (${ladder.night.luminance.page})`,
    );
    assert.ok(
      ladder.night.luminance.titlebar > ladder.night.luminance.page,
      `the titlebar is not lighter than the page canvas: ${ladder.night.surfaces.titlebar} (${ladder.night.luminance.titlebar}) vs ${ladder.night.luminance.page}`,
    );
    // The strip's and the bar's own step: below the mat they cap and above the page
    // they open onto. The mat is still the rail's ink — the strip and the dock's
    // action band are the surfaces that leave the band, so they must not be equal
    // to it any more, and they wear each other's ink.
    assert.ok(
      ladder.night.luminance.titlebar < ladder.night.luminance.chrome,
      `the titlebar is not darker than the mat: ${ladder.night.surfaces.titlebar} (${ladder.night.luminance.titlebar}) vs mat ${ladder.night.surfaces.chrome} (${ladder.night.luminance.chrome})`,
    );
    assert.notEqual(
      ladder.night.surfaces.titlebar,
      ladder.night.surfaces.chrome,
      `the titlebar still wears the mat's ink (${ladder.night.surfaces.titlebar})`,
    );
    assert.ok(
      ladder.night.luminance.dockActions < ladder.night.luminance.chrome &&
        ladder.night.luminance.dockActions > ladder.night.luminance.page,
      `the dock's action band does not take the strip's step: bar ${ladder.night.surfaces.dockActions} (${ladder.night.luminance.dockActions}) vs mat ${ladder.night.surfaces.chrome} (${ladder.night.luminance.chrome}) / page ${ladder.night.luminance.page}`,
    );
    // Forge's own band sits *under* its cards, so its sidebar and strip are the
    // darker chrome and the cards stay the lighter grey. That ordering is this
    // palette's — a palette whose quiet band sits above its cards is held only to
    // the sweep's claims below.
    for (const surface of ["card", "viewCard"] as const) {
      assert.ok(
        ladder.night.luminance.chrome < ladder.night.luminance[surface],
        `the chrome band is not darker than the night ${surface}: mat ${ladder.night.surfaces.chrome} (${ladder.night.luminance.chrome}) vs ${ladder.night.surfaces[surface]} (${ladder.night.luminance[surface]})`,
      );
    }
    assert.equal(
      sameColor(ladder.night.surfaces.dockActions, ladder.night.surfaces.titlebar),
      true,
      `the dock's action band does not wear the strip's fill: bar ${ladder.night.surfaces.dockActions} vs titlebar ${ladder.night.surfaces.titlebar}`,
    );
    assert.equal(
      ladder.night.tokens.canvasBase,
      ladder.night.tokens.mutedSurface,
      `--canvas-base and --muted-surface are different inks: ${ladder.night.tokens.canvasBase} vs ${ladder.night.tokens.mutedSurface}`,
    );
    for (const surface of ["card", "viewCard"] as const) {
      assert.ok(
        ladder.night.luminance[surface] > ladder.night.luminance.page,
        `the ${surface} does not step up off the page canvas: ${ladder.night.surfaces[surface]} (${ladder.night.luminance[surface]}) vs page ${ladder.night.surfaces.page} (${ladder.night.luminance.page})`,
      );
    }
    // Nothing in the window may paint below the page canvas — that is what makes
    // it the darkest surface rather than merely a dark one.
    for (const surface of [
      "chrome",
      "titlebar",
      "dock",
      "dockActions",
      "card",
      "viewCard",
    ] as const) {
      assert.ok(
        ladder.night.luminance[surface] >= ladder.night.luminance.page,
        `the night ${surface} paints below the page canvas: ${ladder.night.surfaces[surface]} (${ladder.night.luminance[surface]}) vs page (${ladder.night.luminance.page})`,
      );
    }
    // And day keeps its own ladder: the mat and the panels sink below the sheet,
    // so the night swap cannot have been bought with the light theme.
    assert.equal(ladder.day.dataTheme, "light", "the day pass did not run in light");
    assert.ok(
      ladder.day.luminance.chrome < ladder.day.luminance.page &&
        ladder.day.luminance.titlebar < ladder.day.luminance.page,
      `day lost the sunk mat: mat ${ladder.day.surfaces.chrome} (${ladder.day.luminance.chrome}) and titlebar (${ladder.day.luminance.titlebar}) vs sheet ${ladder.day.surfaces.page} (${ladder.day.luminance.page})`,
    );
    // By day the strip stays the mat: the night step is a mode decision, not a
    // restyle that followed the token into daylight.
    assert.equal(
      sameColor(ladder.day.surfaces.titlebar, ladder.day.surfaces.chrome),
      true,
      `day gave the strip its own ink: titlebar ${ladder.day.surfaces.titlebar} (${ladder.day.luminance.titlebar}) vs mat ${ladder.day.surfaces.chrome} (${ladder.day.luminance.chrome})`,
    );
    assert.equal(
      sameColor(ladder.day.surfaces.dockActions, ladder.day.surfaces.titlebar),
      true,
      `day: the dock's action band (${ladder.day.surfaces.dockActions}) is not wearing the mat like the strip (${ladder.day.surfaces.titlebar})`,
    );
    assert.ok(
      ladder.day.luminance.card < ladder.day.luminance.page,
      `day lost its recessed panels: ${ladder.day.surfaces.card} (${ladder.day.luminance.card}) vs sheet (${ladder.day.luminance.page})`,
    );
    // Both passes are the same skin, so a run that fell back to the tokens.css
    // palette — the one nobody ships — cannot pass as Forge.
    assert.equal(ladder.day.skin, "forge", "the day rig is not on Forge");
    assert.equal(
      sameColor(ladder.night.surfaces.chrome, ladder.night.tokens.canvasBase),
      true,
      `the mat is not painting --canvas-base: ${ladder.night.surfaces.chrome} vs ${ladder.night.tokens.canvasBase}`,
    );
    assert.equal(
      sameColor(ladder.night.surfaces.page, ladder.night.tokens.background),
      true,
      `the sheet is not painting --background: ${ladder.night.surfaces.page} vs ${ladder.night.tokens.background}`,
    );
    assert.equal(
      sameColor(ladder.night.surfaces.card, ladder.night.tokens.bgPanel),
      true,
      `the card is not painting --bg-panel: ${ladder.night.surfaces.card} vs ${ladder.night.tokens.bgPanel}`,
    );

    // And the same ladder on every other dark palette — not just the default one.
    // The sweep is cross-checked against the skin registry, so a new night skin
    // cannot land without being measured, and each palette is held to the same
    // claims: the page canvas is the deepest surface, the cards step up off it,
    // the mat is its own ink, and the titlebar strip and the dock's action row
    // wear one step below it.
    const swept = ladder.skins ?? {};
    const darkSkins = filterSkinsForMode(BUILTIN_SKIN_LIST, "dark")
      .map((skin) => skin.name)
      .sort();
    assert.deepEqual(
      Object.keys(swept).sort(),
      darkSkins,
      "the night sweep did not cover every dark skin",
    );
    const floors = [
      "chrome",
      "titlebar",
      "dock",
      "dockActions",
      "card",
      "viewCard",
    ] as const;
    for (const name of darkSkins) {
      const skin = swept[name];
      assert.equal(skin.dataTheme, "dark", `${name} was swept in the day palette`);
      assert.equal(skin.skin, name, `the sweep measured ${skin.skin} as ${name}`);
      for (const surface of [...floors, "page"] as const) {
        assert.equal(
          Number.isFinite(skin.luminance[surface]),
          true,
          `${name}: no luminance for the ${surface} (${skin.surfaces[surface]})`,
        );
      }
      assert.equal(
        skin.surfaces.dockActions,
        skin.surfaces.titlebar,
        `${name}: the dock's action band does not wear the strip's fill (${skin.surfaces.dockActions} vs ${skin.surfaces.titlebar})`,
      );
      assert.equal(
        skin.tokens.canvasBase,
        skin.tokens.mutedSurface,
        `${name}: --canvas-base and --muted-surface are different inks (${skin.tokens.canvasBase} vs ${skin.tokens.mutedSurface})`,
      );
      // The strip's and the bar's own step holds in every night palette: darker
      // than the mat, lighter than the page, and never the same ink as either.
      assert.notEqual(
        skin.surfaces.titlebar,
        skin.surfaces.chrome,
        `${name}: the titlebar still wears the mat's ink (${skin.surfaces.titlebar})`,
      );
      assert.ok(
        skin.luminance.titlebar < skin.luminance.chrome,
        `${name}: the titlebar does not step below the mat (${skin.surfaces.titlebar} vs mat ${skin.surfaces.chrome})`,
      );
      assert.ok(
        skin.luminance.titlebar > skin.luminance.page,
        `${name}: the titlebar sinks to or below the page canvas (${skin.surfaces.titlebar} vs page ${skin.surfaces.page})`,
      );
      assert.ok(
        skin.luminance.dockActions < skin.luminance.chrome &&
          skin.luminance.dockActions > skin.luminance.page,
        `${name}: the dock's action band is not one step below the mat (${skin.surfaces.dockActions} vs mat ${skin.surfaces.chrome} / page ${skin.surfaces.page})`,
      );
      // A skin may declare that its night ladder runs inverted: a faithful copy
      // of an upstream theme that puts its cards *below* its page. The palette
      // is then kept and the direction declared rather than bent. No shipped
      // skin does today — `nous` keeps GitHub's inks but is re-seated on the
      // standard ladder. See `darkLadder` on `ForgeSkin`.
      const inverted =
        BUILTIN_SKIN_LIST.find((candidate) => candidate.name === name)?.darkLadder ===
        "inverted";
      // The mat lifts off the page either way — that one is structural, not a
      // property of the upstream theme's card direction.
      assert.ok(
        skin.luminance.chrome > skin.luminance.page,
        `${name}: the mat does not lift off the page canvas (${skin.surfaces.chrome} vs ${skin.surfaces.page})`,
      );
      for (const surface of floors) {
        if (inverted && (surface === "card" || surface === "viewCard")) continue;
        assert.ok(
          skin.luminance[surface] >= skin.luminance.page,
          `${name}: the ${surface} paints below the page canvas (${skin.luminance[surface]} vs page ${skin.luminance.page})`,
        );
      }
      for (const surface of ["card", "viewCard"] as const) {
        if (inverted) {
          assert.ok(
            skin.luminance[surface] < skin.luminance.page,
            `${name}: declares an inverted ladder but the ${surface} does not sit below the page canvas (${skin.surfaces[surface]} vs ${skin.surfaces.page})`,
          );
          continue;
        }
        assert.ok(
          skin.luminance[surface] > skin.luminance.page,
          `${name}: the ${surface} does not step up off the page canvas (${skin.surfaces[surface]} vs ${skin.surfaces.page})`,
        );
      }
    }

    // The app's own scrollbar, cross-checked the same way the ladder is: the sweep
    // has to have measured every dark palette, so a new night skin cannot land with
    // a scrollbar nobody looked at — and each palette is held to the two claims the
    // driver made in the loop (the app's 8px gutter replaced the platform bar, and
    // the thumb ink is that palette's own mid ink rather than the accent).
    const { scroll } = report;
    assert.ok(scroll, "report carries no scrollbar section");
    assert.equal(
      scroll.pseudoReadable,
      true,
      "the engine did not answer for the scrollbar pseudo-elements, so the thumb was never read",
    );
    assert.equal(
      scroll.hover.forcedByDebugger,
      true,
      `the hovered scrollbar was never measured: ${scroll.hover.forceError ?? "no reason recorded"}`,
    );
    assert.deepEqual(
      Object.keys(scroll.night).sort(),
      darkSkins,
      "the scrollbar sweep did not cover every dark skin",
    );
    for (const [name, chrome] of [
      ["day", scroll.day],
      ...Object.entries(scroll.night),
    ] as const) {
      for (const [region, worst] of [
        ["the sheet's content", chrome.sheet],
        ["the chat transcript", chrome.transcript],
      ] as const) {
        assert.equal(
          worst.overflowsY,
          true,
          `${name}: ${region} does not scroll, so its bar proves nothing`,
        );
        // The load-bearing measurement: Chromium lays a styled scrollbar out at
        // exactly the width the CSS asks for and leaves a platform bar at the
        // platform's own width (15-17px on Windows). 8 is the app's rule winning.
        assert.equal(
          worst.gutterX,
          8,
          `${name}: ${region} left a ${worst.gutterX}px gutter, so the platform bar is still in place`,
        );
      }
      assert.equal(
        chrome.thumbToken,
        chrome.mutedForeground,
        `${name}: the scrollbar ink is not the palette's mid ink (${chrome.thumbToken} vs ${chrome.mutedForeground})`,
      );
      assert.notEqual(
        chrome.thumbToken,
        chrome.accent,
        `${name}: the scrollbar wears the accent`,
      );
      // The bar is QUIET at rest, not absent. A transparent thumb reads to an
      // operator as "there is no scrollbar here", which is the whole reason this
      // app departs from Hermes on this one point.
      for (const [region, worst] of [
        ["the sheet's content", chrome.sheet],
        ["the chat transcript", chrome.transcript],
      ] as const) {
        assert.ok(
          alphaOf(worst.thumbBackground) > 0,
          `${name}: ${region} draws no thumb at rest (${worst.thumbBackground})`,
        );
        assert.ok(
          alphaOf(worst.thumbBackground) <= 0.2,
          `${name}: ${region} draws a loud thumb at rest (${worst.thumbBackground})`,
        );
      }
    }

    // And hovering a region strengthens ITS thumb while the other stays at rest:
    // a custom scrollbar follows its own scroller, not hover anywhere in the app.
    for (const [hovered, region] of [
      ["the sheet", "sheet"],
      ["the transcript", "transcript"],
    ] as const) {
      const other = region === "sheet" ? "transcript" : "sheet";
      const over = hovered === "the sheet" ? scroll.hover.overSheet : scroll.hover.overTranscript;
      assert.ok(
        alphaOf(over[region]) > alphaOf(scroll.hover.pointerOut[region]),
        `hovering ${hovered} did not strengthen its thumb (${over[region]} vs rest ${scroll.hover.pointerOut[region]})`,
      );
      assert.equal(
        alphaOf(over[other]),
        alphaOf(scroll.hover.pointerOut[other]),
        `hovering ${hovered} changed the other region's thumb (${over[other]} vs rest ${scroll.hover.pointerOut[other]})`,
      );
    }

    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(file), true, `driver wrote no screenshot ${file}`);
    }
  });
});
