import { useMemo, useState } from "react";
import type { AboutRevision, Actor, DoctrineRevision } from "@lifequest/vault-core/pure";

type DiffLine = {
  type: "same" | "removed" | "added";
  text: string;
};

type CollapsedLine =
  | DiffLine
  | { type: "gap"; count: number };

/** Split a markdown body into diffable lines; an empty body has no lines. */
function bodyLines(markdown: string): string[] {
  if (!markdown) return [];
  return markdown.replace(/\r\n/g, "\n").split("\n");
}

/**
 * Line-level diff between the previous and current body.
 *
 * Uses an LCS over lines so reordering shows as moves rather than a wholesale
 * replace. Falls back to a multiset diff for very large documents so a huge
 * body cannot turn the panel into a quadratic stall.
 */
function diffLines(previous: string, next: string): DiffLine[] {
  const a = bodyLines(previous);
  const b = bodyLines(next);

  if (a.length * b.length > 250_000) {
    const remaining = new Map<string, number>();
    for (const line of a) remaining.set(line, (remaining.get(line) ?? 0) + 1);
    const out: DiffLine[] = [];
    for (const line of b) {
      const count = remaining.get(line) ?? 0;
      if (count > 0) {
        out.push({ type: "same", text: line });
        remaining.set(line, count - 1);
      } else {
        out.push({ type: "added", text: line });
      }
    }
    for (const line of a) {
      const count = remaining.get(line) ?? 0;
      if (count > 0) {
        out.push({ type: "removed", text: line });
        remaining.set(line, count - 1);
      }
    }
    return out;
  }

  const rows = a.length + 1;
  const cols = b.length + 1;
  const lcs: Uint32Array[] = Array.from({ length: rows }, () => new Uint32Array(cols));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] =
        a[i] === b[j]
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i]! });
      i += 1;
      j += 1;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ type: "removed", text: a[i]! });
      i += 1;
    } else {
      out.push({ type: "added", text: b[j]! });
      j += 1;
    }
  }
  while (i < a.length) out.push({ type: "removed", text: a[i++]! });
  while (j < b.length) out.push({ type: "added", text: b[j++]! });
  return out;
}

/** Keep one context line around each change and fold long unchanged runs. */
function collapseUnchanged(diff: DiffLine[]): CollapsedLine[] {
  const out: CollapsedLine[] = [];
  let index = 0;
  while (index < diff.length) {
    if (diff[index]!.type !== "same") {
      out.push(diff[index]!);
      index += 1;
      continue;
    }
    let end = index;
    while (end < diff.length && diff[end]!.type === "same") end += 1;
    const run = diff.slice(index, end);
    const keepHead = index === 0 ? 0 : 1;
    const keepTail = end === diff.length ? 0 : 1;
    if (run.length <= keepHead + keepTail) {
      out.push(...run);
    } else {
      if (keepHead > 0) out.push(run[0]!);
      const hidden = run.length - keepHead - keepTail;
      if (hidden > 0) out.push({ type: "gap", count: hidden });
      if (keepTail > 0) out.push(run[run.length - 1]!);
    }
    index = end;
  }
  return out;
}

function actorLabel(actor: Actor): string {
  return actor.type === "user" ? "You" : actor.name;
}

function sourceLabel(source: "save" | "decision" | "agent"): string {
  if (source === "decision") return "Approved decision";
  if (source === "agent") return "Agent update";
  return "Saved";
}

function timestampLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function RevisionDiff({
  previousBodyMarkdown,
  bodyMarkdown,
  testId = "doctrine-history-diff",
}: {
  previousBodyMarkdown: string;
  bodyMarkdown: string;
  testId?: string;
}) {
  const lines = useMemo(() => {
    const diff = diffLines(previousBodyMarkdown, bodyMarkdown);
    return collapseUnchanged(diff);
  }, [previousBodyMarkdown, bodyMarkdown]);

  return (
    <div className="doctrine-history__diff" data-testid={testId}>
      {lines.map((line, lineIndex) => {
        if (line.type === "gap") {
          return (
            <div key={`gap-${lineIndex}`} className="doctrine-history__gap">
              … {line.count} unchanged {line.count === 1 ? "line" : "lines"} …
            </div>
          );
        }
        const prefix =
          line.type === "removed" ? "- " : line.type === "added" ? "+ " : "  ";
        return (
          <div
            key={`line-${lineIndex}`}
            className={`doctrine-history__line doctrine-history__line--${line.type}`}
          >
            {prefix}
            {line.text || " "}
          </div>
        );
      })}
    </div>
  );
}

export function DoctrineHistoryPanel({
  revisions,
}: {
  revisions: DoctrineRevision[];
}) {
  const [open, setOpen] = useState(false);
  const label =
    revisions.length > 0 ? `Evolution · ${revisions.length}` : "Evolution";

  return (
    <section className="doctrine-history" data-testid="doctrine-history">
      <button
        type="button"
        className="doctrine-history__toggle"
        data-testid="doctrine-history-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="doctrine-history__chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span className="doctrine-history__toggle-label">{label}</span>
      </button>
      {open ? (
        revisions.length === 0 ? (
          <p className="doctrine-history__empty muted">
            No revisions yet — each save records how your thinking evolved.
          </p>
        ) : (
          <ol className="doctrine-history__list">
            {revisions.map((revision) => (
              <li
                key={revision.id}
                className="doctrine-history__item"
                data-testid="doctrine-history-item"
              >
                <div className="doctrine-history__meta">
                  <span className="doctrine-history__source">
                    {sourceLabel(revision.source)}
                  </span>
                  <span className="doctrine-history__actor">
                    {actorLabel(revision.actor)}
                  </span>
                  <time dateTime={revision.savedAt}>
                    {timestampLabel(revision.savedAt)}
                  </time>
                  {revision.title !== revision.previousTitle ? (
                    <span className="doctrine-history__title-change">
                      “{revision.previousTitle}” → “{revision.title}”
                    </span>
                  ) : null}
                </div>
                {revision.note ? (
                  <p
                    className="doctrine-history__note"
                    data-testid="doctrine-history-note"
                  >
                    {revision.note}
                  </p>
                ) : null}
                <RevisionDiff
                  previousBodyMarkdown={revision.previousBodyMarkdown}
                  bodyMarkdown={revision.bodyMarkdown}
                />
              </li>
            ))}
          </ol>
        )
      ) : null}
    </section>
  );
}

export function AboutHistoryPanel({
  revisions,
}: {
  revisions: AboutRevision[];
}) {
  const [open, setOpen] = useState(false);
  const label =
    revisions.length > 0 ? `Evolution · ${revisions.length}` : "Evolution";

  return (
    <section className="doctrine-history" data-testid="about-me-history">
      <button
        type="button"
        className="doctrine-history__toggle"
        data-testid="about-me-history-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="doctrine-history__chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span className="doctrine-history__toggle-label">{label}</span>
      </button>
      {open ? (
        revisions.length === 0 ? (
          <p className="doctrine-history__empty muted">
            No revisions yet — each update from you or your companion records how your context evolved.
          </p>
        ) : (
          <ol className="doctrine-history__list">
            {revisions.map((revision) => (
              <li
                key={revision.id}
                className="doctrine-history__item"
                data-testid="about-me-history-item"
              >
                <div className="doctrine-history__meta">
                  <span className="doctrine-history__source">
                    {sourceLabel(revision.source)}
                  </span>
                  <span className="doctrine-history__actor">
                    {actorLabel(revision.actor)}
                  </span>
                  <time dateTime={revision.savedAt}>
                    {timestampLabel(revision.savedAt)}
                  </time>
                </div>
                {revision.note ? (
                  <p
                    className="doctrine-history__note"
                    data-testid="about-me-history-note"
                  >
                    {revision.note}
                  </p>
                ) : null}
                <RevisionDiff
                  previousBodyMarkdown={revision.previousBodyMarkdown}
                  bodyMarkdown={revision.bodyMarkdown}
                  testId="about-me-history-diff"
                />
              </li>
            ))}
          </ol>
        )
      ) : null}
    </section>
  );
}
