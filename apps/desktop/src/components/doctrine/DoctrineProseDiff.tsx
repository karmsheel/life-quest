import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import {
  computeProseDiff,
  type DoctrineRevision,
} from "@lifequest/vault-core/pure";
import { Button } from "@/components/ui/Button";
import {
  formatActorName,
  formatShortDate,
  formatSourceRefLabel,
  sourceRefToHref,
} from "./define-meta";

export type DoctrineProseDiffProps = {
  revisions: DoctrineRevision[];
  revisionId: string;
  onSelectRevision: (revisionId: string | null) => void;
};

/**
 * Historical snapshot viewer with fused Provenance Banner and inline
 * word-level tracked-changes prose diff (Option B).
 */
export function DoctrineProseDiff({
  revisions,
  revisionId,
  onSelectRevision,
}: DoctrineProseDiffProps) {
  const index = revisions.findIndex((r) => r.id === revisionId);
  const revision = index >= 0 ? revisions[index]! : null;
  const version = index >= 0 ? revisions.length - index : 0;

  // `revisions` is newest-first: older = index + 1, newer = index - 1.
  const olderRev = index >= 0 && index + 1 < revisions.length ? revisions[index + 1]! : null;
  const newerRev = index > 0 ? revisions[index - 1]! : null;

  const diff = useMemo(() => {
    if (!revision) return null;
    return computeProseDiff(revision.previousBodyMarkdown, revision.bodyMarkdown);
  }, [revision]);

  if (!revision || !diff) return null;
  const actor = formatActorName(revision.actor);

  return (
    <div className="define-prosediff" data-testid="define-prose-diff">
      <div className="define-provenance-banner">
        <div className="define-provenance-banner__top">
          <div className="define-provenance-banner__meta">
            <strong className="define-provenance-banner__rev">v{version}</strong>
            <span>· {formatShortDate(revision.savedAt)}</span>
            <span
              className={`define-pill ${
                revision.source === "decision"
                  ? "define-pill--ember"
                  : "define-pill--neutral"
              }`}
            >
              {revision.source === "decision"
                ? `Approved Decision · ${actor}`
                : `Saved by ${actor}`}
            </span>
            {revision.sourceRef ? (
              <Link
                to={sourceRefToHref(revision.sourceRef)}
                className="define-pill define-pill--source"
              >
                <ArrowUpRight size={11} aria-hidden />
                <span>{formatSourceRefLabel(revision.sourceRef)}</span>
              </Link>
            ) : null}
          </div>

          <div className="define-provenance-banner__right">
            <span className="define-pill define-pill--neutral">
              +{diff.addedCount} / -{diff.removedCount}
            </span>
            <Button
              variant="primary"
              onClick={() => onSelectRevision(null)}
              data-testid="define-prose-diff-back-live"
            >
              Back to live
            </Button>
          </div>
        </div>

        {revision.note ? (
          <blockquote className="define-provenance-banner__quote">
            “{revision.note}”
          </blockquote>
        ) : (
          <p className="define-provenance-banner__empty muted">
            No reasoning note recorded on this revision.
          </p>
        )}
      </div>

      <article className="define-paper define-paper--diff">
        <div className="define-paper__head">
          <div className="define-paper__title">
            {revision.title} — Snapshot at v{version}
          </div>
          <div className="define-diff-legend">
            <span className="define-inline-del">Removed</span>
            <span className="define-inline-add">Added</span>
          </div>
        </div>

        <div className="define-prosediff__body">
          {diff.blocks.length === 0 ? (
            <p className="muted">Empty document at this revision.</p>
          ) : (
            diff.blocks.map((block, idx) => {
              if (block.type === "same") {
                return (
                  <p key={idx} className="define-prosediff__para">
                    {block.markdown}
                  </p>
                );
              }
              if (block.type === "added") {
                return (
                  <p key={idx} className="define-prosediff__para define-prosediff__para--add">
                    <span className="define-inline-add">{block.markdown}</span>
                  </p>
                );
              }
              if (block.type === "removed") {
                return (
                  <p key={idx} className="define-prosediff__para define-prosediff__para--del">
                    <span className="define-inline-del">{block.markdown}</span>
                  </p>
                );
              }
              return (
                <p key={idx} className="define-prosediff__para">
                  {block.segments.map((seg, sIdx) => {
                    if (seg.type === "added") {
                      return (
                        <ins key={sIdx} className="define-inline-add">
                          {seg.text}
                        </ins>
                      );
                    }
                    if (seg.type === "removed") {
                      return (
                        <del key={sIdx} className="define-inline-del">
                          {seg.text}
                        </del>
                      );
                    }
                    return <span key={sIdx}>{seg.text}</span>;
                  })}
                </p>
              );
            })
          )}
        </div>
      </article>

      <div className="define-prosediff__footer">
        <span className="muted">
          Viewing historical snapshot <strong>v{version}</strong> (read-only).
        </span>
        <div className="define-prosediff__nav">
          <Button
            variant="outline"
            disabled={!olderRev}
            onClick={() => olderRev && onSelectRevision(olderRev.id)}
          >
            <ArrowLeft size={13} aria-hidden />
            <span>Prev{olderRev ? ` (v${version - 1})` : ""}</span>
          </Button>
          {newerRev ? (
            <Button
              variant="outline"
              onClick={() => onSelectRevision(newerRev.id)}
            >
              <span>Next (v{version + 1})</span>
              <ArrowRight size={13} aria-hidden />
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => onSelectRevision(null)}
            >
              <span>Back to live</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
