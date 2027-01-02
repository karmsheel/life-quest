export type WingId = "home" | "define" | "plan" | "execute" | "review";

export const WING_IDS: WingId[] = [
  "home",
  "define",
  "plan",
  "execute",
  "review",
];

export const WING_LABELS: Record<WingId, string> = {
  home: "Home",
  define: "Define",
  plan: "Plan",
  // The wing is the act phase of the loop; its id stays `execute` so stored
  // paths, settings and question scopes keep resolving.
  execute: "Act",
  review: "Review",
};

export const WING_DEFAULTS: Record<WingId, string> = {
  home: "/home",
  define: "/beliefs",
  plan: "/goals",
  execute: "/daily",
  review: "/review/daily",
};

const PINNED_PATHS = new Set([
  "/chain",
  "/log",
  "/decisions",
  "/settings",
  // The shelf's Daily Journal quick sheet is not a wing's page, so walking into
  // it must not move the wing the operator was in. (`/notes` is NOT a pinned
  // path: it is a legacy redirect to `/documents/daily-journal`, which belongs
  // to Home — recording it under another wing would trap that wing in a
  // redirect loop back to Home.)
  "/notes/focus",
]);

const PATH_WING: Record<string, WingId> = {
  "/home": "home",
  "/data": "home",
  "/pages": "home",
  "/documents": "home",
  // The journal's full page lives inside the Documents section, so it is a Home
  // page: the wing the operator is in does not change when they open a section's
  // page. (The focus route is a pinned path, not a wing's — see PINNED_PATHS.)
  // `/notes` stays mapped to Home because it redirects to
  // `/documents/daily-journal` — keeping it out of PINNED_PATHS ensures
  // clicking `/notes` from another wing (e.g. Observatory's orbit) never
  // overwrites that wing's `lastPath`.
  "/documents/daily-journal": "home",
  "/notes": "home",
  "/documents/about-me": "home",
  "/personnel": "home",
  // The Library moved from Define to Home: the asset store is part of what the
  // operator already has, not part of what they are defining. `/images` stays
  // mapped because it is still a live redirect to `/library` — a wing lookup that
  // only knew the old path left every wing unselected on the new one.
  "/library": "home",
  "/images": "home",
  // Skills moved from Plan to Home; its path keeps its address.
  "/skills": "home",
  "/beliefs": "define",
  "/principles": "define",
  "/purpose": "define",
  "/vision": "define",
  "/strategy": "define",
  "/dream": "define",
  "/ideal-state": "define",
  "/goals": "plan",
  "/projects": "execute",
  "/chart": "plan",
  "/blueprints": "plan",
  "/act": "execute",
  "/daily": "execute",
  "/review/daily": "review",
  "/review/weekly": "review",
  "/review/monthly": "review",
  "/review/quarterly": "review",
  "/review/yearly": "review",
  // The Review wing's one non-cadence page: the period × metric matrix. It is
  // period comparison, so it belongs to Review, and the rail names it sixth
  // after the cadence ladder.
  "/review/analytics": "review",
};

export type WingSession = {
  active: WingId;
  lastPath: Record<WingId, string>;
};

export function initialWingSession(): WingSession {
  return {
    active: "home",
    lastPath: { ...WING_DEFAULTS },
  };
}

export function isPinnedPath(pathname: string): boolean {
  return PINNED_PATHS.has(pathname);
}

export function wingForPath(pathname: string): WingId | null {
  if (PATH_WING[pathname]) return PATH_WING[pathname];
  if (pathname.startsWith("/beliefs/")) return "define";
  if (pathname.startsWith("/principles/")) return "define";
  if (pathname.startsWith("/purpose/")) return "define";
  if (pathname.startsWith("/vision/")) return "define";
  if (pathname.startsWith("/strategy/")) return "define";
  if (pathname.startsWith("/dream/")) return "define";
  if (pathname.startsWith("/ideal-state/")) return "define";
  if (pathname.startsWith("/blueprints/")) return "plan";
  if (pathname.startsWith("/projects/")) return "execute";
  if (pathname.startsWith("/data/")) return "home";
  if (pathname.startsWith("/pages/")) return "home";
  if (pathname.startsWith("/documents/")) return "home";
  return null;
}

function isUsableLastPath(pathname: string, wing: WingId): boolean {
  if (isPinnedPath(pathname)) return true;
  return wingForPath(pathname) === wing;
}

export function applyPath(
  session: WingSession,
  pathname: string,
): WingSession {
  const wing = wingForPath(pathname);
  if (wing) {
    return {
      active: wing,
      lastPath: { ...session.lastPath, [wing]: pathname },
    };
  }
  if (isPinnedPath(pathname)) {
    return {
      ...session,
      lastPath: { ...session.lastPath, [session.active]: pathname },
    };
  }
  return session;
}

export function selectWing(
  session: WingSession,
  wing: WingId,
): { session: WingSession; pathname: string } {
  const candidate = session.lastPath[wing];
  const pathname = isUsableLastPath(candidate, wing)
    ? candidate
    : WING_DEFAULTS[wing];
  return {
    session: { ...session, active: wing },
    pathname,
  };
}
