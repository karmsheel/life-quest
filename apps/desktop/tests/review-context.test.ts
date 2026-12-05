import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VaultSnapshot } from "@lifequest/vault-core";
import {
  boundReviewFor,
  defaultPageContextOn,
  isReviewCadenceRoute,
  journalContextWindow,
} from "../src/lib/review-context.ts";

/**
 * The two rules the review composer turns on, unit-tested where they are pure:
 * which routes start with the page out of context, and which chat is a review
 * interview. The visible half — the pill, the journal chip and the turn that is
 * actually sent — is the `review-context` E2E rig's job.
 */

const REVIEW_ROUTES = [
  "/review/daily",
  "/review/weekly",
  "/review/monthly",
  "/review/quarterly",
  "/review/yearly",
];

const SNAPSHOT = {
  reviews: [
    {
      cadence: "weekly",
      period: "2026-W45",
      locked: false,
      scopes: {
        overall: { status: "draft", sessionId: "session-overall" },
        health: { status: "draft", sessionId: "session-health" },
        financial: { status: "draft", sessionId: null },
      },
    },
    {
      cadence: "monthly",
      period: "2026-11",
      locked: false,
      scopes: {
        overall: { status: "done", sessionId: "session-month" },
      },
    },
  ],
} as unknown as Pick<VaultSnapshot, "reviews">;

describe("review context", () => {
  it("marks exactly the five cadence pages as the review wing's defaults", () => {
    for (const route of REVIEW_ROUTES) {
      assert.equal(isReviewCadenceRoute(route), true, route);
      assert.equal(defaultPageContextOn(route), false, route);
    }
  });

  it("normalises a route the way the address bar writes one", () => {
    assert.equal(isReviewCadenceRoute("/review/weekly/"), true);
    assert.equal(isReviewCadenceRoute("/review/weekly?period=2026-W45"), true);
    assert.equal(isReviewCadenceRoute("/review/weekly#document"), true);
    assert.equal(isReviewCadenceRoute("/REVIEW/WEEKLY"), false);
  });

  it("leaves Analytics and every other page on by default", () => {
    for (const route of [
      "/review/analytics",
      "/review",
      "/review/weekly-notes",
      "/home",
      "/goals",
      "/",
    ]) {
      assert.equal(isReviewCadenceRoute(route), false, route);
      assert.equal(defaultPageContextOn(route), true, route);
    }
  });

  it("finds the bound review by the chat's own session id", () => {
    assert.deepEqual(boundReviewFor(SNAPSHOT, "session-overall"), {
      cadence: "weekly",
      period: "2026-W45",
      scope: "overall",
    });
    assert.deepEqual(boundReviewFor(SNAPSHOT, "session-health"), {
      cadence: "weekly",
      period: "2026-W45",
      scope: "health",
    });
    assert.deepEqual(boundReviewFor(SNAPSHOT, "session-month"), {
      cadence: "monthly",
      period: "2026-11",
      scope: "overall",
    });
  });

  it("answers null for a chat that is not an interview, and for no vault", () => {
    assert.equal(boundReviewFor(SNAPSHOT, "session-other"), null);
    assert.equal(boundReviewFor(SNAPSHOT, null), null);
    assert.equal(boundReviewFor(null, "session-overall"), null);
  });

  it("sends the most recent journal days when the period is longer than the cap", () => {
    const dates = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"];
    assert.deepEqual(journalContextWindow(dates, 4), {
      sent: dates,
      total: 4,
      truncated: false,
    });
    assert.deepEqual(journalContextWindow(dates, 2), {
      sent: ["2026-01-03", "2026-01-04"],
      total: 4,
      truncated: true,
    });
  });
});
