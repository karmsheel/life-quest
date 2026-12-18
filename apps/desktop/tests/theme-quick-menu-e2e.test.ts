import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const desktopRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(
  desktopRoot,
  "e2e/artifacts/theme-quick-menu.json",
);

/** The themes the app ships, in registry order; all three ship both palettes. */
const ALL_THEMES = ["Forge", "Nous", "Graphite"];
const DUAL_PALETTE_THEMES = ["Forge", "Nous", "Graphite"];

type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

type ThemeOption = { label: string; active: boolean };
type ThemeTile = { name: string; label: string; active: boolean | null };

type Sample = {
  viewport: { width: number; height: number };
  theme: { attr: string | null; stored: string | null; prefersDark: boolean };
  skin: { attr: string | null; stored: string | null };
  favorites: string | null;
  focused: string | null;
  trigger: {
    present: boolean;
    label?: string | null;
    title?: string | null;
    expanded?: string | null;
    hasPopup?: string | null;
    icon?: string | null;
    box?: Box;
    inTrailing?: boolean;
  };
  titlebar: {
    classes: string[];
    shortcutsInStrip: boolean;
    themeInTrailing: boolean;
    /** No full-screen chat door may ride the strip: the dock's top row owns it. */
    fullScreenInTrailing: boolean;
    /** The retired strip door to the main page, sampled by its old test id. */
    mainPageToggleInStrip: boolean;
  } | null;
  menu: {
    box: Box;
    role: string | null;
    ariaLabel: string | null;
    aboveControl: boolean;
    withinViewport: boolean;
    sectionTitles: string[];
    mode: ThemeOption[];
    hint: string;
    tiles: ThemeTile[];
    gridPresent: boolean;
    gridBox: Box | null;
    modeBox: Box | null;
    switcherAboveTiles: boolean;
    empty: string | null;
    appearanceLink: boolean;
  } | null;
  outside: Box;
};

const activeModes = (menu: Sample["menu"]): string =>
  (menu?.mode ?? [])
    .filter((option) => option.active)
    .map((option) => option.label)
    .join(",");
const activeTiles = (menu: Sample["menu"]): string =>
  (menu?.tiles ?? [])
    .filter((tile) => tile.active)
    .map((tile) => tile.name)
    .join(",");
const tileLabels = (menu: Sample["menu"]): string[] =>
  (menu?.tiles ?? []).map((tile) => tile.label);

type Report = {
  pass: boolean;
  failures: string[];
  vaultName: string | null;
  steps: Record<string, unknown>;
  states: Record<string, Sample>;
  screenshots: string[];
  expected: { allThemes: string[]; dualPaletteThemes: string[] };
};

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

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/theme-quick-menu.electron.mjs")],
      { cwd: desktopRoot, timeout: 120_000 },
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

describe("titlebar theme quick menu", () => {
  it("switches the palette on click and opens the starred-theme menu on hover", async (t) => {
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

    assert.deepEqual(report.failures, []);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.pass, true);
    assert.deepEqual(report.expected.allThemes, ALL_THEMES);

    const state = (name: string): Sample => {
      const found = report.states[name];
      assert.ok(found, `the report carries no "${name}" state`);
      return found;
    };

    // —— 1. The resting control: a day/night switch on the titlebar, no menu,
    //       and no keyboard-shortcuts copy in the strip.
    const landing = state("landing");
    assert.equal(landing.trigger.present, true, "the titlebar has no day/night control");
    assert.equal(landing.trigger.label, "Switch to day mode");
    assert.equal(landing.trigger.title, "Switch to day mode");
    assert.equal(landing.trigger.icon, "lucide-sun");
    assert.equal(landing.trigger.expanded, "false");
    assert.equal(landing.trigger.hasPopup, "menu");
    assert.equal(landing.trigger.inTrailing, true, "the control left the titlebar's trailing cluster");
    assert.equal(landing.theme.attr, "dark", "the shipped palette is not night");
    assert.equal(landing.menu, null, "the menu is open before the pointer arrives");
    assert.equal(landing.titlebar?.shortcutsInStrip, false, "a shortcuts control is still in the strip");
    // The strip's trailing cluster is the layouts control, the day/night control
    // and the gear it belongs with: full-screen chat still has its own door in
    // the dock's top row, and the picker's Full agent card writes the same state.
    assert.deepEqual(
      landing.titlebar?.classes.map((className) =>
        className.includes("layouts-menu__trigger")
          ? "layouts"
          : className.includes("theme-mode-toggle")
            ? "theme"
            : className.includes("settings-menu")
              ? "settings"
              : className,
      ),
      ["layouts", "theme", "settings"],
      "the titlebar's trailing cluster is not layouts + theme + settings",
    );
    assert.equal(
      landing.titlebar?.fullScreenInTrailing,
      false,
      "a full-screen chat door is riding the titlebar's trailing cluster",
    );
    assert.equal(
      landing.titlebar?.mainPageToggleInStrip,
      false,
      "a [data-testid=titlebar-main-page] toggle is back in the strip",
    );

    // —— 2. Hover opens the menu: the mode switcher leads, the starred themes
    //       follow underneath it.
    const nightMenu = state("nightMenu");
    const night = nightMenu.menu;
    assert.ok(night, "hovering the day/night control opened no menu");
    assert.equal(nightMenu.trigger.expanded, "true", "the control does not report its menu open");
    assert.equal(night.role, "menu");
    assert.equal(night.ariaLabel, "Mode and palettes");
    assert.equal(night.aboveControl, true, "the menu is not drawn under its control");
    assert.equal(night.withinViewport, true, "the menu spilled out of the window");
    assert.deepEqual(
      night.sectionTitles.map((title) => title.toLowerCase()),
      ["mode", "starred palettes"],
      `menu headings ${JSON.stringify(night.sectionTitles)}`,
    );
    assert.deepEqual(
      night.mode.map((option) => option.label),
      ["System", "Light", "Dark"],
      "the mode switcher is not System / Light / Dark",
    );
    assert.equal(activeModes(night), "Dark", "the night palette is not the selected mode");
    assert.equal(night.switcherAboveTiles, true, "the starred grid leads instead of the switcher");
    assert.equal(night.hint, "Night palette · LifeQuest palettes");
    assert.deepEqual(tileLabels(night), ALL_THEMES, "an uncurated install does not star every theme");
    assert.equal(night.gridPresent, true, "the starred grid is missing");
    assert.equal(activeTiles(night), "forge", "the worn theme's tile is not marked active");
    assert.deepEqual(
      tileLabels(night),
      ALL_THEMES,
      "the theme grid is not the shipped set",
    );

    // —— 3. A click is a switch, not a menu request: it flips the palette and
    //       leaves the open menu alone.
    const dayToggle = state("dayToggle");
    assert.equal(dayToggle.theme.attr, "light", "a click did not switch night to day");
    assert.equal(dayToggle.theme.stored, "light", "the day choice was not persisted");
    assert.equal(dayToggle.trigger.label, "Switch to night mode");
    assert.equal(dayToggle.trigger.icon, "lucide-moon");
    assert.ok(dayToggle.menu, "the click closed the menu instead of switching the palette");
    assert.deepEqual(
      tileLabels(dayToggle.menu),
      DUAL_PALETTE_THEMES,
      "the day palette offered themes that cannot wear it",
    );
    assert.equal(dayToggle.menu?.hint, "Day palette · LifeQuest palettes");

    // —— 3b. Graphite ships both palettes now: picked in daylight it wears the
    //        paper half, and the same theme survives the switch to night.
    const graphiteDay = state("graphiteDay");
    assert.equal(graphiteDay.skin.attr, "graphite", "Graphite has no day palette to wear");
    assert.equal(graphiteDay.skin.stored, "graphite", "the day-time Graphite pick was not stored");
    assert.equal(graphiteDay.theme.attr, "light", "Graphite did not stay in the day palette");
    assert.equal(graphiteDay.menu?.hint, "Day palette · LifeQuest palettes");
    assert.equal(activeTiles(graphiteDay.menu), "graphite");

    // —— 4. The mode switcher writes the explicit preference: System clears the
    //       attribute, Dark pins the night palette again.
    const systemMode = state("systemMode");
    assert.equal(systemMode.theme.attr, null, "System did not hand the palette to the platform");
    assert.equal(systemMode.theme.stored, "system", "System was not persisted");
    assert.equal(activeModes(systemMode.menu), "System");
    assert.equal(
      systemMode.menu?.hint,
      "Follows system appearance · day & night palettes",
      `system hint ${JSON.stringify(systemMode.menu?.hint)}`,
    );

    const darkMode = state("darkMode");
    assert.equal(darkMode.theme.attr, "dark", "Dark did not pin the night palette");
    assert.equal(darkMode.theme.stored, "dark");
    assert.equal(activeModes(darkMode.menu), "Dark");
    assert.equal(darkMode.skin.attr, "graphite", "the two-palette Graphite theme fell off at night");
    assert.equal(darkMode.skin.stored, "graphite");

    // —— 5. A tile is a quick choice: it applies the theme, persists it, and
    //       reports itself active.
    const skinPicked = state("skinPicked");
    assert.equal(skinPicked.skin.attr, "nous", "the tile did not apply its theme");
    assert.equal(skinPicked.skin.stored, "nous", "the chosen theme was not persisted");
    assert.equal(activeTiles(skinPicked.menu), "nous");

    // —— 6. The menu is a real menu: the pointer can travel into it, and
    //       leaving both parts closes it.
    const bridged = state("hoverBridged");
    assert.ok(bridged.menu, "the menu closed while the pointer moved into it");

    const leftClosed = state("leftClosed");
    assert.equal(leftClosed.menu, null, "the menu survived the pointer leaving it");
    assert.equal(leftClosed.trigger.expanded, "false", "the control still reports an open menu");

    // —— 7. A press outside dismisses it, and Escape closes it and focuses the
    //       control.
    const outsideClosed = state("outsideClosed");
    assert.equal(outsideClosed.menu, null, "a press outside did not dismiss the menu");

    const escaped = state("escapeClosed");
    assert.equal(escaped.menu, null, "Escape did not close the menu");
    assert.match(
      String(escaped.focused),
      /theme-mode-toggle/,
      `Escape did not hand the focus back to the control (${JSON.stringify(escaped.focused)})`,
    );

    // —— 8. The starred list is the quick list: a curated set narrows the grid,
    //       and an empty set shows the empty state with its way to Appearance.
    const favoritesSubset = state("favoritesSubset");
    assert.deepEqual(
      tileLabels(favoritesSubset.menu),
      ["Nous"],
      "the quick grid is not exactly the starred themes",
    );
    assert.equal(activeTiles(favoritesSubset.menu), "nous");
    assert.equal(favoritesSubset.favorites, JSON.stringify(["nous"]));

    const favoritesEmpty = state("favoritesEmpty");
    assert.deepEqual(tileLabels(favoritesEmpty.menu), []);
    assert.equal(favoritesEmpty.menu?.gridPresent, false, "the empty curation still drew a grid");
    assert.match(String(favoritesEmpty.menu?.empty), /No starred palettes/);
    assert.equal(favoritesEmpty.menu?.appearanceLink, true, "the empty state has no way to Appearance");

    // —— 9. The switch never strands the operator. A one-palette installed theme
    //       is wearable in its own mode, the control stays in the strip, and a
    //       day/night press (by click or by the menu's mode switcher) hands the
    //       window to the fallback theme, Nous, in the requested mode.
    const nightOnly = state("nightOnlySkin");
    assert.equal(nightOnly.skin.attr, "night-only", "the installed theme was not applied");
    assert.equal(nightOnly.theme.attr, "dark", "the installed theme left the night palette");
    assert.deepEqual(
      tileLabels(nightOnly.menu),
      ["Forge", "Nous", "Graphite", "Night Only"],
      "the installed theme is not in the quick grid under the night palette",
    );
    assert.equal(
      nightOnly.trigger.present,
      true,
      "a one-palette theme hid the day/night control",
    );
    assert.equal(
      nightOnly.trigger.inTrailing,
      true,
      "the day/night control left the titlebar on a one-palette theme",
    );
    assert.equal(
      nightOnly.trigger.expanded,
      "true",
      "the quick menu closed while it was being used",
    );

    const fallbackToggle = state("fallbackOnToggle");
    assert.equal(
      fallbackToggle.skin.attr,
      "nous",
      "clicking the switch on a one-palette theme did not fall back to Nous",
    );
    assert.equal(fallbackToggle.skin.stored, "nous", "the fallback theme was not persisted");
    assert.equal(fallbackToggle.theme.attr, "light", "the switch did not change the mode");
    assert.equal(fallbackToggle.theme.stored, "light", "the new mode was not persisted");

    const fallbackSwitcher = state("fallbackOnModeSwitcher");
    assert.equal(
      fallbackSwitcher.skin.attr,
      "nous",
      "the menu's mode switcher did not fall back to Nous",
    );
    assert.equal(fallbackSwitcher.skin.stored, "nous", "the switcher's fallback was not persisted");
    assert.equal(fallbackSwitcher.theme.attr, "light", "the switcher did not change the mode");
    assert.equal(fallbackSwitcher.theme.stored, "light", "the switcher's mode was not persisted");

    // —— 10. The renames survive storage: a saved `grayscale`/`mono` id opens on
    //        Graphite and a saved `forge-os` id opens on Forge, with old starred
    //        names following them — removing an old id never resets the operator.
    const legacyGraphite = state("legacyGraphite");
    assert.equal(
      legacyGraphite.skin.attr,
      "graphite",
      "a stored grayscale skin did not migrate to Graphite",
    );
    assert.equal(legacyGraphite.theme.attr, "dark", "the migrated skin left the night palette");

    const legacyGraphiteMenu = state("legacyGraphiteMenu");
    assert.deepEqual(
      tileLabels(legacyGraphiteMenu.menu),
      ["Graphite"],
      "a starred mono name did not migrate into the quick grid",
    );
    assert.equal(activeTiles(legacyGraphiteMenu.menu), "graphite");

    const legacyForge = state("legacyForge");
    assert.equal(legacyForge.skin.attr, "forge", "a stored forge-os skin did not migrate to Forge");
    assert.equal(legacyForge.theme.attr, "dark", "the migrated skin left the night palette");

    const legacyForgeMenu = state("legacyForgeMenu");
    assert.deepEqual(
      tileLabels(legacyForgeMenu.menu),
      ["Forge"],
      "a starred forge-os name did not migrate into the quick grid",
    );
    assert.equal(activeTiles(legacyForgeMenu.menu), "forge");

    for (const file of report.screenshots) {
      assert.equal(fs.existsSync(path.join(desktopRoot, "e2e/artifacts", file)), true, `driver wrote no screenshot ${file}`);
    }
  });
});
