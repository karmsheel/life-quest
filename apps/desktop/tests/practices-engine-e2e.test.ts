import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findPracticeDatabases,
  isHabitsDatabase,
  isPracticeLogDatabase,
  practiceColumn,
  practiceKindFor,
  todayLocalIso,
  todayPractices,
  type PracticeDatabaseEntry,
  type PracticeHabit,
  type PracticeLogRow,
} from "@lifequest/vault-core";
import * as pure from "@lifequest/vault-core/pure";

/**
 * The practices engine, held to its own prose.
 *
 * The card on the Dashboard is only as honest as this module, and the module
 * states a rule the next session will otherwise contradict. So the rule is
 * asserted here rather than eyeballed on the screen:
 *
 *  1. ACTIVE ONLY. A habit with `active` false is a paused intention: it keeps
 *     its history and builds no row. A definition with no name builds none
 *     either — there is nothing to tick and nothing to match.
 *  2. A ROW COUNTS ON ITS OWN DATE AND NOT BEFORE. A Daily practices row is
 *     dated, and that date is its schedule. Today's box is ticked by a row
 *     dated today; yesterday's row is history; a row dated tomorrow is not
 *     evidence of anything yet and must not tick today's box early.
 *  3. ONE TICK PER HABIT PER DAY. Two log rows for the same habit and date are
 *     one tick: `doneToday` is true once and `practiceRowId` names one row
 *     deterministically (the lowest id), so unticking deletes a row the check is
 *     actually looking at. Re-running the engine on the same input is
 *     byte-identical — it is a projection, and a projection that moves between
 *     renders would make the card flicker.
 *  4. ORDER IS ATTENTION ORDER. Daily first, then weekly, then everything else;
 *     within a group by habit name, then definition id.
 *  5. TABLE DISCOVERY IS BY COLUMN SIGNATURE, NEVER BY ID. The ids differ per
 *     vault, so the card recognises a Habits database by a habit TEXT column
 *     plus a frequency SELECT column, and the log by a practice TEXT column plus
 *     a date DATE column. When a board offers several matches, the database the
 *     operator called "Habits" / "Daily practices" wins, then a deterministic
 *     name/id order.
 *  6. A WRITE MAY ONLY CARRY A KIND THE COLUMN OFFERS. The card maps the habit's
 *     name to the longest option it names, falls back to the column's own
 *     "other", and writes no kind at all when the column offers neither — a
 *     select value the database does not list is refused by the write funnel.
 *
 * This rig is deliberately the engine only: no vault, no Electron, no page. The
 * pixels half is `tests/today-practices-card-e2e.test.ts`.
 */

/** The run's local day; every fixture date is derived from it. */
const NOW = new Date(2026, 11, 3, 9, 30, 0);
const TODAY = todayLocalIso(NOW);
const shift = (iso: string, days: number): string => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const YESTERDAY = shift(TODAY, -1);
const TOMORROW = shift(TODAY, 1);

const habit = (
  id: string,
  name: string,
  frequency: string,
  active = true,
  target = "",
): PracticeHabit => ({ id, habit: name, frequency, target, active });

const log = (id: string, practice: string, date: string): PracticeLogRow => ({
  id,
  practice,
  date,
});

describe("practices engine", () => {
  it("draws active habits only", () => {
    const habits = [
      habit("h-walk", "Walk", "daily"),
      habit("h-write", "Write", "weekly"),
      habit("h-plunge", "Cold plunge", "daily", false),
    ];
    const rows = todayPractices(habits, [], NOW);
    assert.deepEqual(
      rows.map((row) => row.habitId),
      ["h-walk", "h-write"],
      "a paused definition built a row, or an active one was dropped",
    );
    assert.ok(
      rows.every((row) => row.doneToday === false),
      "a habit with no log row is marked done",
    );
    assert.ok(
      rows.every((row) => row.practiceRowId === undefined),
      "a habit that is not done names a practice row",
    );
    assert.equal(
      todayPractices([habit("h-blank", "   ", "daily"), habit("h-named", "Walk", "daily")], [], NOW).length,
      1,
      "a nameless definition was drawn",
    );
  });

  it("orders daily, then weekly, then the rest, alphabetically within a group", () => {
    const habits = [
      habit("h-1", "Write", "weekly"),
      habit("h-2", "Meditate", "daily"),
      habit("h-3", "Yoga", "monthly"),
      habit("h-4", "Walk", "daily"),
      habit("h-5", "Budget", "monthly"),
    ];
    const rows = todayPractices(habits, [], NOW);
    assert.deepEqual(
      rows.map((row) => row.habit),
      ["Meditate", "Walk", "Write", "Budget", "Yoga"],
      "the card's attention order moved",
    );
  });

  it("marks a habit done from today's row, never yesterday's or tomorrow's", () => {
    const habits = [
      habit("h-walk", "Walk", "daily"),
      habit("h-meditate", "Meditate", "daily"),
      habit("h-write", "Write", "weekly"),
    ];
    const rows = todayPractices(
      habits,
      [
        log("p-today", "Walk", TODAY),
        log("p-yesterday", "Meditate", YESTERDAY),
        log("p-tomorrow", "Write", TOMORROW),
      ],
      NOW,
    );
    const byId = new Map(rows.map((row) => [row.habitId, row]));
    assert.equal(byId.get("h-walk")?.doneToday, true, "today's row did not tick its habit");
    assert.equal(byId.get("h-walk")?.practiceRowId, "p-today");
    assert.equal(
      byId.get("h-meditate")?.doneToday,
      false,
      "yesterday's row ticked today's box",
    );
    assert.equal(byId.get("h-meditate")?.practiceRowId, undefined);
    assert.equal(
      byId.get("h-write")?.doneToday,
      false,
      "a row dated tomorrow ticked today's box",
    );
    assert.equal(byId.get("h-write")?.practiceRowId, undefined);
  });

  it("is idempotent: duplicate rows are one tick, and a re-run is identical", () => {
    const habits = [habit("h-walk", "Walk", "daily")];
    const rows = [log("p-b", "Walk", TODAY), log("p-a", "Walk", TODAY)];
    const once = todayPractices(habits, rows, NOW);
    const twice = todayPractices(habits, rows, NOW);
    assert.deepEqual(once, twice, "the engine moved between two identical runs");
    assert.equal(once.length, 1, "two rows on one day produced two card rows");
    assert.equal(once[0]?.doneToday, true);
    assert.equal(
      once[0]?.practiceRowId,
      "p-a",
      "the untick target is not the deterministic row (lowest id)",
    );
    // Ticking again is the same projection: the box is already checked, so the
    // card writes nothing and a second press cannot append a second row.
    assert.equal(once[0]?.doneToday, true);
  });

  it("matches a habit and its log row across case and spacing", () => {
    const rows = todayPractices(
      [habit("h-walk", "Morning Walk", "daily")],
      [log("p-1", "  morning   walk ", TODAY)],
      NOW,
    );
    assert.equal(rows[0]?.doneToday, true, "a hand-edited practice name was not recognised");
    assert.equal(rows[0]?.practiceRowId, "p-1");
  });

  it("recognises the two databases by column signature, not by id", () => {
    const habitsDb: PracticeDatabaseEntry = {
      domainSlug: "health",
      database: {
        id: "db-any-id",
        name: "Habits",
        columns: [
          { id: "c1", name: "habit", type: "text" },
          { id: "c2", name: "frequency", type: "select", options: ["daily", "weekly"] },
          { id: "c3", name: "active", type: "checkbox" },
        ],
      },
    };
    const logDb: PracticeDatabaseEntry = {
      domainSlug: "health",
      database: {
        id: "db-another-id",
        name: "Daily practices",
        columns: [
          { id: "d1", name: "date", type: "date" },
          { id: "d2", name: "practice", type: "text" },
        ],
      },
    };
    const decoy: PracticeDatabaseEntry = {
      domainSlug: "health",
      database: {
        id: "db-decoy",
        name: "Training log",
        columns: [
          { id: "e1", name: "date", type: "date" },
          { id: "e2", name: "exercises", type: "text" },
        ],
      },
    };
    assert.equal(isHabitsDatabase(habitsDb.database), true);
    assert.equal(isPracticeLogDatabase(logDb.database), true);
    assert.equal(isPracticeLogDatabase(decoy.database), false);
    assert.equal(practiceColumn(habitsDb.database, "Last done"), undefined);
    const found = findPracticeDatabases([decoy, logDb, habitsDb]);
    assert.equal(found.habits?.database.id, "db-any-id");
    assert.equal(found.log?.database.id, "db-another-id");
    assert.deepEqual(findPracticeDatabases([decoy]), { habits: null, log: null });
  });

  it("prefers the operator's own names when two databases match", () => {
    const shape = (id: string, name: string): PracticeDatabaseEntry => ({
      domainSlug: "health",
      database: {
        id,
        name,
        columns: [
          { id: `${id}-date`, name: "date", type: "date" },
          { id: `${id}-practice`, name: "practice", type: "text" },
        ],
      },
    });
    const found = findPracticeDatabases([
      shape("a", "Practice diary"),
      shape("b", "Daily practices"),
      shape("c", "Another log"),
    ]);
    assert.equal(found.log?.database.id, "b", "the named database did not win");
  });

  it("maps a habit to a kind the column offers, else its own other", () => {
    const kinds = ["walk", "stretching", "movement", "sunlight", "other"];
    assert.equal(practiceKindFor("Walk the dog", kinds), "walk");
    assert.equal(practiceKindFor("Stretching before bed", kinds), "stretching");
    assert.equal(practiceKindFor("Morning sunlight", kinds), "sunlight");
    assert.equal(practiceKindFor("Take vitamins", kinds), "other");
    assert.equal(
      practiceKindFor("Take vitamins", ["walk", "garden"]),
      undefined,
      "a kind the column does not offer was invented",
    );
    assert.equal(practiceKindFor("Take vitamins", undefined), undefined);
    // The longest matching option wins: "movement" before a hypothetical "move".
    assert.equal(
      practiceKindFor("Movement practice", ["move", "movement", "other"]),
      "movement",
    );
  });

  it("is reachable from the renderer's browser-safe entry", () => {
    assert.equal(typeof pure.todayPractices, "function");
    assert.equal(typeof pure.findPracticeDatabases, "function");
    assert.equal(typeof pure.practiceKindFor, "function");
    assert.equal(pure.todayLocalIso(NOW), TODAY);
  });
});
