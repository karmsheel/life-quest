/**
 * Bundled showcase presets upgrade themselves — proven on the REAL app.
 *
 * What the rig holds the shipped main process to, one phase per boot (a boot is
 * the only way to run `seedShowcaseThemes` against a profile, and a profile is
 * fixed for the life of one process):
 *
 * Phase `upgrade` — the profile an existing operator has after installing a
 * newer release:
 *  1. `the-legacy-observatory-fixture-is-the-shipped-legacy-revision` — the
 *     pre-`4f1fd14f` Observatory JSON the rig writes hashes to the recorded
 *     legacy digest, so the fixture is the real old preset and not a stand-in.
 *  2. `the-untouched-legacy-observatory-was-upgraded` — the profile has the
 *     preset name in `seededShowcase`, NO `seededShowcaseHashes`, and the
 *     pre-hash polar Observatory on disk. After boot the file is the current
 *     bundled Observatory: `layout: "stack"`, `titlebar.left` telemetry, and
 *     zero `page.orbit` widgets.
 *  3. `the-upgraded-observatory-hash-is-recorded` — `theme-state.json` records
 *     the new SHA-256 under `seededShowcaseHashes["showcase-observatory"]`.
 *  4. `a-hash-tracked-preset-upgrades-when-its-recorded-hash-matches` — Paper
 *     Trail carries an earlier revision whose own hash is in
 *     `seededShowcaseHashes`; it is not in `LEGACY_SHOWCASE_HASHES`. After
 *     boot the file is the current bundled Paper Trail and the recorded hash is
 *     the current one.
 *  5. `a-preset-the-operator-edited-is-left-alone` — Control Room has a
 *     recorded hash for a legacy revision, but the file on disk was edited by
 *     the operator (its bytes match neither). The file is byte-for-byte what
 *     the operator wrote, the stale recorded hash is dropped, and the name
 *     stays in `seededShowcase`.
 *  6. `the-live-window-wears-the-upgraded-observatory` — the window (kept file
 *     `showcase-observatory.json`) paints zero polar orbit slots and widgets
 *     and shows the `titlebar.left` slot in the stack layout with its three
 *     telemetry widgets. The picture is
 *     `theme-showcase-upgrade-observatory.png`.
 *
 * Phase `removal` — a profile where the operator deleted one bundled preset
 * and the other two are already current:
 *  7. `a-removed-preset-is-not-resurrected` — Control Room is in
 *     `seededShowcase` with a recorded hash, its `.json` is gone; after boot it
 *     is still gone, still listed in `seededShowcase`, and its stale recorded
 *     hash is dropped.
 *  8. `a-current-preset-on-disk-is-recorded-without-being-rewritten` —
 *     Observatory is the current bundled bytes with NO recorded hash
 *     (`cold launch` backfill); its hash is recorded and its mtime is
 *     untouched — the file was not rewritten.
 *  9. `a-current-preset-with-a-matching-hash-is-not-rewritten` — Paper Trail
 *     is current with the matching hash recorded (fast steady-state path);
 *     its mtime is untouched.
 *
 * Run with the checkout's dev server up (`lifequest-e2e` does both):
 *
 *   LQ_UPGRADE_WORLD=<dir> LQ_UPGRADE_PHASE=upgrade <electron> e2e/theme-showcase-upgrade.electron.mjs
 *
 * Exit 0 = every check held. The reports are
 * `e2e/artifacts/theme-showcase-upgrade.json` (phase `upgrade`, then merged by
 * the test) and `e2e/artifacts/theme-showcase-upgrade-removal.json`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { createVault } from "@lifequest/vault-core";
import {
  LEGACY_SHOWCASE_HASHES,
  RETIRED_SHOWCASE_THEMES,
  SHOWCASE_THEMES,
} from "../shared/showcase-themes.ts";
import { parseThemeFile } from "../shared/theme-file.ts";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(here, "..");
const artifactsDir = path.join(here, "artifacts");
const DEV_URL = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173";

const PHASE = process.env.LQ_UPGRADE_PHASE ?? "upgrade";
const REPORT = path.join(
  artifactsDir,
  PHASE === "upgrade"
    ? "theme-showcase-upgrade.json"
    : "theme-showcase-upgrade-removal.json",
);
const OBSERVATORY_PNG = path.join(
  artifactsDir,
  "theme-showcase-upgrade-observatory.png",
);
const HELIOS_PNG = path.join(
  artifactsDir,
  "theme-showcase-upgrade-helios.png",
);

const LEGACY_OBSERVATORY_HASH =
  "0971c72d0c3377476d4c89d6d6cf3550fdd40aff2253c7e8036b3516e7cb1666";
const LEGACY_HELIOS_HASH =
  "3a7e7ad766c4d1b7bfc4f6c2986c74a47e4962ba64f5f74f22cdf47b7e3e869d";
const LEGACY_NIGHT_SHIFT_HASH =
  "b1a4d482374fab4b55efb0ed00a555613cda933805e596cdad8d2abcac41f227";

const checks = [];
const failures = [];
function check(label, pass, detail = null) {
  checks.push({ label, pass: Boolean(pass), detail });
  if (!pass) failures.push(detail ? `${label}: ${detail}` : label);
  return Boolean(pass);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The bundled bytes exactly as main writes them. */
const serialize = (theme) => `${JSON.stringify(theme, null, 2)}\n`;

/** The same digest main takes: SHA-256 hex, CRLF normalised to LF. */
const hashOf = (content) =>
  crypto.createHash("sha256").update(content.replace(/\r\n/g, "\n"), "utf8").digest("hex");

/**
 * Observatory as it shipped before `4f1fd14f`: the polar layout with six
 * `page.orbit` widgets. Copied verbatim from that commit's
 * `shared/showcase-themes.ts`, key order and all — the digest is taken over
 * this exact spelling.
 */
const LEGACY_OBSERVATORY = {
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
};

/**
 * Helios as it last shipped before consolidation (`b0bd95fb`): the warm solar
 * HUD with six `page.orbit` widgets in a polar ring.
 */
const LEGACY_HELIOS = {
  name: "showcase-helios",
  label: "Helios",
  description:
    "A solar HUD: warm dust, a golden ring of quick actions standing on the page, and a haloed sheet. The whole R4 ladder in one file.",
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
    domainSwitcher: { place: "titlebar-center", variant: "pill", frame: "pill" },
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
    layout: "polar",
    radius: "wide",
    widgets: [
      { type: "quickAction", region: "page.orbit", route: "home", label: "Home", tone: "accent" },
      { type: "quickAction", region: "page.orbit", route: "goals", label: "Goals", tone: "accent" },
      { type: "quickAction", region: "page.orbit", route: "projects", label: "Projects", tone: "warning" },
      { type: "quickAction", region: "page.orbit", route: "notes", label: "Notes", tone: "warning" },
      { type: "badge", region: "page.orbit", data: "decisions.count", label: "Decisions", tone: "muted" },
      { type: "meter", region: "page.orbit", data: "weekly.files", label: "Week", max: 7, tone: "success" },
    ],
  },
};

/**
 * Night Shift as it last shipped before consolidation (`b0bd95fb`): starfield
 * night watch with four `page.orbit` widgets in a polar ring.
 */
const LEGACY_NIGHT_SHIFT = {
  name: "showcase-night-shift",
  label: "Night Shift",
  description:
    "A calm night watch: a starfield behind the page, a floating rail and a ring of quick actions with the week's meter nearby. Deep palette, round corners, quiet motion.",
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
    domainSwitcher: { place: "below-titlebar", variant: "pill", frame: "pill" },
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
    layout: "polar",
    radius: "wide",
    widgets: [
      { type: "quickAction", region: "page.orbit", route: "home", label: "Home", tone: "accent" },
      { type: "quickAction", region: "page.orbit", route: "goals", label: "Goals", tone: "accent" },
      { type: "quickAction", region: "page.orbit", route: "notes", label: "Notes", tone: "warning" },
      { type: "meter", region: "page.orbit", data: "weekly.files", label: "Week", max: 7, tone: "success" },
    ],
  },
};

/** A Hermes host gateway that is serving this profile, and nothing else. */
function serveHostGateway() {
  return listen(
    http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname.endsWith("/health")) {
        res.writeHead(200, { "content-type": "text/plain" }).end("ok");
        return;
      }
      if (url.pathname.endsWith("/v1/capabilities")) {
        res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            features: {
              session_list: true,
              session_chat: true,
              session_chat_stream: true,
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    }),
  );
}

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });
}

/** Two ports that were free a moment ago, for the rig's own MCP doors. */
async function freePorts(n) {
  const held = [];
  const ports = [];
  for (let i = 0; i < n; i += 1) {
    const server = net.createServer();
    ports.push(await listen(server));
    held.push(server);
  }
  await Promise.all(held.map((server) => new Promise((r) => server.close(r))));
  return ports;
}

/** The `hermes` on PATH: succeeds for seeding, never brings a host up. */
function writeHermesStub(binDir) {
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(
    path.join(binDir, "hermes"),
    ["#!/bin/sh", 'case "$1" in', "  gateway) exit 1 ;;", "esac", "exit 0", ""].join(
      "\n",
    ),
    { mode: 0o755 },
  );
}

const bundled = (name) => {
  const theme = SHOWCASE_THEMES.find((candidate) => candidate.name === name);
  if (!theme) throw new Error(`no bundled theme ${name}`);
  return theme;
};

const retired = (name) => {
  const theme = RETIRED_SHOWCASE_THEMES.find((candidate) => candidate.name === name);
  if (!theme) throw new Error(`no retired theme ${name}`);
  return theme;
};

/** One look at the live window: what the worn theme actually paints. */
const SAMPLE = `(() => {
  const slot = document.querySelector('[data-testid="composition-slot-titlebar-left"]');
  const widgets = slot ? [...slot.querySelectorAll('[data-widget-region]')] : [];
  const bgVar = getComputedStyle(document.documentElement).getPropertyValue("--background").trim();
  return {
    shell: Boolean(document.querySelector(".shell")),
    bgVar,
    orbitSlots: document.querySelectorAll('[data-composition-region="page.orbit"]').length,
    orbitWidgets: document.querySelectorAll('[data-widget-region="page.orbit"]').length,
    titlebarSlot: Boolean(slot),
    titlebarLayout: slot ? slot.getAttribute("data-composition-layout") : null,
    titlebarRegions: widgets.map((el) => el.getAttribute("data-widget-region")),
    titlebarText: slot ? slot.textContent.replace(/\\\\s+/g, " ").trim() : null,
    navFloating: Boolean(document.querySelector('[data-chrome-place="floating-left"]')),
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  const world = process.env.LQ_UPGRADE_WORLD;
  if (!world) throw new Error("LQ_UPGRADE_WORLD is not set");
  const profileDir = path.join(world, "profile");
  const vaultDir = path.join(world, "vault");
  const hermesHome = path.join(world, "hermes-home");
  const binDir = path.join(world, "bin");
  const themesDir = path.join(profileDir, "themes");
  const statePath = path.join(profileDir, "theme-state.json");

  // ── The world ────────────────────────────────────────────────────────────
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(hermesHome, { recursive: true });
  writeHermesStub(binDir);

  fs.mkdirSync(vaultDir, { recursive: true });
  const created = await createVault(vaultDir, "Showcase Upgrade");
  if (!created.ok) throw new Error(`createVault: ${created.error}`);

  fs.mkdirSync(themesDir, { recursive: true });

  const currentObservatory = bundled("showcase-observatory");
  const currentPaperTrail = bundled("showcase-paper-trail");
  const currentControlRoom = bundled("showcase-control-room");
  const currentHelios = retired("showcase-helios");
  const currentNightShift = retired("showcase-night-shift");
  const currentObservatoryBytes = serialize(currentObservatory);
  const currentPaperTrailBytes = serialize(currentPaperTrail);
  const currentHeliosBytes = serialize(currentHelios);
  const currentNightShiftBytes = serialize(currentNightShift);

  /** Files the rig expects to be untouched, with their bytes captured now. */
  const expectations = {};

  if (PHASE === "upgrade") {
    const allShipped = [...SHOWCASE_THEMES, ...RETIRED_SHOWCASE_THEMES];
    const invalidOrPolar = allShipped
      .map((theme) => {
        const parsed = parseThemeFile(theme);
        const orbitCount = (theme.composition?.widgets ?? []).filter(
          (w) => w.region === "page.orbit",
        ).length;
        const isPolar = theme.composition?.layout === "polar";
        return !parsed.ok || isPolar || orbitCount > 0
          ? { name: theme.name, ok: parsed.ok, error: parsed.ok ? null : parsed.error, isPolar, orbitCount }
          : null;
      })
      .filter(Boolean);
    check(
      "all-bundled-and-retired-themes-avoid-polar-orbit-and-parse-cleanly",
      invalidOrPolar.length === 0,
      JSON.stringify(invalidOrPolar),
    );

    const legacyBytes = serialize(LEGACY_OBSERVATORY);
    check(
      "the-legacy-observatory-fixture-is-the-shipped-legacy-revision",
      hashOf(legacyBytes) === LEGACY_OBSERVATORY_HASH &&
        LEGACY_SHOWCASE_HASHES["showcase-observatory"].includes(LEGACY_OBSERVATORY_HASH),
      hashOf(legacyBytes),
    );

    const legacyHeliosBytes = serialize(LEGACY_HELIOS);
    check(
      "the-legacy-helios-fixture-is-the-shipped-legacy-revision",
      hashOf(legacyHeliosBytes) === LEGACY_HELIOS_HASH &&
        LEGACY_SHOWCASE_HASHES["showcase-helios"].includes(LEGACY_HELIOS_HASH),
      hashOf(legacyHeliosBytes),
    );

    const legacyNightShiftBytes = serialize(LEGACY_NIGHT_SHIFT);
    check(
      "the-legacy-night-shift-fixture-is-the-shipped-legacy-revision",
      hashOf(legacyNightShiftBytes) === LEGACY_NIGHT_SHIFT_HASH &&
        LEGACY_SHOWCASE_HASHES["showcase-night-shift"].includes(LEGACY_NIGHT_SHIFT_HASH),
      hashOf(legacyNightShiftBytes),
    );

    // An earlier hash-tracked revision of Paper Trail, and its own digest.
    const priorPaperTrail = {
      ...currentPaperTrail,
      description: "A hash-tracked earlier revision of Paper Trail.",
    };
    const priorPaperTrailBytes = serialize(priorPaperTrail);
    const priorPaperTrailHash = hashOf(priorPaperTrailBytes);

    // A Control Room the operator edited by hand.
    const editedControlRoom = {
      ...currentControlRoom,
      label: "Control Room (mine)",
      composition: {
        ...currentControlRoom.composition,
        widgets: currentControlRoom.composition.widgets.map((widget, index) =>
          index === 0 ? { ...widget, label: "My Decisions" } : widget,
        ),
      },
    };
    const editedControlRoomBytes = serialize(editedControlRoom);

    fs.writeFileSync(path.join(themesDir, "showcase-observatory.json"), legacyBytes);
    fs.writeFileSync(path.join(themesDir, "showcase-helios.json"), legacyHeliosBytes);
    fs.writeFileSync(path.join(themesDir, "showcase-night-shift.json"), legacyNightShiftBytes);
    fs.writeFileSync(
      path.join(themesDir, "showcase-paper-trail.json"),
      priorPaperTrailBytes,
    );
    fs.writeFileSync(
      path.join(themesDir, "showcase-control-room.json"),
      editedControlRoomBytes,
    );

    fs.writeFileSync(
      statePath,
      `${JSON.stringify(
        {
          keptFile: "showcase-observatory.json",
          seededShowcase: [
            "showcase-helios",
            "showcase-night-shift",
            "showcase-observatory",
            "showcase-paper-trail",
            "showcase-control-room",
          ],
          seededShowcaseHashes: {
            "showcase-paper-trail": priorPaperTrailHash,
            "showcase-control-room": LEGACY_SHOWCASE_HASHES["showcase-control-room"][0],
          },
        },
        null,
        2,
      )}\n`,
    );

    expectations.legacyObservatoryBytes = legacyBytes;
    expectations.priorPaperTrailBytes = priorPaperTrailBytes;
    expectations.priorPaperTrailHash = priorPaperTrailHash;
    expectations.editedControlRoomBytes = editedControlRoomBytes;
  } else {
    // The other two presets are already current; Control Room and retired
    // Helios were removed by the operator (with stale legacy hashes recorded),
    // and retired Night Shift was hand-edited by the operator.
    const editedNightShift = {
      ...LEGACY_NIGHT_SHIFT,
      label: "Night Shift (mine)",
    };
    const editedNightShiftBytes = serialize(editedNightShift);

    fs.writeFileSync(
      path.join(themesDir, "showcase-observatory.json"),
      currentObservatoryBytes,
    );
    fs.writeFileSync(
      path.join(themesDir, "showcase-paper-trail.json"),
      currentPaperTrailBytes,
    );
    fs.writeFileSync(
      path.join(themesDir, "showcase-night-shift.json"),
      editedNightShiftBytes,
    );
    fs.writeFileSync(
      statePath,
      `${JSON.stringify(
        {
          keptFile: null,
          seededShowcase: [
            "showcase-helios",
            "showcase-night-shift",
            "showcase-observatory",
            "showcase-paper-trail",
            "showcase-control-room",
          ],
          seededShowcaseHashes: {
            "showcase-paper-trail": hashOf(currentPaperTrailBytes),
            "showcase-control-room": LEGACY_SHOWCASE_HASHES["showcase-control-room"][0],
            "showcase-helios": LEGACY_SHOWCASE_HASHES["showcase-helios"][0],
            "showcase-night-shift": LEGACY_SHOWCASE_HASHES["showcase-night-shift"][0],
          },
        },
        null,
        2,
      )}\n`,
    );

    expectations.observatoryMtimeMs = fs.statSync(
      path.join(themesDir, "showcase-observatory.json"),
    ).mtimeMs;
    expectations.paperTrailMtimeMs = fs.statSync(
      path.join(themesDir, "showcase-paper-trail.json"),
    ).mtimeMs;
    expectations.editedNightShiftBytes = editedNightShiftBytes;
  }

  fs.writeFileSync(
    path.join(profileDir, "recent.json"),
    `${JSON.stringify(
      {
        recent: [
          {
            id: created.value.lifequest.id,
            name: "Showcase Upgrade",
            path: vaultDir,
            lastOpenedAt: new Date().toISOString(),
          },
        ],
        activeDomainByVaultId: {},
        deadlineDismissedOnByVaultId: {},
        deadlineNotifiedOnByVaultId: {},
        companionProfile: "lq-upgrade-probe",
      },
      null,
      2,
    )}\n`,
  );

  const [mcpLocal, mcpInvite] = await freePorts(2);
  const hostPort = await serveHostGateway();
  fs.writeFileSync(
    path.join(hermesHome, ".env"),
    `API_SERVER_PORT=${hostPort}\nAPI_SERVER_KEY=${"k".repeat(32)}\n`,
  );
  fs.writeFileSync(
    path.join(hermesHome, "config.yaml"),
    "model:\n  default: some-model\n  provider: nous\n",
  );
  process.env.HERMES_HOME = hermesHome;
  process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH ?? ""}`;
  process.env.VITE_DEV_SERVER_URL = DEV_URL;
  process.env.LIFEQUEST_E2E = JSON.stringify({
    userData: profileDir,
    showWindow: true,
    mcpPorts: { local: mcpLocal, invite: mcpInvite },
  });
  delete process.env.ELECTRON_RUN_AS_NODE;

  // ── The real app ─────────────────────────────────────────────────────────
  await app.whenReady();
  const { bootForE2e } = await import("../dist-electron/main.js");
  // `bootForE2e` waits for `seedShowcaseThemes()` before it creates the window,
  // so by the time it resolves the seeding pass for this profile is complete.
  const win = await bootForE2e();

  const consoleLines = [];
  win.webContents.on("console-message", (_event, level, message) => {
    consoleLines.push(`[${level}] ${message}`);
  });

  const evaluate = (source) => win.webContents.executeJavaScript(source, true);

  // Wait for the shell to mount so any renderer write to the profile state has
  // landed and the window has painted the kept theme.
  let shellUp = null;
  for (let i = 0; i < 200; i += 1) {
    shellUp = await evaluate(`Boolean(document.querySelector(".shell"))`);
    if (shellUp) break;
    await sleep(100);
  }
  check("the-shell-mounts", shellUp === true, JSON.stringify({ shellUp }));

  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  const hashes = state.seededShowcaseHashes ?? {};
  const seeded = Array.isArray(state.seededShowcase) ? state.seededShowcase : [];

  if (PHASE === "upgrade") {
    // ── 1. the untouched legacy Observatory upgraded ─────────────────────
    const observatoryBytes = fs.readFileSync(
      path.join(themesDir, "showcase-observatory.json"),
      "utf8",
    );
    const observatoryOnDisk = JSON.parse(observatoryBytes);
    const composition = observatoryOnDisk?.composition ?? {};
    const widgets = Array.isArray(composition.widgets) ? composition.widgets : [];
    check(
      "the-untouched-legacy-observatory-was-upgraded",
      observatoryBytes === currentObservatoryBytes &&
        composition.layout === "stack" &&
        widgets.some((widget) => widget.region === "titlebar.left") &&
        widgets.filter((widget) => widget.region === "page.orbit").length === 0,
      JSON.stringify({
        matchesBundled: observatoryBytes === currentObservatoryBytes,
        layout: composition.layout,
        regions: widgets.map((widget) => widget.region),
        diskHash: hashOf(observatoryBytes),
      }),
    );
    check(
      "the-upgraded-observatory-hash-is-recorded",
      hashes["showcase-observatory"] === hashOf(currentObservatoryBytes),
      JSON.stringify({ recorded: hashes["showcase-observatory"] ?? null }),
    );

    // ── 1b. untouched retired Helios and Night Shift upgraded too ────────
    const heliosBytes = fs.readFileSync(
      path.join(themesDir, "showcase-helios.json"),
      "utf8",
    );
    const heliosOnDisk = JSON.parse(heliosBytes);
    const heliosComp = heliosOnDisk?.composition ?? {};
    const heliosWidgets = Array.isArray(heliosComp.widgets) ? heliosComp.widgets : [];
    check(
      "the-untouched-legacy-helios-was-upgraded",
      heliosBytes === currentHeliosBytes &&
        heliosComp.layout === "stack" &&
        heliosWidgets.length === 3 &&
        heliosWidgets.every((widget) => widget.region === "titlebar.left") &&
        hashes["showcase-helios"] === hashOf(currentHeliosBytes),
      JSON.stringify({
        matchesTarget: heliosBytes === currentHeliosBytes,
        layout: heliosComp.layout,
        regions: heliosWidgets.map((widget) => widget.region),
        recordedHash: hashes["showcase-helios"] ?? null,
      }),
    );

    const nightShiftBytes = fs.readFileSync(
      path.join(themesDir, "showcase-night-shift.json"),
      "utf8",
    );
    const nightShiftOnDisk = JSON.parse(nightShiftBytes);
    const nightShiftComp = nightShiftOnDisk?.composition ?? {};
    const nightShiftWidgets = Array.isArray(nightShiftComp.widgets)
      ? nightShiftComp.widgets
      : [];
    check(
      "the-untouched-legacy-night-shift-was-upgraded",
      nightShiftBytes === currentNightShiftBytes &&
        nightShiftComp.layout === "stack" &&
        nightShiftWidgets.length === 3 &&
        nightShiftWidgets.every((widget) => widget.region === "titlebar.left") &&
        hashes["showcase-night-shift"] === hashOf(currentNightShiftBytes),
      JSON.stringify({
        matchesTarget: nightShiftBytes === currentNightShiftBytes,
        layout: nightShiftComp.layout,
        regions: nightShiftWidgets.map((widget) => widget.region),
        recordedHash: hashes["showcase-night-shift"] ?? null,
      }),
    );

    // ── 2. a hash-tracked earlier revision upgraded ──────────────────────
    const paperTrailBytes = fs.readFileSync(
      path.join(themesDir, "showcase-paper-trail.json"),
      "utf8",
    );
    check(
      "a-hash-tracked-preset-upgrades-when-its-recorded-hash-matches",
      paperTrailBytes === currentPaperTrailBytes &&
        hashes["showcase-paper-trail"] === hashOf(currentPaperTrailBytes),
      JSON.stringify({
        priorBytes: hashOf(expectations.priorPaperTrailBytes),
        diskBytes: hashOf(paperTrailBytes),
        recordedHash: hashes["showcase-paper-trail"] ?? null,
      }),
    );

    // ── 3. the operator's edited preset is left alone ────────────────────
    const controlRoomBytes = fs.readFileSync(
      path.join(themesDir, "showcase-control-room.json"),
      "utf8",
    );
    check(
      "a-preset-the-operator-edited-is-left-alone",
      controlRoomBytes === expectations.editedControlRoomBytes &&
        !("showcase-control-room" in hashes) &&
        seeded.includes("showcase-control-room"),
      JSON.stringify({
        bytesUnchanged: controlRoomBytes === expectations.editedControlRoomBytes,
        staleHashDropped: !("showcase-control-room" in hashes),
        stillSeeded: seeded.includes("showcase-control-room"),
      }),
    );

    check(
      "the-seeded-names-are-unchanged",
      ["showcase-observatory", "showcase-paper-trail", "showcase-control-room"].every(
        (name) => seeded.includes(name),
      ),
      JSON.stringify(seeded),
    );

    // ── 4. the live window wears the upgraded Observatory ────────────────
    let sample = null;
    for (let i = 0; i < 150; i += 1) {
      sample = await evaluate(SAMPLE);
      if (sample.titlebarSlot) break;
      await sleep(100);
    }
    check(
      "the-live-window-wears-the-upgraded-observatory",
      sample?.shell === true &&
        sample.orbitSlots === 0 &&
        sample.orbitWidgets === 0 &&
        sample.titlebarSlot === true &&
        sample.titlebarLayout === "stack" &&
        sample.titlebarRegions.length === 3 &&
        sample.titlebarRegions.every((region) => region === "titlebar.left") &&
        (sample.titlebarText ?? "").includes("Time"),
      JSON.stringify(sample),
    );
    // Give the compositor frames to draw the painted shell: `capturePage` right
    // after the first DOM query can catch the window before its first frame
    // lands, and a blank shot is no evidence of the shipped screen.
    let png = null;
    for (let i = 0; i < 40; i += 1) {
      await evaluate(
        `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
      );
      await sleep(250);
      png = (await win.webContents.capturePage()).toPNG();
      if (png.length > 20_000) break;
    }
    fs.writeFileSync(OBSERVATORY_PNG, png);
    check(
      "the-upgraded-observatory-picture-was-captured",
      fs.existsSync(OBSERVATORY_PNG) && fs.statSync(OBSERVATORY_PNG).size > 20_000,
      `${png.length} bytes`,
    );

    // ── 4b. switch live window to upgraded Helios and prove zero orbit ───
    await evaluate(`(() => {
      const link = document.querySelector('a[href="#/customizations"]');
      if (link) link.click();
    })()`);
    let heliosClicked = false;
    for (let i = 0; i < 100; i += 1) {
      heliosClicked = await evaluate(`(() => {
        const btn = document.querySelector('[data-testid="customization-showcase-helios"] .theme-tile__select');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (heliosClicked) break;
      await sleep(100);
    }
    let heliosSample = null;
    for (let i = 0; i < 150; i += 1) {
      heliosSample = await evaluate(SAMPLE);
      if (
        ["#120b06", "#0b0704"].includes((heliosSample.bgVar ?? "").toLowerCase()) &&
        heliosSample.titlebarSlot
      ) {
        break;
      }
      await sleep(100);
    }
    // Navigate back to Home so the screenshot shows the main page with Helios.
    await evaluate(`(() => {
      const link = document.querySelector('a[href="#/home"]');
      if (link) link.click();
    })()`);
    for (let i = 0; i < 50; i += 1) {
      if (await evaluate(`Boolean(document.querySelector(".home-dashboard"))`)) break;
      await sleep(100);
    }
    heliosSample = await evaluate(SAMPLE);
    check(
      "the-live-window-wears-the-upgraded-helios",
      heliosClicked === true &&
        heliosSample?.shell === true &&
        ["#120b06", "#0b0704"].includes((heliosSample.bgVar ?? "").toLowerCase()) &&
        heliosSample.orbitSlots === 0 &&
        heliosSample.orbitWidgets === 0 &&
        heliosSample.titlebarSlot === true &&
        heliosSample.titlebarLayout === "stack" &&
        heliosSample.titlebarRegions.length === 3 &&
        heliosSample.titlebarRegions.every((region) => region === "titlebar.left") &&
        (heliosSample.titlebarText ?? "").includes("Time"),
      JSON.stringify({ heliosClicked, heliosSample }),
    );
    let heliosPng = null;
    for (let i = 0; i < 40; i += 1) {
      await evaluate(
        `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
      );
      await sleep(250);
      heliosPng = (await win.webContents.capturePage()).toPNG();
      if (heliosPng.length > 20_000) break;
    }
    fs.writeFileSync(HELIOS_PNG, heliosPng);
    check(
      "the-upgraded-helios-picture-was-captured",
      fs.existsSync(HELIOS_PNG) && fs.statSync(HELIOS_PNG).size > 20_000,
      `${heliosPng.length} bytes`,
    );
  } else {
    // ── 5. a removed preset stays removed ────────────────────────────────
    const controlRoomPath = path.join(themesDir, "showcase-control-room.json");
    check(
      "a-removed-preset-is-not-resurrected",
      !fs.existsSync(controlRoomPath) &&
        seeded.includes("showcase-control-room") &&
        !("showcase-control-room" in hashes),
      JSON.stringify({
        exists: fs.existsSync(controlRoomPath),
        stillSeeded: seeded.includes("showcase-control-room"),
        staleHashDropped: !("showcase-control-room" in hashes),
      }),
    );

    // ── 5b. removed retired Helios is not recreated; edited Night Shift stays ──
    const heliosPath = path.join(themesDir, "showcase-helios.json");
    check(
      "a-removed-retired-preset-is-not-resurrected",
      !fs.existsSync(heliosPath) && !("showcase-helios" in hashes),
      JSON.stringify({
        exists: fs.existsSync(heliosPath),
        staleHashDropped: !("showcase-helios" in hashes),
      }),
    );

    const nightShiftPath = path.join(themesDir, "showcase-night-shift.json");
    const nightShiftBytes = fs.readFileSync(nightShiftPath, "utf8");
    check(
      "an-edited-retired-preset-is-left-alone",
      nightShiftBytes === expectations.editedNightShiftBytes &&
        !("showcase-night-shift" in hashes),
      JSON.stringify({
        bytesUnchanged: nightShiftBytes === expectations.editedNightShiftBytes,
        staleHashDropped: !("showcase-night-shift" in hashes),
      }),
    );

    // ── 6. a current preset is recorded without a rewrite ────────────────
    const observatoryPath = path.join(themesDir, "showcase-observatory.json");
    const observatoryBytes = fs.readFileSync(observatoryPath, "utf8");
    check(
      "a-current-preset-on-disk-is-recorded-without-being-rewritten",
      observatoryBytes === currentObservatoryBytes &&
        hashes["showcase-observatory"] === hashOf(currentObservatoryBytes) &&
        fs.statSync(observatoryPath).mtimeMs === expectations.observatoryMtimeMs,
      JSON.stringify({
        recorded: hashes["showcase-observatory"] ?? null,
        expected: hashOf(currentObservatoryBytes),
        mtimeBefore: expectations.observatoryMtimeMs,
        mtimeAfter: fs.statSync(observatoryPath).mtimeMs,
      }),
    );

    // ── 7. a steady-state preset is not even touched ─────────────────────
    const paperTrailPath = path.join(themesDir, "showcase-paper-trail.json");
    check(
      "a-current-preset-with-a-matching-hash-is-not-rewritten",
      fs.statSync(paperTrailPath).mtimeMs === expectations.paperTrailMtimeMs &&
        hashes["showcase-paper-trail"] === hashOf(currentPaperTrailBytes),
      JSON.stringify({
        mtimeBefore: expectations.paperTrailMtimeMs,
        mtimeAfter: fs.statSync(paperTrailPath).mtimeMs,
        recorded: hashes["showcase-paper-trail"] ?? null,
      }),
    );
  }

  const report = {
    ranAt: new Date().toISOString(),
    phase: PHASE,
    world,
    checks,
    failures,
    pass: failures.length === 0,
    artifacts: {
      observatory: PHASE === "upgrade" ? path.relative(desktopRoot, OBSERVATORY_PNG) : null,
      helios: PHASE === "upgrade" ? path.relative(desktopRoot, HELIOS_PNG) : null,
    },
    consoleLines: consoleLines.slice(-20),
  };
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  if (failures.length > 0) {
    console.error(failures.join("\n"));
    app.exit(1);
    return;
  }
  app.exit(0);
}

main().catch((error) => {
  const report = {
    ranAt: new Date().toISOString(),
    phase: PHASE,
    checks,
    failures: [...failures, String(error)],
    pass: false,
  };
  try {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  } catch {
    /* ignore */
  }
  console.error(error);
  app.exit(1);
});
