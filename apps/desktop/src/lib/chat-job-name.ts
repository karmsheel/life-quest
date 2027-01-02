/**
 * "Name by job": a quiet suggestion for a chat's own rename field, seeded from
 * the page and area lens in front of the operator.
 *
 * The suggestion is never applied on its own. A session's title wins over its
 * first-question preview for the life of the chat, so an automatic title would
 * replace "What did I avoid this week?" with "Weekly review" for good. Here the
 * operator gets the job name one click away, and the preview stays the default
 * until they take it.
 *
 * Pure: the callers read the route, the rail's page label and the active area,
 * and decide where the chip sits.
 */

export type ChatJobNameInput = {
  route: string;
  pageLabel: string;
  domainName?: string | null;
};

const CADENCE_REVIEW: Record<string, string> = {
  daily: "Daily review",
  weekly: "Weekly review",
  monthly: "Monthly review",
  quarterly: "Quarterly review",
  yearly: "Yearly review",
};

/**
 * Under Life (all areas), the page's own short job name. Pages not named here
 * fall back to the rail's label, so a new page still gets its sensible name.
 */
const LIFE_JOB_NAMES: Record<string, string> = {
  "/chain": "Notebox",
  "/decisions": "Decisions",
  "/notes/focus": "Daily journal",
  "/automations": "Automations",
  "/customizations": "Customizations",
  "/home": "Dashboard",
  "/data": "Databases",
  "/pages": "Pages",
  "/documents": "Documents",
  "/documents/daily-journal": "Daily journal",
  "/documents/about-me": "About me",
  "/personnel": "Agents",
  "/library": "Library",
  "/beliefs": "Beliefs & Premise",
  "/principles": "Principles",
  "/purpose": "Purpose",
  "/vision": "Vision",
  "/strategy": "Strategy",
  "/dream": "Beliefs & Premise",
  "/ideal-state": "Vision",
  "/goals": "Goals",
  "/skills": "Skills",
  "/chart": "Life Map",
  "/blueprints": "Blueprints",
  "/projects": "Projects",
  "/daily": "Daily Schedule",
  "/act": "Task Manager",
  "/review/analytics": "Analytics",
  "/log": "Log",
};

/**
 * The job noun an area-scoped page carries. Longest prefix wins, so a section
 * page (`/documents/daily-journal`) is not mistaken for its parent.
 */
const AREA_JOB_NOUNS: { prefix: string; noun: string }[] = [
  { prefix: "/documents/daily-journal", noun: "daily journal" },
  { prefix: "/documents/about-me", noun: "about me" },
  { prefix: "/notes/focus", noun: "daily journal" },
  { prefix: "/review/analytics", noun: "analytics" },
  { prefix: "/chain", noun: "capture" },
  { prefix: "/documents", noun: "documents" },
  { prefix: "/ideal-state", noun: "ideal state" },
  { prefix: "/customizations", noun: "customizations" },
  { prefix: "/blueprints", noun: "blueprints" },
  { prefix: "/automations", noun: "automations" },
  { prefix: "/projects", noun: "projects" },
  { prefix: "/personnel", noun: "agents" },
  { prefix: "/decisions", noun: "decisions" },
  { prefix: "/library", noun: "library" },
  { prefix: "/skills", noun: "skills" },
  { prefix: "/daily", noun: "schedule" },
  { prefix: "/chart", noun: "life map" },
  { prefix: "/goals", noun: "goals" },
  { prefix: "/pages", noun: "pages" },
  { prefix: "/data", noun: "databases" },
  { prefix: "/home", noun: "dashboard" },
  { prefix: "/beliefs", noun: "beliefs & premise" },
  { prefix: "/principles", noun: "principles" },
  { prefix: "/purpose", noun: "purpose" },
  { prefix: "/strategy", noun: "strategy" },
  { prefix: "/dream", noun: "beliefs & premise" },
  { prefix: "/vision", noun: "vision" },
  { prefix: "/act", noun: "tasks" },
  { prefix: "/log", noun: "log" },
];

/** A route as it is compared: one leading slash, no trailing slash, no query. */
function normalizeRoute(pathname: string): string {
  const bare = (pathname.split("?")[0] ?? "").split("#")[0] ?? "";
  if (!bare || bare === "/") return "/";
  return bare.endsWith("/") ? bare.slice(0, -1) : bare;
}

function underPrefix(route: string, prefix: string): boolean {
  return route === prefix || route.startsWith(`${prefix}/`);
}

/**
 * The job-name suggestion for the current page and area lens, or null when
 * there is no sensible job name (a page the rail cannot name).
 */
export function suggestChatJobName({
  route,
  pageLabel,
  domainName,
}: ChatJobNameInput): string | null {
  const path = normalizeRoute(route);
  const cadence = /^\/review\/(daily|weekly|monthly|quarterly|yearly)$/.exec(
    path,
  )?.[1];
  const area =
    typeof domainName === "string" &&
    domainName.trim() &&
    domainName.trim().toLowerCase() !== "life" &&
    domainName.trim().toLowerCase() !== "all areas"
      ? domainName.trim()
      : null;

  if (cadence) {
    const review = CADENCE_REVIEW[cadence];
    return area ? `${area} ${review.toLowerCase()}` : review;
  }

  if (area) {
    const match = AREA_JOB_NOUNS.find((entry) =>
      underPrefix(path, entry.prefix),
    );
    if (match) return `${area} ${match.noun}`;
    const label = pageLabel.trim();
    if (!label || label === "This page") return null;
    return `${area} ${label.toLowerCase()}`;
  }

  const exact = LIFE_JOB_NAMES[path];
  if (exact) return exact;
  const nested = Object.entries(LIFE_JOB_NAMES)
    .filter(([prefix]) => underPrefix(path, prefix))
    .sort((a, b) => b[0].length - a[0].length)[0];
  if (nested) return nested[1];
  const label = pageLabel.trim();
  if (!label || label === "This page") return null;
  return label;
}

/** Whether the suggestion adds information beside the current draft/title. */
export function showChatJobSuggestion(
  suggestion: string | null,
  draft: string,
): suggestion is string {
  if (!suggestion) return false;
  return draft.trim().toLowerCase() !== suggestion.trim().toLowerCase();
}
