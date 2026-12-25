import fs from "node:fs/promises";
import path from "node:path";
import { autoApproveInsertsFromUnknown, countWeeklyVaultFiles } from "./agents.ts";
import { chatQuestionsFromUnknown } from "./chat-questions.ts";
import { decisionInboxFromUnknown } from "./decision-inbox.ts";
import { readOrCreateDoctrineFile } from "./domain-documents.ts";
import { ensureSeededAreas } from "./domains.ts";
import { loadGoals } from "./goals.ts";
import { readLog } from "./log.ts";
import { legacyOnboardingRecord, readOnboardingProposal, readOnboardingRecord } from "./onboarding.ts";
import { unsafeAdminDomainPaths, vaultPaths } from "./paths.ts";
import { ensureMapOnOpen } from "./map/persist.ts";
import { listPlanningIndex } from "./planning-stubs.ts";
import { listReviewIndex, migrateLegacyReviews } from "./reviews.ts";
import { reviewAvailabilityFromUnknown } from "./review-availability.ts";
import {
  DOCUMENT_KINDS,
  SCHEMA_VERSION,
  type AgentHire,
  type DecisionRecord,
  type DocumentKind,
  type DoctrineDocument,
  type DomainMeta,
  type DomainRecord,
  type Goal,
  type LifequestJson,
  type OnboardingProposal,
  type OnboardingRecord,
  type PlanningIndexEntry,
  type Result,
  type ReviewIndexEntry,
  type VaultSettings,
  type VaultSnapshot,
} from "./types.ts";

/**
 * How many files are read at once inside the open.
 *
 * Sixteen is the number the rest of the engine uses for a burst of independent
 * small reads (`captureDoctrineBaseline`). It is high enough that a vault of
 * forty areas is three passes rather than forty, and low enough that the fd
 * table and the event loop are never the thing being measured.
 */
const OPEN_READ_CHUNK = 16;

/** `chunked` applies `work` to `items` with at most `OPEN_READ_CHUNK` in flight. */
async function chunked<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += OPEN_READ_CHUNK) {
    out.push(...(await Promise.all(items.slice(i, i + OPEN_READ_CHUNK).map(work))));
  }
  return out;
}

/**
 * One area: its metadata, and one doctrine document per kind.
 *
 * The documents are read TOGETHER. `readOrCreateDoctrineFile` is per file and
 * completely independent, and reading them one after another made every area a
 * fixed multiple of a file read instead of one round of I/O.
 */
async function loadDomain(rootPath: string, slug: string): Promise<DomainRecord> {
  const dp = unsafeAdminDomainPaths(rootPath, slug);
  const metaRaw = await fs.readFile(dp.json, "utf8");
  const meta = JSON.parse(metaRaw) as DomainMeta;
  const documents = {} as Record<DocumentKind, DoctrineDocument>;
  const loaded = await Promise.all(
    DOCUMENT_KINDS.map(async (kind) => ({
      kind,
      document: await readOrCreateDoctrineFile(dp.documentMd(kind), kind),
    })),
  );
  for (const { kind, document } of loaded) documents[kind] = document;
  return { slug, meta, documents };
}

/**
 * The settings file, in the one shape the rest of the app reads.
 *
 * A vault written before one of these switches existed has no key at all; the
 * tolerant reads give it the shipped defaults rather than leaving the renderer
 * to guess, so the settings page, the watcher and the review windows never
 * disagree. Reading must not rewrite settings.json, which is why the defaults
 * are applied here rather than stored.
 */
async function readSettings(paths: ReturnType<typeof vaultPaths>): Promise<VaultSettings> {
  const settingsRaw = await fs.readFile(paths.settingsJson, "utf8");
  const parsedSettings = JSON.parse(settingsRaw) as VaultSettings;
  return {
    ...parsedSettings,
    weekStartDay:
      parsedSettings.weekStartDay === "sunday" ||
      parsedSettings.weekStartDay === "monday"
        ? parsedSettings.weekStartDay
        : "monday",
    autoApproveInserts: autoApproveInsertsFromUnknown(parsedSettings.autoApproveInserts),
    chatQuestions: chatQuestionsFromUnknown(parsedSettings.chatQuestions),
    // Same rule for the review windows: a vault written before they existed has
    // no key, and reading must not rewrite settings.json. The tolerant read
    // gives it the shipped defaults so the Review page, the period pack and the
    // write gate all agree on which review is open.
    decisionInbox: decisionInboxFromUnknown(parsedSettings.decisionInbox),
    reviewAvailability: reviewAvailabilityFromUnknown(
      parsedSettings.reviewAvailability,
    ),
  };
}

/** The hired-agent roster. An unreadable `hires` reads as no hires. */
async function readAgents(paths: ReturnType<typeof vaultPaths>): Promise<AgentHire[]> {
  const agentsRaw = await fs.readFile(paths.agentsJson, "utf8");
  const agentsParsed = JSON.parse(agentsRaw) as { hires?: AgentHire[] };
  return Array.isArray(agentsParsed.hires) ? agentsParsed.hires : [];
}

/**
 * One unparseable Decision file must not fail the whole vault open (the snapshot
 * answers an error and the app refuses to draw). The inbox's own read path
 * reports the unreadable file; here it is only skipped, and left exactly as it
 * is on disk. The files themselves are read together — an inbox of fifty
 * Decisions was fifty sequential reads.
 */
async function readDecisions(paths: ReturnType<typeof vaultPaths>): Promise<DecisionRecord[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(paths.decisionsDir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return [];
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name);
  const read = await chunked(files, async (name) => {
    try {
      const raw = await fs.readFile(path.join(paths.decisionsDir, name), "utf8");
      return JSON.parse(raw) as DecisionRecord;
    } catch {
      return null;
    }
  });
  return read.filter((record): record is DecisionRecord => record !== null);
}

/**
 * Every area folder, read together.
 *
 * `domains/` is a folder the operator syncs, copies, restores from a backup and
 * checks out of git, so the names in it are not only ones this app minted. Two
 * failures come out of that and both are handled per folder, not per open:
 *
 *  - a name the segment fence refuses (`..` inside it, over 128 characters, a
 *    reserved character) throws from `vaultPaths`, and that used to throw out of
 *    the whole open: every area, the decision inbox, the map and the chat were
 *    gone, with `Invalid domain slug: "…"` as the only answer — a slug the
 *    operator never typed and cannot see in the app;
 *  - a folder with no `domain.json`, or a torn one, throws ENOENT.
 *
 * So one folder that cannot be read is skipped and left exactly as it is on
 * disk — it is the operator's data, and renaming or deleting it is their
 * decision. The decision inbox reads an unreadable record the same way.
 */
async function readDomains(rootPath: string): Promise<DomainRecord[]> {
  const paths = vaultPaths(rootPath);
  let slugs: string[];
  try {
    const domainEntries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
    slugs = domainEntries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return [];
  }
  const loaded = await chunked(slugs, async (slug) => {
    try {
      return await loadDomain(rootPath, slug);
    } catch {
      return null;
    }
  });
  const domains = loaded.filter((record): record is DomainRecord => record !== null);
  // Stable domain order by sortOrder then slug
  domains.sort((a, b) => {
    if (a.meta.sortOrder !== b.meta.sortOrder) return a.meta.sortOrder - b.meta.sortOrder;
    return a.slug.localeCompare(b.slug);
  });
  return domains;
}

/**
 * Open a vault: the manifest, then everything it names.
 *
 * Only two ordering rules survive here, and both are real:
 *
 *  1. `lifequest.json` is read FIRST, alone. Its schema version decides whether
 *     this vault may be opened at all, and reading nine other files before
 *     discovering the vault is from the future is work thrown away.
 *  2. `ensureSeededAreas` runs before `domains/` is listed — a seed that does not
 *     exist on disk yet has to be created before it can be read, and the list is
 *     what the seeding makes true.
 *
 * Everything else was a sequential chain for no reason: settings, agents, the
 * Decisions inbox and the life log have no relationship to each other, and the
 * map, the goals and the notebook migration touch three different trees. They
 * are read in bursts now, which is what makes opening (and every refresh) stop
 * being a waterfall whose length is the number of areas.
 *
 * Error semantics are unchanged: a malformed Decision or area folder is still
 * skipped rather than failing the open, an unreadable log or a failed seed still
 * fails it with that error, and the notebook migration still runs before the
 * review index is read and still cannot fail the open.
 */
export async function openVault(rootPath: string): Promise<Result<VaultSnapshot>> {
  try {
    const paths = vaultPaths(rootPath);
    const lifequestRaw = await fs.readFile(paths.lifequestJson, "utf8");
    const lifequest = JSON.parse(lifequestRaw) as LifequestJson;
    if (lifequest.schemaVersion !== SCHEMA_VERSION) {
      return {
        ok: false,
        error: `Unsupported schemaVersion ${String((lifequest as { schemaVersion?: unknown }).schemaVersion)}; expected ${SCHEMA_VERSION}`,
      };
    }

    // ── burst 1: the four vault-level records ──────────────────────────────
    const [settings, agents, decisions, logRes] = await Promise.all([
      readSettings(paths),
      readAgents(paths),
      readDecisions(paths),
      readLog(paths.root),
    ]);
    if (!logRes.ok) return logRes;
    const log = logRes.value;

    // New seeds land locked, with no log line. A stamp in .lifequest records
    // which slugs have already been offered, so a deleted area stays deleted.
    const seeded = await ensureSeededAreas(paths.root);
    if (!seeded.ok) return seeded;

    const domains = await readDomains(paths.root);

    // ── burst 2: three independent trees ───────────────────────────────────
    // The notebook migration runs BEFORE the first index read, so the app never
    // shows a period twice (legacy file + notebook) and never reads a half-split
    // one. A failure is not fatal: un-migrated periods keep reading through the
    // compatibility projection, and the next open retries (the marker is only
    // written when the pass completed). It touches `reviews/`, which neither the
    // map nor the goals read, so it runs alongside them.
    const [mapRes, goalsRes] = await Promise.all([
      ensureMapOnOpen(paths.root),
      loadGoals(paths.root),
      (async () => {
        try {
          await migrateLegacyReviews(paths.root);
        } catch {
          // Reported per period by the migration itself; open keeps working.
        }
      })(),
    ]);

    let map: VaultSnapshot["map"] = null;
    let mapError: string | null = null;
    if (mapRes.ok) {
      map = mapRes.value;
    } else {
      mapError = mapRes.error;
    }

    let goals: Goal[] = [];
    let goalsError: string | null = null;
    if (goalsRes.ok) {
      goals = goalsRes.value;
    } else {
      goalsError = goalsRes.error;
    }

    // ── burst 3: the four indexes, all read-only and independent ────────────
    const [reviewsRes, planningRes, weeklyFileCount, onboardingRes, onboardingProposalRes] =
      await Promise.all([
        listReviewIndex(paths.root),
        listPlanningIndex(paths.root),
        countWeeklyVaultFiles(paths.root).catch(() => 0),
        readOnboardingRecord(paths.root),
        readOnboardingProposal(paths.root),
      ]);

    const reviews: ReviewIndexEntry[] = reviewsRes.ok ? reviewsRes.value : [];
    const planning: PlanningIndexEntry[] = planningRes.ok ? planningRes.value : [];
    // Onboarding drives the dock's first-run cards, so both are filled on every
    // open. A missing or malformed record already reads as completed inside
    // `readOnboardingRecord`; the fallback here is defence in depth so a bad file
    // can never fail the whole open. A malformed proposal simply means no card.
    const onboarding: OnboardingRecord = onboardingRes.ok
      ? onboardingRes.value
      : legacyOnboardingRecord();
    const onboardingProposal: OnboardingProposal | null = onboardingProposalRes.ok
      ? onboardingProposalRes.value
      : null;

    return {
      ok: true,
      value: {
        rootPath: paths.root,
        lifequest,
        settings,
        domains,
        agents,
        decisions,
        log,
        map,
        mapError,
        goals,
        goalsError,
        reviews,
        planning,
        weeklyFileCount,
        onboarding,
        onboardingProposal,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
