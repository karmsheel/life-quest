import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { createVault, executePageTool } from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require("electron") as string;

const DEV_PORT = 5173;
const REPORT = path.join(desktopRoot, "e2e/artifacts/page-canvas.json");

function devServerUp(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: DEV_PORT, host: "127.0.0.1" });
    const done = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function runDriver(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(
      electron,
      [path.join(desktopRoot, "e2e/page-canvas.electron.mjs")],
      { cwd: desktopRoot, timeout: 180_000 },
      (error) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        resolve(error ? (error.code as number) : 0);
      },
    );
  });
}

describe("page canvas, live HTML artifacts, and companion direct-apply page tools", () => {
  it("supports direct-apply create_page and update_page with HTML artifacts and enforces security fences", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lq-pages-tools-"));
    try {
      const vaultRoot = path.join(tmp, "vault");
      const createdVault = await createVault(vaultRoot, { name: "Test Vault" });
      assert.equal(createdVault.ok, true);

      const agent = { type: "agent" as const, id: "companion", name: "Companion" };
      // Create a page with an HTML artifact + read-only SQL querySource directly in the base area.
      const created = (await executePageTool(vaultRoot, agent, "create_page", {
        domainSlug: "life",
        title: "Savings Calculator",
        icon: "coin",
        blocks: [
          {
            kind: "html",
            title: "Compound Estimator",
            querySource: "SELECT 1 AS ok",
            html: "<div>Hello artifact</div>",
            height: 280,
          },
        ],
      })) as { applied?: boolean; page?: { id: string; title: string; icon?: string; blocks: unknown[] } };

      assert.equal(created.applied, true);
      assert.equal(created.page?.title, "Savings Calculator");
      assert.equal(created.page?.icon, "coin");
      assert.equal(created.page?.blocks.length, 1);

      // Update (append) a markdown block directly.
      const updated = (await executePageTool(vaultRoot, agent, "update_page", {
        domainSlug: "life",
        pageId: created.page!.id,
        mode: "append",
        blocks: [{ kind: "markdown", markdown: "Appended summary." }],
      })) as { applied?: boolean; page?: { blocks: unknown[] } };
      assert.equal(updated.applied, true);
      assert.equal(updated.page?.blocks.length, 2);

      // Security fence 1: path traversal pageId is rejected.
      const traversal = (await executePageTool(vaultRoot, agent, "update_page", {
        domainSlug: "life",
        pageId: "../../other/pages/evil",
        title: "Hacked",
      })) as { error?: { code: string } };
      assert.equal(traversal.error?.code, "VALIDATION");

      // Security fence 2: HTML artifact querySource refuses external fetches.
      const withFetch = (await executePageTool(vaultRoot, agent, "create_page", {
        domainSlug: "life",
        title: "Bad Artifact",
        blocks: [
          {
            kind: "html",
            title: "Exfil",
            querySource: JSON.stringify({ fetches: [{ url: "https://example.com" }] }),
            html: "<div />",
          },
        ],
      })) as { error?: { code: string; message: string } };
      assert.equal(withFetch.error?.code, "VALIDATION");
      assert.match(withFetch.error?.message ?? "", /no fetches/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("renders reading-first PageCanvasPage, themed charts, live sandboxed HTML artifacts, and Dashboard embed", async (t) => {
    if (!(await devServerUp())) {
      t.skip(`dev server not listening on ${DEV_PORT} — run \`npm run dev\` to include this e2e`);
      return;
    }

    fs.rmSync(REPORT, { force: true });
    const exitCode = await runDriver();
    assert.equal(fs.existsSync(REPORT), true, "driver wrote no report artifact");

    const report = JSON.parse(fs.readFileSync(REPORT, "utf8")) as {
      pass: boolean;
      failures: string[];
      checks: {
        savedViewPickerWorks: boolean;
        savedWithNewBlock: boolean;
        dashboardEmbed: { title: string; sandbox: string; hasOpenLink: boolean; hasSqlData: boolean };
      };
    };
    assert.deepEqual(report.failures, []);
    assert.equal(report.pass, true);
    assert.equal(exitCode, 0, "driver exited non-zero");
    assert.equal(report.checks.savedViewPickerWorks, true);
    assert.equal(report.checks.savedWithNewBlock, true);
    assert.equal(report.checks.dashboardEmbed.sandbox, "allow-scripts");
    assert.equal(report.checks.dashboardEmbed.hasSqlData, true);
  });
});
