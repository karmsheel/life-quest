/**
 * Drives the real companion module in Electron and turns what the renderer is
 * told into `e2e/artifacts/gateway-silent.json`.
 *
 * Run with the dev server up (`npm run dev`):
 *
 *   npx electron e2e/gateway-silent.electron.mjs
 *
 * WHY THIS RIG EXISTS
 *
 * The companion keeps its status in `current`, and every surface — the chat
 * rail, Settings, the model warning — draws from the copy the renderer was last
 * *told*. `publish()` both stores the status and tells them; assigning `current`
 * directly only does the first. `noteGatewaySilent`, the function that drops a
 * host that stopped answering, used the direct assignment: the app knew the
 * gateway was gone, and every window went on saying "Ready" until something
 * else happened to publish. The operator's first evidence was a chat that
 * failed, with a status bar still claiming the agent was up.
 *
 * This rig proves the listener hears it. It does NOT test a string or a mapper:
 * it puts the module in `ready` through the same attach the chat rigs use,
 * points it at a port this run has already closed, calls a real gateway
 * endpoint, and records the status events the module emitted.
 *
 * THE WAYS THIS COULD FAIL, WRITTEN DOWN BEFORE THE CODE
 *
 *  1. THE RIG NEVER REACHES THE TRANSPORT PATH. The status would be
 *     `disconnected` for some other reason — an ensure that gave up, a
 *     hand-written `current` — and the event stream would prove nothing. The
 *     closed port is this run's own, and the call must fail with the app's
 *     "not answering" sentence, so the assertion names the path.
 *  2. THE ATTACH IS NOT WHAT PUT IT IN READY. `before` must be `"ready"`, read
 *     back from the module, so a run that started unattached cannot pass.
 *  3. THE LISTENER IS THE ONE THE RENDERER USES. It is registered through
 *     `onCompanionStatusChanged`, the same function main forwards to the
 *     renderer, not through a module-private hook.
 *  4. NOTHING LEAKS INTO THE OPERATOR'S MACHINE. The address is a loopback port
 *     this run bound and closed; no Hermes profile, vault, or CLI is touched.
 */
import { build } from "esbuild";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const ARTIFACT = path.join(here, "artifacts/gateway-silent.json");
const BUNDLE = path.join(here, "artifacts/.gateway-silent.bundle.mjs");

/** A port that was open a moment ago and is closed now: nobody listening. */
function closedPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function loadCompanion() {
  fs.mkdirSync(path.dirname(BUNDLE), { recursive: true });
  await build({
    stdin: {
      contents: `export * from ${JSON.stringify(path.join(desktopRoot, "electron/companion.ts"))};`,
      resolveDir: desktopRoot,
      sourcefile: "gateway-silent.entry.ts",
      loader: "ts",
    },
    outfile: BUNDLE,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["electron"],
    logLevel: "silent",
  });
  return import(pathToFileURL(BUNDLE).href);
}

function write(report) {
  fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
  fs.writeFileSync(
    ARTIFACT,
    `${JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2)}\n`,
  );
}

async function main() {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass, detail });

  const companion = await loadCompanion();
  const port = await closedPort();
  add("closedPort", port > 0, `a loopback port this run closed: ${port}`);

  // What the renderer would be told, in order.
  const events = [];
  companion.onCompanionStatusChanged((status) => {
    events.push(status.kind);
  });

  companion.companionAttachToGateway(`http://127.0.0.1:${port}`, "rig-key");
  const before = companion.companionStatus().kind;
  add("before", before === "ready", `attached status before the call: ${before}`);

  // A real call on the real code path: it goes through `gatewayCall`, which is
  // what turns a transport failure into `noteGatewaySilent`.
  const listed = await companion.companionSessionsList();
  const error = listed.ok ? "" : listed.error;
  add(
    "callFailed",
    listed.ok === false && /not answering/.test(error),
    listed.ok ? "the closed-port call succeeded" : `the call answered: ${JSON.stringify(error)}`,
  );

  const after = companion.companionStatus().kind;
  add("after", after === "disconnected", `status after the call: ${after}`);
  add(
    "event",
    events.includes("disconnected"),
    `the renderer was told: ${JSON.stringify(events)}`,
  );

  const pass = checks.every((check) => check.pass);
  write({ pass, port, before, after, events, error, checks });
  return pass ? 0 : 1;
}

app.whenReady().then(async () => {
  let code = 1;
  try {
    code = await main();
  } catch (e) {
    write({ pass: false, error: e instanceof Error ? e.message : String(e), checks: [] });
  }
  app.exit(code);
});
