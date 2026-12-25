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
  createIdealState,
  createVault,
  saveAsset,
  saveAssetBoard,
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
 *  6. The artifact is written by a failing run. Failures throw, so it only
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
    assert.equal(SOUL_STAMP, "<!-- lifequest-soul: 10 -->", "SOUL_STAMP was not bumped to 10");
    checks.prompt = {
      soulStamp: SOUL_STAMP,
      soulNamesTools: toolNames.filter((name) => COMPANION_SOUL.includes(name)),
      forbidsRewrite: COMPANION_SOUL.includes("Do not rewrite Premise"),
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
