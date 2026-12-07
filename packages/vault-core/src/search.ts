/**
 * The vault's searchable titles.
 *
 * The palette asks for one flat index: a title, what kind of record it is, the
 * area it belongs to, and the address that opens it. Building it reads the same
 * files the app already reads (never a second store), so an edit the operator
 * made a second ago is in the next build, and a search itself writes nothing.
 *
 * The index is titles only. Bodies are not indexed: a palette exists to jump to
 * a record by name, and indexing prose would turn every query into a content
 * search the operator did not ask for. Database rows and database names are a
 * later slice; they need the SQLite books, and this one is deliberately a file
 * read so it can never block a vault open behind a locked database.
 */
import { listDailyNotes } from "./daily-notes.ts";
import { getDocument } from "./domain-documents.ts";
import { isLiveAreaMeta } from "./domain-lens.ts";
import { listDomains } from "./domains.ts";
import { loadGoals } from "./goals.ts";
import { listIdealStates } from "./ideal-state.ts";
import { libraryList } from "./library-documents.ts";
import { loadMapState } from "./map/persist.ts";
import { listPages } from "./pages.ts";
import { projectList } from "./projects.ts";
import { listReviewIndex } from "./reviews.ts";
import {
  DOCUMENT_KIND_LABELS,
  DOCTRINE_ORDER,
  type DocumentKind,
} from "./types.ts";

export const SEARCH_KINDS = [
  "note",
  "doctrine",
  "page",
  "project",
  "goal",
  "task",
  "review",
  "daily-note",
  "ideal-state",
] as const;

export type SearchKind = (typeof SEARCH_KINDS)[number];

export const SEARCH_KIND_LABELS: Record<SearchKind, string> = {
  note: "Note",
  doctrine: "Doctrine",
  page: "Page",
  project: "Project",
  goal: "Goal",
  task: "Task",
  review: "Review",
  "daily-note": "Daily journal",
  "ideal-state": "Ideal state",
};

export type SearchEntry = {
  kind: SearchKind;
  id: string;
  title: string;
  /** The area's display name, or null for a vault-wide record. */
  area: string | null;
  /** The screen that opens this record, query-string deep link included. */
  route: string;
  /** The palette's second line: a status, a period, a project's one-liner. */
  detail: string | null;
  /** Lowercased title, area and detail, so matching is one pass. */
  text: string;
};

export type SearchHit = Omit<SearchEntry, "text">;

function entry(input: {
  kind: SearchKind;
  id: string;
  title: string;
  area: string | null;
  route: string;
  detail: string | null;
}): SearchEntry {
  const title = input.title.trim();
  return {
    ...input,
    title,
    text: [title, input.area ?? "", input.detail ?? ""]
      .join(" ")
      .toLowerCase(),
  };
}

/** Where a doctrine document lives: Vision owns `what`, Dream the other three. */
function doctrineRoute(slug: string, kind: DocumentKind): string {
  return kind === "what"
    ? `/vision/${slug}/${kind}`
    : `/dream/${slug}/${kind}`;
}

/**
 * Read every searchable title in the vault.
 *
 * A source that cannot be read is skipped, not fatal: one unreadable notebook
 * must not empty the palette. The caller decides when to rebuild (opening the
 * palette is one build), so there is no cache to invalidate and no stale index
 * to explain.
 */
export async function buildSearchIndex(rootPath: string): Promise<SearchEntry[]> {
  const entries: SearchEntry[] = [];

  const domains = await listDomains(rootPath);
  const live = domains.ok
    ? domains.value.filter((record) => isLiveAreaMeta(record.meta))
    : [];
  const nameBySlug = new Map(domains.ok ? domains.value.map((d) => [d.slug, d.meta.name]) : []);
  const areaOf = (slug: string | null | undefined): string | null =>
    slug ? (nameBySlug.get(slug) ?? slug) : null;

  const [library, projects, goals, daily, ideal, pages, reviews, map] =
    await Promise.all([
      libraryList(rootPath),
      projectList(rootPath),
      loadGoals(rootPath),
      listDailyNotes(rootPath),
      listIdealStates(rootPath),
      listPages(rootPath),
      listReviewIndex(rootPath),
      loadMapState(rootPath),
    ]);

  if (library.ok) {
    for (const note of library.value.records) {
      entries.push(
        entry({
          kind: "note",
          id: note.id,
          title: note.title,
          area: areaOf(note.domainSlugs[0]),
          route: `/documents?note=${encodeURIComponent(note.id)}`,
          detail: note.domainSlugs.length > 1 ? `${note.domainSlugs.length} areas` : null,
        }),
      );
    }
  }

  for (const record of live) {
    for (const kind of DOCTRINE_ORDER) {
      const doc = await getDocument(rootPath, record.slug, kind);
      if (!doc.ok) continue;
      entries.push(
        entry({
          kind: "doctrine",
          id: `${record.slug}/${kind}`,
          title: doc.value.title || DOCUMENT_KIND_LABELS[kind],
          area: record.meta.name,
          route: doctrineRoute(record.slug, kind),
          detail: DOCUMENT_KIND_LABELS[kind],
        }),
      );
    }
  }

  if (pages.ok) {
    for (const row of pages.value) {
      entries.push(
        entry({
          kind: "page",
          id: `${row.domainSlug}/${row.page.id}`,
          title: row.page.title,
          area: areaOf(row.domainSlug),
          route: `/pages/${row.domainSlug}/${row.page.id}`,
          detail: null,
        }),
      );
    }
  }

  if (projects.ok) {
    for (const project of projects.value.records) {
      entries.push(
        entry({
          kind: "project",
          id: project.id,
          title: project.title,
          area: areaOf(project.domainSlug),
          route: `/projects/${project.id}`,
          detail: project.summary || null,
        }),
      );
    }
  }

  if (goals.ok) {
    for (const goal of goals.value) {
      entries.push(
        entry({
          kind: "goal",
          id: goal.id,
          title: goal.name,
          area: areaOf(goal.domainSlug),
          route: `/goals?goal=${encodeURIComponent(goal.id)}`,
          detail: goal.metric ?? goal.status,
        }),
      );
    }
  }

  if (map.ok) {
    for (const task of map.value.tasks) {
      entries.push(
        entry({
          kind: "task",
          id: task.id,
          title: task.title,
          area: null,
          route: `/act?task=${encodeURIComponent(task.id)}`,
          detail: task.column,
        }),
      );
    }
  }

  if (reviews.ok) {
    for (const review of reviews.value) {
      entries.push(
        entry({
          kind: "review",
          id: `${review.cadence}/${review.period}`,
          title: `${review.cadence} review · ${review.period}`,
          area: null,
          route: `/review/${review.cadence}?period=${encodeURIComponent(review.period)}`,
          detail:
            review.doneCount != null && review.pageCount != null
              ? `${review.doneCount}/${review.pageCount} pages done`
              : null,
        }),
      );
    }
  }

  if (daily.ok) {
    for (const note of daily.value) {
      entries.push(
        entry({
          kind: "daily-note",
          id: note.date,
          title: note.date,
          area: null,
          route: `/documents/daily-journal?date=${encodeURIComponent(note.date)}`,
          detail: null,
        }),
      );
    }
  }

  if (ideal.ok) {
    for (const doc of ideal.value) {
      entries.push(
        entry({
          kind: "ideal-state",
          id: doc.id,
          title: doc.title ?? "Ideal state",
          area: null,
          route: `/ideal-state?doc=${encodeURIComponent(doc.id)}`,
          detail: null,
        }),
      );
    }
  }

  return entries;
}

/**
 * Rank the index against what the operator typed.
 *
 * A title that starts with the query beats one that contains it, which beats a
 * match found in the area or the detail line. Every whitespace-separated term
 * must appear somewhere, so "fin invoice" finds the Finance invoice note and
 * not every Finance record.
 */
export function searchEntries(
  entries: readonly SearchEntry[],
  rawQuery: string,
  limit = 20,
): SearchHit[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const terms = query.split(/\s+/).filter(Boolean);
  const scored: { entry: SearchEntry; score: number }[] = [];

  for (const item of entries) {
    if (!terms.every((term) => item.text.includes(term))) continue;
    const title = item.title.toLowerCase();
    const score = title.startsWith(query) ? 0 : title.includes(query) ? 1 : 2;
    scored.push({ entry: item, score });
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.entry.title.localeCompare(b.entry.title) ||
      a.entry.kind.localeCompare(b.entry.kind),
  );

  return scored.slice(0, Math.max(1, limit)).map(({ entry: item }) => {
    const { text: _text, ...hit } = item;
    return hit;
  });
}
