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
  SHOWCASE_THEMES,
} from "../shared/showcase-themes.ts";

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

const LEGACY_OBSERVATORY_HASH =
  "0971c72d0c3377476d4c89d6d6cf3550fdd40aff2253c7e8036b3516e7cb1666";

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

/** One look at the live window: what the worn theme actually paints. */
const SAMPLE = `(() => {
  const slot = document.querySelector('[data-testid="composition-slot-titlebar-left"]');
  const widgets = slot ? [...slot.querySelectorAll('[data-widget-region]')] : [];
  return {
    shell: Boolean(document.querySelector(".shell")),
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
  const currentObservatoryBytes = serialize(currentObservatory);
  const currentPaperTrailBytes = serialize(currentPaperTrail);

  /** Files the rig expects to be untouched, with their bytes captured now. */
  const expectations = {};

  if (PHASE === "upgrade") {
    const legacyBytes = serialize(LEGACY_OBSERVATORY);
    check(
      "the-legacy-observatory-fixture-is-the-shipped-legacy-revision",
      hashOf(legacyBytes) === LEGACY_OBSERVATORY_HASH &&
        LEGACY_SHOWCASE_HASHES["showcase-observatory"].includes(LEGACY_OBSERVATORY_HASH),
      hashOf(legacyBytes),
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
    // The other two presets are already current; Control Room was removed by
    // the operator, with a stale legacy hash still recorded against its name.
    fs.writeFileSync(
      path.join(themesDir, "showcase-observatory.json"),
      currentObservatoryBytes,
    );
    fs.writeFileSync(
      path.join(themesDir, "showcase-paper-trail.json"),
      currentPaperTrailBytes,
    );
    fs.writeFileSync(
      statePath,
      `${JSON.stringify(
        {
          keptFile: null,
          seededShowcase: [
            "showcase-observatory",
            "showcase-paper-trail",
            "showcase-control-room",
          ],
          seededShowcaseHashes: {
            "showcase-paper-trail": hashOf(currentPaperTrailBytes),
            "showcase-control-room": LEGACY_SHOWCASE_HASHES["showcase-control-room"][0],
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
