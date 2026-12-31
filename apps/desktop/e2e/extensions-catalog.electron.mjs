/**
 * Extensions catalog & sandboxed dashboard cards E2E rig.
 *
 * Boots the real Electron app (`bootForE2e`) against a throwaway vault and a
 * loopback digital-twin registry (`e2e/twins/extension-registry-twin.mjs`),
 * then proves every invariant in `LAWS/EXTENSIONS.md`:
 *  1. Zero-leak registry fetch (no installed ids sent).
 *  2. Vault-first storage (`.lifequest/extensions/`, never `userData/themes/`).
 *  3. Theme install surfaces cleanly in Customizations Studio themes.
 *  4. Card install + pin renders live vault data inside a sandboxed iframe
 *     (`sandbox="allow-scripts"`, no `allow-same-origin`) with native PinChrome.
 *  5. Security-first updates: `autoUpdate` defaults to `false`; publishing v1.1.0
 *     leaves v1.0.0 installed with an "Update available" banner until opted in.
 *  6. Enabling per-item `autoUpdate` quietly updates to v1.1.0 on check, shows
 *     the changelog notice, hot-updates Home without restart, and Rollback
 *     restores v1.0.0.
 *  7. Official built-in card override replaces Goals when enabled and falls
 *     back to compiled Goals when disabled.
 *  8. Tampered SHA-256 package is refused cleanly with nothing written to disk.
 *
 * Artifacts:
 *  - `e2e/artifacts/extensions-catalog.json`
 *  - `e2e/artifacts/extensions-home-card.png`
 *  - `e2e/artifacts/extensions-catalog-update-available.png`
 *  - `e2e/artifacts/extensions-catalog-autoupdated.png`
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { applyGoalsCommand, createVault, USER_ACTOR } from "@lifequest/vault-core";
import { startExtensionRegistryTwin } from "./twins/extension-registry-twin.mjs";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const artifactsDir = path.join(here, "artifacts");
const DEV_URL = process.env.LIFEQUEST_E2E_URL ?? "http://127.0.0.1:5173";

const REPORT = path.join(artifactsDir, "extensions-catalog.json");
const SHOT_HOME = path.join(artifactsDir, "extensions-home-card.png");
const SHOT_UPDATE_AVAIL = path.join(artifactsDir, "extensions-catalog-update-available.png");
const SHOT_AUTOUPDATED = path.join(artifactsDir, "extensions-catalog-autoupdated.png");

const checks = [];
const failures = [];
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

function writeHermesStub(binDir) {
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(
    path.join(binDir, "hermes"),
    ["#!/bin/sh", 'case "$1" in', "  gateway) exit 1 ;;", "esac", "exit 0", ""].join("\n"),
    { mode: 0o755 },
  );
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
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ features: { session_list: true } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    }),
  );
}

async function waitFor(fn, timeoutMs = 15000, stepMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      /* keep waiting */
    }
    await sleep(stepMs);
  }
  return last;
}

async function saveShot(win, filePath) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(filePath, img.toPNG());
}

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const world = process.env.LQ_EXT_WORLD;
  if (!world) throw new Error("LQ_EXT_WORLD is not set");

  const profileDir = path.join(world, "profile");
  const vaultDir = path.join(world, "vault");
  const hermesHome = path.join(world, "hermes-home");
  const binDir = path.join(world, "bin");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(hermesHome, { recursive: true });
  writeHermesStub(binDir);

  const created = await createVault(vaultDir, "Extensions Studio");
  if (!created.ok) throw new Error(`createVault failed: ${created.error}`);

  // Seed one active goal so the Focus Pulse & Goal Progress cards render real vault data.
  await applyGoalsCommand(
    vaultDir,
    {
      type: "createGoal",
      name: "Ship Extension Catalog",
      domainSlug: "life",
      deadline: "2027-01-15",
      metric: "steps",
      target: 10,
    },
    USER_ACTOR,
  );

  // Mark onboarding complete so Home lands cleanly on the pin board.
  fs.writeFileSync(
    path.join(vaultDir, ".lifequest", "onboarding.json"),
    `${JSON.stringify({ schemaVersion: 1, status: "completed", completedAt: new Date().toISOString() }, null, 2)}\n`,
  );

  fs.writeFileSync(
    path.join(profileDir, "recent.json"),
    `${JSON.stringify(
      {
        recent: [
          {
            id: created.value.lifequest.id,
            name: "Extensions Studio",
            path: vaultDir,
            lastOpenedAt: new Date().toISOString(),
          },
        ],
        activeDomainByVaultId: {},
        deadlineDismissedOnByVaultId: {},
        deadlineNotifiedOnByVaultId: {},
        companionProfile: "lq-ext-probe",
      },
      null,
      2,
    )}\n`,
  );

  const twin = await startExtensionRegistryTwin(path.join(repoRoot, "registry"));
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
    extensionRegistry: { officialUrl: twin.indexUrl, allowHttp: true },
  });
  delete process.env.ELECTRON_RUN_AS_NODE;

  await app.whenReady();
  const { bootForE2e } = await import("../dist-electron/main.js");
  const win = await bootForE2e();
  win.setSize(1360, 880);

  const evalJs = (code) => win.webContents.executeJavaScript(code, true);

  try {
    // 1. Wait for shell + navigate to Customizations.
    const shellUp = await waitFor(() => evalJs(`Boolean(document.querySelector(".shell"))`), 20000);
    check("studio shell boots", shellUp);

    await evalJs(`window.location.hash = "#/customizations"`);
    const catalogLoaded = await waitFor(
      () => evalJs(`Boolean(document.querySelector('[data-testid="catalog-install-focus-pulse"]'))`),
      15000,
    );
    check("catalog lists official packages from twin registry", catalogLoaded);

    // 2. Zero-leak check: registry index requests have no query string or installed IDs.
    const indexRequests = twin.requests.filter((r) => r.url.startsWith("/registry/registry.json"));
    const zeroLeak =
      indexRequests.length > 0 &&
      indexRequests.every((r) => !r.url.includes("?") && !JSON.stringify(r.headers).includes("focus-pulse"));
    check("registry fetch leaks no installed extension ids", zeroLeak, JSON.stringify(indexRequests.map((r) => r.url)));

    // 3. Install Linen Studio theme into vault and verify vault-first storage.
    await evalJs(`document.querySelector('[data-testid="catalog-install-linen-studio"]')?.click()`);
    const themeInstalledUi = await waitFor(
      () => evalJs(`Boolean(document.querySelector('[data-testid="installed-extension-linen-studio"]'))`),
      10000,
    );
    const themeInVault = fs.existsSync(
      path.join(vaultDir, ".lifequest", "extensions", "themes", "linen-studio", "theme.json"),
    );
    const themeNotInUserData = !fs.existsSync(path.join(profileDir, "themes", "linen-studio.json"));
    const themeTileVisible = await waitFor(
      () => evalJs(`Boolean(document.querySelector('[data-testid="customization-ext-linen-studio"]'))`),
      10000,
    );
    check("theme installs inside vault and appears in Studio themes", themeInstalledUi && themeInVault && themeNotInUserData && themeTileVisible, {
      themeInstalledUi,
      themeInVault,
      themeNotInUserData,
      themeTileVisible,
    });

    // 4. Install Focus Pulse card; verify autoUpdate defaults to false.
    await evalJs(`document.querySelector('[data-testid="catalog-install-focus-pulse"]')?.click()`);
    const cardInstalled = await waitFor(
      () => evalJs(`document.querySelector('[data-testid="installed-extension-focus-pulse"]')?.getAttribute('data-auto-update')`),
      10000,
    );
    const cardInVault = fs.existsSync(
      path.join(vaultDir, ".lifequest", "extensions", "cards", "focus-pulse", "card.html"),
    );
    check("card installs inside vault with auto-update OFF by default", cardInstalled === "false" && cardInVault, {
      autoUpdateAttr: cardInstalled,
      cardInVault,
    });

    // 5. Pin Focus Pulse to Home & verify sandboxed iframe renders live vault data.
    await evalJs(`document.querySelector('[data-testid="extension-pin-focus-pulse"]')?.click()`);
    await waitFor(
      () => evalJs(`document.querySelector('[data-testid="extension-pin-focus-pulse"]')?.textContent?.includes("Pinned")`),
      8000,
    );

    // Also install official goal-progress override to test built-in replacement.
    await evalJs(`document.querySelector('[data-testid="catalog-install-goal-progress"]')?.click()`);
    await waitFor(
      () => evalJs(`Boolean(document.querySelector('[data-testid="installed-extension-goal-progress"]'))`),
      10000,
    );

    await evalJs(`window.location.hash = "#/home"`);
    const homeCardInfo = await waitFor(
      () =>
        evalJs(`(() => {
          const card = document.querySelector('[data-testid="extension-card-focus-pulse"]');
          const frame = document.querySelector('[data-testid="extension-card-frame-focus-pulse"]');
          const overrideCard = document.querySelector('[data-testid="extension-card-goal-progress"]');
          if (!card || !frame || !overrideCard) return null;
          const sandbox = frame.getAttribute("sandbox") || "";
          const srcdoc = frame.getAttribute("srcdoc") || "";
          return {
            version: card.getAttribute("data-extension-version"),
            sandbox,
            hasLiveGoal: srcdoc.includes("Ship Extension Catalog"),
            hasCsp: srcdoc.includes("default-src 'none'"),
            hasOverride: Boolean(overrideCard),
          };
        })()`),
      15000,
    );
    check(
      "pinned card renders live vault data in strict opaque sandbox and official override replaces built-in Goals",
      Boolean(
        homeCardInfo &&
          homeCardInfo.version === "1.0.0" &&
          homeCardInfo.sandbox === "" &&
          homeCardInfo.hasLiveGoal &&
          homeCardInfo.hasCsp &&
          homeCardInfo.hasOverride,
      ),
      homeCardInfo,
    );
    await evalJs(`document.querySelector('[data-testid="extension-card-focus-pulse"]')?.scrollIntoView({ block: "center" })`);
    await sleep(450);
    await saveShot(win, SHOT_HOME);

    // 6. Disable official goal-progress override and verify built-in Goals card returns.
    await evalJs(`window.location.hash = "#/customizations"`);
    await waitFor(() => evalJs(`Boolean(document.querySelector('[data-testid="extension-enabled-toggle-goal-progress"]'))`), 10000);
    await evalJs(`document.querySelector('[data-testid="extension-enabled-toggle-goal-progress"]')?.click()`);
    await sleep(300);
    await evalJs(`window.location.hash = "#/home"`);
    const fallbackBuiltIn = await waitFor(
      () =>
        evalJs(`(() => {
          const overrideStillThere = Boolean(document.querySelector('[data-testid="extension-card-goal-progress"]'));
          const builtInPin = document.querySelector('[data-pin-id="sys:goal-progress"]');
          return !overrideStillThere && Boolean(builtInPin);
        })()`),
      10000,
    );
    check("disabling official override falls back to compiled built-in Goals card", fallbackBuiltIn);

    // 7. Publish v1.1.0 of Focus Pulse on twin; check updates while autoUpdate=false.
    const originalCardHtml = fs.readFileSync(
      path.join(repoRoot, "registry", "cards", "focus-pulse", "card.html"),
      "utf8",
    );
    const v110Html = originalCardHtml.replace("Next deadlines", "Next deadlines (v1.1.0)");
    twin.publishPackageUpdate({
      kind: "card",
      id: "focus-pulse",
      version: "1.1.0",
      changelog: "Refreshed deadline header and faster pulse summary.",
      payload: v110Html,
    });

    await evalJs(`window.location.hash = "#/customizations"`);
    await waitFor(() => evalJs(`Boolean(document.querySelector('[data-testid="extensions-check-updates"]'))`), 10000);
    await evalJs(`document.querySelector('[data-testid="extensions-check-updates"]')?.click()`);
    const updateBannerShown = await waitFor(
      () =>
        evalJs(`(() => {
          const banner = document.querySelector('[data-testid="extension-update-available-focus-pulse"]');
          const item = document.querySelector('[data-testid="installed-extension-focus-pulse"]');
          if (!banner || !item) return null;
          return { version: item.getAttribute("data-version"), bannerText: banner.textContent?.trim() };
        })()`),
      10000,
    );
    check(
      "with auto-update OFF, checking updates holds v1.0.0 and shows Update available banner",
      Boolean(updateBannerShown && updateBannerShown.version === "1.0.0" && updateBannerShown.bannerText?.includes("1.1.0")),
      updateBannerShown,
    );
    await evalJs(`document.querySelector('[data-testid="extensions-catalog"]')?.scrollIntoView({ block: "start" })`);
    await sleep(300);
    await saveShot(win, SHOT_UPDATE_AVAIL);

    // 8. Opt Focus Pulse into auto-update; check updates -> auto-updates quietly to v1.1.0 with notice + changelog!
    await evalJs(`document.querySelector('[data-testid="extension-autoupdate-toggle-focus-pulse"]')?.click()`);
    await waitFor(
      () => evalJs(`document.querySelector('[data-testid="installed-extension-focus-pulse"]')?.getAttribute('data-auto-update') === 'true'`),
      8000,
    );
    await evalJs(`document.querySelector('[data-testid="extensions-check-updates"]')?.click()`);
    const autoUpdated = await waitFor(
      () =>
        evalJs(`(() => {
          const notices = document.querySelectorAll('[data-testid="extension-update-notice-focus-pulse"]');
          const item = document.querySelector('[data-testid="installed-extension-focus-pulse"]');
          if (notices.length !== 1 || !item || item.getAttribute("data-version") !== "1.1.0") return null;
          return {
            version: item.getAttribute("data-version"),
            noticeCount: notices.length,
            noticeText: notices[0].textContent?.replace(/\\s+/g, " ").trim(),
          };
        })()`),
      10000,
    );
    check(
      "opting into auto-update updates Focus Pulse quietly to v1.1.0 and notifies with changelog",
      Boolean(
        autoUpdated &&
          autoUpdated.version === "1.1.0" &&
          autoUpdated.noticeText?.includes("1.0.0 → 1.1.0") &&
          autoUpdated.noticeText?.includes("Refreshed deadline header"),
      ),
      autoUpdated,
    );
    await evalJs(`document.querySelector('[data-testid="extensions-catalog"]')?.scrollIntoView({ block: "start" })`);
    await sleep(300);
    await saveShot(win, SHOT_AUTOUPDATED);

    // 9. One-click Rollback restores v1.0.0 cleanly.
    await evalJs(`document.querySelector('[data-testid="extension-notice-rollback-focus-pulse"]')?.click()`);
    const rolledBack = await waitFor(
      () => evalJs(`document.querySelector('[data-testid="installed-extension-focus-pulse"]')?.getAttribute('data-version') === '1.0.0'`),
      10000,
    );
    check("one-click Rollback restores v1.0.0 from vault history", rolledBack);

    // 10. Tampered SHA-256 package is refused cleanly and writes nothing to disk.
    twin.addPackage(
      {
        id: "tampered-card",
        kind: "card",
        name: "Tampered Card",
        version: "1.0.0",
        minAppVersion: "0.5.0",
        author: "Evil",
        description: "Mismatched digest test.",
        changelog: "Bad hash",
        entry: "card.html",
        reads: ["goals"],
        sha256: "0".repeat(64),
        url: "cards/tampered-card/card.html",
      },
      "<div>tampered</div>",
    );
    const tamperedRes = await evalJs(`window.lifequest.extensionsInstall({ kind: "card", id: "tampered-card" })`);
    const tamperedOnDisk = fs.existsSync(
      path.join(vaultDir, ".lifequest", "extensions", "cards", "tampered-card"),
    );
    check(
      "SHA-256 mismatch is refused without writing to vault",
      Boolean(tamperedRes && tamperedRes.ok === false && String(tamperedRes.error).includes("SHA-256") && !tamperedOnDisk),
      { tamperedRes, tamperedOnDisk },
    );
  } finally {
    await twin.close();
  }

  const report = {
    ranAt: new Date().toISOString(),
    pass: failures.length === 0,
    checks,
    failures,
    artifacts: {
      homeCard: SHOT_HOME,
      updateAvailable: SHOT_UPDATE_AVAIL,
      autoUpdated: SHOT_AUTOUPDATED,
    },
  };
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  app.exit(failures.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("[extensions-catalog rig] fatal:", err);
  app.exit(1);
});
