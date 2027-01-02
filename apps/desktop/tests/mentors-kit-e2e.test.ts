import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  createVault,
  getPage,
  installMentorsKit,
  listDatabases,
  listDecisions,
  listInstalledKits,
  resolveDecision,
  USER_ACTOR,
  MENTORS_DB_IDS,
  MENTORS_DOMAIN_SLUG,
  MENTORS_KIT_ID,
  MENTORS_PAGE_IDS,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "../..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/mentors-kit.json");
const DATA_SHOT = path.join(desktopRoot, "e2e/artifacts/mentors-kit-data.png");
const PAGE_SHOT = path.join(desktopRoot, "e2e/artifacts/mentors-kit.png");
const SCRATCH = path.join(repoRoot, ".scratch");

const require = createRequire(import.meta.url);
const electron = require("electron") as string;
const DEV_PORT = 5173;

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(DEV_PORT, "127.0.0.1");
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runRig(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/mentors-kit.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (stdout) console.log(stdout.trim());
        if (stderr) console.error(stderr.trim());
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("Digital Mentors kit — end to end", () => {
  it("installs idempotently for user and routes agent installs through Decisions", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-mentors-kit-"));
    try {
      const created = await createVault(dir);
      assert.equal(created.ok, true);

      // Agent install must file a pending Decision and NOT write to disk.
      const agentInstall = await installMentorsKit(dir, { type: "agent", id: "companion", name: "Companion" });
      assert.equal(agentInstall.ok, true);
      assert.equal(agentInstall.value.applied, false);
      if (!agentInstall.value.applied) {
        assert.deepEqual(agentInstall.value.decision.target, {
          type: "kit-install",
          kit: "mentors",
        });
      }

      const kitsBefore = await listInstalledKits(dir, MENTORS_DOMAIN_SLUG);
      assert.equal(kitsBefore.ok, true);
      assert.equal(kitsBefore.value.includes(MENTORS_KIT_ID), false);

      // Approving the Decision installs the kit cleanly.
      const pending = await listDecisions(dir);
      assert.equal(pending.ok, true);
      const decision = pending.value.find(
        (d) => d.status === "pending" && d.target.type === "kit-install" && d.target.kit === "mentors",
      );
      assert.ok(decision, "expected pending mentors kit-install Decision");

      const resolved = await resolveDecision(dir, decision.id, "approved");
      assert.equal(resolved.ok, true, resolved.ok ? "" : resolved.error);

      const kitsAfter = await listInstalledKits(dir, MENTORS_DOMAIN_SLUG);
      assert.equal(kitsAfter.ok, true);
      assert.equal(kitsAfter.value.includes(MENTORS_KIT_ID), true);

      const dbs = await listDatabases(dir, MENTORS_DOMAIN_SLUG);
      assert.equal(dbs.ok, true);
      const ids = dbs.value.map((d) => d.database.id);
      assert.ok(ids.includes(MENTORS_DB_IDS.mentors));
      assert.ok(ids.includes(MENTORS_DB_IDS.resources));

      const page = await getPage(dir, MENTORS_DOMAIN_SLUG, MENTORS_PAGE_IDS.directory);
      assert.equal(page.ok, true);
      assert.equal(page.value.title, "Digital Mentors");

      // Re-installing is idempotent.
      const again = await installMentorsKit(dir, USER_ACTOR);
      assert.equal(again.ok, true);
      assert.equal(again.value.applied, true);
      if (again.value.applied) {
        assert.equal(again.value.alreadyInstalled, true);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("installs from Data settings, shows Kit cards, and renders the starter Digital Mentors page", async (t) => {
    if (!(await devServerUp())) {
      t.skip("no dev server on 127.0.0.1:5173 — run via lifequest-e2e");
      return;
    }

    const code = await runRig();
    assert.equal(code, 0, "mentors-kit Electron rig failed");
    assert.ok(fs.existsSync(REPORT), "missing JSON report");
    assert.ok(fs.existsSync(PAGE_SHOT), "missing starter page screenshot");
    assert.ok(fs.existsSync(DATA_SHOT), "missing DataPage screenshot");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      pass: boolean;
      failures: string[];
      checks: {
        mentorRendered: boolean;
        promptRendered: boolean;
        strategyRendered: boolean;
      };
    };
    assert.equal(report.pass, true, `rig failures: ${report.failures.join("; ")}`);
    assert.equal(report.checks.mentorRendered, true);
    assert.equal(report.checks.promptRendered, true);
    assert.equal(report.checks.strategyRendered, true);

    fs.mkdirSync(SCRATCH, { recursive: true });
    fs.copyFileSync(REPORT, path.join(SCRATCH, "mentors-kit.json"));
    fs.copyFileSync(DATA_SHOT, path.join(SCRATCH, "mentors-kit-data.png"));
    fs.copyFileSync(PAGE_SHOT, path.join(SCRATCH, "mentors-kit.png"));
  });
});
