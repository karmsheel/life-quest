import { useEffect, useMemo, useState } from "react";
import {
  deadlinePressureGoals,
  filterByLens,
  formatLocalIsoDayMonth,
  todayLocalIso as localIsoDate,
} from "@lifequest/vault-core/pure";
import { upcomingEvents } from "@lifequest/vault-core/map";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { BuiltInBadge } from "@/components/home/BuiltInBadge";

/**
 * One line of the card, whichever record it came from.
 *
 * A goal's deadline and a Life Map event are two different records — one in
 * `goals.json`, one on a year inside `.lifequest/map.json` — and the operator
 * reads them as one question: what is falling due this week. So they are one row
 * shape here, sorted together by date, and `kind` is kept only because the two
 * sorts differ: a goal may be past its date and still open, an event may not.
 */
type DueRow = {
  key: string;
  kind: "goal" | "event";
  date: string;
  title: string;
  /** The area's name, or null when the record is not filed under one. */
  area: string | null;
};

/**
 * The dashboard's "what is coming" card.
 *
 * It began as a one-line pressure banner driven by `snapshot.goals` alone, which
 * is why the Subquadratic Contextmaxxing deadline on the Life Map had no surface:
 * map events are year records, not rows in a database, so no saved view can reach
 * them and no goal filter ever saw them. The banner now merges the two sources
 * over one horizon (`UPCOMING_EVENTS_WINDOW_DAYS`) — open goal deadlines, including
 * overdue ones, and Life Map events from today forward — because a card that lists
 * half the week is worse than no card: it reads as "nothing else is due".
 *
 * It is read-only by construction: it draws what the vault already loaded and
 * writes nothing. The one exception in this component is **Dismiss**, which is a
 * profile preference (`.recent.json`), not a vault write, and it hides the whole
 * card until tomorrow — goals and events alike, because they are one reading.
 */
export function DeadlineBanner() {
  const { snapshot } = useVault();
  const lens = useDomainLens();
  const [dismissed, setDismissed] = useState(false);
  const [dismissedToday, setDismissedToday] = useState(false);

  const rows = useMemo<DueRow[]>(() => {
    const today = localIsoDate();
    const domains = snapshot?.domains ?? [];
    const areaOf = (slug: string | null): string | null =>
      slug ? (domains.find((d) => d.slug === slug)?.meta.name ?? null) : null;

    const goals = deadlinePressureGoals(snapshot?.goals ?? [], today)
      .filter((goal) => filterByLens([goal], lens).length > 0)
      .map<DueRow>((goal) => ({
        key: `goal:${goal.id}`,
        kind: "goal",
        date: goal.deadline,
        title: goal.name,
        area: areaOf(goal.domainSlug),
      }));

    // A vault with no readable map draws the goals it has rather than a card that
    // fails: the map is one source of the week, not the card's reason to exist.
    const events = (snapshot?.map ? upcomingEvents(snapshot.map, today) : [])
      .map((entry) => entry.event)
      .filter((event) => filterByLens([event], lens).length > 0)
      .map<DueRow>((event) => ({
        key: `event:${event.id}`,
        kind: "event",
        date: event.date,
        title: event.title,
        area: areaOf(event.domainSlug),
      }));

    // Soonest first, and on one day goals before events (their deadline is the
    // harder one), then alphabetically so two items on a day never swap places
    // between renders.
    return [...goals, ...events].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.kind !== b.kind) return a.kind === "goal" ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }, [snapshot?.goals, snapshot?.map, snapshot?.domains, lens]);

  useEffect(() => {
    void (async () => {
      const res = await api().deadlineGetDismissed();
      if (res.ok && res.value) {
        setDismissedToday(res.value === localIsoDate());
      }
      void api().deadlineMaybeNotify();
    })();
  }, []);

  async function dismissDeadline() {
    const ok = await api().deadlineDismiss();
    if (ok?.ok) {
      setDismissed(true);
    }
  }

  // Nothing due inside the horizon is not an empty card: it is the absence of a
  // card. The pin stays on the board (its 3-dot would otherwise float in an empty
  // cell) and the sheet hides it while its banner is absent.
  if (rows.length === 0 || dismissed || dismissedToday) return null;

  return (
    <div role="status" className="deadline-banner" aria-live="polite">
      <div className="deadline-banner__row">
        <span className="deadline-banner__label muted">Deadline pressure</span>
        <BuiltInBadge />
        <button
          className="deadline-banner__dismiss"
          onClick={dismissDeadline}
          title="Dismiss until tomorrow"
        >
          Dismiss
        </button>
      </div>
      <ul className="deadline-banner__list">
        {rows.map((row) => (
          <li
            key={row.key}
            className="deadline-banner__item"
            data-kind={row.kind}
            data-date={row.date}
          >
            <span className="deadline-banner__when">{formatLocalIsoDayMonth(row.date)}</span>
            <span className="deadline-banner__title">{row.title}</span>
            {/* Every row names its area, and a record with none says so: the
                Goals card beside this one reads "No area", and a blank cell in
                a three-row list reads as a column that failed to draw. */}
            <span
              className={
                row.area ? "deadline-banner__area" : "deadline-banner__area is-unassigned"
              }
              title={row.area ? `Filed under ${row.area}` : "Not filed under an area"}
            >
              {row.area ?? "No area"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
