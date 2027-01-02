import type { Task } from "@lifequest/vault-core/map";
import type { HermesSession } from "@/vite-env";

/**
 * One chat session linked to a task, resolved against the live session list.
 *
 * `active` means the chat is currently live (unarchived) in the companion's
 * working list and can be opened straight in the dock. An archived or unknown
 * chat stays listed in the task's detail inspector as history without pretending
 * it can be jumped into directly while archived.
 */
export type ResolvedTaskChat = {
  id: string;
  title: string;
  archived: boolean;
  known: boolean;
  active: boolean;
};

export type TaskChatSummary = {
  /** All linked chats, most-recently-linked first. */
  all: ResolvedTaskChat[];
  /** Active (unarchived) linked chats, most-recently-linked first. */
  active: ResolvedTaskChat[];
  /** The primary chat to resume from a compact card or Dashboard row. */
  primary: ResolvedTaskChat | null;
};

const MAX_CHAT_LABEL = 28;

export function shortChatLabel(session: HermesSession | undefined, fallbackId: string): string {
  const raw =
    session?.title?.trim() ||
    session?.preview?.trim() ||
    `Chat ${fallbackId.slice(0, 8)}`;
  // Strip the automatic "Task · " prefix so a card that already prints the task
  // title doesn't repeat "Task · " inside its own resume chip.
  const cleaned = raw.replace(/^Task\s*·\s*/i, "").trim() || raw;
  return cleaned.length > MAX_CHAT_LABEL
    ? `${cleaned.slice(0, MAX_CHAT_LABEL - 1).trimEnd()}…`
    : cleaned;
}

export function resolveTaskChats(
  task: Task,
  sessions: readonly HermesSession[],
): TaskChatSummary {
  const ids = task.links.chatIds ?? [];
  if (ids.length === 0) {
    return { all: [], active: [], primary: null };
  }
  const byId = new Map<string, HermesSession>();
  for (const session of sessions) {
    byId.set(session.id, session);
  }
  // `links.chatIds` is stored oldest-to-latest; reverse so the newest chat leads.
  const all: ResolvedTaskChat[] = [];
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    const id = ids[i];
    const session = byId.get(id);
    const known = Boolean(session);
    const archived = session ? Boolean(session.archived) : true;
    const active = known && !archived;
    all.push({
      id,
      title: shortChatLabel(session, id),
      archived,
      known,
      active,
    });
  }
  const active = all.filter((c) => c.active);
  return {
    all,
    active,
    primary: active[0] ?? null,
  };
}

/** Tasks linked to `sessionId`, ordered active-first and done-last. */
export function tasksLinkedToChat(
  tasks: readonly Task[],
  sessionId: string | null | undefined,
): Task[] {
  if (!sessionId) return [];
  const linked = tasks.filter((t) => t.links.chatIds?.includes(sessionId));
  if (linked.length <= 1) return linked;
  const rank: Record<string, number> = {
    "in-progress": 0,
    today: 1,
    "this-week": 2,
    "next-30-days": 3,
    backlog: 4,
    done: 5,
  };
  return linked
    .slice()
    .sort((a, b) => (rank[a.column] ?? 9) - (rank[b.column] ?? 9));
}

export type LinkedTaskState = "in-progress" | "active" | "done";

export type LinkedTaskBadge = {
  count: number;
  state: LinkedTaskState;
  label: string;
};

/** Build a lookup map from chat session id to its linked tasks (ordered active-first). */
export function buildLinkedTasksByChat(tasks: readonly Task[]): Map<string, Task[]> {
  const byChat = new Map<string, Task[]>();
  const seenIds = new Set<string>();
  for (const task of tasks) {
    const chatIds = task.links.chatIds;
    if (!chatIds || chatIds.length === 0) continue;
    for (const chatId of chatIds) {
      if (!seenIds.has(chatId)) {
        seenIds.add(chatId);
        byChat.set(chatId, tasksLinkedToChat(tasks, chatId));
      }
    }
  }
  return byChat;
}

/** Summarise a chat's linked tasks for the compact sidebar and tab-strip indicator. */
export function describeLinkedTasks(linkedTasks: readonly Task[]): LinkedTaskBadge | null {
  if (linkedTasks.length === 0) return null;
  const state: LinkedTaskState = linkedTasks.some((t) => t.column === "in-progress")
    ? "in-progress"
    : linkedTasks.some((t) => t.column !== "done")
      ? "active"
      : "done";
  const label =
    linkedTasks.length === 1
      ? `Linked task: ${linkedTasks[0].title}`
      : `${linkedTasks.length} linked tasks: ${linkedTasks.map((t) => t.title).join(", ")}`;
  return { count: linkedTasks.length, state, label };
}
