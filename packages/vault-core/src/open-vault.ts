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
import { vaultPaths } from "./paths.ts";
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

async function loadDomain(rootPath: string, slug: string): Promise<DomainRecord> {
  const paths = vaultPaths(rootPath);
  const metaRaw = await fs.readFile(paths.domainJson(slug), "utf8");
  const meta = JSON.parse(metaRaw) as DomainMeta;
  const documents = {} as Record<DocumentKind, DoctrineDocument>;
  for (const kind of DOCUMENT_KINDS) {
    documents[kind] = await readOrCreateDoctrineFile(
      paths.documentMd(slug, kind),
      kind,
    );
  }
  return { slug, meta, documents };
}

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

    const settingsRaw = await fs.readFile(paths.settingsJson, "utf8");
    const parsedSettings = JSON.parse(settingsRaw) as VaultSettings;
    const settings: VaultSettings = {
      ...parsedSettings,
      weekStartDay:
        parsedSettings.weekStartDay === "sunday" ||
        parsedSettings.weekStartDay === "monday"
          ? parsedSettings.weekStartDay
          : "monday",
      autoApproveInserts: autoApproveInsertsFromUnknown(parsedSettings.autoApproveInserts),
      chatQuestions: chatQuestionsFromUnknown(parsedSettings.chatQuestions),
      // A vault written before these switches existed has no key at all; the
      // tolerant read gives it both defaults rather than leaving the renderer to
      // guess, so the settings page and the watcher never disagree.
      decisionInbox: decisionInboxFromUnknown(parsedSettings.decisionInbox),
      // Same rule for the review windows: a vault written before they existed
      // has no key, and reading must not rewrite settings.json. The tolerant
      // read gives it the shipped defaults so the Review page, the period pack
      // and the write gate all agree on which review is open.
      reviewAvailability: reviewAvailabilityFromUnknown(
        parsedSettings.reviewAvailability,
      ),
    };

    const agentsRaw = await fs.readFile(paths.agentsJson, "utf8");
    const agentsParsed = JSON.parse(agentsRaw) as { hires?: AgentHire[] };
    const agents = Array.isArray(agentsParsed.hires) ? agentsParsed.hires : [];

    let decisions: DecisionRecord[] = [];
    try {
      const decisionEntries = await fs.readdir(paths.decisionsDir, { withFileTypes: true });
      for (const entry of decisionEntries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        try {
          const raw = await fs.readFile(path.join(paths.decisionsDir, entry.name), "utf8");
          decisions.push(JSON.parse(raw) as DecisionRecord);
        } catch {
          // One unparseable Decision file must not fail the whole vault open (the
          // snapshot answers an error and the app refuses to draw). The inbox's own
          // read path reports the unreadable file; here it is only skipped, and
          // left exactly as it is on disk.
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }

    const logRes = await readLog(paths.root);
    if (!logRes.ok) return logRes;
    const log = logRes.value;

    // New seeds land locked, with no log line. A stamp in .lifequest records
    // which slugs have already been offered, so a deleted area stays deleted.
    const seeded = await ensureSeededAreas(paths.root);
    if (!seeded.ok) return seeded;

    const domains: DomainRecord[] = [];
    try {
      const domainEntries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
      const slugs = domainEntries
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
      // One unusable folder must not cost the operator the vault.
      //
      // `domains/` is a folder the operator syncs, copies, restores from a backup
      // and checks out of git, so the names in it are not only ones this app
      // minted. Two failures used to come out of this loop:
      //
      //  - a name the segment fence refuses (`..` inside it, over 128 characters,
      //    a reserved character) threw from `vaultPaths`, and that threw out of the
      //    whole open: every area, the decision inbox, the map and the chat were
      //    gone, with `Invalid domain slug: "…"` as the only answer — a slug the
      //    operator never typed and cannot see in the app;
      //  - a folder with no `domain.json`, or a torn one, threw ENOENT, which the
      //    handler below swallows. The loop then stopped where it stood, so every
      //    area sorting AFTER the stray folder silently disappeared.
      //
      // So one folder that cannot be read is skipped and left exactly as it is on
      // disk — it is the operator's data, and renaming or deleting it is their
      // decision. The decision inbox reads an unreadable record the same way.
      for (const slug of slugs) {
        try {
          domains.push(await loadDomain(paths.root, slug));
        } catch {
          continue;
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }

    // Stable domain order by sortOrder then slug
    domains.sort((a, b) => {
      if (a.meta.sortOrder !== b.meta.sortOrder) return a.meta.sortOrder - b.meta.sortOrder;
      return a.slug.localeCompare(b.slug);
    });

    let map: VaultSnapshot["map"] = null;
    let mapError: string | null = null;
    const mapRes = await ensureMapOnOpen(paths.root);
    if (mapRes.ok) {
      map = mapRes.value;
    } else {
      mapError = mapRes.error;
    }

    let goals: Goal[] = [];
    let goalsError: string | null = null;
    const goalsRes = await loadGoals(paths.root);
    if (goalsRes.ok) {
      goals = goalsRes.value;
    } else {
      goalsError = goalsRes.error;
    }

    // The notebook migration runs before the first index read, so the app never
    // shows a period twice (legacy file + notebook) and never reads a half-split
    // one. A failure is not fatal: un-migrated periods keep reading through the
    // compatibility projection, and the next open retries (the marker is only
    // written when the pass completed).
    try {
      await migrateLegacyReviews(paths.root);
    } catch {
      // Reported per period by the migration itself; open keeps working.
    }

    let reviews: ReviewIndexEntry[] = [];
    const reviewsRes = await listReviewIndex(paths.root);
    if (reviewsRes.ok) {
      reviews = reviewsRes.value;
    }

    let planning: PlanningIndexEntry[] = [];
    const planningRes = await listPlanningIndex(paths.root);
    if (planningRes.ok) {
      planning = planningRes.value;
    }

    let weeklyFileCount = 0;
    try {
      weeklyFileCount = await countWeeklyVaultFiles(paths.root);
    } catch {
      weeklyFileCount = 0;
    }

    // Onboarding drives the dock's first-run cards, so both are filled on every
    // open. A missing or malformed record already reads as completed inside
    // `readOnboardingRecord`; the fallback here is defence in depth so a bad file
    // can never fail the whole open. A malformed proposal simply means no card.
    const onboardingRes = await readOnboardingRecord(paths.root);
    const onboarding: OnboardingRecord = onboardingRes.ok
      ? onboardingRes.value
      : legacyOnboardingRecord();
    const onboardingProposalRes = await readOnboardingProposal(paths.root);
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
