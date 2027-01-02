import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ChevronDown, ChevronRight, GitCommitHorizontal } from "lucide-react";
import { computeProseDiff, type DoctrineRevision } from "@lifequest/vault-core/pure";
import {
  formatActorName,
  formatShortDate,
  formatSourceRefLabel,
  sourceRefToHref,
} from "./define-meta";

type FilterMode = "all" | "user" | "decision";

export type DoctrineLedgerProps = {
  revisions: DoctrineRevision[];
  selectedRevisionId: string | null;
  onSelectRevision: (revisionId: string | null) => void;
};

export function DoctrineLedger({
  revisions,
  selectedRevisionId,
  onSelectRevision,
}: DoctrineLedgerProps) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [expandedDiffIds, setExpandedDiffIds] = useState<Record<string, boolean>>({});

  // Revisions arrive newest-first; version numbers count from oldest = v1.
  const numbered = useMemo(() => {
    const total = revisions.length;
    return revisions.map((rev, idx) => ({
      rev,
      version: total - idx,
      isLatest: idx === 0,
    }));
  }, [revisions]);

  const counts = useMemo(() => {
    let user = 0;
    let decision = 0;
    for (const r of revisions) {
      if (r.source === "decision") decision += 1;
      else user += 1;
    }
    return { all: revisions.length, user, decision };
  }, [revisions]);

  const visible = useMemo(() => {
    if (filter === "user") return numbered.filter((n) => n.rev.source === "save");
    if (filter === "decision") return numbered.filter((n) => n.rev.source === "decision");
    return numbered;
  }, [numbered, filter]);

  function toggleInlineDiff(id: string) {
    setExpandedDiffIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <aside className="define-ledger" data-testid="define-evolution-ledger">
      <div className="define-ledger__head">
        <div className="define-ledger__title">
          <GitCommitHorizontal size={15} aria-hidden />
          <h2>Evolution Ledger</h2>
        </div>
        <span className="define-pill define-pill--neutral">
          {revisions.length} {revisions.length === 1 ? "revision" : "revisions"}
        </span>
      </div>

      {revisions.length > 0 ? (
        <div className="define-ledger__filters" role="tablist" aria-label="Filter revisions">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "all"}
            className={`define-filter-chip${filter === "all" ? " is-active" : ""}`}
            onClick={() => setFilter("all")}
          >
            All ({counts.all})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "user"}
            className={`define-filter-chip${filter === "user" ? " is-active" : ""}`}
            onClick={() => setFilter("user")}
          >
            You ({counts.user})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "decision"}
            className={`define-filter-chip${filter === "decision" ? " is-active" : ""}`}
            onClick={() => setFilter("decision")}
          >
            Decisions ({counts.decision})
          </button>
        </div>
      ) : null}

      {visible.length === 0 ? (
        <div className="define-ledger__empty" data-testid="define-ledger-empty">
          <p className="muted">
            {revisions.length === 0
              ? "No revisions recorded yet. Each save or approved Decision adds a timestamped entry with your reasoning."
              : "No revisions match this filter."}
          </p>
        </div>
      ) : (
        <ol className="define-ledger__spine">
          {visible.map(({ rev, version, isLatest }) => {
            const isSelected = selectedRevisionId === rev.id;
            const diffSummary = computeProseDiff(rev.previousBodyMarkdown, rev.bodyMarkdown);
            const showSnippet = isLatest || Boolean(expandedDiffIds[rev.id]);
            const actor = formatActorName(rev.actor);

            return (
              <li
                key={rev.id}
                className={`define-commit${isLatest ? " is-latest" : ""}${isSelected ? " is-selected" : ""}`}
                data-testid="define-commit-item"
                data-version={version}
              >
                <button
                  type="button"
                  className="define-commit__select"
                  data-testid={`define-commit-v${version}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelectRevision(isSelected ? null : rev.id)}
                >
                  <div className="define-commit__top">
                    <span className="define-commit__rev">
                      v{version}
                      {isLatest ? " · Current" : ""}
                    </span>
                    <time className="define-commit__date" dateTime={rev.savedAt}>
                      {formatShortDate(rev.savedAt)}
                    </time>
                  </div>

                  <div className="define-commit__badges">
                    <span
                      className={`define-pill ${
                        rev.source === "decision"
                          ? "define-pill--ember"
                          : "define-pill--neutral"
                      }`}
                    >
                      {rev.source === "decision"
                        ? `Approved Decision · ${actor}`
                        : `Saved by ${actor}`}
                    </span>
                  </div>

                  {rev.title !== rev.previousTitle ? (
                    <div className="define-commit__title-change">
                      “{rev.previousTitle}” → “{rev.title}”
                    </div>
                  ) : null}

                  {rev.note ? (
                    <blockquote
                      className="define-commit__quote"
                      data-testid="define-commit-quote"
                    >
                      “{rev.note}”
                    </blockquote>
                  ) : null}
                </button>

                <div className="define-commit__foot">
                  {rev.sourceRef ? (
                    <Link
                      to={sourceRefToHref(rev.sourceRef)}
                      className="define-pill define-pill--source"
                      data-testid="define-commit-source"
                    >
                      <ArrowUpRight size={11} aria-hidden />
                      <span>{formatSourceRefLabel(rev.sourceRef)}</span>
                    </Link>
                  ) : (
                    <span className="define-commit__delta">
                      +{diffSummary.addedCount} / -{diffSummary.removedCount}
                    </span>
                  )}

                  <button
                    type="button"
                    className="define-commit__diff-toggle"
                    onClick={() => toggleInlineDiff(rev.id)}
                    aria-expanded={showSnippet}
                  >
                    {showSnippet ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
                    <span>{isSelected ? "Comparing" : "Diff"}</span>
                  </button>
                </div>

                {showSnippet ? (
                  <div className="define-commit__diff" data-testid="define-commit-diff">
                    {diffSummary.blocks
                      .filter((b) => b.type !== "same")
                      .slice(0, 3)
                      .map((block, bIdx) => {
                        if (block.type === "added") {
                          return (
                            <div key={bIdx} className="define-diff-line define-diff-line--add">
                              + {block.markdown}
                            </div>
                          );
                        }
                        if (block.type === "removed") {
                          return (
                            <div key={bIdx} className="define-diff-line define-diff-line--del">
                              - {block.markdown}
                            </div>
                          );
                        }
                        if (block.type === "modified") {
                          return (
                            <div key={bIdx} className="define-diff-pair">
                              <div className="define-diff-line define-diff-line--del">
                                - {block.previousMarkdown}
                              </div>
                              <div className="define-diff-line define-diff-line--add">
                                + {block.markdown}
                              </div>
                            </div>
                          );
                        }
                        return null;
                      })}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
