import fs from "node:fs/promises";
import { atomicWriteFile } from "./atomic-write.ts";
import { appendLog } from "./log.ts";
import { assertPhysicalContainment, vaultPaths } from "./paths.ts";
import {
  ensureVaultDatabaseGitignore,
  openDomainSqlite,
  readRegistry,
  withRegistryLock,
} from "./domain-databases.ts";
import { isDomainLive } from "./area-fence.ts";
import {
  MENTORS_KIT_ID,
  MENTORS_DOMAIN_SLUG,
  MENTORS_DB_IDS,
  MENTORS_PAGE_IDS,
  USER_ACTOR,
  type Actor,
  type DatabaseColumn,
  type DomainDatabaseRegistry,
  type KitInstallResult,
  type PageRecord,
  type Result,
} from "./types.ts";

export {
  MENTORS_KIT_ID,
  MENTORS_DOMAIN_SLUG,
  MENTORS_DB_IDS,
  MENTORS_PAGE_IDS,
};

export const MENTOR_RESOURCE_KINDS = [
  "prompt",
  "strategy",
  "tool",
  "book",
  "recommendation",
  "framework",
] as const;

export const MENTOR_RESOURCE_STATUSES = [
  "inbox",
  "active",
  "tried",
  "core",
  "archived",
] as const;

type ColDef = {
  id: string;
  name: string;
  type: DatabaseColumn["type"];
  options?: string[];
  relationDatabaseId?: string;
};

const MENTORS_DB_DEFS: Array<{ id: string; name: string; columns: ColDef[] }> = [
  {
    id: MENTORS_DB_IDS.mentors,
    name: "Mentors",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "handle", name: "handle", type: "text" },
      { id: "focus", name: "focus", type: "text" },
      { id: "why_follow", name: "why_follow", type: "text" },
      { id: "notes", name: "notes", type: "text" },
    ],
  },
  {
    id: MENTORS_DB_IDS.resources,
    name: "Mentor resources",
    columns: [
      { id: "title", name: "title", type: "text" },
      { id: "kind", name: "kind", type: "select", options: [...MENTOR_RESOURCE_KINDS] },
      {
        id: "mentor",
        name: "mentor",
        type: "relation",
        relationDatabaseId: MENTORS_DB_IDS.mentors,
      },
      { id: "when_to_use", name: "when_to_use", type: "text" },
      { id: "content", name: "content", type: "text" },
      { id: "source_url", name: "source_url", type: "text" },
      { id: "status", name: "status", type: "select", options: [...MENTOR_RESOURCE_STATUSES] },
      { id: "tags", name: "tags", type: "text" },
      { id: "date_added", name: "date_added", type: "date" },
      { id: "review_notes", name: "review_notes", type: "text" },
    ],
  },
];

function mergeColumns(existing: DatabaseColumn[], defs: ColDef[]): DatabaseColumn[] {
  const result = [...existing];
  const existingIds = new Set(existing.map((c) => c.id));
  for (const def of defs) {
    if (!existingIds.has(def.id)) {
      result.push({
        id: def.id,
        name: def.name,
        type: def.type,
        ...(def.options ? { options: def.options } : {}),
        ...(def.relationDatabaseId ? { relationDatabaseId: def.relationDatabaseId } : {}),
      });
    }
  }
  return result;
}

async function writeKitRegistry(root: string): Promise<void> {
  const registryPath = vaultPaths(root).domainRegistry(MENTORS_DOMAIN_SLUG);
  await withRegistryLock(registryPath, async () => {
    const existing = await readRegistry(registryPath);
    const now = new Date().toISOString();
    const databases = new Map(existing.databases.map((db) => [db.id, db]));

    for (const def of MENTORS_DB_DEFS) {
      const current = databases.get(def.id);
      if (current) {
        databases.set(def.id, {
          ...current,
          columns: mergeColumns(current.columns, def.columns),
          updatedAt: now,
        });
      } else {
        databases.set(def.id, {
          id: def.id,
          name: def.name,
          sotMode: "local-canonical-mirror",
          adapter: null,
          columns: mergeColumns([], def.columns),
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const merged: DomainDatabaseRegistry = {
      schemaVersion: 1,
      databases: Array.from(databases.values()),
      installedKits: Array.from(new Set([...existing.installedKits, MENTORS_KIT_ID])),
      ...(existing.finance ? { finance: existing.finance } : {}),
    };
    await assertPhysicalContainment(root, registryPath, "write");
    await atomicWriteFile(registryPath, `${JSON.stringify(merged, null, 2)}\n`);
  });
}

async function writeStarterPage(root: string): Promise<void> {
  const paths = vaultPaths(root);
  const pagesDir = paths.domainPagesDir(MENTORS_DOMAIN_SLUG);
  await fs.mkdir(pagesDir, { recursive: true });

  const filePath = paths.domainPage(MENTORS_DOMAIN_SLUG, MENTORS_PAGE_IDS.directory);
  try {
    await fs.access(filePath);
    // Preserve an existing starter page so a repair never overwrites operator edits.
    return;
  } catch {
    // Missing — write the starter page below.
  }

  const now = new Date().toISOString();
  const page: PageRecord = {
    id: MENTORS_PAGE_IDS.directory,
    domainSlug: MENTORS_DOMAIN_SLUG,
    title: "Digital Mentors",
    blocks: [
      {
        id: "mentors-intro",
        kind: "markdown",
        markdown:
          "Directory of digital mentors and their prompts, strategies, tools, books, and recommendations. Record **when to use** each item and add **review notes** during lookbacks to see what improved your work.",
      },
      {
        id: "mentors-count",
        kind: "metric",
        databaseId: MENTORS_DB_IDS.mentors,
        columnId: "name",
        agg: "count",
      },
      {
        id: "resources-count",
        kind: "metric",
        databaseId: MENTORS_DB_IDS.resources,
        columnId: "title",
        agg: "count",
      },
      {
        id: "mentors-table",
        kind: "bound-table",
        databaseId: MENTORS_DB_IDS.mentors,
      },
      {
        id: "resources-table",
        kind: "bound-table",
        databaseId: MENTORS_DB_IDS.resources,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  await assertPhysicalContainment(root, filePath, "write");
  await atomicWriteFile(filePath, `${JSON.stringify(page, null, 2)}\n`);
}

/**
 * The actual install write path — used by both user install and approved Decision.
 * Does NOT create Decisions.
 */
export async function applyMentorsKitInstall(
  root: string,
  actor: Actor = USER_ACTOR,
): Promise<Result<KitInstallResult>> {
  const paths = vaultPaths(root);
  const slug = MENTORS_DOMAIN_SLUG;
  if (!(await isDomainLive(root, slug))) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }

  const registry = await readRegistry(paths.domainRegistry(slug));
  if (registry.installedKits.includes(MENTORS_KIT_ID)) {
    return { ok: true, value: { applied: true, alreadyInstalled: true } };
  }

  await fs.mkdir(paths.domainDataDir(slug), { recursive: true });
  await fs.mkdir(paths.domainPagesDir(slug), { recursive: true });

  await writeKitRegistry(root);
  await openDomainSqlite(root, slug);
  await ensureVaultDatabaseGitignore(root);
  await writeStarterPage(root);

  await appendLog(root, {
    domainSlug: slug,
    type: "kit.installed",
    summary: `Installed digital mentors kit into ${slug}`,
    payload: { kit: MENTORS_KIT_ID, domainSlug: slug },
    actor,
  });

  return { ok: true, value: { applied: true, alreadyInstalled: false } };
}

/**
 * Public API: install Digital Mentors kit into the base Life area.
 * - missing/archived life area → error
 * - already installed → { applied: true, alreadyInstalled: true } (no writes, no log)
 * - actor.agent → create Decision, do NOT write
 * - actor.user → perform install
 */
export async function installMentorsKit(
  root: string,
  actor: Actor,
): Promise<Result<KitInstallResult>> {
  const paths = vaultPaths(root);
  const slug = MENTORS_DOMAIN_SLUG;

  if (!(await isDomainLive(root, slug))) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }

  const registry = await readRegistry(paths.domainRegistry(slug));
  if (registry.installedKits.includes(MENTORS_KIT_ID)) {
    return { ok: true, value: { applied: true, alreadyInstalled: true } };
  }

  if (actor.type === "agent") {
    const { createDecision } = await import("./decisions.ts");
    const decisionRes = await createDecision(root, {
      target: { type: "kit-install", kit: "mentors" },
      proposedBodyMarkdown: JSON.stringify({ kit: MENTORS_KIT_ID }),
      actor,
    });
    if (!decisionRes.ok) return decisionRes;
    return { ok: true, value: { applied: false, decision: decisionRes.value } };
  }

  return applyMentorsKitInstall(root, actor);
}
