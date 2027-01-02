/**
 * Single declarative MCP tool pipeline (P3) — end-to-end verification.
 *
 * FAILURE MODES WRITTEN DOWN BEFORE CODE (RULES.md §2):
 *   1. Registry drift: a tool in ALL_TOOL_DEFS or THEME_TOOL_DEFS is missing
 *      from TOOL_REGISTRY, duplicated, or allowed by `toolAllowed` while
 *      falling through to "Unknown tool".
 *   2. Read/write classification drift: read-only tools (`list_assets`,
 *      `get_asset`, `list_phone_drafts`, `run_script_block`, `get_theme`,
 *      `validate_theme`) are misclassified as writes, acquiring exclusive write
 *      locks and bumping `dataRevision()`.
 *   3. Refused writes bumping `dataRevision()` or touching disk: a FORBIDDEN,
 *      NO_GRANT, or MALFORMED call must neither mutate the vault nor fire a
 *      dashboard repaint.
 *   4. Missing/wrong-typed/bad-enum arguments slipping past the door into
 *      handlers instead of returning `{ error: { code: "MALFORMED" } }`, OR
 *      valid nullable fields (`get_dashboard({ domainSlug: null })`) being
 *      falsely rejected by stale schemas.
 *   5. Authz-after-schema oracle leak: a connected agent calling a forbidden
 *      tool with `{}` gets `MALFORMED` instead of `FORBIDDEN`/`NO_GRANT`, or
 *      probing an ungranted area's `get_database` with partial args gets
 *      `MALFORMED` instead of `NOT_FOUND`.
 *   6. Connected vs companion parity & projection: both run through ONE
 *      handler, connected agents never inherit `activeSlug`, outputs are
 *      projected to the grant, and every write logs the real actor (never
 *      spoofable from args).
 *
 * Artifact: `e2e/artifacts/tool-pipeline-e2e.json`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  ALL_TOOL_DEFS,
  createPage,
  createSignal,
  createVault,
  readLog,
  saveAsset,
  toolAllowed,
  unlockDomain,
  type ConnectedGrant,
} from "@lifequest/vault-core";
import {
  dataRevision,
  onDataChanged,
  READ_ONLY_TOOLS,
  toolMayChangeData,
  type DataChangeTopic,
} from "../electron/data-revision.ts";
import {
  cachedDecisionList,
  decisionListGeneration,
  storeDecisionList,
} from "../electron/decision-list-cache.ts";
import { executeTool, TOOL_REGISTRY } from "../electron/map-tools.ts";
import { THEME_TOOL_DEFS } from "../electron/theme-tools.ts";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/tool-pipeline-e2e.json");

function errorCode(res: unknown): string | null {
  return (res as { error?: { code?: string } } | null | undefined)?.error?.code ?? null;
}

function errorMessage(res: unknown): string {
  return String((res as { error?: { message?: string } } | null | undefined)?.error?.message ?? "");
}

async function freshVault(): Promise<string> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lq-tool-pipeline-"));
  const created = await createVault(root, "Tool Pipeline E2E");
  assert.equal(created.ok, true, created.ok ? "" : created.error);
  for (const area of ["financial", "health"]) {
    const unlocked = await unlockDomain(root, area);
    assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);
  }
  return root;
}

const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
function record(name: string, detail?: string): void {
  checks.push({ name, pass: true, ...(detail ? { detail } : {}) });
}

describe("P3 — single declarative MCP tool pipeline", () => {
  it("registers every tool from ALL_TOOL_DEFS + THEME_TOOL_DEFS with consistent read/write metadata", () => {
    const allDefs = [...ALL_TOOL_DEFS, ...THEME_TOOL_DEFS];
    const uniqueNames = new Set(allDefs.map((d) => d.name));
    assert.equal(uniqueNames.size, allDefs.length, "duplicate tool names in ALL_TOOL_DEFS + THEME_TOOL_DEFS");
    assert.equal(TOOL_REGISTRY.size, allDefs.length, "TOOL_REGISTRY size must equal total tool defs");

    const missing: string[] = [];
    const readMismatch: string[] = [];
    for (const def of allDefs) {
      const spec = TOOL_REGISTRY.get(def.name);
      if (!spec) {
        missing.push(def.name);
        continue;
      }
      const inReadOnly = READ_ONLY_TOOLS.has(def.name);
      const mayChange = toolMayChangeData(def.name);
      if (spec.access === "read" && (!inReadOnly || mayChange)) {
        readMismatch.push(`${def.name}: spec.access=read but READ_ONLY_TOOLS=${inReadOnly}`);
      }
      if (spec.access === "write" && (inReadOnly || !mayChange)) {
        readMismatch.push(`${def.name}: spec.access=write but READ_ONLY_TOOLS=${inReadOnly}`);
      }
    }
    assert.deepEqual(missing, [], `missing from TOOL_REGISTRY: ${missing.join(", ")}`);
    assert.deepEqual(readMismatch, [], `read/write drift: ${readMismatch.join("; ")}`);

    // Specifically verify the six previously drifted read tools are now classified as reads.
    for (const readTool of [
      "list_assets",
      "get_asset",
      "list_phone_drafts",
      "run_script_block",
      "get_theme",
      "validate_theme",
    ]) {
      const spec = TOOL_REGISTRY.get(readTool);
      assert.ok(spec, `missing spec for ${readTool}`);
      assert.equal(spec.access, "read", `${readTool} must have access="read"`);
      assert.equal(READ_ONLY_TOOLS.has(readTool), true, `${readTool} must be in READ_ONLY_TOOLS`);
    }

    // Every tool allowed for a full connected grant must exist in TOOL_REGISTRY.
    const fullGrant: ConnectedGrant = {
      agentId: "agent-full",
      name: "Full Hire",
      access: "write",
      domainSlugs: ["financial", "health"],
      schedule: true,
    };
    for (const def of allDefs) {
      if (toolAllowed(def.name, fullGrant) === "allow") {
        assert.ok(TOOL_REGISTRY.has(def.name), `allowed tool ${def.name} missing from TOOL_REGISTRY`);
      }
    }

    record("registry_completeness_and_rw_parity", `${TOOL_REGISTRY.size} tools verified`);
  });

  it("validates arguments declaratively against schemas without false positives on nullable fields", async () => {
    const root = await freshVault();
    try {
      const revBefore = dataRevision();

      // 1. Non-object args refused as MALFORMED
      const nonObj = await executeTool(root, null, "list_pages", "not-an-object");
      assert.equal(errorCode(nonObj), "MALFORMED", `expected MALFORMED, got ${JSON.stringify(nonObj)}`);

      // 2. Missing required fields refused as MALFORMED before touching disk
      const missingTitle = await executeTool(root, null, "create_page", { domainSlug: "financial" });
      assert.equal(errorCode(missingTitle), "MALFORMED", `create_page missing title: ${JSON.stringify(missingTitle)}`);
      assert.match(errorMessage(missingTitle), /title/i);

      const missingMetricId = await executeTool(root, null, "log_metric", { domainSlug: "financial" });
      assert.equal(errorCode(missingMetricId), "MALFORMED", `log_metric missing metricId: ${JSON.stringify(missingMetricId)}`);

      // 3. Wrong primitive types refused as MALFORMED
      const badTitleType = await executeTool(root, null, "create_task", { title: 42 });
      assert.equal(errorCode(badTitleType), "MALFORMED", `create_task numeric title: ${JSON.stringify(badTitleType)}`);

      const badYearType = await executeTool(root, null, "create_event", {
        year: "2026",
        title: "Tax day",
        date: "2026-04-15",
      });
      assert.equal(errorCode(badYearType), "MALFORMED", `create_event string year: ${JSON.stringify(badYearType)}`);

      const badLimit = await executeTool(root, null, "list_assets", { limit: "ten" });
      assert.equal(errorCode(badLimit), "MALFORMED", `list_assets string limit: ${JSON.stringify(badLimit)}`);

      // 4. Invalid enum values refused as MALFORMED
      const badColumn = await executeTool(root, null, "move_task", { id: "t-1", column: "imaginary" });
      assert.equal(errorCode(badColumn), "MALFORMED", `move_task bad column: ${JSON.stringify(badColumn)}`);

      const badStatus = await executeTool(root, null, "create_signal", {
        type: "thought",
        body: "test",
        status: "bogus",
      });
      assert.equal(errorCode(badStatus), "MALFORMED", `create_signal bad status: ${JSON.stringify(badStatus)}`);

      // 5. None of those refused writes may bump dataRevision()!
      assert.equal(
        dataRevision(),
        revBefore,
        "refused MALFORMED writes must not bump dataRevision()",
      );

      // 6. Previously-drifted read tools must NOT bump dataRevision() either!
      const assetsRead = await executeTool(root, null, "list_assets", {});
      assert.equal(errorCode(assetsRead), null, `list_assets failed: ${JSON.stringify(assetsRead)}`);
      const draftsRead = await executeTool(root, null, "list_phone_drafts", {});
      assert.equal(errorCode(draftsRead), null, `list_phone_drafts failed: ${JSON.stringify(draftsRead)}`);
      assert.equal(
        dataRevision(),
        revBefore,
        "read-only tools (list_assets, list_phone_drafts) must not bump dataRevision()",
      );

      // 7. Nullable-documented fields pass schema validation cleanly
      const overviewDash = await executeTool(root, null, "get_dashboard", { domainSlug: null });
      assert.equal(
        errorCode(overviewDash),
        null,
        `get_dashboard({ domainSlug: null }) must succeed, got ${JSON.stringify(overviewDash)}`,
      );

      const unknownTool = await executeTool(root, null, "totally_nonexistent_tool", {});
      assert.equal(errorCode(unknownTool), "MALFORMED");

      record("declarative_schema_validation_and_rw_isolation");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs authz gate BEFORE schema validation so connected agents cannot probe forbidden tools or ungranted areas", async () => {
    const root = await freshVault();
    try {
      const noGrant: ConnectedGrant = {
        agentId: "agent-none",
        name: "No Grant",
        access: "read",
        domainSlugs: [],
        schedule: false,
      };
      const finReadGrant: ConnectedGrant = {
        agentId: "agent-fin-read",
        name: "Fin Reader",
        access: "read",
        domainSlugs: ["financial"],
        schedule: false,
      };

      const revBefore = dataRevision();

      // Empty args to companion-only tool -> NO_GRANT / FORBIDDEN, never MALFORMED
      const noGrantCall = await executeTool(root, null, "set_about_me", {}, undefined, noGrant);
      assert.equal(errorCode(noGrantCall), "NO_GRANT");

      const forbiddenCall = await executeTool(root, null, "set_about_me", {}, undefined, finReadGrant);
      assert.equal(errorCode(forbiddenCall), "FORBIDDEN");

      const forbiddenTheme = await executeTool(root, null, "write_theme", {}, undefined, finReadGrant);
      assert.equal(errorCode(forbiddenTheme), "FORBIDDEN");

      // Read-only agent calling a write tool with empty args -> FORBIDDEN, never MALFORMED
      const forbiddenWrite = await executeTool(root, null, "create_page", {}, undefined, finReadGrant);
      assert.equal(errorCode(forbiddenWrite), "FORBIDDEN");

      // Ungranted single-record read with partial args -> NOT_FOUND, never MALFORMED
      const ungrantedDb = await executeTool(
        root,
        null,
        "get_database",
        { domainSlug: "health" },
        undefined,
        finReadGrant,
      );
      assert.equal(errorCode(ungrantedDb), "NOT_FOUND");

      // Granted single-record read with missing required arg -> MALFORMED
      const grantedDbMalformed = await executeTool(
        root,
        null,
        "get_database",
        { domainSlug: "financial" },
        undefined,
        finReadGrant,
      );
      assert.equal(errorCode(grantedDbMalformed), "MALFORMED");

      assert.equal(dataRevision(), revBefore, "refused connected calls must not bump dataRevision()");
      record("authz_before_schema_no_oracle_leak");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("enforces single-handler parity, grant projection, lens isolation, and real actor attribution", async () => {
    const root = await freshVault();
    try {
      // Seed records in both financial (granted) and health (ungranted)
      const healthPage = await createPage(root, "health", { title: "Health Private" });
      assert.equal(healthPage.ok, true);
      const healthSig = await createSignal(root, {
        type: "thought",
        body: "Health secret thought",
        domainSlug: "health",
      });
      assert.equal(healthSig.ok, true);
      const sharedAsset = await saveAsset(root, {
        url: "https://example.com/shared-doc",
        name: "Shared Doc",
        areaSlugs: ["financial", "health"],
      });
      assert.equal(sharedAsset.ok, true);

      const finWriteGrant: ConnectedGrant = {
        agentId: "hire-fin-01",
        name: "Ledger Bot",
        access: "write",
        domainSlugs: ["financial"],
        schedule: true,
      };

      // 1. Connected agent ignores desktop `activeSlug: "health"` lens on get_doctrine
      const doctrine = (await executeTool(
        root,
        "health",
        "get_doctrine",
        {},
        undefined,
        finWriteGrant,
      )) as { domains?: Array<{ slug: string }> };
      assert.ok(Array.isArray(doctrine.domains), `expected domains array, got ${JSON.stringify(doctrine)}`);
      assert.deepEqual(
        doctrine.domains.map((d) => d.slug),
        ["financial"],
        "connected agent must only see granted domains, never desktop activeSlug",
      );

      // 2. Connected agent writes via unified pipeline: create_page -> update_page -> list_pages
      const revBeforeWrite = dataRevision();
      const createdPage = (await executeTool(
        root,
        "health",
        "create_page",
        { domainSlug: "financial", title: "Budget Canvas", actor: { type: "user", id: "spoof" } },
        undefined,
        finWriteGrant,
      )) as { page?: { id: string; title: string } };
      assert.ok(createdPage.page?.id, `create_page failed: ${JSON.stringify(createdPage)}`);
      assert.ok(dataRevision() > revBeforeWrite, "successful write must bump dataRevision()");

      const pagesList = (await executeTool(
        root,
        "health",
        "list_pages",
        {},
        undefined,
        finWriteGrant,
      )) as { pages?: Array<{ domainSlug: string; title: string }>; total?: number };
      assert.ok(Array.isArray(pagesList.pages));
      assert.equal(pagesList.pages.every((p) => p.domainSlug === "financial"), true);
      assert.equal(pagesList.total, pagesList.pages.length);

      // 3. Connected agent signal write + projection
      const createdSig = (await executeTool(
        root,
        null,
        "create_signal",
        { type: "notice", body: "Invoice due Friday", domainSlug: "financial" },
        undefined,
        finWriteGrant,
      )) as { signal?: { id: string } };
      assert.ok(createdSig.signal?.id, `create_signal failed: ${JSON.stringify(createdSig)}`);

      const sigList = (await executeTool(
        root,
        null,
        "list_signals",
        {},
        undefined,
        finWriteGrant,
      )) as { signals?: Array<{ domainSlug?: string; body?: string }>; total?: number };
      assert.ok(Array.isArray(sigList.signals));
      assert.equal(sigList.signals.length, 1);
      assert.equal(sigList.total, 1);
      assert.equal(sigList.signals[0]?.domainSlug, "financial");

      // 4. Shared asset projection hides ungranted "health" area slug
      const assetList = (await executeTool(
        root,
        null,
        "list_assets",
        {},
        undefined,
        finWriteGrant,
      )) as { assets?: Array<{ areaSlugs?: string[] }> };
      assert.ok(Array.isArray(assetList.assets) && assetList.assets.length === 1);
      assert.deepEqual(
        assetList.assets[0]?.areaSlugs,
        ["financial"],
        "shared asset must project out ungranted areaSlugs",
      );

      // 5. Life log attributes connected writes to the real grant actor, never spoofed args
      const logged = await readLog(root);
      assert.equal(logged.ok, true);
      const agentEntries = (logged.ok ? logged.value : []).filter(
        (entry) => entry.actor?.type === "agent" && entry.actor.id === "hire-fin-01",
      );
      assert.ok(
        agentEntries.length >= 2,
        `expected >=2 life-log entries attributed to hire-fin-01, found ${agentEntries.length}`,
      );
      assert.equal(
        agentEntries.every((e) => e.actor?.type === "agent" && e.actor.name === "Ledger Bot"),
        true,
        "every connected write must carry the roster actor name",
      );

      record("single_handler_parity_projection_and_actor_attribution", `${agentEntries.length} logged writes`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("emits the decisions topic and invalidates the decision cache whenever any MCP tool files a Decision", async () => {
    const root = await freshVault();
    const notices: Array<{ tool: string; topics: DataChangeTopic[] }> = [];
    let activeTool = "";
    const unsubscribe = onDataChanged((_rev, notice) => {
      notices.push({ tool: activeTool, topics: [...notice.topics] });
    });

    try {
      const filingCalls: Array<{ name: string; args: Record<string, unknown> }> = [
        {
          name: "create_goal",
          args: { name: "Ship real-time decision badge", domainSlug: "financial" },
        },
        {
          name: "create_project",
          args: { title: "Real-time decision notifications", domainSlug: "financial" },
        },
        {
          name: "create_library_document",
          args: {
            title: "Decision latency notes",
            bodyMarkdown: "Notes from Dec 27 analysis.",
            domainSlugs: ["financial"],
          },
        },
      ];

      for (const call of filingCalls) {
        // Pre-seed the decision list cache so we can prove the tool invalidated it.
        storeDecisionList(root, [], decisionListGeneration());
        assert.notEqual(cachedDecisionList(root), null, `cache should be warm before ${call.name}`);

        activeTool = call.name;
        const result = (await executeTool(root, null, call.name, call.args)) as {
          decisionId?: string;
        };
        assert.equal(errorCode(result), null, `${call.name} failed: ${JSON.stringify(result)}`);
        assert.ok(
          typeof result?.decisionId === "string" && result.decisionId.length > 0,
          `${call.name} should file a Decision with a decisionId, got ${JSON.stringify(result)}`,
        );
        assert.equal(
          cachedDecisionList(root),
          null,
          `${call.name} must invalidate the cached decision list when it files a Decision`,
        );
        const emitted = notices.filter((n) => n.tool === call.name);
        assert.ok(emitted.length > 0, `${call.name} did not emit a data-change notice`);
        assert.ok(
          emitted.some((n) => n.topics.includes("decisions") || n.topics.includes("all")),
          `${call.name} must emit the "decisions" topic so NavRail and DecisionInboxAutoOpen update immediately; got ${JSON.stringify(emitted)}`,
        );
      }

      // Control: a direct write that does NOT file a Decision must not spuriously emit "decisions".
      activeTool = "create_signal";
      const sigRes = await executeTool(root, null, "create_signal", {
        type: "thought",
        body: "Direct signal write without a decision",
        domainSlug: "financial",
      });
      assert.equal(errorCode(sigRes), null, `create_signal failed: ${JSON.stringify(sigRes)}`);
      const sigNotices = notices.filter((n) => n.tool === "create_signal");
      assert.ok(sigNotices.length > 0, "create_signal did not emit a data-change notice");
      assert.equal(
        sigNotices.some((n) => n.topics.includes("decisions")),
        false,
        `create_signal should not emit "decisions", got ${JSON.stringify(sigNotices)}`,
      );

      record("decision_filing_tools_emit_decisions_topic_and_invalidate_cache", `${filingCalls.length} tools verified`);

      fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
      fs.writeFileSync(
        ARTIFACT,
        `${JSON.stringify(
          {
            suite: "tool-pipeline-e2e",
            pass: true,
            toolCount: TOOL_REGISTRY.size,
            checks,
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      unsubscribe();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
