import { memo, useCallback, useState } from "react";
import { Check, ChevronRight, Copy, ImagePlus, Volume2, VolumeX } from "lucide-react";
import type { Task } from "@lifequest/vault-core/map";
import { formatMessageWhen } from "../../../../electron/companion-client.ts";
import { parseChatImages } from "@/lib/chat-images";
import { splitDecisionFences } from "@/lib/decision-fences";
import {
  splitTaskLinkFences,
  taskLinkProposalKey,
} from "@/lib/task-link-fences";
import {
  hasWorkLog,
  type TurnImage,
  type TurnRecord,
  type TurnUser,
} from "@/lib/turn-timeline";
import type { HarnessTurnCapabilities } from "@/vite-env";
import { ChatImage } from "../ChatImage";
import { TaskLinkProposalCard } from "./TaskLinkProposalCard";
import { TurnFooter } from "./TurnFooter";
import { TurnProcess } from "./TurnProcess";
import { TurnProposals } from "./TurnProposals";

/** Bytes as the chip says them: 287 B, 41 KB, 1.2 MB. */
function formatReceiptSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type TurnCopyState = { id: string; ok: boolean } | null;

/**
 * The dock's thread, turn by turn.
 *
 * Each turn is the same shape in both directions — the operator's words, the
 * work the agent did, the agent's reply, and a quiet outcome line — so a live
 * turn and a reloaded one read the same. The reply is never inside the process
 * disclosure: folding the work must never fold the answer.
 */
export function TurnTimeline({
  turns,
  capabilities,
  companionName,
  latestTurnId,
  copied,
  onCopy,
  onToggleFold,
  onDecision,
  goalName,
  domainName,
  sessionId,
  tasks,
  dismissedTaskProposals,
  onLinkTaskProposal,
  onCreateTaskProposal,
  onDismissTaskProposal,
  speakingTurnId,
  onSpeakTurn,
}: {
  turns: readonly TurnRecord[];
  capabilities: HarnessTurnCapabilities;
  companionName: string;
  /** The newest turn's id: only its notes wear the legacy status-line class. */
  latestTurnId: string | null;
  copied: TurnCopyState;
  onCopy: (bubbleId: string, content: string, label: string) => void;
  onToggleFold: (turnId: string, open: boolean) => void;
  /** The assistant turn whose reply is currently being read aloud, if any. */
  speakingTurnId?: string | null;
  /** Toggle read-aloud for one assistant reply. */
  onSpeakTurn?: (turnId: string, content: string) => void;
  /**
   * Answer a Decision from the card in the turn that filed it.
   *
   * The card is the surface where the work happened, so it is where the answer
   * belongs — but it is not a second record: it calls the same resolve path the
   * Decisions sheet and the phone call.
   */
  onDecision?: (decisionId: string, resolution: "approved" | "rejected") => void;
  /** The inbox's lookups, so a proposal names a goal/area instead of its id. */
  goalName?: (id: string) => string | null;
  domainName?: (slug: string) => string;
  sessionId?: string | null;
  tasks?: readonly Task[];
  dismissedTaskProposals?: ReadonlySet<string>;
  onLinkTaskProposal?: (taskId: string) => Promise<boolean>;
  onCreateTaskProposal?: (input: {
    title: string;
    domainSlug?: string;
    notes?: string;
  }) => Promise<boolean>;
  onDismissTaskProposal?: (key: string) => void;
}) {
  return (
    <>
      {turns.map((turn) => (
        <TurnRow
          key={turn.turnId}
          turn={turn}
          latest={turn.turnId === latestTurnId}
          capabilities={capabilities}
          companionName={companionName}
          copied={copied}
          onCopy={onCopy}
          onToggleFold={onToggleFold}
          onDecision={onDecision}
          goalName={goalName}
          domainName={domainName}
          sessionId={sessionId}
          tasks={tasks}
          dismissedTaskProposals={dismissedTaskProposals}
          onLinkTaskProposal={onLinkTaskProposal}
          onCreateTaskProposal={onCreateTaskProposal}
          onDismissTaskProposal={onDismissTaskProposal}
          speakingTurnId={speakingTurnId}
          onSpeakTurn={onSpeakTurn}
        />
      ))}
    </>
  );
}

/**
 * One turn, memoized.
 *
 * A thread is mostly history: on a long chat the live turn is the only one whose
 * props change, and every streamed delta used to re-render all of them — a
 * hundred turns re-parsed and re-diffed per token. Memoised on `turn` (which the
 * store replaces only for the turn that received the frame), the operator's
 * scrollback is skipped entirely while the agent is talking.
 *
 * `copied` is shared state on purpose: a copy confirmation is one bubble's, and
 * comparing the object identity means only the rows whose props actually moved
 * re-render.
 */
const TurnRow = memo(function TurnRow({
  turn,
  latest,
  capabilities,
  companionName,
  copied,
  onCopy,
  onToggleFold,
  onDecision,
  goalName,
  domainName,
  sessionId,
  tasks,
  dismissedTaskProposals,
  onLinkTaskProposal,
  onCreateTaskProposal,
  onDismissTaskProposal,
  speakingTurnId,
  onSpeakTurn,
}: {
  turn: TurnRecord;
  latest: boolean;
  capabilities: HarnessTurnCapabilities;
  companionName: string;
  copied: TurnCopyState;
  onCopy: (bubbleId: string, content: string, label: string) => void;
  onToggleFold: (turnId: string, open: boolean) => void;
  speakingTurnId?: string | null;
  onSpeakTurn?: (turnId: string, content: string) => void;
  onDecision?: (decisionId: string, resolution: "approved" | "rejected") => void;
  goalName?: (id: string) => string | null;
  domainName?: (slug: string) => string;
  sessionId?: string | null;
  tasks?: readonly Task[];
  dismissedTaskProposals?: ReadonlySet<string>;
  onLinkTaskProposal?: (taskId: string) => Promise<boolean>;
  onCreateTaskProposal?: (input: {
    title: string;
    domainSlug?: string;
    notes?: string;
  }) => Promise<boolean>;
  onDismissTaskProposal?: (key: string) => void;
}) {
  const open =
    turn.foldOpen ??
    !(turn.settled && turn.status === "completed" && hasWorkLog(turn));
  // Stable per row, so `TurnProcess`'s own memo is not defeated by a fresh
  // closure on every render of this turn.
  const toggleFold = useCallback(
    (next: boolean) => onToggleFold(turn.turnId, next),
    [onToggleFold, turn.turnId],
  );
  const speakThisTurn = useCallback(
    () => onSpeakTurn?.(turn.turnId, turn.answer),
    [onSpeakTurn, turn.answer, turn.turnId],
  );
  return (
    <div
      className="chat-panel__turn"
      data-testid="turn"
      data-turn-id={turn.turnId}
      data-turn-status={turn.status}
    >
      {turn.user ? (
        <TurnBubble
          id={`${turn.turnId}:user`}
          role="user"
          content={turn.user.text}
          at={turn.user.at ?? turn.startedAt}
          receipt={turn.user.receipt}
          images={turn.user.images}
          steer={turn.user.steer === true}
          companionName={companionName}
          copied={copied}
          onCopy={onCopy}
        />
      ) : null}
      {(turn.steers ?? []).map((steer, index) => (
        <TurnBubble
          key={`${turn.turnId}:steer:${index}`}
          id={`${turn.turnId}:steer:${index}`}
          role="user"
          content={steer.text}
          at={steer.at}
          steer
          companionName={companionName}
          copied={copied}
          onCopy={onCopy}
        />
      ))}
      <TurnProcess
        turn={turn}
        open={open}
        capabilities={capabilities}
        onToggleFold={toggleFold}
      />
      {turn.answer.trim() ? (
        <TurnBubble
          id={`${turn.turnId}:answer`}
          role="assistant"
          content={turn.answer}
          at={turn.answerAt ?? turn.endedAt}
          companionName={companionName}
          copied={copied}
          onCopy={onCopy}
          decisionIds={turn.decisionIds}
          onDecision={onDecision}
          sessionId={sessionId}
          tasks={tasks}
          domainName={domainName}
          dismissedTaskProposals={dismissedTaskProposals}
          onLinkTaskProposal={onLinkTaskProposal}
          onCreateTaskProposal={onCreateTaskProposal}
          onDismissTaskProposal={onDismissTaskProposal}
          speaking={speakingTurnId === turn.turnId}
          onSpeak={onSpeakTurn ? speakThisTurn : undefined}
        />
      ) : null}
      {turn.decisionIds && turn.decisionIds.length > 0 ? (
        <TurnProposals
          decisionIds={turn.decisionIds}
          goalName={goalName}
          domainName={domainName}
        />
      ) : null}
      <TurnFooter turn={turn} capabilities={capabilities} latest={latest} />
    </div>
  );
});

/**
 * One message of a turn: the operator's bubble or the companion's answer.
 *
 * Markup is the dock's own from before the timeline — the same classes, role
 * line, stamp and copy control — because the thread's look is not what this
 * change is about, and the panel's existing rigs measure it. The side and the
 * surface live in the CSS: the operator sits right in the accent-tinted bubble,
 * the companion rests on the panel as plain prose.
 */
const TurnBubble = memo(function TurnBubble({
  id,
  role,
  content,
  at,
  receipt,
  images,
  steer,
  companionName,
  copied,
  onCopy,
  decisionIds,
  onDecision,
  sessionId,
  tasks,
  domainName,
  dismissedTaskProposals,
  onLinkTaskProposal,
  onCreateTaskProposal,
  onDismissTaskProposal,
  speaking = false,
  onSpeak,
}: {
  id: string;
  role: "user" | "assistant";
  content: string;
  at?: number;
  receipt?: TurnUser["receipt"];
  images?: TurnImage[];
  steer?: boolean;
  companionName: string;
  copied: TurnCopyState;
  onCopy: (bubbleId: string, content: string, label: string) => void;
  /** The Decisions this turn filed, in the order the fences appear. */
  decisionIds?: string[];
  onDecision?: (decisionId: string, resolution: "approved" | "rejected") => void;
  sessionId?: string | null;
  tasks?: readonly Task[];
  domainName?: (slug: string) => string;
  dismissedTaskProposals?: ReadonlySet<string>;
  onLinkTaskProposal?: (taskId: string) => Promise<boolean>;
  onCreateTaskProposal?: (input: {
    title: string;
    domainSlug?: string;
    notes?: string;
  }) => Promise<boolean>;
  onDismissTaskProposal?: (key: string) => void;
  speaking?: boolean;
  onSpeak?: () => void;
}) {
  const copyOk = copied?.id === id && copied.ok;
  const copyFailed = copied?.id === id && !copied.ok;
  const copyLabel = copyOk ? "Copied" : copyFailed ? "Copy failed" : "Copy message";
  // A row with no harness timestamp has no stamp: `formatMessageWhen(0)` would
  // print 1970, which is a time the turn was certainly not sent.
  const stampedAt = at !== undefined && at > 0 ? at : undefined;
  const when = formatMessageWhen(stampedAt);
  const copy = content || receipt?.name || "";
  // Wire-format fences (`lifequest-task-link` and `lifequest-decision`) are
  // split off here, never stripped from the stored message, so the copy control
  // still hands back the whole message and a reload keeps the same cards.
  const { prose: withoutTaskFences, proposals: taskProposals } =
    role === "assistant"
      ? splitTaskLinkFences(content)
      : { prose: content, proposals: [] };
  const { prose, fences } = splitDecisionFences(withoutTaskFences);
  // A reply may name its pictures in the prose it streamed. Only the markdown
  // image syntax is taken out; every other character stays where the model put
  // it, so a message with no pictures reads exactly as it always did.
  const segments = parseChatImages(prose);
  const [openFence, setOpenFence] = useState<number | null>(null);
  // The verdicts this bubble has answered, by fence index. Local on purpose: the
  // Decision is answered once, and the card must not offer the buttons again after
  // the click — while the record itself lives in the Decisions file, not here.
  const [decided, setDecided] = useState<Record<number, "approved" | "rejected">>({});
  return (
    <div
      className={`chat-panel__message chat-panel__message--${role}`}
      data-testid={role === "user" ? "turn-user" : "turn-answer"}
    >
      <span className="chat-panel__message-role">
        {role === "user" ? "You" : companionName}
        {steer ? (
          <span
            className="chat-panel__message-steer"
            data-testid="chat-steer-bubble"
            title="Steered into the turn that was running"
          >
            steered
          </span>
        ) : null}
      </span>
      <div className="chat-panel__message-content">
        {images && images.length > 0 ? (
          // The pictures ride above the receipt chip and the words: they are
          // what the operator handed over, and the chip beside them keeps naming
          // the receipt the finance flow knows about.
          <div className="chat-panel__user-images" data-testid="turn-user-images">
            {images.map((image, index) => (
              <ChatImage
                key={`${image.ref ?? image.src ?? image.name}:${index}`}
                source={image}
                variant="sent"
              />
            ))}
          </div>
        ) : null}
        {receipt ? (
          <span className="chat-panel__message-receipt">
            <ImagePlus size={12} aria-hidden />
            {receipt.name}
            <span className="chat-panel__receipt-size">
              {formatReceiptSize(receipt.size)}
            </span>
          </span>
        ) : null}
        {segments.map((segment, index) =>
          segment.kind === "text" ? (
            <span key={`t${index}`}>{segment.text}</span>
          ) : (
            <ChatImage
              key={`i${index}`}
              source={segment.source}
              variant={role === "user" ? "sent" : "answer"}
            />
          ),
        )}
        {taskProposals.length > 0 &&
        sessionId &&
        onLinkTaskProposal &&
        onCreateTaskProposal &&
        onDismissTaskProposal ? (
          <div className="chat-panel__task-proposals">
            {taskProposals.map((proposal, index) => {
              const key = taskLinkProposalKey(sessionId, proposal);
              return (
                <TaskLinkProposalCard
                  key={`${key}:${index}`}
                  proposal={proposal}
                  sessionId={sessionId}
                  tasks={tasks ?? []}
                  domainName={domainName}
                  dismissed={dismissedTaskProposals?.has(key) ?? false}
                  actions={{
                    onLinkExisting: onLinkTaskProposal,
                    onCreateNew: onCreateTaskProposal,
                    onDismiss: () => onDismissTaskProposal(key),
                  }}
                />
              );
            })}
          </div>
        ) : null}
        {fences.length > 0 ? (
          <div className="chat-panel__decisions">
            {fences.map((fence, index) => {
              const open = openFence === index;
              return (
                <div
                  key={`${index}-${fence.summary}`}
                  className="chat-panel__decision"
                  data-testid="chat-decision-fence"
                >
                  <button
                    type="button"
                    className="chat-panel__decision-line"
                    aria-expanded={open}
                    onClick={() => setOpenFence(open ? null : index)}
                  >
                    <ChevronRight
                      size={12}
                      aria-hidden
                      className={
                        open
                          ? "chat-panel__decision-caret chat-panel__decision-caret--open"
                          : "chat-panel__decision-caret"
                      }
                    />
                    <span className="chat-panel__decision-kicker">DECISION:</span>
                    <span
                      className="chat-panel__decision-summary"
                      data-testid="chat-decision-summary"
                    >
                      {fence.summary}
                    </span>
                  </button>
                  {open ? (
                    <>
                      <pre
                        className="chat-panel__decision-body"
                        data-testid="chat-decision-body"
                      >
                        {fence.body}
                      </pre>
                      {/* The answer lives where the work happened. The card is
                          still one card on one record: these two buttons call the
                          same resolve path the Decisions sheet does, and the
                          verdict they show is local because the Decision is no
                          longer this turn's business once it is answered. */}
                      {decisionIds?.[index] && onDecision ? (
                        decided[index] ? (
                          <p
                            className="chat-panel__decision-verdict"
                            data-testid="chat-decision-verdict"
                          >
                            {decided[index] === "approved" ? "Approved" : "Rejected"}
                          </p>
                        ) : (
                          <div className="chat-panel__decision-actions">
                            <button
                              type="button"
                              data-testid="chat-decision-approve"
                              onClick={() => {
                                const decisionId = decisionIds[index];
                                if (!decisionId) return;
                                setDecided((prev) => ({ ...prev, [index]: "approved" }));
                                onDecision(decisionId, "approved");
                              }}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              data-testid="chat-decision-reject"
                              onClick={() => {
                                const decisionId = decisionIds[index];
                                if (!decisionId) return;
                                setDecided((prev) => ({ ...prev, [index]: "rejected" }));
                                onDecision(decisionId, "rejected");
                              }}
                            >
                              Reject
                            </button>
                          </div>
                        )
                      ) : null}
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
      <div className="chat-panel__message-meta">
        {when ? (
          <time
            className="chat-panel__message-time"
            dateTime={new Date(stampedAt ?? 0).toISOString()}
            title={new Date(stampedAt ?? 0).toLocaleString()}
          >
            {when}
          </time>
        ) : null}
        {role === "assistant" && onSpeak ? (
          <button
            type="button"
            className="chat-panel__message-speak"
            data-testid="chat-turn-speak"
            data-speaking={speaking ? "true" : "false"}
            aria-pressed={speaking}
            aria-label={
              speaking
                ? `Stop reading aloud (${companionName})`
                : `Read aloud (${companionName})`
            }
            title={speaking ? "Stop reading aloud" : "Read aloud"}
            onClick={onSpeak}
          >
            {speaking ? (
              <VolumeX size={11} aria-hidden />
            ) : (
              <Volume2 size={11} aria-hidden />
            )}
            <span>{speaking ? "Stop" : "Read aloud"}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="chat-panel__message-copy"
          data-copy-state={copyOk ? "copied" : copyFailed ? "failed" : "idle"}
          aria-label={`${copyLabel} (${role === "user" ? "your message" : companionName})`}
          title={copyLabel}
          onClick={() => onCopy(id, copy, copyLabel)}
        >
          {copyOk ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}
        </button>
      </div>
    </div>
  );
});
