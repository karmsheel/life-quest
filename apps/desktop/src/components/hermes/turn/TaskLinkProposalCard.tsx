import { useState } from "react";
import { Check, Link2, Plus, X } from "lucide-react";
import type { Task } from "@lifequest/vault-core/map";
import { COLUMN_LABELS } from "@/components/tasks/TaskBoard";
import type { TaskLinkProposal } from "@/lib/task-link-fences";

export type TaskLinkProposalActions = {
  /** Link the current chat to an existing task (and move it to In-progress). */
  onLinkExisting: (taskId: string) => Promise<boolean>;
  /** Create a new In-progress task linked to the current chat. */
  onCreateNew: (input: {
    title: string;
    domainSlug?: string;
    notes?: string;
  }) => Promise<boolean>;
  /** Dismiss this proposal so it no longer asks in this chat. */
  onDismiss: () => void;
};

/**
 * Quiet inline card for an implicit `lifequest-task-link` proposal inside a
 * companion reply.
 *
 * Deliberately lightweight and NOT filed into the global Decisions inbox: if
 * the operator ignores a suggestion, the chat stays calm without a lingering
 * **Needs you** mark. Once accepted (either here or via a later tool call), the
 * card reads live task state and settles into a single confirmation line.
 */
export function TaskLinkProposalCard({
  proposal,
  sessionId,
  tasks,
  domainName,
  dismissed,
  actions,
}: {
  proposal: TaskLinkProposal;
  sessionId: string;
  tasks: readonly Task[];
  domainName?: (slug: string) => string;
  dismissed: boolean;
  actions: TaskLinkProposalActions;
}) {
  const [busy, setBusy] = useState<"link" | "create" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolvedLabel, setResolvedLabel] = useState<string | null>(null);

  const matchedTask =
    proposal.mode === "link"
      ? tasks.find((t) => t.id === proposal.taskId) ?? null
      : null;

  // Already linked to this chat (either from clicking the card earlier or from
  // a direct agent tool call)? Reflect live truth across reloads.
  const alreadyLinkedTask =
    matchedTask && matchedTask.links.chatIds?.includes(sessionId)
      ? matchedTask
      : proposal.mode === "create"
        ? tasks.find(
            (t) =>
              t.links.chatIds?.includes(sessionId) &&
              t.title.trim().toLowerCase() === proposal.title.trim().toLowerCase(),
          ) ?? null
        : null;

  if (dismissed && !alreadyLinkedTask && !resolvedLabel) {
    return null;
  }

  if (alreadyLinkedTask || resolvedLabel) {
    const label = alreadyLinkedTask
      ? `${alreadyLinkedTask.title} · ${COLUMN_LABELS[alreadyLinkedTask.column] ?? alreadyLinkedTask.column}`
      : resolvedLabel;
    return (
      <div
        className="chat-panel__task-proposal chat-panel__task-proposal--done"
        data-testid="chat-task-proposal-done"
      >
        <Check size={12} aria-hidden />
        <span>Linked to Task Manager: {label}</span>
      </div>
    );
  }

  // If the proposed existing task is gone from the board, fall back cleanly to
  // creating a new card rather than showing a broken link action.
  const canLinkExisting = proposal.mode === "link" && matchedTask !== null;
  const createTitle =
    proposal.mode === "link"
      ? proposal.newTitle || proposal.title
      : proposal.title;
  const areaSlug =
    matchedTask?.links.domainSlug ?? proposal.domainSlug ?? undefined;
  const areaLabel = areaSlug
    ? (domainName ? domainName(areaSlug) : areaSlug)
    : null;

  async function handleLink() {
    if (!matchedTask || busy) return;
    setBusy("link");
    setError(null);
    const ok = await actions.onLinkExisting(matchedTask.id);
    setBusy(null);
    if (ok) {
      setResolvedLabel(`${matchedTask.title} · In-progress`);
    } else {
      setError("Could not link that task right now.");
    }
  }

  async function handleCreate() {
    if (busy) return;
    setBusy("create");
    setError(null);
    const ok = await actions.onCreateNew({
      title: createTitle,
      domainSlug: proposal.domainSlug,
      notes: proposal.notes,
    });
    setBusy(null);
    if (ok) {
      setResolvedLabel(`${createTitle} · In-progress`);
    } else {
      setError("Could not add that task right now.");
    }
  }

  return (
    <div
      className="chat-panel__task-proposal"
      data-testid="chat-task-proposal"
      data-mode={canLinkExisting ? "link" : "create"}
    >
      <div className="chat-panel__task-proposal-head">
        <span className="chat-panel__task-proposal-kicker">
          {canLinkExisting ? (
            <>
              <Link2 size={11} aria-hidden />
              Link to existing task
            </>
          ) : (
            <>
              <Plus size={11} aria-hidden />
              Track on Task Manager
            </>
          )}
        </span>
      </div>
      <div className="chat-panel__task-proposal-body">
        <p
          className="chat-panel__task-proposal-title"
          data-testid="chat-task-proposal-title"
        >
          {canLinkExisting ? matchedTask.title : createTitle}
        </p>
        <p className="chat-panel__task-proposal-meta">
          {canLinkExisting
            ? matchedTask.column === "in-progress"
              ? "Already In-progress"
              : `${COLUMN_LABELS[matchedTask.column] ?? matchedTask.column} → In-progress`
            : "Starts in In-progress"}
          {areaLabel ? ` · ${areaLabel}` : ""}
        </p>
      </div>
      {error ? (
        <p className="chat-panel__task-proposal-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="chat-panel__task-proposal-actions">
        {canLinkExisting ? (
          <>
            <button
              type="button"
              className="chat-panel__task-proposal-btn chat-panel__task-proposal-btn--primary"
              data-testid="chat-task-proposal-link"
              disabled={busy !== null}
              onClick={() => void handleLink()}
            >
              {busy === "link" ? "Linking…" : "Link & start"}
            </button>
            <button
              type="button"
              className="chat-panel__task-proposal-btn"
              data-testid="chat-task-proposal-create-instead"
              disabled={busy !== null}
              onClick={() => void handleCreate()}
            >
              {busy === "create" ? "Adding…" : "Create new instead"}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="chat-panel__task-proposal-btn chat-panel__task-proposal-btn--primary"
            data-testid="chat-task-proposal-create"
            disabled={busy !== null}
            onClick={() => void handleCreate()}
          >
            {busy === "create" ? "Adding…" : "Add & link"}
          </button>
        )}
        <button
          type="button"
          className="chat-panel__task-proposal-dismiss"
          data-testid="chat-task-proposal-dismiss"
          disabled={busy !== null}
          onClick={actions.onDismiss}
          aria-label="Dismiss task proposal"
        >
          <X size={12} aria-hidden />
          Dismiss
        </button>
      </div>
    </div>
  );
}
