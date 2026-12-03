import { todayLocalIso } from "./calendar-date.ts";

/**
 * What the Dashboard's practices card draws, and why it is derived.
 *
 * Two operator-owned databases meet on this card:
 *
 *  1. **Habits** — the definitions: a name, a frequency, a target and its unit,
 *     an `active` flag, and a `last_done` date kept as a convenience. A habit is
 *     a standing intention, not a record of work: it is drawn every day while it
 *     is active, whatever its frequency says, because the card's question is
 *     "what am I practising today?" and the frequency only orders the answer.
 *  2. **Daily practices** — the log: one dated row per practice actually done,
 *     with its kind, minutes and how the back felt. A tick on the card APPENDS
 *     one row, dated today; an untick deletes exactly that row. The log is the
 *     record, which is why a week of mornings is countable afterwards.
 *
 * The rule this module exists for, in prose, because a derived list that is only
 * implied by its code is how the next session contradicts this one:
 *
 *  - **Active only.** A habit with `active` false is a paused intention: it
 *    keeps its history and builds no row. Nothing else is filtered here; a habit
 *    with no name has nothing to tick or match, so it is skipped too.
 *  - **A row counts on its own date and not before.** A Daily practices row is
 *    dated, and that date IS its schedule: a row dated today marks today's box,
 *    a row dated yesterday is history, and a row dated tomorrow — written ahead,
 *    or by another copy of the app — is not evidence of anything yet. It
 *    surfaces on its own day, never a day early. This is the same refusal
 *    `dueRecurringItems()` makes for a record dated later: today's card must not
 *    be ticked by work that belongs to another day.
 *  - **One tick per habit per day.** The log can hold two rows for the same
 *    habit and date (an import, a second window, an operator's own hand editing
 *    the database). They are one tick: `doneToday` is true once, and
 *    `practiceRowId` names ONE of them — the lowest id on today's date; untick
 *    removes that row. Ticking twice on the same local day therefore produces
 *    exactly one dated row, and unticking removes only today's.
 *  - **Order is attention order.** Daily first, then weekly, then everything
 *    else; within a group by habit name, then by definition id, so two rows on
 *    one day cannot swap places between renders. The frequency words are the
 *    select's own — `daily` and `weekly` here mean exactly those values, and a
 *    frequency this model does not know sorts alphabetically after them rather
 *    than being hidden: a habit is drawn because it is active, not because the
 *    engine recognises its cadence.
 *
 * Nothing here materialises anything. A ticked box exists because a row's date
 * is today, which is why opening the app twice cannot tick anything twice.
 *
 * The module also owns the two data-shape questions the card would otherwise
 * guess at: how a database is recognised from its columns (never from its id —
 * ids differ per vault), and which `kind` a new log row may carry. Both are pure
 * so the engine test can hold them without a vault.
 *
 * This module is browser-safe (the renderer imports it through
 * `@lifequest/vault-core/pure`), so it may not touch `node:fs`.
 */

/** One habit definition, as the Habits database stores it. */
export type PracticeHabit = {
  /** The Habits row id — the card's React key and the row a write must edit. */
  id: string;
  habit: string;
  /** The select's own word: `daily`, `weekly`, … */
  frequency: string;
  /**
   * The target as the card prints it, already joined with its unit by the
   * caller ("5 days", "20 min"). The engine does not parse or compare it.
   */
  target: string;
  active: boolean;
};

/** One dated row of the Daily practices log. */
export type PracticeLogRow = {
  id: string;
  practice: string;
  /** `YYYY-MM-DD` local calendar day. */
  date: string;
};

/** One line of the card. */
export type TodayPractice = {
  /** The Habits row id. */
  habitId: string;
  habit: string;
  frequency: string;
  target: string;
  /** Whether a log row dated TODAY carries this habit's name. */
  doneToday: boolean;
  /**
   * The id of the log row that proves `doneToday` — what an untick deletes.
   * Absent when nothing is done today.
   */
  practiceRowId?: string;
};

/**
 * The comparison key for a habit name and a log row's practice.
 *
 * Hand-edited data is not tidy: a trailing space, a doubled space, a different
 * case. Those are the same practice to the operator, and a tick that fails to
 * recognise its own row would append a second one, so the match folds all three.
 */
function practiceKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

/** The sort rank a frequency owns: daily, then weekly, then the rest. */
function frequencyRank(frequency: string): number {
  const value = frequency.trim().toLocaleLowerCase("en");
  if (value === "daily") return 0;
  if (value === "weekly") return 1;
  return 2;
}

/**
 * The card's rows: one per active habit, in attention order.
 *
 * `now` is the operator's clock — the day is the LOCAL calendar day, not the
 * UTC day `toISOString()` would name. A row is in the list because it is active
 * today, never because anything was created for it.
 */
export function todayPractices(
  habits: readonly PracticeHabit[],
  practiceRows: readonly PracticeLogRow[],
  now: Date = new Date(),
): TodayPractice[] {
  const today = todayLocalIso(now);

  /**
   * Today's proof, one per habit name.
   *
   * Built once rather than scanned per habit. The FIRST row on today's date
   * wins, ordered by id so two renders of the same log pick the same row: the
   * untick must delete a row the tick is looking at, not a row that happened to
   * come back first from the database. Rows on any other date are ignored, so a
   * row dated tomorrow cannot tick today's box.
   */
  const doneToday = new Map<string, string>();
  for (const row of practiceRows) {
    if (row.date !== today) continue;
    const key = practiceKey(row.practice);
    if (key === "") continue;
    const current = doneToday.get(key);
    if (current === undefined || row.id < current) doneToday.set(key, row.id);
  }

  const rows: TodayPractice[] = [];
  for (const habit of habits) {
    if (!habit.active) continue;
    const key = practiceKey(habit.habit);
    // A nameless definition cannot be drawn or matched, so it builds no row.
    if (key === "") continue;
    const rowId = doneToday.get(key);
    rows.push({
      habitId: habit.id,
      habit: habit.habit.trim(),
      frequency: habit.frequency.trim(),
      target: habit.target.trim(),
      doneToday: rowId !== undefined,
      ...(rowId === undefined ? {} : { practiceRowId: rowId }),
    });
  }

  return rows.sort((a, b) => {
    const byRank = frequencyRank(a.frequency) - frequencyRank(b.frequency);
    if (byRank !== 0) return byRank;
    const byName = a.habit.localeCompare(b.habit, "en", { sensitivity: "base" });
    if (byName !== 0) return byName;
    return a.habitId.localeCompare(b.habitId);
  });
}

/** A column, structurally — enough to recognise and address it. */
export type PracticeColumnShape = {
  id: string;
  name: string;
  type: string;
  /** A select column's own values: the only ones a write may carry. */
  options?: string[];
};

/** A database, structurally: what discovery reads and a write addresses. */
export type PracticeDatabaseShape = {
  id: string;
  name: string;
  columns: PracticeColumnShape[];
};

/** A database with the domain that owns it, as `dbList` returns it. */
export type PracticeDatabaseEntry = {
  domainSlug: string;
  database: PracticeDatabaseShape;
};

/**
 * A column by its NAME, not its id.
 *
 * Ids are minted per vault, so a card that hardcoded this vault's column ids
 * would silently read nothing in the next one. Names are the operator's own and
 * survive: the comparison folds case and punctuation, so `last_done`,
 * `Last done` and `LAST  DONE` are the same column.
 */
export function practiceColumn(
  database: PracticeDatabaseShape,
  name: string,
): PracticeColumnShape | undefined {
  const wanted = name.toLocaleLowerCase("en").replace(/[^a-z0-9]+/g, "");
  return database.columns.find(
    (column) =>
      column.name.toLocaleLowerCase("en").replace(/[^a-z0-9]+/g, "") === wanted,
  );
}

/**
 * Whether a database is the Habits DEFINITIONS table.
 *
 * The signature is a habit TEXT column and a frequency SELECT column. Names and
 * types only — never the database id, never its display name.
 */
export function isHabitsDatabase(database: PracticeDatabaseShape): boolean {
  const habit = practiceColumn(database, "habit");
  const frequency = practiceColumn(database, "frequency");
  return habit?.type === "text" && frequency?.type === "select";
}

/**
 * Whether a database is the Daily practices LOG.
 *
 * The signature is a practice TEXT column and a date DATE column.
 */
export function isPracticeLogDatabase(database: PracticeDatabaseShape): boolean {
  const practice = practiceColumn(database, "practice");
  const date = practiceColumn(database, "date");
  return practice?.type === "text" && date?.type === "date";
}

/**
 * The two databases the card needs, found among one board's databases.
 *
 * Both halves are null-or-an-entry rather than one nullable pair, so the card
 * can say WHICH half is missing instead of drawing an empty card. A domain the
 * operator has not built the databases in resolves to two nulls and one soft
 * line, not an error.
 *
 * More than one database can match a signature — two areas may both keep a
 * practice log — so a preferred display name ("Habits" / "Daily practices")
 * wins, then the first by name and id. The choice is deterministic, which is
 * what stops a write and the read that follows it from picking different
 * databases on the same board.
 */
export function findPracticeDatabases(
  entries: readonly PracticeDatabaseEntry[],
): { habits: PracticeDatabaseEntry | null; log: PracticeDatabaseEntry | null } {
  const pick = (
    matches: PracticeDatabaseEntry[],
    preferredName: string,
  ): PracticeDatabaseEntry | null => {
    if (matches.length === 0) return null;
    const named = matches.filter(
      (entry) =>
        entry.database.name.trim().toLocaleLowerCase("en") ===
        preferredName.toLocaleLowerCase("en"),
    );
    const pool = named.length > 0 ? named : matches;
    return [...pool].sort(
      (a, b) =>
        a.database.name.localeCompare(b.database.name, "en", { sensitivity: "base" }) ||
        a.database.id.localeCompare(b.database.id),
    )[0]!;
  };
  return {
    habits: pick(entries.filter((entry) => isHabitsDatabase(entry.database)), "Habits"),
    log: pick(
      entries.filter((entry) => isPracticeLogDatabase(entry.database)),
      "Daily practices",
    ),
  };
}

/**
 * The `kind` a new log row may carry, from the column's own options.
 *
 * A select cell must be one of the column's values (the engine refuses anything
 * else), so the card may only ever write a value the operator's database already
 * offers. The mapping is the operator's own vocabulary: the longest option that
 * appears as a whole word in the habit's name wins — a "Walk the dog" habit logs
 * kind `walk`, a "Stretch before bed" habit logs `stretching` — and anything
 * unmapped falls back to the column's own `other`. With no `other` option the
 * cell is left empty rather than invented.
 */
export function practiceKindFor(
  habit: string,
  kindOptions: readonly string[] | undefined,
): string | undefined {
  const options = kindOptions ?? [];
  const name = ` ${habit.toLocaleLowerCase("en").replace(/[^a-z0-9]+/g, " ")} `;
  let best: string | undefined;
  for (const option of options) {
    const word = option.trim().toLocaleLowerCase("en");
    if (!word) continue;
    if (!name.includes(` ${word} `)) continue;
    if (best === undefined || option.length > best.length) best = option;
  }
  if (best !== undefined) return best;
  return options.find(
    (option) => option.trim().toLocaleLowerCase("en") === "other",
  );
}
