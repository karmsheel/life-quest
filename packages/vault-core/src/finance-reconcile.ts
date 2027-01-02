/**
 * Reconciles unreconciled Manual captures (`finance:manual-captures`) against
 * imported bank statement rows (`finance:transactions`).
 *
 * Invariants:
 *  - Statement import is the only writer into `finance:transactions`; this
 *    reconciler NEVER writes to `finance:transactions`.
 *  - Captures are notes, not ledger entries, so reconciliation updates
 *    `finance:manual-captures` directly and NEVER files a Decision.
 *  - The original captured `amount` is NEVER overwritten; `matched_amount`
 *    records the bank statement truth alongside `matched_transaction`,
 *    `recon_status: "matched"`, `recon_note`, and `reconciled_on`.
 *  - Matching is strictly one-to-one across both the current run and all
 *    previously reconciled captures: one statement row reconciles at most one
 *    capture, so two Rs95 breakfasts on different days never collapse onto the
 *    same statement row.
 */
import { isCalendarDate } from "./calendar-date.ts";
import { openLiveDomain } from "./area-fence.ts";
import { listRows, readRegistry, upsertRow } from "./domain-databases.ts";
import { ensureManualCapturesDatabase } from "./finance-kit.ts";
import { appendLog } from "./log.ts";
import { todayLocalIso } from "./map/public.ts";
import {
  FINANCE_DB_IDS,
  FINANCE_DOMAIN_SLUG,
  FINANCE_KIT_ID,
  type Actor,
  type DatabaseRow,
  type ReconcileManualCapturesResult,
  type ReconcileMatch,
  type Result,
} from "./types.ts";

/** Default date window: same day or one day either side (±1 day). */
export const RECONCILE_DATE_WINDOW_DAYS = 1;

/**
 * Default amount tolerance: at least 1.00 unit (minor rounding/tips) or 2% of
 * the statement amount, whichever is larger.
 */
export const RECONCILE_AMOUNT_TOLERANCE_ABS = 1;
export const RECONCILE_AMOUNT_TOLERANCE_PCT = 0.02;

const MS_PER_DAY = 86_400_000;
const FLOAT_EPSILON = 1e-9;

export type ReconcileManualCapturesOptions = {
  /** YYYY-MM-DD stamped into `reconciled_on`. Defaults to local today. */
  reconciledOn?: string;
  /** Maximum calendar-day distance between capture and statement date. Defaults to 1. */
  dateWindowDays?: number;
  /**
   * Optional explicit absolute tolerance. When omitted, uses
   * `Math.max(RECONCILE_AMOUNT_TOLERANCE_ABS, Math.abs(txnAmount) * RECONCILE_AMOUNT_TOLERANCE_PCT)`.
   */
  amountTolerance?: number;
  /** Optional actor recorded on the life-log summary. */
  actor?: Actor | null;
};

type ReconcileCandidate = {
  capture: DatabaseRow;
  captureDate: string;
  captureAmount: number;
  txn: DatabaseRow;
  txnDate: string;
  txnAmount: number;
  signedDayOffset: number;
  dateDiffDays: number;
  amountDiff: number;
  payeeScore: number;
};

function utcDayNumber(iso: string): number | null {
  if (!isCalendarDate(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(y!, m! - 1, d!) / MS_PER_DAY);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function tokenize(text: unknown): Set<string> {
  if (typeof text !== "string" || !text.trim()) return new Set();
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((t) => t.length >= 2);
  return new Set(tokens);
}

function payeeOverlapScore(capture: DatabaseRow, txn: DatabaseRow): number {
  const capTokens = new Set<string>([
    ...tokenize(capture.cells.payee),
    ...tokenize(capture.cells.description),
  ]);
  if (capTokens.size === 0) return 0;
  const txnTokens = new Set<string>([
    ...tokenize(txn.cells.payee),
    ...tokenize(txn.cells.notes),
  ]);
  if (txnTokens.size === 0) return 0;
  let shared = 0;
  for (const token of capTokens) {
    if (txnTokens.has(token)) shared += 1;
  }
  return shared / Math.max(capTokens.size, txnTokens.size);
}

function allowedTolerance(txnAmount: number, override?: number): number {
  if (typeof override === "number" && Number.isFinite(override) && override >= 0) {
    return override;
  }
  return Math.max(
    RECONCILE_AMOUNT_TOLERANCE_ABS,
    Math.abs(txnAmount) * RECONCILE_AMOUNT_TOLERANCE_PCT,
  );
}

function buildReconNote(
  existingNote: unknown,
  candidate: ReconcileCandidate,
): string | null {
  if (typeof existingNote === "string" && existingNote.trim().length > 0) {
    return existingNote.trim();
  }
  const parts: string[] = [];
  if (candidate.dateDiffDays > 0) {
    const sign = candidate.signedDayOffset > 0 ? "+" : "";
    parts.push(`Statement dated ${candidate.txnDate} (${sign}${candidate.signedDayOffset}d)`);
  }
  if (candidate.amountDiff > FLOAT_EPSILON) {
    parts.push(
      `Amount diff ${round2(candidate.amountDiff)} (captured ${candidate.captureAmount}, matched ${candidate.txnAmount})`,
    );
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

/**
 * Pure one-to-one matcher: returns the matched pairs for unreconciled captures
 * against unclaimed statement rows. Exported for testing and inspection.
 */
export function matchCapturesToTransactions(
  captureRows: readonly DatabaseRow[],
  transactionRows: readonly DatabaseRow[],
  options: {
    reconciledOn: string;
    dateWindowDays?: number;
    amountTolerance?: number;
  },
): {
  scanned: number;
  alreadyReconciled: number;
  unmatched: number;
  matches: Array<{ capture: DatabaseRow; match: ReconcileMatch }>;
} {
  const dateWindowDays =
    typeof options.dateWindowDays === "number" &&
    Number.isInteger(options.dateWindowDays) &&
    options.dateWindowDays >= 0
      ? options.dateWindowDays
      : RECONCILE_DATE_WINDOW_DAYS;

  // Any statement row already linked to a reconciled capture is permanently
  // claimed so a later run can never reuse it.
  const alreadyClaimedTxnIds = new Set<string>();
  let alreadyReconciled = 0;
  const unreconciledCaptures: Array<{
    row: DatabaseRow;
    date: string;
    day: number;
    amount: number;
  }> = [];

  for (const row of captureRows) {
    const status = row.cells.recon_status;
    if (status === "matched") {
      alreadyReconciled += 1;
      const matchedId = row.cells.matched_transaction;
      if (typeof matchedId === "string" && matchedId.length > 0) {
        alreadyClaimedTxnIds.add(matchedId);
      }
      continue;
    }
    // Only walk unreconciled captures (treat missing/null status as unreconciled).
    if (status !== "unreconciled" && status !== null && status !== undefined && status !== "") {
      continue;
    }
    const date = row.cells.date;
    const amount = row.cells.amount;
    if (typeof date !== "string" || typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) {
      continue;
    }
    const day = utcDayNumber(date);
    if (day === null) continue;
    unreconciledCaptures.push({ row, date, day, amount });
  }

  const eligibleTxns: Array<{
    row: DatabaseRow;
    date: string;
    day: number;
    amount: number;
  }> = [];
  for (const txn of transactionRows) {
    if (alreadyClaimedTxnIds.has(txn.id)) continue;
    const date = txn.cells.date;
    const amount = txn.cells.amount;
    if (typeof date !== "string" || typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) {
      continue;
    }
    const day = utcDayNumber(date);
    if (day === null) continue;
    eligibleTxns.push({ row: txn, date, day, amount });
  }

  // Score every valid (capture, transaction) edge.
  const candidates: ReconcileCandidate[] = [];
  for (const cap of unreconciledCaptures) {
    for (const txn of eligibleTxns) {
      // Never match an expense against an inflow (e.g., refund).
      if ((cap.amount < 0 && txn.amount > 0) || (cap.amount > 0 && txn.amount < 0)) {
        continue;
      }
      const signedDayOffset = txn.day - cap.day;
      const dateDiffDays = Math.abs(signedDayOffset);
      if (dateDiffDays > dateWindowDays) continue;

      const amountDiff = Math.abs(cap.amount - txn.amount);
      const tolerance = allowedTolerance(txn.amount, options.amountTolerance);
      if (amountDiff > tolerance + FLOAT_EPSILON) continue;

      candidates.push({
        capture: cap.row,
        captureDate: cap.date,
        captureAmount: cap.amount,
        txn: txn.row,
        txnDate: txn.date,
        txnAmount: txn.amount,
        signedDayOffset,
        dateDiffDays,
        amountDiff,
        payeeScore: payeeOverlapScore(cap.row, txn.row),
      });
    }
  }

  // Global best-first order: exact amount, then exact date, then payee match,
  // then deterministic calendar/id order. Prevents a ±1-day capture from
  // stealing a same-day statement row regardless of insertion order.
  candidates.sort((a, b) => {
    const aCents = Math.round(a.amountDiff * 100);
    const bCents = Math.round(b.amountDiff * 100);
    if (aCents !== bCents) return aCents - bCents;
    if (a.dateDiffDays !== b.dateDiffDays) return a.dateDiffDays - b.dateDiffDays;
    if (a.payeeScore !== b.payeeScore) return b.payeeScore - a.payeeScore;
    if (a.captureDate !== b.captureDate) return a.captureDate.localeCompare(b.captureDate);
    if (a.capture.createdAt !== b.capture.createdAt) {
      return a.capture.createdAt.localeCompare(b.capture.createdAt);
    }
    if (a.capture.id !== b.capture.id) return a.capture.id.localeCompare(b.capture.id);
    return a.txn.id.localeCompare(b.txn.id);
  });

  // Strict one-to-one assignment.
  const matchedCaptureIds = new Set<string>();
  const claimedTxnIds = new Set<string>(alreadyClaimedTxnIds);
  const matches: Array<{ capture: DatabaseRow; match: ReconcileMatch }> = [];

  for (const candidate of candidates) {
    if (matchedCaptureIds.has(candidate.capture.id)) continue;
    if (claimedTxnIds.has(candidate.txn.id)) continue;

    matchedCaptureIds.add(candidate.capture.id);
    claimedTxnIds.add(candidate.txn.id);

    matches.push({
      capture: candidate.capture,
      match: {
        captureId: candidate.capture.id,
        transactionId: candidate.txn.id,
        capturedDate: candidate.captureDate,
        transactionDate: candidate.txnDate,
        capturedAmount: candidate.captureAmount,
        matchedAmount: candidate.txnAmount,
        dateDiffDays: candidate.dateDiffDays,
        amountDiff: round2(candidate.amountDiff),
        reconNote: buildReconNote(candidate.capture.cells.recon_note, candidate),
        reconciledOn: options.reconciledOn,
      },
    });
  }

  return {
    scanned: unreconciledCaptures.length,
    alreadyReconciled,
    unmatched: unreconciledCaptures.length - matches.length,
    matches,
  };
}

/**
 * Walk unreconciled Manual captures, match each one-to-one against imported
 * `finance:transactions` rows on the same date or ±1 day within tolerance, and
 * write `matched_transaction`, `matched_amount`, `recon_status: "matched"`,
 * `recon_note`, and `reconciled_on` on each matched capture without altering
 * the original captured `amount` or filing any Decision.
 */
export async function reconcileManualCaptures(
  root: string,
  options: ReconcileManualCapturesOptions = {},
): Promise<Result<ReconcileManualCapturesResult>> {
  const finArea = await openLiveDomain(root, FINANCE_DOMAIN_SLUG);
  if (!finArea.ok) return finArea;

  try {
    const registry = await readRegistry(finArea.value.paths.registry);
    if (!registry.installedKits.includes(FINANCE_KIT_ID)) {
      return { ok: false, error: "Install the Finance kit first" };
    }

    const ensured = await ensureManualCapturesDatabase(root);
    if (!ensured.ok) return { ok: false, error: ensured.error };

    const reconciledOn =
      typeof options.reconciledOn === "string" && isCalendarDate(options.reconciledOn)
        ? options.reconciledOn
        : todayLocalIso();

    const [capturesRes, txnsRes] = await Promise.all([
      listRows(root, FINANCE_DOMAIN_SLUG, FINANCE_DB_IDS.manualCaptures),
      listRows(root, FINANCE_DOMAIN_SLUG, FINANCE_DB_IDS.transactions),
    ]);
    if (!capturesRes.ok) return capturesRes;
    if (!txnsRes.ok) return txnsRes;

    const planned = matchCapturesToTransactions(capturesRes.value, txnsRes.value, {
      reconciledOn,
      ...(options.dateWindowDays !== undefined
        ? { dateWindowDays: options.dateWindowDays }
        : {}),
      ...(options.amountTolerance !== undefined
        ? { amountTolerance: options.amountTolerance }
        : {}),
    });

    const writtenMatches: ReconcileMatch[] = [];
    for (const { capture, match } of planned.matches) {
      // Keep the original captured amount (and every other captured field)
      // untouched; only update the reconciliation columns.
      const nextCells: Record<string, unknown> = {
        ...capture.cells,
        recon_status: "matched",
        matched_transaction: match.transactionId,
        matched_amount: match.matchedAmount,
        recon_note: match.reconNote,
        reconciled_on: match.reconciledOn,
      };
      const updated = await upsertRow(
        root,
        FINANCE_DOMAIN_SLUG,
        FINANCE_DB_IDS.manualCaptures,
        { id: capture.id, cells: nextCells },
      );
      if (!updated.ok) return updated;
      writtenMatches.push(match);
    }

    if (writtenMatches.length > 0) {
      await appendLog(root, {
        domainSlug: FINANCE_DOMAIN_SLUG,
        type: "finance.captures.reconciled",
        summary: `Reconciled ${writtenMatches.length} of ${planned.scanned} manual capture${planned.scanned === 1 ? "" : "s"}`,
        payload: {
          scanned: planned.scanned,
          matched: writtenMatches.length,
          unmatched: planned.unmatched,
          reconciledOn,
          matches: writtenMatches.map((m) => ({
            captureId: m.captureId,
            transactionId: m.transactionId,
            capturedAmount: m.capturedAmount,
            matchedAmount: m.matchedAmount,
          })),
        },
        actor: options.actor ?? null,
      });
    }

    return {
      ok: true,
      value: {
        scanned: planned.scanned,
        matched: writtenMatches.length,
        unmatched: planned.unmatched,
        alreadyReconciled: planned.alreadyReconciled,
        matches: writtenMatches,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
