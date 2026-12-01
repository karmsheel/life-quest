import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  createDomain,
  createVault,
  currentPeriod,
  defineMetric,
  ensureNoteboxMetrics,
  ensureReview,
  executeMetricsTool,
  getAnalyticsMatrix,
  getMetricsSummary,
  listMetricDefinitions,
  logMetric,
  periodBounds,
  prepopulateReview,
  renderMetricFigure,
  unlockDomain,
  vaultPaths,
} from "@lifequest/vault-core";
import type {
  AnalyticsMatrix,
  AnalyticsMetricRow,
  MetricSummary,
  SignalRecord,
  SignalStatus,
  SignalType,
} from "@lifequest/vault-core";

/**
 * The Notebox as a metric source, end to end, against a real vault on disk:
 * captures written as the chain's own JSON records, counted through the same
 * `getMetricsSummary` a review figure and the Analytics matrix read.
 *
 * Runs with `node --experimental-strip-types --test tests/notebox-metrics-e2e.test.ts`,
 * so it needs no Electron, no dev server and no window. Every assertion is
 * against the shipped engine, never a mock.
 *
 * ── How this can fail (written before the assertions) ────────────────────────
 *
 *  1. A wrong window: a capture from the previous week leaking into this
 *     week's count, or a capture outside both windows counted at all.
 *  2. A timestamp read in UTC instead of the operator's day: a capture stamped
 *     near midnight would land in the wrong period.
 *  3. A kind read from the signal `type` instead of its attachment: a picture
 *     counted as text, or four "text" captures for four different kinds.
 *  4. A status filter reading the window's own state: "still open" must count
 *     the captures from this period whose CURRENT status is inbox/triaged/acting,
 *     so a capture triaged to done after the fact leaves the count.
 *  5. Area scope counting the whole vault: an Intellectual metric must not count
 *     Health's captures, and unfiled captures belong to Life, not to an area.
 *  6. Zero printed as "no data": a signals count is complete, so a window with
 *     none is a real 0 (unlike a logged metric's null).
 *  7. A figure that hides its provenance: the printed source must say the
 *     Notebox and which scope it counted.
 *  8. A fold that is not a count: sum/avg/last on signals must be refused, and a
 *     signals definition must refuse a spec or a database column.
 *  9. `log_metric` accepting a signals definition, which would invent rows the
 *     chain does not have.
 * 10. The Analytics matrix disagreeing with the summary: same definitions, one
 *     number per window, and a delta between the two displayed values.
 * 11. The shipped set not idempotent: a second install must create nothing and
 *     report the same six ids as existing, and it must not overwrite a
 *     definition the operator changed.
 * 12. The review Start not writing the Notebox figures: the area page must
 *     carry the six markers and the operator's own prose must survive.
 * 13. An artifact written by a failing run: the artifact exists only after
 *     every assertion held.
 */

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = path.join(desktopRoot, "e2e/artifacts/notebox-metrics.json");
const ACTOR = { type: "user", id: "operator", name: "Operator" } as const;

/** A past Monday, so the review window is open and the period is stable. */
const PERIOD = "2026-10-12";
const PREVIOUS_PERIOD = "2026-10-05";
const WINDOW_START = "2026-10-12";
const WINDOW_END = "2026-10-18";
const PREVIOUS_START = "2026-10-05";
const PREVIOUS_END = "2026-10-11";

const TEXT = "The idea I keep circling: write the book down in public.";
const LINK = "https://example.com/reading-list";
const UUID = "00000000-0000-4000-8000-000000000001";

type CaptureFixture = {
  id: string;
  /** Local wall-clock date, written without a zone so the day is never in doubt. */
  day: string;
  domainSlug: string | null;
  type?: SignalType;
  status?: SignalStatus;
  attachment?: SignalRecord["attachment"];
};

/**
 * Write one capture exactly as the chain stores it. The rig bypasses
 * `createSignal` for one reason only: a capture is stamped "now", and this test
 * needs captures on chosen days to prove the window. The record shape is the
 * same one `parseSignalRecord` enforces on every read.
 */
function writeCapture(root: string, fixture: CaptureFixture): void {
  const record: SignalRecord = {
    id: fixture.id,
    createdAt: `${fixture.day}T12:00:00.000`,
    updatedAt: `${fixture.day}T12:00:00.000`,
    deletedAt: null,
    type: fixture.type ?? "thought",
    source: "manual",
    sourceRef: null,
    title: null,
    body: fixture.attachment?.kind === "link" ? "" : TEXT,
    domainSlug: fixture.domainSlug,
    projectId: null,
    status: fixture.status ?? "inbox",
    priority: null,
    capturedFrom: null,
    attachment: fixture.attachment ?? null,
  };
  const file = vaultPaths(root).signalChainJson(fixture.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

function summaryFor(
  summaries: readonly MetricSummary[],
  id: string,
): MetricSummary {
  const summary = summaries.find((candidate) => candidate.id === id);
  assert.ok(summary, `the summary has no ${id} metric`);
  return summary!;
}

function rowFor(matrix: AnalyticsMatrix, metricId: string): AnalyticsMetricRow {
  const row = matrix.rows.find((candidate) => candidate.metricId === metricId);
  assert.ok(row, `the matrix has no ${metricId} row`);
  return row!;
}

describe("notebox metrics e2e", () => {
  it("counts captures from the chain into figures, the matrix and the shipped set", async () => {
    fs.rmSync(ARTIFACT, { force: true });
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lq-notebox-"));
    const vaultRoot = path.join(workDir, "vault");
    const checks: Record<string, unknown> = {};

    try {
      const created = await createVault(vaultRoot, "Notebox Rig");
      assert.equal(created.ok, true, "the rig could not create a vault");
      const intellectual = await createDomain(vaultRoot, {
        name: "Intellectual",
        slug: "intellectual",
      });
      assert.equal(
        intellectual.ok,
        true,
        `the rig could not create the Intellectual area: ${intellectual.ok ? "" : intellectual.error}`,
      );
      const health = await unlockDomain(vaultRoot, "health");
      assert.equal(health.ok, true, "the rig could not unlock health");

      // Two weeks of captures: this review's window and the one before it, every
      // kind, every state, plus one capture outside both windows.
      const fixtures: CaptureFixture[] = [
        // this period — 4 vault-wide: text, picture, file, link
        { id: "c-text", day: WINDOW_START, domainSlug: "intellectual", status: "inbox" },
        {
          id: "c-picture",
          day: WINDOW_END,
          domainSlug: "intellectual",
          status: "done",
          attachment: {
            kind: "image",
            relPath: `.lifequest/signal-chain/files/${UUID}.png`,
            name: "whiteboard.png",
            mime: "image/png",
            width: 640,
            height: 480,
          },
        },
        {
          id: "c-file",
          day: WINDOW_END,
          domainSlug: "intellectual",
          status: "triaged",
          attachment: {
            kind: "file",
            relPath: `.lifequest/signal-chain/files/${UUID}.pdf`,
            name: "paper.pdf",
            mime: "application/pdf",
            size: 1024,
          },
        },
        {
          id: "c-link",
          day: WINDOW_START,
          domainSlug: "health",
          status: "inbox",
          attachment: { kind: "link", url: LINK },
        },
        // the period before — 2 vault-wide: text (still open) and a dropped picture
        { id: "c-prev-text", day: PREVIOUS_START, domainSlug: "intellectual", status: "inbox" },
        {
          id: "c-prev-picture",
          day: PREVIOUS_END,
          domainSlug: null,
          status: "dropped",
          attachment: {
            kind: "image",
            relPath: `.lifequest/signal-chain/files/${UUID}.jpg`,
            name: "poster.jpg",
            mime: "image/jpeg",
            width: 300,
            height: 400,
          },
        },
        // outside the reviewed window and its predecessor
        { id: "c-outside", day: "2026-10-25", domainSlug: "intellectual", status: "inbox" },
      ];
      for (const fixture of fixtures) writeCapture(vaultRoot, fixture);

      // Two captures in the CURRENT week, so the Analytics matrix (whose newest
      // column is this week, not the reviewed one) has a number of its own to
      // print.
      const nowWeek = currentPeriod("weekly", "monday");
      const nowBounds = periodBounds("weekly", nowWeek, "monday");
      assert.equal(nowBounds.ok, true, "the rig could not bound the current week");
      const nowStart = nowBounds.ok ? nowBounds.value.start : "";
      const nowEnd = nowBounds.ok ? nowBounds.value.end : "";
      writeCapture(vaultRoot, {
        id: "c-now-text",
        day: nowStart,
        domainSlug: "intellectual",
        status: "inbox",
      });
      writeCapture(vaultRoot, {
        id: "c-now-link",
        day: nowEnd,
        domainSlug: "health",
        status: "done",
        attachment: { kind: "link", url: LINK },
      });

      // ── definitions: total, kinds, still-open and an area-scoped one ──────
      const definitions = [
        {
          id: "captures",
          label: "Notebox captures",
          signalScope: "vault" as const,
        },
        {
          id: "text-captures",
          label: "Text captures",
          signalScope: "vault" as const,
          signalKinds: ["text" as const],
        },
        {
          id: "pictures",
          label: "Picture captures",
          signalScope: "vault" as const,
          signalKinds: ["image" as const],
        },
        {
          id: "open-captures",
          label: "Still-open captures",
          signalScope: "vault" as const,
          signalStatuses: ["inbox", "triaged", "acting"] as const,
        },
        {
          id: "area-captures",
          label: "Captures filed to Intellectual",
          signalScope: "area" as const,
        },
        {
          id: "no-notices",
          label: "Notice captures",
          signalScope: "vault" as const,
          signalTypes: ["notice" as SignalType],
        },
      ];
      for (const definition of definitions) {
        const written = await defineMetric(vaultRoot, "intellectual", {
          id: definition.id,
          label: definition.label,
          unit: "captures",
          source: "signals",
          aggregation: "count",
          ...definition,
        }, ACTOR);
        assert.equal(
          written.ok,
          true,
          `defineMetric(${definition.id}) failed: ${written.ok ? "" : written.error}`,
        );
      }

      // ── the summary: windows, kinds, statuses, scope and the honest zero ──
      const summary = await getMetricsSummary(vaultRoot, "intellectual", {
        cadence: "weekly",
        period: PERIOD,
      });
      assert.equal(summary.ok, true, `getMetricsSummary failed: ${summary.ok ? "" : summary.error}`);
      const metrics = summary.ok ? summary.value.metrics : [];
      const total = summaryFor(metrics, "captures");
      assert.deepEqual(
        [total.value, total.previousValue, total.delta],
        [4, 2, 2],
        "the total does not count 4 this week against 2 the week before",
      );
      assert.deepEqual(
        [total.window, total.previousWindow],
        [
          { start: WINDOW_START, end: WINDOW_END },
          { start: PREVIOUS_START, end: PREVIOUS_END },
        ],
        "the summary answered a different window",
      );
      assert.deepEqual(
        total.provenance,
        { databaseId: "signal-chain", signalScope: "vault" },
        "the provenance does not name the Notebox and its scope",
      );
      assert.equal(summaryFor(metrics, "text-captures").value, 1, "text captures");
      assert.equal(summaryFor(metrics, "pictures").value, 1, "picture captures");
      assert.equal(summaryFor(metrics, "open-captures").value, 3, "still-open captures");
      assert.equal(summaryFor(metrics, "area-captures").value, 3, "area-scoped captures");
      const notices = summaryFor(metrics, "no-notices");
      assert.deepEqual(
        [notices.value, notices.previousValue],
        [0, 0],
        "a signals metric must answer 0 for a quiet window, never null",
      );

      // ── a figure prints the count, its window, its as-of and its source ──
      const figure = renderMetricFigure(total);
      assert.match(figure, /\*\*Notebox captures\*\* · 2026-10-12 → 2026-10-18/);
      assert.match(figure, /4 captures/, "the figure does not print the count");
      assert.match(figure, /Source: the Notebox \(every area\)/, "the figure hides its source");
      const areaFigure = renderMetricFigure(summaryFor(metrics, "area-captures"));
      assert.match(
        areaFigure,
        /Source: the Notebox \(this area\)/,
        "the area-scoped figure does not say which scope it counted",
      );
      const zeroFigure = renderMetricFigure(notices);
      assert.match(zeroFigure, /0 captures/, "a quiet signals window must print 0, not the no-rows line");

      // ── the Analytics matrix reads the same definitions, not a second path ─
      const matrix = await getAnalyticsMatrix(vaultRoot, {
        cadence: "weekly",
        lens: "intellectual",
      });
      assert.equal(matrix.ok, true, `getAnalyticsMatrix failed: ${matrix.ok ? "" : matrix.error}`);
      if (matrix.ok) {
        const row = rowFor(matrix.value, "captures");
        assert.equal(row.source, "signals", "the matrix row lost its source");
        assert.equal(row.databaseId, null, "a signals row must not name a database");
        const currentColumn = row.cells[row.cells.length - 1];
        assert.ok(currentColumn, "the matrix drew no current column");
        assert.equal(
          currentColumn!.valueText,
          "2 captures",
          "the matrix's current cell does not count this week's captures",
        );
        assert.equal(currentColumn!.deltaText, "+2", "the matrix delta is not the displayed change");
        const zeroRow = rowFor(matrix.value, "no-notices");
        assert.equal(
          zeroRow.cells[zeroRow.cells.length - 1]?.valueText,
          "0 captures",
          "the matrix turned a real zero into the no-data marker",
        );
      }

      // ── refusals: the source is a count of captures, nothing else ─────────
      const refusals = await Promise.all([
        defineMetric(vaultRoot, "intellectual", {
          id: "bad-sum",
          label: "Sum of notes",
          unit: "captures",
          source: "signals",
          aggregation: "sum",
        }, ACTOR),
        defineMetric(vaultRoot, "intellectual", {
          id: "bad-kind",
          label: "Mystery captures",
          unit: "captures",
          source: "signals",
          aggregation: "count",
          signalKinds: ["video" as never],
        }, ACTOR),
        defineMetric(vaultRoot, "intellectual", {
          id: "bad-spec",
          label: "Specified captures",
          unit: "captures",
          source: "signals",
          aggregation: "count",
          spec: { databaseId: "metrics" } as never,
        }, ACTOR),
        defineMetric(vaultRoot, "intellectual", {
          id: "bad-column",
          label: "Column captures",
          unit: "captures",
          source: "signals",
          aggregation: "count",
          databaseId: "metrics",
          timeColumnId: "date",
        }, ACTOR),
      ]);
      assert.deepEqual(
        refusals.map((result) => result.ok),
        [false, false, false, false],
        "a signals definition accepted something it cannot count",
      );
      assert.match(
        refusals[0]?.ok === false ? refusals[0].error : "",
        /count only/i,
        "the sum refusal does not name the count rule",
      );
      const logged = await logMetric(vaultRoot, "intellectual", "captures", { value: 1 }, ACTOR);
      assert.equal(logged.ok, false, "log_metric accepted a signals definition");
      assert.match(
        logged.ok === false ? logged.error : "",
        /counts the Notebox/i,
        "the log refusal does not say why",
      );

      // ── the tools door carries the filter, not just the word "signals" ────
      const tool = await executeMetricsTool(vaultRoot, ACTOR, "define_metric", {
        domainSlug: "intellectual",
        id: "tool-links",
        label: "Link captures",
        unit: "captures",
        source: "signals",
        aggregation: "count",
        signalScope: "vault",
        signalKinds: ["link"],
      });
      assert.equal(
        "error" in tool,
        false,
        `define_metric refused a signals definition: ${JSON.stringify(tool).slice(0, 300)}`,
      );

      // ── the shipped set: six definitions, installed once, never overwritten ─
      const installed = await ensureNoteboxMetrics(vaultRoot, "intellectual", ACTOR);
      assert.equal(installed.ok, true, "the Notebox set did not install");
      if (installed.ok) {
        assert.equal(installed.value.created.length, 6, "the set did not create six definitions");
        assert.deepEqual(installed.value.problems, [], "the set reported problems on a fresh area");
      }
      const again = await ensureNoteboxMetrics(vaultRoot, "intellectual", ACTOR);
      assert.equal(again.ok, true, "the second install failed");
      if (again.ok) {
        assert.equal(again.value.created.length, 0, "the second install created definitions");
        assert.equal(again.value.existing.length, 6, "the second install did not see the six ids");
      }
      // The button installs into Life when no area lens is active; the base area
      // is a live area like any other and must take the same set.
      const lifeSet = await ensureNoteboxMetrics(vaultRoot, "life", ACTOR);
      assert.equal(lifeSet.ok, true, "the Notebox set did not install into the Life area");
      assert.equal(
        lifeSet.ok ? lifeSet.value.created.length : -1,
        6,
        "the Life area did not take the six definitions",
      );

      const listed = await listMetricDefinitions(vaultRoot, "intellectual");
      assert.equal(listed.ok, true, "the definitions could not be listed");
      const setIds = listed.ok
        ? listed.value.metrics
            .filter((definition) => definition.id.startsWith("notebox-"))
            .map((definition) => definition.id)
            .sort()
        : [];
      assert.deepEqual(
        setIds,
        [
          "notebox-1-captures",
          "notebox-2-text",
          "notebox-3-pictures",
          "notebox-4-files",
          "notebox-5-links",
          "notebox-6-open",
        ],
        "the shipped set's ids are not the six documented ones",
      );

      // ── Start writes the figures into the area page, beside the prose ─────
      const review = await ensureReview(vaultRoot, {
        cadence: "weekly",
        period: PERIOD,
        scope: "intellectual",
      });
      assert.equal(review.ok, true, `ensureReview failed: ${review.ok ? "" : review.error}`);
      const started = await prepopulateReview(vaultRoot, {
        cadence: "weekly",
        period: PERIOD,
        scope: "intellectual",
        actor: ACTOR,
      });
      assert.equal(started.ok, true, `prepopulateReview failed: ${started.ok ? "" : started.error}`);
      const pageFile = vaultPaths(vaultRoot).reviewPageMd("weekly", PERIOD, "intellectual");
      const page = fs.readFileSync(pageFile, "utf8");
      assert.match(page, /<!-- lifequest:metric:notebox-1-captures -->/, "the total figure has no marker");
      assert.match(page, /\*\*Notebox captures\*\*/, "the total figure is not on the page");
      assert.match(page, /4 captures/, "the figure on the page does not carry the count");
      assert.match(page, /the Notebox \(every area\)/, "the figure on the page hides its source");
      assert.match(page, /\*\*Text captures\*\*/, "the text-kinds figure is not on the page");
      assert.match(page, /\*\*Still-open captures\*\*/, "the still-open figure is not on the page");
      const second = await prepopulateReview(vaultRoot, {
        cadence: "weekly",
        period: PERIOD,
        scope: "intellectual",
        actor: ACTOR,
      });
      assert.equal(second.ok, true, "the second Start failed");
      const pageAgain = fs.readFileSync(pageFile, "utf8");
      assert.equal(
        pageAgain.match(/<!-- lifequest:metric:notebox-1-captures -->/g)?.length,
        1,
        "the second Start duplicated the figure block",
      );

      checks.captures = {
        current: total.value,
        previous: total.previousValue,
        delta: total.delta,
        figure,
        zeroFigure,
      };
      checks.definitions = definitions.map((definition) => definition.id);
      checks.refusals = refusals.map((result) => (result.ok ? "accepted" : result.error));
      checks.shippedSet = again.ok ? again.value : null;
      checks.page = {
        file: path.relative(vaultRoot, pageFile),
        figureBlocks: page.match(/<!-- lifequest:metric:/g)?.length ?? 0,
      };

      const report = {
        rig: "notebox-metrics",
        ranAt: new Date().toISOString(),
        vault: vaultRoot,
        period: PERIOD,
        checks,
      };
      fs.mkdirSync(path.dirname(ARTIFACT), { recursive: true });
      fs.writeFileSync(ARTIFACT, `${JSON.stringify(report, null, 2)}\n`);
      assert.equal(fs.existsSync(ARTIFACT), true, "the run wrote no artifact");
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
});
