import type { ReactNode } from "react";
import {
  Bug,
  CalendarDays,
  Check,
  Gauge,
  Layers,
  LayoutDashboard,
  Map,
  NotebookPen,
  Palette,
  RefreshCw,
  Rows3,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wand2,
  Wrench,
  Zap,
} from "lucide-react";
import {
  type WhatsNewIcon,
  type WhatsNewRelease,
  type WhatsNewSectionKind,
} from "@/lib/whats-new";

/**
 * The release notes, drawn once for both moments that need them: the update
 * offer's folded panel and the "What's new" sheet that opens after an update.
 *
 * The shape is the one Duskbot's update card made familiar — a short deck, a
 * small number of sections, and one mark per change — translated to this studio:
 * the marks are line icons on the accent's quiet fill, the section labels are
 * the app's eyebrow, and the inline code chips use the same surface a key does.
 * An item is a headline plus one sentence at most; the full record stays on the
 * release page.
 *
 * This component only draws. It owns no state and no fetch: the feed's Markdown
 * is parsed by `lib/whats-new.ts`, and the parent decides whether the panel is
 * a sheet or a folded block.
 */
export function ReleaseNotes({
  release,
  compact = false,
}: {
  release: WhatsNewRelease;
  compact?: boolean;
}) {
  return (
    <div
      className={compact ? "release-notes release-notes--compact" : "release-notes"}
      data-release-notes={release.version}
      data-release-source={release.source}
    >
      {release.deck ? <p className="release-notes__deck">{inline(release.deck)}</p> : null}

      {release.sections.map((section) => (
        <section
          className="release-notes__section"
          data-release-section={section.kind}
          key={`${section.kind}:${section.title}`}
        >
          <div className="release-notes__section-head">
            <SectionMark kind={section.kind} />
            <h3 className="release-notes__section-title">{section.title}</h3>
          </div>
          <ul className="release-notes__items">
            {section.items.map((item, index) => (
              <li
                className="release-notes__item"
                data-release-item=""
                key={`${section.kind}:${index}:${item.title}`}
              >
                <span className="release-notes__item-icon" aria-hidden="true">
                  <ItemMark icon={item.icon} kind={section.kind} />
                </span>
                <span className="release-notes__item-body">
                  <span className="release-notes__item-title">{inline(item.title)}</span>
                  {item.detail ? (
                    <span className="release-notes__item-detail">{inline(item.detail)}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {release.prose?.map((paragraph, index) => (
        <p className="release-notes__prose" key={`prose:${index}`}>
          {inline(paragraph)}
        </p>
      ))}
    </div>
  );
}

/** A section's own mark: the icon a reader learns by the second release. */
function SectionMark({ kind }: { kind: WhatsNewSectionKind }) {
  if (kind === "fixed") {
    return <Bug size={13} aria-hidden="true" />;
  }
  if (kind === "improved") {
    return <Zap size={13} aria-hidden="true" />;
  }
  return <Sparkles size={13} aria-hidden="true" />;
}

const ICONS: Record<WhatsNewIcon, typeof Sparkles> = {
  sparkles: Sparkles,
  layout: LayoutDashboard,
  layers: Layers,
  gauge: Gauge,
  notebook: NotebookPen,
  smartphone: Smartphone,
  rows: Rows3,
  refresh: RefreshCw,
  map: Map,
  palette: Palette,
  calendar: CalendarDays,
  wand: Wand2,
  wrench: Wrench,
  bug: Bug,
  shield: ShieldCheck,
  check: Check,
  zap: Zap,
};

/**
 * An item's mark. A parsed headline may carry no icon of its own; the section's
 * mark is then the honest fallback rather than four identical squares.
 */
function ItemMark({
  icon,
  kind,
}: {
  icon?: WhatsNewIcon;
  kind: WhatsNewSectionKind;
}) {
  const key: WhatsNewIcon =
    icon ?? (kind === "fixed" ? "bug" : kind === "improved" ? "zap" : "sparkles");
  const Mark = ICONS[key] ?? Sparkles;
  return <Mark size={14} aria-hidden="true" />;
}

/**
 * The reader's inline marks: bold becomes weight, `code` becomes a chip, and a
 * link keeps its words but not its URL — this surface never opens a browser
 * from a stray tap. Everything else is the operator's own text.
 */
function inline(text: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]*\))/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) nodes.push(text.slice(cursor, index));
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(
        <code className="release-notes__chip" key={key++}>
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      const label = /^\[([^\]]+)\]/.exec(token);
      nodes.push(label ? label[1] : token);
    }
    cursor = index + token.length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}
