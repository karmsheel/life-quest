/**
 * The two facts the composer needs to know about a review interview.
 *
 * A review's cadence pages are the one place the app starts with the screen
 * *out* of context: the interview is about the period the operator lived, and
 * the page they are looking at is the report being written, not evidence about
 * it. The companion already receives that period's pack, daily notes included;
 * quoting the rendered page on top of it would put the report's own chrome back
 * in front of the model and say nothing the pack does not.
 *
 * The second fact is which chat is an interview at all. A chat id is bound to a
 * review by the engine's own index (`review.json` per notebook), not by the
 * route: the operator can open the same interview while looking at the
 * Dashboard, and it is still the review's chat. So the composer resolves the id
 * against the vault snapshot it already holds rather than guessing from the
 * page or from the local session icon.
 *
 * Everything here is pure. The visible half — the page pill's default, the
 * context tray, and the turn that is actually sent — is the `review-context`
 * E2E rig's job.
 */
import type { ReviewCadence, VaultSnapshot } from "@lifequest/vault-core";

/** The Review wing's five cadence pages, in rail order. */
export const REVIEW_CADENCE_ROUTES = [
  "/review/daily",
  "/review/weekly",
  "/review/monthly",
  "/review/quarterly",
  "/review/yearly",
] as const;

/** The cadence's name as the rail and the review page write it. */
export const REVIEW_CADENCE_LABEL: Record<ReviewCadence, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

/** A route as it is compared: one leading slash, no trailing slash, no query. */
function normalizeRoute(pathname: string): string {
  const bare = (pathname.split("?")[0] ?? "").split("#")[0] ?? "";
  if (!bare || bare === "/") return "/";
  return bare.endsWith("/") ? bare.slice(0, -1) : bare;
}

/**
 * Whether this route is one of the five review cadence pages.
 *
 * Analytics is deliberately not one: its matrix is a page the operator asks
 * questions *about*, so it keeps the ordinary default. Only the pages that
 * open an interview start out of context.
 */
export function isReviewCadenceRoute(pathname: string): boolean {
  const route = normalizeRoute(pathname);
  return (REVIEW_CADENCE_ROUTES as readonly string[]).includes(route);
}

/**
 * Whether the page in front of the operator rides the next turn by default.
 *
 * This is the one rule both the dock's navigation effect and its first paint
 * ask, so a review page cannot start "on" for a frame and then flip.
 */
export function defaultPageContextOn(pathname: string): boolean {
  return !isReviewCadenceRoute(pathname);
}

/** The review a chat is bound to, as the engine's index has it. */
export type BoundReview = {
  cadence: ReviewCadence;
  period: string;
  scope: string;
};

/**
 * The review whose scope names this chat, or null for an ordinary conversation.
 *
 * The index is the authority because the binding survives restarts and vault
 * reloads: `sessionIcons` only says a chat was started by a review, and the
 * route says which page is open now, neither of which is the same question.
 */
export function boundReviewFor(
  snapshot: Pick<VaultSnapshot, "reviews"> | null,
  sessionId: string | null,
): BoundReview | null {
  if (!snapshot || !sessionId) return null;
  for (const entry of snapshot.reviews) {
    for (const [scope, state] of Object.entries(entry.scopes)) {
      if (state.sessionId === sessionId) {
        return { cadence: entry.cadence, period: entry.period, scope };
      }
    }
  }
  return null;
}

/**
 * The slice of the journal the review pack actually carries.
 *
 * The window's own read has already dropped the days the pack drops (a future
 * day, an empty hand-edited note, an unreadable file). What is left is capped:
 * a long period's pack keeps the most recent `cap` days rather than a year of
 * prose (the cap lives in `period-pack.ts` and is exported from the shared
 * types). The chip has to say the same thing the pack does: the latest days are
 * in context, and the total is still named so the operator can see what was
 * left out.
 */
export function journalContextWindow(
  dates: readonly string[],
  cap: number,
): { sent: string[]; total: number; truncated: boolean } {
  const total = dates.length;
  const max = Math.max(0, Math.trunc(cap));
  return {
    sent: total > max ? dates.slice(total - max) : [...dates],
    total,
    truncated: total > max,
  };
}
