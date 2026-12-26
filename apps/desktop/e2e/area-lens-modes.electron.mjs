/**
 * Real-app E2E rig for the Area lens modes, colored dots, and customizable icons.
 *
 * Boots the real Electron app against a throwaway vault with multiple unlocked
 * areas, navigates to Customizations, and exercises every user-facing feature:
 *  1. Six major modes on the Area lens card (no redundant arrangement/mark/labels/chips/custom).
 *  2. Stack mode anchored cleanly in the bottom-left of the page (no top clipping).
 *  3. Colored dots toggle adding distinct colored dots in front of each area.
 *  4. Dropdown mode as a single rectangular block at the top-left of the title bar
 *     with clickable menu that switches areas.
 *  5. Icons mode with default icons per area and live icon customization under
 *     component settings, persisting across reload.
 *  6. Life mark mode with colored dots enabled, keeping every area name unclipped.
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
const STACK_PNG = path.join(scratchDir, "stack-bottom-left.png");
const DROPDOWN_PNG = path.join(scratchDir, "dropdown-open.png");
const ICONS_PNG = path.join(scratchDir, "icons-and-settings.png");
const LIFEMARK_PNG = path.join(scratchDir, "life-mark-dots.png");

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

  // Dismiss the What's New sheet if a fresh profile opened it
  await sleep(350);
  await evaluate(`(() => {
    const btn = document.querySelector('[data-testid="whats-new-got-it"], .whats-new-sheet button.btn-primary');
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  await untilTrue(`!document.querySelector('.whats-new-backdrop')`, 5_000);

  // Navigate to Customizations page
  await evaluate(`(() => { location.hash = "#/customizations"; return true; })()`);
  const onCustomizations = await untilTrue(
    `document.querySelector('[data-testid="customizations-component-domain-picker"]')`,
    15_000,
  );
  check("customizations-page-loaded", onCustomizations);

  // Expand the Area lens card
  await clickId("customizations-component-domain-picker-toggle");
  const detailsOpen = await untilTrue(
    `document.querySelector('[data-testid="customizations-component-domain-picker-details"]')`,
    5_000,
  );
  check("area-lens-card-expanded", detailsOpen);

  // 1. Audit modes and removed redundant axes
  const cardAudit = await evaluate(`(() => {
    const card = document.querySelector('[data-testid="customizations-component-domain-picker"]');
    const cr = card.getBoundingClientRect();
    const modeButtons = [...card.querySelectorAll('[data-testid^="customizations-domain-picker-mode-"]')];
    const modeIds = modeButtons.map((b) =>
      (b.getAttribute("data-testid") || "").replace("customizations-domain-picker-mode-", ""),
    );
    const modesFit = modeButtons.every((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.left >= cr.left - 1 && r.right <= cr.right + 1;
    });
    const redundantAxes = card.querySelectorAll(
      '[data-testid*="-arrangement-"], [data-testid*="-mark-"], [data-testid*="-labels-"], [data-testid*="-chips-"]',
    ).length;
    const hasDotsToggle = Boolean(card.querySelector('[data-testid="customizations-domain-picker-dots"]'));
    const hasIconsEditor = Boolean(card.querySelector('[data-testid="customizations-domain-picker-icons-editor"]'));
    const defaultHealthIcon = card
      .querySelector('[data-testid="customizations-domain-picker-icon-row-health"]')
      ?.getAttribute("data-icon-id");
    return { modeIds, modesFit, redundantAxes, hasDotsToggle, hasIconsEditor, defaultHealthIcon };
  })()`);

  check(
    "six-major-modes-without-redundant-axes",
    JSON.stringify(cardAudit.modeIds) ===
      JSON.stringify(["life-mark", "named-strip", "initials", "icons", "stack", "dropdown"]) &&
      cardAudit.modesFit === true &&
      cardAudit.redundantAxes === 0 &&
      cardAudit.hasDotsToggle === true &&
      cardAudit.hasIconsEditor === true &&
      cardAudit.defaultHealthIcon === "heart-pulse",
    JSON.stringify(cardAudit),
  );

  // 2. Stack mode -> anchored bottom-left of the page, never cut off at top
  await clickId("customizations-domain-picker-mode-stack");
  const stackMounted = await untilTrue(
    `document.querySelector('.shell__main .page-lens-stack .domain-switcher[data-mode="stack"]')`,
    5_000,
  );
  await sleep(150);
  const stackAudit = await evaluate(`(() => {
    const main = document.querySelector(".shell__main")?.getBoundingClientRect();
    const host = document.querySelector(".shell__main .page-lens-stack");
    const box = host?.getBoundingClientRect();
    const inTitlebar = Boolean(document.querySelector(".window-titlebar__lens"));
    const items = [...(host?.querySelectorAll('[role="radio"]') ?? [])].map((el) => ({
      text: (el.textContent || "").trim(),
      top: Math.round(el.getBoundingClientRect().top),
    }));
    const topDown = items.length >= 5 && items.every((it, i) => i === 0 || it.top > items[i - 1].top);
    return {
      inTitlebar,
      main: main ? { left: Math.round(main.left), top: Math.round(main.top), bottom: Math.round(main.bottom) } : null,
      box: box ? { left: Math.round(box.left), top: Math.round(box.top), bottom: Math.round(box.bottom), height: Math.round(box.height) } : null,
      firstLabel: items[0]?.text ?? null,
      count: items.length,
      topDown,
    };
  })()`);

  check(
    "stack-placed-bottom-left-of-page-without-clipping",
    stackMounted &&
      stackAudit.inTitlebar === false &&
      stackAudit.box !== null &&
      stackAudit.main !== null &&
      stackAudit.box.top >= stackAudit.main.top &&
      stackAudit.box.bottom <= stackAudit.main.bottom &&
      stackAudit.box.left >= stackAudit.main.left &&
      stackAudit.box.left - stackAudit.main.left <= 40 &&
      stackAudit.main.bottom - stackAudit.box.bottom <= 40 &&
      stackAudit.firstLabel === "LIFE" &&
      stackAudit.topDown === true,
    JSON.stringify(stackAudit),
  );

  // Turn Colored dots ON while in Stack mode and capture screenshot
  await clickId("customizations-domain-picker-dots");
  const dotsOnStack = await untilTrue(
    `document.querySelectorAll('.page-lens-stack .domain-switcher__dot').length >= 4`,
    5_000,
  );
  await sleep(150);
  const stackDotColors = await evaluate(`(() => {
    const dots = [...document.querySelectorAll('.page-lens-stack .domain-switcher__dot')];
    return dots.map((d) => ({
      slug: d.getAttribute("data-area-dot"),
      bg: getComputedStyle(d).backgroundColor,
    }));
  })()`);
  const uniqueStackColors = new Set(stackDotColors.map((d) => d.bg));
  check(
    "colored-dots-visible-and-distinct-in-stack",
    dotsOnStack &&
      stackDotColors.length >= 4 &&
      stackDotColors.every((d) => d.bg && d.bg !== "rgba(0, 0, 0, 0)") &&
      uniqueStackColors.size >= 4,
    JSON.stringify(stackDotColors),
  );
  fs.writeFileSync(STACK_PNG, (await win.webContents.capturePage()).toPNG());

  // 3. Dropdown mode -> top-left rectangular block in titlebar, opens menu & switches area
  await clickId("customizations-domain-picker-mode-dropdown");
  const dropdownMounted = await untilTrue(
    `document.querySelector('.window-titlebar__lens--leading [data-testid="domain-switcher-dropdown-trigger"]')`,
    5_000,
  );
  await sleep(150);
  const dropdownPosAudit = await evaluate(`(() => {
    const bar = document.querySelector(".window-titlebar")?.getBoundingClientRect();
    const rail = document.querySelector(".nav-rail")?.getBoundingClientRect();
    const trigger = document.querySelector('[data-testid="domain-switcher-dropdown-trigger"]');
    const tb = trigger?.getBoundingClientRect();
    return {
      railRight: rail ? Math.round(rail.right) : null,
      barTop: bar ? Math.round(bar.top) : null,
      barBottom: bar ? Math.round(bar.bottom) : null,
      trigger: tb
        ? {
            left: Math.round(tb.left),
            top: Math.round(tb.top),
            bottom: Math.round(tb.bottom),
            width: Math.round(tb.width),
            height: Math.round(tb.height),
          }
        : null,
      label: trigger?.textContent?.trim() ?? null,
    };
  })()`);
  check(
    "dropdown-sits-top-left-in-titlebar",
    dropdownMounted &&
      dropdownPosAudit.trigger !== null &&
      dropdownPosAudit.railRight !== null &&
      dropdownPosAudit.trigger.left >= dropdownPosAudit.railRight &&
      dropdownPosAudit.trigger.left <= dropdownPosAudit.railRight + 32 &&
      dropdownPosAudit.trigger.top >= 0 &&
      dropdownPosAudit.trigger.bottom <= (dropdownPosAudit.barBottom ?? 40) + 2 &&
      dropdownPosAudit.label === "LIFE",
    JSON.stringify(dropdownPosAudit),
  );

  // Open dropdown menu, capture screenshot, then select Health
  await clickId("domain-switcher-dropdown-trigger");
  const menuOpen = await untilTrue(
    `document.querySelector('[data-testid="domain-switcher-dropdown-menu"]')`,
    5_000,
  );
  await sleep(150);
  const menuDotsCount = await evaluate(
    `document.querySelectorAll('[data-testid="domain-switcher-dropdown-menu"] .domain-switcher__dot').length`,
  );
  check("dropdown-menu-opens-with-colored-dots", menuOpen && menuDotsCount >= 4, JSON.stringify({ menuOpen, menuDotsCount }));
  fs.writeFileSync(DROPDOWN_PNG, (await win.webContents.capturePage()).toPNG());

  await clickId("domain-switcher-option-health");
  const switchedToHealth = await untilTrue(
    `!document.querySelector('[data-testid="domain-switcher-dropdown-menu"]') && document.querySelector('[data-testid="domain-switcher-dropdown-trigger"]')?.textContent?.trim() === "Health" && Boolean(document.querySelector('[data-testid="domain-switcher-dropdown-trigger"] .domain-switcher__dot'))`,
    5_000,
  );
  check("dropdown-selects-area-and-shows-dot", switchedToHealth);

  // Switch back to LIFE via dropdown so remaining checks start on LIFE
  await clickId("domain-switcher-dropdown-trigger");
  await untilTrue(`document.querySelector('[data-testid="domain-switcher-option-life"]')`, 3_000);
  await clickId("domain-switcher-option-life");
  await untilTrue(
    `document.querySelector('[data-testid="domain-switcher-dropdown-trigger"]')?.textContent?.trim() === "LIFE"`,
    5_000,
  );

  // 4. Icons mode + customize Health icon from default heart-pulse to flame
  await clickId("customizations-domain-picker-mode-icons");
  const iconsMounted = await untilTrue(
    `document.querySelector('.window-titlebar__lens .domain-switcher[data-mode="icons"]') && document.querySelectorAll('.domain-switcher .domain-switcher__icon').length >= 5`,
    5_000,
  );
  const initialHealthLensIcon = await evaluate(
    `document.querySelector('.domain-switcher [data-area-slug="health"]')?.getAttribute("data-area-icon")`,
  );
  check(
    "icons-mode-uses-default-icons",
    iconsMounted && initialHealthLensIcon === "heart-pulse",
    JSON.stringify({ iconsMounted, initialHealthLensIcon }),
  );

  // Change Health's icon in component settings
  await clickId("customizations-domain-picker-icon-row-health");
  const gridOpen = await untilTrue(
    `document.querySelector('[data-testid="customizations-domain-picker-icon-grid-health"]')`,
    5_000,
  );
  await clickId("customizations-domain-picker-icon-choice-health-flame");
  const healthUpdated = await untilTrue(
    `document.querySelector('.domain-switcher [data-area-slug="health"]')?.getAttribute("data-area-icon") === "flame"`,
    5_000,
  );
  check("custom-area-icon-updates-lens-live", gridOpen && healthUpdated);
  await sleep(150);
  fs.writeFileSync(ICONS_PNG, (await win.webContents.capturePage()).toPNG());

  // Reload and confirm mode, colored dots, and custom area icon persist
  win.webContents.reload();
  await new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
  const persisted = await untilTrue(
    `document.querySelector('.domain-switcher[data-mode="icons"][data-dots="true"] [data-area-slug="health"]')?.getAttribute("data-area-icon") === "flame"`,
    15_000,
  );
  check("mode-dots-and-custom-icon-persist-across-reload", persisted);

  // 5. Life mark mode with Colored dots ON — no area name clipped
  await evaluate(`(() => { location.hash = "#/customizations"; return true; })()`);
  await untilTrue(
    `document.querySelector('[data-testid="customizations-domain-picker-mode-life-mark"]')`,
    10_000,
  );
  await clickId("customizations-domain-picker-mode-life-mark");
  const lifeMarkReady = await untilTrue(
    `document.querySelector('.window-titlebar__lens .domain-switcher[data-mode="life-mark"][data-dots="true"]')`,
    5_000,
  );
  await sleep(200);
  const lifeMarkAudit = await evaluate(`(() => {
    const names = [...document.querySelectorAll('.window-titlebar__lens .domain-switcher__side .domain-switcher__name')];
    const dots = document.querySelectorAll('.window-titlebar__lens .domain-switcher__dot').length;
    const clipped = names
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => ({ text: el.textContent, scroll: el.scrollWidth, client: el.clientWidth }));
    return { dots, count: names.length, clipped };
  })()`);
  check(
    "life-mark-with-colored-dots-unclipped",
    lifeMarkReady && lifeMarkAudit.dots >= 4 && lifeMarkAudit.clipped.length === 0,
    JSON.stringify(lifeMarkAudit),
  );
  fs.writeFileSync(LIFEMARK_PNG, (await win.webContents.capturePage()).toPNG());

  const report = {
    ranAt: new Date().toISOString(),
    pass: failures.length === 0,
    failures,
    checks,
    artifacts: {
      stack: STACK_PNG,
      dropdown: DROPDOWN_PNG,
      icons: ICONS_PNG,
      lifeMark: LIFEMARK_PNG,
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
