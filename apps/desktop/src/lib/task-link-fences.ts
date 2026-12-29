/**
 * A `lifequest-task-link` fence is a WIRE FORMAT, not prose.
 *
 * When a companion conversation turns into actionable work (without the
 * operator explicitly telling the agent to create or link a task), the
 * companion ends its reply with one fenced `lifequest-task-link` JSON block.
 * The renderer splits it out of the bubble's prose and draws a quiet inline
 * proposal card — deliberately separate from the global Decisions inbox so an
 * ignored suggestion never leaves the chat stuck in **Needs you**.
 */

export type TaskLinkProposal =
  | {
      mode: "link";
      taskId: string;
      title: string;
      newTitle?: string;
      domainSlug?: string;
      notes?: string;
    }
  | {
      mode: "create";
      title: string;
      domainSlug?: string;
      notes?: string;
    };

export type SplitTaskLinkMessage = {
  /** The reply with every `lifequest-task-link` fence removed. */
  prose: string;
  proposals: TaskLinkProposal[];
};

const FENCE_RE = /```lifequest-task-link[^\S\n]*\r?\n([\s\S]*?)```/g;
const DISMISSED_STORAGE_KEY = "lifequest-dismissed-task-link-proposals";
const MAX_DISMISSED = 200;

function trimString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed || undefined;
}

function parseProposalItem(raw: unknown): TaskLinkProposal | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode === "link" || obj.mode === "create" ? obj.mode : null;
  const title = trimString(obj.title);
  if (!mode || !title) return null;
  const domainSlug = trimString(obj.domainSlug);
  const notes = trimString(obj.notes);

  if (mode === "link") {
    const taskId = trimString(obj.taskId);
    if (!taskId) return null;
    const newTitle = trimString(obj.newTitle);
    return {
      mode: "link",
      taskId,
      title,
      ...(newTitle ? { newTitle } : {}),
      ...(domainSlug ? { domainSlug } : {}),
      ...(notes ? { notes } : {}),
    };
  }

  return {
    mode: "create",
    title,
    ...(domainSlug ? { domainSlug } : {}),
    ...(notes ? { notes } : {}),
  };
}

function proposalsFromBlock(body: string): TaskLinkProposal[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const obj = parsed as Record<string, unknown>;
  const rawList = Array.isArray(obj.proposals) ? obj.proposals : [obj];
  const out: TaskLinkProposal[] = [];
  for (const item of rawList) {
    const valid = parseProposalItem(item);
    if (valid) out.push(valid);
  }
  return out;
}

export function taskLinkProposalKey(
  sessionId: string,
  proposal: TaskLinkProposal,
): string {
  return proposal.mode === "link"
    ? `${sessionId}\u0000link\u0000${proposal.taskId}`
    : `${sessionId}\u0000create\u0000${proposal.title.toLowerCase()}`;
}

export function splitTaskLinkFences(content: string): SplitTaskLinkMessage {
  if (!content.includes("```lifequest-task-link")) {
    return { prose: content, proposals: [] };
  }
  const proposals: TaskLinkProposal[] = [];
  const seen = new Set<string>();
  const prose = content
    .replace(FENCE_RE, (_match, body: string) => {
      for (const proposal of proposalsFromBlock(body)) {
        const dedupeKey =
          proposal.mode === "link"
            ? `link:${proposal.taskId}`
            : `create:${proposal.title.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        proposals.push(proposal);
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { prose, proposals };
}

export function readDismissedTaskProposals(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((entry): entry is string => typeof entry === "string"),
    );
  } catch {
    return new Set();
  }
}

export function persistDismissedTaskProposal(key: string): void {
  try {
    const next = Array.from(readDismissedTaskProposals());
    const idx = next.indexOf(key);
    if (idx >= 0) next.splice(idx, 1);
    next.push(key);
    const trimmed = next.slice(-MAX_DISMISSED);
    window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Storage unavailable (private/sandboxed context) — keep in-memory dismissal.
  }
}
