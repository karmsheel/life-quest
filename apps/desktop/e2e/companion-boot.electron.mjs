/**
 * The companion at boot: does the app wait for an agent, and what answers when
 * Hermes cannot?
 *
 * Why this exists. The studio used to be gated on the companion: `AppRoutes`
 * held the whole app behind a "LifeQuest companion" card until an agent
 * answered `ready`. On a machine without Hermes — every new user's machine, and
 * an existing user's after an uninstall — the card offered Recheck and an
 * install link, and the operator could not reach their own vault behind it.
 *
 * The product rule now (LAWS/COMPANION.md): the app does not wait for a
 * companion, Pi is the built-in agent every vault has, and an automatically
 * chosen Hermes that cannot start falls back to Pi at boot and on vault open.
 * The failed agent stays bound to the vault, so connecting it is one switch in
 * Settings, not a re-add.
 *
 * What this rig proves, against the real main process, preload and renderer:
 *
 *   A. A fresh profile with no endpoint and no Hermes CLI reaches the studio.
 *      The rail says the built-in companion needs a model, with a link to
 *      Settings — and no "LifeQuest companion" card is anywhere on screen.
 *   B. A vault bound to Hermes, on a machine with no Hermes CLI, boots onto Pi.
 *      The dashboard is up, the active agent is Pi and ready, the rail carries
 *      the refused CLI's own sentence, and the vault still lists Hermes as a
 *      bound agent (so it can be connected later).
 *
 * The world is hermetic: a throwaway `LIFEQUEST_E2E` profile and vault made with
 * the real `createVault`, a throwaway `HERMES_HOME`, a PATH with every real
 * `hermes` removed, a fake OpenAI-compatible endpoint on loopback, and MCP doors
 * moved to free ports.
 *
 * Artifacts:
 *   e2e/artifacts/companion-boot.json           the report
 *   e2e/artifacts/companion-boot-unconfigured.png  the studio on an unconfigured Pi
 *   e2e/artifacts/companion-boot-fallback.png      the studio after Hermes fell back
 *
 * Run by `tests/companion-boot-e2e.test.ts` through the shared bench wrapper:
 *   /root/.local/bin/lifequest-e2e <checkout> tests/companion-boot-e2e.test.ts
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { createVault } from "@lifequest/vault-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(here, "..");
const artifactsDir = path.join(here, "artifacts");
const REPORT = path.join(artifactsDir, "companion-boot.json");
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";

/** The model the fake endpoint offers, and the one the rig pins on Pi. */
const MODEL = "rig-model";
/** A Hermes profile name no real install has. */
const PROFILE = "lq-companion-boot";
/** Driver watchdog: never leave the wrapper with a hung Electron process. */
const DRIVER_WATCHDOG_MS = 200_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function note(message) {
  console.error(`[companion-boot] ${message}`);
}

/** One port nothing is listening on right now, asked by binding it. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/** The app's two MCP doors, off the product's ports and every other rig's. */
async function freePorts(count) {
  const ports = [];
  for (let i = 0; i < count; i += 1) ports.push(await freePort());
  return ports;
}

/**
 * A fake OpenAI-compatible endpoint.
 *
 * The built-in companion reaches `ready` by probing `GET /models`; no turn is
 * run here, so a model list is the whole surface this rig needs.
 */
function startFakeEndpoint() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push({ method: req.method, path: url.pathname });
    if (req.method === "GET" && url.pathname === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model" }] }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, requests, port: server.address().port }),
    );
  });
}

/**
 * The screen, as the operator reads it.
 *
 * `setupCard` and `recheck` are the old gate's fingerprints: the card's heading
 * and the control it kept while the companion was not ready. Their absence is
 * half of this rig's claim.
 */
const SAMPLE = `(() => {
  const text = (el) => ((el && el.textContent) || "").trim();
  const railNotes = Array.from(document.querySelectorAll(".chats-rail__error p"))
    .map((el) => text(el))
    .filter(Boolean);
  return {
    hash: (window.location && window.location.hash) || "",
    dashboard: Boolean(document.querySelector(".home-dashboard")),
    welcomeCard: Boolean(document.querySelector(".welcome-card")),
    setupHeading: text(document.querySelector(".welcome-card h1")),
    recheck: text(document.querySelector(".welcome-actions .btn")),
    railNotes,
    railFallback: text(document.querySelector(".chats-rail__error--fallback p")) || null,
    chatsRail: Boolean(document.querySelector(".chats-rail")),
    overflow: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    },
  };
})()`;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });

  const world = fs.mkdtempSync(path.join(os.tmpdir(), "lq-companion-boot-"));
  const profileDir = path.join(world, "profile");
  const vaultDir = path.join(world, "vault");
  const hermesHome = path.join(world, "hermes-home");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(hermesHome, { recursive: true });
  fs.mkdirSync(vaultDir, { recursive: true });

  const created = await createVault(vaultDir, "Companion Boot");
  if (!created.ok) throw new Error(`createVault failed: ${created.error}`);

  /*
   * The recent vault is what makes the renderer open the studio the way a
   * normal launch does. No `harness` key: this install has never chosen, which
   * is exactly the fresh-machine path the registry resolves by probing.
   */
  fs.writeFileSync(
    path.join(profileDir, "recent.json"),
    `${JSON.stringify(
      {
        recent: [
          {
            id: created.value.lifequest.id,
            name: "Companion Boot",
            path: vaultDir,
            lastOpenedAt: new Date().toISOString(),
          },
        ],
        activeDomainByVaultId: {},
        deadlineDismissedOnByVaultId: {},
        deadlineNotifiedOnByVaultId: {},
        companionProfile: PROFILE,
      },
      null,
      2,
    )}\n`,
  );

  const endpoint = await startFakeEndpoint();
  const baseUrl = `http://127.0.0.1:${endpoint.port}/v1`;
  const [mcpLocalPort, mcpInvitePort] = await freePorts(2);

  // The probe must not find the operator's Hermes: no CLI on PATH, no home it
  // could read. `needs_install` is the failure a machine without Hermes has.
  process.env.HERMES_HOME = hermesHome;
  process.env.PATH = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((dir) => dir && !fs.existsSync(path.join(dir, "hermes")))
    .join(path.delimiter);
  process.env.VITE_DEV_SERVER_URL = DEV_SERVER_URL;
  process.env.LIFEQUEST_E2E = JSON.stringify({
    userData: profileDir,
    showWindow: true,
    mcpPorts: { local: mcpLocalPort, invite: mcpInvitePort },
  });
  delete process.env.ELECTRON_RUN_AS_NODE;

  const report = {
    pass: false,
    failures: [],
    world: { vaultDir, profileDir, baseUrl, hermesCliRemoved: true },
    states: {},
    screenshots: [],
    notes: [],
  };
  const fail = (message) => {
    report.failures.push(message);
    note(`FAIL ${message}`);
  };

  const watchdog = setTimeout(() => {
    note(`no verdict after ${DRIVER_WATCHDOG_MS}ms; exiting`);
    try {
      fs.writeFileSync(REPORT, `${JSON.stringify({ ...report, pass: false, timedOut: true }, null, 2)}\n`);
    } catch {
      /* nothing to write to */
    }
    app.exit(1);
  }, DRIVER_WATCHDOG_MS);

  try {
    await app.whenReady();
    const { bootForE2e } = await import("../dist-electron/main.js");
    const win = await bootForE2e();
    const js = (code) => win.webContents.executeJavaScript(code, true);

    const waitFor = async (label, predicate, timeoutMs = 90_000, intervalMs = 100) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          if (await predicate()) return true;
        } catch {
          // A reload destroys the execution context; retry until it is back.
        }
        await sleep(intervalMs);
      }
      throw new Error(`timed out waiting for ${label}`);
    };

    const sample = () => js(SAMPLE);
    const shot = async (name) => {
      win.showInactive();
      // The pointer can be resting over the window strip on this display, and
      // the theme menu opens on hover — a popover would cover the very corner
      // the evidence is about. Park the pointer on the page and close anything
      // it opened before the frame.
      win.webContents.sendInputEvent({ type: "mouseMove", x: 12, y: 420 });
      await sleep(150);
      await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
      await sleep(300);
      const image = await win.webContents.capturePage();
      const file = path.join(artifactsDir, `companion-boot-${name}.png`);
      fs.writeFileSync(file, image.toPNG());
      report.screenshots.push(file);
      return file;
    };

    await waitFor("the preload bridge", async () => Boolean(await js("Boolean(window.lifequest)")), 30_000, 50);
    await waitFor(
      "the studio to open with no companion configured",
      async () => Boolean(await js("Boolean(document.querySelector('.home-dashboard'))")),
    );
    // The studio comes first, the agent's verdict lands a moment later, and the
    // rail paints from it. Sample once both are on screen — a notice behind a
    // status that has not landed is not something an operator can read either.
    await waitFor(
      "Pi's setup status",
      async () =>
        Boolean(
          await js("window.lifequest.companionStatus().then((s) => s && s.kind === 'needs_setup')"),
        ),
    );
    await waitFor(
      "the rail's companion notice",
      async () => Boolean(await js("Boolean(document.querySelector('.chats-rail__error p'))")),
    );

    // ── A. A fresh profile reaches the studio on an unconfigured Pi ─────────
    const unconfigured = await sample();
    const unconfiguredStatus = await js("window.lifequest.companionStatus()");
    const unconfiguredHarnesses = await js(
      "window.lifequest.companionHarnesses().then((rows) => rows.map((r) => ({ id: r.id, active: r.active })))",
    );
    report.states.unconfigured = {
      screen: unconfigured,
      status: unconfiguredStatus,
      harnesses: unconfiguredHarnesses,
      screenshot: await shot("unconfigured"),
    };

    if (!unconfigured.dashboard) fail("A: the dashboard did not render with Pi unconfigured");
    if (unconfigured.setupHeading === "LifeQuest companion") {
      fail("A: the companion gate is still the boot surface");
    }
    if (unconfigured.recheck === "Recheck") fail("A: the gate's Recheck control is on screen");
    if (unconfiguredStatus?.kind !== "needs_setup") {
      fail(`A: Pi's status is ${JSON.stringify(unconfiguredStatus?.kind)}, not needs_setup`);
    }
    if (!unconfigured.railNotes.some((line) => /model/i.test(line))) {
      fail(`A: the rail does not say Pi needs a model: ${JSON.stringify(unconfigured.railNotes)}`);
    }
    if (!unconfiguredHarnesses.some((row) => row.id === "pi" && row.active)) {
      fail(`A: Pi is not the active agent: ${JSON.stringify(unconfiguredHarnesses)}`);
    }

    // ── B. Configure Pi, bind Hermes to the vault, then boot on Hermes ──────
    const prepared = await js(`(async () => {
      const api = window.lifequest;
      const saved = await api.companionPiSettingsSave({
        baseUrl: ${JSON.stringify(baseUrl)},
        model: ${JSON.stringify(MODEL)},
        providerName: "Rig endpoint",
      });
      const added = await api.vaultAgentsAddHermes({
        mode: "fresh",
        name: ${JSON.stringify("lq-companion-boot-hermes")},
      });
      const bound = added && added.ok ? added.value : null;
      const switched = await api.companionUseHarness("hermes");
      return {
        saved: saved && saved.kind,
        added: Boolean(added && added.ok),
        addedError: added && !added.ok ? added.error : null,
        boundProfile: bound ? bound.hermesProfile : null,
        switched: switched && switched.kind,
      };
    })()`);
    report.states.prepared = prepared;

    if (prepared.saved !== "ready") fail(`B: saving the Pi endpoint answered ${JSON.stringify(prepared.saved)}`);
    if (!prepared.added) fail(`B: the vault would not take a Hermes agent: ${prepared.addedError}`);
    if (prepared.switched !== "needs_install") {
      fail(`B: switching to Hermes answered ${JSON.stringify(prepared.switched)}, not needs_install`);
    }

    // Reload: the world now boots with a recent vault whose binding is Hermes,
    // and no CLI on the machine. This is the reported stuck launch.
    const loaded = new Promise((resolve) => win.webContents.once("did-finish-load", resolve));
    win.webContents.reload();
    await loaded;

    await waitFor(
      "the studio to open with Hermes unavailable",
      async () => Boolean(await js("Boolean(document.querySelector('.home-dashboard'))")),
    );
    try {
      await waitFor(
        "the Hermes-to-Pi fallback to settle",
        async () =>
          Boolean(
            await js(
              "window.lifequest.companionStatus().then((s) => s && s.kind === 'ready' && s.harness === 'pi' && Boolean(s.fallback))",
            ),
          ),
      );
    } catch (error) {
      // A timed-out fallback is the failure this rig exists to catch; record
      // what the app actually settled on instead of only the timeout.
      try {
        report.states.fallbackDebug = {
          screen: await sample(),
          status: await js("window.lifequest.companionStatus()"),
          harnesses: await js(
            "window.lifequest.companionHarnesses().then((rows) => rows.map((r) => ({ id: r.id, active: r.active })))",
          ),
          binding: await js(
            "window.lifequest.vaultAgentsGet().then((state) => state && state.binding ? state.binding : null)",
          ),
        };
      } catch (readError) {
        report.states.fallbackDebug = {
          readError: readError instanceof Error ? readError.message : String(readError),
        };
      }
      throw error;
    }

    const fallback = await sample();
    const fallbackStatus = await js("window.lifequest.companionStatus()");
    const fallbackHarnesses = await js(
      "window.lifequest.companionHarnesses().then((rows) => rows.map((r) => ({ id: r.id, active: r.active })))",
    );
    const binding = await js(
      "window.lifequest.vaultAgentsGet().then((state) => state && state.binding ? state.binding : null)",
    );
    report.states.fallback = {
      screen: fallback,
      status: fallbackStatus,
      harnesses: fallbackHarnesses,
      binding,
      screenshot: await shot("fallback"),
    };

    if (!fallback.dashboard) fail("B: the studio did not open after the fallback");
    if (fallback.setupHeading === "LifeQuest companion") {
      fail("B: the companion gate replaced the studio");
    }
    if (fallback.recheck === "Recheck") fail("B: the gate's Recheck control is on screen");
    if (fallbackStatus?.kind !== "ready" || fallbackStatus?.harness !== "pi") {
      fail(`B: the answering agent is ${JSON.stringify({ kind: fallbackStatus?.kind, harness: fallbackStatus?.harness })}`);
    }
    if (fallbackStatus?.fallback?.harness !== "hermes") {
      fail(`B: the fallback does not name Hermes: ${JSON.stringify(fallbackStatus?.fallback)}`);
    }
    if (!String(fallbackStatus?.fallback?.message ?? "").includes("Hermes CLI")) {
      fail(`B: the fallback lost the CLI's sentence: ${JSON.stringify(fallbackStatus?.fallback?.message)}`);
    }
    if (!fallback.railFallback || !fallback.railFallback.includes("Pi is answering")) {
      fail(`B: the rail does not name the fallback: ${JSON.stringify(fallback.railFallback)}`);
    }
    if (!fallback.railFallback || !fallback.railFallback.includes("Hermes CLI")) {
      fail(`B: the rail does not carry the failed CLI's sentence: ${JSON.stringify(fallback.railFallback)}`);
    }
    if (!fallbackHarnesses.some((row) => row.id === "hermes" && !row.active)) {
      fail(`B: Hermes is no longer offered to the vault: ${JSON.stringify(fallbackHarnesses)}`);
    }
    if (binding?.harness !== "pi") fail(`B: the vault's binding is ${JSON.stringify(binding?.harness)}, not pi`);
    if (!binding?.hermesProfile) fail("B: the fallback dropped the vault's Hermes agent");

    report.pass = report.failures.length === 0;
  } catch (error) {
    fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
  } finally {
    clearTimeout(watchdog);
    fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    endpoint.server.close();
    note(`wrote ${REPORT}`);
    app.exit(report.pass ? 0 : 1);
  }
}

main();
