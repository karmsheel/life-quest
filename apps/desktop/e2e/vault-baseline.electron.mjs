/**
 * The vault's "changed on disk" baseline, driven in the app's own main process.
 *
 * Run:
 *
 *   node e2e/vault-baseline.electron.mjs
 *
 * Exit code 0 = every invariant held; `e2e/artifacts/vault-baseline.json` is the
 * repeatable artifact.
 *
 * The reported bug: the operator got "Files changed on disk" with a Reload
 * button after a chat turn that ticked a task, on a vault nobody else had
 * touched. The focus check (`detectExternalDoctrineChanges`) compares tracked
 * files against a baseline; the IPC write door re-baselined after its own
 * writes, and the MCP door — the companion's only way to write — did not. So the
 * app's own writes to `.lifequest/map.json` and `about.md` read as somebody
 * else's edits, every time.
 *
 * The ways this can fail, written before the assertions:
 *
 *  1. The agent door's own write is reported as an outside edit (the bug).
 *  2. The signal is dead — a genuine outside edit is no longer reported, so the
 *     operator is never told the page is older than the files.
 *  3. A missing tracked file is dropped instead of reported (the vault lost a
 *     doctrine file: the page is stale and nothing says so).
 *  4. A sync client or editor that re-touches a file without changing a byte is
 *     reported as a change (mtime-only churn the operator can do nothing about).
 *  5. Re-baselining does not clear what it just read (a prompt that cannot be
 *     satisfied by a reload).
 *  6. Deleting an archived area leaves its removed doctrine files in the
 *     baseline, so the next focus reports the app's own delete.
 *
 * Electron's main process cannot import the app's TypeScript, so the modules
 * under test are bundled with the same esbuild call `dev.mjs` uses for main,
 * then imported.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "electron";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const artifactsDir = path.join(here, "artifacts");
const userDataDir = path.join(artifactsDir, "userdata", "vault-baseline");
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const BUNDLE = path.join(artifactsDir, ".vault-baseline.bundle.mjs");

/**
 * The companion's profile and CLI probes must never reach the operator's real
 * `~/.hermes` and its running host: this rig opens a vault, which applies the
 * vault's agent binding, and that probes for the CLI. A throwaway home and a
 * PATH without `hermes` keep the run off the operator's install.
 */
const HERMES_HOME = path.join(userDataDir, "baseline-hermes-home");
fs.rmSync(HERMES_HOME, { recursive: true, force: true });
fs.mkdirSync(HERMES_HOME, { recursive: true });
process.env.HERMES_HOME = HERMES_HOME;
process.env.PATH = (process.env.PATH ?? "")
  .split(path.delimiter)
  .filter((dir) => dir && !fs.existsSync(path.join(dir, "hermes")))
  .join(path.delimiter);

/**
 * A vault of this run's own. A fixed path makes one interrupted run poison every
 * later one, so each run takes a fresh one and prunes its predecessors.
 */
const VAULT = path.join(
  userDataDir,
  `vault-${process.pid}-${Date.now().toString(36)}`,
);

function pruneOldVaults() {
  let entries = [];
  try {
    entries = fs.readdirSync(userDataDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith("vault-") || path.join(userDataDir, entry) === VAULT) {
      continue;
    }
    try {
      fs.rmSync(path.join(userDataDir, entry), { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // A leftover another process still holds is that process's problem.
    }
  }
}

/** The real modules under test, bundled into one importable ESM file. */
const MODULES = [
  "packages/vault-core/src/index.ts",
  "apps/desktop/electron/vault-service.ts",
  "apps/desktop/electron/map-tools.ts",
];

async function loadModules() {
  const contents = MODULES.map(
    (rel) => `export * from ${JSON.stringify(path.join(repoRoot, rel))};`,
  ).join("\n");
  await build({
    stdin: {
      contents,
      resolveDir: repoRoot,
      sourcefile: "vault-baseline.entry.ts",
      loader: "ts",
    },
    outfile: BUNDLE,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["electron"],
    // The bundled main modules reach CommonJS dependencies that call
    // require() for a builtin. The product's main bundle carries this banner;
    // a rig that bundles the same modules must carry it too.
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    logLevel: "silent",
  });
  return import(pathToFileURL(BUNDLE).href);
}

const failures = [];
const scenarios = [];
const check = (name, condition, detail) => {
  scenarios.push({ name, pass: Boolean(condition), detail: detail ?? null });
  if (!condition) failures.push(`${name}: ${detail}`);
  return Boolean(condition);
};

const read = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Every tracked doctrine path the baseline watches, read off the vault. */
function doctrineFiles(root) {
  const out = [];
  const domainsDir = path.join(root, "domains");
  let entries = [];
  try {
    entries = fs.readdirSync(domainsDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    for (const kind of ["premise", "principles", "what", "why", "how"]) {
      const file = path.join(domainsDir, entry.name, `${kind}.md`);
      if (fs.existsSync(file)) out.push(file);
    }
  }
  return out;
}

const changedPaths = (changes) => (changes ?? []).map((change) => change.path);

/**
 * Move the baseline the way a write door does. Guarded rather than assumed: the
 * whole point of this rig is that the re-baseline is missing, and a throw here
 * would hide every scenario after it.
 */
async function rebaseline() {
  if (typeof mod.rebaselineVaultFiles !== "function") {
    check(
      "vault-service exports a re-baseline for the write doors",
      false,
      "mod.rebaselineVaultFiles is not a function",
    );
    return false;
  }
  await mod.rebaselineVaultFiles();
  return true;
}

/** The modules under test, loaded once in `main`. */
let mod = null;

async function main() {
  fs.mkdirSync(artifactsDir, { recursive: true });
  pruneOldVaults();

  mod = await loadModules();
  const short = (file) => path.relative(VAULT, file);

  fs.mkdirSync(VAULT, { recursive: true });
  const created = await mod.vaultCreate(VAULT, "Baseline rig");
  if (!created.ok) throw new Error(`vaultCreate failed: ${created.error}`);
  const opened = await mod.vaultOpen(VAULT);
  if (!opened.ok) throw new Error(`vaultOpen failed: ${opened.error}`);

  const mapFile = path.join(VAULT, ".lifequest", "map.json");
  const aboutFile = path.join(VAULT, ".lifequest", "about.md");

  // 1 — a fresh open is the baseline: nothing to report.
  const fresh = await mod.detectExternalDoctrineChanges();
  check(
    "a fresh vault opens with a clean baseline",
    fresh.length === 0,
    `reported ${JSON.stringify(changedPaths(fresh))}`,
  );

  const doctrines = doctrineFiles(VAULT);
  check(
    "the vault seeded doctrine files to watch",
    doctrines.length > 0,
    `found ${doctrines.length} doctrine files under ${VAULT}/domains`,
  );
  if (doctrines.length === 0) throw new Error("no doctrine files: nothing to baseline");

  // 2 — the reported bug: the companion's own map write. `create_task` rewrites
  // `.lifequest/map.json` and `about.md`, and the app already repainted itself
  // from that write.
  const mapBefore = read(mapFile);
  const aboutBefore = read(aboutFile);
  const toolResult = await mod.executeTool(VAULT, null, "create_task", {
    title: "Baseline rig task",
    column: "backlog",
  });
  const mapAfter = read(mapFile);
  const aboutAfter = read(aboutFile);
  check(
    "the agent door's task write reached the map",
    typeof toolResult === "object" &&
      toolResult !== null &&
      !("error" in toolResult),
    `tool answered ${JSON.stringify(toolResult).slice(0, 240)}`,
  );
  check(
    "the task write rewrote the tracked map store",
    mapBefore !== mapAfter,
    "map.json is byte-identical, so this scenario proved nothing",
  );
  // `about.md` is rewritten too, but an empty About me means identical bytes:
  // that is a touch, not an edit, and the baseline's own content check is what
  // has to stay quiet about it.
  check(
    "the task write left the about-me file in place",
    aboutAfter !== null,
    "about.md is gone after the task write",
  );
  const afterAgentWrite = await mod.detectExternalDoctrineChanges();
  check(
    "the agent door's own write is not an outside edit",
    afterAgentWrite.length === 0,
    `reported the app's own write as changed: ${JSON.stringify(changedPaths(afterAgentWrite))}`,
  );

  // 3 — the signal still works: a byte a person changed outside the app.
  const edited = doctrines[0];
  fs.appendFileSync(edited, "\nAn outside edit.\n");
  const afterOutsideEdit = await mod.detectExternalDoctrineChanges();
  check(
    "a genuine outside edit is still reported",
    changedPaths(afterOutsideEdit).includes(edited),
    `reported ${JSON.stringify(changedPaths(afterOutsideEdit))}, expected ${short(edited)}`,
  );

  // 4 — and a reload satisfies it: the new bytes become the baseline.
  await rebaseline();
  const afterRebaseline = await mod.detectExternalDoctrineChanges();
  check(
    "re-baselining clears the report",
    afterRebaseline.length === 0,
    `reported ${JSON.stringify(changedPaths(afterRebaseline))} after re-baselining`,
  );

  // 5 — mtime-only churn. A sync client or an editor that rewrites a file with
  // the bytes it already had moves the mtime and changes nothing the operator
  // could act on.
  const stamped = doctrines[1] ?? edited;
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(stamped, future, future);
  const afterTouch = await mod.detectExternalDoctrineChanges();
  check(
    "an mtime-only touch is not a change",
    afterTouch.length === 0,
    `reported a touched-but-unchanged file: ${JSON.stringify(changedPaths(afterTouch))}`,
  );

  // 6 — a file that vanished is a change: the page really is older than disk.
  fs.rmSync(stamped, { force: true });
  const afterLoss = await mod.detectExternalDoctrineChanges();
  check(
    "a deleted doctrine file is reported",
    changedPaths(afterLoss).includes(stamped),
    `reported ${JSON.stringify(changedPaths(afterLoss))}, expected ${short(stamped)}`,
  );
  await rebaseline();
  const afterLossRebaseline = await mod.detectExternalDoctrineChanges();
  check(
    "re-baselining forgets a file that is gone",
    afterLossRebaseline.length === 0,
    `reported ${JSON.stringify(changedPaths(afterLossRebaseline))} after re-baselining`,
  );

  // 7 — the app's own delete of an archived area. It removes the area's doctrine
  // files; those paths cannot stay in the baseline.
  const area = await mod.domainCreate({ name: "Baseline Rig Area" });
  if (!area.ok) throw new Error(`domainCreate failed: ${area.error}`);
  const slug = area.value.slug;
  const archived = await mod.domainArchive(slug);
  if (!archived.ok) throw new Error(`domainArchive failed: ${archived.error}`);
  const removed = await mod.domainDelete(slug);
  check(
    "the archived area was deleted",
    removed.ok,
    `domainDelete failed: ${removed.ok ? "" : removed.error}`,
  );
  const afterDelete = await mod.detectExternalDoctrineChanges();
  check(
    "deleting an archived area is not an outside edit",
    afterDelete.length === 0,
    `reported the app's own delete: ${JSON.stringify(changedPaths(afterDelete))}`,
  );

  const report = {
    ranAt: new Date().toISOString(),
    vault: VAULT,
    doctrines: doctrines.length,
    scenarios,
    failures,
    pass: failures.length === 0,
  };
  const reportFile = path.join(artifactsDir, "vault-baseline.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`report: ${reportFile}`);
  for (const failure of failures) console.log(`FAIL ${failure}`);
  console.log(report.pass ? "vault baseline: PASS" : "vault baseline: FAIL");

  try {
    await mod.stopMcp?.();
  } catch {
    // A door that never bound is not this run's problem.
  }
  app.exit(report.pass ? 0 : 1);
}

app.on("window-all-closed", () => {});

app
  .whenReady()
  .then(main)
  .catch((error) => {
    console.error(`vault-baseline: ${error instanceof Error ? error.stack : error}`);
    app.exit(1);
  });
