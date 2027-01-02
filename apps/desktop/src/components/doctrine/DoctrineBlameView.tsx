import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import {
  computeDoctrineBlame,
  type DoctrineRevision,
} from "@lifequest/vault-core/pure";
import { MarkdownView } from "@/components/documents/MarkdownView";
import {
  formatActorName,
  formatCompactDate,
  formatShortDate,
  formatSourceRefLabel,
  sourceRefToHref,
} from "./define-meta";

export type DoctrineBlameViewProps = {
  bodyMarkdown: string;
  revisions: DoctrineRevision[];
  slug: string;
  onInspectRevision?: (revisionId: string) => void;
};

/**
 * Paragraph-level git-blame attribution view for a doctrine document.
 *
 * Each paragraph carries a slim left provenance gutter (`vN · Date`, author,
 * source). Selecting a paragraph expands its Origin Card inline directly below
 * the paragraph so the prose is never obscured.
 */
export function DoctrineBlameView({
  bodyMarkdown,
  revisions,
  slug,
  onInspectRevision,
}: DoctrineBlameViewProps) {
  const blocks = useMemo(
    () => computeDoctrineBlame(bodyMarkdown, revisions),
    [bodyMarkdown, revisions],
  );

  // Default-select the first paragraph that has an attributed revision so the
  // operator sees the provenance card immediately when toggling Blame ON.
  const firstAttributed = useMemo(
    () => blocks.find((b) => b.revision !== null)?.index ?? null,
    [blocks],
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(firstAttributed);

  const effectiveSelected =
    selectedIndex !== null && blocks.some((b) => b.index === selectedIndex)
      ? selectedIndex
      : firstAttributed;

  if (blocks.length === 0) {
    return (
      <div className="define-blame__empty muted" data-testid="define-blame-view">
        No prose written yet. Unlock and write this document to track paragraph origins.
      </div>
    );
  }

  return (
    <div className="define-blame" data-testid="define-blame-view">
      {blocks.map((block) => {
        const rev = block.revision;
        const isFocused = effectiveSelected === block.index;
        const actor = rev ? formatActorName(rev.actor) : "Original";
        const sourceLabel = rev?.sourceRef ? formatSourceRefLabel(rev.sourceRef) : null;

        return (
          <div
            key={block.index}
            className={`define-blame__row${isFocused ? " is-focused" : ""}`}
            data-testid="define-blame-row"
            data-revision={block.revisionNumber ?? "initial"}
          >
            <button
              type="button"
              className="define-blame__gutter"
              data-testid={`define-blame-gutter-${block.index}`}
              aria-expanded={isFocused}
              onClick={() => setSelectedIndex(isFocused ? null : block.index)}
            >
              <span className="define-blame__rev">
                {block.revisionNumber !== null
                  ? `v${block.revisionNumber} · ${formatCompactDate(rev!.savedAt)}`
                  : "Initial"}
              </span>
              <span className="define-blame__actor">
                {rev?.source === "decision" ? `${actor} · Decision` : actor}
              </span>
              {sourceLabel ? (
                <span className="define-blame__src">{sourceLabel}</span>
              ) : null}
            </button>

            <div className="define-blame__body">
              <div
                className="define-blame__prose"
                onClick={() => setSelectedIndex(isFocused ? null : block.index)}
              >
                <MarkdownView markdown={block.markdown} slug={slug} />
              </div>

              {isFocused ? (
                <div
                  className="define-origin-card"
                  data-testid="define-blame-origin-card"
                >
                  <div className="define-origin-card__col">
                    <div className="define-origin-card__head">
                      <strong className="define-origin-card__rev">
                        {block.revisionNumber !== null
                          ? `v${block.revisionNumber} · Paragraph Origin`
                          : "Baseline Paragraph"}
                      </strong>
                      {rev ? (
                        <span className="define-origin-card__meta">
                          {rev.source === "decision"
                            ? `Approved Decision (${actor})`
                            : actor}{" "}
                          · {formatShortDate(rev.savedAt)}
                        </span>
                      ) : (
                        <span className="define-origin-card__meta">
                          Present before evolution history began
                        </span>
                      )}
                      {rev?.sourceRef ? (
                        <Link
                          to={sourceRefToHref(rev.sourceRef)}
                          className="define-pill define-pill--source"
                          data-testid="define-blame-source-link"
                        >
                          <ArrowUpRight size={11} aria-hidden />
                          <span>{formatSourceRefLabel(rev.sourceRef)}</span>
                        </Link>
                      ) : null}
                    </div>

                    {rev?.note ? (
                      <blockquote
                        className="define-origin-card__quote"
                        data-testid="define-blame-quote"
                      >
                        “{rev.note}”
                      </blockquote>
                    ) : rev ? (
                      <p className="define-origin-card__muted muted">
                        No reasoning note recorded on this save.
                      </p>
                    ) : null}

                    {rev && onInspectRevision ? (
                      <div>
                        <button
                          type="button"
                          className="define-origin-card__inspect"
                          onClick={() => onInspectRevision(rev.id)}
                        >
                          Open full v{block.revisionNumber} prose diff →
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {rev ? (
                    <div className="define-origin-card__diff">
                      {block.previousMarkdown ? (
                        <div className="define-diff-line define-diff-line--del">
                          - {block.previousMarkdown}
                        </div>
                      ) : null}
                      <div className="define-diff-line define-diff-line--add">
                        + {block.markdown}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
