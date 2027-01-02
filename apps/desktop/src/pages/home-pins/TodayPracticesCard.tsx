import { useCallback, useEffect, useState } from "react";
import {
  findPracticeDatabases,
  practiceColumn,
  practiceKindFor,
  todayLocalIso,
  todayPractices,
  type PracticeDatabaseEntry,
  type PracticeHabit,
  type PracticeLogRow,
  type TodayPractice,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { useLiveDataTopics } from "@/state/LiveDataProvider";
import { BuiltInBadge } from "@/components/home/BuiltInBadge";

/**
 * The Dashboard's practices card: the operator's active habits, one tick each,
 * drawn and written the way the Today & this week card's rows are.
 *
 * WHY THIS IS A BUILT-IN CARD AND NOT A SAVED VIEW (read this before trying it)
 *
 * The next session will look at this card and reach for `save_view`, because a
 * view already knows how to read the Daily practices database and draw its rows.
 * It cannot work, and the reason is the view contract, not a missing feature:
 *
 *  - A view card is a READ-ONLY PROJECTION. `ViewRunResult.rows` is
 *    `Array<[label: string, value: number]>` — a label and a number, nothing
 *    else — and a row object's `listRows` is `ViewListCell[][]`: cells only.
 *    Neither carries a row id, and a cell is not a handle on the row it came
 *    from.
 *  - A tick has to WRITE BACK to exactly one dated row: append one row today,
 *    delete that row's id on untick. Without a row id a view spec cannot even
 *    describe which row a box belongs to, let alone delete it, and a label is
 *    not identity — two practices can share a name.
 *  - `ViewBlock` is therefore deliberately left alone. Adding a tick field to it
 *    would give one shape two kinds of card — a projection and an editor — and
 *    every existing view would become something a spec could turn into a
 *    writer. The view contract stays closed; this card is built in.
 *
 * WHAT A TICK IS
 *
 * A tick APPENDS one row to the Daily practices log — `date` = today's local
 * day, `practice` = the habit's name, `kind` = a value the kind column already
 * offers (see `practiceKindFor`) — and an untick DELETES exactly the row the
 * card read for today. The log is the record, so a week of mornings is
 * countable afterwards; `last_done` on the habit row is refreshed alongside as a
 * convenience, and is never the evidence the card reads.
 *
 * ONE RULE, STATED ONCE: a tick is idempotent. Ticking twice on the same local
 * day yields exactly one dated row — the card writes only when the engine says
 * nothing is done today, and it ignores a second press while the first write is
 * in flight — and unticking removes only today's row, never yesterday's.
 *
 * WHY THE CARD FINDS ITS OWN TABLES
 *
 * The pin carries no table ids, and the ids are minted per vault (this vault's
 * Habits database is not the next one's). So the card asks the board's own area
 * for its databases — `api().dbList(areaSlug)` — and matches by COLUMN
 * SIGNATURE: a habit TEXT column plus a frequency SELECT column, and a practice
 * TEXT column plus a date DATE column. Nothing here hardcodes an id.
 *
 * A locked board draws no checkbox at all: the pin board's lock governs the
 * cards on it, for the operator as much as the companion, so `editable` is the
 * same flag `ViewCard` receives. A missing database, or a database with no
 * active habit, draws one soft line rather than an empty card.
 */

type ReadState =
  | { state: "loading" }
  | { state: "error"; error: string }
  | { state: "unavailable"; reason: string }
  | {
      state: "ready";
      rows: TodayPractice[];
      habits: PracticeDatabaseEntry;
      habitRows: Map<string, Record<string, unknown>>;
      lastDoneColumnId: string | null;
      log: PracticeDatabaseEntry;
      practiceColumnId: string;
      dateColumnId: string;
      kindOptions: string[] | undefined;
      kindColumnId: string | null;
    };

/** A cell read as text: a number prints as its digits, anything else is empty. */
function textCell(cells: Record<string, unknown>, columnId: string | undefined): string {
  if (!columnId) return "";
  const value = cells[columnId];
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/**
 * A checkbox cell as a bit.
 *
 * The engine stores a checkbox as `true`/`false`, but hand-edited or imported
 * data can carry the words instead, and "yes" is not less true for being a
 * string.
 */
function isChecked(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const word = value.trim().toLocaleLowerCase("en");
    return word === "true" || word === "yes" || word === "1";
  }
  return false;
}

/** `daily` → `Daily`: the row's meta reads as a word, not a select value. */
function sentenceCase(value: string): string {
  return value.length === 0 ? value : value[0]!.toLocaleUpperCase("en") + value.slice(1);
}

export function TodayPracticesCard({
  areaSlug,
  editable,
}: {
  /** The board's own area, or null on the Overview board which aggregates. */
  areaSlug: string | null;
  /** False on a locked dashboard: the card is a read-only list there. */
  editable: boolean;
}) {
  const { reloadGeneration } = useVault();
  const live = useLiveDataTopics(["db", "settings"]);
  const [read, setRead] = useState<ReadState>({ state: "loading" });
  const [generation, setGeneration] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Re-read the card's own two databases, and the local day with them. */
  const reload = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      // The day is read HERE, on every pass, rather than captured in state: the
      // live provider bumps when the clock crosses local midnight, and a card
      // that re-read the log at 00:01 against yesterday's `now` would still be
      // showing yesterday's ticks.
      const now = new Date();
      // A re-read keeps the rows already on screen: every write anywhere in the
      // vault bumps the live revision, and flashing "Loading…" on each would
      // make the card flicker while the operator is reading it.
      setRead((current) => (current.state === "ready" ? current : { state: "loading" }));
      try {
        const listed = await api().dbList(areaSlug);
        if (!alive) return;
        if (!listed.ok) {
          setRead({ state: "error", error: listed.error });
          return;
        }
        const found = findPracticeDatabases(listed.value);
        if (!found.habits || !found.log) {
          const missing = [
            found.habits ? null : "Habits",
            found.log ? null : "Daily practices",
          ].filter((name): name is string => name !== null);
          setRead({
            state: "unavailable",
            reason: `No ${missing.join(" or ")} database in this area.`,
          });
          return;
        }

        const [habitList, logList] = await Promise.all([
          api().dbListRows(found.habits.domainSlug, found.habits.database.id),
          api().dbListRows(found.log.domainSlug, found.log.database.id),
        ]);
        if (!alive) return;
        if (!habitList.ok) {
          setRead({ state: "error", error: habitList.error });
          return;
        }
        if (!logList.ok) {
          setRead({ state: "error", error: logList.error });
          return;
        }

        const habitColumns = found.habits.database.columns;
        const habitColumn = practiceColumn(found.habits.database, "habit");
        const frequencyColumn = practiceColumn(found.habits.database, "frequency");
        const targetColumn = practiceColumn(found.habits.database, "target");
        const unitColumn = practiceColumn(found.habits.database, "unit");
        const activeColumn = practiceColumn(found.habits.database, "active");
        const lastDoneColumn = practiceColumn(found.habits.database, "last_done");
        if (!habitColumn || !frequencyColumn) {
          // Discovery already proved both exist; this keeps the types honest if
          // the two lists ever disagree (a database changing under a read).
          setRead({
            state: "error",
            error: "The Habits database has no habit and frequency columns.",
          });
          return;
        }

        const habitRows = new Map<string, Record<string, unknown>>();
        const habits: PracticeHabit[] = habitList.value.map((row) => {
          habitRows.set(row.id, row.cells);
          const target = textCell(row.cells, targetColumn?.id);
          const unit = textCell(row.cells, unitColumn?.id);
          return {
            id: row.id,
            habit: textCell(row.cells, habitColumn.id),
            frequency: textCell(row.cells, frequencyColumn.id),
            target: [target, unit].filter((part) => part !== "").join(" "),
            active: activeColumn
              ? isChecked(row.cells[activeColumn.id])
              : // No active column at all: the definition is live. A database
                // with no way to pause a habit must not draw an empty card.
                true,
          };
        });

        const logPractice = practiceColumn(found.log.database, "practice");
        const logDate = practiceColumn(found.log.database, "date");
        if (!logPractice || !logDate) {
          setRead({
            state: "error",
            error: "The Daily practices database has no practice and date columns.",
          });
          return;
        }
        const logRows: PracticeLogRow[] = logList.value.map((row) => ({
          id: row.id,
          practice: textCell(row.cells, logPractice.id),
          date: textCell(row.cells, logDate.id),
        }));

        setError(null);
        setRead({
          state: "ready",
          rows: todayPractices(habits, logRows, now),
          habits: found.habits,
          habitRows,
          lastDoneColumnId: lastDoneColumn?.id ?? null,
          log: found.log,
          practiceColumnId: logPractice.id,
          dateColumnId: logDate.id,
          kindOptions: practiceColumn(found.log.database, "kind")?.options,
          kindColumnId: practiceColumn(found.log.database, "kind")?.id ?? null,
        });
      } catch (err) {
        if (!alive) return;
        setRead({
          state: "error",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return () => {
      alive = false;
    };
    // `live` and `reloadGeneration` are the card's liveness: a write anywhere in
    // the vault re-runs it, and the local day is re-read when the clock crosses
    // midnight (the live provider bumps for that too). No second refresh path.
  }, [areaSlug, generation, live, reloadGeneration]);

  /**
   * Refresh the habit's `last_done` as a convenience beside the log.
   *
   * The log is the record and this is a denormalised cache of "when did I last
   * do this", kept for the Habits table the operator reads. A refusal here is
   * not a failed tick — the dated row is already written or deleted — so it is
   * swallowed rather than painted over a card that did what was asked. A habit
   * row whose cells we no longer have is left alone for the same reason.
   */
  async function stampLastDone(
    ready: Extract<ReadState, { state: "ready" }>,
    habitId: string,
    date: string | null,
  ) {
    if (!ready.lastDoneColumnId) return;
    try {
      // Re-read the row before writing: a `dbUpsertRow` replaces the WHOLE cell
      // set, so writing the snapshot the card loaded would silently undo any
      // edit the operator made to the habit (on the Data page, in the database
      // view) since the card loaded. A row that is gone stays gone rather than
      // being re-created by an id-only upsert.
      const fresh = await api().dbGetRow(
        ready.habits.domainSlug,
        ready.habits.database.id,
        habitId,
      );
      if (!fresh.ok) return;
      const next = { ...fresh.value.cells };
      if (date === null) {
        delete next[ready.lastDoneColumnId];
      } else {
        next[ready.lastDoneColumnId] = date;
      }
      await api().dbUpsertRow(ready.habits.domainSlug, ready.habits.database.id, {
        id: habitId,
        cells: next,
      });
    } catch {
      // See above: the log is the record; this is a convenience.
    }
  }

  /**
   * Tick or untick one habit.
   *
   * A press while a write is in flight is IGNORED, not queued: two presses on
   * one row would otherwise race a write and a delete against each other and
   * leave the log disagreeing with the box. The checkbox carries the same guard
   * as `disabled`, so the pointer cannot even reach the second press.
   */
  async function toggle(row: TodayPractice) {
    if (busyId !== null) return;
    if (read.state !== "ready") return;
    const ready = read;
    setBusyId(row.habitId);
    setError(null);
    const today = todayLocalIso(new Date());
    try {
      if (row.doneToday) {
        if (!row.practiceRowId) {
          // The engine only says `doneToday` with a row id, so this is the
          // contract being violated rather than a state of the vault.
          setError("This practice's row could not be found, so it was not changed.");
          return;
        }
        const result = await api().dbDeleteRow(
          ready.log.domainSlug,
          ready.log.database.id,
          row.practiceRowId,
        );
        if (!result.ok) {
          setError(result.error);
          return;
        }
        // The convenience date falls back to the newest earlier row for this
        // habit, or clears when nothing is left to point at. When that read
        // fails, `undefined` means "unknown": leave the date alone rather than
        // rolling it back to a guess.
        const earlier = await latestPracticeDate(ready, row.habit, today);
        if (earlier !== undefined) await stampLastDone(ready, row.habitId, earlier);
      } else {
        const cells: Record<string, unknown> = {
          [ready.practiceColumnId]: row.habit,
          [ready.dateColumnId]: today,
        };
        const kind = practiceKindFor(row.habit, ready.kindOptions);
        if (kind !== undefined && ready.kindColumnId) {
          cells[ready.kindColumnId] = kind;
        }
        const result = await api().dbUpsertRow(
          ready.log.domainSlug,
          ready.log.database.id,
          { cells },
        );
        if (!result.ok) {
          setError(result.error);
          return;
        }
        await stampLastDone(ready, row.habitId, today);
      }
      // Re-read from the database rather than flipping local state: what the box
      // shows has to be what a row says, and this is the same read the first
      // paint used. A vault write also bumps the board's live revision, which
      // re-runs every other card — this card invents no refresh path of its own.
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record this practice.");
    } finally {
      setBusyId(null);
    }
  }

  /**
   * The newest Daily practices date before today for one habit, or null.
   *
   * Read from the database at untick time rather than from the rows this card
   * loaded on mount: the operator may have logged the practice in the database
   * while this board stood open, and `last_done` must not be rolled back to a
   * date older than the log says.
   */
  async function latestPracticeDate(
    ready: Extract<ReadState, { state: "ready" }>,
    habit: string,
    today: string,
  ): Promise<string | null | undefined> {
    try {
      const rows = await api().dbListRows(ready.log.domainSlug, ready.log.database.id);
      if (!rows.ok) return undefined;
      let latest: string | null = null;
      const key = habit.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
      for (const row of rows.value) {
        const practice = textCell(row.cells, ready.practiceColumnId)
          .replace(/\s+/g, " ")
          .toLocaleLowerCase("en");
        const date = textCell(row.cells, ready.dateColumnId);
        if (practice !== key) continue;
        if (date === "" || date >= today) continue;
        if (latest === null || date > latest) latest = date;
      }
      return latest;
    } catch {
      return undefined;
    }
  }

  const rows = read.state === "ready" ? read.rows : [];

  return (
    <section className="home-card home-practices-card" data-testid="today-practices-card">
      <h2 className="home-card__title">
        Today&rsquo;s practices
        <BuiltInBadge />
      </h2>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {read.state === "loading" ? (
        <p className="muted home-card__empty">Loading practices…</p>
      ) : read.state === "error" ? (
        // A failed read is one line with its reason, not a thrown exception and
        // not an empty card: the heading still says what could not be read.
        <p className="form-error" role="alert">
          {read.error}
        </p>
      ) : read.state === "unavailable" ? (
        // One soft line, never an empty card with a heading and nothing under
        // it: "there is nothing here" is information the operator can act on.
        <p className="muted home-card__empty" data-testid="today-practices-empty">
          {read.reason}
        </p>
      ) : rows.length === 0 ? (
        <p className="muted home-card__empty" data-testid="today-practices-empty">
          No active habits today.
        </p>
      ) : (
        <ul className="home-task-list home-practices-list">
          {rows.map((row) => {
            const busy = busyId === row.habitId;
            const meta = [sentenceCase(row.frequency), row.target]
              .filter((part) => part !== "")
              .join(" · ");
            return (
              <li
                key={row.habitId}
                className="home-task-row home-practice-row"
                data-testid={`practice-row-${row.habitId}`}
                data-habit-id={row.habitId}
                data-done={row.doneToday ? "true" : "false"}
              >
                {/* The tick is the shipped task-row control, not a second kind
                    of checkbox: same class, same busy guard, same words. A
                    locked board draws none at all — the card is a list there. */}
                {editable ? (
                  <input
                    type="checkbox"
                    className="home-task-row__check"
                    checked={row.doneToday}
                    disabled={busyId !== null}
                    onChange={() => void toggle(row)}
                    aria-label={`Mark "${row.habit}" done`}
                    data-testid={`practice-done-${row.habitId}`}
                    title="Mark done"
                  />
                ) : null}
                <span className="home-task-row__title home-practice-row__name">
                  {row.habit}
                </span>
                {meta ? (
                  <span className="home-practice-row__meta">{meta}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
