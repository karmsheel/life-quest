/**
 * Pure JSON-schema definitions for the companion's chat-management tools.
 *
 * Kept separate from `chat-tools.ts` so `pairing-door.ts` can advertise these
 * definitions without pulling harness/Electron modules into plain-Node rigs.
 *
 * Companion-only: never included in `ALL_TOOL_DEFS` and never classified in
 * `pairing-grant.ts`, so connected (paired) agents neither see these tools in
 * `tools/list` nor pass Stage 1 authz if they call them by name.
 */
import type { MapToolDef } from "@lifequest/vault-core";

export const CHAT_TOOL_DEFS: MapToolDef[] = [
  {
    name: "archive_chat",
    description:
      "Archive a companion chat session (such as the current chat) when the operator explicitly asks to archive it. Removes the chat from the working list, closes its tab in the studio, and moves any linked Task Manager tasks to Done when no other active chat is linked to them. Refuses pinned chats until the operator unpins them. Never call this unprompted.",
    parameters: {
      type: "object",
      properties: {
        chatId: {
          type: "string",
          description:
            "The chat session id to archive (use the Current chat id from the turn instructions to archive this chat).",
        },
      },
      required: ["chatId"],
    },
  },
];
