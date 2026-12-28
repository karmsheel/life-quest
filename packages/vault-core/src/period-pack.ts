import fs from "node:fs/promises";
import { liveAreaSlugs } from "./area-fence.ts";
import { dailyNotesInWindow } from "./daily-notes.ts";
import { listDomains } from "./domains.ts";
import { unlockedAreas } from "./domain-lens.ts";
import { loadGoals } from "./goals.ts";
import { readLog } from "./log.ts";
import { loadMapState } from "./map/persist.ts";
import { projectList } from "./projects.ts";
import {
  periodBounds,
  previousPeriod,
} from "./period.ts";
import {
  defaultReviewAvailability,
  openReviewPeriod,
  reviewAvailabilityFromUnknown,
} from "./review-availability.ts";
import { getReview, getReviewNotebook } from "./reviews.ts";
import { vaultPaths } from "./paths.ts";
import {
  REVIEW_PACK_DAILY_NOTE_CAP,
  type DailyNote,
  type Goal,
  type LifeEvent,
  type LiveDay,
  type MapEvent,
  type PeriodPack,
  type Result,
  type ReviewAvailability,
  type ReviewCadence,
  type ReviewRecord,
  type Task,
  type WeekStartDay,
} from "./types.ts";

type PeriodPackSettings = {
  weekStartDay: WeekStartDay;
  availability: ReviewAvailability;
};

/**
 * The pack needs both settings the review windows depend on: the week start
 * (which fixes a weekly period's bounds) and the windows themselves (which
 * decide whether this period is the "current" one for task-scope rules).
 * Reading is tolerant, like `reviews.ts`: a settings file mid-repair still
 * answers with the shipped defaults rather than failing the pack.
 */
async function readSettings(rootPath: string): Promise<PeriodPackSettings> {
  const paths = vaultPaths(rootPath);
  try {
    const raw = await fs.readFile(paths.settingsJson, "utf8");
    const parsed = JSON.parse(raw) as {
      weekStartDay?: string;
      reviewAvailability?: unknown;
    };
    return {
      weekStartDay: parsed.weekStartDay === "sunday" ? "sunday" : "monday",
      availability: reviewAvailabilityFromUnknown(parsed.reviewAvailability),
    };
  } catch {
    return {
      weekStartDay: "monday",
      availability: defaultReviewAvailability(),
    };
  }
}

function inWindow(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

function extractDomainSections(
  bodyMarkdown: string,
  domainNames: Map<string, string>,
): Array<{ slug: string; name: string; status: "draft" | "done"; body: string }> {
  const lines = bodyMarkdown.split("\n");
  const sections: Array<{ slug: string; name: string; status: "draft" | "done"; body: string }> = [];
  // Build reverse name->slug map
  const nameToSlug = new Map<string, string>();
  for (const [slug, name] of domainNames) {
    nameToSlug.set(name.toLowerCase(), slug);
  }

  // Find H2 sections that match a domain name
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = /^##\s+(.+)$/.exec(line);
    if (!m) continue;
    const headingName = m[1].trim();
    const slug = nameToSlug.get(headingName.toLowerCase());
    if (!slug) continue;

    // Collect body from this H2 through the next H2 or EOF
    const sectionLines: string[] = [line];
    for (let j = i + 1; j < lines.length; j++) {
      const nextLine = lines[j];
      if (/^##\s+/.test(nextLine)) break;
      sectionLines.push(nextLine);
    }
    const body = sectionLines.join("\n").trim();
    sections.push({ slug, name: headingName, status: "draft", body });
  }
  return sections;
}

export async function getPeriodPack(
  rootPath: string,
  input: { cadence: ReviewCadence; period: string; scope: "overall" | string },
): Promise<Result<PeriodPack>> {
  const settings = await readSettings(rootPath);
  const weekStartDay = settings.weekStartDay;
  const bounds = periodBounds(input.cadence, input.period, weekStartDay);
  if (!bounds.ok) return { ok: false, error: bounds.error };

  // A locked or archived area is absent from every read: its period pack is
  // refused rather than filled with that area's log, goals and events.
  if (input.scope !== "overall") {
    const listed = await listDomains(rootPath);
    const live = listed.ok ? unlockedAreas(listed.value).map((d) => d.slug) : [];
    if (!live.includes(input.scope)) {
      return { ok: false, error: `Area not found: ${input.scope}` };
    }
  }

  const { start, end } = bounds.value;
  const isOverall = input.scope === "overall";
  // The same rule for the overall pack: records filed to a locked or archived
  // area leave the pack (unscoped base-area records stay), so the overall
  // review — the companion's context and the `get_period_pack` tool — never
  // reads what a named pack would refuse. Fails closed when the areas cannot
  // be verified: an empty live set hides every area-scoped record.
  const liveAreas = isOverall ? await liveAreaSlugs(rootPath) : new Set<string>();
  const areaVisible = (slug: string | null): boolean =>
    slug === null || liveAreas.has(slug);
  // "Current" is the OPEN review period, not the calendar's: before a weekly
  // review's Sunday-morning window the current review is still last week's, so
  // the pack's current-period task rules follow the review the operator is
  // actually writing. Reads stay ungated — a period whose window has not opened
  // still packs, it just is not the current one.
  const isCurrent =
    input.period ===
    openReviewPeriod(input.cadence, weekStartDay, settings.availability);

  const missingSources: string[] = [];

  // --- Log ---
  let log: LifeEvent[] = [];
  const logRes = await readLog(rootPath);
  if (!logRes.ok) {
    missingSources.push("log");
  } else {
    log = logRes.value.filter((e) => {
      const date = e.createdAt.slice(0, 10);
      if (!inWindow(date, start, end)) return false;
      if (!isOverall) {
        if (e.domainSlug === null) return false;
        return e.domainSlug === input.scope;
      }
      return areaVisible(e.domainSlug);
    });
  }

  // --- Map state (tasks, liveDays, events) ---
  const mapRes = await loadMapState(rootPath);
  let tasks: Task[] = [];
  let liveDays: LiveDay[] = [];
  let events: MapEvent[] = [];
  if (!mapRes.ok) {
    missingSources.push("map");
  } else {
    const state = mapRes.value;

    // Tasks
    tasks = state.tasks.filter((t) => {
      const date = t.links?.date;
      if (date && inWindow(date, start, end)) {
        // ok, include
      } else if (isCurrent && (t.column === "today" || t.column === "this-week")) {
        // include for current period
      } else {
        return false;
      }
      if (!isOverall) {
        const goalId = t.links?.goalId;
        if (!goalId) return false;
        // Need to check goal domainSlug — we'll filter after goals load
        return true;
      }
      return true;
    });

    // liveDays
    liveDays = Object.values(state.liveDays).filter((d) =>
      inWindow(d.date, start, end),
    );

    // Map events
    for (const year of state.years) {
      for (const ev of year.events) {
        if (!inWindow(ev.date, start, end)) continue;
        if (!isOverall) {
          if (ev.domainSlug === null) continue;
          if (ev.domainSlug !== input.scope) continue;
        } else if (!areaVisible(ev.domainSlug)) {
          continue;
        }
        events.push(ev);
      }
    }
  }

  // --- Goals ---
  let goals: Goal[] = [];
  let goalsLoaded = false;
  const goalsRes = await loadGoals(rootPath);
  if (!goalsRes.ok) {
    missingSources.push("goals");
  } else {
    goalsLoaded = true;
    goals = goalsRes.value.filter((g) => {
      if (g.status !== "open" && !g.deadline) return false;
      if (g.status === "open" || (g.deadline && inWindow(g.deadline, start, end))) {
        if (!isOverall) {
          if (g.domainSlug === null) return false;
          return g.domainSlug === input.scope;
        }
        return areaVisible(g.domainSlug);
      }
      return false;
    });
  }

  // Domain-scoped tasks: fail-closed if goals didn't load
  if (!isOverall) {
    // `goalsRes.ok` is repeated here because `goalsLoaded` is a boolean the
    // compiler cannot follow back to the result it was read from, and the
    // malformed-goals shape is not a `Result` at all.
    if (!goalsLoaded || !goalsRes.ok) {
      tasks = [];
    } else if (mapRes.ok) {
      const goalDomainMap = new Map<string, string | null>();
      for (const g of goalsRes.value) {
        goalDomainMap.set(g.id, g.domainSlug);
      }
      tasks = tasks.filter((t) => {
        const date = t.links?.date;
        const inWin = date && inWindow(date, start, end);
        const inCurrent = isCurrent && (t.column === "today" || t.column === "this-week");
        if (!inWin && !inCurrent) return false;
        const goalId = t.links?.goalId;
        if (!goalId) return false;
        const gSlug = goalDomainMap.get(goalId);
        return gSlug === input.scope;
      });
    }
  } else {
    // The overall pack's tasks follow the same fence as the phone's task
    // paths: a task filed to a locked area, or pointing at that area's project
    // or goal, is hidden. Fail-closed where the link cannot be attributed.
    const hiddenGoalIds = new Set<string>();
    if (goalsLoaded && goalsRes.ok) {
      for (const g of goalsRes.value) {
        if (g.domainSlug !== null && !liveAreas.has(g.domainSlug)) {
          hiddenGoalIds.add(g.id);
        }
      }
    }
    const hiddenProjectIds = new Set<string>();
    const projectsRes = await projectList(rootPath);
    if (projectsRes.ok) {
      for (const p of projectsRes.value.records) {
        if (p.domainSlug !== null && !liveAreas.has(p.domainSlug)) {
          hiddenProjectIds.add(p.id);
        }
      }
    } else {
      missingSources.push("projects");
    }
    tasks = tasks.filter((t) => {
      const slug = t.links?.domainSlug;
      if (slug !== undefined && slug !== null && !liveAreas.has(slug)) return false;
      const goalId = t.links?.goalId;
      if (goalId && (!goalsLoaded || !goalsRes.ok || hiddenGoalIds.has(goalId))) {
        return false;
      }
      const projectId = t.links?.projectId;
      if (projectId && (!projectsRes.ok || hiddenProjectIds.has(projectId))) {
        return false;
      }
      return true;
    });
  }

  // --- Daily notes ---
  // The operator's own account of the days in this window. A note is not
  // domain-scoped, so every scope sees the same journal; the window is what
  // narrows it.
  let dailyNotes: DailyNote[] = [];
  const notesRes = await dailyNotesInWindow(rootPath, { start, end });
  if (!notesRes.ok) {
    missingSources.push("daily-notes");
  } else {
    dailyNotes = notesRes.value;
  }

  // --- Previous review ---
  let previousReview: ReviewRecord | null = null;
  const prevResult = previousPeriod(input.cadence, input.period, weekStartDay);
  if (prevResult.ok) {
    const reviewRes = await getReview(rootPath, input.cadence, prevResult.value);
    if (reviewRes.ok) {
      previousReview = reviewRes.value;
    }
  }

  // --- notebook pages (summary) ---
  let reviewPages: import("./types.ts").ReviewPageSummary[] | undefined;
  {
    const notebookRes = await getReviewNotebook(rootPath, input.cadence, input.period);
    if (notebookRes.ok) reviewPages = notebookRes.value.pages;
  }

  // --- domainSections (overall only) ---
  let domainSections: Array<{ slug: string; name: string; status: "draft" | "done"; body: string }> = [];
  if (isOverall) {
    const reviewRes = await getReview(rootPath, input.cadence, input.period);
    if (reviewRes.ok) {
      const record = reviewRes.value;
      const listed = await listDomains(rootPath);
      const domainNames = new Map<string, string>();
      if (listed.ok) {
        for (const d of listed.value) {
          // Only a live area's name may map a heading to a section.
          if (!liveAreas.has(d.slug)) continue;
          domainNames.set(d.slug, d.meta.name);
        }
      }
      // Build sections from body
      const rawSections = extractDomainSections(record.bodyMarkdown, domainNames);
      // Attach status from scopes
      for (const s of rawSections) {
        const scopeState = record.scopes[s.slug];
        domainSections.push({
          ...s,
          status: scopeState?.status === "done" ? "done" : "draft",
        });
      }
    }
  }

  // --- Caps / truncated ---
  let truncated = false;
  const CAP_LOG = 100;
  const CAP_TASKS = 80;
  const CAP_EVENTS = 80;
  const CAP_LIVE_DAYS = 62;
  // A quarter's worth of notes: full bodies, and enough of them to cover a
  // quarterly review without dumping a whole year of prose into the turn. The
  // number is shared with the composer's journal chip, which says how many
  // days the turn really carries.
  const capDailyNotes = REVIEW_PACK_DAILY_NOTE_CAP;

  if (log.length > CAP_LOG) {
    log = log.slice(0, CAP_LOG);
    truncated = true;
  }
  if (tasks.length > CAP_TASKS) {
    tasks = tasks.slice(0, CAP_TASKS);
    truncated = true;
  }
  if (events.length > CAP_EVENTS) {
    events = events.slice(0, CAP_EVENTS);
    truncated = true;
  }
  if (liveDays.length > CAP_LIVE_DAYS) {
    liveDays = liveDays.slice(0, CAP_LIVE_DAYS);
    truncated = true;
  }
  if (dailyNotes.length > capDailyNotes) {
    // Keep the most recent days: a capped yearly review wants the end of the
    // year it is looking back on, not January.
    dailyNotes = dailyNotes.slice(-capDailyNotes);
    truncated = true;
  }

  return {
    ok: true,
    value: {
      cadence: input.cadence,
      period: input.period,
      scope: input.scope,
      bounds: { start, end },
      log,
      tasks,
      goals,
      liveDays,
      events,
      previousReview,
      reviewPages,
      dailyNotes,
      domainSections,
      missingSources,
      truncated,
    },
  };
}
