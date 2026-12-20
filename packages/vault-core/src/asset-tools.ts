/**
 * The companion's door to the asset store.
 *
 * Six tools: list, read, create, update, tag an area, and delete. Five of them
 * write at once, exactly as they do for the operator in the app, because they
 * are the same store methods the Library page calls. The sixth — deleting — is
 * the operator's call: an agent's delete files a Decision and removes nothing
 * until it is approved, which is also why the store's own reference check runs
 * again at apply time.
 *
 * WHY `create_asset` EXISTS AT ALL:
 *
 * Before it, an agent asked to keep a file wrote it loose into the chat's
 * attachment folder, where nothing could list, caption, tag or find it again.
 * One store means a file the agent imports is a file the operator sees in the
 * Library beside everything else, with the same byte sniff and the same size
 * ceiling an upload gets.
 */
import { Buffer } from "node:buffer";
import type { MapToolDef } from "./map/tools.ts";
import type { Actor, Asset, AssetKind, Result } from "./types.ts";
import {
  ASSET_MAX_BYTES,
  assetExists,
  deleteAsset,
  listAssets,
  linkAssetArea,
  saveAsset,
  saveAssetFromPath,
  updateAsset,
  getAsset,
  type AssetSaveOptions,
} from "./assets.ts";
import { createDecision } from "./decisions.ts";

/** A list answers a page of the store, not the whole vault's history. */
export const ASSET_TOOL_LIMIT_DEFAULT = 100;
export const ASSET_TOOL_LIMIT_MAX = 500;

const KINDS: readonly AssetKind[] = [
  "image",
  "pdf",
  "document",
  "video",
  "audio",
  "link",
  "other",
];

export const ASSET_TOOL_DEFS: MapToolDef[] = [
  {
    name: "list_assets",
    description:
      "List the vault's assets (pictures, PDFs, documents, video, audio, links), optionally filtered by kind, area slug or tag",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...KINDS] },
        areaSlug: { type: "string" },
        tag: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "get_asset",
    description: "Read one asset's record by id",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "create_asset",
    description:
      "Add a file to the vault's asset store from a local path, a web link, or a small base64 payload. Returns the stored asset",
    parameters: {
      type: "object",
      properties: {
        sourcePath: { type: "string" },
        url: { type: "string" },
        bytesBase64: { type: "string" },
        name: { type: "string" },
        caption: { type: "string" },
        areaSlugs: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "update_asset",
    description:
      "Change an asset's caption, name, areas, tags or link URL. The bytes never move",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        caption: { type: "string" },
        name: { type: "string" },
        areaSlugs: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        projectIds: { type: "array", items: { type: "string" } },
        url: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "link_area",
    description: "Tag one asset with a live area without replacing its other areas",
    parameters: {
      type: "object",
      properties: {
        assetId: { type: "string" },
        areaSlug: { type: "string" },
      },
      required: ["assetId", "areaSlug"],
    },
  },
  {
    name: "delete_asset",
    description:
      "Remove an asset and its bytes. The operator approves it (an agent's call files a Decision), and the store refuses while another record still cites it",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
];

type AssetToolResult =
  | Record<string, unknown>
  | { error: { code: string; message: string } };

function asRecord(asset: Asset): Record<string, unknown> {
  return {
    id: asset.id,
    relPath: asset.relPath,
    name: asset.name,
    kind: asset.kind,
    mime: asset.mime,
    bytes: asset.bytes,
    width: asset.width ?? null,
    height: asset.height ?? null,
    caption: asset.caption,
    url: asset.url ?? null,
    areaSlugs: asset.areaSlugs,
    projectIds: asset.projectIds,
    tags: asset.tags,
    source: asset.source,
    createdAt: asset.createdAt,
    ref: `asset:${asset.id}`,
  };
}

function malformed(message: string): AssetToolResult {
  return { error: { code: "MALFORMED", message } };
}

function stringList(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || !raw.every((entry) => typeof entry === "string")) {
    return undefined;
  }
  return raw as string[];
}

export async function executeAssetTool(
  root: string,
  actor: Actor,
  name: string,
  args: Record<string, unknown>,
  options: AssetSaveOptions = {},
): Promise<AssetToolResult> {
  switch (name) {
    case "list_assets": {
      const kindArg = args.kind;
      if (kindArg !== undefined && kindArg !== null) {
        if (typeof kindArg !== "string" || !KINDS.includes(kindArg as AssetKind)) {
          return malformed(`Unknown asset kind: ${String(kindArg)}`);
        }
      }
      const limitArg = args.limit;
      const limit =
        typeof limitArg === "number" && Number.isInteger(limitArg) && limitArg > 0
          ? Math.min(limitArg, ASSET_TOOL_LIMIT_MAX)
          : ASSET_TOOL_LIMIT_DEFAULT;
      const listed = await listAssets(root, {
        ...(typeof kindArg === "string" ? { kind: kindArg as AssetKind } : {}),
        ...(typeof args.areaSlug === "string" ? { areaSlug: args.areaSlug } : {}),
        ...(typeof args.tag === "string" ? { tag: args.tag } : {}),
        limit,
      });
      if (!listed.ok) return malformed(listed.error);
      return { assets: listed.value.map(asRecord), count: listed.value.length };
    }

    case "get_asset": {
      const id = args.id;
      if (typeof id !== "string" || !id.trim()) return malformed("id is required");
      const found = await getAsset(root, id.trim());
      if (!found.ok) return { error: { code: "NOT_FOUND", message: found.error } };
      return { asset: asRecord(found.value) };
    }

    case "create_asset": {
      const areaSlugs = stringList(args.areaSlugs);
      if (args.areaSlugs !== undefined && areaSlugs === undefined) {
        return malformed("areaSlugs must be an array of strings");
      }
      const tags = stringList(args.tags);
      if (args.tags !== undefined && tags === undefined) {
        return malformed("tags must be an array of strings");
      }
      const shared = {
        ...(typeof args.name === "string" ? { name: args.name } : {}),
        ...(typeof args.caption === "string" ? { caption: args.caption } : {}),
        ...(areaSlugs !== undefined ? { areaSlugs } : {}),
        ...(tags !== undefined ? { tags } : {}),
      };

      // One of three sources, and only one: a path, a URL, or inline bytes.
      const sources = [args.sourcePath, args.url, args.bytesBase64].filter(
        (value) => value !== undefined && value !== null && value !== "",
      );
      if (sources.length === 0) {
        return malformed("One of sourcePath, url or bytesBase64 is required");
      }
      if (sources.length > 1) {
        return malformed("Give exactly one of sourcePath, url or bytesBase64");
      }

      if (typeof args.url === "string" && args.url) {
        const saved = await saveAsset(
          root,
          {
            url: args.url,
            ...shared,
            source: {
              kind: "agent",
              ...(actor.type === "agent" && actor.id ? { refId: actor.id } : {}),
            },
          },
          options,
        );
        if (!saved.ok) return malformed(saved.error);
        return { asset: asRecord(saved.value) };
      }

      if (typeof args.sourcePath === "string" && args.sourcePath) {
        const saved = await saveAssetFromPath(root, args.sourcePath, {
          ...shared,
          source: {
            kind: "agent",
            ...(actor.type === "agent" && actor.id ? { refId: actor.id } : {}),
          },
        });
        if (!saved.ok) return malformed(saved.error);
        return { asset: asRecord(saved.value) };
      }

      const raw = args.bytesBase64;
      if (typeof raw !== "string" || !raw.trim()) return malformed("bytesBase64 is empty");
      // The ceiling is checked before decoding would hold a giant string in
      // memory: base64 is 4/3 of the bytes, so a payload over the limit by
      // length cannot be under it by content.
      if (raw.length > Math.ceil((ASSET_MAX_BYTES * 4) / 3) + 4) {
        return malformed(
          `That file is larger than ${Math.round(ASSET_MAX_BYTES / (1024 * 1024))} MB.`,
        );
      }
      const bytes = new Uint8Array(Buffer.from(raw, "base64"));
      if (bytes.byteLength === 0) return malformed("bytesBase64 is not valid base64");
      const saved = await saveAsset(
        root,
        {
          bytes,
          ...shared,
          source: {
            kind: "agent",
            ...(actor.type === "agent" && actor.id ? { refId: actor.id } : {}),
          },
        },
        options,
      );
      if (!saved.ok) return malformed(saved.error);
      return { asset: asRecord(saved.value) };
    }

    case "update_asset": {
      const id = args.id;
      if (typeof id !== "string" || !id.trim()) return malformed("id is required");
      const areaSlugs = stringList(args.areaSlugs);
      if (args.areaSlugs !== undefined && areaSlugs === undefined) {
        return malformed("areaSlugs must be an array of strings");
      }
      const tags = stringList(args.tags);
      if (args.tags !== undefined && tags === undefined) {
        return malformed("tags must be an array of strings");
      }
      const projectIds = stringList(args.projectIds);
      if (args.projectIds !== undefined && projectIds === undefined) {
        return malformed("projectIds must be an array of strings");
      }
      const patch: Record<string, unknown> = {};
      if (typeof args.caption === "string") patch.caption = args.caption;
      if (typeof args.name === "string") patch.name = args.name;
      if (typeof args.url === "string") patch.url = args.url;
      if (areaSlugs !== undefined) patch.areaSlugs = areaSlugs;
      if (tags !== undefined) patch.tags = tags;
      if (projectIds !== undefined) patch.projectIds = projectIds;
      if (Object.keys(patch).length === 0) return malformed("No changes provided");
      const updated = await updateAsset(root, id.trim(), patch);
      if (!updated.ok) return malformed(updated.error);
      return { asset: asRecord(updated.value) };
    }

    case "link_area": {
      const assetId = args.assetId;
      const areaSlug = args.areaSlug;
      if (typeof assetId !== "string" || !assetId.trim()) return malformed("assetId is required");
      if (typeof areaSlug !== "string" || !areaSlug.trim()) return malformed("areaSlug is required");
      const linked = await linkAssetArea(root, assetId.trim(), areaSlug.trim());
      if (!linked.ok) return malformed(linked.error);
      return { asset: asRecord(linked.value) };
    }

    case "delete_asset": {
      const id = args.id;
      if (typeof id !== "string" || !id.trim()) return malformed("id is required");
      const assetId = id.trim();
      if (!(await assetExists(root, assetId))) {
        return { error: { code: "NOT_FOUND", message: "Asset not found" } };
      }
      // The operator's call, not the agent's: the Decision carries the removal,
      // and the approval runs the store's own reference check.
      if (actor.type === "agent") {
        const found = await getAsset(root, assetId);
        const label = found.ok ? found.value.name : assetId;
        const filed = await createDecision(root, {
          target: { type: "asset", assetId },
          proposedTitle: `Delete the "${label}" asset`,
          proposedBodyMarkdown:
            `Remove "${label}" from the Library and take its bytes out of the vault. ` +
            "A record that still cites it will refuse the deletion.",
          actor,
        });
        if (!filed.ok) return malformed(filed.error);
        return { decisionId: filed.value.id, status: filed.value.status };
      }
      const removed: Result<{ id: string }> = await deleteAsset(root, assetId);
      if (!removed.ok) return malformed(removed.error);
      return { deleted: removed.value.id };
    }

    default:
      return malformed("Unknown tool");
  }
}
