import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  assertDomainSlug,
  assertNoSymlinkLeaf,
  assertPhysicalContainment,
  unsafeAdminDomainPaths,
  vaultPaths,
  type DomainPaths,
} from "./paths.ts";
import { isLiveAreaMeta } from "./domain-lens.ts";
import type { Result } from "./types.ts";

/**
 * The one gate for "which areas are live?".
 *
 * "Live" is a single rule — unlocked and not archived (`isLiveAreaMeta` in
 * domain-lens.ts) — but it used to be asked by every door on its own: a private
 * copy in pages.ts, hand-rolled `domain.json` scans in pins, search, databases
 * and the database tools, and dozens of `isDomainLive` call sites each
 * re-reading and re-parsing the file. Every security sweep found another door
 * that had re-implemented the scan without the rule.
 *
 * This module is the only place that reads `domain.json` to answer the
 * question. It caches the live set per vault root and rebuilds it whenever the
 * areas directory or any `domain.json` changes on disk (mtime, size, inode or
 * type), so a lock, archive or external sync edit is seen on the next call
 * without a per-call read and parse of every area.
 */
type FenceCache = {
  stamp: string;
  live: ReadonlySet<string>;
  verifiedUntil: number;
};
const fences = new Map<string, FenceCache>();

/**
 * Trust window for a verified live-area set, matching the path component
 * cache in `paths.ts`. Mutations invalidate immediately; this only bounds how
 * long an externally changed `domain.json` can lag behind.
 */
export const AREA_FENCE_TTL_MS = 2_000;

function fenceStampSync(
  root: string,
  slugs: readonly string[],
): string {
  const parts: string[] = new Array(slugs.length);
  for (let i = 0; i < slugs.length; i += 1) {
    const slug = slugs[i]!;
    const metaPath = unsafeAdminDomainPaths(root, slug).json;
    try {
      const st = fsSync.lstatSync(metaPath);
      parts[i] = `${slug}:${st.mtimeMs}:${st.size}:${st.ino}:${st.mode}`;
    } catch {
      parts[i] = `${slug}:absent`;
    }
  }
  return parts.join("|");
}

/**
 * Every area slug that is live right now.
 *
 * A missing areas directory or a symlinked one answers "none": a vault whose
 * metadata cannot be trusted must not vouch for any area.
 */
export async function liveAreaSlugs(root: string): Promise<ReadonlySet<string>> {
  const key = path.resolve(root);
  const cached = fences.get(key);

  const paths = vaultPaths(root);
  let slugs: string[];
  try {
    const dirStat = fsSync.lstatSync(paths.domainsDir);
    if (dirStat.isSymbolicLink()) {
      fences.delete(key);
      return new Set();
    }
    const entries = fsSync.readdirSync(paths.domainsDir, { withFileTypes: true });
    slugs = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    fences.delete(key);
    return new Set();
  }
  const stamp = fenceStampSync(root, slugs);
  if (cached && cached.stamp === stamp) {
    cached.verifiedUntil = Date.now() + AREA_FENCE_TTL_MS;
    return cached.live;
  }

  const liveFlags = await Promise.all(
    slugs.map(async (slug) => {
      const metaPath = unsafeAdminDomainPaths(root, slug).json;
      try {
        await assertPhysicalContainment(root, metaPath, "read");
        await assertNoSymlinkLeaf(metaPath);
        const raw = await fs.readFile(metaPath, "utf8");
        const meta = JSON.parse(raw) as {
          archivedAt?: string | null;
          unlockedAt?: string | null;
        };
        return isLiveAreaMeta(meta);
      } catch {
        // Unreadable or malformed metadata: the area is not live, never a guess.
        return false;
      }
    }),
  );
  const live = new Set<string>();
  slugs.forEach((slug, index) => {
    if (liveFlags[index]) live.add(slug);
  });
  fences.set(key, {
    stamp,
    live,
    verifiedUntil: Date.now() + AREA_FENCE_TTL_MS,
  });
  return live;
}

/** Whether one area is live right now. The single question every door asks. */
export async function isDomainLive(root: string, slug: string): Promise<boolean> {
  if (typeof slug !== "string" || !slug) return false;
  return (await liveAreaSlugs(root)).has(slug);
}

/** The same answer in the doors' `Result` shape, with the canonical message. */
export async function requireLiveArea(root: string, slug: string): Promise<Result<true>> {
  if (await isDomainLive(root, slug)) return { ok: true, value: true };
  return { ok: false, error: `Domain not found or archived: ${slug}` };
}

declare const LIVE_DOMAIN_BRAND: unique symbol;

/**
 * Unforgeable capability proving that `slug` inside `root` was verified live
 * (unlocked, not archived) — and inside `grant` when supplied — at entry.
 *
 * Domain content I/O obtains its paths from `handle.paths` rather than from a
 * raw `slug: string`, turning a forgotten live-area check into a TypeScript
 * compile error.
 */
export type LiveDomainHandle = {
  readonly [LIVE_DOMAIN_BRAND]: true;
  readonly root: string;
  readonly slug: string;
  readonly paths: DomainPaths;
};

export type OpenLiveDomainOptions = {
  /** Optional connected-agent grant: refuses slugs outside `grant.domainSlugs`. */
  grant?: { readonly domainSlugs: readonly string[] };
};

/**
 * Mint a `LiveDomainHandle` for one area. Fails closed if the slug is invalid,
 * missing, locked, archived, or outside the supplied grant.
 */
export async function openLiveDomain(
  root: string,
  slug: string,
  options?: OpenLiveDomainOptions,
): Promise<Result<LiveDomainHandle>> {
  if (typeof slug !== "string" || !slug) {
    return { ok: false, error: `Domain not found or archived: ${String(slug)}` };
  }
  try {
    assertDomainSlug(slug);
  } catch {
    return { ok: false, error: `Invalid domain slug: ${slug}` };
  }
  if (!(await isDomainLive(root, slug))) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }
  if (options?.grant && !options.grant.domainSlugs.includes(slug)) {
    return { ok: false, error: `Outside this agent's grant: ${slug}` };
  }
  return {
    ok: true,
    value: {
      root,
      slug,
      paths: unsafeAdminDomainPaths(root, slug),
    } as LiveDomainHandle,
  };
}

/**
 * Drop the cached live set for one vault, or for every vault when no root is
 * given. Mutations call this after writing `domain.json`; the disk stamp would
 * catch it anyway, and this keeps the next read from even re-statting.
 */
export function invalidateAreaFence(root?: string): void {
  if (root === undefined) {
    fences.clear();
    return;
  }
  fences.delete(path.resolve(root));
}
