/**
 * Typed E2E Bridge (P4) — compile-time and runtime contract verification.
 *
 * FAILURE MODES WRITTEN DOWN BEFORE CODE (RULES.md §2):
 *   1. Contract drift goes silent: a harness passing a misspelled IPC name,
 *      wrong argument type, or wrong return shape to `createMockBridge` compiles
 *      without error instead of failing `tsc`.
 *   2. Sync override breaks `.then()` callers: a harness writing
 *      `vaultGetSnapshot: () => ok(snapshot)` crashes when a component calls
 *      `window.lifequest.vaultGetSnapshot().then(...)`.
 *   3. Unmodelled calls go silent OR crash unmount: in strict mode
 *      (`defaults: false`), an unmodelled IPC call must be recorded in
 *      `unexpectedCalls` AND resolve `{ ok: false, error }`; an unmodelled
 *      `on*` subscriber must STILL record in `unexpectedCalls` while returning
 *      a callable unsubscribe `() => void` so React cleanup never throws.
 *   4. Partial nested overrides (`windowChrome`) clobber sibling methods
 *      (`minimize`, `close`, `onMaximizeChange`).
 *   5. Hallucinated default methods: `DEFAULT_BRIDGE_KEYS` contains a method
 *      that does not exist on the real preload bridge (`electron/preload.ts`).
 *   6. Typed fixture builders (`mockVaultSnapshot`, `mockVaultSettings`,
 *      `mockMapState`, `mockHermesSession`, `mockDomainRecord`) emit incomplete
 *      records missing required fields.
 *
 * Artifact: `e2e/artifacts/mock-bridge-e2e.json`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  DEFAULT_BRIDGE_KEYS,
  createMockBridge,
  fail,
  installMockBridge,
  mockDomainRecord,
  mockHermesSession,
  mockMapState,
  mockVaultSettings,
  mockVaultSnapshot,
  ok,
} from "../e2e/mock-bridge.ts";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/mock-bridge-e2e.json");
const PRELOAD_PATH = path.join(desktopRoot, "electron/preload.ts");
const TSCONFIG_E2E = path.join(desktopRoot, "tsconfig.e2e.json");

const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
function record(name: string, detail?: string): void {
  checks.push({ name, pass: true, ...(detail ? { detail } : {}) });
}

describe("P4 — typed E2E mock bridge", () => {
  it("normalizes sync overrides to Promises, merges windowChrome, and records calls cleanly", async () => {
    const snap = mockVaultSnapshot({
      lifequest: {
        schemaVersion: 1,
        id: "p4-vault",
        name: "P4 Rig",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      domains: [mockDomainRecord("financial", { name: "Financial" })],
    });
    const session = mockHermesSession({ id: "s-1", title: "Test" });
    const seen: string[] = [];

    const mock = createMockBridge(
      {
        // Sync return value on an async IPC method must still become a Promise.
        vaultGetSnapshot: () => ok(snap),
        companionSessionsList: () => ok([session]),
        windowChrome: {
          get: async () => ({ overlay: false, platform: "linux" }),
        },
      },
      {
        onCall: (name) => seen.push(name),
      },
    );

    // 1. Sync override works with `.then()` as well as `await`
    const snapPromise = mock.bridge.vaultGetSnapshot();
    assert.equal(typeof snapPromise.then, "function", "sync override must return a thenable Promise");
    const snapRes = await snapPromise;
    assert.equal(snapRes.ok, true);
    if (snapRes.ok) {
      assert.equal(snapRes.value?.lifequest.id, "p4-vault");
      assert.equal(snapRes.value?.domains[0]?.slug, "financial");
    }

    // 2. Partial windowChrome override preserves sibling default methods
    const chrome = await mock.bridge.windowChrome.get();
    assert.deepEqual(chrome, { overlay: false, platform: "linux" });
    assert.equal(typeof mock.bridge.windowChrome.minimize, "function");
    assert.equal(typeof mock.bridge.windowChrome.onMaximizeChange(() => {}), "function");

    // 3. Default shell methods work out of the box without listing them
    const themes = await mock.bridge.themesList();
    assert.equal(themes.ok, true);
    const unsub = mock.bridge.onVaultDataChanged(() => {});
    assert.equal(typeof unsub, "function");
    unsub();

    // 4. Calls recorded, zero unexpected calls
    assert.ok(seen.includes("vaultGetSnapshot"));
    assert.ok(seen.includes("themesList"));
    assert.deepEqual(mock.unexpectedCalls, []);

    // 5. Fixture builders produce complete valid shapes
    const settings = mockVaultSettings();
    assert.ok(Array.isArray(settings.chatQuestions));
    assert.ok(Array.isArray(settings.agentScopes));
    assert.ok(settings.decisionInbox && typeof settings.decisionInbox === "object");
    assert.ok(settings.reviewAvailability && typeof settings.reviewAvailability === "object");
    const map = mockMapState();
    assert.equal(map.defaultWeek.dayTypeByWeekday.length, 7);

    record("runtime_overrides_promise_normalization_and_defaults");
  });

  it("records unmodelled calls in strict mode without crashing subscriber cleanups", async () => {
    const unexpected: string[] = [];
    const mock = createMockBridge(
      {
        vaultGetSnapshot: () => ok(null),
      },
      {
        defaults: false,
        onUnexpectedCall: (name) => unexpected.push(name),
      },
    );

    // Modelled call works
    const snapRes = await mock.bridge.vaultGetSnapshot();
    assert.equal(snapRes.ok, true);
    assert.deepEqual(unexpected, []);

    // Unmodelled IPC call resolves { ok: false } and records name
    const unmodelledIpc = await mock.bridge.decisionList();
    assert.equal(unmodelledIpc.ok, false);
    if (!unmodelledIpc.ok) {
      assert.match(unmodelledIpc.error, /unmodelled bridge call: decisionList/);
    }

    // Unmodelled subscriber returns callable cleanup AND records name
    const unsub = mock.bridge.onThemesChanged(() => {});
    assert.equal(typeof unsub, "function", "unmodelled on* subscriber must return a cleanup function");
    unsub();

    assert.deepEqual(mock.unexpectedCalls, ["decisionList", "onThemesChanged"]);
    assert.deepEqual(unexpected, ["decisionList", "onThemesChanged"]);

    // installMockBridge binds onto a target window cleanly
    const fakeWindow: { lifequest?: unknown } = {};
    const installed = installMockBridge(
      { domainGetActive: () => "financial" },
      { target: fakeWindow as Window },
    );
    assert.equal(fakeWindow.lifequest, installed.bridge);
    assert.equal(await installed.bridge.domainGetActive(), "financial");
    assert.deepEqual(fail("boom"), { ok: false, error: "boom" });

    record("strict_recording_mode_and_install");
  });

  it("keeps DEFAULT_BRIDGE_KEYS strictly aligned with electron/preload.ts", () => {
    const preloadSource = fs.readFileSync(PRELOAD_PATH, "utf8");
    const missingInPreload = DEFAULT_BRIDGE_KEYS.filter(
      (key) => !new RegExp(`\\b${key}\\s*:`).test(preloadSource),
    );
    assert.deepEqual(
      missingInPreload,
      [],
      `DEFAULT_BRIDGE_KEYS not found in electron/preload.ts: ${missingInPreload.join(", ")}`,
    );
    record("preload_key_parity", `${DEFAULT_BRIDGE_KEYS.length} default bridge keys verified`);
  });

  it("fails TypeScript compilation when a harness drifts from LifequestApi", () => {
    assert.ok(fs.existsSync(TSCONFIG_E2E), "missing apps/desktop/tsconfig.e2e.json");

    // 1. Positive gate: tsconfig.e2e.json itself must compile cleanly with 0 errors
    const tscBin = path.join(desktopRoot, "../../node_modules/typescript/bin/tsc");
    execFileSync(process.execPath, [tscBin, "-p", TSCONFIG_E2E, "--noEmit"], {
      cwd: desktopRoot,
      stdio: "pipe",
    });

    // 2. Negative gate: a probe with 3 deliberate LifequestApi drifts MUST fail tsc
    const probeFile = path.join(desktopRoot, "e2e/.p4-drift-probe.ts");
    const probeCfg = path.join(desktopRoot, ".tsconfig.p4-probe.json");
    try {
      fs.writeFileSync(
        probeFile,
        [
          'import { createMockBridge, ok } from "./mock-bridge";',
          "// 1. Misspelled IPC method name",
          "createMockBridge({ vaultGetSnapshott: () => ok(null) });",
          "// 2. Wrong return shape for themesList",
          'createMockBridge({ themesList: () => ok("not-an-array") });',
          "// 3. Wrong parameter type for domainUnlock",
          "createMockBridge({ domainUnlock: (slug: number) => ok({} as never) });",
          "",
        ].join("\n"),
        "utf8",
      );
      const baseCfg = JSON.parse(fs.readFileSync(TSCONFIG_E2E, "utf8")) as {
        extends?: string;
        include?: string[];
      };
      fs.writeFileSync(
        probeCfg,
        JSON.stringify(
          {
            extends: "./tsconfig.json",
            include: [...(baseCfg.include ?? []), "e2e/.p4-drift-probe.ts"],
          },
          null,
          2,
        ),
        "utf8",
      );

      let output = "";
      let failed = false;
      try {
        execFileSync(process.execPath, [tscBin, "-p", probeCfg, "--noEmit"], {
          cwd: desktopRoot,
          stdio: "pipe",
        });
      } catch (err) {
        failed = true;
        const e = err as { stdout?: Buffer; stderr?: Buffer };
        output = `${e.stdout?.toString("utf8") ?? ""}\n${e.stderr?.toString("utf8") ?? ""}`;
      }
      assert.equal(failed, true, "tsc unexpectedly accepted drifted LifequestApi mocks");
      assert.match(output, /vaultGetSnapshott/, "tsc did not catch misspelled IPC method");
      assert.match(output, /ThemeFileEntry\[\]/, "tsc did not catch wrong themesList return type");
      assert.match(output, /DomainRecord/, "tsc did not catch wrong domainUnlock argument type");
    } finally {
      fs.rmSync(probeFile, { force: true });
      fs.rmSync(probeCfg, { force: true });
    }

    record("compile_time_drift_detection", "positive + 3 negative tsc probes verified");

    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    fs.writeFileSync(
      ARTIFACT,
      `${JSON.stringify(
        {
          suite: "mock-bridge-e2e",
          pass: true,
          defaultKeys: DEFAULT_BRIDGE_KEYS.length,
          checks,
        },
        null,
        2,
      )}\n`,
    );
  });
});
