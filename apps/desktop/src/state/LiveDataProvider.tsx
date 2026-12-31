import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/lib/ipc";

/**
 * LiveData — the one thing a dashboard card listens to in order to know that
 * what it is drawing has changed.
 *
 * The problem this solves, as reported: "I just told the agent to log an
 * expense, but it didn't show up on the recent transactions table." The card's
 * spec was a live query and the engine re-ran it perfectly — the card simply was
 * never asked to run again. It ran on mount, and when its own presentation
 * switch was clicked, and at no other moment. The Life log agrees with the
 * operator: the capture posted at 19:59:33, and the last time the card's view
 * file was touched was 19:54:42.
 *
 * Three things move the number, which is all a consumer ever sees:
 *
 *  1. A WRITE. The main process announces every write that can change what a
 *     card reads — the companion's tools, the operator's edits, a Decision
 *     being approved, the FX rate moving — on `vault:dataChanged`.
 *  2. THE DAY. A named window like "today" or "this-week" is computed from the
 *     current date, so a board left open overnight is showing yesterday's answer
 *     at 00:01. A timer notices the local date has changed and bumps, with no
 *     write anywhere. This is the half that makes "Today's expenses" mean today
 *     instead of the day the card was built.
 *  3. COMING BACK TO THE WINDOW. Main notes a change on focus, which is how an
 *     edit made by another program, a sync client, or a second copy of the app
 *     reaches the board.
 *
 * The context has a DEFAULT rather than a throwing hook, which is deliberate:
 * `ViewCard` is rendered by e2e harness pages that mount the component alone,
 * with no provider above it. A missing provider must mean "nothing is live",
 * not a crash.
 */

export type LiveDataTopic =
  | "decisions"
  | "log"
  | "map"
  | "goals"
  | "pins"
  | "pages"
  | "views"
  | "db"
  | "notes"
  | "reviews"
  | "signals"
  | "metrics"
  | "settings"
  | "agents"
  | "onboarding"
  | "extensions"
  | "assets"
  | "all";

type LiveDataState = {
  revision: number;
  allRevision: number;
  byTopic: Partial<Record<LiveDataTopic, number>>;
};

const INITIAL_LIVE_STATE: LiveDataState = {
  revision: 0,
  allRevision: 0,
  byTopic: {},
};

const LiveDataContext = createContext<LiveDataState>(INITIAL_LIVE_STATE);

/**
 * How often the local day is checked. Half a minute is chosen against the two
 * costs: a date comparison per tick is free, and the worst case is a card that
 * is up to 30 seconds late crossing midnight — on a screen nobody is reading at
 * midnight, since a window that is not visible has its timers throttled anyway.
 */
const DAY_CHECK_MS = 30_000;

/** The LOCAL calendar day of an instant, as `YYYY-MM-DD`. */
export function localDayOf(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function LiveDataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveDataState>(INITIAL_LIVE_STATE);
  const bump = useCallback((topics?: readonly string[]) => {
    setState((current) => {
      const nextRev = current.revision + 1;
      const list = !topics || topics.length === 0 ? ["all"] : topics;
      if (list.includes("all")) {
        return {
          revision: nextRev,
          allRevision: current.allRevision + 1,
          byTopic: current.byTopic,
        };
      }
      const nextByTopic: Partial<Record<LiveDataTopic, number>> = {
        ...current.byTopic,
      };
      for (const topic of list) {
        const key = topic as LiveDataTopic;
        nextByTopic[key] = (nextByTopic[key] ?? 0) + 1;
      }
      return {
        revision: nextRev,
        allRevision: current.allRevision,
        byTopic: nextByTopic,
      };
    });
  }, []);

  // 1. A write, announced by the main process with affected topics.
  useEffect(() => {
    try {
      return api().onVaultDataChanged((_revision, notice) =>
        bump(notice?.topics),
      );
    } catch {
      // No bridge (a harness page, or a window opened before preload): a card
      // that cannot hear about writes still draws, and still re-runs on mount.
      return undefined;
    }
  }, [bump]);

  // 2. The clock. A window anchored on "today" is a different query tomorrow.
  useEffect(() => {
    let day = localDayOf(new Date());
    const timer = setInterval(() => {
      const now = localDayOf(new Date());
      if (now === day) return;
      day = now;
      bump(["all"]);
    }, DAY_CHECK_MS);
    return () => clearInterval(timer);
  }, [bump]);

  const value = useMemo(() => state, [state]);
  return <LiveDataContext.Provider value={value}>{children}</LiveDataContext.Provider>;
}

/**
 * The current live-data revision. A component that draws vault data puts this in
 * its load effect's dependencies and is then live: it re-reads whenever
 * something it could be showing has changed.
 */
export function useLiveData(): number {
  return useContext(LiveDataContext).revision;
}

/**
 * Topic-scoped live-data revision: only increments when one of `topics` (or
 * `"all"`, e.g. window focus / midnight rollover) changed. Prevents unrelated
 * writes (e.g. a daily note save) from forcing dashboards or badges to refetch.
 */
export function useLiveDataTopics(topics: readonly LiveDataTopic[]): number {
  const state = useContext(LiveDataContext);
  let sum = state.allRevision;
  for (const topic of topics) {
    sum += state.byTopic[topic] ?? 0;
  }
  return sum;
}

/**
 * A subtree whose live-data revision stands still while it is covered.
 *
 * A sheet (Decisions, Settings) is drawn OVER the page, not instead of it: the
 * page stays mounted, and `.shell__content` behind the scrim is dimmed, blurred
 * and unreachable. Every write that arrives while the operator is in the sheet
 * still reaches this subtree through the live revision, and every reader in it
 * used to answer with its own query — the dashboard re-ran its pins, its log,
 * its views and the decisions list on every approve, for a board nobody could
 * see. On the operator's vault that was the bulk of what made answering a queue
 * of decisions feel slow: the write itself takes milliseconds, and the reads it
 * triggered raced the next answer for the vault's one queue.
 *
 * `held` freezes the revision at its last visible value. When the sheet leaves,
 * the subtree is handed the current revision in one step, so everything it
 * missed is caught up in a single pass — not one pass per write it slept
 * through. This is the same contract the app already has for a card's own
 * numbers: a surface that is not on screen is not asked to redraw it.
 */
export function LiveDataHold({
  held,
  children,
}: {
  held: boolean;
  children: ReactNode;
}) {
  const live = useContext(LiveDataContext);
  /** The revision the subtree was last handed while it was visible. */
  const visibleRef = useRef(live);
  useEffect(() => {
    if (!held) visibleRef.current = live;
  }, [held, live]);
  return (
    <LiveDataContext.Provider value={held ? visibleRef.current : live}>
      {children}
    </LiveDataContext.Provider>
  );
}
