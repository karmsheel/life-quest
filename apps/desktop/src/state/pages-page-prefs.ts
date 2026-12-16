/**
 * How the operator reads the Pages catalog: view mode, pinned pages, recently
 * opened pages, and folded area sections.
 *
 * Stored per vault in profile localStorage so switching vaults keeps each
 * vault's own pins and folded sections separate.
 */

export type PagesViewMode = "cards" | "list";

export type PagesPagePrefs = {
  viewMode: PagesViewMode;
  /** `${domainSlug}:${pageId}` keys, in pinned order. */
  pinned: string[];
  /** Same key shape, most recently opened first. */
  recent: string[];
  /** Area slugs whose section is folded shut. */
  collapsed: string[];
};

export const PAGES_RECENT_LIMIT = 4;

const PREFIX = "lifequest.pages.page";

const EMPTY: PagesPagePrefs = {
  viewMode: "cards",
  pinned: [],
  recent: [],
  collapsed: [],
};

function keyFor(vaultId: string | null): string {
  return vaultId ? `${PREFIX}.${vaultId}` : PREFIX;
}

function cleanKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0 || item.length > 200) continue;
    if (out.includes(item)) continue;
    out.push(item);
  }
  return out;
}

export function readPagesPagePrefs(vaultId: string | null): PagesPagePrefs {
  try {
    const raw = window.localStorage.getItem(keyFor(vaultId));
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<PagesPagePrefs> | null;
    if (!parsed || typeof parsed !== "object") return { ...EMPTY };
    return {
      viewMode: parsed.viewMode === "list" ? "list" : "cards",
      pinned: cleanKeys(parsed.pinned),
      recent: cleanKeys(parsed.recent).slice(0, PAGES_RECENT_LIMIT),
      collapsed: cleanKeys(parsed.collapsed),
    };
  } catch {
    return { ...EMPTY };
  }
}

export function writePagesPagePrefs(
  vaultId: string | null,
  prefs: PagesPagePrefs,
): void {
  try {
    window.localStorage.setItem(
      keyFor(vaultId),
      JSON.stringify({
        viewMode: prefs.viewMode === "list" ? "list" : "cards",
        pinned: cleanKeys(prefs.pinned),
        recent: cleanKeys(prefs.recent).slice(0, PAGES_RECENT_LIMIT),
        collapsed: cleanKeys(prefs.collapsed),
      }),
    );
  } catch {
    // Ignore storage quota or security refusals; in-memory state keeps working.
  }
}

export function pageKey(domainSlug: string, pageId: string): string {
  return `${domainSlug}:${pageId}`;
}

export function withRecentPage(recent: readonly string[], key: string): string[] {
  return [key, ...recent.filter((item) => item !== key)].slice(0, PAGES_RECENT_LIMIT);
}
