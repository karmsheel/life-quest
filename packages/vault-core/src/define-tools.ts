/**
 * The companion's door to the Define wing: the Vision board and Ideal State.
 *
 * Three read-only tools. The Vision board is the operator's block document
 * beside the picture library, so its picture blocks are enriched from the
 * asset store with the image's name and caption — a block that names a
 * picture the store no longer holds says so (`null`) rather than disappearing.
 * Ideal State is the operator's titled freeform document library: one index
 * tool and one body tool.
 *
 * Why read-only: neither surface is scoped to a domain grant (so both are
 * companion-only, see `COMPANION_ONLY_TOOLS`), and Ideal State has no lock and
 * no Decision path — its writes remain the operator's own page. The Vision
 * board's write tool is not here either; the companion reads the board so it
 * can answer about the picture and prose the operator is looking at.
 */
import type { MapToolDef } from "./map/tools.ts";
import type { Actor, VisionBoardBlock } from "./types.ts";
import { getAssetBoard, listAssets } from "./assets.ts";
import { getIdealState, listIdealStates } from "./ideal-state.ts";

export const DEFINE_TOOL_DEFS: MapToolDef[] = [
  {
    name: "get_vision_board",
    description:
      "Read the operator's Vision board: the Define wing's document of heading, text, bullet and picture " +
      "blocks, with its last-saved timestamp. Each picture block is enriched with `imageName` and " +
      "`imageCaption` from the vault's asset store (`null` when the picture is missing).",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "list_ideal_states",
    description:
      "List the operator's Ideal State documents (id, title, last-updated time, newest first) without their " +
      "bodies. Ideal State is the operator's own library of unlocked, freeform documents about the life " +
      "they are reaching for; use get_ideal_state to read one body.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "get_ideal_state",
    description:
      "Read one Ideal State document by id, including its title and markdown body. A missing document " +
      "answers NOT_FOUND; a malformed id answers MALFORMED.",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "The document id from list_ideal_states.",
        },
      },
      required: ["id"],
    },
  },
];

type DefineToolResult =
  | Record<string, unknown>
  | { error: { code: string; message: string } };

function invalid(message: string): DefineToolResult {
  return { error: { code: "MALFORMED", message } };
}

/**
 * `actor` is accepted so this executor matches the shape every other one has at
 * the dispatch site, and is deliberately unused: every tool here is a read, so
 * there is no write to attribute.
 */
export async function executeDefineTool(
  root: string,
  _actor: Actor,
  name: string,
  args: Record<string, unknown>,
): Promise<DefineToolResult> {
  switch (name) {
    case "get_vision_board": {
      const board = await getAssetBoard(root);
      if (!board.ok) return invalid(board.error);
      const images = await listAssets(root, { kind: "image" });
      if (!images.ok) return invalid(images.error);
      const imagesById = new Map(
        images.value.map((asset) => [asset.id.toLowerCase(), asset]),
      );
      const blocks: Record<string, unknown>[] = board.value.blocks.map(
        (block: VisionBoardBlock) => {
          if (block.kind !== "image") return { ...block };
          const image = imagesById.get(block.imageId.toLowerCase());
          return {
            ...block,
            imageName: image ? image.name : null,
            imageCaption: image ? image.caption : null,
          };
        },
      );
      return { blocks, updatedAt: board.value.updatedAt };
    }

    case "list_ideal_states": {
      const listed = await listIdealStates(root);
      if (!listed.ok) return invalid(listed.error);
      return { documents: listed.value };
    }

    case "get_ideal_state": {
      const id = args.id;
      if (typeof id !== "string" || !id.trim()) {
        return invalid("id is required");
      }
      const read = await getIdealState(root, id);
      if (!read.ok) {
        const code = read.error === "Ideal state document not found" ? "NOT_FOUND" : "MALFORMED";
        return { error: { code, message: read.error } };
      }
      return { ...read.value };
    }

    default:
      return invalid(`Unknown Define tool: ${name}`);
  }
}
