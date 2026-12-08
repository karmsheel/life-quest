/**
 * The palette's shared vocabulary.
 *
 * Types and labels only, no file reads: the renderer imports this through the
 * browser-safe barrel to name a result's kind, while the engine's reader (and
 * the main process) use the same list to build and to label it.
 */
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
  "database",
  "database-row",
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
  database: "Database",
  "database-row": "Database row",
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

