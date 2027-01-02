/**
 * Companion chat-management tools (`archive_chat`).
 *
 * Runs inside the unified MCP tool pipeline for the local companion only
 * (Pi or local Hermes). Connected (paired) agents are refused at Stage 1
 * because these tools are not in `ALL_TOOL_DEFS` / `pairing-grant.ts`.
 *
 * Keeps Electron imports out of module scope so plain-Node tests and rigs can
 * import this module safely; `main.ts` subscribes to `onCompanionSessionChanged`
 * to broadcast live session changes to renderer windows.
 */
import {
  applyMapCommand,
  loadMapState,
  type Actor as VaultActor,
} from "@lifequest/vault-core";
import { isSafeSessionId } from "../shared/session-id.ts";
import { CHAT_TOOL_DEFS } from "./chat-tool-defs.ts";
import { harnessSessionPatch, harnessSessionsList } from "./harness/facade.ts";
import type { SessionPatch } from "./harness/types.ts";
import { verifyVaultManifest } from "./tool-pipeline.ts";

export { CHAT_TOOL_DEFS };

export type CompanionSessionChangedPayload = {
  id: string;
  patch: SessionPatch;
};

type SessionChangedListener = (payload: CompanionSessionChangedPayload) => void;
const listeners = new Set<SessionChangedListener>();

export function onCompanionSessionChanged(
  listener: SessionChangedListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function noteCompanionSessionChanged(
  payload: CompanionSessionChangedPayload,
): void {
  for (const listener of [...listeners]) {
    try {
      listener(payload);
    } catch {
      // A listener's failure must not turn a landed archive into a tool error.
    }
  }
}

export async function executeChatTool(
  name: string,
  args: Record<string, unknown>,
  root: string,
  actor: VaultActor,
): Promise<unknown> {
  if (name !== "archive_chat") {
    return { error: { code: "MALFORMED", message: `Unknown chat tool ${name}` } };
  }

  const rawChatId = typeof args.chatId === "string" ? args.chatId.trim() : "";
  if (!rawChatId || !isSafeSessionId(rawChatId)) {
    return {
      error: {
        code: "MALFORMED",
        message: "chatId must be a valid chat session id.",
      },
    };
  }

  const listed = await harnessSessionsList({ includeArchived: true });
  if (!listed.ok) {
    return {
      error: {
        code: "UNAVAILABLE",
        message: listed.error,
      },
    };
  }

  const target = listed.value.find((s) => s.id === rawChatId);
  if (!target) {
    return {
      error: {
        code: "NOT_FOUND",
        message: `Chat ${rawChatId} was not found.`,
      },
    };
  }

  if (target.pinned) {
    return {
      error: {
        code: "PINNED",
        message:
          "This chat is pinned and cannot be archived until the operator unpins it.",
      },
    };
  }

  if (target.archived) {
    noteCompanionSessionChanged({ id: rawChatId, patch: { archived: true } });
    return {
      archived: true,
      chatId: rawChatId,
      alreadyArchived: true,
      completedTaskIds: [],
    };
  }

  const patched = await harnessSessionPatch(rawChatId, { archived: true });
  if (!patched.ok) {
    return {
      error: {
        code: "FAILED",
        message: patched.error,
      },
    };
  }

  // LAWS/COMPANION.md: archiving a chat MUST move its linked tasks to Done when
  // no other active (unarchived) chat is still linked to that task.
  const activeChatIds = listed.value
    .filter((s) => s.id !== rawChatId && !s.archived)
    .map((s) => s.id);
  const completedTaskIds: string[] = [];

  if (root && (await verifyVaultManifest(root)).ok) {
    const mapRes = await loadMapState(root);
    if (mapRes.ok && mapRes.value) {
      const beforeOpen = mapRes.value.tasks.filter(
        (t) => t.column !== "done" && t.links.chatIds?.includes(rawChatId),
      );
      if (beforeOpen.length > 0) {
        const applied = await applyMapCommand(
          root,
          {
            type: "completeTasksForArchivedChat",
            chatId: rawChatId,
            activeChatIds,
          },
          "agent",
          undefined,
          actor,
        );
        if (applied.ok) {
          const afterDone = new Set(
            applied.value.tasks
              .filter((t) => t.column === "done")
              .map((t) => t.id),
          );
          for (const task of beforeOpen) {
            if (afterDone.has(task.id)) completedTaskIds.push(task.id);
          }
        }
      }
    }
  }

  noteCompanionSessionChanged({ id: rawChatId, patch: { archived: true } });

  return {
    archived: true,
    chatId: rawChatId,
    completedTaskIds,
  };
}
