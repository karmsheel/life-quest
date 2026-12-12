import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { createVault } from "@lifequest/vault-core";

/**
 * The agent door, mounted as a filesystem (`bin/mcpfs-mount`).
 *
 * The rig is `e2e/mcpfs-mount.electron.mjs`; this file builds the world it runs
 * in — a throwaway vault, a throwaway profile, ports of this run's own — and
 * asserts the artifact it wrote.
 *
 * Skips, and each skip is honest about why: mcpfs is a Linux FUSE filesystem, so
 * the whole idea is unreachable on Windows and on a Linux box without /dev/fuse
 * or a built binary. It also needs the dev server the bench serves, because the
 * app's main process loads the renderer from it.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "..", "..");
const electron = createRequire(import.meta.url)("electron") as string;

const REPORT = path.join(repoRoot, ".scratch", "mcpfs", "verify.json");
const RIG = path.join(desktopRoot, "e2e", "mcpfs-mount.electron.mjs");
const DEV_SERVER = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function scratchDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("no port"));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

/** The mcpfs binary this run will mount with, or null when the box cannot. */
function mcpfsBinary(): string | null {
  if (process.env.MCPFS_BIN) return process.env.MCPFS_BIN;
  for (const candidate of [
    path.join(repoRoot, ".scratch", "mcpfs", "target", "release", "mcpfs-fusefs"),
    path.join(repoRoot, ".scratch", "mcpfs-src", "target", "release", "mcpfs-fusefs"),
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const which = spawnWhich();
  return which;
}

function spawnWhich(): string | null {
  try {
    const out = execFileSync("sh", ["-c", "command -v mcpfs-fusefs"], { encoding: "utf8" });
    return out.trim() || null;
  } catch {
    return null;
  }
}

async function devServerUp(): Promise<boolean> {
  // `lifequest-e2e` starts the bench just before running us, so the server is
  // often a few seconds behind this test rather than absent.
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(DEV_SERVER, { signal: AbortSignal.timeout(2000) });
      if (res.status < 500) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

type Report = {
  pass: boolean;
  failures: string[];
  door: string;
  vault: { dir: string; name: string };
  tools: { advertised: number; mounted: number; sample: string[] };
  getWeek: string;
  transcript: { command: string; status: number; stdout: string; stderr: string }[];
};

function runRig(env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(electron, [RIG], { cwd: desktopRoot, timeout: 240_000, env }, (error) => {
      if (error && typeof error.code !== "number") {
        reject(error);
        return;
      }
      resolve(error ? (error.code as number) : 0);
    });
  });
}

describe("the agent door, mounted as a filesystem", () => {
  it("serves the same catalog the door advertises, and reads the open vault", async (t) => {
    if (process.platform !== "linux") {
      t.skip("mcpfs is a Linux FUSE filesystem");
      return;
    }
    if (!fs.existsSync("/dev/fuse")) {
      t.skip("no /dev/fuse on this box");
      return;
    }
    const mcpfsBin = mcpfsBinary();
    if (!mcpfsBin) {
      t.skip("no mcpfs-fusefs; run `bin/mcpfs-mount --build`");
      return;
    }
    if (!(await devServerUp())) {
      t.skip("no dev server on 5173 — run through lifequest-e2e");
      return;
    }

    const workDir = scratchDir("lifequest-mcpfs.");
    const userData = path.join(workDir, "profile");
    const vaultDir = path.join(workDir, "vault");
    const mountDir = path.join(workDir, "mnt");
    const hermesHome = path.join(workDir, "hermes");
    const stubBin = path.join(workDir, "bin");
    fs.mkdirSync(userData, { recursive: true });
    fs.mkdirSync(hermesHome, { recursive: true });
    fs.mkdirSync(stubBin, { recursive: true });

    // A `hermes` that is not there: the app must not touch the operator's host,
    // and nothing in this rig needs a companion — the door is the door.
    const stub = path.join(stubBin, "hermes");
    fs.writeFileSync(stub, "#!/bin/sh\nexit 1\n", { mode: 0o755 });

    const vault = await createVault(vaultDir, "Mount Proof");
    assert.equal(vault.ok, true, "could not create the throwaway vault");
    // The name the mount's reports use, read off the vault itself.
    const meta = JSON.parse(fs.readFileSync(path.join(vaultDir, "lifequest.json"), "utf8")) as {
      id: string;
      name: string;
    };

    // The app opens its most recent vault on boot — the product's own path, so
    // the door binds because the app opened a vault, not because a rig asked.
    fs.writeFileSync(
      path.join(userData, "recent.json"),
      `${JSON.stringify(
        {
          recent: [{ id: meta.id, name: meta.name, path: vaultDir, lastOpenedAt: new Date().toISOString() }],
          activeDomainByVaultId: {},
          deadlineDismissedOnByVaultId: {},
          deadlineNotifiedOnByVaultId: {},
        },
        null,
        2,
      )}\n`,
    );
    const vaultName = meta.name;

    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    env.HERMES_HOME = hermesHome;
    env.PATH = `${stubBin}${path.delimiter}${env.PATH ?? ""}`;
    env.VITE_DEV_SERVER_URL = DEV_SERVER;
    env.LIFEQUEST_E2E = JSON.stringify({
      userData,
      showWindow: false,
      mcpPorts: { local: await freePort(), invite: await freePort() },
    });
    // The rig is Electron; the helper is Node. Hand it this interpreter.
    env.MCPFS_NODE = process.execPath;
    env.MCPFS_E2E = JSON.stringify({
      userData,
      vaultDir,
      vaultName,
      mountDir,
      mcpfsBin,
      localPort: JSON.parse(env.LIFEQUEST_E2E).mcpPorts.local,
    });

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runRig(env);

    assert.equal(fs.existsSync(REPORT), true, "the rig wrote no artifact");
    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as Report;
    const disagreement = "the mounted tool and the door disagree about the same call";
    const failures = [...report.failures];
    assert.equal(failures.length, 0, `the rig reported failures: ${failures.join("; ")}`);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "the rig exited non-zero");

    // The claim that matters: the mount is the door's own catalog, not a subset.
    assert.ok(report.tools.advertised > 0, "the door advertised no tools");
    assert.equal(report.tools.mounted, report.tools.advertised);
    // A tool call through the mount answered with the same value as the door.
    const week = JSON.parse(report.getWeek) as Record<string, unknown>;
    assert.ok(Object.keys(week).length > 0, "get_week answered with nothing");
    assert.equal(failures.includes(disagreement), false);
    // The helper is the thing under test, so it must appear in the transcript.
    assert.ok(
      report.transcript.some((entry) => entry.command.includes("mcpfs-mount") && entry.status === 0),
      "bin/mcpfs-mount did not run, or did not exit 0",
    );
  });
});
