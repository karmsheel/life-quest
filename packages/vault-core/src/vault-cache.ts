/**
 * The vault's disposable derived SQLite cache.
 *
 * `.lifequest/cache/index.sqlite` is never a source of truth. Every row in it
 * can be rebuilt from the plain Markdown, JSON and JSONL files the vault keeps,
 * and deleting or corrupting it must leave every vault operation working: the
 * callers either reconcile the cache from disk or fall back to reading disk
 * directly. That is why every failure here answers `null` (or a reset handle)
 * instead of throwing into a read or a write.
 *
 * Two rules keep the cache honest and bounded:
 *
 * - Every path is checked for physical containment and a symlinked leaf before
 *   SQLite opens or deletes it, so a link cannot redirect the cache outside the
 *   vault.
 * - A `DatabaseSync` per vault root, pooled, with WAL mode and a ~4 MB page
 *   cache (`PRAGMA cache_size = -4000`). The connection is closed by
 *   `closeVaultCache` / `closeAllVaultCaches` on vault switch, close and quit.
 */
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  assertNoSymlinkLeaf,
  assertPhysicalContainment,
  vaultPaths,
} from "./paths.ts";

/** Bump when the cache layout changes; a mismatch rebuilds the file. */
export const CACHE_SCHEMA_VERSION = 1;

/** How long a per-table reconciliation is trusted before re-statting. */
export const CACHE_RECONCILE_TTL_MS = 2_000;

export type VaultCacheTable =
  | "decisions"
  | "sessions"
  | "signals"
  | "daily-notes"
  | "search";

const cacheHandles = new Map<string, DatabaseSync>();
const pendingOpens = new Map<string, Promise<DatabaseSync | null>>();
type ReconcileStamp = { at: number; dirStamp: string | null };
const reconciledAt = new Map<string, ReconcileStamp>();

function tableDirPath(root: string, table: VaultCacheTable): string | null {
  try {
    const p = vaultPaths(root);
    switch (table) {
      case "decisions":
        return p.decisionsDir;
      case "sessions":
        return p.sessionsDir;
      case "signals":
        return p.signalChainDir;
      case "daily-notes":
        return p.dailyNotesDir;
      case "search":
        return null;
    }
  } catch {
    return null;
  }
}

function readDirStampSync(root: string, table: VaultCacheTable): string | null {
  const dir = tableDirPath(root, table);
  if (!dir) return null;
  try {
    const st = fsSync.statSync(dir);
    return `${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
  } catch {
    return "absent";
  }
}

const CACHE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cache_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS decisions_idx (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_decisions_status_created ON decisions_idx(status, created_at);
CREATE TABLE IF NOT EXISTS session_meta (
  session_id TEXT PRIMARY KEY,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session_decisions (
  session_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  PRIMARY KEY (session_id, decision_id)
);
CREATE INDEX IF NOT EXISTS idx_sd_decision ON session_decisions(decision_id);
CREATE TABLE IF NOT EXISTS signals_idx (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_notes_idx (
  date TEXT PRIMARY KEY,
  updated_at TEXT,
  excerpt TEXT,
  error TEXT,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS search_entries (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  area TEXT,
  route TEXT NOT NULL,
  detail TEXT,
  text TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  key UNINDEXED,
  kind UNINDEXED,
  id UNINDEXED,
  title,
  area,
  detail,
  route UNINDEXED,
  tokenize='unicode61'
);
`;

function rootKey(root: string): string {
  return path.resolve(root);
}

function reconcileKey(root: string, table: VaultCacheTable): string {
  return `${rootKey(root)}\u0000${table}`;
}

function cachePaths(root: string): { cacheDir: string; dbPath: string; files: string[] } {
  const cacheDir = vaultPaths(root).cacheDir;
  const dbPath = path.join(cacheDir, "index.sqlite");
  return {
    cacheDir,
    dbPath,
    files: [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`],
  };
}

/**
 * Drop the cache file and its WAL/SHM siblings, refusing any symlinked
 * component. A failed cleanup is ignored: the cache is derived, so a file that
 * cannot be deleted only means the next open retries.
 */
async function deleteCacheFiles(root: string): Promise<void> {
  let files: string[];
  try {
    files = cachePaths(root).files;
  } catch {
    return;
  }
  for (const file of files) {
    try {
      await assertPhysicalContainment(root, file, "write");
      await assertNoSymlinkLeaf(file);
      await fs.rm(file, { force: true });
    } catch {
      // Refused (symlink) or already gone: never follow a link to delete.
    }
  }
}

function closeHandle(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    // Already closed.
  }
}

function clearReconcileTimestamps(root: string): void {
  const prefix = `${rootKey(root)}\u0000`;
  for (const key of [...reconciledAt.keys()]) {
    if (key.startsWith(prefix)) reconciledAt.delete(key);
  }
}

async function openAndInit(root: string): Promise<DatabaseSync | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let db: DatabaseSync | null = null;
    try {
      const { cacheDir, dbPath } = cachePaths(root);
      await assertPhysicalContainment(root, cacheDir, "write");
      await assertNoSymlinkLeaf(dbPath);
      await fs.mkdir(cacheDir, { recursive: true });
      await assertPhysicalContainment(root, cacheDir, "write");
      await assertNoSymlinkLeaf(dbPath);

      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode=WAL;");
      db.exec("PRAGMA synchronous=NORMAL;");
      db.exec("PRAGMA busy_timeout=5000;");
      db.exec("PRAGMA cache_size=-4000;");

      let version: string | null = null;
      try {
        const row = db
          .prepare("SELECT value FROM cache_meta WHERE key = 'schema_version'")
          .get() as { value?: string } | undefined;
        version = row?.value ?? null;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (!/no such table/i.test(message)) throw e;
      }

      if (version !== null && version !== String(CACHE_SCHEMA_VERSION)) {
        // A stale layout is disposable: close, delete, and open fresh once.
        closeHandle(db);
        db = null;
        await deleteCacheFiles(root);
        if (attempt === 0) continue;
        return null;
      }

      db.exec(CACHE_SCHEMA_SQL);
      db.prepare(
        "INSERT INTO cache_meta(key, value) VALUES('schema_version', ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(String(CACHE_SCHEMA_VERSION));
      return db;
    } catch {
      if (db) closeHandle(db);
      db = null;
      if (attempt === 0) {
        await deleteCacheFiles(root);
        continue;
      }
      return null;
    }
  }
  return null;
}

/**
 * The pooled cache handle for a vault root, opening and initialising it on the
 * first call. Answers `null` when the cache cannot be opened safely (symlink,
 * unreadable, corrupt); callers fall back to reading the vault files.
 */
export async function openVaultCache(root: string): Promise<DatabaseSync | null> {
  const key = rootKey(root);
  const cached = cacheHandles.get(key);
  if (cached) return cached;
  const pending = pendingOpens.get(key);
  if (pending) return pending;
  const opening = (async () => {
    try {
      const db = await openAndInit(root);
      if (db) cacheHandles.set(key, db);
      return db;
    } finally {
      pendingOpens.delete(key);
    }
  })();
  pendingOpens.set(key, opening);
  return opening;
}

/** Release one vault's cache handle (vault switch, close, or test cleanup). */
export function closeVaultCache(root: string): void {
  const key = rootKey(root);
  const db = cacheHandles.get(key);
  if (db) {
    cacheHandles.delete(key);
    closeHandle(db);
  }
  clearReconcileTimestamps(root);
}

/** Release every pooled cache handle (app quit, vault close). */
export function closeAllVaultCaches(): void {
  for (const db of cacheHandles.values()) closeHandle(db);
  cacheHandles.clear();
  reconciledAt.clear();
}

/**
 * Close, delete the cache files, and clear reconcile timestamps. Called after a
 * query error (a corrupt cache must not keep failing reads) and by tests.
 */
export async function resetVaultCache(root: string): Promise<void> {
  closeVaultCache(root);
  await deleteCacheFiles(root);
}

/**
 * True when a table has not been reconciled within the TTL and should be
 * re-statted from disk. The caller marks it reconciled after the pass.
 */
export function shouldReconcileCache(root: string, table: VaultCacheTable): boolean {
  const stamp = reconciledAt.get(reconcileKey(root, table));
  if (stamp === undefined) return true;
  if (Date.now() - stamp.at >= CACHE_RECONCILE_TTL_MS) return true;
  const currentDirStamp = readDirStampSync(root, table);
  return currentDirStamp !== stamp.dirStamp;
}

/** Record that a table's directory pass just completed. */
export function markCacheReconciled(root: string, table: VaultCacheTable): void {
  reconciledAt.set(reconcileKey(root, table), {
    at: Date.now(),
    dirStamp: readDirStampSync(root, table),
  });
}

/**
 * Drop the in-memory reconciliation timestamps for one table (or all tables of
 * one root). The next read re-stats the directory, picking up external edits
 * and focus refreshes without waiting out the TTL.
 */
export function invalidateVaultCache(root: string, table?: VaultCacheTable): void {
  if (table === undefined) {
    clearReconcileTimestamps(root);
    return;
  }
  reconciledAt.delete(reconcileKey(root, table));
}

/**
 * True when a vault already has a derived cache file on disk. Invalidation must
 * never create the cache: a vault whose palette was never opened should pay
 * nothing for a write, and an empty `.lifequest/cache/index.sqlite` would be a
 * new file in a vault that did not have one.
 */
function cacheFileExists(root: string): boolean {
  try {
    return fsSync.existsSync(cachePaths(root).dbPath);
  } catch {
    return false;
  }
}

/**
 * Force the palette's search tables to rebuild on the next
 * `searchVaultCached`: clears the indexed rows and the reconciliation stamp.
 */
export async function invalidateVaultCacheSearch(root: string): Promise<void> {
  try {
    if (!cacheHandles.has(rootKey(root)) && !cacheFileExists(root)) {
      invalidateVaultCache(root, "search");
      return;
    }
    const db = await openVaultCache(root);
    if (db) {
      db.exec("BEGIN; DELETE FROM search_entries; DELETE FROM search_fts; COMMIT;");
    }
  } catch {
    await resetVaultCache(root);
  }
  invalidateVaultCache(root, "search");
}

/** Read a `cache_meta` value, or null when absent/unreadable. */
export function getCacheMeta(db: DatabaseSync, key: string): string | null {
  try {
    const row = db
      .prepare("SELECT value FROM cache_meta WHERE key = ?")
      .get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

/** Write a `cache_meta` value. */
export function setCacheMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    "INSERT INTO cache_meta(key, value) VALUES(?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}
