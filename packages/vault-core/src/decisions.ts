import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWriteFile } from "./atomic-write.ts";
import { getDocument } from "./domain-documents.ts";
import { appendDoctrineRevision } from "./doctrine-history.ts";
import {
  libraryGet,
  libraryNotePresence,
  normalizeDomains,
} from "./library-documents.ts";
import { parseFrontmatter, serializeFrontmatter } from "./frontmatter.ts";
import { appendLog } from "./log.ts";
import {
  assertDomainSlug,
  assertSafeSegment,
  assertPhysicalContainment,
  vaultPaths,
} from "./paths.ts";
import {
  DOCUMENT_KINDS,
  DOCUMENT_KIND_LABELS,
  USER_ACTOR,
  type Actor,
  type DatabaseBatchDecisionBody,
  type DatabaseColumnType,
  type DatabaseDecisionBody,
  type DecisionAmendment,
  type DecisionRecord,
  type DefineMetricInput,
  type DocumentKind,
  type DocumentTarget,
  type GoalsCommand,
  type ProjectCommand,
  type Result,
  type ReviewCadence,
} from "./types.ts";
import type { Command as MapCommand } from "./map/types.ts";
import { getDatabase, readRegistry } from "./domain-databases.ts";
import { isDomainLive, openLiveDomain } from "./area-fence.ts";
import { readCareerBook } from "./career-kit.ts";
import { checkDatabaseCells } from "./domain-databases.ts";
import { documentTargetLabel } from "./documents.ts";
import {
  getReview,
  applyLockedReviewBody,
  getReviewPageBody,
  applyReviewPageBody,
} from "./reviews.ts";
import { isReviewCadence } from "./period.ts";
import {
  markCacheReconciled,
  openVaultCache,
  resetVaultCache,
  shouldReconcileCache,
} from "./vault-cache.ts";

function isDocumentKind(kind: string): kind is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(kind);
}

function isLibraryTarget(t: DocumentTarget): t is Extract<DocumentTarget, { type: "library" }> {
  return t.type === "library";
}

function isDoctrineTarget(t: DocumentTarget): t is Extract<DocumentTarget, { type: "doctrine" }> {
  return t.type === "doctrine";
}

// Normalize raw decision JSON (legacy or new) into DecisionRecord.
export function normalizeDecision(raw: Record<string, unknown>): DecisionRecord {
  const id = typeof raw.id === "string" ? raw.id : randomUUID();
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString();

  // Target: prefer explicit target, fall back to legacy documentKind + domainSlug.
  let target: DocumentTarget;
  const explicitTarget = raw.target;
  if (
    explicitTarget &&
    typeof explicitTarget === "object" &&
    "type" in explicitTarget &&
    (isDoctrineExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isLibraryExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isReviewExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isReviewPageExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isReviewSkillExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isMetricDefinitionExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isPageExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isPinsExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isMappingExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isKitInstallExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isAssumptionSetExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isGoalExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isDayTemplateExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isProjectExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isDatabaseRowExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isDatabaseExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isDatabaseBatchExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isViewExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isAssetExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isLibraryConsolidationExplicitTarget(explicitTarget as Record<string, unknown>) ||
      isAgentPairingExplicitTarget(explicitTarget as Record<string, unknown>))
  ) {
    const t = explicitTarget as Record<string, unknown>;
    if (t.type === "review") {
      // `isReviewExplicitTarget` already refused anything but a known cadence;
      // the cast states that ruling to the compiler, the way `kind` below does.
      target = {
        type: "review",
        cadence: String(t.cadence) as ReviewCadence,
        period: String(t.period),
      };
    } else if (t.type === "review-page") {
      // The rev is the page version the proposal was filed against; a Decision
      // written before the field existed (or for the legacy review target) reads
      // as absent and the apply falls back to the current page's rev.
      target = {
        type: "review-page",
        cadence: String(t.cadence) as ReviewCadence,
        period: String(t.period),
        scope: String(t.scope),
        ...(typeof t.rev === "number" ? { rev: t.rev } : {}),
      };
    } else if (t.type === "metric-definition") {
      // The proposed definition travels in the target, and `baseUpdatedAt` is
      // the definition version it was filed against (null on a legacy record:
      // then the apply reads the current file and does no staleness check).
      target = {
        type: "metric-definition",
        domainSlug: String(t.domainSlug),
        metricId: String(t.metricId),
        action: t.action === "delete" ? "delete" : "update",
        ...(isRecordValue(t.definition)
          ? { definition: t.definition as unknown as DefineMetricInput }
          : {}),
        baseUpdatedAt: typeof t.baseUpdatedAt === "string" ? t.baseUpdatedAt : null,
      };
    } else if (t.type === "doctrine") {
      target = {
        type: "doctrine",
        domainSlug: String(t.domainSlug),
        kind: String(t.kind) as DocumentKind,
      };
    } else if (t.type === "page") {
      target = {
        type: "page",
        domainSlug: String(t.domainSlug),
        pageId: String(t.pageId),
      };
    } else if (t.type === "pins") {
      target = { type: "pins", domainSlug: t.domainSlug === null ? null : String(t.domainSlug) };
    } else if (t.type === "mapping") {
      target = {
        type: "mapping",
        domainSlug: String(t.domainSlug),
        mappingId: String(t.mappingId),
      };
    } else if (t.type === "kit-install") {
      target = {
        type: "kit-install",
        kit: t.kit === "career" ? "career" : t.kit === "mentors" ? "mentors" : "finance",
      };
    } else if (t.type === "assumption-set") {
      target = {
        type: "assumption-set",
        rowId: String(t.rowId),
      };
    } else if (t.type === "goal") {
      target = { type: "goal" };
    } else if (t.type === "project") {
      // The id is set by the propose path for update/close, and by the apply
      // path for create, so a project's Decisions can be collated back onto the
      // project file. Decisions filed before the field existed carry none and
      // still read; a non-string id is treated as absent rather than coerced.
      target =
        typeof t.id === "string" && t.id.length > 0
          ? { type: "project", id: t.id }
          : { type: "project" };
    } else if (t.type === "day-template") {
      target = { type: "day-template" };
    } else if (t.type === "asset") {
      target = { type: "asset", assetId: String(t.assetId) };
    } else if (t.type === "library-consolidation") {
      target = { type: "library-consolidation" };
    } else if (t.type === "database-row") {
      // Without this branch a persisted database-row target falls through to the
      // legacy library path and rehydrates as { type: "library", id: "undefined" }.
      target = {
        type: "database-row",
        domainSlug: String(t.domainSlug),
        databaseId: String(t.databaseId),
        rowId: t.rowId === null ? null : String(t.rowId),
      };
    } else if (t.type === "database") {
      target = {
        type: "database",
        domainSlug: String(t.domainSlug),
        databaseId: String(t.databaseId),
      };
    } else if (t.type === "database-batch") {
      target = {
        type: "database-batch",
        domainSlug: String(t.domainSlug),
        databaseId: String(t.databaseId),
      };
    } else if (t.type === "view") {
      // Agent-built dashboard views: viewId is empty at propose time, so the
      // guard accepts "" and this branch keeps it empty on the way through.
      target = {
        type: "view",
        domainSlug: String(t.domainSlug),
        viewId: typeof t.viewId === "string" ? t.viewId : "",
      };
    } else if (t.type === "library") {
      // The library branch used to be the fallthrough. KAR-70 replaces that
      // fallthrough with a throw, so library now needs a branch of its own.
      target = { type: "library", id: String(t.id) };
    } else if (t.type === "agent-pairing") {
      target = { type: "agent-pairing", agentId: String(t.agentId) };
    } else if (t.type === "review-skill") {
      // `baseMarkdown` is the rules the proposal was filed against; `null` (and a
      // record written before the field existed) means there was no file, so the
      // apply refuses STALE if one has appeared since.
      target = {
        type: "review-skill",
        cadence: String(t.cadence) as ReviewCadence,
        baseMarkdown: typeof t.baseMarkdown === "string" ? t.baseMarkdown : null,
      };
    } else {
      // KAR-70: an explicit target that got past the guard but has no branch
      // here is a target type this build does not know. Mapping it to a library
      // note would file it against a document the operator never named.
      throw new Error(`Unknown decision target type: ${String(t.type)}`);
    }
  } else if (
    typeof raw.documentKind === "string" &&
    isDocumentKind(raw.documentKind) &&
    typeof raw.domainSlug === "string"
  ) {
    target = { type: "doctrine", domainSlug: raw.domainSlug, kind: raw.documentKind as DocumentKind };
  } else {
    // Should not happen in practice; fallback to a safe doctrine target.
    target = { type: "doctrine", domainSlug: "", kind: "why" };
  }

  // domainSlugs: array of strings if present, else doctrine/page/pins [domainSlug], else [].
  let domainSlugs: string[];
  if (Array.isArray(raw.domainSlugs) && raw.domainSlugs.every((s) => typeof s === "string")) {
    domainSlugs = raw.domainSlugs as string[];
  } else if (target.type === "doctrine") {
    domainSlugs = [target.domainSlug];
  } else if (target.type === "page") {
    domainSlugs = [target.domainSlug];
  } else if (target.type === "pins") {
    domainSlugs = target.domainSlug ? [target.domainSlug] : [];
  } else if (target.type === "mapping") {
    domainSlugs = [target.domainSlug];
  } else if (
    target.type === "database-row" ||
    target.type === "database" ||
    target.type === "database-batch"
  ) {
    domainSlugs = [target.domainSlug];
  } else if (target.type === "review-page") {
    // A page Decision reads under the area lens its page belongs to; the overall
    // page is the whole life, so it carries no domain.
    domainSlugs = target.scope === "overall" ? [] : [target.scope];
  } else if (target.type === "review-skill") {
    // A cadence's rules speak to every area, so they belong to no one lens.
    domainSlugs = [];
  } else if (target.type === "metric-definition") {
    // A definition belongs to its area, so its Decision is shown under that lens.
    domainSlugs = [target.domainSlug];
  } else if (target.type === "library-consolidation") {
    // The subject is the whole vault, so the card belongs to no one lens.
    domainSlugs = [];
  } else {
    domainSlugs = [];
  }

  // actor: default to user when missing.
  const actor: Actor =
    typeof raw.actor === "object" && raw.actor !== null && "type" in raw.actor
      ? (raw.actor as Actor)
      : USER_ACTOR;

  // A Decision's status is one of three values, and a file that says anything
  // else is unreadable — not pending. The old rule mapped every unknown string
  // back to `pending`, which moved a resolved Decision (a hand-edited, merged,
  // or older-build file) back into the inbox, where approving it would apply the
  // proposal a second time. A file with no status at all is the one legacy shape
  // that still reads as pending: every build that ever wrote a Decision wrote a
  // status, so an absent one is a truncated write of an unanswered record.
  const rawStatus = raw.status;
  if (
    rawStatus !== undefined &&
    rawStatus !== "pending" &&
    rawStatus !== "approved" &&
    rawStatus !== "rejected"
  ) {
    throw new Error(`Decision has an unknown status: ${JSON.stringify(rawStatus)}`);
  }
  const status: DecisionRecord["status"] = rawStatus ?? "pending";

  const proposedTitle =
    typeof raw.proposedTitle === "string" ? raw.proposedTitle : null;
  const previousTitle =
    typeof raw.previousTitle === "string" ? raw.previousTitle : null;
  const rationale =
    typeof raw.rationale === "string" ? raw.rationale : null;
  const proposedBodyMarkdown =
    typeof raw.proposedBodyMarkdown === "string" ? raw.proposedBodyMarkdown : "";
  const previousBodyMarkdown =
    typeof raw.previousBodyMarkdown === "string" ? raw.previousBodyMarkdown : null;
  // A domain change is written into the Decision file, so it has to be read back
  // out of it: the inbox noticed this class of bug before, where a field that
  // only existed on write disappeared on the next load. An older Decision has
  // neither key, and reads as "this proposal does not touch the tags".
  const proposedDomainSlugs =
    Array.isArray(raw.proposedDomainSlugs) &&
    raw.proposedDomainSlugs.every((slug) => typeof slug === "string")
      ? (raw.proposedDomainSlugs as string[])
      : null;
  const previousDomainSlugs =
    Array.isArray(raw.previousDomainSlugs) &&
    raw.previousDomainSlugs.every((slug) => typeof slug === "string")
      ? (raw.previousDomainSlugs as string[])
      : null;
  const resolvedAt =
    typeof raw.resolvedAt === "string" ? raw.resolvedAt : null;
  // KAR-64: reason must be in the rebuilt field set, not just on write, or it is
  // dropped on every subsequent read.
  const reason = typeof raw.reason === "string" ? raw.reason : null;

  // Operator amendments, rebuilt for the same reason `reason` is: a field that
  // is written but not read back disappears on the next load of the inbox.
  const amendedAt = typeof raw.amendedAt === "string" ? raw.amendedAt : null;
  const amendedBy =
    typeof raw.amendedBy === "object" &&
    raw.amendedBy !== null &&
    "type" in raw.amendedBy
      ? (raw.amendedBy as Actor)
      : null;
  const amendmentNote =
    typeof raw.amendmentNote === "string" ? raw.amendmentNote : null;
  const originalProposedTitle =
    typeof raw.originalProposedTitle === "string" ? raw.originalProposedTitle : null;
  const originalProposedBodyMarkdown =
    typeof raw.originalProposedBodyMarkdown === "string"
      ? raw.originalProposedBodyMarkdown
      : null;

  // For legacy records missing proposedTitle, keep the file title as the decision title.
  const title =
    typeof raw.title === "string" ? raw.title : `Proposed change to ${documentTargetLabel(target, "")}`;

  return {
    id,
    target,
    domainSlugs,
    status,
    title,
    rationale,
    proposedTitle,
    previousTitle,
    proposedBodyMarkdown,
    previousBodyMarkdown,
    proposedDomainSlugs,
    previousDomainSlugs,
    actor,
    createdAt,
    resolvedAt,
    reason,
    amendedAt,
    amendedBy,
    amendmentNote,
    originalProposedTitle,
    originalProposedBodyMarkdown,
  };
}

function isDoctrineExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "doctrine" &&
    typeof raw.domainSlug === "string" &&
    typeof raw.kind === "string" &&
    isDocumentKind(raw.kind)
  );
}

function isLibraryExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "library" && typeof raw.id === "string" && raw.id.length > 0;
}

function isReviewExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "review" &&
    typeof raw.cadence === "string" &&
    isReviewCadence(raw.cadence) &&
    typeof raw.period === "string" &&
    raw.period.length > 0
  );
}

function isReviewPageExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "review-page" &&
    typeof raw.cadence === "string" &&
    isReviewCadence(raw.cadence) &&
    typeof raw.period === "string" &&
    raw.period.length > 0 &&
    typeof raw.scope === "string" &&
    raw.scope.length > 0
  );
}

/**
 * A cadence's standing review rules. The only field is the cadence and the file
 * content the proposal was filed against; a record without `baseMarkdown` reads
 * as "there was no file", which is what a first write proposes.
 */
function isReviewSkillExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "review-skill" &&
    typeof raw.cadence === "string" &&
    isReviewCadence(raw.cadence) &&
    (raw.baseMarkdown === null || typeof raw.baseMarkdown === "string")
  );
}

/**
 * A metric-definition target names a live area (or a saved database, for a
 * derived metric), a metric id, and either an update payload or a delete. It is
 * never a lockable document: creating applies at once, and the Decision itself
 * is the governed change.
 */
function isMetricDefinitionExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "metric-definition" &&
    typeof raw.domainSlug === "string" &&
    raw.domainSlug.length > 0 &&
    typeof raw.metricId === "string" &&
    raw.metricId.length > 0 &&
    (raw.action === "update" || raw.action === "delete")
  );
}

function isPageExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "page" &&
    typeof raw.domainSlug === "string" &&
    typeof raw.pageId === "string" &&
    raw.pageId.length > 0
  );
}

function isPinsExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "pins" &&
    (raw.domainSlug === null || typeof raw.domainSlug === "string")
  );
}

function isMappingExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "mapping" &&
    typeof raw.domainSlug === "string" &&
    raw.domainSlug.length > 0 &&
    typeof raw.mappingId === "string" &&
    raw.mappingId.length > 0
  );
}

function isKitInstallExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "kit-install" &&
    (raw.kit === "finance" || raw.kit === "career" || raw.kit === "mentors")
  );
}

function isAssumptionSetExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "assumption-set" && typeof raw.rowId === "string" && raw.rowId.length > 0;
}

function isGoalExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "goal";
}

function isDayTemplateExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "day-template";
}

function isProjectExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "project";
}

function isDatabaseRowExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "database-row" &&
    typeof raw.domainSlug === "string" &&
    raw.domainSlug.length > 0 &&
    typeof raw.databaseId === "string" &&
    raw.databaseId.length > 0 &&
    (raw.rowId === null || (typeof raw.rowId === "string" && raw.rowId.length > 0))
  );
}

function isAgentPairingExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "agent-pairing" && typeof raw.agentId === "string" && raw.agentId.length > 0;
}

/**
 * The Library's two targets.
 *
 * `asset` was added with the store and `library-consolidation` with the one-time
 * migration, and both were written into `DocumentTarget` without being added to
 * this reader's whitelist — so the record was persisted correctly and then
 * dropped on the way back in: an agent's "delete this asset" Decision never
 * reached the inbox, and an approval could never be offered. A target this build
 * knows is exactly what this list is for.
 */
function isAssetExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "asset" && typeof raw.assetId === "string" && raw.assetId.length > 0;
}

/** A consolidation proposal names no path: its whole shape is the type. */
function isLibraryConsolidationExplicitTarget(raw: Record<string, unknown>): boolean {
  return raw.type === "library-consolidation";
}

function isViewExplicitTarget(raw: Record<string, unknown>): boolean {
  // viewId is "" at propose time (the id is minted at approval), so length is
  // not required here — only the domain must be named.
  return raw.type === "view" && typeof raw.domainSlug === "string" && raw.domainSlug.length > 0;
}

function isDatabaseExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "database" &&
    typeof raw.domainSlug === "string" &&
    raw.domainSlug.length > 0 &&
    typeof raw.databaseId === "string" &&
    raw.databaseId.length > 0
  );
}

function isDatabaseBatchExplicitTarget(raw: Record<string, unknown>): boolean {
  return (
    raw.type === "database-batch" &&
    typeof raw.domainSlug === "string" &&
    raw.domainSlug.length > 0 &&
    typeof raw.databaseId === "string" &&
    raw.databaseId.length > 0
  );
}

async function readDecisionFile(filePath: string): Promise<DecisionRecord> {
  const raw = await fs.readFile(filePath, "utf8");
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  return normalizeDecision(parsed);
}

async function writeDecisionFile(
  rootPath: string,
  filePath: string,
  decision: DecisionRecord,
): Promise<void> {
  // The inbox directory and the Decision file both live under `.lifequest`; a
  // symlinked ancestor there would redirect the write out of the vault.
  await assertPhysicalContainment(rootPath, filePath, "write");
  await atomicWriteFile(filePath, `${JSON.stringify(decision, null, 2)}\n`);
}

/**
 * Decision files this process has already reported as unreadable.
 *
 * The inbox is read on every write (the rail badge and the page both poll it on
 * the vault's change signal), so a broken file must be reported ONCE, not on
 * every repaint. Keyed by path, so a file repaired and re-broken is reported
 * again in a later process — which is the only place this module keeps state.
 */
const reportedUnreadableDecisions = new Set<string>();

/**
 * How many Decision files are read at once.
 *
 * The inbox is re-read on every write (the rail badge and the page both poll it
 * on the vault's change signal), and a real vault holds ~800 Decision files
 * totalling ~40 MB. Read strictly one at a time, `listDecisions` cost over a
 * second there; reading a bounded batch measured roughly twice as fast, because
 * the files are small and the disk answers several at once. It stays bounded
 * rather than `Promise.all`: a larger inbox would otherwise be thousands of
 * open descriptors in one tick, and the read shares the event loop with the
 * badge polls it feeds.
 */
const DECISION_READ_CONCURRENCY = 8;

/**
 * Run `run` over `items` with at most `limit` in flight, preserving order.
 *
 * Local to this file on purpose — it is a dozen lines and the repo takes no
 * dependency for it. Each worker claims its index before awaiting, and the
 * result lands at that index, so callers get an array that matches `items` even
 * though the reads finish out of order.
 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      out[index] = await run(items[index]!, index);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return out;
}

async function reportUnreadableDecision(
  rootPath: string,
  name: string,
  filePath: string,
  error: unknown,
): Promise<void> {
  if (reportedUnreadableDecisions.has(filePath)) return;
  reportedUnreadableDecisions.add(filePath);
  try {
    await appendLog(rootPath, {
      domainSlug: null,
      type: "decision.unreadable",
      summary: `Could not read the Decision file ${name}`,
      payload: {
        file: name,
        error: error instanceof Error ? error.message : String(error),
      },
      actor: null,
    });
  } catch {
    // The read path is not a write path; a log failure changes nothing.
  }
}

function upsertDecisionRow(
  db: import("node:sqlite").DatabaseSync,
  decision: DecisionRecord,
  mtimeMs: number,
  size: number,
): void {
  db.prepare(
    "INSERT INTO decisions_idx(id, status, created_at, mtime_ms, size, payload) " +
      "VALUES(?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET status = excluded.status, " +
      "created_at = excluded.created_at, mtime_ms = excluded.mtime_ms, " +
      "size = excluded.size, payload = excluded.payload",
  ).run(
    decision.id,
    decision.status,
    decision.createdAt,
    mtimeMs,
    size,
    JSON.stringify(decision),
  );
}

/** Upsert one Decision the write paths just saved into the derived index. */
async function indexWrittenDecision(
  rootPath: string,
  filePath: string,
  decision: DecisionRecord,
): Promise<void> {
  try {
    const db = await openVaultCache(rootPath);
    if (!db) return;
    const st = await fs.stat(filePath);
    upsertDecisionRow(db, decision, st.mtimeMs, st.size);
  } catch {
    // Cache is derived; a failed upsert only leaves the row for reconcile.
  }
}

async function listDecisionsFromDisk(rootPath: string): Promise<Result<DecisionRecord[]>> {
  try {
    const paths = vaultPaths(rootPath);
    // The directory is validated ONCE, not once per file. `assertPhysicalContainment`
    // walks `.lifequest` and `decisions` with lstat; doing that for every one of
    // 800 files was three lstats per file and is why the inbox was the slowest
    // read in the app. The per-file question that is left — is this entry a
    // symlink? — is already answered by the dirent `readdir` produced.
    await assertPhysicalContainment(rootPath, paths.decisionsDir, "read");
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(paths.decisionsDir, { withFileTypes: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: true, value: [] };
      }
      throw e;
    }

    const files: Array<{ name: string; filePath: string }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      // A symlinked decision file is refused for the same reason a symlinked
      // ancestor was: reading through the link would take the inbox outside the
      // vault. `isFile()` already excludes a link, but the refusal is named here
      // so the guard reads as a ruling rather than as a file-type filter.
      if (entry.isSymbolicLink()) continue;
      const id = entry.name.replace(/\.json$/, "");
      try {
        // The same segment fence the path builder applies, minus the per-file
        // lstat walk: a hostile NAME (traversal, separators) is skipped like a
        // symlinked or unparseable one, so it cannot blank the inbox.
        assertSafeSegment(id, "decision id");
      } catch {
        continue;
      }
      // Built from the validated directory rather than through
      // `paths.decisionJson`, which would re-walk `.lifequest/decisions` for
      // every file. The directory was checked above and the leaf is a regular
      // file per the dirent.
      files.push({ name: entry.name, filePath: path.join(paths.decisionsDir, entry.name) });
    }

    const decisions = (
      await mapLimit(files, DECISION_READ_CONCURRENCY, async ({ name, filePath }) => {
        try {
          return await readDecisionFile(filePath);
        } catch (e) {
          // ONE bad file must not blank the whole inbox. The old read let a
          // single unparseable Decision throw out of here, so `decision:list`
          // answered an error and the page drew "No pending proposals." — every
          // Decision the operator had, made invisible by one file. The broken
          // file is left on disk (never deleted or rewritten); it is reported
          // once so it can be repaired, and the rest of the inbox is read.
          await reportUnreadableDecision(rootPath, name, filePath, e);
          return null;
        }
      })
    ).filter((decision): decision is DecisionRecord => decision !== null);

    decisions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { ok: true, value: decisions };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Bring `decisions_idx` up to date with `.lifequest/decisions/*.json`: stat the
 * directory entries in parallel chunks of 32, read only new/changed
 * `(mtime, size)` files, delete rows whose file disappeared, and keep the
 * per-file "unreadable" report-once behaviour.
 */
async function reconcileDecisions(
  rootPath: string,
  db: import("node:sqlite").DatabaseSync,
): Promise<void> {
  const paths = vaultPaths(rootPath);
  await assertPhysicalContainment(rootPath, paths.decisionsDir, "read");
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(paths.decisionsDir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      db.prepare("DELETE FROM decisions_idx").run();
      return;
    }
    throw e;
  }

  const files: Array<{ id: string; name: string; filePath: string }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    if (entry.isSymbolicLink()) continue;
    const id = entry.name.replace(/\.json$/, "");
    try {
      assertSafeSegment(id, "decision id");
    } catch {
      continue;
    }
    files.push({ id, name: entry.name, filePath: path.join(paths.decisionsDir, entry.name) });
  }

  const existing = new Map<string, { mtime_ms: number; size: number }>();
  for (const row of db
    .prepare("SELECT id, mtime_ms, size FROM decisions_idx")
    .all() as Array<{ id: string; mtime_ms: number; size: number }>) {
    existing.set(row.id, { mtime_ms: row.mtime_ms, size: row.size });
  }

  const toDelete: string[] = [];
  const currentIds = new Set(files.map((file) => file.id));
  for (const id of existing.keys()) {
    if (!currentIds.has(id)) toDelete.push(id);
  }

  type Candidate = { id: string; name: string; filePath: string; mtimeMs: number; size: number };
  const changed: Candidate[] = [];
  const failedIds = new Set<string>();
  for (let i = 0; i < files.length; i += 32) {
    const chunk = files.slice(i, i + 32);
    const stats = await Promise.all(
      chunk.map(async (file): Promise<Candidate | null> => {
        try {
          const st = await fs.stat(file.filePath);
          return { ...file, mtimeMs: st.mtimeMs, size: st.size };
        } catch {
          return null;
        }
      }),
    );
    for (let j = 0; j < chunk.length; j += 1) {
      const stat = stats[j];
      if (!stat) {
        failedIds.add(chunk[j]!.id);
        continue;
      }
      const prior = existing.get(stat.id);
      if (prior && prior.mtime_ms === stat.mtimeMs && prior.size === stat.size) continue;
      changed.push(stat);
    }
  }
  // A listed file whose stat failed is gone or unreadable: drop any stale row.
  for (const id of failedIds) {
    if (existing.has(id)) toDelete.push(id);
  }

  const upserts: Array<{ decision: DecisionRecord; mtimeMs: number; size: number }> = [];
  const staleIds: string[] = [];
  for (let i = 0; i < changed.length; i += 32) {
    const chunk = changed.slice(i, i + 32);
    const parsed = await Promise.all(
      chunk.map(async (row) => {
        try {
          const decision = await readDecisionFile(row.filePath);
          return { row, decision };
        } catch (e) {
          await reportUnreadableDecision(rootPath, row.name, row.filePath, e);
          return { row, decision: null };
        }
      }),
    );
    for (const item of parsed) {
      if (item.decision) {
        upserts.push({
          decision: item.decision,
          mtimeMs: item.row.mtimeMs,
          size: item.row.size,
        });
      } else {
        staleIds.push(item.row.id);
      }
    }
  }

  db.exec("BEGIN;");
  try {
    const del = db.prepare("DELETE FROM decisions_idx WHERE id = ?");
    for (const id of new Set([...toDelete, ...staleIds])) del.run(id);
    for (const item of upserts) {
      upsertDecisionRow(db, item.decision, item.mtimeMs, item.size);
    }
    db.exec("COMMIT;");
  } catch (e) {
    db.exec("ROLLBACK;");
    throw e;
  }
}

async function ensureDecisionsCache(
  rootPath: string,
): Promise<import("node:sqlite").DatabaseSync | null> {
  try {
    const db = await openVaultCache(rootPath);
    if (!db) return null;
    if (shouldReconcileCache(rootPath, "decisions")) {
      await reconcileDecisions(rootPath, db);
      markCacheReconciled(rootPath, "decisions");
    }
    return db;
  } catch {
    await resetVaultCache(rootPath);
    return null;
  }
}

export async function listDecisions(rootPath: string): Promise<Result<DecisionRecord[]>> {
  const db = await ensureDecisionsCache(rootPath);
  if (db) {
    try {
      const rows = db
        .prepare("SELECT payload FROM decisions_idx")
        .all() as Array<{ payload: string }>;
      const decisions = rows.map((row) => JSON.parse(row.payload) as DecisionRecord);
      decisions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { ok: true, value: decisions };
    } catch {
      await resetVaultCache(rootPath);
    }
  }
  return listDecisionsFromDisk(rootPath);
}

/**
 * The inbox badge's question answered from the index: how many Decisions are
 * pending and which ids, without parsing and cloning the whole history.
 */
export async function listDecisionSummary(
  rootPath: string,
): Promise<Result<{ pendingCount: number; pendingIds: string[]; totalCount: number }>> {
  const db = await ensureDecisionsCache(rootPath);
  if (db) {
    try {
      const total = db
        .prepare("SELECT COUNT(*) AS n FROM decisions_idx")
        .get() as { n?: number } | undefined;
      const pending = db
        .prepare(
          "SELECT id FROM decisions_idx WHERE status = 'pending' ORDER BY created_at ASC, id ASC",
        )
        .all() as Array<{ id: string }>;
      const pendingIds = pending.map((row) => row.id);
      return {
        ok: true,
        value: {
          pendingCount: pendingIds.length,
          pendingIds,
          totalCount: total?.n ?? 0,
        },
      };
    } catch {
      await resetVaultCache(rootPath);
    }
  }
  const listed = await listDecisionsFromDisk(rootPath);
  if (!listed.ok) return listed;
  const pendingIds = listed.value
    .filter((decision) => decision.status === "pending")
    .map((decision) => decision.id);
  return {
    ok: true,
    value: {
      pendingCount: pendingIds.length,
      pendingIds,
      totalCount: listed.value.length,
    },
  };
}

/** Every pending Decision, straight from `decisions_idx`, oldest first. */
export async function listPendingDecisions(
  rootPath: string,
): Promise<Result<DecisionRecord[]>> {
  const db = await ensureDecisionsCache(rootPath);
  if (db) {
    try {
      const rows = db
        .prepare("SELECT payload FROM decisions_idx WHERE status = 'pending'")
        .all() as Array<{ payload: string }>;
      const decisions = rows.map((row) => JSON.parse(row.payload) as DecisionRecord);
      decisions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { ok: true, value: decisions };
    } catch {
      await resetVaultCache(rootPath);
    }
  }
  const listed = await listDecisionsFromDisk(rootPath);
  if (!listed.ok) return listed;
  return {
    ok: true,
    value: listed.value.filter((decision) => decision.status === "pending"),
  };
}

export async function createDecision(
  rootPath: string,
  input: {
    target: DocumentTarget;
    rationale?: string | null;
    proposedTitle?: string | null;
    previousTitle?: string | null;
    proposedBodyMarkdown: string;
    previousBodyMarkdown?: string | null;
    /**
     * The library note's tags as the proposal would leave them, or null when the
     * proposal does not touch them. [] is a proposal to untag the note.
     */
    proposedDomainSlugs?: string[] | null;
    /**
     * The note's tags when the proposal was filed. Optional: for an existing note
     * the record derives them from the note itself rather than trusting a caller.
     */
    previousDomainSlugs?: string[] | null;
    /**
     * Domain slugs for a target that does not carry them itself. Only used for an
     * agent library target whose file does not exist yet, and for a goal target.
     */
    domainSlugs?: string[];
    actor: Actor;
  },
): Promise<Result<DecisionRecord>> {
  try {
    // Validate target shape.
    if (input.target.type === "doctrine") {
      if (!isDocumentKind(input.target.kind)) {
        return { ok: false, error: `Invalid document kind: ${input.target.kind}` };
      }
      if (!input.target.domainSlug.trim()) {
        return { ok: false, error: "domainSlug is required" };
      }
      if (!(await isDomainLive(rootPath, input.target.domainSlug))) {
        return {
          ok: false,
          error: `Area is locked or unavailable: ${input.target.domainSlug}`,
        };
      }
    } else if (input.target.type === "library") {
      if (!input.target.id.trim()) {
        return { ok: false, error: "library id is required" };
      }
    } else if (input.target.type === "review") {
      if (!isReviewCadence(input.target.cadence)) {
        return { ok: false, error: `Invalid review cadence: ${input.target.cadence}` };
      }
      if (!input.target.period.trim()) {
        return { ok: false, error: "period is required" };
      }
    } else if (input.target.type === "review-page") {
      if (!isReviewCadence(input.target.cadence)) {
        return { ok: false, error: `Invalid review cadence: ${input.target.cadence}` };
      }
      if (!input.target.period.trim()) {
        return { ok: false, error: "period is required" };
      }
      if (!input.target.scope.trim()) {
        return { ok: false, error: "scope is required" };
      }
    } else if (input.target.type === "review-skill") {
      // The rules are not lockable: filing the Decision is the governed act, and
      // the apply re-reads the file so a proposal the operator has since edited
      // past refuses STALE instead of replacing their rules.
      if (!isReviewCadence(input.target.cadence)) {
        return { ok: false, error: `Invalid review cadence: ${String(input.target.cadence)}` };
      }
    } else if (input.target.type === "metric-definition") {
      // A metric definition is not a lockable document; the store write is what
      // the approval performs, so the shape is all this door checks. The area's
      // liveness and the definition that the proposal is against are read on
      // the propose path (metrics.ts), where they can still be reported.
      if (!input.target.domainSlug.trim()) {
        return { ok: false, error: "domainSlug is required" };
      }
      if (!input.target.metricId.trim()) {
        return { ok: false, error: "metricId is required" };
      }
      if (input.target.action !== "update" && input.target.action !== "delete") {
        return { ok: false, error: `Invalid metric action: ${String(input.target.action)}` };
      }
      if (input.target.action === "update" && !input.target.definition) {
        return { ok: false, error: "A metric update needs the proposed definition" };
      }
    } else if (input.target.type === "page") {
      if (!input.target.domainSlug.trim()) {
        return { ok: false, error: "domainSlug is required" };
      }
      if (!input.target.pageId.trim()) {
        return { ok: false, error: "pageId is required" };
      }
    } else if (input.target.type === "asset") {
      // An asset deletion is not a document: the store's own reference check is
      // what the approval runs, so this door only checks the shape it was given.
      if (!input.target.assetId.trim()) {
        return { ok: false, error: "assetId is required" };
      }
    } else if (input.target.type === "pins") {
      // domainSlug null = overview, or a string. Both valid.
    } else if (input.target.type === "mapping") {
      if (!input.target.domainSlug.trim() || !input.target.mappingId.trim()) {
        return { ok: false, error: "domainSlug and mappingId are required" };
      }
    } else if (input.target.type === "kit-install") {
      if (
        input.target.kit !== "finance" &&
        input.target.kit !== "career" &&
        input.target.kit !== "mentors"
      ) {
        return { ok: false, error: `Invalid kit: ${String(input.target.kit)}` };
      }
    } else if (input.target.type === "assumption-set") {
      if (!input.target.rowId.trim()) {
        return { ok: false, error: "rowId is required" };
      }
    } else if (input.target.type === "database-row") {
      // rowId null is a create; an empty-string rowId is a malformed target.
      if (!input.target.domainSlug.trim() || !input.target.databaseId.trim()) {
        return { ok: false, error: "domainSlug and databaseId are required" };
      }
      if (input.target.rowId !== null && !input.target.rowId.trim()) {
        return { ok: false, error: "rowId is required" };
      }
    } else if (input.target.type === "database" || input.target.type === "database-batch") {
      if (!input.target.domainSlug.trim() || !input.target.databaseId.trim()) {
        return { ok: false, error: "domainSlug and databaseId are required" };
      }
    } else if (input.target.type === "agent-pairing") {
      if (!input.target.agentId.trim()) {
        return { ok: false, error: "agentId is required" };
      }
    } else if (input.target.type === "view") {
      // Agent-built dashboard views: the domain must be named; viewId is
      // minted at approval, so an empty one is the normal propose shape.
      if (!input.target.domainSlug.trim()) {
        return { ok: false, error: "domainSlug is required" };
      }
    } else if (
      input.target.type === "goal" ||
      input.target.type === "day-template" ||
      input.target.type === "project" ||
      input.target.type === "library-consolidation"
    ) {
      // Goals, day templates, projects and the Library consolidation are not
      // lockable documents: the proposal names no path, so there is no segment
      // to fence and nothing to validate beyond the type.
    } else {
      return { ok: false, error: "Invalid target type" };
    }

    // proposedTitle, when provided, must be a non-empty string.
    if (input.proposedTitle !== undefined && input.proposedTitle !== null) {
      if (typeof input.proposedTitle !== "string" || !input.proposedTitle.trim()) {
        return { ok: false, error: "proposedTitle must be a non-empty string" };
      }
    }

    // proposedBodyMarkdown must be a string.
    if (typeof input.proposedBodyMarkdown !== "string") {
      return { ok: false, error: "proposedBodyMarkdown is required" };
    }

    // A proposed domain change is only a library-note thing. Every slug is
    // validated against the vault's areas here, at propose time, rather than when
    // the operator approves: a card in the inbox must always be able to land.
    let proposedDomainSlugs: string[] | null = null;
    if (input.proposedDomainSlugs !== undefined && input.proposedDomainSlugs !== null) {
      if (!isLibraryTarget(input.target)) {
        return { ok: false, error: "proposedDomainSlugs only applies to a library note" };
      }
      if (
        !Array.isArray(input.proposedDomainSlugs) ||
        !input.proposedDomainSlugs.every((slug) => typeof slug === "string")
      ) {
        return { ok: false, error: "proposedDomainSlugs must be an array of strings" };
      }
      const normalized = await normalizeDomains(rootPath, input.proposedDomainSlugs);
      if (!normalized.ok) return normalized;
      proposedDomainSlugs = normalized.value;
    }
    if (
      input.previousDomainSlugs !== undefined &&
      input.previousDomainSlugs !== null &&
      (!Array.isArray(input.previousDomainSlugs) ||
        !input.previousDomainSlugs.every((slug) => typeof slug === "string"))
    ) {
      return { ok: false, error: "previousDomainSlugs must be an array of strings" };
    }

    // Load the target and confirm it is locked (pages/pins/goals/day templates are NOT lockable).
    // An agent actor skips the lock check for doctrine and library: the whole point of an
    // agent write is to propose a change to a document the operator has not locked yet.
    const isAgent = input.actor.type === "agent";
    let docLocked: boolean;
    let domainSlugForLog: string | null = null;
    let libraryNote: { value: { domainSlugs: string[] } } | null = null;
    if (input.target.type === "doctrine") {
      const docRes = await getDocument(rootPath, input.target.domainSlug, input.target.kind);
      if (!docRes.ok) return docRes;
      docLocked = docRes.value.locked;
      domainSlugForLog = docRes.value.locked || isAgent ? input.target.domainSlug : null;
      if (!docLocked && !isAgent) {
        return {
          ok: false,
          error: "Document must be locked before proposing a change",
        };
      }
    } else if (
      input.target.type === "goal" ||
      input.target.type === "day-template" ||
      input.target.type === "project"
    ) {
      // Neither goals, day templates, nor projects are lockable or pre-existing files.
      // A project create is allowed to name a file that does not exist yet: approve creates it.
      docLocked = false;
      domainSlugForLog = null;
    } else if (input.target.type === "agent-pairing") {
      // A roster row is not a document: nothing to lock, no domain for the log.
      docLocked = false;
      domainSlugForLog = null;
    } else if (input.target.type === "review") {
      const reviewRes = await getReview(rootPath, input.target.cadence, input.target.period);
      if (!reviewRes.ok) return reviewRes;
      docLocked = reviewRes.value.locked;
      if (!docLocked) {
        return {
          ok: false,
          error: "Review must be locked before proposing a change",
        };
      }
    } else if (input.target.type === "review-page") {
      // A page proposal only makes sense against a finished review: the page is
      // read-only then, and the Decision is how a change gets made.
      const pageRes = await getReviewPageBody(
        rootPath,
        input.target.cadence,
        input.target.period,
        input.target.scope,
      );
      if (!pageRes.ok) return pageRes;
      docLocked = pageRes.value.locked;
      if (!docLocked) {
        return {
          ok: false,
          error: "Review must be locked before proposing a change",
        };
      }
    } else if (input.target.type === "review-skill") {
      // The rules are not lockable — writing them through a Decision is already
      // the governed act, and the gate is the operator's approval. There is no
      // domain for the log: a cadence's rules cover every area.
      docLocked = false;
      domainSlugForLog = null;
    } else if (input.target.type === "metric-definition") {
      // A definition is not lockable — changing it is already the governed act.
      // The area must be live (an archived area must not gain a pending card);
      // the propose path has already read the definition itself.
      if (!(await isDomainLive(rootPath, input.target.domainSlug))) {
        return {
          ok: false,
          error: `Domain not found or archived: ${input.target.domainSlug}`,
        };
      }
      docLocked = false;
      domainSlugForLog = input.target.domainSlug;
    } else if (input.target.type === "page") {
      // Pages are not lockable. Verify the page exists.
      const { getPage } = await import("./pages.ts");
      const pageRes = await getPage(rootPath, input.target.domainSlug, input.target.pageId);
      if (!pageRes.ok) return pageRes;
      docLocked = false;
      domainSlugForLog = input.target.domainSlug;
    } else if (input.target.type === "pins") {
      // Pins are not lockable. Target is always valid for live domain / overview.
      docLocked = false;
      domainSlugForLog = input.target.domainSlug;
    } else if (input.target.type === "mapping") {
      // Mappings are not lockable. Domain must be live; database in proposed JSON must exist.
      const live = await isDomainLive(rootPath, input.target.domainSlug);
      if (!live) {
        return { ok: false, error: `Domain not found or archived: ${input.target.domainSlug}` };
      }
      // Validate database exists in proposed JSON
      try {
        const proposed = JSON.parse(input.proposedBodyMarkdown);
        if (!proposed || typeof proposed !== "object" || !proposed.databaseId) {
          return { ok: false, error: "Mapping proposedBody must be JSON with databaseId" };
        }
        const dbRes = await getDatabase(rootPath, input.target.domainSlug, proposed.databaseId);
        if (!dbRes.ok) return dbRes;
      } catch {
        return { ok: false, error: "Mapping proposedBody must be valid JSON" };
      }
      docLocked = false;
      domainSlugForLog = input.target.domainSlug;
    } else if (input.target.type === "kit-install") {
      // Kit install is not lockable. Finance must already be a live area.
      // Career may be missing: approving the decision creates the area.
      if (input.target.kit === "career") {
        const careerBook = await readCareerBook(rootPath);
        const archived = careerBook.ok && careerBook.value.archived;
        if (archived) {
          return {
            ok: false,
            error: "Career is archived. Unarchive it in Settings, then set up the book.",
          };
        }
        docLocked = false;
        domainSlugForLog = "career";
      } else if (input.target.kit === "mentors") {
        const live = await isDomainLive(rootPath, "life");
        if (!live) {
          return { ok: false, error: "Domain not found or archived: life" };
        }
        docLocked = false;
        domainSlugForLog = "life";
      } else {
        const live = await isDomainLive(rootPath, "financial");
        if (!live) {
          return { ok: false, error: "Domain not found or archived: financial" };
        }
        docLocked = false;
        domainSlugForLog = "financial";
      }
    } else if (input.target.type === "assumption-set") {
      // Assumption sets are not lockable. Financial domain must be live and kit installed.
      const finArea = await openLiveDomain(rootPath, "financial");
      if (!finArea.ok) {
        return { ok: false, error: "Domain not found or archived: financial" };
      }
      const registry = await readRegistry(finArea.value.paths.registry);
      if (!registry.installedKits.includes("finance")) {
        return { ok: false, error: "Install the Finance kit first" };
      }
      docLocked = false;
      domainSlugForLog = "financial";
    } else if (
      input.target.type === "database-row" ||
      input.target.type === "database" ||
      input.target.type === "database-batch"
    ) {
      // Databases are not lockable documents. For a row write the database must
      // already exist; for a `database` target it must NOT (a create_database
      // mints its id at propose time and the database appears only on approve).
      // A batch insert names an existing database, same as a row write.
      const live = await isDomainLive(rootPath, input.target.domainSlug);
      if (!live) {
        return { ok: false, error: `Domain not found or archived: ${input.target.domainSlug}` };
      }
      if (input.target.type === "database-row" || input.target.type === "database-batch") {
        const dbRes = await getDatabase(
          rootPath,
          input.target.domainSlug,
          input.target.databaseId,
        );
        if (!dbRes.ok) return dbRes;
      }
      docLocked = false;
      domainSlugForLog = input.target.domainSlug;
    } else if (input.target.type === "view") {
      // Agent-built dashboard views: not a lockable document. The live-domain
      // check happens in the view runner at apply time; the propose path only
      // needs the domain named, which the shape validation already confirmed.
      docLocked = false;
      domainSlugForLog = input.target.domainSlug;
    } else if (input.target.type === "asset") {
      // Not a lockable document and not a note: the store's reference check is
      // the gate, and the approval runs it. The asset must exist to be proposed.
      const { getAsset } = await import("./assets.ts");
      const asset = await getAsset(rootPath, input.target.assetId);
      if (!asset.ok) return { ok: false, error: asset.error };
      docLocked = false;
      domainSlugForLog = asset.value.areaSlugs[0] ?? null;
    } else if (input.target.type === "library-consolidation") {
      // The migration is not a document: there is no lock to read and no note to
      // load, and the proposal's body already carries the measured vault. It is
      // never "already approved" either — a second proposal after a partly run
      // migration is exactly how the operator finishes one.
      docLocked = false;
      domainSlugForLog = null;
    } else {
      const noteRes = await libraryGet(rootPath, input.target.id);
      if (!noteRes.ok) {
        // An agent may propose a note that does not exist yet; approve creates it.
        // A user proposing a missing note is still an error.
        if (!isAgent) return noteRes;
        docLocked = false;
        domainSlugForLog = input.domainSlugs?.[0] ?? null;
      } else {
        docLocked = noteRes.value.locked;
        domainSlugForLog = noteRes.value.locked ? (noteRes.value.domainSlugs[0] ?? null) : null;
        libraryNote = noteRes;
        if (!docLocked && !isAgent) {
          return {
            ok: false,
            error: "Document must be locked before proposing a change",
          };
        }
      }
    }

    let domainSlugs: string[] =
      input.target.type === "doctrine"
        ? [input.target.domainSlug]
        : input.target.type === "page"
          ? [input.target.domainSlug]
          : input.target.type === "pins"
            ? input.target.domainSlug
              ? [input.target.domainSlug]
              : []
            : input.target.type === "mapping"
              ? [input.target.domainSlug]
              : input.target.type === "kit-install"
                ? [
                    input.target.kit === "career"
                      ? "career"
                      : input.target.kit === "mentors"
                        ? "life"
                        : "financial",
                  ]
                : input.target.type === "assumption-set"
                  ? ["financial"]
                  : input.target.type === "database-row" ||
                      input.target.type === "database" ||
                      input.target.type === "database-batch"
                    ? [input.target.domainSlug]
                  : input.target.type === "review"
                    ? []
                    : input.target.type === "review-page"
                      ? input.target.scope === "overall"
                        ? []
                        : [input.target.scope]
                      : input.target.type === "review-skill"
                        ? []
                      : input.target.type === "metric-definition"
                        ? [input.target.domainSlug]
                      : input.target.type === "goal"
                      ? input.domainSlugs ?? []
                      : input.target.type === "day-template"
                        ? []
                        : input.target.type === "project"
                          ? (input.domainSlugs ?? [])
                          : libraryNote
                            ? libraryNote.value.domainSlugs
                            : (input.domainSlugs ?? []);

    // A re-tag touches both areas while it is pending: the card stays in the lens
    // it is leaving as well as the one it is moving to, so neither view hides it.
    const previousDomainSlugs =
      proposedDomainSlugs !== null
        ? (libraryNote?.value.domainSlugs ?? input.previousDomainSlugs ?? [])
        : null;
    if (proposedDomainSlugs !== null) {
      domainSlugs = [...new Set([...domainSlugs, ...proposedDomainSlugs])];
    }

    // KAR-70: the pairing Decision title is already a sentence. Wrapping it in
    // "Proposed change to" would make the inbox read "Proposed change to
    // Finance bot". A metric-definition title is the same shape ("Edit the
    // Training minutes metric"): the proposer names the verb and the metric,
    // and the generic "Proposed change to" wrapper would bury both.
    const title =
      (input.target.type === "agent-pairing" ||
        input.target.type === "metric-definition") &&
      input.proposedTitle
        ? input.proposedTitle
        : `Proposed change to ${documentTargetLabel(input.target, input.proposedTitle ?? "")}`;

    const paths = vaultPaths(rootPath);
    const id = randomUUID();
    const now = new Date().toISOString();
    const decision: DecisionRecord = {
      id,
      target: input.target,
      domainSlugs,
      status: "pending",
      title,
      rationale: input.rationale ?? null,
      proposedTitle: input.proposedTitle ?? null,
      previousTitle: input.previousTitle ?? null,
      proposedBodyMarkdown: input.proposedBodyMarkdown,
      previousBodyMarkdown: input.previousBodyMarkdown ?? null,
      proposedDomainSlugs,
      previousDomainSlugs,
      actor: input.actor,
      createdAt: now,
      resolvedAt: null,
      reason: null,
      // A freshly filed proposal has no amendment yet; the fields exist on every
      // record so the inbox never has to guess whether it can trust their absence.
      amendedAt: null,
      amendedBy: null,
      amendmentNote: null,
      originalProposedTitle: null,
      originalProposedBodyMarkdown: null,
    };

    await fs.mkdir(paths.decisionsDir, { recursive: true });
    await writeDecisionFile(rootPath, paths.decisionJson(id), decision);
    await indexWrittenDecision(rootPath, paths.decisionJson(id), decision);

    const logRes = await appendLog(paths.root, {
      domainSlug: domainSlugForLog,
      type: "decision.created",
      summary: `Created decision: ${title}`,
      payload: { id, targetType: input.target.type, title },
      actor: input.actor,
    });
    if (!logRes.ok) return logRes;

    return { ok: true, value: decision };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Targets whose proposal body is a document's markdown rather than a JSON payload.
 *
 * Approval writes these bodies as prose (`applyApprovedBody`), so an amendment
 * may be prose too. A review is prose as well: `applyLockedReviewBody` writes
 * the body into the review file, and review-tools files markdown there. Every
 * other target parses its body as JSON at apply time, and a body that does not
 * parse is a Decision that can never land — so the amend path refuses it before
 * the operator approves something doomed.
 */
function isProseTarget(target: DocumentTarget): boolean {
  return (
    target.type === "doctrine" ||
    target.type === "library" ||
    target.type === "review" ||
    target.type === "review-page" ||
    // A cadence's rules are the proposal's markdown, written as-is on approval;
    // amending them is prose too, and parsing that as JSON would refuse the save.
    target.type === "review-skill"
  );
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Where inside the proposal body the title approval writes actually lives.
 *
 * Approval reads the display title from two different places depending on the
 * target: a project's `title` / a goal's `name` are written by their apply
 * paths, while a doctrine or page writes `proposedTitle` over the file's title.
 * An amendment that edited only the card's title would therefore fix the
 * spelling on screen and still land the typo in the project file, so the body
 * path is named here and the amend path keeps both in agreement.
 */
function bodyTitlePath(target: DocumentTarget, body: Record<string, unknown>): string[] | null {
  switch (target.type) {
    case "project":
      if (body.type === "createProject") return ["title"];
      if (body.type === "updateProject" && isRecordValue(body.patch)) return ["patch", "title"];
      return null;
    case "goal":
      // A delete carries no name; every other goal command may set one.
      return body.type === "deleteGoal" ? null : ["name"];
    case "database":
      // Only a create names the database itself; add-column's `name` is a column.
      return body.op === "create-database" ? ["name"] : null;
    case "day-template":
      return typeof body.name === "string" ? ["name"] : null;
    case "view":
      return isRecordValue(body.spec) ? ["spec", "title"] : null;
    default:
      return null;
  }
}

/** The title value at a body path, or null when the path is not a string there. */
function titleAtPath(body: Record<string, unknown>, path: readonly string[]): string | null {
  let cursor: unknown = body;
  for (const key of path) {
    if (!isRecordValue(cursor)) return null;
    cursor = cursor[key];
  }
  return typeof cursor === "string" && cursor.trim() ? cursor.trim() : null;
}

/** Write a title into the body where approval will read it. */
function setTitleAtPath(
  body: Record<string, unknown>,
  path: readonly string[],
  title: string,
): boolean {
  let cursor: Record<string, unknown> = body;
  for (const key of path.slice(0, -1)) {
    const next = cursor[key];
    if (!isRecordValue(next)) return false;
    cursor = next;
  }
  cursor[path[path.length - 1]!] = title;
  return true;
}

/** The proposal title the body itself carries, when it carries one. */
function proposalTitleFromBody(
  target: DocumentTarget,
  body: Record<string, unknown>,
): string | null {
  const path = bodyTitlePath(target, body);
  return path ? titleAtPath(body, path) : null;
}

/**
 * Fields that name what a Decision applies to rather than what it says.
 *
 * An amendment is the operator correcting the proposal, not replacing what it
 * targets: editing a project id would retarget the file approval writes, and
 * swapping `op` or `type` would change the command under the card they read.
 * Both are refused even through the exact-proposal editor.
 */
const STRUCTURAL_BODY_KEYS = ["id", "op", "type"] as const;

/**
 * Prose equality that ignores line-ending style and trailing blank lines.
 *
 * A body read back from disk is not byte-identical to the string that was filed:
 * the frontmatter writer appends the document's final newline, and an operator's
 * editor may save CRLF. Those are the same document, and a staleness guard that
 * called them different would refuse every approval on a Windows machine.
 */
function sameProse(a: string, b: string): boolean {
  const normalize = (text: string) => text.split(String.fromCharCode(13)).join("").trimEnd();
  return normalize(a) === normalize(b);
}

/** The same areas in a different order are the same tags. */
function sameSlugList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((slug, i) => slug === right[i]);
}

function structuralBodyChange(before: unknown, after: unknown): string | null {
  if (!isRecordValue(before) || !isRecordValue(after)) return null;
  for (const key of STRUCTURAL_BODY_KEYS) {
    const wasThere = key in before;
    const isThere = key in after;
    if (wasThere !== isThere) return `A proposal's ${key} cannot be added or removed`;
    if (wasThere && before[key] !== after[key]) {
      return `A proposal's ${key} cannot be changed; it names what the Decision applies to`;
    }
  }
  return null;
}

/**
 * Let the operator correct a pending proposal without leaving the inbox.
 *
 * Approval applies whatever the record holds, so "approve with changes" needs no
 * separate apply path: the amendment rewrites the pending proposal, and the
 * existing approve path writes the edited version. What this function adds is
 * the part a raw file edit would skip — the record keeps the proposal the agent
 * actually filed (`originalProposed*`), the title and the body are kept in
 * agreement for targets that write the title from the body, and the edit is
 * named in the life log next to the proposal it changed.
 *
 * `revert` is the undo: it restores the proposal as filed and clears the
 * amendment, so a correction the operator regrets is one click, not a re-prompt.
 */
export async function amendDecision(
  rootPath: string,
  id: string,
  input: DecisionAmendment,
  actor: Actor = USER_ACTOR,
): Promise<Result<DecisionRecord>> {
  try {
    const paths = vaultPaths(rootPath);
    const filePath = paths.decisionJson(id);
    await assertPhysicalContainment(rootPath, filePath, "read");

    let decision: DecisionRecord;
    try {
      decision = await readDecisionFile(filePath);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Decision not found: ${id}` };
      }
      throw e;
    }

    // An answered Decision is history. Editing it would change what the operator
    // approved after the fact, and the applied file would no longer match it.
    if (decision.status !== "pending") {
      return { ok: false, error: `Decision is already ${decision.status}` };
    }

    const now = new Date().toISOString();

    if (input.revert) {
      if (decision.amendedAt === null || decision.originalProposedBodyMarkdown === null) {
        return { ok: false, error: "This Decision has no original proposal to restore" };
      }
      decision = {
        ...decision,
        proposedTitle: decision.originalProposedTitle,
        proposedBodyMarkdown: decision.originalProposedBodyMarkdown,
        originalProposedTitle: null,
        originalProposedBodyMarkdown: null,
        amendedAt: null,
        amendedBy: null,
        amendmentNote: null,
      };
      await writeDecisionFile(rootPath, filePath, decision);
      await indexWrittenDecision(rootPath, filePath, decision);
      const revertLog = await appendLog(paths.root, {
        domainSlug: decision.domainSlugs[0] ?? null,
        type: "decision.amended",
        summary: `Restored the original proposal: ${decision.title}`,
        payload: {
          id: decision.id,
          targetType: decision.target.type,
          reverted: true,
        },
        actor,
      });
      if (!revertLog.ok) return revertLog;
      return { ok: true, value: decision };
    }

    if (input.proposedTitle === undefined && input.proposedBodyMarkdown === undefined) {
      return { ok: false, error: "An amendment needs a new title or a new proposal body" };
    }

    let proposedTitle = decision.proposedTitle;
    const titleGiven = input.proposedTitle !== undefined && input.proposedTitle !== null;
    if (titleGiven) {
      if (typeof input.proposedTitle !== "string" || !input.proposedTitle.trim()) {
        return { ok: false, error: "proposedTitle must be a non-empty string" };
      }
      proposedTitle = input.proposedTitle.trim();
    }

    let proposedBodyMarkdown = decision.proposedBodyMarkdown;
    const bodyGiven = input.proposedBodyMarkdown !== undefined;
    if (bodyGiven) {
      if (typeof input.proposedBodyMarkdown !== "string") {
        return { ok: false, error: "proposedBodyMarkdown must be a string" };
      }
      if (isProseTarget(decision.target)) {
        proposedBodyMarkdown = input.proposedBodyMarkdown;
      } else {
        let nextBody: unknown;
        try {
          nextBody = JSON.parse(input.proposedBodyMarkdown);
        } catch {
          return {
            ok: false,
            error: "The proposal body must be valid JSON for this Decision",
          };
        }
        let oldBody: unknown = null;
        try {
          oldBody = JSON.parse(decision.proposedBodyMarkdown);
        } catch {
          // A stored proposal that is not JSON has no structure to protect; the
          // body being amended parses, which is what the apply path needs.
        }
        const violation = structuralBodyChange(oldBody, nextBody);
        if (violation) return { ok: false, error: violation };
        proposedBodyMarkdown = input.proposedBodyMarkdown;
      }
    }

    if (!isProseTarget(decision.target)) {
      // A title-only edit still has to move the body, or approval keeps the old
      // spelling. This is also how a caller that sends no body at all is safe.
      if (titleGiven && !bodyGiven && proposedTitle !== null) {
        try {
          const body: unknown = JSON.parse(proposedBodyMarkdown);
          if (isRecordValue(body)) {
            const path = bodyTitlePath(decision.target, body);
            if (path && setTitleAtPath(body, path, proposedTitle)) {
              proposedBodyMarkdown = JSON.stringify(body);
            }
          }
        } catch {
          // The stored body was not JSON; there is no body field to keep in step.
        }
      }
      // The body is authoritative wherever it carries the title approval writes,
      // so the card and the file can never disagree after an amendment.
      try {
        const body: unknown = JSON.parse(proposedBodyMarkdown);
        if (isRecordValue(body)) {
          const derived = proposalTitleFromBody(decision.target, body);
          if (derived !== null) proposedTitle = derived;
        }
      } catch {
        // Same as above: nothing to derive from a prose-shaped stored body.
      }
    }

    decision = {
      ...decision,
      proposedTitle,
      proposedBodyMarkdown,
      // Only the first amendment captures the original. A later correction must
      // not overwrite what the agent asked for with an earlier correction.
      originalProposedTitle:
        decision.amendedAt === null
          ? decision.proposedTitle
          : decision.originalProposedTitle,
      originalProposedBodyMarkdown:
        decision.amendedAt === null
          ? decision.proposedBodyMarkdown
          : decision.originalProposedBodyMarkdown,
      amendedAt: now,
      amendedBy: actor,
      amendmentNote:
        typeof input.note === "string" && input.note.trim() ? input.note.trim() : null,
    };

    await writeDecisionFile(rootPath, filePath, decision);
    await indexWrittenDecision(rootPath, filePath, decision);

    const logRes = await appendLog(paths.root, {
      domainSlug: decision.domainSlugs[0] ?? null,
      type: "decision.amended",
      summary: `Amended decision: ${decision.title}`,
      payload: {
        id: decision.id,
        targetType: decision.target.type,
        note: decision.amendmentNote,
      },
      actor,
    });
    if (!logRes.ok) return logRes;

    return { ok: true, value: decision };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// Apply an approved decision's body/title directly to the target file,
// without going through saveDocument / libraryUpdate (which reject locked).
/**
 * KAR-64: the validateCells failures that no retry can fix. Anything else from
 * upsertRow (I/O, SQLite, a full disk) is transient and stays retryable.
 */
function isTerminalCellError(error: string): boolean {
  return /Unknown column id in cells:| expects |value not in options|relation target missing|invalid file path/.test(
    error,
  );
}

/**
 * KAR-64: the outcome of applying an approved Decision. `Result<T>` has no room
 * for a terminal flag, so failures carry one here. The success arm is declared
 * with `value?: undefined` so the existing `{ ok: true, value: undefined }`
 * literals below stay assignable without editing each of them.
 *
 * `terminal: true` means re-approving can never succeed, so resolveDecision
 * records the failure as a rejection instead of stranding the record pending.
 */
type ApplyOutcome =
  | { ok: true; value?: undefined }
  | { ok: false; error: string; terminal: boolean };

/**
 * Agent-built dashboard views: the one applied outcome that carries a value —
 * the freshly minted view id, which the proposer must learn to name. All other
 * applications update state the caller already knows how to re-read.
 */
type ViewApplyOutcome =
  | { ok: true; value: { viewId: string; boardSlug: string | null } }
  | { ok: false; error: string; terminal: boolean };

/**
 * Save a view the operator approved, and pin it when the proposal asked for a
 * pin.
 *
 * A locked dashboard is what put this Decision in the inbox, so approval is the
 * consent that writes the board: `setPins` is called with `approvedChange`, and
 * the lock itself is left exactly as the operator set it. The pin flag is read
 * from the body rather than assumed, because a body written before the page lock
 * existed carries no `boardSlug` and meant only "save this view".
 */
async function applyViewDecision(
  rootPath: string,
  decision: DecisionRecord & { target: { type: "view"; domainSlug: string; viewId: string } },
): Promise<ViewApplyOutcome> {
  // Parse and validate here, then delegate the file write to saveView. The
  // schemaVersion the propose-time copy carried is stripped: the file-level
  // invariant belongs to the runner, not to a decision body frozen earlier.
  let body: { op?: unknown; spec?: unknown; boardSlug?: unknown; span?: unknown; spanNamed?: unknown };
  try {
    body = JSON.parse(decision.proposedBodyMarkdown) as typeof body;
  } catch {
    return { ok: false, error: "View proposedBody must be valid JSON", terminal: false };
  }
  if (!body || typeof body !== "object" || body.op !== "save-view" || !body.spec) {
    return {
      ok: false,
      error: "View proposedBody must carry { op: 'save-view', spec }",
      terminal: false,
    };
  }
  const spec = body.spec as Record<string, unknown>;
  delete spec.schemaVersion;
  const { saveView } = await import("./views.ts");
  const save = await saveView(
    rootPath,
    decision.target.domainSlug,
    spec as Parameters<typeof saveView>[2],
    // Fort-Knox AGENT-09: the approved write names the principal that proposed
    // it. `saveView` defaults to the operator when `actor` is absent, which
    // would make an agent's approved card look like the operator's own typing.
    { id: decision.target.viewId || undefined, actor: decision.actor ?? undefined },
  );
  if (!save.ok) return { ok: false, error: save.error, terminal: false };

  // Pin what was just saved, when the proposal was a pin. `null` is the
  // Overview board and is a real board, so "absent" and "null" have to be told
  // apart: absent means a body from before the page lock, which only saved.
  const rawBoard = body.boardSlug;
  const boardSlug: string | null | undefined =
    rawBoard === null ? null : typeof rawBoard === "string" && rawBoard.trim() ? rawBoard : undefined;
  if (boardSlug === undefined) {
    return { ok: true, value: { viewId: save.value.id, boardSlug: null } };
  }
  const span: 1 | 2 = body.span === 2 ? 2 : 1;
  // A body frozen before `spanNamed` existed carries no word on whether a width
  // was asked for. It is read as "not named" rather than as "one cell": the only
  // bodies that can predate the field are ones filed by an edit, and an edit that
  // said nothing about width meant to leave the card as wide as it was. A card
  // being created along this path carries an explicit `span` from the tool.
  const spanNamed = body.spanNamed === true;
  const { listPinBoard, placeViewPin, setPins } = await import("./pins.ts");
  const { USER_ACTOR } = await import("./types.ts");
  const { withPinBoardLock } = await import("./pin-lock.ts");
  // The board read, the placement and the write-back are one section under
  // the board lock: an agent's save_view running at the same time would
  // otherwise interleave and one pin would be lost. Re-entrant, so `setPins`
  // inside this section runs in it.
  return withPinBoardLock(rootPath, boardSlug, async (): Promise<ViewApplyOutcome> => {
    const board = await listPinBoard(rootPath, boardSlug);
    if (!board.ok) return { ok: false, error: board.error, terminal: false };
    // The approval is the same edit the unlocked board applies at once, so it goes
    // through the same placement rule: a card the operator approves a change to
    // must not slide to the bottom of their board on the way in.
    const placed = placeViewPin(board.value.pins, decision.target.domainSlug, save.value.id, {
      span,
      spanNamed,
    });
    const pinned = await setPins(rootPath, boardSlug, placed.pins, USER_ACTOR, {
      approvedChange: true,
    });
    if (!pinned.ok) return { ok: false, error: pinned.error, terminal: false };
    return { ok: true, value: { viewId: save.value.id, boardSlug } };
  });
}

/**
 * A Decision target names vault paths (`domainSlug`, `pageId`, `mappingId`, a
 * library `id`, a view id, review cadence/period). The proposal body is written
 * by an agent or a model, so the apply path validates the target through the
 * same segment helpers every other path uses. A malformed target can never
 * apply, so it is reported as terminal instead of being retried forever.
 */
function decisionTargetProblem(decision: DecisionRecord): string | null {
  const target = decision.target as unknown as Record<string, unknown>;
  try {
    if (typeof target.domainSlug === "string" && target.domainSlug) {
      assertDomainSlug(target.domainSlug);
    }
    if (typeof target.pageId === "string") {
      assertSafeSegment(target.pageId, "page id");
    }
    if (typeof target.mappingId === "string") {
      assertSafeSegment(target.mappingId, "mapping id");
    }
    if (typeof target.metricId === "string" && target.metricId) {
      assertSafeSegment(target.metricId, "metric id");
    }
    if (typeof target.id === "string" && target.id) {
      assertSafeSegment(target.id, "document id");
    }
    // A view decision carries `viewId: ""` at propose time: the id is minted
    // when the operator approves it (see the view target comment above). An
    // empty id is therefore "a new card", not a path — only a non-empty value
    // is a segment that has to be safe.
    if (typeof target.viewId === "string" && target.viewId) {
      assertSafeSegment(target.viewId, "view id");
    }
    if (typeof target.cadence === "string") {
      assertSafeSegment(target.cadence, "review cadence");
    }
    if (typeof target.period === "string") {
      assertSafeSegment(target.period, "review period");
    }
    if (typeof target.scope === "string") {
      assertSafeSegment(target.scope, "review page scope");
    }
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return null;
}

async function applyApprovedBody(
  rootPath: string,
  decision: DecisionRecord,
): Promise<ApplyOutcome> {
  const targetProblem = decisionTargetProblem(decision);
  if (targetProblem) {
    return { ok: false, error: targetProblem, terminal: true };
  }
  try {
    if (decision.target.type === "agent-pairing") {
      // Approval only flips the row to active. It must not touch access,
      // domainSlugs, or schedule: those are operator grants, set in Personnel.
      const { markConnectedAgent } = await import("./connected-agents.ts");
      const res = await markConnectedAgent(rootPath, decision.target.agentId, "active");
      if (!res.ok) {
        // Only a row that is actually gone is terminal. A transient write
        // failure must leave the Decision pending: resolveDecision records a
        // terminal failure as a rejection, which would strand the roster row
        // at `pending` with no Decision left to activate it.
        if (/^Agent not found/.test(res.error)) {
          return { ok: false, error: "Agent not found", terminal: true };
        }
        return { ok: false, error: res.error, terminal: false };
      }
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "view") {
      const applied = await applyViewDecision(rootPath, decision as DecisionRecord & {
        target: { type: "view"; domainSlug: string; viewId: string };
      });
      if (!applied.ok) return applied;
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "asset") {
      // The operator approved removing the bytes. The store re-checks the
      // citations, because a record may have started citing the asset while the
      // card sat in the inbox: that refusal is permanent for this Decision, so a
      // reference can never be torn out from under a record.
      const { deleteAsset } = await import("./assets.ts");
      const removed = await deleteAsset(rootPath, decision.target.assetId);
      if (!removed.ok) return { ok: false, error: removed.error, terminal: true };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "library-consolidation") {
      // The approval IS the consent the migration needed. A refusal here (a
      // symlink, a malformed record) stays retryable: the operator fixes the
      // named item and approves again, and nothing was written in the meantime.
      const { consolidateLibrary } = await import("./library-consolidation.ts");
      const migrated = await consolidateLibrary(rootPath, { dryRun: false });
      if (!migrated.ok) return { ok: false, error: migrated.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "review") {
      const res = await applyLockedReviewBody(
        rootPath,
        decision.target.cadence,
        decision.target.period,
        decision.proposedBodyMarkdown,
        // The proposal is the agent's; the operator's approval applies it, and
        // the life log names the actor the Decision was filed by — the same
        // attribution every other approved write carries.
        decision.actor,
        // What the Decision was proposed against: the apply keeps a heading whose
        // file content moved on since then (three-way merge), so approving a
        // proposal cannot resurrect another area's stale prose.
        decision.previousBodyMarkdown ?? undefined,
      );
      if (!res.ok) return { ok: false, error: res.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "review-page") {
      const current = await getReviewPageBody(
        rootPath,
        decision.target.cadence,
        decision.target.period,
        decision.target.scope,
      );
      if (!current.ok) return { ok: false, error: current.error, terminal: false };
      const applied = await applyReviewPageBody(rootPath, {
        cadence: decision.target.cadence,
        period: decision.target.period,
        scope: decision.target.scope,
        bodyMarkdown: decision.proposedBodyMarkdown,
        baseRev: typeof decision.target.rev === "number" ? decision.target.rev : current.value.rev,
        actor: decision.actor,
      });
      if (!applied.ok) {
        if (applied.code === "CONFLICT") {
          // The page moved since the proposal was approved. The Decision stays
          // pending with the notice, rather than writing prose the operator never
          // saw or rejecting a proposal that is still wanted.
          return {
            ok: false,
            error: "The page changed after this proposal was approved; it is still pending.",
            terminal: false,
          };
        }
        return { ok: false, error: applied.error, terminal: false };
      }
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "review-skill") {
      // The rules are prose, so the write lives in review-skills.ts exactly as a
      // page write lives in reviews.ts. A file that moved since the proposal was
      // filed leaves the Decision pending with the notice: the operator asked for
      // a change that is still wanted, against rules that have since changed.
      const { getReviewSkill, writeReviewSkill } = await import("./review-skills.ts");
      const cadence = decision.target.cadence;
      const current = await getReviewSkill(rootPath, cadence);
      if (!current.ok) return { ok: false, error: current.error, terminal: false };
      const currentMarkdown = current.value.exists ? current.value.markdown : null;
      if (currentMarkdown !== decision.target.baseMarkdown) {
        return {
          ok: false,
          error:
            "The review rules changed after this proposal was filed, so the proposal is stale; " +
            "it is still pending.",
          terminal: false,
        };
      }
      const written = await writeReviewSkill(
        rootPath,
        cadence,
        decision.proposedBodyMarkdown,
        decision.actor,
      );
      if (!written.ok) return { ok: false, error: written.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "metric-definition") {
      // The store write lives in metrics.ts, exactly as a page write lives in
      // reviews.ts; this path only decides what a refusal means. A stale
      // definition leaves the Decision pending with the notice (the operator
      // asked for a change that is still wanted, against an older version),
      // and an invalid payload leaves it pending so it can be amended.
      const { applyMetricDefinitionChange } = await import("./metrics.ts");
      const applied = await applyMetricDefinitionChange(
        rootPath,
        decision.target,
        decision.actor,
        decision.proposedBodyMarkdown,
      );
      if (!applied.ok) {
        if (applied.stale) {
          return {
            ok: false,
            error:
              "The metric definition changed after this proposal was approved, so the proposal is " +
              "stale; it is still pending.",
            terminal: false,
          };
        }
        return { ok: false, error: applied.error, terminal: false };
      }
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "page") {
      const { getPage, updatePage } = await import("./pages.ts");
      const { USER_ACTOR } = await import("./types.ts");
      const pageRes = await getPage(rootPath, decision.target.domainSlug, decision.target.pageId);
      if (!pageRes.ok) return { ok: false, error: pageRes.error, terminal: false };
      const existing = pageRes.value;
      // The card's diff is against the page as it was filed. If its blocks or
      // title moved since — the operator editing the page while the proposal
      // waited — approval replaces their newer page with the old outline.
      const currentShape = JSON.stringify(
        { title: existing.title, blocks: existing.blocks },
        null,
        2,
      );
      if (
        decision.previousBodyMarkdown !== null &&
        !sameProse(decision.previousBodyMarkdown, currentShape)
      ) {
        return {
          ok: false,
          terminal: false,
          error:
            "The page changed after this proposal was filed, so approving it would replace newer blocks. Re-read it and propose again.",
        };
      }
      if (decision.previousTitle !== null && decision.previousTitle !== existing.title) {
        return {
          ok: false,
          terminal: false,
          error:
            "The page was renamed after this proposal was filed. Re-read it and propose again.",
        };
      }
      const now = new Date().toISOString();
      const nextTitle = decision.proposedTitle !== null ? decision.proposedTitle : existing.title;
      // Parse proposedBodyMarkdown as JSON { title, blocks }
      let blocks = existing.blocks;
      try {
        const parsed = JSON.parse(decision.proposedBodyMarkdown);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.blocks)) {
          blocks = parsed.blocks;
        }
      } catch {
        // If not valid JSON, keep existing blocks
      }
      const updateRes = await updatePage(
        rootPath,
        decision.target.domainSlug,
        decision.target.pageId,
        { title: nextTitle, blocks },
        USER_ACTOR,
      );
      if (!updateRes.ok) return { ok: false, error: updateRes.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "pins") {
      const { setPins } = await import("./pins.ts");
      const { USER_ACTOR } = await import("./types.ts");
      // The body is `{ pins }` — that is what `setPins` files — and a proposal
      // older than that wrapper carries the bare array. A body that is neither
      // is one this app did not write, so it is refused rather than falling back
      // to the seeded defaults: on an approval that really writes (below), that
      // fallback would replace the operator's arrangement with a board they
      // never saw.
      let pins: Parameters<typeof setPins>[2] | null = null;
      try {
        const parsed = JSON.parse(decision.proposedBodyMarkdown) as unknown;
        const candidate = Array.isArray(parsed)
          ? parsed
          : (parsed as { pins?: unknown } | null)?.pins;
        if (Array.isArray(candidate)) pins = candidate as Parameters<typeof setPins>[2];
      } catch {
        // Not JSON: the refusal below names the shape the body has to have.
      }
      if (pins === null) {
        return {
          ok: false,
          error: "Pins proposedBody must be JSON { pins: [...] }",
          terminal: false,
        };
      }
      // `approvedChange` is the whole point of this branch. The board's lock is
      // what filed the Decision, so the approval IS the consent that writes it —
      // exactly as `applyViewDecision` above passes the same flag. Without it the
      // gate re-reads the still-locked board, writes nothing, files a second
      // identical Decision and answers success: an approval that silently does
      // nothing, one duplicate Decision per approve, forever.
      const setRes = await setPins(rootPath, decision.target.domainSlug, pins, USER_ACTOR, {
        approvedChange: true,
      });
      if (!setRes.ok) return { ok: false, error: setRes.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "mapping") {
      const paths = vaultPaths(rootPath);
      // Parse proposedBodyMarkdown as JSON mapping
      let mapping: Record<string, unknown>;
      try {
        mapping = JSON.parse(decision.proposedBodyMarkdown) as Record<string, unknown>;
      } catch {
        return { ok: false, error: "Mapping proposedBody must be valid JSON", terminal: false };
      }
      // Validate columns
      const columns = mapping.columns;
      if (!Array.isArray(columns)) {
        return { ok: false, error: "Mapping must have columns array", terminal: false };
      }
      const databaseId = String(mapping.databaseId ?? "");
      const fingerprint = String(mapping.fingerprint ?? "");
      if (!databaseId) return { ok: false, error: "Mapping missing databaseId", terminal: false };
      if (!fingerprint) return { ok: false, error: "Mapping missing fingerprint", terminal: false };
      // Validate each columnId exists on database
      const dbRes = await getDatabase(rootPath, decision.target.domainSlug, databaseId);
      if (!dbRes.ok) return { ok: false, error: dbRes.error, terminal: false };
      const dbMeta = dbRes.value;
      const validColIds = new Set(dbMeta.columns.map((c) => c.id));
      for (const col of columns) {
        const c = col as { source?: string; columnId?: string };
        if (!c.source || typeof c.source !== "string" || !c.source.trim()) {
          return { ok: false, error: "Every mapping column needs a non-empty source", terminal: false };
        }
        // Empty columnId is allowed (unmapped column); non-empty must be valid
        if (c.columnId && (typeof c.columnId !== "string" || !validColIds.has(c.columnId))) {
          return { ok: false, error: `Mapping column for source "${c.source}" needs a valid columnId`, terminal: false };
        }
      }
      // Write mapping file
      const mapArea = await openLiveDomain(rootPath, decision.target.domainSlug);
      if (!mapArea.ok) return { ok: false, error: mapArea.error, terminal: false };
      const mappingPath = mapArea.value.paths.mapping(decision.target.mappingId);
      await assertPhysicalContainment(rootPath, mappingPath, "write");
      await atomicWriteFile(mappingPath, `${JSON.stringify(mapping, null, 2)}\n`);
      // Log
      await appendLog(rootPath, {
        domainSlug: decision.target.domainSlug,
        type: "mapping.accepted",
        summary: `Mapping accepted: ${decision.target.mappingId} (${databaseId})`,
        payload: { mappingId: decision.target.mappingId, databaseId, fingerprint },
        // KAR-9: the life-log line names the agent that proposed this mapping.
        actor: decision.actor,
      });
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "kit-install") {
      // Approved kit-install Decision → run the install write path (user-level writes).
      const installRes =
        decision.target.kit === "career"
          ? await (await import("./career-kit.ts")).applyCareerKitInstall(rootPath, decision.actor)
          : decision.target.kit === "mentors"
            ? await (await import("./mentors-kit.ts")).applyMentorsKitInstall(
                rootPath,
                decision.actor,
              )
            : await (await import("./finance-kit.ts")).applyFinanceKitInstall(
                rootPath,
                decision.actor,
              );
      if (!installRes.ok) return { ok: false, error: installRes.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "assumption-set") {
      // Approved assumption-set Decision → upsert the row before the library else.
      let payload: { rowId: string; name: string; horizonMonths: number; deltas: unknown[] };
      try {
        payload = JSON.parse(decision.proposedBodyMarkdown);
      } catch {
        return { ok: false, error: "Assumption set proposedBody must be valid JSON", terminal: false };
      }
      const { upsertRow } = await import("./domain-databases.ts");
      const res = await upsertRow(rootPath, "financial", "finance:assumption-sets", {
        id: String(payload.rowId),
        cells: {
          name: String(payload.name ?? ""),
          horizon_months: Number.isFinite(payload.horizonMonths) ? Math.max(1, Math.min(60, payload.horizonMonths)) : 12,
          deltas: JSON.stringify(Array.isArray(payload.deltas) ? payload.deltas : []),
        },
      });
      if (!res.ok) return { ok: false, error: res.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "goal") {
      let command: GoalsCommand;
      try {
        command = JSON.parse(decision.proposedBodyMarkdown) as GoalsCommand;
      } catch {
        return { ok: false, error: "Goal proposedBody must be valid JSON", terminal: false };
      }
      if (!command || typeof command !== "object" || typeof command.type !== "string") {
        return { ok: false, error: "Goal proposedBody must be a GoalsCommand object", terminal: false };
      }
      const { applyGoalsCommand } = await import("./goals.ts");
      const res = await applyGoalsCommand(rootPath, command, decision.actor);
      if (!res.ok) return { ok: false, error: res.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "project") {
      // Approved project Decision → run the project write path. Parsed from JSON
      // on disk, so treated as untrusted rather than as the union: the runtime
      // guards below must stay reachable for a body that is not a ProjectCommand.
      const { projectClose, projectCreate, projectUpdate } = await import("./projects.ts");
      let command: ProjectCommand;
      try {
        command = JSON.parse(decision.proposedBodyMarkdown) as ProjectCommand;
      } catch {
        return { ok: false, error: "Project proposedBody must be valid JSON", terminal: false };
      }
      if (
        !command ||
        typeof command !== "object" ||
        typeof command.type !== "string" ||
        typeof command.id !== "string" ||
        !command.id.trim()
      ) {
        return {
          ok: false,
          error: "Project proposedBody must be a ProjectCommand object with an id",
          terminal: false,
        };
      }

      // The propose side files the minted project id on the target, and the body
      // carries the same id. Back-filling it here keeps a Decision filed by an
      // older path (or with only the body) collatable onto its project: the
      // resolved record is written back from this same object.
      if (decision.target.id !== command.id) {
        decision.target = { type: "project", id: command.id };
      }

      // Read before the branches below exhaust the union, so the unknown-command
      // error can still name what it saw.
      const commandType = command.type;

      if (command.type === "createProject") {
        // The command is the create input: nullable goalId and every rich field
        // are validated by projectCreate, so approve writes exactly the file the
        // operator approved while it was pending.
        const res = await projectCreate(rootPath, command, decision.actor);
        if (!res.ok) return { ok: false, error: res.error, terminal: false };
        return { ok: true, value: undefined };
      }
      if (command.type === "updateProject") {
        if (!command.patch || typeof command.patch !== "object" || Array.isArray(command.patch)) {
          return {
            ok: false,
            error: "Project update proposedBody needs a patch object",
            terminal: false,
          };
        }
        const res = await projectUpdate(rootPath, command.id, command.patch, decision.actor);
        if (!res.ok) return { ok: false, error: res.error, terminal: false };
        return { ok: true, value: undefined };
      }
      if (command.type === "closeProject") {
        const res = await projectClose(rootPath, command.id, decision.actor);
        if (!res.ok) return { ok: false, error: res.error, terminal: false };
        return { ok: true, value: undefined };
      }
      return { ok: false, error: `Unknown project command: ${String(commandType)}`, terminal: false };
    }
    if (decision.target.type === "day-template") {
      let command: MapCommand;
      try {
        command = JSON.parse(decision.proposedBodyMarkdown) as MapCommand;
      } catch {
        return { ok: false, error: "Day template proposedBody must be valid JSON", terminal: false };
      }
      if (!command || typeof command !== "object" || typeof command.type !== "string") {
        return { ok: false, error: "Day template proposedBody must be a map Command object", terminal: false };
      }
      const { applyMapCommand } = await import("./map/persist.ts");
      // Approved by the operator, so the map actor is "user" even when the agent proposed it.
      const res = await applyMapCommand(rootPath, command, "user");
      if (!res.ok) return { ok: false, error: res.error, terminal: false };
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "database-row") {
      const { getRow, upsertRow, deleteRow } = await import("./domain-databases.ts");
      let body: DatabaseDecisionBody;
      try {
        body = JSON.parse(decision.proposedBodyMarkdown) as DatabaseDecisionBody;
      } catch {
        return { ok: false, error: "Database row proposedBody must be valid JSON", terminal: false };
      }
      if (!body || typeof body !== "object" || typeof body.op !== "string") {
        return { ok: false, error: "Database row proposedBody must be a DatabaseDecisionBody", terminal: false };
      }
      const { domainSlug, databaseId, rowId } = decision.target;

      // Archived is terminal: isDomainLive will not un-archive on a retry.
      if (!(await isDomainLive(rootPath, domainSlug))) {
        return {
          ok: false,
          error: `Domain not found or archived: ${domainSlug}`,
          terminal: true,
        };
      }

      if (body.op === "delete") {
        if (!rowId) {
          return { ok: false, error: "A delete Decision needs a rowId", terminal: false };
        }
        // Staleness guard, the same rule the upsert branch applies below: a
        // Decision proposed against a row that has moved on must not delete the
        // newer state the operator never saw on the card.
        if (typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt) {
          const current = await getRow(rootPath, domainSlug, databaseId, rowId);
          if (!current.ok) {
            return {
              ok: false,
              error: `Row changed: the row this Decision proposed against is gone (${rowId})`,
              terminal: true,
            };
          }
          if (current.value.updatedAt !== body.expectedUpdatedAt) {
            return {
              ok: false,
              error:
                `Row changed since this was proposed (expected ${body.expectedUpdatedAt}, ` +
                `found ${current.value.updatedAt}). Re-read the row and propose again.`,
              terminal: true,
            };
          }
        }
        const deleted = await deleteRow(rootPath, domainSlug, databaseId, rowId);
        if (!deleted.ok) {
          // The row is gone for good: a retry cannot find it either.
          return { ok: false, error: deleted.error, terminal: deleted.error.startsWith("Row not found") };
        }
        return { ok: true, value: undefined };
      }

      if (body.op !== "upsert") {
        return { ok: false, error: `Unknown database row op: ${body.op}`, terminal: false };
      }
      if (!body.cells || typeof body.cells !== "object" || Array.isArray(body.cells)) {
        return { ok: false, error: "Database row proposedBody needs a cells object", terminal: false };
      }

      // Staleness guard. upsertRow is a full replace, so applying cells captured
      // before an intervening edit would erase everything that happened since.
      if (typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt) {
        if (!rowId) {
          return { ok: false, error: "expectedUpdatedAt given for a create", terminal: false };
        }
        const current = await getRow(rootPath, domainSlug, databaseId, rowId);
        if (!current.ok) {
          return {
            ok: false,
            error: `Row changed: the row this Decision proposed against is gone (${rowId})`,
            terminal: true,
          };
        }
        if (current.value.updatedAt !== body.expectedUpdatedAt) {
          return {
            ok: false,
            error:
              `Row changed since this was proposed (expected ${body.expectedUpdatedAt}, ` +
              `found ${current.value.updatedAt}). Re-read the row and propose again.`,
            terminal: true,
          };
        }
      }

      // Finance referential + posted-row rules, re-checked at apply time.
      const referential = await checkDatabaseCells(rootPath, domainSlug, databaseId, body.cells);
      if (!referential.ok) {
        return { ok: false, error: referential.error, terminal: true };
      }

      const written = await upsertRow(rootPath, domainSlug, databaseId, {
        id: rowId ?? undefined,
        cells: body.cells,
      });
      if (!written.ok) {
        // validateCells rejects unknown column ids and bad values; re-approving
        // the same cells re-validates identically. Everything else is I/O.
        return { ok: false, error: written.error, terminal: isTerminalCellError(written.error) };
      }
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "database-batch") {
      const { insertRows } = await import("./domain-databases.ts");
      let body: DatabaseBatchDecisionBody;
      try {
        body = JSON.parse(decision.proposedBodyMarkdown) as DatabaseBatchDecisionBody;
      } catch {
        return { ok: false, error: "Database batch proposedBody must be valid JSON", terminal: false };
      }
      if (!body || body.op !== "insert-rows" || !Array.isArray(body.rows) || body.rows.length < 1) {
        return { ok: false, error: "Database batch proposedBody must be an insert-rows body", terminal: false };
      }
      const { domainSlug, databaseId } = decision.target;
      if (!(await isDomainLive(rootPath, domainSlug))) {
        return { ok: false, error: `Domain not found or archived: ${domainSlug}`, terminal: true };
      }
      for (const row of body.rows) {
        if (!row || typeof row.id !== "string" || !row.id.trim()) {
          return { ok: false, error: "Database batch row is missing an id", terminal: false };
        }
        if (!row.cells || typeof row.cells !== "object" || Array.isArray(row.cells)) {
          return { ok: false, error: "Database batch row needs a cells object", terminal: false };
        }
        const referential = await checkDatabaseCells(rootPath, domainSlug, databaseId, row.cells);
        if (!referential.ok) return { ok: false, error: referential.error, terminal: true };
      }
      const written = await insertRows(
        rootPath,
        domainSlug,
        databaseId,
        body.rows.map((row) => ({ id: row.id, cells: row.cells })),
      );
      if (!written.ok) {
        const terminal =
          written.error.startsWith("Row id already exists") || isTerminalCellError(written.error);
        return { ok: false, error: written.error, terminal };
      }
      return { ok: true, value: undefined };
    }
    if (decision.target.type === "database") {
      const { createDatabase, addDatabaseColumn } = await import("./domain-databases.ts");
      let body: DatabaseDecisionBody;
      try {
        body = JSON.parse(decision.proposedBodyMarkdown) as DatabaseDecisionBody;
      } catch {
        return { ok: false, error: "Database proposedBody must be valid JSON", terminal: false };
      }
      if (!body || typeof body !== "object" || typeof body.op !== "string") {
        return { ok: false, error: "Database proposedBody must be a DatabaseDecisionBody", terminal: false };
      }
      const { domainSlug, databaseId } = decision.target;

      if (!(await isDomainLive(rootPath, domainSlug))) {
        return {
          ok: false,
          error: `Domain not found or archived: ${domainSlug}`,
          terminal: true,
        };
      }

      if (body.op === "create-database") {
        // The id was minted at propose time, so the target can name the database
        // it proposes. No name-uniqueness check is added (spec Open Question 6).
        const created = await createDatabase(rootPath, domainSlug, {
          name: String(body.name ?? ""),
          id: databaseId,
        });
        if (!created.ok) {
          // A missing name cannot be fixed by re-approving; neither can a domain
          // that was archived while the Decision sat pending.
          const terminal = /^Database name is required|^Domain not found or archived/.test(
            created.error,
          );
          return { ok: false, error: created.error, terminal };
        }
        // Columns were validated at propose time, so any failure to add one now
        // means the vault moved underneath the proposal (the relation target was
        // deleted, the registry changed). Re-approving cannot repair that, and
        // the database already exists — retrying would leave a duplicate — so the
        // half-applied Decision is recorded terminal instead of stranded pending.
        const columns = Array.isArray(body.columns) ? body.columns : [];
        for (const spec of columns) {
          if (
            !spec ||
            typeof spec !== "object" ||
            typeof spec.name !== "string" ||
            !spec.name.trim() ||
            typeof spec.type !== "string"
          ) {
            return {
              ok: false,
              error: "Database column spec is malformed",
              terminal: true,
            };
          }
          const added = await addDatabaseColumn(rootPath, domainSlug, databaseId, {
            name: spec.name.trim(),
            type: spec.type as DatabaseColumnType,
            options: Array.isArray(spec.options) ? spec.options.map(String) : undefined,
            relationDatabaseId:
              typeof spec.relationDatabaseId === "string"
                ? spec.relationDatabaseId
                : undefined,
          });
          if (!added.ok) {
            return {
              ok: false,
              error: `Column "${spec.name}": ${added.error}`,
              terminal: true,
            };
          }
        }
        return { ok: true, value: undefined };
      }

      if (body.op === "add-column") {
        if (!(await isDomainLive(rootPath, domainSlug))) {
          return { ok: false, error: `Domain not found or archived: ${domainSlug}`, terminal: true };
        }
        const added = await addDatabaseColumn(rootPath, domainSlug, databaseId, {
          name: String(body.name ?? ""),
          type: body.type as DatabaseColumnType,
          options: Array.isArray(body.options) ? body.options.map(String) : undefined,
          relationDatabaseId:
            typeof body.relationDatabaseId === "string" ? body.relationDatabaseId : undefined,
        });
        if (!added.ok) {
          // A bad type, a select with no options, a missing relation target, a
          // missing name, or a name the table already carries (someone added it
          // while the card waited): re-approving re-validates identically.
          const terminal = /Unknown column type|select requires|relation requires|Target database not found|Column name is required|already exists/.test(
            added.error,
          );
          return { ok: false, error: added.error, terminal };
        }
        return { ok: true, value: undefined };
      }

      if (body.op === "add-column-option") {
        const { updateDatabaseColumnOptions } = await import("./domain-databases.ts");
        const columnId = typeof body.columnId === "string" ? body.columnId.trim() : "";
        const options = Array.isArray(body.options) ? body.options.map(String) : [];
        // Everything named here is re-validated: the operator can amend the
        // proposal before approving, and the column can be gone by then.
        if (!columnId) {
          return { ok: false, error: "An option change must name the column", terminal: true };
        }
        if (options.length === 0) {
          return { ok: false, error: "An option change needs at least one option", terminal: true };
        }
        const updated = await updateDatabaseColumnOptions(
          rootPath,
          domainSlug,
          databaseId,
          columnId,
          options,
        );
        if (!updated.ok) {
          // A column that no longer exists, or one that is not a select, cannot
          // be repaired by re-approving the same card.
          const terminal = /Column not found|is not a select|Database not found|options must be an array/.test(
            updated.error,
          );
          return { ok: false, error: updated.error, terminal };
        }
        return { ok: true, value: undefined };
      }

      if (body.op === "delete-database") {
        // The whole check-and-write lives in database-lifecycle.ts: the propose
        // path and this path must agree about the guards, the fingerprint and
        // what "changed since this was proposed" means. Everything it refuses is
        // a fact about the vault, so re-approving changes nothing and the outcome
        // is terminal; anything else is I/O and stays retryable.
        const { applyDatabaseDelete, isTerminalDatabaseLifecycleError } = await import(
          "./database-lifecycle.ts"
        );
        const applied = await applyDatabaseDelete(
          rootPath,
          domainSlug,
          databaseId,
          decision.domainSlugs,
          body,
          decision.actor,
        );
        if (!applied.ok) {
          return {
            ok: false,
            error: applied.error,
            terminal: isTerminalDatabaseLifecycleError(applied.error),
          };
        }
        return { ok: true, value: undefined };
      }

      if (body.op === "merge-databases") {
        const { applyDatabaseMerge, isTerminalDatabaseLifecycleError } = await import(
          "./database-lifecycle.ts"
        );
        // The body names its sources; a malformed list is a Decision that can
        // never apply, but it is not the vault's fault — the amend path can still
        // correct it, so it is reported as retryable exactly as an unknown op is.
        const proposedSources = Array.isArray(body.sources) ? body.sources : [];
        const sourceIds = proposedSources.map((source) =>
          source && typeof source.databaseId === "string" ? source.databaseId : "",
        );
        if (sourceIds.length === 0 || sourceIds.some((id) => !id)) {
          return {
            ok: false,
            error: "A merge Decision names at least one source database",
            terminal: false,
          };
        }
        const applied = await applyDatabaseMerge(
          rootPath,
          domainSlug,
          databaseId,
          sourceIds,
          body,
          decision.actor,
        );
        if (!applied.ok) {
          return {
            ok: false,
            error: applied.error,
            terminal: isTerminalDatabaseLifecycleError(applied.error),
          };
        }
        return { ok: true, value: undefined };
      }

      return { ok: false, error: `Unknown database op: ${body.op}`, terminal: false };
    }
    if (decision.target.type === "doctrine") {
      if (!(await isDomainLive(rootPath, decision.target.domainSlug))) {
        return {
          ok: false,
          error: `Area is locked or unavailable: ${decision.target.domainSlug}`,
          terminal: false,
        };
      }
      const docArea = await openLiveDomain(rootPath, decision.target.domainSlug);
      if (!docArea.ok) return { ok: false, error: docArea.error, terminal: false };
      const docPath = docArea.value.paths.documentMd(decision.target.kind);
      await assertPhysicalContainment(rootPath, docPath, "read");

      let raw: string;
      try {
        raw = await fs.readFile(docPath, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
          return { ok: false, error: `Document not found: ${decision.target.domainSlug}/${decision.target.kind}`, terminal: false };
        }
        throw e;
      }

      const { data, body } = parseFrontmatter(raw);
      const existingLocked = typeof data.locked === "boolean" ? data.locked : data.status === "forged";
      const existingTitle =
        typeof data.title === "string" ? data.title : DOCUMENT_KIND_LABELS[decision.target.kind];
      const now = new Date().toISOString();

      // The operator's consent is for the diff they were shown. If the document
      // moved on since it was filed — their own edit, another surface, a sync
      // client — approving would replace newer text with prose written against
      // the older version. Database rows and metric definitions already refuse
      // this; the prose targets did not, so an approval could silently undo an
      // edit made after the card was read.
      if (
        decision.previousBodyMarkdown !== null &&
        !sameProse(decision.previousBodyMarkdown, body)
      ) {
        return {
          ok: false,
          terminal: false,
          error: `${DOCUMENT_KIND_LABELS[decision.target.kind]} changed after this proposal was filed, so approving it would replace newer text. Re-read it and propose again.`,
        };
      }
      if (decision.previousTitle !== null && decision.previousTitle !== existingTitle) {
        return {
          ok: false,
          terminal: false,
          error: `${DOCUMENT_KIND_LABELS[decision.target.kind]} was renamed after this proposal was filed. Re-read it and propose again.`,
        };
      }

      // Write proposed title when proposedTitle is non-null; otherwise keep existing title.
      const nextTitle = decision.proposedTitle !== null ? decision.proposedTitle : existingTitle;
      const proposedBody = decision.proposedBodyMarkdown;
      const nextBody =
        proposedBody === "" || proposedBody.endsWith("\n")
          ? proposedBody
          : `${proposedBody}\n`;

      const md = serializeFrontmatter(
        {
          title: nextTitle,
          locked: existingLocked,
          updatedAt: now,
        },
        nextBody,
      );
      await assertPhysicalContainment(rootPath, docPath, "write");
      await atomicWriteFile(docPath, md);
      if (body !== nextBody || existingTitle !== nextTitle) {
        const revisionRes = await appendDoctrineRevision(
          rootPath,
          decision.target.domainSlug,
          decision.target.kind,
          {
            savedAt: now,
            title: nextTitle,
            previousTitle: existingTitle,
            bodyMarkdown: nextBody,
            previousBodyMarkdown: body,
            note: decision.rationale ?? null,
            source: "decision",
            actor: decision.actor,
          },
        );
        if (!revisionRes.ok) {
          return { ok: false, error: revisionRes.error, terminal: false };
        }
      }
      return { ok: true, value: undefined };
    } else {
      // Library: load record (including locked), write title + body, keep locked.
      const noteRes = await libraryGet(rootPath, decision.target.id);
      if (!noteRes.ok) {
        // `libraryGet` answers "not found" for a missing file, a deleted
        // tombstone and a note hidden by a locked area alike. Only a file that
        // is genuinely absent may be created here: creating over a deleted note
        // resurrects it (dropping its lock and tags), and creating over a note
        // hidden by a lock would write into an area the operator closed.
        const presence = await libraryNotePresence(rootPath, decision.target.id);
        if (presence === "deleted") {
          return {
            ok: false,
            terminal: true,
            error:
              "The note was deleted after this proposal was filed, so there is nothing to update. File a new proposal.",
          };
        }
        if (presence !== "missing") {
          return { ok: false, error: "Document not found", terminal: false };
        }
        // Agent-proposed note that did not exist at propose time. Approve creates it
        // under the id the decision was filed with.
        if (decision.proposedTitle === null) {
          return { ok: false, error: "Document not found", terminal: false };
        }
        const { libraryCreate } = await import("./library-documents.ts");
        const created = await libraryCreate(rootPath, {
          id: decision.target.id,
          title: decision.proposedTitle,
          bodyMarkdown: decision.proposedBodyMarkdown,
          domainSlugs: decision.domainSlugs,
        });
        if (!created.ok) return { ok: false, error: created.error, terminal: false };
        return { ok: true, value: undefined };
      }
      const existing = noteRes.value;

      // Same consent rule as a doctrine document: the diff on the card is
      // against the note as it stood when the proposal was filed. If its body,
      // title or areas moved since, approving replaces the operator's newer
      // version with prose written against the old one.
      const noteChanges: string[] = [];
      if (
        decision.previousBodyMarkdown !== null &&
        !sameProse(decision.previousBodyMarkdown, existing.bodyMarkdown)
      ) {
        noteChanges.push("body");
      }
      if (decision.previousTitle !== null && decision.previousTitle !== existing.title) {
        noteChanges.push("title");
      }
      if (
        decision.proposedDomainSlugs !== null &&
        decision.previousDomainSlugs !== null &&
        !sameSlugList(decision.previousDomainSlugs, existing.domainSlugs)
      ) {
        noteChanges.push("areas");
      }
      if (noteChanges.length > 0) {
        return {
          ok: false,
          terminal: false,
          error: `The note changed after this proposal was filed (${noteChanges.join(", ")}), so approving it would replace newer work. Re-read it and propose again.`,
        };
      }

      const now = new Date().toISOString();
      const nextTitle =
        decision.proposedTitle !== null ? decision.proposedTitle : existing.title;
      // A proposal that changes the tags applies them; one that does not leaves
      // them exactly as the note had them. Re-validated here because the vault can
      // move between the filing and the answer.
      let nextDomainSlugs = existing.domainSlugs;
      if (decision.proposedDomainSlugs !== null) {
        const normalized = await normalizeDomains(rootPath, decision.proposedDomainSlugs);
        if (!normalized.ok) {
          // An area directory that was removed cannot come back by approving
          // again, so this is terminal rather than a stranded pending card.
          return { ok: false, error: normalized.error, terminal: true };
        }
        nextDomainSlugs = normalized.value;
      }
      const md = serializeFrontmatter(
        {
          title: nextTitle,
          domains: JSON.stringify(nextDomainSlugs),
          createdAt: existing.createdAt,
          updatedAt: now,
          deletedAt: existing.deletedAt,
          locked: existing.locked,
        },
        decision.proposedBodyMarkdown,
      );
      // Keep unquoted title style for titles without spaces.
      const raw = md.replace(/^title: "([^"\\]+)"$/m, "title: $1");
      const paths = vaultPaths(rootPath);
      const libraryPath = paths.libraryDocumentMd(decision.target.id);
      await assertPhysicalContainment(rootPath, libraryPath, "write");
      await atomicWriteFile(libraryPath, raw);
      return { ok: true, value: undefined };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), terminal: false };
  }
}

/**
 * One Decision by id, exactly as it sits on disk. The phone door reads this to
 * check a body fits on the phone before it lets an approval through; nothing is
 * written.
 */
export async function readDecision(
  rootPath: string,
  id: string,
): Promise<Result<DecisionRecord>> {
  try {
    const paths = vaultPaths(rootPath);
    const filePath = paths.decisionJson(id);
    await assertPhysicalContainment(rootPath, filePath, "read");
    try {
      return { ok: true, value: await readDecisionFile(filePath) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Decision not found: ${id}` };
      }
      throw e;
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function resolveDecision(
  rootPath: string,
  id: string,
  resolution: "approved" | "rejected",
): Promise<Result<DecisionRecord>> {
  try {
    if (resolution !== "approved" && resolution !== "rejected") {
      return { ok: false, error: `Invalid resolution: ${String(resolution)}` };
    }

    const paths = vaultPaths(rootPath);
    const filePath = paths.decisionJson(id);
    await assertPhysicalContainment(rootPath, filePath, "read");

    let decision: DecisionRecord;
    try {
      decision = await readDecisionFile(filePath);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Decision not found: ${id}` };
      }
      throw e;
    }

    if (decision.status !== "pending") {
      return {
        ok: false,
        error: `Decision is already ${decision.status}`,
      };
    }

    const now = new Date().toISOString();

    // KAR-70: rejecting a pairing Decision is a roster transition, not just a
    // file edit. It runs before the Decision file is written, so a rejection
    // that cannot land never leaves a resolved Decision pointing at a row that
    // still says pending — which would answer PAIRING_PENDING forever to a
    // bearer the operator has already turned away.
    if (resolution === "rejected" && decision.target.type === "agent-pairing") {
      const { markConnectedAgent } = await import("./connected-agents.ts");
      const res = await markConnectedAgent(
        rootPath,
        decision.target.agentId,
        "rejected",
      );
      if (!res.ok) {
        // A row that is genuinely gone is terminal: recording the rejection is
        // still the right record, since the operator did decide. Anything else
        // is a transient write failure, so the Decision stays pending and the
        // operator can reject again.
        if (!/^Agent not found/.test(res.error)) {
          return { ok: false, error: res.error };
        }
      }
    }

    if (resolution === "approved") {
      const applyRes = await applyApprovedBody(rootPath, decision);
      if (!applyRes.ok) {
        if (applyRes.terminal) {
          // An operator-edited proposal is not terminal in the sense KAR-64
          // meant. That ruling rests on "re-approving re-validates identically",
          // and it no longer holds once the proposal can be corrected: recording
          // a rejection here would destroy the Decision the operator was in the
          // middle of fixing. It stays pending, the error goes back to the inbox,
          // and the operator can amend it again or reject it deliberately.
          if (decision.amendedAt !== null) {
            return { ok: false, error: applyRes.error };
          }
          // Permanent: record the outcome instead of stranding the decision
          // pending forever with no way for anyone to act on it. The operator
          // did approve this, so `reason` is what tells the two rejections apart.
          decision = {
            ...decision,
            status: "rejected",
            reason: applyRes.error,
            resolvedAt: now,
          };
          await writeDecisionFile(rootPath, filePath, decision);
          await indexWrittenDecision(rootPath, filePath, decision);
          const failedLog = await appendLog(paths.root, {
            domainSlug: decision.domainSlugs[0] ?? null,
            type: "decision.resolved",
            summary: `Decision rejected: proposal no longer applies (${decision.title})`,
            payload: { id: decision.id, resolution: "rejected", documentKind: decision.target.type },
            actor: decision.actor,
          });
          if (!failedLog.ok) return failedLog;
        }
        // Transient: the record is untouched and the operator can approve again.
        return { ok: false, error: applyRes.error };
      }
    }

    decision = {
      ...decision,
      status: resolution,
      resolvedAt: now,
    };
    await writeDecisionFile(rootPath, filePath, decision);
    await indexWrittenDecision(rootPath, filePath, decision);

    const logRes = await appendLog(paths.root, {
      domainSlug: decision.domainSlugs[0] ?? null,
      type: "decision.resolved",
      summary: `Decision ${resolution}: ${decision.title}`,
      payload: { id: decision.id, resolution, documentKind: decision.target.type },
      actor: decision.actor,
    });
    if (!logRes.ok) return logRes;

    return { ok: true, value: decision };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
