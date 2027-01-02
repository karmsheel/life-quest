import fs from "node:fs/promises";
import path from "node:path";
import { invalidateAreaFence } from "./area-fence.ts";
import { atomicWriteFile } from "./atomic-write.ts";
import { readOrCreateDoctrineFile } from "./domain-documents.ts";
import { serializeFrontmatter } from "./frontmatter.ts";
import { closeDomainSqlite } from "./domain-databases.ts";
import { appendLog } from "./log.ts";
import {
  assertPhysicalContainment,
  clearVaultPathCache,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "./paths.ts";
import {
  AREA_SEEDS,
  BASE_AREA_SLUG,
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  type DocumentKind,
  type DoctrineDocument,
  type DomainMeta,
  type DomainRecord,
  type Result,
} from "./types.ts";

/**
 * Areas a vault could already have deleted before Spiritual and Career existed.
 * Opening must not put one of these back just because its folder is gone.
 */
const LEGACY_AREA_SLUGS = new Set<string>([
  "life",
  "health",
  "mind",
  "financial",
  "business",
  "relationships",
]);

export function slugifyDomainName(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "domain";
}

async function slugExists(rootPath: string, slug: string): Promise<boolean> {
  const paths = vaultPaths(rootPath);
  try {
    await fs.access(unsafeAdminDomainPaths(rootPath, slug).dir);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write one seeded area's folder: identity and four empty doctrine documents.
 * Does not log. Callers decide whether a locked seed stays silent.
 */
export async function materialiseAreaSeed(
  rootPath: string,
  seed: (typeof AREA_SEEDS)[number],
  now: string,
): Promise<void> {
  const paths = vaultPaths(rootPath);
  const meta: DomainMeta = {
    name: seed.name,
    description: null,
    color: null,
    sortOrder: seed.sortOrder,
    unlockedAt: seed.locked ? null : now,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const dp = unsafeAdminDomainPaths(rootPath, seed.slug);
  // Cache-free component walk before the first directory is created: a vault
  // whose `domains/` is a symlink/junction must never be seeded outside itself.
  await assertPhysicalContainment(rootPath, dp.dir, "write");
  await fs.mkdir(dp.dir, { recursive: true });
  await atomicWriteFile(
    dp.json,
    `${JSON.stringify(meta, null, 2)}\n`,
  );
  invalidateAreaFence(rootPath);
  for (const kind of DOCUMENT_KINDS) {
    const md = serializeFrontmatter(
      {
        title: DOCUMENT_KIND_LABELS[kind],
        locked: false,
        updatedAt: now,
      },
      "",
    );
    await atomicWriteFile(dp.documentMd(kind), md);
  }
}

/**
 * Give an existing vault any seeded area it has never been offered.
 *
 * A missing stamp means the vault predates this file. Spiritual and Career are
 * created locked when their folders are absent. Life, Health, Mind, Finance,
 * Business and Relationships are recorded as already offered, so a folder the
 * operator deleted is not put back. Once the stamp exists, a later seed is
 * created only when its slug is not yet listed. A listed slug whose folder is
 * gone stays gone.
 */
export async function ensureSeededAreas(rootPath: string): Promise<Result<true>> {
  try {
    const paths = vaultPaths(rootPath);
    const stampPath = path.join(paths.lifequestDir, "area-seeds.json");
    let applied: string[] | null = null;
    try {
      const raw = JSON.parse(await fs.readFile(stampPath, "utf8")) as {
        applied?: unknown;
      };
      applied = Array.isArray(raw.applied)
        ? raw.applied.filter((slug): slug is string => typeof slug === "string")
        : [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }

    const seen = new Set(applied ?? []);
    const now = new Date().toISOString();
    for (const seed of AREA_SEEDS) {
      if (await slugExists(rootPath, seed.slug)) {
        seen.add(seed.slug);
        continue;
      }
      if (applied === null && LEGACY_AREA_SLUGS.has(seed.slug)) {
        seen.add(seed.slug);
        continue;
      }
      if (seen.has(seed.slug)) continue;
      await materialiseAreaSeed(rootPath, seed, now);
      seen.add(seed.slug);
    }

    const next = AREA_SEEDS.map((seed) => seed.slug).filter((slug) => seen.has(slug));
    const same =
      applied !== null &&
      applied.length === next.length &&
      applied.every((slug, index) => slug === next[index]);
    if (!same) {
      await fs.mkdir(paths.lifequestDir, { recursive: true });
      await atomicWriteFile(
        stampPath,
        `${JSON.stringify({ applied: next }, null, 2)}\n`,
      );
    }
    return { ok: true, value: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function uniqueSlug(rootPath: string, base: string): Promise<string> {
  if (!(await slugExists(rootPath, base))) return base;
  let n = 2;
  while (await slugExists(rootPath, `${base}-${n}`)) {
    n += 1;
  }
  return `${base}-${n}`;
}

export async function loadDomainRecord(
  rootPath: string,
  slug: string,
): Promise<DomainRecord> {
  const paths = vaultPaths(rootPath);
  const dp = unsafeAdminDomainPaths(rootPath, slug);
  // safeJoin via domainJson / documentMd guards traversal
  const metaRaw = await fs.readFile(dp.json, "utf8");
  const meta = JSON.parse(metaRaw) as DomainMeta;
  const documents = {} as Record<DocumentKind, DoctrineDocument>;
  for (const kind of DOCUMENT_KINDS) {
    documents[kind] = await readOrCreateDoctrineFile(
      dp.documentMd(kind),
      kind,
    );
  }
  return { slug, meta, documents };
}

export async function listDomains(rootPath: string): Promise<Result<DomainRecord[]>> {
  try {
    const paths = vaultPaths(rootPath);
    const domains: DomainRecord[] = [];
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: true, value: [] };
      }
      throw e;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      // One unusable folder must not cost the caller the whole list.
      //
      // `domains/` is a folder the operator syncs, copies, restores and commits,
      // so a directory in it may be a name this app may not address (a `..` in
      // the middle, over 128 characters, a reserved character), or a folder with
      // no `domain.json`, or a torn one. Letting that out of the loop turned every
      // caller — search, the map, reviews, the goals' area names, the agent tools —
      // into a whole-vault failure over one stray folder. The folder is skipped and
      // left exactly as it is on disk, the same rule the decision inbox follows.
      try {
        domains.push(await loadDomainRecord(paths.root, entry.name));
      } catch {
        continue;
      }
    }
    domains.sort((a, b) => {
      if (a.meta.sortOrder !== b.meta.sortOrder) return a.meta.sortOrder - b.meta.sortOrder;
      return a.slug.localeCompare(b.slug);
    });
    return { ok: true, value: domains };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function createDomain(
  rootPath: string,
  input: { name: string; slug?: string },
): Promise<Result<DomainRecord>> {
  try {
    const paths = vaultPaths(rootPath);
    const name = input.name.trim();
    if (!name) return { ok: false, error: "Domain name is required" };

    const base = slugifyDomainName(input.slug?.trim() || name);
    const slug = await uniqueSlug(paths.root, base);

    // Determine next sortOrder
    const listed = await listDomains(paths.root);
    if (!listed.ok) return listed;
    const maxOrder = listed.value.reduce((m, d) => Math.max(m, d.meta.sortOrder), -1);
    const now = new Date().toISOString();
    const meta: DomainMeta = {
      name,
      description: null,
      color: null,
      sortOrder: maxOrder + 1,
      archivedAt: null,
      unlockedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const dp = unsafeAdminDomainPaths(rootPath, slug);
    await assertPhysicalContainment(rootPath, dp.dir, "write");
    await fs.mkdir(dp.dir, { recursive: true });
    await atomicWriteFile(dp.json, `${JSON.stringify(meta, null, 2)}\n`);
    invalidateAreaFence(rootPath);

    for (const kind of DOCUMENT_KINDS) {
      const md = serializeFrontmatter(
        {
          title: DOCUMENT_KIND_LABELS[kind],
          locked: false,
          updatedAt: now,
        },
        "",
      );
      await atomicWriteFile(dp.documentMd(kind), md);
    }

    const logRes = await appendLog(paths.root, {
      domainSlug: slug,
      type: "domain.created",
      summary: `Created area ${name}`,
      payload: { name },
    });
    if (!logRes.ok) return logRes;

    const record = await loadDomainRecord(paths.root, slug);
    return { ok: true, value: record };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function updateDomain(
  rootPath: string,
  slug: string,
  patch: Partial<Pick<DomainMeta, "name" | "description" | "color" | "sortOrder">>,
): Promise<Result<DomainRecord>> {
  try {
    const paths = vaultPaths(rootPath);
    // Throws if slug escapes root, or if any existing component (domains/,
    // the area folder) is a symlink: this writer must not leave the vault.
    const dp = unsafeAdminDomainPaths(rootPath, slug);
    const metaPath = dp.json;
    await assertPhysicalContainment(paths.root, dp.dir, "write");
    let meta: DomainMeta;
    try {
      meta = JSON.parse(await fs.readFile(metaPath, "utf8")) as DomainMeta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Domain not found: ${slug}` };
      }
      throw e;
    }

    const now = new Date().toISOString();
    if (patch.name !== undefined) meta.name = patch.name;
    if (patch.description !== undefined) meta.description = patch.description;
    if (patch.color !== undefined) meta.color = patch.color;
    if (patch.sortOrder !== undefined) meta.sortOrder = patch.sortOrder;
    meta.updatedAt = now;

    await atomicWriteFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    const record = await loadDomainRecord(paths.root, slug);
    return { ok: true, value: record };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const DOMAIN_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A domain slug must name one directory directly under domains/. */
async function locateDomainDir(
  rootPath: string,
  slug: string,
): Promise<{ dir: string; paths: ReturnType<typeof vaultPaths> } | { error: string }> {
  if (typeof slug !== "string" || !DOMAIN_SLUG.test(slug)) {
    return { error: "Invalid domain slug" };
  }
  const paths = vaultPaths(rootPath);
  let dir: string;
  try {
    dir = unsafeAdminDomainPaths(rootPath, slug).dir;
    // Every lifecycle verb runs through here: refuse a symlinked `domains/` or
    // area folder with the same cache-free walk the rest of the vault uses.
    await assertPhysicalContainment(rootPath, dir, "write");
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  if (path.resolve(path.dirname(dir)) !== path.resolve(paths.domainsDir)) {
    return { error: "Invalid domain slug" };
  }
  return { dir, paths };
}

export async function archiveDomain(
  rootPath: string,
  slug: string,
): Promise<Result<DomainRecord>> {
  try {
    const paths = vaultPaths(rootPath);
    const dp = unsafeAdminDomainPaths(rootPath, slug);
    const metaPath = dp.json;
    await assertPhysicalContainment(paths.root, dp.dir, "write");
    let meta: DomainMeta;
    try {
      meta = JSON.parse(await fs.readFile(metaPath, "utf8")) as DomainMeta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Domain not found: ${slug}` };
      }
      throw e;
    }
    if (slug === BASE_AREA_SLUG) {
      return { ok: false, error: "The Life area cannot be archived" };
    }

    const now = new Date().toISOString();
    meta.archivedAt = now;
    meta.updatedAt = now;
    await atomicWriteFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    invalidateAreaFence(rootPath);

    const logRes = await appendLog(paths.root, {
      domainSlug: slug,
      type: "domain.archived",
      summary: `Archived area ${meta.name}`,
      payload: { name: meta.name },
    });
    if (!logRes.ok) return logRes;

    const record = await loadDomainRecord(paths.root, slug);
    return { ok: true, value: record };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function unarchiveDomain(
  rootPath: string,
  slug: string,
): Promise<Result<DomainRecord>> {
  try {
    const located = await locateDomainDir(rootPath, slug);
    if ("error" in located) return { ok: false, error: located.error };
    const { paths } = located;
    const metaPath = unsafeAdminDomainPaths(rootPath, slug).json;
    let meta: DomainMeta;
    try {
      meta = JSON.parse(await fs.readFile(metaPath, "utf8")) as DomainMeta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Domain not found: ${slug}` };
      }
      throw e;
    }

    if (meta.archivedAt != null) {
      const now = new Date().toISOString();
      meta.archivedAt = null;
      meta.updatedAt = now;
      await atomicWriteFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
      invalidateAreaFence(rootPath);

      const logRes = await appendLog(paths.root, {
        domainSlug: slug,
        type: "domain.unarchived",
        summary: `Unarchived area ${meta.name}`,
        payload: { name: meta.name },
      });
      if (!logRes.ok) return logRes;
    }

    const record = await loadDomainRecord(paths.root, slug);
    return { ok: true, value: record };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Unlock a seeded area. Unlocking is a flag flip: the folder, its four
 * doctrine documents and its database already exist, so nothing is created or
 * moved. Idempotent — unlocking an unlocked area returns it unchanged.
 */
export async function unlockDomain(
  rootPath: string,
  slug: string,
): Promise<Result<DomainRecord>> {
  try {
    const located = await locateDomainDir(rootPath, slug);
    if ("error" in located) return { ok: false, error: located.error };
    const { paths } = located;
    const metaPath = unsafeAdminDomainPaths(rootPath, slug).json;
    let meta: DomainMeta;
    try {
      meta = JSON.parse(await fs.readFile(metaPath, "utf8")) as DomainMeta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Domain not found: ${slug}` };
      }
      throw e;
    }

    if (meta.unlockedAt != null) {
      return { ok: true, value: await loadDomainRecord(rootPath, slug) };
    }

    const now = new Date().toISOString();
    meta.unlockedAt = now;
    meta.updatedAt = now;
    await atomicWriteFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    invalidateAreaFence(rootPath);

    const logRes = await appendLog(paths.root, {
      domainSlug: slug,
      type: "domain.unlocked",
      summary: `Unlocked area ${meta.name}`,
      payload: { name: meta.name },
    });
    if (!logRes.ok) return logRes;

    return { ok: true, value: await loadDomainRecord(rootPath, slug) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteDomain(
  rootPath: string,
  slug: string,
): Promise<Result<{ slug: string }>> {
  try {
    const located = await locateDomainDir(rootPath, slug);
    if ("error" in located) return { ok: false, error: located.error };
    const { dir, paths } = located;
    let meta: DomainMeta;
    try {
      meta = JSON.parse(
        await fs.readFile(unsafeAdminDomainPaths(rootPath, slug).json, "utf8"),
      ) as DomainMeta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Domain not found: ${slug}` };
      }
      throw e;
    }
    if (slug === BASE_AREA_SLUG) {
      return { ok: false, error: "The Life area cannot be deleted" };
    }
    if (meta.archivedAt == null) {
      return { ok: false, error: `Archive this domain before deleting it: ${slug}` };
    }
    const name =
      typeof meta.name === "string" && meta.name.trim() ? meta.name : slug;

    // The area's book goes with the folder: release it first, so a handle does
    // not keep the file alive (Windows refuses the unlink outright) and the
    // verified-prefix cache does not vouch for a tree that is about to vanish.
    closeDomainSqlite(rootPath, slug);
    clearVaultPathCache();
    // Last check before the destructive step, after the cache wipe: the walk
    // must not be skipped by a verified component remembered from before.
    await assertPhysicalContainment(rootPath, dir, "write");
    await fs.rm(dir, { recursive: true, force: false });
    invalidateAreaFence(rootPath);

    const logRes = await appendLog(paths.root, {
      domainSlug: slug,
      type: "domain.deleted",
      summary: `Deleted area ${name}`,
      payload: { name },
    });
    if (!logRes.ok) return logRes;

    return { ok: true, value: { slug } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
