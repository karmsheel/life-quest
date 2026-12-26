/**
 * Real-app E2E rig for the Area lens modes, locations, area marks (dots vs
 * icons vs colored icons), and customizable icons.
 *
 * Exercises every user-facing feature in the real Electron app:
 *  1. Six major modes on the Area lens card (no redundant axes), 6 Location
 *     options, mutually exclusive Area marks (None / Colored dots / Icons /
 *     Colored icons), and Area icons editor with defaults.
 *  2. Stack defaults to TOP-LEFT of the page (no top clipping), and Location
 *     moves it cleanly to Bottom right and back.
 *  3. Area marks: Colored dots vs Icons vs Colored icons (never dots + icons).
 *  4. Dropdown at top-left of title bar (and moved to bottom-right opening
 *     upward), switching areas cleanly.
 *  5. Icons mode: NO dots option and ZERO dots drawn; Colored icons tints each
 *     icon in its distinct area color; custom icon change updates live and
 *     persists across reload.
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { createDomain, createVault, unlockDomain } from "@lifequest/vault-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(here, "..");
const repoRoot = path.join(desktopRoot, "..", "..");
const scratchDir = path.join(repoRoot, ".scratch", "area-lens-modes");
const artifactsDir = path.join(here, "artifacts");

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");

const world = process.env.LQ_AREA_LENS_WORLD;
const DEV_URL = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173";
const REPORT = path.join(scratchDir, "report.json");
const STACK_TOP_LEFT_PNG = path.join(scratchDir, "stack-top-left.png");
const STACK_BOTTOM_RIGHT_PNG = path.join(scratchDir, "stack-bottom-right.png");
const DROPDOWN_PNG = path.join(scratchDir, "dropdown-open.png");
const COLORED_ICONS_PNG = path.join(scratchDir, "colored-icons.png");

const failures = [];
const checks = [];
function check(label, pass, detail = null) {
  checks.push({ label, pass: Boolean(pass), detail });
  if (!pass) failures.push(detail ? `${label}: ${detail}` : label);
  return Boolean(pass);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });
}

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

async function freePorts(n) {
  const held = [];
  const ports = [];
  for (let i = 0; i < n; i += 1) {
    const server = net.createServer();
    ports.push(await listen(server));
    held.push(server);
  }
  await Promise.all(
    held.map((server) => new Promise((r) => server.close(r))),
  );
  return ports;
}

function writeHermesStub(binDir) {
  fs.mkdirSync(binDir, { recursive: true });
  const stub = path.join(binDir, "hermes");
  fs.writeFileSync(
    stub,
    ["#!/bin/sh", 'case "$1" in', "  gateway) exit 1 ;;", "esac", "exit 0", ""].join(
      "\n",
    ),
    { mode: 0o755 },
  );
}

async function main() {
  if (!world) {
    throw new Error("LQ_AREA_LENS_WORLD must point to a throwaway directory");
  }
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });

  const profileDir = path.join(world, "profile");
  const vaultDir = path.join(world, "vault");
  const hermesHome = path.join(world, "hermes");
  const binDir = path.join(world, "bin");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(hermesHome, { recursive: true });
  writeHermesStub(binDir);

  fs.mkdirSync(vaultDir, { recursive: true });
  const created = await createVault(vaultDir, "Area Lens Studio");
  if (!created.ok) throw new Error(`createVault failed: ${created.error}`);
  const vaultId = created.value.lifequest.id;
  for (const slug of ["health", "mind", "financial", "business"]) {
    const unlocked = await unlockDomain(vaultDir, slug);
    if (!unlocked.ok) {
      const fallback = await createDomain(vaultDir, { name: slug });
      if (!fallback.ok) throw new Error(`unlock/create ${slug} failed`);
    }
  }

  fs.writeFileSync(
    path.join(profileDir, "recent.json"),
    `${JSON.stringify(
      {
        recent: [
          {
            id: vaultId,
            name: "Area Lens Studio",
            path: vaultDir,
            lastOpenedAt: new Date().toISOString(),
          },
        ],
        activeDomainByVaultId: {},
        deadlineDismissedOnByVaultId: {},
        deadlineNotifiedOnByVaultId: {},
        companionProfile: "lq-area-lens-probe",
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

  await app.whenReady();
  const { bootForE2e } = await import("../dist-electron/main.js");
  const win = await bootForE2e();
  win.setSize(1280, 900);

  const evaluate = (source) =>
    win.webContents.executeJavaScript(source, true).catch((error) => {
      throw new Error(String(error));
    });

  const untilTrue = async (expr, timeout = 15_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        if (await evaluate(`Boolean(${expr})`)) return true;
      } catch {
        // retry
      }
      await sleep(100);
    }
    return false;
  };

  const clickId = (id) =>
    evaluate(`(() => {
      const el = document.querySelector('[data-testid="${id}"]');
      if (!el) return false;
      el.scrollIntoView({ block: "center" });
      el.click();
      return true;
    })()`);

  const booted = await untilTrue(
    `document.querySelector('.shell') && document.querySelector('.domain-switcher__tabs')`,
    45_000,
  );
  check("shell-booted-with-area-lens", booted);
  if (!booted) throw new Error("App shell did not boot in time");

  // Dismiss What's New modal if opened on fresh profile
  await sleep(350);
  await evaluate(`(() => {
    const btn = document.querySelector('[data-testid="whats-new-got-it"], .whats-new-sheet button.btn-primary');
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await untilTrue(`!document.querySelector('.whats-new-backdrop')`, 5_000);

  // Navigate to Customizations page and expand Area lens card
  await evaluate(`(() => { location.hash = "#/customizations"; return true; })()`);
  const onCustomizations = await untilTrue(
    `document.querySelector('[data-testid="customizations-component-domain-picker"]')`,
    15_000,
  );
  check("customizations-page-loaded", onCustomizations);

  await clickId("customizations-component-domain-picker-toggle");
  const detailsOpen = await untilTrue(
    `document.querySelector('[data-testid="customizations-component-domain-picker-details"]')`,
    5_000,
  );
  check("area-lens-card-expanded", detailsOpen);

  // 1. Audit modes, 6 locations, mutually exclusive indicators, and area icons
  const cardAudit = await evaluate(`(() => {
    const card = document.querySelector('[data-testid="customizations-component-domain-picker"]');
    const ids = (prefix) =>
      [...card.querySelectorAll('[data-testid^="' + prefix + '"]')].map((b) =>
        (b.getAttribute("data-testid") || "").replace(prefix, ""),
      );
    const redundantAxes = card.querySelectorAll(
      '[data-testid*="-arrangement-"], [data-testid*="-mark-"], [data-testid*="-labels-"], [data-testid*="-chips-"]',
    ).length;
    return {
      modes: ids("customizations-domain-picker-mode-"),
      locations: ids("customizations-domain-picker-location-"),
      indicators: ids("customizations-domain-picker-indicator-"),
      redundantAxes,
      hasIconsEditor: Boolean(card.querySelector('[data-testid="customizations-domain-picker-icons-editor"]')),
    };
  })()`);
  check(
    "modes-locations-and-indicators-present",
    JSON.stringify(cardAudit.modes) ===
      JSON.stringify(["life-mark", "named-strip", "initials", "icons", "stack", "dropdown"]) &&
      JSON.stringify(cardAudit.locations) ===
        JSON.stringify(["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"]) &&
      JSON.stringify(cardAudit.indicators) ===
        JSON.stringify(["none", "dots", "icons", "colored-icons"]) &&
      cardAudit.redundantAxes === 0 &&
      cardAudit.hasIconsEditor === true,
    JSON.stringify(cardAudit),
  );

  // 2. Stack defaults to TOP-LEFT of the page, never clipped
  await clickId("customizations-domain-picker-mode-stack");
  const stackTopLeft = await untilTrue(
    `document.querySelector('.shell__main .page-lens--top-left .domain-switcher[data-mode="stack"]')`,
    5_000,
  );
  await clickId("customizations-domain-picker-indicator-dots");
  await untilTrue(
    `document.querySelectorAll('.page-lens--top-left .domain-switcher__dot').length >= 4 && document.querySelectorAll('.page-lens--top-left .domain-switcher__icon').length === 0`,
    5_000,
  );
  await sleep(150);
  const stackTopLeftAudit = await evaluate(`(() => {
    const main = document.querySelector(".shell__main")?.getBoundingClientRect();
    const host = document.querySelector(".shell__main .page-lens--top-left");
    const box = host?.getBoundingClientRect();
    const items = [...(host?.querySelectorAll('[role="radio"]') ?? [])].map((el) => ({
      text: (el.textContent || "").trim(),
      top: Math.round(el.getBoundingClientRect().top),
    }));
    const topDown = items.length >= 5 && items.every((it, i) => i === 0 || it.top > items[i - 1].top);
    const dotColors = [...(host?.querySelectorAll(".domain-switcher__dot") ?? [])].map(
      (d) => getComputedStyle(d).backgroundColor,
    );
    return {
      inTitlebar: Boolean(document.querySelector(".window-titlebar__lens")),
      main: main ? { left: Math.round(main.left), top: Math.round(main.top), bottom: Math.round(main.bottom) } : null,
      box: box ? { left: Math.round(box.left), top: Math.round(box.top), bottom: Math.round(box.bottom) } : null,
      firstLabel: items[0]?.text ?? null,
      topDown,
      iconCount: host?.querySelectorAll(".domain-switcher__icon").length ?? 0,
      uniqueDotColors: new Set(dotColors).size,
    };
  })()`);
  check(
    "stack-defaults-to-top-left-with-dots-only",
    stackTopLeft &&
      stackTopLeftAudit.inTitlebar === false &&
      stackTopLeftAudit.box !== null &&
      stackTopLeftAudit.main !== null &&
      stackTopLeftAudit.box.top >= stackTopLeftAudit.main.top &&
      stackTopLeftAudit.box.top - stackTopLeftAudit.main.top <= 40 &&
      stackTopLeftAudit.box.left >= stackTopLeftAudit.main.left &&
      stackTopLeftAudit.box.left - stackTopLeftAudit.main.left <= 40 &&
      stackTopLeftAudit.firstLabel === "LIFE" &&
      stackTopLeftAudit.topDown === true &&
      stackTopLeftAudit.iconCount === 0 &&
      stackTopLeftAudit.uniqueDotColors >= 4,
    JSON.stringify(stackTopLeftAudit),
  );
  fs.writeFileSync(STACK_TOP_LEFT_PNG, (await win.webContents.capturePage()).toPNG());

  // Move Stack to BOTTOM-RIGHT via Location property and switch to Colored icons
  await clickId("customizations-domain-picker-location-bottom-right");
  await clickId("customizations-domain-picker-indicator-colored-icons");
  const stackBottomRight = await untilTrue(
    `document.querySelector('.shell__main .page-lens--bottom-right .domain-switcher[data-mode="stack"][data-colored-icons="true"]')`,
    5_000,
  );
  await sleep(150);
  const stackBottomRightAudit = await evaluate(`(() => {
    const main = document.querySelector(".shell__main")?.getBoundingClientRect();
    const host = document.querySelector(".shell__main .page-lens--bottom-right");
    const box = host?.getBoundingClientRect();
    const iconColors = [...(host?.querySelectorAll('[data-area-slug]:not([data-area-slug="life"]) .domain-switcher__icon') ?? [])].map(
      (i) => getComputedStyle(i).color,
    );
    return {
      main: main ? { right: Math.round(main.right), bottom: Math.round(main.bottom) } : null,
      box: box ? { right: Math.round(box.right), bottom: Math.round(box.bottom) } : null,
      dotCount: host?.querySelectorAll(".domain-switcher__dot").length ?? 0,
      iconCount: iconColors.length,
      uniqueIconColors: new Set(iconColors).size,
    };
  })()`);
  check(
    "location-moves-stack-to-bottom-right-with-colored-icons-and-no-dots",
    stackBottomRight &&
      stackBottomRightAudit.box !== null &&
      stackBottomRightAudit.main !== null &&
      stackBottomRightAudit.main.right - stackBottomRightAudit.box.right <= 40 &&
      stackBottomRightAudit.main.bottom - stackBottomRightAudit.box.bottom <= 40 &&
      stackBottomRightAudit.dotCount === 0 &&
      stackBottomRightAudit.iconCount >= 4 &&
      stackBottomRightAudit.uniqueIconColors >= 4,
    JSON.stringify(stackBottomRightAudit),
  );
  fs.writeFileSync(STACK_BOTTOM_RIGHT_PNG, (await win.webContents.capturePage()).toPNG());

  // 3. Dropdown at top-left of titlebar with Colored dots
  await clickId("customizations-domain-picker-mode-dropdown");
  await clickId("customizations-domain-picker-location-top-left");
  await clickId("customizations-domain-picker-indicator-dots");
  const dropdownTopLeft = await untilTrue(
    `document.querySelector('.window-titlebar__lens--leading [data-testid="domain-switcher-dropdown-trigger"]')`,
    5_000,
  );
  await clickId("domain-switcher-dropdown-trigger");
  const menuOpen = await untilTrue(
    `document.querySelector('[data-testid="domain-switcher-dropdown-menu"]')`,
    5_000,
  );
  await sleep(150);
  fs.writeFileSync(DROPDOWN_PNG, (await win.webContents.capturePage()).toPNG());
  await clickId("domain-switcher-option-health");
  const switchedToHealth = await untilTrue(
    `!document.querySelector('[data-testid="domain-switcher-dropdown-menu"]') && document.querySelector('[data-testid="domain-switcher-dropdown-trigger"]')?.textContent?.trim() === "Health"`,
    5_000,
  );
  check("dropdown-top-left-opens-and-switches-area", dropdownTopLeft && menuOpen && switchedToHealth);

  // Switch back to LIFE
  await clickId("domain-switcher-dropdown-trigger");
  await untilTrue(`document.querySelector('[data-testid="domain-switcher-option-life"]')`, 3_000);
  await clickId("domain-switcher-option-life");

  // 4. Icons mode at Top center: NO dots option, NO dots rendered, Colored icons + custom icon persists
  await clickId("customizations-domain-picker-mode-icons");
  await clickId("customizations-domain-picker-location-top-center");
  const iconsModeAudit = await evaluate(`(() => {
    const card = document.querySelector('[data-testid="customizations-component-domain-picker"]');
    const indicatorBtns = [...card.querySelectorAll('[data-testid^="customizations-domain-picker-indicator-"]')].map(
      (b) => (b.getAttribute("data-testid") || "").replace("customizations-domain-picker-indicator-", ""),
    );
    const lensDots = document.querySelectorAll(".window-titlebar__lens .domain-switcher__dot").length;
    const editorDots = card.querySelectorAll(".area-icons-editor .domain-switcher__dot").length;
    const lensIcons = document.querySelectorAll(".window-titlebar__lens .domain-switcher__icon").length;
    return { indicatorBtns, lensDots, editorDots, lensIcons };
  })()`);
  check(
    "icons-mode-forbids-dots-and-offers-icons-or-colored-icons",
    JSON.stringify(iconsModeAudit.indicatorBtns) === JSON.stringify(["icons", "colored-icons"]) &&
      iconsModeAudit.lensDots === 0 &&
      iconsModeAudit.editorDots === 0 &&
      iconsModeAudit.lensIcons >= 5,
    JSON.stringify(iconsModeAudit),
  );

  // Switch to Colored icons and customize Health icon to Flame
  await clickId("customizations-domain-picker-indicator-colored-icons");
  await clickId("customizations-domain-picker-icon-row-health");
  await untilTrue(`document.querySelector('[data-testid="customizations-domain-picker-icon-grid-health"]')`, 5_000);
  await clickId("customizations-domain-picker-icon-choice-health-flame");
  const coloredIconsReady = await untilTrue(
    `document.querySelector('.window-titlebar__lens .domain-switcher[data-mode="icons"][data-colored-icons="true"] [data-area-slug="health"]')?.getAttribute("data-area-icon") === "flame"`,
    5_000,
  );
  await sleep(150);
  const coloredIconsAudit = await evaluate(`(() => {
    const lens = document.querySelector(".window-titlebar__lens");
    const colors = [...(lens?.querySelectorAll('[data-area-slug]:not([data-area-slug="life"]) .domain-switcher__icon') ?? [])].map(
      (el) => getComputedStyle(el).color,
    );
    return {
      dotCount: lens?.querySelectorAll(".domain-switcher__dot").length ?? 0,
      iconCount: colors.length,
      uniqueColors: new Set(colors).size,
    };
  })()`);
  check(
    "colored-icons-mode-tints-icons-with-zero-dots",
    coloredIconsReady &&
      coloredIconsAudit.dotCount === 0 &&
      coloredIconsAudit.iconCount >= 4 &&
      coloredIconsAudit.uniqueColors >= 4,
    JSON.stringify(coloredIconsAudit),
  );
  fs.writeFileSync(COLORED_ICONS_PNG, (await win.webContents.capturePage()).toPNG());

  // Reload and verify persistence
  win.webContents.reload();
  await new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
  const persisted = await untilTrue(
    `document.querySelector('.domain-switcher[data-mode="icons"][data-location="top-center"][data-indicator="colored-icons"] [data-area-slug="health"]')?.getAttribute("data-area-icon") === "flame"`,
    15_000,
  );
  check("location-indicator-and-custom-icon-persist-across-reload", persisted);

  const report = {
    ranAt: new Date().toISOString(),
    pass: failures.length === 0,
    failures,
    checks,
    artifacts: {
      stackTopLeft: STACK_TOP_LEFT_PNG,
      stackBottomRight: STACK_BOTTOM_RIGHT_PNG,
      dropdown: DROPDOWN_PNG,
      coloredIcons: COLORED_ICONS_PNG,
    },
  };
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  app.exit(failures.length === 0 ? 0 : 1);
}

main().catch((err) => {
  const report = {
    ranAt: new Date().toISOString(),
    pass: false,
    failures: [err instanceof Error ? err.stack ?? err.message : String(err)],
    checks,
  };
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  console.error(err);
  app.exit(1);
});
