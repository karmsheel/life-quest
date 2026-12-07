import { useEffect, useState } from "react";
import { ChevronRight, FileDiff } from "lucide-react";
import type { DecisionRecord } from "@lifequest/vault-core";
import { api } from "@/lib/ipc";
import { DecisionBody } from "@/components/decisions/DecisionBody";

/**
 * What this turn proposed, in one band under its answer.
 *
 * The Decision cards in the reply carry the summary and the raw fence body; the
 * Decisions sheet carries the current-versus-proposed comparison, but it is a
 * different surface and it lists the whole inbox. An operator checking an
 * agent's work wants neither: they want the changes *this turn* filed, with the
 * text it would replace, without leaving the thread. That is this band.
 *
 * It is a view, never a second record. The records are read from the same
 * `decisionList` the inbox reads, and answering still happens on the card in
 * the reply (or in the inbox), so one Decision keeps one answer path. The band
 * re-reads each time it is opened, so a proposal answered while the thread is
 * open does not keep reading "Waiting for you".
 */

const STATUS_LABEL: Record<DecisionRecord["status"], string> = {
  pending: "Waiting for you",
  approved: "Approved",
  rejected: "Rejected",
};

const NO_GOAL = (): string | null => null;
const SAME_SLUG = (slug: string): string => slug;

export function TurnProposals({
  decisionIds,
  goalName = NO_GOAL,
  domainName = SAME_SLUG,
}: {
  /** The Decisions this turn filed, in the order the fences appear. */
  decisionIds: readonly string[];
  /** The inbox's own lookups, so the band names a goal/area, not its id. */
  goalName?: (id: string) => string | null;
  domainName?: (slug: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<DecisionRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wanted = decisionIds.join(",");

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(null);
    void Promise.resolve()
      .then(() => api().decisionList())
      .then((result) => {
        if (!live) return;
        if (!result.ok) {
          setRecords([]);
          setError(result.error);
          return;
        }
        const byId = new Map(result.value.map((decision) => [decision.id, decision]));
        setRecords(
          decisionIds
            .map((id) => byId.get(id))
            .filter((decision): decision is DecisionRecord => Boolean(decision)),
        );
      })
      .catch(() => {
        if (!live) return;
        setRecords([]);
        setError("The proposals could not be read.");
      });
    return () => {
      live = false;
    };
    // `wanted` is the ids as one comparable key: the array identity changes on
    // every render, and re-reading the list for that would be a read per paint.
  }, [open, wanted]);

  if (decisionIds.length === 0) return null;

  const missing =
    records === null
      ? 0
      : decisionIds.filter((id) => !records.some((record) => record.id === id)).length;
  const count = decisionIds.length;
  const label = count === 1 ? "1 proposal in this turn" : `${count} proposals in this turn`;

  return (
    <div className="chat-panel__proposals" data-testid="turn-proposals">
      <button
        type="button"
        className="chat-panel__proposals-toggle"
        data-testid="turn-proposals-toggle"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronRight
          size={12}
          aria-hidden
          className={
            open
              ? "chat-panel__proposals-caret chat-panel__proposals-caret--open"
              : "chat-panel__proposals-caret"
          }
        />
        <FileDiff size={12} aria-hidden />
        <span className="chat-panel__proposals-label">{label}</span>
        <span className="chat-panel__proposals-action">
          {open ? "Hide" : "Inspect"}
        </span>
      </button>
      {open ? (
        <div className="chat-panel__proposals-body" data-testid="turn-proposals-body">
          {records === null && error === null ? (
            <p className="chat-panel__proposals-note">Reading the proposals…</p>
          ) : null}
          {error ? (
            <p className="chat-panel__proposals-note" role="alert">
              {error}
            </p>
          ) : null}
          {(records ?? []).map((decision) => (
            <article
              key={decision.id}
              className="chat-panel__proposal"
              data-testid="turn-proposal"
              data-decision-id={decision.id}
              data-status={decision.status}
            >
              <header className="chat-panel__proposal-head">
                <span className="chat-panel__proposal-title">
                  {decision.title || "Proposal"}
                </span>
                <span
                  className="chat-panel__proposal-status"
                  data-testid="turn-proposal-status"
                >
                  {STATUS_LABEL[decision.status]}
                </span>
              </header>
              <DecisionBody
                target={decision.target}
                proposed={decision.proposedBodyMarkdown}
                previous={decision.previousBodyMarkdown}
                goalName={goalName}
                domainName={domainName}
                proposedDomainSlugs={decision.proposedDomainSlugs ?? null}
                previousDomainSlugs={decision.previousDomainSlugs ?? null}
              />
            </article>
          ))}
          {missing > 0 ? (
            <p className="chat-panel__proposals-note">
              {missing === 1
                ? "1 proposal is no longer in this vault."
                : `${missing} proposals are no longer in this vault.`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
