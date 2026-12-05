import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  projectConnectedPack,
  projectConnectedReview,
  projectConnectedReviewBody,
  reviewHeadingSlugs,
  type ConnectedGrant,
  type PeriodPack,
  type ReviewPageSummary,
  type ReviewRecord,
} from "@lifequest/vault-core";

/**
 * The connected-agent review projection, on its own.
 *
 * The gate redacts three things from a review: the scopes it names, its body,
 * and the notebook's page inventory. The first two were covered by the tool
 * door's own tests; the inventory rode along in the compatibility record's
 * `pages` and in the period pack's `reviewPages`, so an agent granted one area
 * was handed every other area's page — the existence the gate's NOT_FOUND
 * answers are meant to hide. These checks pin all three to the assignment.
 */

const GRANT: ConnectedGrant = {
  agentId: "agent-1",
  name: "Coach",
  access: "read",
  domainSlugs: ["health"],
  schedule: false,
};
const HEADINGS = reviewHeadingSlugs([
  { slug: "health", meta: { name: "Health" } },
  { slug: "financial", meta: { name: "Financial" } },
  { slug: "career", meta: { name: "Career" } },
]);

function page(scope: string, status: "draft" | "done" = "draft"): ReviewPageSummary {
  return {
    scope,
    title: `${scope} page`,
    status,
    sessionId: `session-${scope}`,
    rev: 3,
    updatedAt: "2026-11-20T10:00:00.000Z",
    chars: 1200,
  };
}

function record(overrides: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    cadence: "weekly",
    period: "2026-W46",
    weekStartDay: "monday",
    locked: false,
    updatedAt: "2026-11-20T10:00:00.000Z",
    title: "W46 Review: 9-15 Nov '26",
    scopes: {
      overall: { status: "draft", sessionId: "session-overall" },
      health: { status: "done", sessionId: "session-health" },
      financial: { status: "draft", sessionId: "session-financial" },
    },
    bodyMarkdown: [
      "# W46 Review: 9-15 Nov '26",
      "",
      "The operator's own cross-domain preamble.",
      "",
      "## Financial",
      "",
      "### Keep",
      "",
      "Paid the card off.",
      "",
      "## Health",
      "",
      "### Keep",
      "",
      "Slept seven hours.",
    ].join("\n"),
    rev: 11,
    notebookRev: 11,
    pages: [page("overall"), page("health", "done"), page("financial")],
    ...overrides,
  };
}

describe("connected review projection", () => {
  it("keeps only the assigned area's page summary", () => {
    const projected = projectConnectedReview(record(), GRANT, HEADINGS);
    assert.deepEqual(
      projected.pages?.map((p) => p.scope),
      ["health"],
    );
    // The read dropped the other scopes; the inventory has to agree with it.
    assert.deepEqual(Object.keys(projected.scopes), ["health"]);
  });

  it("leaves a legacy record without a page list alone", () => {
    const projected = projectConnectedReview(record({ pages: undefined }), GRANT, HEADINGS);
    assert.equal(projected.pages, undefined);
  });

  it("still redacts the body to the assigned section", () => {
    const body = projectConnectedReviewBody(record().bodyMarkdown, GRANT, HEADINGS);
    assert.match(body, /## Health/);
    assert.match(body, /Slept seven hours\./);
    assert.doesNotMatch(body, /## Financial/);
    assert.doesNotMatch(body, /Paid the card off\./);
    assert.doesNotMatch(body, /cross-domain preamble/);
  });
});

describe("connected period pack projection", () => {
  function pack(overrides: Partial<PeriodPack> = {}): PeriodPack {
    return {
      cadence: "weekly",
      period: "2026-W46",
      scope: "health",
      bounds: { start: "2026-11-09", end: "2026-11-15" },
      log: [],
      tasks: [],
      goals: [],
      liveDays: [],
      events: [],
      previousReview: record(),
      reviewPages: [page("overall"), page("health", "done"), page("financial")],
      dailyNotes: [],
      domainSections: [{ slug: "financial", name: "Financial", status: "done", body: "x" }],
      missingSources: [],
      truncated: false,
      ...overrides,
    };
  }

  it("cuts the notebook inventory to the assignment", () => {
    const projected = projectConnectedPack(pack(), GRANT);
    assert.deepEqual(
      projected.reviewPages?.map((p) => p.scope),
      ["health"],
    );
  });

  it("keeps the rest of the redaction in place", () => {
    const projected = projectConnectedPack(pack(), GRANT);
    assert.equal(projected.previousReview, null);
    assert.deepEqual(projected.domainSections, []);
    assert.deepEqual(projected.dailyNotes, []);
    assert.deepEqual(projected.tasks, []);
    assert.deepEqual(projected.liveDays, []);
  });
});
