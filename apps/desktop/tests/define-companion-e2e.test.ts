import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  ALL_TOOL_DEFS,
  COMPANION_ONLY_TOOLS,
  DEFINE_TOOL_DEFS,
  SCHEMA_VERSION,
  archiveDomain,
  createDecision,
  createDomain,
  createIdealState,
  createVault,
  getDocument,
  listDecisions,
  listDoctrineRevisions,
  openVault,
  resolveDecision,
  saveAsset,
  saveAssetBoard,
  saveDocument,
  setDocumentLocked,
  toolAllowed,
  type ConnectedGrant,
} from "@lifequest/vault-core";
import { channelMayChangeData, toolMayChangeData } from "../electron/data-revision.ts";
import { COMPANION_SOUL, SOUL_STAMP } from "../electron/companion-profile.ts";

/**
 * The MCP door (`map-tools.ts`) is an Electron-main module, and two of its
 * transitive imports cannot load under plain Node on this branch: `theme-tools.ts`
 * imports `./theme-background.js` / `./theme-store.js` while the files are `.ts`,
 * and it named-imports `electron.app`. Resolve those two for this Node-only test
 * so the real `executeTool` runs; the stub is never called by the Define tools.
 */
const ELECTRON_STUB_URL = `data:text/javascript,${encodeURIComponent(
  "export const app = { getPath: () => '/tmp', on: () => {} }; export default { app };",
)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "electron") {
      return { url: ELECTRON_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith(".js") && context.parentURL?.startsWith("file:")) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return {
          url: new URL(specifier.replace(/\.js$/, ".ts"), context.parentURL).href,
          shortCircuit: true,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

/**
 * The Define wing as the companion is allowed to read it, end to end, against a
 * real vault on disk: the Vision board and Ideal State's read tools, the grant
 * gate that keeps them companion-only, and the change-signal classification
 * that keeps their reads from repainting the dashboard.
 *
 * ── How this can fail (written before the assertions) ────────────────────────
 *
 *  1. `get_vision_board` drops blocks, returns a bare array, or fails to enrich
 *     a picture block with the asset's name and caption — or treats a missing
 *     picture as fatal instead of `imageName: null` / `imageCaption: null`.
 *  2. `list_ideal_states` omits a document, returns bodies it should not, or
 *     `get_ideal_state` returns the wrong shape or the wrong error code for a
 *     missing id (`NOT_FOUND`) versus a malformed one (`MALFORMED`).
 *  3. A connected agent is allowed a Define tool (missing from
 *     `COMPANION_ONLY_TOOLS`, or classified as a domain read) instead of
 *     `FORBIDDEN`, or the tools are missing from `ALL_TOOL_DEFS` / advertised
 *     twice.
 *  4. `data-revision.ts` treats an Ideal State write as a read (the dashboard
 *     card never sees it), or a Define read as a write (every list triggers a
 *     whole-vault repaint).
 *  5. `COMPANION_SOUL` still says "Do not rewrite Premise…", or never names
 *     the new Define read tools, or carries no bumped `SOUL_STAMP`.
 *  6. Principles is not a first-class doctrine section: no `principles.md`
 *     created on a fresh vault/open (or a schema bump), `get_doctrine` omits
 *     `principles` for the companion or a granted connected agent, an agent
 *     `update_document` on `principles` writes instead of filing a pending
 *     Decision, approving it drops the lock state, or a locked `principles`
 *     document accepts an in-place edit.
 *  7. The artifact is written by a failing run. Failures throw, so it only
 *     exists for a run that held.
 *
 * Artifact: `e2e/artifacts/define-companion.json`.
 * Runs under `node --experimental-strip-types --test tests/define-companion-e2e.test.ts`.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/define-companion.json");

const MISSING_ASSET_ID = "00000000-0000-4000-8000-000000000000";
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type ToolError = { error?: { code?: string; message?: string } };

describe("define companion e2e", () => {
  it("reads the Vision board and Ideal State as the companion, refuses connected agents, and classifies the calls", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-define-companion-"));
    const vaultRoot = path.join(workDir, "vault");
    const checks: Record<string, unknown> = {};
    const { executeTool } = (await import("../electron/map-tools.ts")) as {
      executeTool: (
        root: string,
        activeSlug: string | null,
        name: string,
        args: unknown,
        actor?: { type: "agent"; id: string; name: string },
        grant?: ConnectedGrant,
      ) => Promise<unknown>;
    };

    const createdVault = await createVault(vaultRoot, "Define Companion Rig");
    assert.equal(
      createdVault.ok,
      true,
      `createVault failed: ${createdVault.ok ? "" : createdVault.error}`,
    );

    // ── fixtures: one real image asset, a board with text + two image blocks,
    //    and one Ideal State document ────────────────────────────────────────
    const asset = await saveAsset(vaultRoot, {
      bytes: PNG_HEADER,
      name: "vision-sunrise.png",
      caption: "Sunrise over the sea",
      width: 1,
      height: 1,
    });
    assert.equal(asset.ok, true, `saveAsset failed: ${asset.ok ? "" : asset.error}`);
    if (!asset.ok) return;
    assert.equal(asset.value.kind, "image", "the PNG fixture was not stored as an image");
    const assetId = asset.value.id;

    const savedBoard = await saveAssetBoard(vaultRoot, {
      blocks: [
        { id: "block-heading", kind: "heading", text: "The life I am building" },
        { id: "block-text", kind: "text", text: "A quiet house by the sea." },
        {
          id: "block-bullets",
          kind: "bullets",
          items: ["Write every morning", "Walk at dusk"],
        },
        { id: "block-image", kind: "image", imageId: assetId, caption: "Morning light" },
        {
          id: "block-missing-image",
          kind: "image",
          imageId: MISSING_ASSET_ID,
          caption: "Lost picture",
        },
      ],
    });
    assert.equal(
      savedBoard.ok,
      true,
      `saveAssetBoard failed: ${savedBoard.ok ? "" : savedBoard.error}`,
    );

    const ideal = await createIdealState(vaultRoot, {
      title: "The calm future",
      bodyMarkdown: "Wake before the house.\n\n- walk\n- write",
    });
    assert.equal(
      ideal.ok,
      true,
      `createIdealState failed: ${ideal.ok ? "" : ideal.error}`,
    );
    if (!ideal.ok) return;
    const idealId = ideal.value.id;

    // ── 1. the companion reads the Vision board, with resolved image data ───
    const boardResult = (await executeTool(vaultRoot, null, "get_vision_board", {})) as {
      blocks?: Array<Record<string, unknown>>;
      updatedAt?: string;
    } & ToolError;
    assert.ok(boardResult.blocks, `get_vision_board failed: ${JSON.stringify(boardResult)}`);
    assert.equal(typeof boardResult.updatedAt, "string");
    const blocks = boardResult.blocks!;
    assert.equal(blocks.length, 5, "the board did not return every block");
    const imageBlock = blocks.find((block) => block.id === "block-image");
    assert.ok(imageBlock, "the real image block is missing");
    assert.equal(imageBlock!.imageName, "vision-sunrise.png");
    assert.equal(imageBlock!.imageCaption, "Sunrise over the sea");
    const missingBlock = blocks.find((block) => block.id === "block-missing-image");
    assert.ok(missingBlock, "the missing-asset image block is missing");
    assert.equal(missingBlock!.imageName, null, "a missing picture must resolve to null name");
    assert.equal(missingBlock!.imageCaption, null, "a missing picture must resolve to null caption");
    checks.visionBoard = {
      updatedAt: boardResult.updatedAt,
      blockCount: blocks.length,
      image: { imageName: imageBlock!.imageName, imageCaption: imageBlock!.imageCaption },
      missingImage: {
        imageName: missingBlock!.imageName,
        imageCaption: missingBlock!.imageCaption,
      },
    };

    // ── 2. the companion lists and reads Ideal State ────────────────────────
    const listResult = (await executeTool(vaultRoot, null, "list_ideal_states", {})) as {
      documents?: Array<{ id: string; title: string | null; updatedAt: string | null }>;
    } & ToolError;
    assert.ok(listResult.documents, `list_ideal_states failed: ${JSON.stringify(listResult)}`);
    assert.equal(listResult.documents!.length, 1, "the index did not list the document");
    assert.equal(listResult.documents![0]!.id, idealId);
    assert.equal(listResult.documents![0]!.title, "The calm future");
    assert.equal(
      (listResult.documents![0] as Record<string, unknown>).bodyMarkdown,
      undefined,
      "the index leaked a document body",
    );

    const docResult = (await executeTool(vaultRoot, null, "get_ideal_state", {
      id: idealId,
    })) as { id?: string; title?: string; bodyMarkdown?: string } & ToolError;
    assert.equal(docResult.id, idealId, `get_ideal_state failed: ${JSON.stringify(docResult)}`);
    assert.equal(docResult.title, "The calm future");
    assert.match(docResult.bodyMarkdown ?? "", /Wake before the house\./);
    assert.match(docResult.bodyMarkdown ?? "", /- walk/);

    const notFound = (await executeTool(vaultRoot, null, "get_ideal_state", {
      id: MISSING_ASSET_ID,
    })) as ToolError;
    assert.equal(notFound.error?.code, "NOT_FOUND", "a missing document must answer NOT_FOUND");
    const malformed = (await executeTool(vaultRoot, null, "get_ideal_state", {
      id: "../escape",
    })) as ToolError;
    assert.equal(malformed.error?.code, "MALFORMED", "a path-shaped id must answer MALFORMED");
    checks.idealState = {
      documents: listResult.documents,
      read: { id: docResult.id, title: docResult.title },
      notFound: notFound.error,
      malformed: malformed.error,
    };

    // ── 3. the tools are advertised and companion-only ──────────────────────
    const toolNames = ["get_vision_board", "list_ideal_states", "get_ideal_state"];
    assert.deepEqual(
      DEFINE_TOOL_DEFS.map((def) => def.name).sort(),
      [...toolNames].sort(),
      "DEFINE_TOOL_DEFS does not define exactly the three Define tools",
    );
    for (const toolName of toolNames) {
      assert.equal(
        ALL_TOOL_DEFS.filter((def) => def.name === toolName).length,
        1,
        `${toolName} is missing from ALL_TOOL_DEFS or advertised twice`,
      );
      assert.equal(
        COMPANION_ONLY_TOOLS.has(toolName),
        true,
        `${toolName} is not classified as companion-only`,
      );
    }
    const grant: ConnectedGrant = {
      agentId: "agent-define",
      name: "Hire",
      access: "write",
      domainSlugs: ["financial"],
      schedule: false,
    };
    for (const toolName of toolNames) {
      assert.equal(toolAllowed(toolName, grant), "FORBIDDEN", `${toolName} was allowed to a grant`);
    }
    const connectedActor = { type: "agent", id: "agent-define", name: "Hire" } as const;
    for (const [toolName, args] of [
      ["get_vision_board", {}],
      ["list_ideal_states", {}],
      ["get_ideal_state", { id: idealId }],
    ] as const) {
      const refused = (await executeTool(
        vaultRoot,
        null,
        toolName,
        args,
        connectedActor,
        grant,
      )) as ToolError;
      assert.equal(
        refused.error?.code,
        "FORBIDDEN",
        `a connected agent could call ${toolName}: ${JSON.stringify(refused)}`,
      );
    }
    checks.grantGate = {
      companionOnly: toolNames.filter((name) => COMPANION_ONLY_TOOLS.has(name)),
      toolAllowed: Object.fromEntries(toolNames.map((name) => [name, toolAllowed(name, grant)])),
    };

    // ── 4. change-signal classification ─────────────────────────────────────
    for (const channel of ["ideal-state:create", "ideal-state:update", "ideal-state:delete"]) {
      assert.equal(
        channelMayChangeData(channel),
        true,
        `${channel} was not classified as a mutating channel`,
      );
    }
    for (const toolName of toolNames) {
      assert.equal(
        toolMayChangeData(toolName),
        false,
        `${toolName} was not classified as a read-only tool`,
      );
    }
    checks.dataRevision = {
      mutatingChannels: ["ideal-state:create", "ideal-state:update", "ideal-state:delete"].map(
        (channel) => [channel, channelMayChangeData(channel)],
      ),
      readOnlyTools: Object.fromEntries(toolNames.map((name) => [name, toolMayChangeData(name)])),
    };

    // ── 5. the companion prompt is reconciled with the tools ────────────────
    assert.equal(
      COMPANION_SOUL.includes("Do not rewrite Premise"),
      false,
      "COMPANION_SOUL still forbids rewriting Premise/Vision/Purpose/Strategy",
    );
    assert.equal(
      COMPANION_SOUL.includes("pending Decision"),
      true,
      "COMPANION_SOUL does not say an agent doctrine edit files a pending Decision",
    );
    for (const toolName of toolNames) {
      assert.equal(
        COMPANION_SOUL.includes(toolName),
        true,
        `COMPANION_SOUL does not name ${toolName}`,
      );
    }
    assert.equal(COMPANION_SOUL.includes(SOUL_STAMP), true, "COMPANION_SOUL carries no SOUL_STAMP");
    assert.equal(SOUL_STAMP, "<!-- lifequest-soul: 11 -->", "SOUL_STAMP was not bumped to 11");
    checks.prompt = {
      soulStamp: SOUL_STAMP,
      soulNamesTools: toolNames.filter((name) => COMPANION_SOUL.includes(name)),
      forbidsRewrite: COMPANION_SOUL.includes("Do not rewrite Premise"),
    };

    // ── 6. Principles: auto-created file, doctrine reads, agent Decision, lock ──
    // A fresh vault creates `principles.md` for every area, with no schema bump.
    assert.equal(SCHEMA_VERSION, 1, "the schema version changed for Principles");
    const principlesFile = path.join(vaultRoot, "domains", "life", "principles.md");
    assert.equal(
      fs.existsSync(principlesFile),
      true,
      "createVault did not create domains/life/principles.md",
    );
    assert.match(
      fs.readFileSync(principlesFile, "utf8"),
      /^title: Principles$/m,
      "the created principles.md does not carry the Principles title",
    );

    // A vault whose `principles.md` is missing gains it back on open, empty and
    // unlocked, the same rule every other doctrine file follows.
    fs.rmSync(principlesFile, { force: true });
    const opened = await openVault(vaultRoot);
    assert.equal(opened.ok, true, `openVault failed: ${opened.ok ? "" : opened.error}`);
    if (!opened.ok) return;
    assert.equal(opened.value.lifequest.schemaVersion, 1, "openVault changed the schema version");
    const lifeArea = opened.value.domains.find((domain) => domain.slug === "life");
    assert.ok(lifeArea, "the Life area vanished from the snapshot");
    assert.equal(lifeArea!.documents.principles.kind, "principles");
    assert.equal(lifeArea!.documents.principles.title, "Principles");
    assert.equal(lifeArea!.documents.principles.locked, false);
    assert.equal(lifeArea!.documents.principles.bodyMarkdown, "");
    assert.equal(
      fs.existsSync(principlesFile),
      true,
      "openVault did not recreate the missing principles.md",
    );
    checks.principlesFile = {
      path: "domains/life/principles.md",
      schemaVersion: SCHEMA_VERSION,
      title: lifeArea!.documents.principles.title,
      recreatedOnOpen: fs.existsSync(principlesFile),
    };

    // `get_doctrine` returns principles for the companion, single-domain and all.
    const companionDoctrine = (await executeTool(vaultRoot, null, "get_doctrine", {
      domainSlug: "life",
    })) as { slug?: string; principles?: { kind?: string; title?: string } } & ToolError;
    assert.equal(
      companionDoctrine.principles?.kind,
      "principles",
      `get_doctrine (companion, single domain) omitted principles: ${JSON.stringify(companionDoctrine)}`,
    );
    assert.equal(companionDoctrine.principles?.title, "Principles");
    const companionAll = (await executeTool(vaultRoot, null, "get_doctrine", {})) as {
      domains?: Array<{ slug?: string; principles?: { kind?: string } }>;
    } & ToolError;
    const lifeListed = companionAll.domains?.find((domain) => domain.slug === "life");
    assert.equal(
      lifeListed?.principles?.kind,
      "principles",
      `get_doctrine (companion, all domains) omitted principles: ${JSON.stringify(companionAll)}`,
    );

    // A granted connected agent sees principles too — and only in its granted area.
    const principlesGrant: ConnectedGrant = {
      agentId: "agent-principles",
      name: "Principles Bot",
      access: "write",
      domainSlugs: ["life"],
      schedule: false,
    };
    const principlesActor = {
      type: "agent",
      id: "agent-principles",
      name: "Principles Bot",
    } as const;
    const agentDoctrine = (await executeTool(
      vaultRoot,
      null,
      "get_doctrine",
      {},
      undefined,
      principlesGrant,
    )) as { domains?: Array<{ slug?: string; principles?: { kind?: string } }> } & ToolError;
    assert.deepEqual(
      agentDoctrine.domains?.map((domain) => domain.slug),
      ["life"],
      `a granted agent saw outside its grant: ${JSON.stringify(agentDoctrine)}`,
    );
    assert.equal(
      agentDoctrine.domains?.[0]?.principles?.kind,
      "principles",
      `get_doctrine (connected agent) omitted principles: ${JSON.stringify(agentDoctrine)}`,
    );

    // The operator locks Principles; an agent edit files a pending Decision,
    // the file does not change, and approving it writes the body and keeps the lock.
    const locked = await setDocumentLocked(vaultRoot, "life", "principles", true);
    assert.equal(locked.ok, true, `setDocumentLocked(principles) failed: ${locked.ok ? "" : locked.error}`);
    if (!locked.ok) return;
    assert.equal(locked.value.locked, true);

    const proposedBody = "Standing rule: no decisions after 9pm.";
    const agentUpdate = (await executeTool(
      vaultRoot,
      null,
      "update_document",
      { domainSlug: "life", kind: "principles", body: proposedBody },
      principlesActor,
      principlesGrant,
    )) as { decisionId?: string; status?: string; record?: unknown } & ToolError;
    assert.equal(
      agentUpdate.status,
      "pending",
      `an agent update to principles did not file a pending Decision: ${JSON.stringify(agentUpdate)}`,
    );
    assert.equal(typeof agentUpdate.decisionId, "string");
    assert.equal(agentUpdate.record, undefined, "an agent update wrote principles.md directly");

    const decisions = await listDecisions(vaultRoot);
    assert.equal(decisions.ok, true, `listDecisions failed: ${decisions.ok ? "" : decisions.error}`);
    if (!decisions.ok) return;
    const pending = decisions.value.find((decision) => decision.id === agentUpdate.decisionId);
    assert.ok(pending, "the filed Decision is not in the inbox");
    assert.deepEqual(
      pending!.target,
      { type: "doctrine", domainSlug: "life", kind: "principles" },
      "the Decision did not target the principles document",
    );
    const beforeApprove = await getDocument(vaultRoot, "life", "principles");
    assert.equal(beforeApprove.ok, true);
    if (!beforeApprove.ok) return;
    assert.equal(
      beforeApprove.value.bodyMarkdown,
      "",
      "principles.md changed before the Decision was approved",
    );

    const approved = await resolveDecision(vaultRoot, agentUpdate.decisionId!, "approved");
    assert.equal(approved.ok, true, `approving the principles Decision failed: ${approved.ok ? "" : approved.error}`);
    const afterApprove = await getDocument(vaultRoot, "life", "principles");
    assert.equal(afterApprove.ok, true);
    if (!afterApprove.ok) return;
    assert.equal(afterApprove.value.bodyMarkdown.trim(), proposedBody);
    assert.equal(afterApprove.value.locked, true, "approving a Decision dropped the Principles lock");

    // A locked Principles document refuses an in-place edit...
    const refused = await saveDocument(vaultRoot, "life", "principles", "Edited in place");
    assert.equal(refused.ok, false, "a locked principles document accepted an in-place edit");
    if (refused.ok) return;
    assert.match(refused.error, /locked/i, `unexpected refusal: ${refused.error}`);

    // ...and an unlocked one saves and re-locks.
    const unlocked = await setDocumentLocked(vaultRoot, "life", "principles", false);
    assert.equal(unlocked.ok, true, `unlocking principles failed: ${unlocked.ok ? "" : unlocked.error}`);
    const saved = await saveDocument(
      vaultRoot,
      "life",
      "principles",
      "Say no before the calendar fills.",
      "Principles",
    );
    assert.equal(saved.ok, true, `saveDocument(principles) failed: ${saved.ok ? "" : saved.error}`);
    if (!saved.ok) return;
    assert.equal(saved.value.kind, "principles");
    assert.equal(saved.value.bodyMarkdown.trim(), "Say no before the calendar fills.");
    const relocked = await setDocumentLocked(vaultRoot, "life", "principles", true);
    assert.equal(relocked.ok, true, `re-locking principles failed: ${relocked.ok ? "" : relocked.error}`);
    if (relocked.ok) assert.equal(relocked.value.locked, true);

    checks.principles = {
      getDoctrine: {
        companionSingle: companionDoctrine.principles,
        companionAll: lifeListed?.principles,
        connectedAgent: agentDoctrine.domains?.[0]?.principles,
      },
      agentDecision: {
        decisionId: agentUpdate.decisionId,
        target: pending!.target,
        approved: approved.ok,
        lockedAfterApprove: afterApprove.value.locked,
        bodyAfterApprove: afterApprove.value.bodyMarkdown.trim(),
      },
      lock: {
        refusedEdit: refused.error,
        savedBody: saved.value.bodyMarkdown.trim(),
        relocked: relocked.ok && relocked.value.locked,
      },
    };

    // ── 7. Belief & Principles evolution history ────────────────────────────
    const userActor = { type: "user" } as const;
    const premiseHistoryFile = path.join(
      vaultRoot,
      "domains",
      "life",
      "history",
      "premise.jsonl",
    );

    // A real save with a change note records a revision (append-only JSONL).
    const premiseFirst = await saveDocument(
      vaultRoot,
      "life",
      "premise",
      "Health is the base of everything.",
      "Beliefs & Premise",
      userActor,
      "First draft of what I believe.",
    );
    assert.equal(
      premiseFirst.ok,
      true,
      `saveDocument(premise #1) failed: ${premiseFirst.ok ? "" : premiseFirst.error}`,
    );
    const premiseSecondBody =
      "Health is the base; sleep is the first practice.";
    const premiseSecond = await saveDocument(
      vaultRoot,
      "life",
      "premise",
      premiseSecondBody,
      "Beliefs & Premise",
      userActor,
      "Sleep is the first practice after a bad month.",
    );
    assert.equal(
      premiseSecond.ok,
      true,
      `saveDocument(premise #2) failed: ${premiseSecond.ok ? "" : premiseSecond.error}`,
    );
    assert.equal(
      fs.existsSync(premiseHistoryFile),
      true,
      "domains/life/history/premise.jsonl was not created",
    );
    const premiseLines = fs
      .readFileSync(premiseHistoryFile, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0);
    assert.equal(
      premiseLines.length,
      2,
      `premise history holds ${premiseLines.length} lines, expected 2`,
    );

    const premiseHistory = await listDoctrineRevisions(vaultRoot, "life", "premise");
    assert.equal(
      premiseHistory.ok,
      true,
      `listDoctrineRevisions(premise) failed: ${premiseHistory.ok ? "" : premiseHistory.error}`,
    );
    if (!premiseHistory.ok) return;
    assert.equal(premiseHistory.value.length, 2, "premise history did not list both revisions");
    assert.equal(premiseHistory.value[0]!.note, "Sleep is the first practice after a bad month.");
    assert.equal(premiseHistory.value[1]!.note, "First draft of what I believe.");
    assert.equal(premiseHistory.value[0]!.source, "save");
    assert.equal(premiseHistory.value[0]!.kind, "premise");
    assert.deepEqual(premiseHistory.value[0]!.actor, { type: "user" });
    assert.equal(
      premiseHistory.value[0]!.previousBodyMarkdown.trim(),
      "Health is the base of everything.",
      "the newest revision did not keep the previous body",
    );
    assert.equal(premiseHistory.value[0]!.bodyMarkdown.trim(), premiseSecondBody);
    assert.ok(
      Date.parse(premiseHistory.value[0]!.savedAt) >=
        Date.parse(premiseHistory.value[1]!.savedAt),
      "premise history is not newest-first",
    );

    // A no-op save (same title, same body) records no duplicate revision.
    const premiseNoop = await saveDocument(
      vaultRoot,
      "life",
      "premise",
      premiseSecondBody,
      "Beliefs & Premise",
      userActor,
      "This note must not be recorded.",
    );
    assert.equal(
      premiseNoop.ok,
      true,
      `no-op saveDocument(premise) failed: ${premiseNoop.ok ? "" : premiseNoop.error}`,
    );
    const afterNoop = await listDoctrineRevisions(vaultRoot, "life", "premise");
    assert.equal(afterNoop.ok, true);
    if (!afterNoop.ok) return;
    assert.equal(
      afterNoop.value.length,
      2,
      "a no-op save appended a duplicate revision",
    );

    // MCP get_doctrine_history returns the same newest-first timeline.
    const mcpPremiseHistory = (await executeTool(
      vaultRoot,
      null,
      "get_doctrine_history",
      { domainSlug: "life", kind: "premise" },
    )) as {
      domainSlug?: string;
      kind?: string;
      revisions?: Array<{ note?: string | null; source?: string }>;
    } & ToolError;
    assert.equal(
      mcpPremiseHistory.domainSlug,
      "life",
      `get_doctrine_history failed: ${JSON.stringify(mcpPremiseHistory)}`,
    );
    assert.equal(mcpPremiseHistory.kind, "premise");
    assert.equal(mcpPremiseHistory.revisions?.length, 2);
    assert.equal(
      mcpPremiseHistory.revisions?.[0]?.note,
      "Sleep is the first practice after a bad month.",
    );

    // Approving a doctrine Decision appends a `source: "decision"` revision
    // carrying the Decision's rationale and actor.
    const premiseDecision = await createDecision(vaultRoot, {
      target: { type: "doctrine", domainSlug: "life", kind: "premise" },
      rationale: "Recovery research changed my mind.",
      proposedTitle: "Beliefs & Premise",
      previousTitle: "Beliefs & Premise",
      proposedBodyMarkdown:
        "Health is the base; sleep is the first practice.\n\nRecovery is part of the work.",
      previousBodyMarkdown: premiseSecondBody,
      actor: principlesActor,
    });
    assert.equal(
      premiseDecision.ok,
      true,
      `createDecision(premise) failed: ${premiseDecision.ok ? "" : premiseDecision.error}`,
    );
    if (!premiseDecision.ok) return;
    const premiseApproved = await resolveDecision(
      vaultRoot,
      premiseDecision.value.id,
      "approved",
    );
    assert.equal(
      premiseApproved.ok,
      true,
      `approving the premise Decision failed: ${premiseApproved.ok ? "" : premiseApproved.error}`,
    );
    const afterDecision = await listDoctrineRevisions(vaultRoot, "life", "premise");
    assert.equal(afterDecision.ok, true);
    if (!afterDecision.ok) return;
    assert.equal(afterDecision.value.length, 3, "the approved Decision added no revision");
    assert.equal(afterDecision.value[0]!.source, "decision");
    assert.equal(afterDecision.value[0]!.note, "Recovery research changed my mind.");
    assert.deepEqual(afterDecision.value[0]!.actor, principlesActor);
    assert.equal(afterDecision.value[0]!.previousBodyMarkdown.trim(), premiseSecondBody);
    assert.match(afterDecision.value[0]!.bodyMarkdown, /Recovery is part of the work\./);

    // Principles: a save with a change note is recorded newest-first too.
    const principlesUnlocked = await setDocumentLocked(vaultRoot, "life", "principles", false);
    assert.equal(
      principlesUnlocked.ok,
      true,
      `unlocking principles failed: ${principlesUnlocked.ok ? "" : principlesUnlocked.error}`,
    );
    const baselinePrinciples = await listDoctrineRevisions(vaultRoot, "life", "principles");
    assert.equal(baselinePrinciples.ok, true);
    if (!baselinePrinciples.ok) return;
    const baselinePrinciplesCount = baselinePrinciples.value.length;
    const principlesSave = await saveDocument(
      vaultRoot,
      "life",
      "principles",
      "Say no before the calendar fills. Protect the mornings.",
      "Principles",
      userActor,
      "Protect the mornings after a late night.",
    );
    assert.equal(
      principlesSave.ok,
      true,
      `saveDocument(principles with note) failed: ${principlesSave.ok ? "" : principlesSave.error}`,
    );
    const principlesHistory = await listDoctrineRevisions(vaultRoot, "life", "principles");
    assert.equal(principlesHistory.ok, true);
    if (!principlesHistory.ok) return;
    assert.equal(
      principlesHistory.value.length,
      baselinePrinciplesCount + 1,
      "saving principles with a note did not append exactly one revision",
    );
    assert.equal(principlesHistory.value[0]!.note, "Protect the mornings after a late night.");
    assert.equal(principlesHistory.value[0]!.source, "save");
    assert.equal(principlesHistory.value[0]!.kind, "principles");
    const principlesHistoryFile = path.join(
      vaultRoot,
      "domains",
      "life",
      "history",
      "principles.jsonl",
    );
    assert.equal(
      fs.existsSync(principlesHistoryFile),
      true,
      "domains/life/history/principles.jsonl was not created",
    );
    // The approved principles Decision from the earlier step also left a
    // source: "decision" revision.
    assert.equal(
      principlesHistory.value.some((revision) => revision.source === "decision"),
      true,
      "the earlier approved principles Decision left no decision revision",
    );

    // A locked area (Health is seeded locked) refuses the engine and the tool.
    const lockedList = await listDoctrineRevisions(vaultRoot, "health", "premise");
    assert.equal(lockedList.ok, false, "a locked area returned doctrine revisions");
    if (!lockedList.ok) {
      assert.match(lockedList.error, /locked|unavailable|not archived|Domain not found/i);
    }
    const lockedTool = (await executeTool(vaultRoot, null, "get_doctrine_history", {
      domainSlug: "health",
      kind: "premise",
    })) as ToolError;
    assert.equal(
      lockedTool.error?.code,
      "NOT_FOUND",
      `get_doctrine_history on a locked area was not NOT_FOUND: ${JSON.stringify(lockedTool)}`,
    );

    // An archived area refuses both doors too.
    const createdTemp = await createDomain(vaultRoot, { name: "Temp Archive" });
    assert.equal(
      createdTemp.ok,
      true,
      `createDomain(temp) failed: ${createdTemp.ok ? "" : createdTemp.error}`,
    );
    if (!createdTemp.ok) return;
    const tempSlug = createdTemp.value.slug;
    const tempSaved = await saveDocument(
      vaultRoot,
      tempSlug,
      "premise",
      "A belief before the area was archived.",
      "Beliefs & Premise",
      userActor,
      "Recorded before archive.",
    );
    assert.equal(
      tempSaved.ok,
      true,
      `saveDocument(temp/premise) failed: ${tempSaved.ok ? "" : tempSaved.error}`,
    );
    const tempArchived = await archiveDomain(vaultRoot, tempSlug);
    assert.equal(
      tempArchived.ok,
      true,
      `archiveDomain(temp) failed: ${tempArchived.ok ? "" : tempArchived.error}`,
    );
    const archivedList = await listDoctrineRevisions(vaultRoot, tempSlug, "premise");
    assert.equal(archivedList.ok, false, "an archived area returned doctrine revisions");
    const archivedTool = (await executeTool(vaultRoot, null, "get_doctrine_history", {
      domainSlug: tempSlug,
      kind: "premise",
    })) as ToolError;
    assert.equal(
      archivedTool.error?.code,
      "NOT_FOUND",
      `get_doctrine_history on an archived area was not NOT_FOUND: ${JSON.stringify(archivedTool)}`,
    );

    // Connected agent: outside the grant is NOT_FOUND, inside the grant reads.
    const outsideGrant: ConnectedGrant = {
      agentId: "agent-evolution-outside",
      name: "Outside",
      access: "read",
      domainSlugs: ["financial"],
      schedule: false,
    };
    const outsideHistory = (await executeTool(
      vaultRoot,
      null,
      "get_doctrine_history",
      { domainSlug: "life", kind: "premise" },
      connectedActor,
      outsideGrant,
    )) as ToolError;
    assert.equal(
      outsideHistory.error?.code,
      "NOT_FOUND",
      `a connected agent outside the grant read history: ${JSON.stringify(outsideHistory)}`,
    );
    const insideGrant: ConnectedGrant = {
      agentId: "agent-evolution-inside",
      name: "Inside",
      access: "read",
      domainSlugs: ["life"],
      schedule: false,
    };
    const insideHistory = (await executeTool(
      vaultRoot,
      null,
      "get_doctrine_history",
      { domainSlug: "life", kind: "premise" },
      connectedActor,
      insideGrant,
    )) as {
      domainSlug?: string;
      revisions?: Array<{ note?: string | null }>;
    } & ToolError;
    assert.equal(
      insideHistory.domainSlug,
      "life",
      `a connected agent inside the grant could not read history: ${JSON.stringify(insideHistory)}`,
    );
    assert.equal(insideHistory.revisions?.length, 3);
    assert.equal(toolMayChangeData("get_doctrine_history"), false);
    assert.equal(
      ALL_TOOL_DEFS.filter((def) => def.name === "get_doctrine_history").length,
      1,
      "get_doctrine_history is missing from ALL_TOOL_DEFS or advertised twice",
    );
    assert.equal(
      toolAllowed("get_doctrine_history", insideGrant),
      "allow",
      "get_doctrine_history was not allowed to a granted connected agent",
    );

    checks.evolutionHistory = {
      premiseFile: "domains/life/history/premise.jsonl",
      premiseRevisions: afterDecision.value.map((revision) => ({
        source: revision.source,
        note: revision.note,
        actor: revision.actor,
      })),
      noopAppended: afterNoop.value.length - 2,
      mcpRevisions: mcpPremiseHistory.revisions?.length ?? null,
      contrast: {
        decision: {
          source: afterDecision.value[0]!.source,
          note: afterDecision.value[0]!.note,
          actor: afterDecision.value[0]!.actor,
        },
      },
      principlesRevisions: principlesHistory.value.length,
      lockedRefused: lockedList.ok ? "accepted" : lockedList.error,
      lockedTool: lockedTool.error,
      archivedRefused: archivedList.ok ? "accepted" : archivedList.error,
      archivedTool: archivedTool.error,
      outsideGrant: outsideHistory.error,
      insideGrant: (insideHistory.revisions ?? []).length,
      readOnly: toolMayChangeData("get_doctrine_history"),
    };

    // ── the artifact (only a held run reaches this point) ───────────────────
    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    const report = {
      pass: true,
      what: "Define wing for the companion: Vision board and Ideal State read tools, grant gate, change signal, prompt",
      command: "node --experimental-strip-types --test tests/define-companion-e2e.test.ts",
      checks,
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(ARTIFACT, `${JSON.stringify(report, null, 2)}\n`);
    assert.equal(fs.existsSync(ARTIFACT), true, "the run wrote no artifact");

    fs.rmSync(workDir, { recursive: true, force: true });
  });
});
