/**
 * The agent door, mounted as a filesystem — driven against the real app.
 *
 * `bin/mcpfs-mount` is a development affordance, not a shipped feature: it lets an
 * agent in a Linux shell read the door the companion talks to instead of fronting
 * every tool schema in its prompt. That claim is only worth anything if the mount
 * is the app's OWN door over a REAL vault, so this rig boots the real main process
 * (`dist-electron/main.js`) over a throwaway vault and mounts that door.
 *
 * The vault is opened by the app itself: the wrapper seeds `recent.json`, so the
 * boot path the product runs on every launch is the one under test. Nothing here
 * drives the renderer — the door binds when the app opens the vault.
 *
 * Run it through `tests/mcpfs-mount-e2e.test.ts` (which builds the world and
 * spawns this file) — never by hand, because the wrapper owns the vault, the
 * profile, the ports and the artifact path.
 *
 * The ways this can fail, written before the assertions:
 *
 *  1. The mount is up but empty — mcpfs processed no catalog, so `ls tools`
 *     succeeds and says nothing. Asserted by comparing the mounted names to the
 *     door's own `tools/list`, not by counting one of them.
 *  2. The mount lists different tools than the door serves — a stale binary, a
 *     second door on the port, or a mount that survived a previous run.
 *  3. A tool script is not executable, or its `--help` is unreachable: the whole
 *     point is reading one schema on demand, so help that does not answer leaves
 *     the agent guessing.
 *  4. The mounted script answers from somewhere other than this door. Asserted
 *     by calling the same tool twice — once through the mount, once over HTTP —
 *     and requiring the same value.
 *  5. The helper needs the bearer in argv or in the transcript — a token in `ps`
 *     or in the artifact is a defect, not a convenience.
 *  6. Unmount leaves a dead mount behind, so the next run mounts onto a hole.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(here, "..");
const repoRoot = path.resolve(desktopRoot, "..", "..");
const SCRIPT = path.join(repoRoot, "bin", "mcpfs-mount");
const ARTIFACTS = path.join(repoRoot, ".scratch", "mcpfs");
const REPORT = path.join(ARTIFACTS, "verify.json");

const RAW = process.env.MCPFS_E2E;
if (!RAW) {
  console.error("[mcpfs] MCPFS_E2E is not set; run tests/mcpfs-mount-e2e.test.ts");
  app.exit(1);
}
const SPEC = JSON.parse(RAW);
const DOOR = `http://127.0.0.1:${SPEC.localPort}/mcp`;
/**
 * The interpreter for `bin/mcpfs-mount`. It must be real Node: this process is
 * Electron, whose `process.execPath` is the Electron binary, and a global
 * `fetch` there is Chromium's — which needs an app that reached `whenReady`.
 * The wrapper passes its own interpreter for exactly this reason.
 */
const NODE = process.env.MCPFS_NODE || process.execPath;

const failures = [];
const transcript = [];
const step = (message) => console.error(`[mcpfs] ${message}`);
const fail = (message) => {
  failures.push(message);
  console.error(`[mcpfs] FAIL ${message}`);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run a command, record both streams in the transcript, return the result.
 *
 * Asynchronous on purpose: the door this rig mounts lives in THIS process, so a
 * blocking spawn would freeze the server the child is trying to reach and every
 * call would time out rather than fail. (Measured — that is the bug this shape
 * exists to avoid.)
 */
function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...(options.env || {}) },
      cwd: repoRoot,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ status: 1, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      const result = {
        command: [command, ...args].join(" ").replaceAll(repoRoot, "."),
        status: status ?? 1,
        stdout: stdout.trim().slice(0, 4000),
        stderr: stderr.trim().slice(0, 2000),
      };
      transcript.push(result);
      resolve(result);
    });
  });
}

/** The companion bearer the app writes once a vault is open, or null while not. */
function companionToken(userData) {
  const file = path.join(userData, "pairing-secrets", "connected-agent-secrets.json");
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  for (const value of Object.values(parsed.vaults || {})) {
    if (value && typeof value.companionToken === "string" && value.companionToken) return value.companionToken;
  }
  return null;
}

/** The vault opens a beat after boot; the token arrives with the door. */
async function waitForToken(userData, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const token = companionToken(userData);
    if (token) return token;
    await sleep(250);
  }
  return null;
}

/** One JSON-RPC call, answered as the door answers: one SSE `data:` frame. */
async function doorCall(token, method, params = {}) {
  const res = await fetch(DOOR, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const raw = await res.text();
  const frame = raw.split("\n").find((line) => line.startsWith("data: "));
  return JSON.parse(frame ? frame.slice(6) : raw);
}

/** The text payload of one tool result, as the door frames it. */
function resultText(reply) {
  const content = reply && reply.result && reply.result.content;
  if (Array.isArray(content) && content[0] && typeof content[0].text === "string") return content[0].text;
  return JSON.stringify(reply);
}

async function waitForDoor(token, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const reply = await doorCall(token, "tools/list");
      const tools = (reply.result && reply.result.tools) || [];
      if (tools.length > 0) return tools;
      last = "the door answered with no tools";
    } catch (error) {
      last = error.message;
    }
    await sleep(500);
  }
  throw new Error(`the app's door never served on ${DOOR}: ${last}`);
}

async function main() {
  fs.mkdirSync(ARTIFACTS, { recursive: true });

  // The app boots itself from LIFEQUEST_E2E (profile + the two door ports) and
  // opens the seeded recent vault; the wrapper set all three before spawning us.
  step("booting the app");
  const { bootForE2e } = await import("../dist-electron/main.js");
  await bootForE2e();
  step("app up; waiting for the door to bind");

  const token = await waitForToken(SPEC.userData);
  if (!token) {
    fail("the app wrote no companion token for the open vault");
    return finish(token);
  }

  let served = [];
  try {
    served = await waitForDoor(token);
  } catch (error) {
    fail(error.message);
    return finish(token);
  }
  step(`door serves ${served.length} tools`);

  // The mount is the thing under test: run the shipped helper exactly as an
  // agent would, with the port and profile it needs and nothing else.
  const mounted = await run(NODE, [SCRIPT, SPEC.mountDir], {
    env: {
      LIFEQUEST_MCP_PORT: String(SPEC.localPort),
      LIFEQUEST_USER_DATA: SPEC.userData,
      MCPFS_BIN: SPEC.mcpfsBin,
      PATH: `${path.dirname(SPEC.mcpfsBin)}:${process.env.PATH || ""}`,
    },
  });
  if (mounted.status !== 0) {
    fail(`mcpfs-mount exited ${mounted.status}: ${(mounted.stderr || "").trim()}`);
    return finish(token);
  }
  step(`mounted on ${SPEC.mountDir}`);

  // 1 + 2: the same catalog, by name.
  const toolsDir = path.join(SPEC.mountDir, "tools");
  const onDisk = fs.readdirSync(toolsDir).sort();
  const advertised = served.map((tool) => tool.name).sort();
  if (onDisk.length !== advertised.length) {
    fail(`mount lists ${onDisk.length} tools, the door advertises ${advertised.length}`);
  }
  const missing = advertised.filter((name) => !onDisk.includes(name));
  const extra = onDisk.filter((name) => !advertised.includes(name));
  if (missing.length) fail(`mounted tree is missing: ${missing.join(", ")}`);
  if (extra.length) fail(`mounted tree has tools the door does not serve: ${extra.join(", ")}`);

  // 3: one schema, on demand.
  // The scripts are Bash: they call the `mcpfs` helper to encode arguments, so
  // the directory that holds the built binaries has to be on PATH.
  const toolEnv = { PATH: `${path.dirname(SPEC.mcpfsBin)}:${process.env.PATH || ""}` };
  const toolPath = path.join(toolsDir, "get_week");
  const help = await run(toolPath, ["--help"], { env: toolEnv });
  if (help.status !== 0) fail(`get_week --help exited ${help.status}`);
  if (!`${help.stdout}${help.stderr}`.includes("get_week")) fail("get_week --help does not name the tool");

  // 4: the same answer through the mount and over HTTP. The arguments are real
  // ones — this week's Monday and its year — because a call with nothing to
  // resolve proves less than one the engine had to compute. (`get_week` takes
  // both, so this also proves the script's argument encoding, not just stdio.)
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const mondayIso = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(
    monday.getDate(),
  ).padStart(2, "0")}`;
  const args = { monday: mondayIso, year: monday.getFullYear() };
  const viaMount = await run(toolPath, ["--monday", mondayIso, "--year", String(args.year)], { env: toolEnv });
  if (viaMount.status !== 0) {
    fail(`get_week through the mount exited ${viaMount.status}: ${(viaMount.stdout || viaMount.stderr).trim()}`);
  }
  const direct = resultText(await doorCall(token, "tools/call", { name: "get_week", arguments: args }));
  let sameAnswer = false;
  try {
    sameAnswer = JSON.stringify(JSON.parse(viaMount.stdout)) === JSON.stringify(JSON.parse(direct));
  } catch {
    sameAnswer = viaMount.stdout.trim() === direct.trim();
  }
  if (!sameAnswer) fail("the mounted tool and the door disagree about the same call");

  // 6: unmount, and the tree is gone.
  const unmounted = await run(NODE, [SCRIPT, "--umount", SPEC.mountDir]);
  if (unmounted.status !== 0) fail(`--umount exited ${unmounted.status}`);
  if (fs.existsSync(toolsDir)) fail("the mounted tree survived --umount");

  return finish(token, {
    advertised: advertised.length,
    mounted: onDisk.length,
    sample: advertised.slice(0, 10),
    getWeek: viaMount.stdout.slice(0, 1200),
  });
}

/**
 * Write the artifact and leave. Every failure path ends here, because a `return`
 * out of a booted Electron process is a window that never closes and a run that
 * hangs until the driver's timeout instead of reporting what went wrong.
 */
function finish(token, extra = {}) {
  const report = {
    pass: failures.length === 0,
    failures,
    door: DOOR,
    vault: { dir: SPEC.vaultDir, name: SPEC.vaultName },
    tools: extra.advertised
      ? { advertised: extra.advertised, mounted: extra.mounted, sample: extra.sample }
      : { advertised: 0, mounted: 0, sample: [] },
    getWeek: extra.getWeek || "",
    transcript,
  };

  // 5: the bearer must not appear in anything this run keeps.
  if (token && JSON.stringify(report).includes(token)) {
    report.pass = false;
    report.failures.push("the companion bearer leaked into the artifact");
    report.transcript = [
      { command: "(withheld: it carried the companion bearer)", status: 1, stdout: "", stderr: "" },
    ];
  }

  fs.mkdirSync(ARTIFACTS, { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(
    path.join(ARTIFACTS, "verify.md"),
    [
      "# The agent door, mounted",
      "",
      `door: ${report.door}`,
      `vault: ${report.vault.name} (${report.vault.dir})`,
      `tools: ${report.tools.mounted} mounted, ${report.tools.advertised} advertised`,
      "",
      "## Commands",
      "",
      ...report.transcript.map(
        (entry) => `\`\`\`\n$ ${entry.command}\nexit ${entry.status}\n${entry.stdout || entry.stderr}\n\`\`\``,
      ),
      "",
      `verdict: ${report.pass ? "pass" : "FAIL"}`,
      "",
    ].join("\n"),
  );
  console.log(`[mcpfs] ${report.pass ? "pass" : "FAIL"} — ${REPORT}`);
  app.exit(report.pass ? 0 : 1);
}

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

main().catch((error) => {
  fail(error && error.stack ? error.stack : String(error));
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify({ pass: false, failures, transcript }, null, 2)}\n`);
  app.exit(1);
});
