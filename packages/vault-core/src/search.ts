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
import { listDatabases, listRows } from "./domain-databases.ts";
import { isLiveAreaMeta } from "./domain-lens.ts";
import { listDomains } from "./domains.ts";
import { loadGoals } from "./goals.ts";
import { listIdealStates } from "./ideal-state.ts";
import { libraryList } from "./library-documents.ts";
import { loadMapState } from "./map/persist.ts";
import { listPages } from "./pages.ts";
import { projectList } from "./projects.ts";
import { listReviewIndex } from "./reviews.ts";
import type { SearchEntry, SearchHit, SearchKind } from "./search-types.ts";
import {
  DOCUMENT_KIND_LABELS,
  DOCTRINE_ORDER,
  type DocumentKind,
} from "./types.ts";

export * from "./search-types.ts";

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

/** The rows of one database that are worth indexing in a palette. */
const ROW_LIMIT_PER_DATABASE = 100;

/**
 * A row's name in the palette.
 *
 * A table has no title column, so the first text cell with a value is the row's
 * face — a transaction's payee, a project's name, a habit's label. A row whose
 * text cells are all empty still appears, named by its id, so a jump target is
 * never silently dropped.
 */
function rowTitle(
  cells: Record<string, unknown>,
  columns: { id: string; type: string }[],
): string {
  for (const column of columns) {
    if (column.type !== "text") continue;
    const value = cells[column.id];
    if (typeof value === "string" && value.trim()) {
      return value.trim().slice(0, 120);
    }
  }
  return "";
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
  // A locked or archived area is invisible to every read and list. The page,
  // note, doctrine and database sources filter liveness themselves; the
  // project, goal and map-task sources do not, so filter them here. A record
  // with no area is vault-level and stays visible.
  const liveSlugs = new Set(live.map((record) => record.slug));
  const areaVisible = (slug: string | null | undefined): boolean =>
    slug == null || liveSlugs.has(slug);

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
      if (!areaVisible(project.domainSlug)) continue;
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
      if (!areaVisible(goal.domainSlug)) continue;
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
      if (!areaVisible(task.links.domainSlug)) continue;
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

  const databases = await listDatabases(rootPath);
  if (databases.ok) {
    for (const { domainSlug, database } of databases.value) {
      const area = areaOf(domainSlug);
      entries.push(
        entry({
          kind: "database",
          id: `${domainSlug}/${database.id}`,
          title: database.name,
          area,
          route: `/data/${domainSlug}/${database.id}`,
          detail: area,
        }),
      );
      const rows = await listRows(rootPath, domainSlug, database.id, {
        limit: ROW_LIMIT_PER_DATABASE,
      });
      if (!rows.ok) continue;
      for (const row of rows.value) {
        const title = rowTitle(row.cells, database.columns);
        if (!title) continue;
        entries.push(
          entry({
            kind: "database-row",
            id: `${domainSlug}/${database.id}/${row.id}`,
            title,
            area,
            route: `/data/${domainSlug}/${database.id}?row=${encodeURIComponent(row.id)}`,
            detail: database.name,
          }),
        );
      }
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
