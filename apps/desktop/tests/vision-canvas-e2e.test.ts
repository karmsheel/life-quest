import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  DEFINE_TOOL_DEFS,
  USER_ACTOR,
  archiveDomain,
  createVault,
  deleteAsset,
  executeDefineTool,
  getAssetBoard,
  listAssets,
  openLiveDomain,
  saveAsset,
  saveAssetBoard,
  unlockDomain,
} from "@lifequest/vault-core";
import {
  generateVisionImage,
  visionGenerateRequest,
  VISION_IMAGE_SIZES,
  VISION_PROMPT_MAX,
  DEFAULT_VISION_IMAGE_MODEL,
} from "../electron/vision-image-gen.ts";
import { setVisionImageE2eOverride } from "../electron/e2e-overrides.ts";
import { channelMayChangeData } from "../electron/data-revision.ts";
import { endpointRefusal } from "../shared/pi-endpoint.ts";
import { startImageGenTwin } from "../e2e/twins/image-gen.mjs";

/**
 * Per-area Vision boards, Canvas layout and tile spans, deletion citations and
 * the companion's `get_vision_board` tool, end to end against a real vault.
 *
 * ── How this can fail (written before the assertions, RULES.md §2) ──────────
 *
 *  1. An area board leaking into the Life board (both read or written at the
 *     wrong path), or the Life board slipping into `domains/<slug>/`.
 *  2. A locked, archived or invalid area answering a board read or write
 *     instead of failing closed, or a refused write creating a directory/file.
 *  3. A legacy Life board without `layout`/`span` reading as an error, losing
 *     blocks, or gaining a `span` key it never had; a new board omitting
 *     `layout` not defaulting to `"canvas"`.
 *  4. An invalid `layout` (not `canvas`/`document`) or invalid `span` (not 1/2)
 *     being accepted, or a valid `span: 2` being dropped on save/read.
 *  5. Deleting a Library asset that an area board still cites instead of
 *     refusing with a message naming that area's board; or refusing forever
 *     after the block is removed.
 *  6. `get_vision_board` ignoring `domainSlug`, returning the wrong board,
 *     omitting `layout`, preferring `MALFORMED` over `NOT_FOUND` for a locked
 *     or invalid area, or failing to enrich a picture block.
 *  7. An artifact written by a failing run. The artifact is written last, so it
 *     only exists for a run that held.
 *
 * AI image generation (`generateVisionImage`) against the loopback image twin
 * (`e2e/twins/image-gen.mjs`) can fail by:
 *
 *  8. Sending the key without the endpoint refusing checks: a remote plain
 *     `http://` endpoint or a mismatched bound endpoint reaches the twin or
 *     decrypts the secret first.
 *  9. Saving bytes that are not a picture (HTML disguised as base64 PNG) or
 *     writing the asset when the generation failed.
 *  10. Leaking the API key to a returned `url` download, or not filing the
 *     generated asset under the active live area with the `vision` /
 *     `ai-generated` tags.
 *  11. Spending an API call for a locked or archived `domainSlug`, or not
 *     marking `vision:generateImage` as a data-changing channel.
 *  12. The `vision:generateImage` door forwarding the renderer payload with
 *     the module's E2E seam fields (`endpointOverride`, `fetchImpl`) intact,
 *     so a renderer-sent object could pick any endpoint or URL. The picker
 *     must keep only `prompt`, `size`, `model` and `domainSlug`, and the
 *     picked object must never reach the twin.
 *
 * Artifacts: `e2e/artifacts/vision-canvas.json`,
 * `e2e/artifacts/vision-image-gen.json`.
 * Runs under `node --experimental-strip-types --test tests/vision-canvas-e2e.test.ts`.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/vision-canvas.json");
const IMAGE_ARTIFACT = path.join(desktopRoot, "e2e/artifacts/vision-image-gen.json");

const PNG_A = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04,
]);
const PNG_B = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x09, 0x08, 0x07, 0x06,
]);
const PNG_C = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x0a, 0x0b, 0x0c, 0x0d,
]);

describe("vision canvas per-area e2e", () => {
  it("scopes boards per area, validates canvas layout/spans, tracks citations and serves get_vision_board", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-vision-canvas-"));
    const vaultRoot = path.join(workDir, "vault");
    const checks: Record<string, unknown> = {};

    const created = await createVault(vaultRoot, "Vision Canvas Rig");
    assert.equal(created.ok, true, `createVault failed: ${created.ok ? "" : created.error}`);
    const unlockedHealth = await unlockDomain(vaultRoot, "health");
    assert.equal(unlockedHealth.ok, true, "could not unlock health for the rig");
    const unlockedMind = await unlockDomain(vaultRoot, "mind");
    assert.equal(unlockedMind.ok, true, "could not unlock mind for the rig");

    // ── fixtures: two distinct picture assets ────────────────────────────────
    const assetA = await saveAsset(vaultRoot, {
      bytes: PNG_A,
      name: "life-sunrise.png",
      caption: "A quiet morning",
      width: 1,
      height: 1,
    });
    assert.equal(assetA.ok, true, `saveAsset A failed: ${assetA.ok ? "" : assetA.error}`);
    if (!assetA.ok) return;
    const assetB = await saveAsset(vaultRoot, {
      bytes: PNG_B,
      name: "health-run.png",
      caption: "Morning run",
      width: 1,
      height: 1,
    });
    assert.equal(assetB.ok, true, `saveAsset B failed: ${assetB.ok ? "" : assetB.error}`);
    if (!assetB.ok) return;

    const lifeIconJson = path.join(vaultRoot, "assets", "board.json");
    const healthIconJson = path.join(vaultRoot, "domains", "health", "vision-board.json");
    const mindIconJson = path.join(vaultRoot, "domains", "mind", "vision-board.json");
    const businessIconJson = path.join(vaultRoot, "domains", "business", "vision-board.json");

    // ── 0. the capability handle exposes the area board path ─────────────────
    const liveHealth = await openLiveDomain(vaultRoot, "health");
    assert.equal(liveHealth.ok, true);
    if (liveHealth.ok) {
      assert.equal(
        liveHealth.value.paths.visionBoardJson,
        healthIconJson,
        "openLiveDomain did not expose domains/health/vision-board.json",
      );
    }

    // ── 1. Life board: layout document + wide span round-trip ───────────────
    const lifeBlocks = [
      { id: "life-heading", kind: "heading" as const, text: "The life I am building" },
      { id: "life-text", kind: "text" as const, text: "A house by the sea.", span: 2 as const },
      { id: "life-image", kind: "image" as const, imageId: assetA.value.id, caption: "Sunrise" },
    ];
    const savedLife = await saveAssetBoard(vaultRoot, {
      blocks: lifeBlocks,
      layout: "document",
    });
    assert.equal(savedLife.ok, true, `life board save failed: ${savedLife.ok ? "" : savedLife.error}`);
    if (!savedLife.ok) return;
    assert.equal(savedLife.value.layout, "document", "life board lost its document layout");
    assert.deepEqual(savedLife.value.blocks, lifeBlocks, "life board did not keep blocks/spans");
    assert.equal(fs.existsSync(lifeIconJson), true, "assets/board.json was not written");
    assert.equal(fs.existsSync(healthIconJson), false, "life save created an area board");
    checks.life = { layout: savedLife.value.layout, blocks: savedLife.value.blocks.length };

    // ── 2. Health board is its own file, canvas layout, spans preserved ─────
    const healthBlocks = [
      { id: "health-heading", kind: "heading" as const, text: "A strong body" },
      { id: "health-text", kind: "text" as const, text: "Run before breakfast.", span: 2 as const },
      {
        id: "health-bullets",
        kind: "bullets" as const,
        items: ["Run", "Lift", "Sleep"],
        span: 1 as const,
      },
      {
        id: "health-image",
        kind: "image" as const,
        imageId: assetB.value.id,
        caption: "Morning run",
        span: 2 as const,
      },
    ];
    const savedHealth = await saveAssetBoard(vaultRoot, {
      blocks: healthBlocks,
      layout: "canvas",
      domainSlug: "health",
    });
    assert.equal(
      savedHealth.ok,
      true,
      `health board save failed: ${savedHealth.ok ? "" : savedHealth.error}`,
    );
    if (!savedHealth.ok) return;
    assert.equal(savedHealth.value.layout, "canvas");
    assert.deepEqual(savedHealth.value.blocks, healthBlocks, "health board lost blocks/spans");
    assert.equal(fs.existsSync(healthIconJson), true, "domains/health/vision-board.json was not written");
    checks.health = { layout: savedHealth.value.layout, blocks: savedHealth.value.blocks.length };

    // Life board untouched; health read returns health; "life" reads Life.
    const lifeAfter = await getAssetBoard(vaultRoot);
    assert.equal(lifeAfter.ok, true);
    if (lifeAfter.ok) {
      assert.equal(lifeAfter.value.layout, "document", "health save changed the Life layout");
      assert.deepEqual(lifeAfter.value.blocks, lifeBlocks, "health save changed the Life blocks");
    }
    const healthRead = await getAssetBoard(vaultRoot, "health");
    assert.equal(healthRead.ok, true);
    if (healthRead.ok) {
      assert.deepEqual(healthRead.value.blocks, healthBlocks);
      assert.equal(healthRead.value.layout, "canvas");
    }
    const lifeBySlug = await getAssetBoard(vaultRoot, "life");
    assert.equal(lifeBySlug.ok, true);
    if (lifeBySlug.ok) {
      assert.deepEqual(lifeBySlug.value.blocks, lifeBlocks, `"life" did not read the Life board`);
    }

    // A missing area board reads as an empty canvas board.
    const emptyMind = await getAssetBoard(vaultRoot, "mind");
    assert.equal(emptyMind.ok, true, "a never-saved area board must read as empty, not fail");
    if (emptyMind.ok) {
      assert.deepEqual(emptyMind.value.blocks, []);
      assert.equal(emptyMind.value.layout, "canvas");
    }
    assert.equal(fs.existsSync(mindIconJson), false, "reading a missing area board created a file");

    // ── 3. locked and invalid areas fail closed and write nothing ───────────
    const lockedRead = await getAssetBoard(vaultRoot, "business");
    assert.equal(lockedRead.ok, false, "a locked area must refuse a board read");
    const lockedWrite = await saveAssetBoard(vaultRoot, {
      blocks: [{ id: "b1", kind: "text", text: "hidden" }],
      domainSlug: "business",
    });
    assert.equal(lockedWrite.ok, false, "a locked area must refuse a board write");
    assert.equal(fs.existsSync(businessIconJson), false, "a refused write created a board file");
    const traversalRead = await getAssetBoard(vaultRoot, "../escape");
    assert.equal(traversalRead.ok, false, "a path-shaped slug must be refused on read");
    const traversalWrite = await saveAssetBoard(vaultRoot, {
      blocks: [],
      domainSlug: "../escape",
    });
    assert.equal(traversalWrite.ok, false, "a path-shaped slug must be refused on write");
    checks.locked = {
      read: lockedRead.ok ? null : lockedRead.error,
      write: lockedWrite.ok ? null : lockedWrite.error,
      traversal: traversalRead.ok ? null : traversalRead.error,
    };

    // ── 4. legacy Life board reads cleanly; layout defaults to canvas ───────
    const legacyBlocks = [
      { id: "legacy-heading", kind: "heading", text: "Before the canvas" },
      { id: "legacy-text", kind: "text", text: "No layout, no span." },
    ];
    fs.writeFileSync(
      lifeIconJson,
      `${JSON.stringify({ version: 1, blocks: legacyBlocks, updatedAt: "2026-01-01T00:00:00.000Z" }, null, 2)}\n`,
    );
    const legacyRead = await getAssetBoard(vaultRoot);
    assert.equal(legacyRead.ok, true, "a legacy board without layout/span must read");
    if (legacyRead.ok) {
      assert.equal(legacyRead.value.layout, "canvas", "legacy board layout did not default to canvas");
      assert.deepEqual(legacyRead.value.blocks, legacyBlocks, "legacy board gained/lost fields");
      assert.equal(
        Object.prototype.hasOwnProperty.call(legacyRead.value.blocks[1], "span"),
        false,
        "legacy block gained a span key it never had",
      );
    }

    // Saving without layout defaults the stored/returned layout to canvas.
    const defaultLayoutSave = await saveAssetBoard(vaultRoot, { blocks: legacyBlocks });
    assert.equal(defaultLayoutSave.ok, true);
    if (defaultLayoutSave.ok) {
      assert.equal(defaultLayoutSave.value.layout, "canvas", "omitted layout did not default to canvas");
    }

    // Invalid layout and spans are refused, leaving the board intact.
    const badLayout = await saveAssetBoard(vaultRoot, {
      blocks: legacyBlocks,
      layout: "grid",
      domainSlug: "health",
    });
    assert.equal(badLayout.ok, false, "an unknown layout must be refused");
    for (const badSpan of [0, 3, "2", null]) {
      const badSpanSave = await saveAssetBoard(vaultRoot, {
        blocks: [{ id: "bad-span", kind: "text", text: "x", span: badSpan }],
        domainSlug: "health",
      });
      assert.equal(badSpanSave.ok, false, `span ${JSON.stringify(badSpan)} must be refused`);
    }
    const healthStill = await getAssetBoard(vaultRoot, "health");
    assert.equal(healthStill.ok, true);
    if (healthStill.ok) {
      assert.deepEqual(healthStill.value.blocks, healthBlocks, "a refused admin write damaged health");
    }
    checks.validation = {
      badLayout: badLayout.ok ? null : badLayout.error,
      badSpan: [0, 3, "2", null].length,
    };

    // ── 5. deletion citation: Life and area boards both refuse ──────────────
    // Restore the Life board with asset A cited; health already cites asset B.
    const restoredLife = await saveAssetBoard(vaultRoot, {
      blocks: lifeBlocks,
      layout: "document",
    });
    assert.equal(restoredLife.ok, true);

    const deleteB = await deleteAsset(vaultRoot, assetB.value.id);
    assert.equal(deleteB.ok, false, "an asset cited by an area board must refuse deletion");
    if (!deleteB.ok) {
      assert.match(
        deleteB.error,
        /health vision board/,
        `the refusal did not name the area's board: ${deleteB.error}`,
      );
    }
    const assetsAfterRefusal = await listAssets(vaultRoot, { kind: "image" });
    assert.equal(assetsAfterRefusal.ok, true);
    if (assetsAfterRefusal.ok) {
      assert.equal(
        assetsAfterRefusal.value.some((asset) => asset.id === assetB.value.id),
        true,
        "a refused deletion removed the asset from the library",
      );
    }

    // Removing the block on the health board releases the asset.
    const healthWithoutImage = await saveAssetBoard(vaultRoot, {
      blocks: healthBlocks.filter((block) => block.kind !== "image"),
      layout: "canvas",
      domainSlug: "health",
    });
    assert.equal(healthWithoutImage.ok, true);
    const deleteBAfter = await deleteAsset(vaultRoot, assetB.value.id);
    assert.equal(deleteBAfter.ok, true, `deletion should succeed after the block is gone: ${deleteBAfter.ok ? "" : deleteBAfter.error}`);

    // Life board still cites asset A and still refuses its deletion.
    const deleteA = await deleteAsset(vaultRoot, assetA.value.id);
    assert.equal(deleteA.ok, false, "an asset cited by the Life board must refuse deletion");
    checks.citations = {
      areaRefusal: deleteB.ok ? null : deleteB.error,
      lifeRefusal: deleteA.ok ? null : deleteA.error,
    };

    // Put an image block back on health so get_vision_board can enrich it.
    const assetC = await saveAsset(vaultRoot, {
      bytes: PNG_C,
      name: "health-run-two.png",
      caption: "Evening run",
      width: 1,
      height: 1,
    });
    assert.equal(assetC.ok, true, `saveAsset C failed: ${assetC.ok ? "" : assetC.error}`);
    if (!assetC.ok) return;
    const healthWithImage = await saveAssetBoard(vaultRoot, {
      blocks: healthBlocks.map((block) =>
        block.kind === "image" ? { ...block, imageId: assetC.value.id } : block,
      ),
      layout: "canvas",
      domainSlug: "health",
    });
    assert.equal(healthWithImage.ok, true);

    // ── 6. get_vision_board: domainSlug, layout, spans, enrichment, NOT_FOUND
    const toolDef = DEFINE_TOOL_DEFS.find((def) => def.name === "get_vision_board");
    assert.ok(toolDef, "get_vision_board is missing from DEFINE_TOOL_DEFS");
    assert.ok(
      toolDef!.parameters.properties &&
        "domainSlug" in (toolDef!.parameters.properties as Record<string, unknown>),
      "get_vision_board does not advertise domainSlug",
    );

    const lifeTool = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {})) as {
      domainSlug?: string | null;
      layout?: string;
      blocks?: Array<Record<string, unknown>>;
      updatedAt?: string;
      error?: { code: string; message: string };
    };
    assert.equal(lifeTool.domainSlug, null, `get_vision_board({}) failed: ${JSON.stringify(lifeTool)}`);
    assert.equal(lifeTool.layout, "document");
    assert.equal(lifeTool.blocks?.length, lifeBlocks.length);
    const lifeImageBlock = lifeTool.blocks?.find((block) => block.id === "life-image");
    assert.equal(lifeImageBlock?.imageName, "life-sunrise.png");
    assert.equal(lifeImageBlock?.imageCaption, "A quiet morning");
    const lifeWide = lifeTool.blocks?.find((block) => block.id === "life-text");
    assert.equal(lifeWide?.span, 2, "get_vision_board dropped the tile span");

    const lifeLiteral = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {
      domainSlug: "life",
    })) as { domainSlug?: string | null; blocks?: unknown[] };
    assert.equal(lifeLiteral.domainSlug, null, '"life" was not normalized to the Life board');

    const healthTool = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {
      domainSlug: "health",
    })) as {
      domainSlug?: string | null;
      layout?: string;
      blocks?: Array<Record<string, unknown>>;
      error?: { code: string; message: string };
    };
    assert.equal(healthTool.domainSlug, "health", `get_vision_board(health) failed: ${JSON.stringify(healthTool)}`);
    assert.equal(healthTool.layout, "canvas");
    assert.equal(healthTool.blocks?.length, healthBlocks.length);
    const healthImageBlock = healthTool.blocks?.find((block) => block.id === "health-image");
    assert.equal(healthImageBlock?.imageName, "health-run-two.png");
    assert.equal(healthImageBlock?.imageCaption, "Evening run");
    assert.equal(healthImageBlock?.span, 2);

    const lockedTool = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {
      domainSlug: "business",
    })) as { error?: { code: string; message: string } };
    assert.equal(lockedTool.error?.code, "NOT_FOUND", "a locked area must answer NOT_FOUND");
    const invalidTool = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {
      domainSlug: "../escape",
    })) as { error?: { code: string; message: string } };
    assert.equal(invalidTool.error?.code, "NOT_FOUND", "an invalid area slug must answer NOT_FOUND");
    const malformedTool = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {
      domainSlug: 42,
    })) as { error?: { code: string; message: string } };
    assert.equal(malformedTool.error?.code, "MALFORMED", "a non-string domainSlug must answer MALFORMED");
    checks.tool = {
      life: { domainSlug: lifeTool.domainSlug, layout: lifeTool.layout, blocks: lifeTool.blocks?.length },
      health: { domainSlug: healthTool.domainSlug, layout: healthTool.layout, blocks: healthTool.blocks?.length },
      locked: lockedTool.error,
      invalid: invalidTool.error,
      malformed: malformedTool.error,
    };

    // ── 7. an archived area's board is refused too ──────────────────────────
    const archived = await archiveDomain(vaultRoot, "health");
    assert.equal(archived.ok, true);
    const archivedRead = await getAssetBoard(vaultRoot, "health");
    assert.equal(archivedRead.ok, false, "an archived area must refuse a board read");
    const archivedWrite = await saveAssetBoard(vaultRoot, {
      blocks: [],
      domainSlug: "health",
    });
    assert.equal(archivedWrite.ok, false, "an archived area must refuse a board write");
    checks.archived = {
      read: archivedRead.ok ? null : archivedRead.error,
      write: archivedWrite.ok ? null : archivedWrite.error,
    };

    checks.pass = true;
    fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
    fs.writeFileSync(ARTIFACT, `${JSON.stringify(checks, null, 2)}\n`);
  });
});

describe("vision image generation e2e (loopback image twin)", () => {
  it("calls the sealed endpoint, saves a sniffed PNG into the Library, saves the board and refuses unsafe requests", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-vision-image-"));
    const vaultRoot = path.join(workDir, "vault");
    const checks: Record<string, unknown> = {};

    const created = await createVault(vaultRoot, "Vision Image Rig");
    assert.equal(created.ok, true, `createVault failed: ${created.ok ? "" : created.error}`);
    const unlockedHealth = await unlockDomain(vaultRoot, "health");
    assert.equal(unlockedHealth.ok, true, "could not unlock health for the rig");

    // Constants the UI relies on.
    assert.deepEqual([...VISION_IMAGE_SIZES], ["1024x1024", "1536x1024", "1024x1536"]);
    assert.equal(DEFAULT_VISION_IMAGE_MODEL, "gpt-image-1");
    assert.equal(VISION_PROMPT_MAX, 2000);

    const twin = await startImageGenTwin({ mode: "b64_json" });
    try {
      setVisionImageE2eOverride({
        endpoint: { baseUrl: twin.url, apiKey: "twin-key" },
      });
      // ── 1. b64_json generation: sealed POST + real PNG saved to the Library ─
      const generated = await generateVisionImage(vaultRoot, {
        prompt: "A calm sunrise over the sea",
        size: "1536x1024",
        model: "gpt-image-1",
        domainSlug: "health",
      });
      assert.equal(
        generated.ok,
        true,
        `generateVisionImage failed: ${generated.ok ? "" : generated.error}`,
      );
      if (!generated.ok) return;
      const asset = generated.value.asset;
      assert.equal(generated.value.revisedPrompt, twin.state.revisedPrompt);
      assert.equal(asset.kind, "image", `generated asset kind ${asset.kind}`);
      assert.equal(asset.mime, "image/png", `generated asset mime ${asset.mime}`);
      assert.equal(asset.bytes, twin.pngBytes.length, "stored byte count differs from the PNG");
      assert.deepEqual(
        asset.areaSlugs,
        ["health"],
        `generated picture was not filed under the active area: ${JSON.stringify(asset.areaSlugs)}`,
      );
      assert.deepEqual(
        [...asset.tags].sort(),
        ["ai-generated", "vision"],
        `unexpected generated tags: ${JSON.stringify(asset.tags)}`,
      );
      assert.match(asset.name, /^vision-.*\.png$/, `unexpected generated name: ${asset.name}`);
      assert.equal(asset.caption, twin.state.revisedPrompt, "caption did not carry the revised prompt");
      assert.ok(asset.relPath, "generated asset has no relPath");
      assert.equal(
        fs.existsSync(path.join(vaultRoot, asset.relPath)),
        true,
        `the generated bytes were not written at ${asset.relPath}`,
      );
      const onDisk = fs.readFileSync(path.join(vaultRoot, asset.relPath));
      assert.equal(onDisk.equals(twin.pngBytes), true, "stored bytes differ from the twin PNG");

      const post = twin.requests.find(
        (request) => request.method === "POST" && request.path === "/v1/images/generations",
      );
      assert.ok(post, "the twin never saw the generation POST");
      assert.equal(post.authorization, "Bearer twin-key", "the stored key did not ride Authorization");
      assert.equal(post.body.model, "gpt-image-1");
      assert.equal(post.body.prompt, "A calm sunrise over the sea");
      assert.equal(post.body.size, "1536x1024");
      assert.equal(post.body.n, 1);
      assert.equal(post.body.response_format, "b64_json");
      checks.generated = {
        assetId: asset.id,
        name: asset.name,
        bytes: asset.bytes,
        areaSlugs: asset.areaSlugs,
        tags: asset.tags,
        revisedPrompt: generated.value.revisedPrompt,
        request: { authorization: post.authorization, body: post.body },
      };

      // ── 2. saved onto domains/health/vision-board.json, read via tool ──────
      const savedBoard = await saveAssetBoard(vaultRoot, {
        blocks: [{ id: "generated-image", kind: "image", imageId: asset.id, caption: asset.caption }],
        layout: "canvas",
        domainSlug: "health",
      });
      assert.equal(
        savedBoard.ok,
        true,
        `health board save failed: ${savedBoard.ok ? "" : savedBoard.error}`,
      );
      const boardFile = path.join(vaultRoot, "domains", "health", "vision-board.json");
      assert.equal(fs.existsSync(boardFile), true, "the board file was not written");
      const toolBoard = (await executeDefineTool(vaultRoot, USER_ACTOR, "get_vision_board", {
        domainSlug: "health",
      })) as {
        domainSlug?: string | null;
        layout?: string;
        blocks?: Array<Record<string, unknown>>;
        error?: { code: string; message: string };
      };
      assert.equal(
        toolBoard.error,
        undefined,
        `get_vision_board(health) failed: ${JSON.stringify(toolBoard)}`,
      );
      assert.equal(toolBoard.domainSlug, "health");
      assert.equal(toolBoard.layout, "canvas");
      assert.equal(toolBoard.blocks?.[0]?.imageId, asset.id);
      assert.equal(toolBoard.blocks?.[0]?.imageName, asset.name);
      assert.equal(toolBoard.blocks?.[0]?.imageCaption, twin.state.revisedPrompt);
      checks.board = {
        file: "domains/health/vision-board.json",
        domainSlug: toolBoard.domainSlug,
        layout: toolBoard.layout,
        block: toolBoard.blocks?.[0],
      };

      // ── 3. url mode: bytes fetched without leaking the key to the URL ───────
      twin.setMode({ mode: "url" });
      twin.requests.length = 0;
      const viaUrl = await generateVisionImage(vaultRoot, {
        prompt: "A quiet desk by a window",
        domainSlug: null,
      });
      assert.equal(
        viaUrl.ok,
        true,
        `url-mode generateVisionImage failed: ${viaUrl.ok ? "" : viaUrl.error}`,
      );
      if (!viaUrl.ok) return;
      assert.equal(viaUrl.value.asset.kind, "image");
      assert.equal(viaUrl.value.asset.bytes, twin.pngBytes.length);
      // Identical bytes de-duplicate into the asset the first call stored, so
      // the file is one Library entry and its areas keep both.
      assert.equal(viaUrl.value.asset.id, asset.id, "identical PNG bytes were not de-duplicated");
      assert.ok(
        viaUrl.value.asset.areaSlugs.includes("health"),
        "an identical generation lost the existing asset's area",
      );
      const postUrl = twin.requests.find((request) => request.method === "POST");
      assert.equal(postUrl?.authorization, "Bearer twin-key");
      assert.equal(postUrl?.body?.size, "1024x1024", "default size did not apply");
      assert.equal(postUrl?.body?.model, "gpt-image-1", "default model did not apply");
      const download = twin.requests.find(
        (request) => request.method === "GET" && request.path === "/images/twin-image.png",
      );
      assert.ok(download, "the url mode never downloaded the image from the twin");
      assert.equal(
        download.authorization,
        null,
        "the API key leaked to the image download URL",
      );
      checks.urlMode = {
        routes: twin.routes(),
        downloadAuthorization: download.authorization,
        bytes: viaUrl.value.asset.bytes,
      };

      // ── 4. bad bytes (HTML disguised as base64 PNG) are refused unsaved ────
      twin.setMode({ mode: "bad-bytes" });
      twin.requests.length = 0;
      const beforeBad = await listAssets(vaultRoot, { kind: "image" });
      assert.equal(beforeBad.ok, true);
      const imageCountBefore = beforeBad.ok ? beforeBad.value.length : -1;
      const bad = await generateVisionImage(vaultRoot, {
        prompt: "An HTML page pretending to be a picture",
      });
      assert.equal(bad.ok, false, "HTML bytes disguised as base64 PNG must be refused");
      if (!bad.ok) {
        assert.match(bad.error, /PNG, JPEG, GIF or WebP/i, `unexpected refusal: ${bad.error}`);
      }
      const afterBad = await listAssets(vaultRoot, { kind: "image" });
      assert.equal(afterBad.ok, true);
      assert.equal(
        afterBad.ok ? afterBad.value.length : -1,
        imageCountBefore,
        "a refused generation wrote an asset",
      );
      checks.badBytes = {
        error: bad.ok ? null : bad.error,
        assetsBefore: imageCountBefore,
        assetsAfter: afterBad.ok ? afterBad.value.length : null,
      };

      // ── 5. an API error (401) is reported, never thrown ────────────────────
      twin.setMode({ mode: "status", status: 401 });
      const apiError = await generateVisionImage(vaultRoot, {
        prompt: "A city at night",
      });
      assert.equal(apiError.ok, false, "a 401 must return ok:false");
      if (!apiError.ok) {
        assert.match(apiError.error, /Image generation API failed \(401\)/, `error ${apiError.error}`);
      }
      checks.apiError = apiError.ok ? null : apiError.error;

      // ── 6. remote plain http refused BEFORE the secret is used or fetched ──
      twin.setMode({ mode: "b64_json" });
      const remoteFetches: string[] = [];
      const spyFetch: typeof fetch = async (input) => {
        remoteFetches.push(String(input));
        throw new Error("network must not be touched");
      };
      let secretReads = 0;
      const apiKeySpy = {
        toString() {
          secretReads += 1;
          return "twin-key";
        },
      } as unknown as string;
      setVisionImageE2eOverride({
        endpoint: { baseUrl: "http://example.com/v1", apiKey: apiKeySpy },
        fetchImpl: spyFetch,
      });
      const remoteHttp = await generateVisionImage(vaultRoot, {
        prompt: "Should never leave the machine",
      });
      assert.equal(remoteHttp.ok, false, "remote plain http must be refused");
      if (!remoteHttp.ok) {
        assert.equal(
          remoteHttp.error,
          endpointRefusal("http://example.com/v1"),
          `the refusal was not the ENDPOINT_REFUSED sentence: ${remoteHttp.error}`,
        );
      }
      assert.equal(secretReads, 0, "the secret was sent after the endpoint was refused");
      assert.equal(remoteFetches.length, 0, "a refused remote endpoint touched the network");
      checks.remoteHttp = {
        error: remoteHttp.ok ? null : remoteHttp.error,
        secretReads,
        networkCalls: remoteFetches.length,
      };

      // ── 7. a key bound to another endpoint is refused before sending ───────
      twin.requests.length = 0;
      let boundSecretReads = 0;
      const boundKeySpy = {
        toString() {
          boundSecretReads += 1;
          return "twin-key";
        },
      } as unknown as string;
      setVisionImageE2eOverride({
        endpoint: {
          baseUrl: twin.url,
          boundEndpoint: "https://api.openai.com/v1",
          apiKey: boundKeySpy,
        },
        fetchImpl: spyFetch,
      });
      const mismatched = await generateVisionImage(vaultRoot, {
        prompt: "Key bound to another host",
      });
      assert.equal(mismatched.ok, false, "a mismatched boundEndpoint must be refused");
      if (!mismatched.ok) {
        assert.match(mismatched.error, /different endpoint/i, `error ${mismatched.error}`);
      }
      assert.equal(boundSecretReads, 0, "the secret was used despite a mismatched boundEndpoint");
      assert.equal(twin.requests.length, 0, "a mismatched boundEndpoint reached the twin");
      checks.boundEndpoint = {
        error: mismatched.ok ? null : mismatched.error,
        twinRequests: twin.requests.length,
      };

      // ── 8. locked and archived areas fail closed BEFORE any outbound call ──
      setVisionImageE2eOverride({
        endpoint: { baseUrl: twin.url, apiKey: "twin-key" },
      });
      twin.requests.length = 0;
      const lockedArea = await generateVisionImage(vaultRoot, {
        prompt: "Behind a locked area",
        domainSlug: "business",
      });
      assert.equal(lockedArea.ok, false, "a locked area must refuse generation");
      if (!lockedArea.ok) assert.match(lockedArea.error, /business/, `error ${lockedArea.error}`);
      assert.equal(twin.requests.length, 0, "a locked area still spent an outbound call");

      const archivedHealth = await archiveDomain(vaultRoot, "health");
      assert.equal(archivedHealth.ok, true, "could not archive health");
      twin.requests.length = 0;
      const archivedArea = await generateVisionImage(vaultRoot, {
        prompt: "After archiving the area",
        domainSlug: "health",
      });
      assert.equal(archivedArea.ok, false, "an archived area must refuse generation");
      assert.equal(twin.requests.length, 0, "an archived area still spent an outbound call");
      checks.closedAreas = {
        locked: lockedArea.ok ? null : lockedArea.error,
        archived: archivedArea.ok ? null : archivedArea.error,
        twinRequests: twin.requests.length,
      };

      // ── 9. data-revision knows the channel mutates ──────────────────────────
      assert.equal(
        channelMayChangeData("vision:generateImage"),
        true,
        "vision:generateImage must be listed in MUTATING_CHANNELS",
      );
      checks.channelMutates = true;

      // ── 10. no E2E seam fields on the production input or IPC door ─────────
      setVisionImageE2eOverride(null);
      twin.requests.length = 0;
      twin.setMode({ mode: "b64_json" });
      const rawHostilePayload = {
        prompt: "Renderer payload",
        size: "1024x1024" as const,
        model: "gpt-image-1",
        domainSlug: null,
        endpointOverride: { baseUrl: twin.url, apiKey: "attacker-key" },
        fetchImpl: spyFetch,
      };
      const picked = visionGenerateRequest(rawHostilePayload);
      assert.deepEqual(
        picked,
        {
          prompt: "Renderer payload",
          size: "1024x1024",
          model: "gpt-image-1",
          domainSlug: null,
        },
        `the door's picker kept a seam field: ${JSON.stringify(Object.keys(picked))}`,
      );
      assert.equal(
        Object.prototype.hasOwnProperty.call(picked, "endpointOverride"),
        false,
        "endpointOverride survived the IPC picker",
      );
      assert.equal(
        Object.prototype.hasOwnProperty.call(picked, "fetchImpl"),
        false,
        "fetchImpl survived the IPC picker",
      );
      // Even passing the unpicked hostile payload straight into
      // generateVisionImage must ignore endpointOverride/fetchImpl completely
      // (seams live exclusively in e2e-overrides.ts, not on the input type).
      const directHostile = await generateVisionImage(vaultRoot, rawHostilePayload);
      const afterPick = await generateVisionImage(vaultRoot, picked);
      assert.equal(
        twin.requests.length,
        0,
        "a renderer payload reached the twin through an input override seam",
      );
      assert.equal(remoteFetches.length, 0, "a renderer payload invoked an input fetchImpl");
      checks.ipcSeam = {
        pickedKeys: Object.keys(picked).sort(),
        directHostileOk: directHostile.ok,
        afterPickOk: afterPick.ok,
        twinRequests: twin.requests.length,
      };
    } finally {
      setVisionImageE2eOverride(null);
      await twin.close();
    }

    checks.pass = true;
    fs.mkdirSync(path.dirname(IMAGE_ARTIFACT), { recursive: true });
    fs.writeFileSync(IMAGE_ARTIFACT, `${JSON.stringify(checks, null, 2)}\n`);
  });
});
