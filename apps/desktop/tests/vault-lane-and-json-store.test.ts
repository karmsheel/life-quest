/**
 * Unified vault RW lane & transactional JsonStore, proved against real files
 * and a real vault.
 *
 * WHAT THIS FILE EXISTS TO PROVE
 *
 * 1. The fair RW lane (`withVaultRead` / `withVaultWrite`) runs reads in
 *    parallel, runs writes strictly one at a time, preserves FIFO order across
 *    reads and writes, re-enters safely without deadlocking, refuses read→write
 *    upgrades loudly without poisoning the queue, and isolates distinct vaults.
 * 2. MCP tool calls (`executeTool` in `map-tools.ts`) share that exact lane
 *    with IPC and Phone callers: a mutating MCP tool waits for an active write
 *    on the same vault, and a read-only MCP tool waits behind a pending write
 *    so it always reads committed state.
 * 3. `createJsonStore` bundles `withFileLock`, JSON read/parse, and
 *    `atomicWriteFile` into one transactional primitive so concurrent
 *    read-modify-writes never drop keys, `{ skip: true }` leaves disk untouched,
 *    and malformed files fail closed instead of silently overwriting data.
 *
 * Runs under `node --experimental-strip-types --test
 * tests/vault-lane-and-json-store.test.ts`; no Electron, no dev server.
 *
 * Artifact: `e2e/artifacts/vault-lane-and-json-store.json`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { build } from "esbuild";
import {
  createJsonStore,
  createVault,
  getPage,
  unlockDomain,
  withVaultRead,
  withVaultWrite,
} from "@lifequest/vault-core";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(desktopRoot, "e2e/artifacts/vault-lane-and-json-store.json");
const AREA = "business";
const AGENT = { type: "agent" as const, id: "lane-tester", name: "Lane tester" };

type ExecuteToolFn = (
  root: string,
  activeSlug: string | null,
  name: string,
  args: unknown,
  actor?: { type: "agent"; id: string; name: string },
) => Promise<unknown>;

/**
 * Load the real `electron/map-tools.ts` in plain Node while keeping
 * `@lifequest/vault-core` external so both the test and `executeTool` share
 * the exact same in-process `vault-lane` module instance.
 */
async function loadRealExecuteTool(): Promise<{ executeTool: ExecuteToolFn; cleanup: () => Promise<void> }> {
  const outDir = path.join(desktopRoot, "e2e/artifacts");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `.map-tools-lane-test-${process.pid}-${Date.now()}.mjs`);
  await build({
    entryPoints: [path.join(desktopRoot, "electron/map-tools.ts")],
    outfile: outFile,
    bundle: true,
    platform: "node",
    format: "esm",
    external: ["@lifequest/vault-core"],
    plugins: [
      {
        name: "shim-electron-for-node-test",
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({
            path: "electron",
            namespace: "electron-shim",
          }));
          b.onLoad({ filter: /.*/, namespace: "electron-shim" }, () => ({
            contents: `import os from "node:os"; export const app = { getPath: () => os.tmpdir(), isPackaged: false, getVersion: () => "0.0.0" }; export const BrowserWindow = { getAllWindows: () => [] }; export const safeStorage = { isEncryptionAvailable: () => false }; export const shell = {}; export const nativeImage = {}; export const ipcMain = { handle: () => undefined };`,
            loader: "js",
          }));
        },
      },
    ],
  });
  const mod = (await import(`file:///${outFile.replace(/\\/g, "/")}`)) as {
    executeTool: ExecuteToolFn;
  };
  return {
    executeTool: mod.executeTool,
    cleanup: () => fs.promises.rm(outFile, { force: true }),
  };
}

const summary: Record<string, unknown> = {
  checkedAt: new Date().toISOString(),
  checks: {} as Record<string, unknown>,
};

function record(name: string, detail: unknown): void {
  (summary.checks as Record<string, unknown>)[name] = detail;
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(summary, null, 2)}\n`);
}

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function tick(ms = 15): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freshVault(label: string): Promise<string> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), `lq-vault-lane-${label}-`));
  const created = await createVault(root);
  assert.ok(created.ok, `createVault failed: ${"error" in created ? created.error : "unknown"}`);
  const unlocked = await unlockDomain(root, AREA);
  assert.ok(unlocked.ok, `unlockDomain failed: ${unlocked.ok ? "" : unlocked.error}`);
  return root;
}

describe("vault-lane fair RW coordinator", () => {
  it("runs reads concurrently, serializes writes, and keeps strict FIFO fairness", async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-lane-fifo-"));
    try {
      const events: string[] = [];
      const gateR1 = deferred();
      const gateR2 = deferred();
      const gateW1 = deferred();

      const r1 = withVaultRead(root, async () => {
        events.push("r1:start");
        await gateR1.promise;
        events.push("r1:end");
      });
      const r2 = withVaultRead(path.join(root, "."), async () => {
        events.push("r2:start");
        await gateR2.promise;
        events.push("r2:end");
      });
      await tick();
      assert.deepEqual(events, ["r1:start", "r2:start"], "reads must overlap");

      // Queue a write, then a read behind it: neither may start yet, and r3
      // must NOT jump ahead of w1.
      const w1 = withVaultWrite(root, async () => {
        events.push("w1:start");
        await gateW1.promise;
        events.push("w1:end");
      });
      const r3 = withVaultRead(root, async () => {
        events.push("r3:start");
        events.push("r3:end");
      });
      await tick();
      assert.deepEqual(events, ["r1:start", "r2:start"]);

      gateR1.resolve();
      await tick();
      assert.deepEqual(events, ["r1:start", "r2:start", "r1:end"]);

      gateR2.resolve();
      await tick();
      assert.deepEqual(events, ["r1:start", "r2:start", "r1:end", "r2:end", "w1:start"]);

      gateW1.resolve();
      await Promise.all([r1, r2, w1, r3]);
      assert.deepEqual(events, [
        "r1:start",
        "r2:start",
        "r1:end",
        "r2:end",
        "w1:start",
        "w1:end",
        "r3:start",
        "r3:end",
      ]);
      record("fairRwFifo", { pass: true, events });
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("re-enters safely, refuses read->write upgrades loudly, and isolates errors and distinct vaults", async () => {
    const rootA = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-lane-a-"));
    const rootB = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-lane-b-"));
    try {
      // Nested write -> write and write -> read re-enter cleanly.
      const nested = await withVaultWrite(rootA, async () => {
        const innerW = await withVaultWrite(rootA, async () => "w");
        const innerR = await withVaultRead(rootA, async () => "r");
        return `${innerW}+${innerR}`;
      });
      assert.equal(nested, "w+r");

      // Nested read -> read re-enters cleanly.
      const nestedR = await withVaultRead(rootA, async () =>
        withVaultRead(rootA, async () => "rr"),
      );
      assert.equal(nestedR, "rr");

      // Nested read -> write rejects instead of deadlocking, and does NOT poison the lane.
      await assert.rejects(
        () =>
          withVaultRead(rootA, async () => {
            await withVaultWrite(rootA, async () => "boom");
          }),
        /upgrade/i,
      );

      // A failing write also leaves the lane healthy.
      await assert.rejects(
        () =>
          withVaultWrite(rootA, async () => {
            throw new Error("transient failure");
          }),
        /transient failure/,
      );

      // Distinct vaults do not block each other.
      const holdA = deferred();
      const writeA = withVaultWrite(rootA, async () => {
        await holdA.promise;
        return "A";
      });
      await tick();
      const writeB = await withVaultWrite(rootB, async () => "B");
      assert.equal(writeB, "B");
      holdA.resolve();
      assert.equal(await writeA, "A");

      record("reentrancyAndIsolation", { pass: true, nested, nestedR, writeB });
    } finally {
      await fs.promises.rm(rootA, { recursive: true, force: true });
      await fs.promises.rm(rootB, { recursive: true, force: true });
    }
  });
});

describe("cross-door MCP + vault-lane serialization", () => {
  it("serializes mutating executeTool behind an active vault write and orders subsequent reads after it", async () => {
    const { executeTool, cleanup } = await loadRealExecuteTool();
    const root = await freshVault("mcp-cross-door");
    try {
      const order: string[] = [];
      const releaseHolder = deferred();

      // Hold the write lane (simulating an IPC or Phone write in flight).
      const holder = withVaultWrite(root, async () => {
        order.push("holder:start");
        await releaseHolder.promise;
        order.push("holder:end");
      });
      await tick();

      // Fire an MCP write while the holder owns the vault lane.
      const mcpWrite = executeTool(
        root,
        AREA,
        "create_page",
        {
          domainSlug: AREA,
          title: "Cross-door page",
          blocks: [{ id: "b1", kind: "markdown", markdown: "from mcp" }],
        },
        AGENT,
      ).then((res) => {
        order.push("mcp-write:done");
        return res as { page?: { id: string }; error?: unknown };
      });

      // Fire an MCP read behind the MCP write: it must wait for the write and see the new page.
      const mcpRead = executeTool(root, AREA, "list_pages", { domainSlug: AREA }, AGENT).then(
        (res) => {
          order.push("mcp-read:done");
          return res as { pages?: { domainSlug: string; page: { id: string; title: string } }[] };
        },
      );

      // Give MCP plenty of time to sneak past if it were still unserialized.
      await tick(60);
      assert.deepEqual(
        order,
        ["holder:start"],
        `executeTool bypassed the vault write lane: ${order.join(" -> ")}`,
      );

      releaseHolder.resolve();
      const [, created, listed] = await Promise.all([holder, mcpWrite, mcpRead]);
      assert.ok(created.page?.id, `create_page failed: ${JSON.stringify(created)}`);
      assert.deepEqual(order, ["holder:start", "holder:end", "mcp-write:done", "mcp-read:done"]);
      assert.ok(
        listed.pages?.some((entry) => entry.page.id === created.page!.id),
        "list_pages queued after create_page must see the newly created page",
      );

      // Verify persisted bytes on disk too.
      const onDisk = await getPage(root, AREA, created.page!.id);
      assert.ok(onDisk.ok, "created page must be readable from disk");
      record("mcpCrossDoorSerialization", { pass: true, order, pageId: created.page!.id });
    } finally {
      await cleanup();
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });
});

describe("createJsonStore transactional primitive", () => {
  it("preserves all 30 concurrent transact mutations with zero lost updates", async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-json-store-"));
    try {
      type Bag = { entries: Record<string, number> };
      const file = path.join(dir, "state.json");
      const store = createJsonStore<Bag>({
        path: file,
        fallback: () => ({ entries: {} }),
        parse: (raw) => {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
            throw new Error("corrupt bag");
          }
          const entries = (raw as { entries?: unknown }).entries;
          if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
            throw new Error("corrupt entries");
          }
          return { entries: { ...(entries as Record<string, number>) } };
        },
      });

      // ENOENT returns fallback without creating the file.
      assert.deepEqual(await store.read(), { entries: {} });
      assert.equal(fs.existsSync(file), false);

      // 30 concurrent read-modify-writes must all survive.
      await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          store.transact(async (current) => {
            // Small stagger widens the classic R-M-W race window.
            if (i % 3 === 0) await tick(2);
            const next = { entries: { ...current.entries, [`k${i}`]: i } };
            return { next, result: i };
          }),
        ),
      );

      const final = await store.read();
      assert.equal(Object.keys(final.entries).length, 30);
      for (let i = 0; i < 30; i++) {
        assert.equal(final.entries[`k${i}`], i);
      }

      // `{ skip: true }` leaves disk untouched (mtime unchanged).
      const beforeStat = await fs.promises.stat(file);
      await tick(25);
      const skipped = await store.transact(() => ({ skip: true as const, result: "noop" }));
      assert.equal(skipped, "noop");
      const afterStat = await fs.promises.stat(file);
      assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);

      // Corrupt JSON fails closed instead of silently wiping data.
      await fs.promises.writeFile(file, "{not-json", "utf8");
      await assert.rejects(() => store.read());
      await assert.rejects(() => store.transact((c) => ({ next: c })));
      assert.equal(await fs.promises.readFile(file, "utf8"), "{not-json");

      record("jsonStoreTransactions", {
        pass: true,
        survivingKeys: Object.keys(final.entries).length,
      });
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });
});
