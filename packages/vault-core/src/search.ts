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
import { liveAreaSlugs } from "./area-fence.ts";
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
import {
  getCacheMeta,
  openVaultCache,
  resetVaultCache,
  setCacheMeta,
} from "./vault-cache.ts";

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
  const nameBySlug = new Map(domains.ok ? domains.value.map((d) => [d.slug, d.meta.name]) : []);
  const areaOf = (slug: string | null | undefined): string | null =>
    slug ? (nameBySlug.get(slug) ?? slug) : null;
  // A locked or archived area is invisible to every read and list. The page,
  // note, doctrine and database sources filter liveness themselves; the
  // project, goal and map-task sources do not, so filter them here. A record
  // with no area is vault-level and stays visible.
  const liveSlugs = await liveAreaSlugs(rootPath);
  const liveRecords = domains.ok
    ? domains.value.filter((record) => liveSlugs.has(record.slug))
    : [];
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
      // `libraryList` keeps a note visible while ANY of its areas is live; the
      // palette's label and area count must describe only those live areas, or
      // a note shared with a live area would name the locked one beside it.
      const liveNoteSlugs = note.domainSlugs.filter((slug) => liveSlugs.has(slug));
      entries.push(
        entry({
          kind: "note",
          id: note.id,
          title: note.title,
          area: areaOf(liveNoteSlugs[0]),
          route: `/documents?note=${encodeURIComponent(note.id)}`,
          detail: liveNoteSlugs.length > 1 ? `${liveNoteSlugs.length} areas` : null,
        }),
      );
    }
  }

  // Doctrine documents are independent file reads; run them concurrently
  // instead of one await per area per kind.
  const doctrineDocs = await Promise.all(
    liveRecords.flatMap((record) =>
      DOCTRINE_ORDER.map(async (kind) => ({
        record,
        kind,
        doc: await getDocument(rootPath, record.slug, kind),
      })),
    ),
  );
  for (const { record, kind, doc } of doctrineDocs) {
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
    // Each database's rows are an independent SQLite read; run them together
    // rather than one await per book.
    const databaseEntries = await Promise.all(
      databases.value.map(async ({ domainSlug, database }) => {
        const out: SearchEntry[] = [];
        const area = areaOf(domainSlug);
        out.push(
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
        if (!rows.ok) return out;
        for (const row of rows.value) {
          const title = rowTitle(row.cells, database.columns);
          if (!title) continue;
          out.push(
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
        return out;
      }),
    );
    for (const group of databaseEntries) entries.push(...group);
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

const SEARCH_FTS_TERM = /^[\p{L}\p{N}]+$/u;

function searchEntryKey(entryItem: SearchEntry): string {
  return `${entryItem.kind}\u0000${entryItem.id}`;
}

/**
 * Every suffix of every word in the entry text, so an FTS5 prefix query for
 * any substring matches: `voice*` hits `voice` inside `invoice`. The palette's
 * contract is substring matching (`text.includes(term)`), and `unicode61` only
 * indexes whole tokens, so suffixes are what keeps the FTS path equivalent.
 */
function searchSuffixTokens(text: string): string {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    const capped = token.length > 128 ? token.slice(0, 128) : token;
    for (let i = 0; i < capped.length; i += 1) {
      const suffix = capped.slice(i);
      if (seen.has(suffix)) continue;
      seen.add(suffix);
      out.push(suffix);
    }
  }
  return out.join(" ");
}

function replaceSearchIndex(
  db: import("node:sqlite").DatabaseSync,
  entries: readonly SearchEntry[],
): void {
  db.exec("BEGIN;");
  try {
    db.exec("DELETE FROM search_entries; DELETE FROM search_fts;");
    const insertEntry = db.prepare(
      "INSERT INTO search_entries(key, kind, id, title, area, route, detail, text) " +
        "VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const insertFts = db.prepare(
      "INSERT INTO search_fts(key, kind, id, title, area, detail, route) VALUES(?, ?, ?, ?, ?, ?, ?)",
    );
    const seen = new Set<string>();
    for (const item of entries) {
      const baseKey = searchEntryKey(item);
      let key = baseKey;
      let suffix = 1;
      while (seen.has(key)) {
        key = `${baseKey}#${suffix}`;
        suffix += 1;
      }
      seen.add(key);
      insertEntry.run(
        key,
        item.kind,
        item.id,
        item.title,
        item.area,
        item.route,
        item.detail,
        item.text,
      );
      const suffixTokens = searchSuffixTokens(item.text);
      insertFts.run(
        key,
        item.kind,
        item.id,
        item.title,
        item.area ?? "",
        [item.detail ?? "", suffixTokens].join(" ").trim(),
        item.route,
      );
    }
    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    throw e;
  }
}

type SearchIndexRow = {
  kind: SearchKind;
  id: string;
  title: string;
  area: string | null;
  route: string;
  detail: string | null;
};

function rankSearchRows(
  rows: readonly SearchIndexRow[],
  query: string,
  limit: number,
): SearchHit[] {
  const scored: { entry: SearchHit; score: number }[] = [];
  for (const row of rows) {
    const title = row.title.toLowerCase();
    const score = title.startsWith(query) ? 0 : title.includes(query) ? 1 : 2;
    scored.push({
      entry: {
        kind: row.kind,
        id: row.id,
        title: row.title,
        area: row.area,
        route: row.route,
        detail: row.detail,
      },
      score,
    });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.entry.title.localeCompare(b.entry.title) ||
      a.entry.kind.localeCompare(b.entry.kind),
  );
  return scored.slice(0, Math.max(1, limit)).map(({ entry }) => entry);
}

function querySearchIndex(
  db: import("node:sqlite").DatabaseSync,
  query: string,
  limit: number,
): SearchHit[] {
  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const tokenTerms = terms.every((term) => SEARCH_FTS_TERM.test(term));
  let rows: SearchIndexRow[];
  if (tokenTerms) {
    const match = terms
      .map((term) => `"${term.replace(/"/g, '""')}"*`)
      .join(" AND ");
    rows = db
      .prepare(
        "SELECT e.kind AS kind, e.id AS id, e.title AS title, e.area AS area, " +
          "e.detail AS detail, e.route AS route " +
          "FROM search_fts f JOIN search_entries e ON e.key = f.key " +
          "WHERE search_fts MATCH ? ORDER BY f.rowid ASC",
      )
      .all(match) as SearchIndexRow[];
  } else {
    const where = terms.map(() => "instr(text, ?) > 0").join(" AND ");
    rows = db
      .prepare(
        `SELECT kind, id, title, area, detail, route FROM search_entries WHERE ${where} ORDER BY rowid ASC`,
      )
      .all(...terms) as SearchIndexRow[];
  }
  return rankSearchRows(rows, query, limit);
}

/**
 * Search the vault through the derived `search_entries` / `search_fts` tables.
 *
 * The first call (or `refresh: true`, or after `invalidateVaultCacheSearch`,
 * or when the live-area set changed) rebuilds the index from the vault files
 * in one transaction; later calls query SQLite directly with the same
 * substring/AND ranking semantics as `searchEntries`. Any cache failure falls
 * back to a fresh in-memory build, so search never fails because the cache is
 * missing or corrupt.
 *
 * The live-area stamp is what keeps a lock or archive honest on disk: the
 * palette's cache is the one derived read whose rows depend on which areas may
 * be shown, so a lock made outside the app must not leave its rows answering
 * queries until some unrelated write marks the index dirty.
 */
const SEARCH_LIVE_AREAS_META_KEY = "search_live_areas";

export async function searchVaultCached(
  rootPath: string,
  query: string,
  options?: { refresh?: boolean; limit?: number },
): Promise<SearchHit[]> {
  const limit = options?.limit ?? 20;
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];

  let db: import("node:sqlite").DatabaseSync | null = null;
  try {
    db = await openVaultCache(rootPath);
  } catch {
    await resetVaultCache(rootPath);
    db = null;
  }

  if (db) {
    let populated = false;
    try {
      const row = db
        .prepare("SELECT COUNT(*) AS n FROM search_entries")
        .get() as { n?: number } | undefined;
      populated = (row?.n ?? 0) > 0;
    } catch {
      populated = false;
    }
    // `liveAreaSlugs` re-stats every `domain.json` (cached for 2s), so a lock
    // written by sync or another checkout is seen on the next query.
    let liveStamp = "";
    try {
      liveStamp = [...(await liveAreaSlugs(rootPath))].sort().join("\n");
    } catch {
      liveStamp = "";
    }
    const liveChanged = getCacheMeta(db, SEARCH_LIVE_AREAS_META_KEY) !== liveStamp;
    if (options?.refresh || !populated || liveChanged) {
      let entries: SearchEntry[] = [];
      try {
        entries = await buildSearchIndex(rootPath);
      } catch {
        entries = [];
      }
      // Replace even when the build found nothing: returning early would leave
      // the previous rows (possibly a now-locked area's) answering later
      // queries from the cache.
      try {
        replaceSearchIndex(db, entries);
        setCacheMeta(db, SEARCH_LIVE_AREAS_META_KEY, liveStamp);
      } catch {
        await resetVaultCache(rootPath);
        return searchEntries(entries, query, limit);
      }
    }
    try {
      return querySearchIndex(db, trimmed, limit);
    } catch {
      await resetVaultCache(rootPath);
    }
  }

  return searchEntries(await buildSearchIndex(rootPath), query, limit);
}
