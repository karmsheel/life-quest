/**
 * How the operator reads the Data catalog: the view mode, the pinned databases,
 * the recently opened ones, and which area sections are folded shut.
 *
 * WHY THIS IS PROFILE STATE, NOT VAULT STATE
 *
 * A pin is a preference about *reading* a catalog, not a fact about the catalog,
 * and the vault holds only the prescribed layout (`RULES.md` §2). So this lives
 * in the app's own storage, one JSON blob per vault — an operator with two vaults
 * must not find one's pins on the other's cards.
 *
 * Everything is read defensively: a malformed blob, an unknown view mode, a pin
 * that names a database which has since been deleted, or a storage that refuses
 * to write all degrade to "no preference", never to a page that fails to draw.
 * A pin whose database is gone is filtered by the page against the entries it
 * actually has, so this file stays a plain string list.
 */

export type DataViewMode = "cards" | "list";

export type DataPagePrefs = {
  viewMode: DataViewMode;
  /** `${domainSlug}:${databaseId}` keys, in the order they were pinned. */
  pinned: string[];
  /** The same key shape, most recent first. */
  recent: string[];
  /** Area slugs whose section is folded shut. */
  collapsed: string[];
};

export const RECENT_LIMIT = 4;

const PREFIX = "lifequest.data.page";

const EMPTY: DataPagePrefs = {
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

/** The stored preferences for this vault, or the defaults. */
export function readDataPagePrefs(vaultId: string | null): DataPagePrefs {
  try {
    const raw = window.localStorage.getItem(keyFor(vaultId));
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<DataPagePrefs> | null;
    if (!parsed || typeof parsed !== "object") return { ...EMPTY };
    return {
      viewMode: parsed.viewMode === "list" ? "list" : "cards",
      pinned: cleanKeys(parsed.pinned),
      recent: cleanKeys(parsed.recent).slice(0, RECENT_LIMIT),
      collapsed: cleanKeys(parsed.collapsed),
    };
  } catch {
    return { ...EMPTY };
  }
}

/** Remember the whole preference set. A refusal costs the memory, not the page. */
export function writeDataPagePrefs(
  vaultId: string | null,
  prefs: DataPagePrefs,
): void {
  try {
    window.localStorage.setItem(
      keyFor(vaultId),
      JSON.stringify({
        viewMode: prefs.viewMode === "list" ? "list" : "cards",
        pinned: cleanKeys(prefs.pinned),
        recent: cleanKeys(prefs.recent).slice(0, RECENT_LIMIT),
        collapsed: cleanKeys(prefs.collapsed),
      }),
    );
  } catch {
    // Nothing to report: the page keeps working with the state it holds.
  }
}

/** The key a card is remembered under. */
export function databaseKey(domainSlug: string, databaseId: string): string {
  return `${domainSlug}:${databaseId}`;
}

/**
 * The MRU list after opening `key`: it moves to the front, and the list stays
 * bounded. A repeat open is a move, not a second entry.
 */
export function withRecent(recent: readonly string[], key: string): string[] {
  return [key, ...recent.filter((item) => item !== key)].slice(0, RECENT_LIMIT);
}
