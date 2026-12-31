import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync, constants as sqliteConstants } from "node:sqlite";
import { atomicWriteFile } from "./atomic-write.ts";
import { appendLog } from "./log.ts";
import {
  assertNoSymlinkLeaf,
  assertPhysicalContainment,
  assertSafeSegment,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "./paths.ts";
import { MIME_BY_EXT } from "./images.ts";
import { assetExistsInArea, getAsset, parseAssetRef, readAsset, saveAsset } from "./assets.ts";
import {
  DATABASE_COLUMN_TYPES,
  DATABASE_SOT_MODES,
  FINANCE_DB_IDS,
  FINANCE_DOMAIN_SLUG,
  type Actor,
  type DatabaseColumn,
  type DatabaseColumnType,
  type DatabaseMeta,
  type DatabaseRow,
  type DatabaseListEntry,
  type DomainDatabaseRegistry,
  type Result,
} from "./types.ts";
import { isDomainLive, liveAreaSlugs, openLiveDomain, requireLiveArea } from "./area-fence.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { sanitisePayee, type PayeeLintIssue } from "./payee.ts";

function isColumnType(v: unknown): v is DatabaseColumnType {
  return (
    typeof v === "string" &&
    (DATABASE_COLUMN_TYPES as readonly string[]).includes(v)
  );
}

/**
 * A database `file` cell points at a stored attachment. The column is a generic
 * attachment picker in the UI, so the type is not narrowed to images or
 * documents; what is refused is active content (HTML/SVG/script/executables)
 * that could be opened as a document later, and the size/name are bounded
 * because the bytes land in the vault and in the main process's memory.
 */
export const DATABASE_FILE_MAX_BYTES = 25 * 1024 * 1024;
const DATABASE_FILE_FORBIDDEN_MIMES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/javascript",
  "text/javascript",
  "application/x-javascript",
  "application/x-sh",
  "application/x-msdownload",
  "application/x-executable",
  "application/vnd.microsoft.portable-executable",
  "application/x-msdos-program",
  "text/x-shellscript",
]);

/** The picture types a thumbnail door may serve, matching the library's four. */
const IMAGE_MIMES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/**
 * The two segments a `file` cell may point at, or null when the value is not
 * one of our own attachments.
 *
 * A stored attachment is exactly `domains/<slug>/data/files/<folder>/<name>`:
 * two segments after the prefix, each a safe vault segment, so `.`, `..` and
 * anything carrying a separator, a drive letter or a reserved character is
 * refused before a byte is read or written.
 *
 * One parser serves both sides on purpose — `validateCells`'s `file` branch and
 * `readDatabaseFile` — because a second copy of this rule is how a path the
 * validator refuses becomes a path a reader happily serves.
 */
function databaseFileSegments(slug: string, value: unknown): [string, string] | null {
  if (typeof value !== "string" || path.isAbsolute(value)) return null;
  const prefix = `domains/${slug}/data/files/`;
  if (!value.startsWith(prefix)) return null;
  const tail = value.slice(prefix.length).split("/");
  if (tail.length !== 2) return null;
  try {
    for (const segment of tail) assertSafeSegment(segment, "file path segment");
  } catch {
    return null;
  }
  return [tail[0]!, tail[1]!];
}

function validateColumnName(name: string): Result<true> {
  if (!name || typeof name !== "string" || !name.trim()) {
    return { ok: false, error: "Column name is required" };
  }
  return { ok: true, value: true };
}

function safeParseRegistry(raw: string): DomainDatabaseRegistry | null {
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "schemaVersion" in parsed &&
      "databases" in parsed &&
      Array.isArray(parsed.databases)
    ) {
      return parsed as DomainDatabaseRegistry;
    }
    return null;
  } catch {
    return null;
  }
}

const REGISTRY_CACHE_MAX = 256;
type RegistryCacheEntry = {
  mtimeMs: number;
  size: number;
  ino: number;
  registry: DomainDatabaseRegistry;
};
const registryCache = new Map<string, RegistryCacheEntry>();

function emptyRegistry(): DomainDatabaseRegistry {
  return { schemaVersion: 1, databases: [], installedKits: [] };
}

/**
 * A registry object safe for a caller to mutate.
 *
 * `withRegistryLock` callers mutate `registry.databases`, push columns and
 * rewrite `finance` in place before writing the file back; handing them the
 * cached object itself would silently corrupt every later cached read. The
 * clone is shallow per record and deep enough for every field those writers
 * touch.
 */
function cloneRegistry(registry: DomainDatabaseRegistry): DomainDatabaseRegistry {
  const finance = registry.finance
    ? {
        ...registry.finance,
        ...(registry.finance.fxSource
          ? { fxSource: { ...registry.finance.fxSource } }
          : {}),
      }
    : undefined;
  return {
    ...registry,
    databases: registry.databases.map((db) => ({
      ...db,
      columns: db.columns.map((column) => ({
        ...column,
        ...(column.options ? { options: [...column.options] } : {}),
      })),
    })),
    installedKits: [...(registry.installedKits ?? [])],
    ...(finance ? { finance } : {}),
  };
}

function invalidateRegistryCache(registryPath: string): void {
  registryCache.delete(path.resolve(registryPath));
}

/**
 * Read `registry.json` with a parsed-object cache keyed by stat metadata.
 *
 * `lstat` both proves the leaf is not a symlink and supplies the cache key, so
 * a warm read costs one lstat and a clone rather than a symlink lstat, a
 * readFile and a JSON.parse. External writers (the finance kit, fx refresh,
 * another process) rewrite via atomic rename or replace the file, changing
 * mtime/size/inode and invalidating the entry without cooperation.
 */
export async function readRegistryWithStamp(
  registryPath: string,
): Promise<{ registry: DomainDatabaseRegistry; stamp: string }> {
  const key = path.resolve(registryPath);
  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    stat = await fs.lstat(key);
  } catch {
    registryCache.delete(key);
    return { registry: emptyRegistry(), stamp: "missing" };
  }
  if (stat.isSymbolicLink()) {
    registryCache.delete(key);
    return { registry: emptyRegistry(), stamp: "missing" };
  }
  const stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
  const cached = registryCache.get(key);
  if (
    cached &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size &&
    cached.ino === stat.ino
  ) {
    registryCache.delete(key);
    registryCache.set(key, cached);
    return { registry: cloneRegistry(cached.registry), stamp };
  }
  let raw: string;
  try {
    raw = await fs.readFile(key, "utf8");
  } catch {
    return { registry: emptyRegistry(), stamp: "missing" };
  }
  const parsed = safeParseRegistry(raw) ?? emptyRegistry();
  if (registryCache.size >= REGISTRY_CACHE_MAX) {
    const oldest = registryCache.keys().next().value;
    if (oldest !== undefined) registryCache.delete(oldest);
  }
  registryCache.set(key, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    ino: stat.ino,
    registry: parsed,
  });
  return { registry: cloneRegistry(parsed), stamp };
}

export async function readRegistry(
  registryPath: string,
): Promise<DomainDatabaseRegistry> {
  return (await readRegistryWithStamp(registryPath)).registry;
}

/**
 * A domain's SQLite book, kept open for the life of the vault.
 *
 * Every row read, every row write and every dashboard card query used to open
 * its own `DatabaseSync`, run `PRAGMA journal_mode=WAL` and `CREATE TABLE`, query
 * once, and close — three full connection setups per card repaint. A board of
 * eight cards therefore paid twenty-four opens for eight queries, and each open
 * took the WAL header lock. On this process's only thread that is the pause the
 * operator feels when the sheet repaints.
 *
 * So the handles are pooled by resolved `sqlitePath`. Two connections per book,
 * never one: a read-write handle for the row API, and a read-only handle for the
 * view/script readers, which must never create a missing file and must never see
 * a half-applied transaction.
 *
 * The pool is keyed on the absolute path, so a second vault is a second entry
 * rather than a surprise; `closeAllDomainSqlites` drops them when the vault
 * changes, and `closeDomainSqlite` when one domain's book is about to be deleted
 * or overwritten.
 *
 * The symlink and containment guards run ONCE, on the cache miss that actually
 * opens the file. A pooled handle already points at the inode those guards
 * cleared, so re-walking the path on every query would add the syscalls back
 * without adding a check: nothing can retarget an open descriptor.
 */
type DomainSqliteEntry = {
  /** The row API's connection: creates the file and the `rows` table on demand. */
  readWrite: DatabaseSync | null;
  /** The view/internal reader's connection: opened only when the file already exists. */
  readOnly: DatabaseSync | null;
  /**
   * Dedicated read-only connection for untrusted page script-block queries.
   *
   * Permanently armed with `setAuthorizer` so SQLite itself enforces SELECT-only,
   * no-pragma, no-recursive, no-banned-function rules at prepare time, regardless
   * of identifier quoting, comments, or syntax tricks. Kept separate from
   * `readOnly` so internal callers (such as `PRAGMA data_version`) are unaffected.
   */
  scriptReadOnly: DatabaseSync | null;
};

/**
 * SQL functions a read-only script block has no use for and which can allocate
 * unbounded memory or touch host files. Shared between SQLite's authorizer
 * (`installScriptSqlAuthorizer`) and `script-block.ts`'s friendly pre-check.
 */
export const SCRIPT_BANNED_SQL_FUNCTIONS: ReadonlySet<string> = new Set([
  "randomblob",
  "zeroblob",
  "readfile",
  "writefile",
  "load_extension",
  // `printf`/`format` can allocate an arbitrary-sized string from a width
  // argument (`printf('%.*c', 1_000_000, 'x')`), bypassing the blob guards.
  "printf",
  "format",
]);

/**
 * Install the engine-level read-only authorizer on a script-block SQLite handle.
 *
 * SQLite invokes this at statement prepare time after parsing identifiers,
 * comments, and function names, so quoting tricks (`"randomblob"`, `[printf]`,
 * `` `format` ``) and `pragma_*` table functions cannot slip past it.
 */
export function installScriptSqlAuthorizer(db: DatabaseSync): void {
  const {
    SQLITE_OK,
    SQLITE_DENY,
    SQLITE_SELECT,
    SQLITE_READ,
    SQLITE_FUNCTION,
  } = sqliteConstants;
  db.setAuthorizer((actionCode, arg1, arg2, dbName) => {
    if (actionCode === SQLITE_SELECT) return SQLITE_OK;
    if (actionCode === SQLITE_READ) {
      if (dbName !== null && dbName !== "main") return SQLITE_DENY;
      if (arg1 && arg1.toLowerCase().startsWith("pragma_")) return SQLITE_DENY;
      return SQLITE_OK;
    }
    if (actionCode === SQLITE_FUNCTION) {
      if (arg2 && SCRIPT_BANNED_SQL_FUNCTIONS.has(arg2.toLowerCase())) {
        return SQLITE_DENY;
      }
      return SQLITE_OK;
    }
    // Every other action (INSERT/UPDATE/DELETE, DDL, ATTACH/DETACH, PRAGMA,
    // RECURSIVE CTE, TRANSACTION/SAVEPOINT, ANALYZE/REINDEX) is denied.
    return SQLITE_DENY;
  });
}

const domainSqlites = new Map<string, DomainSqliteEntry>();

function emptyPoolEntry(): DomainSqliteEntry {
  return { readWrite: null, readOnly: null, scriptReadOnly: null };
}

function closeEntry(entry: DomainSqliteEntry): void {
  for (const handle of [entry.scriptReadOnly, entry.readOnly, entry.readWrite]) {
    if (!handle) continue;
    try {
      handle.close();
    } catch {
      // Already closed: nothing left to release.
    }
  }
}

/**
 * Release one domain's handles, before the file is deleted or replaced.
 *
 * Windows will not unlink a file another handle holds, and a restore that
 * replaces `domain.sqlite` under an open connection would keep writing into the
 * unlinked inode. Both are why this is called *before* the destructive step.
 */
function sqlitePoolKey(root: string, slug: string): string {
  return `${path.resolve(root)}\u0000${slug}`;
}

export function closeDomainSqlite(root: string, slug: string): void {
  const key = sqlitePoolKey(root, slug);
  bumpDomainSqliteVersion(root, slug);
  createdIndexKeys.clear();
  registryCache.clear();
  const entry = domainSqlites.get(key);
  if (!entry) return;
  domainSqlites.delete(key);
  closeEntry(entry);
}

/** Release every open book: a vault switch/close, or the app quitting. */
export function closeAllDomainSqlites(): void {
  for (const key of domainSqliteVersions.keys()) {
    domainSqliteVersions.set(key, (domainSqliteVersions.get(key) ?? 0) + 1);
  }
  for (const key of domainSqlites.keys()) {
    domainSqliteVersions.set(key, (domainSqliteVersions.get(key) ?? 0) + 1);
  }
  for (const entry of domainSqlites.values()) closeEntry(entry);
  domainSqlites.clear();
  createdIndexKeys.clear();
  registryCache.clear();
}

/** Monotonic in-process write counter per domain book; views memoise on it. */
const domainSqliteVersions = new Map<string, number>();

export function domainSqliteVersion(root: string, slug: string): number {
  return domainSqliteVersions.get(sqlitePoolKey(root, slug)) ?? 0;
}

export function bumpDomainSqliteVersion(root: string, slug: string): void {
  const key = sqlitePoolKey(root, slug);
  domainSqliteVersions.set(key, (domainSqliteVersions.get(key) ?? 0) + 1);
}

/**
 * SQLite's own cross-connection change counter for a pooled handle. Read
 * connections use it to notice an external writer that bypassed this module's
 * bump helper; 0 means no open handle yet.
 */
export function domainSqliteDataVersion(root: string, slug: string): number {
  const entry = domainSqlites.get(sqlitePoolKey(root, slug));
  const handle = entry?.readOnly ?? entry?.readWrite ?? null;
  if (!handle) return 0;
  try {
    const row = handle.prepare("PRAGMA data_version").get() as
      | { data_version?: number | bigint }
      | undefined;
    return Number(row?.data_version ?? 0);
  } catch {
    return 0;
  }
}

const SAFE_INDEX_COLUMN_ID = /^[A-Za-z0-9_-]{1,64}$/;
const INDEXED_COLUMN_TYPES = new Set<DatabaseColumn["type"]>([
  "date",
  "select",
  "relation",
  "number",
]);
/** `(sqlitePath, registry stamp)` pairs whose DDL already ran this process. */
const createdIndexKeys = new Set<string>();

function indexNameFor(seed: string): string {
  return `idx_rows_col_${createHash("sha1").update(seed).digest("hex").slice(0, 16)}`;
}

/**
 * Create the secondary and expression indexes for one book.
 *
 * DDL is idempotent (`IF NOT EXISTS`) and best-effort per statement: a legacy
 * or read-only file must never fail a read or write because SQLite could not
 * write the schema. The `(sqlitePath, registryStamp)` guard keeps every later
 * open at zero DDL cost until the schema file changes.
 */
async function ensureDatabaseIndexesInternal(
  root: string,
  slug: string,
  dbMeta: DatabaseMeta | undefined,
  handle: DatabaseSync | null,
): Promise<void> {
  if (!handle) return;
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) return;
    const sqlitePath = area.value.paths.sqlite;
    const { registry, stamp } = await readRegistryWithStamp(area.value.paths.registry);
    const key = `${sqlitePath}\u0000${stamp}`;
    if (createdIndexKeys.has(key)) return;

    try {
      handle.exec(
        "CREATE INDEX IF NOT EXISTS idx_rows_db_created ON rows(database_id, created_at, id);",
      );
    } catch {
      // Legacy/read-only book: schema optimisation only.
    }

    const databases = dbMeta
      ? registry.databases.some((db) => db.id === dbMeta.id)
        ? registry.databases.map((db) => (db.id === dbMeta.id ? dbMeta : db))
        : [...registry.databases, dbMeta]
      : registry.databases;
    for (const db of databases) {
      for (const column of db.columns) {
        if (!INDEXED_COLUMN_TYPES.has(column.type)) continue;
        if (!SAFE_INDEX_COLUMN_ID.test(column.id)) continue;
        const indexName = indexNameFor(`${db.id}::${column.id}`);
        try {
          handle.exec(
            `CREATE INDEX IF NOT EXISTS ${indexName} ON rows(database_id, json_extract(cells, '$.${column.id}'));`,
          );
        } catch {
          // Best-effort: never fail a read/write over an index.
        }
      }
      if (slug === FINANCE_DOMAIN_SLUG && db.id === FINANCE_DB_IDS.transactions) {
        const colId = (name: string) =>
          db.columns.find((column) => column.name.toLowerCase() === name)?.id;
        const dateId = colId("date");
        const categoryId = colId("category");
        const amountId = colId("amount");
        const accountId = colId("account");
        if (
          dateId &&
          categoryId &&
          amountId &&
          accountId &&
          [dateId, categoryId, amountId, accountId].every((id) =>
            SAFE_INDEX_COLUMN_ID.test(id),
          )
        ) {
          try {
            handle.exec(
              `CREATE INDEX IF NOT EXISTS idx_rows_fin_tx_cov ON rows(database_id, ` +
                `json_extract(cells, '$.${dateId}'), json_extract(cells, '$.${categoryId}'), ` +
                `json_extract(cells, '$.${amountId}'), json_extract(cells, '$.${accountId}'));`,
            );
          } catch {
            // Best-effort: never fail a read/write over an index.
          }
        }
      }
    }
    createdIndexKeys.add(key);
  } catch {
    // Index creation is an optimisation; never fail the caller.
  }
}

/**
 * Ensure every declared column index and the finance covering index exist for
 * one domain book. Called lazily on first read-write open and after schema
 * mutations; callers may invoke it directly (e.g. kit setup).
 */
export async function ensureDatabaseIndexes(
  root: string,
  slug: string,
  dbMeta?: DatabaseMeta,
): Promise<void> {
  try {
    let handle = domainSqlites.get(sqlitePoolKey(root, slug))?.readWrite ?? null;
    if (!handle) handle = await openDomainSqlite(root, slug);
    await ensureDatabaseIndexesInternal(root, slug, dbMeta, handle);
  } catch {
    // Best-effort optimization.
  }
}

/**
 * The pooled read-write handle, opening it on first use.
 *
 * The caller passes the vault root and slug (not a pre-built path) so this can
 * verify the file physically sits inside the vault before SQLite touches it: a
 * `domain.sqlite` symlinked at an outside database used to mean a plain
 * `listRows` ran `PRAGMA journal_mode=WAL` and `CREATE TABLE` against a file
 * outside the vault. The read-only reader is `openDomainSqliteReadOnly`.
 *
 * `PRAGMA synchronous=NORMAL` is the WAL-mode pairing: a committed transaction
 * survives a process crash, and an OS crash costs the last commit rather than
 * this app never finishing a query. `busy_timeout` keeps a concurrent reader
 * (the pooled read-only handle, or a rig's own connection) from turning a
 * millisecond of write lock into an immediate SQLITE_BUSY.
 */
export async function openDomainSqlite(root: string, slug: string): Promise<DatabaseSync> {
  const area = await openLiveDomain(root, slug);
  if (!area.ok) throw new Error(area.error);
  const sqlitePath = area.value.paths.sqlite;
  const key = sqlitePoolKey(root, slug);
  const cached = domainSqlites.get(key);
  if (cached?.readWrite) return cached.readWrite;
  await assertPhysicalContainment(root, sqlitePath, "write");
  await assertNoSymlinkLeaf(sqlitePath);
  // The cache was read before the awaits above, so a concurrent cold open may
  // have finished while this one was waiting on the guards. Re-read it now,
  // synchronously before the create: otherwise both would open a handle and
  // the later `set` would drop the first from the pool, leaking its file lock
  // on Windows (`EBUSY` on restore/delete).
  const current = domainSqlites.get(key);
  if (current?.readWrite) return current.readWrite;
  const db = new DatabaseSync(sqlitePath);
  db.exec("PRAGMA journal_mode=WAL;");
  db.exec("PRAGMA synchronous=NORMAL;");
  db.exec("PRAGMA busy_timeout=5000;");
  db.exec(`CREATE TABLE IF NOT EXISTS rows (
    database_id TEXT NOT NULL,
    id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    cells TEXT NOT NULL,
    PRIMARY KEY (database_id, id)
  );`);
  domainSqlites.set(key, { ...(current ?? cached ?? emptyPoolEntry()), readWrite: db });
  await ensureDatabaseIndexesInternal(root, slug, undefined, db);
  return db;
}

/**
 * The pooled read-only handle, for internal views and vault readers.
 *
 * A read must never create the file, so this refuses ENOENT the way the callers
 * did and opens `readOnly: true` — SQLite itself then refuses anything that would
 * write. The guards run on the miss, so a symlinked book is still refused before
 * it is read, exactly as when every query opened its own connection.
 */
export async function openDomainSqliteReadOnly(
  root: string,
  slug: string,
): Promise<DatabaseSync | null> {
  const area = await openLiveDomain(root, slug);
  if (!area.ok) return null;
  const sqlitePath = area.value.paths.sqlite;
  const key = sqlitePoolKey(root, slug);
  const cached = domainSqlites.get(key);
  if (cached?.readOnly) return cached.readOnly;
  await assertPhysicalContainment(root, sqlitePath, "read");
  await assertNoSymlinkLeaf(sqlitePath);
  try {
    await fs.access(sqlitePath);
  } catch {
    return null; // No book yet: the caller answers "nothing", never a new file.
  }
  // Re-read after the awaits: a concurrent cold reader may have pooled a handle
  // while this one waited (same race as `openDomainSqlite`).
  const current = domainSqlites.get(key);
  if (current?.readOnly) return current.readOnly;
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  db.exec("PRAGMA busy_timeout=5000;");
  domainSqlites.set(key, { ...(current ?? cached ?? emptyPoolEntry()), readOnly: db });
  return db;
}

/**
 * A one-shot read-only handle for reference-integrity scans ONLY.
 *
 * An asset deletion must see the rows of a LOCKED or ARCHIVED area too — locking
 * an area must not let its attachments be deleted out from under it — so this
 * door opens the book without the live-area check. It never creates the file,
 * runs the same containment and symlink guards as the live reader, and is not
 * pooled: the caller owns the handle and must close it. Never use it for a
 * user-facing read (use `openDomainSqliteReadOnly`).
 */
export async function openDomainSqliteReadOnlyForReference(
  root: string,
  slug: string,
): Promise<DatabaseSync | null> {
  let sqlitePath: string;
  try {
    sqlitePath = unsafeAdminDomainPaths(root, slug).sqlite;
    await assertPhysicalContainment(root, sqlitePath, "read");
    await assertNoSymlinkLeaf(sqlitePath);
    await fs.access(sqlitePath);
  } catch {
    return null;
  }
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
}

/**
 * The pooled read-only handle for page script blocks, hardened with SQLite's
 * engine-level `setAuthorizer` callback.
 *
 * Never creates a missing database file; refuses locked/archived areas and
 * symlinked books; runs `PRAGMA busy_timeout` before locking down the handle
 * so no subsequent script query can run any PRAGMA, write, DDL, ATTACH,
 * recursive CTE, or banned allocation/file function.
 */
export async function openDomainSqliteForScript(
  root: string,
  slug: string,
): Promise<DatabaseSync | null> {
  const area = await openLiveDomain(root, slug);
  if (!area.ok) return null;
  const sqlitePath = area.value.paths.sqlite;
  const key = sqlitePoolKey(root, slug);
  const cached = domainSqlites.get(key);
  if (cached?.scriptReadOnly) return cached.scriptReadOnly;
  await assertPhysicalContainment(root, sqlitePath, "read");
  await assertNoSymlinkLeaf(sqlitePath);
  try {
    await fs.access(sqlitePath);
  } catch {
    return null; // No book yet: never create a file on a read.
  }
  const current = domainSqlites.get(key);
  if (current?.scriptReadOnly) return current.scriptReadOnly;
  const db = new DatabaseSync(sqlitePath, { readOnly: true, allowExtension: false });
  db.exec("PRAGMA busy_timeout=5000;");
  installScriptSqlAuthorizer(db);
  domainSqlites.set(key, { ...(current ?? cached ?? emptyPoolEntry()), scriptReadOnly: db });
  return db;
}

async function ensureVaultDatabaseGitignore(root: string): Promise<void> {
  const paths = vaultPaths(root);
  const gitDir = paths.root + "/.git";
  try {
    await fs.stat(gitDir);
  } catch {
    return; // not a git repo
  }
  const ignorePath = paths.root + "/.gitignore";
  await assertPhysicalContainment(paths.root, ignorePath, "write");
  await assertNoSymlinkLeaf(ignorePath);
  let current = "";
  try {
    current = await fs.readFile(ignorePath, "utf8");
  } catch {
    current = "";
  }
  const lines = new Set(current.split("\n").map((l) => l.trim()));
  const hasSqlite = lines.has("domains/*/data/domain.sqlite*");
  const hasCache = lines.has(".lifequest/cache/");
  let updated = current;
  if (!hasSqlite) {
    updated +=
      (current.endsWith("\n") || current === "" ? "" : "\n") +
      "domains/*/data/domain.sqlite*\n";
  }
  if (!hasCache) updated += ".lifequest/cache/\n";
  if (updated !== current) {
    // Atomic, and it refuses a symlinked target: `fs.writeFile` followed a
    // `.gitignore` link planted in the vault and truncated the file it named.
    await atomicWriteFile(ignorePath, updated);
  }
}

/**
 * KAR-64: `createDatabase` and `addDatabaseColumn` are read-modify-write cycles on
 * registry.json, and the agent is a second concurrent writer alongside the
 * operator. The shared keyed file lock keeps the read and the write together.
 */
export function withRegistryLock<T>(registryPath: string, fn: () => Promise<T>): Promise<T> {
  return withFileLock(fileLockKey(registryPath), fn);
}

export async function createDatabase(
  root: string,
  slug: string,
  // KAR-64: `id` is optional and defaults to a fresh UUID, so a Decision can name
  // the database it proposes without the id having to be minted on apply.
  input: { name: string; id?: string },
): Promise<Result<DatabaseMeta>> {
  try {
    const name = input.name?.trim();
    if (!name) return { ok: false, error: "Database name is required" };
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const dataDir = area.value.paths.dataDir;
    await assertPhysicalContainment(root, dataDir, "write");
    await fs.mkdir(dataDir, { recursive: true });
    const registryPath = area.value.paths.registry;

    const now = new Date().toISOString();
    const dbMeta: DatabaseMeta = {
      id: input.id ?? randomUUID(),
      name,
      sotMode: "local-only",
      adapter: null,
      columns: [],
      createdAt: now,
      updatedAt: now,
    };

    // Read-modify-write on registry.json under the per-path lock, and re-read
    // *inside* the critical section so a lock taken after a stale read cannot
    // still lose a concurrent writer's database.
    await withRegistryLock(registryPath, async () => {
      const registry = await readRegistry(registryPath);
      registry.databases.push(dbMeta);
      await assertPhysicalContainment(root, registryPath, "write");
      await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
      invalidateRegistryCache(registryPath);
    });

    // Open the book so the rows table exists before the first row write; the
    // pooled handle then stays open for the life of the vault.
    await openDomainSqlite(root, slug);
    await ensureDatabaseIndexesInternal(
      root,
      slug,
      dbMeta,
      domainSqlites.get(sqlitePoolKey(root, slug))?.readWrite ?? null,
    );

    // Cache dir
    await fs.mkdir(vaultPaths(root).cacheDir, { recursive: true });

    // Gitignore
    await ensureVaultDatabaseGitignore(root);

    // Log
    await appendLog(root, {
      domainSlug: slug,
      type: "database.created",
      summary: `Created database ${name} in ${slug}`,
      payload: { databaseId: dbMeta.id, name },
    });

    return { ok: true, value: dbMeta };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Every listed database's row count, in one query per area book.
 *
 * The Data page prints `42 rows` on every card, so a count PER CARD would open
 * the area's SQLite file once per database — fifty opens to draw one page, each
 * one re-reading the schema. `GROUP BY database_id` answers the whole area in
 * one statement, and the page reads a plain number per entry. A book that will
 * not open (or was never created) answers no counts rather than failing the
 * list: a database with no rows and a database whose file is unreadable both
 * read `0 rows`, and neither should take the page down.
 */
async function countRowsByDatabase(
  root: string,
  slug: string,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  try {
    // The pooled read-only handle: it runs the containment guards on the miss,
    // answers `null` for a book that was never created, and is never closed here
    // — the pool owns it for the life of the vault.
    const sqlite = await openDomainSqliteReadOnly(root, slug);
    if (!sqlite) return counts;
    const rows = sqlite
      .prepare("SELECT database_id, COUNT(*) AS n FROM rows GROUP BY database_id")
      .all() as Array<{ database_id: string; n: number }>;
    for (const row of rows) counts.set(row.database_id, Number(row.n ?? 0));
  } catch {
    return counts;
  }
  return counts;
}

export async function listDatabases(
  root: string,
  domainSlug?: string | null,
): Promise<Result<DatabaseListEntry[]>> {
  try {
    if (domainSlug != null) {
      const live = await requireLiveArea(root, domainSlug);
      if (!live.ok) return live;
    }
    const entries: DatabaseListEntry[] = [];

    const slugs: string[] =
      domainSlug == null ? [...(await liveAreaSlugs(root))] : [domainSlug];

    for (const slug of slugs) {
      const area = await openLiveDomain(root, slug);
      if (!area.ok) continue;
      const registryPath = area.value.paths.registry;
      const registry = await readRegistry(registryPath);
      const rowCounts = await countRowsByDatabase(root, slug);
      for (const db of registry.databases) {
        entries.push({
          domainSlug: slug,
          database: db,
          rowCount: rowCounts.get(db.id) ?? 0,
        });
      }
    }

    return { ok: true, value: entries };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getDatabase(
  root: string,
  slug: string,
  dbId: string,
): Promise<Result<DatabaseMeta>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) return area;
    const registryPath = area.value.paths.registry;
    const registry = await readRegistry(registryPath);
    const db = registry.databases.find((d) => d.id === dbId);
    if (!db) return { ok: false, error: `Database not found: ${dbId}` };
    return { ok: true, value: db };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * A database's own mark: the glyph the operator picked on the Data page.
 *
 * The id is opaque to the vault — the catalog lives in the renderer and may
 * retire an icon without a migration, because a stored id the catalog no longer
 * knows falls back to the name-matched glyph. What the vault does enforce is the
 * shape: a bounded lowercase slug, so `registry.json` (which is git-portable and
 * hand-readable) cannot collect markup, a URL or a novel-length string through
 * this door. `null` clears the override and hands the choice back to the name.
 */
export async function setDatabaseIcon(
  root: string,
  slug: string,
  dbId: string,
  icon: string | null,
): Promise<Result<DatabaseMeta>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    if (icon !== null && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(icon)) {
      return { ok: false, error: `Unknown database icon: ${String(icon)}` };
    }
    const registryPath = area.value.paths.registry;
    return await withRegistryLock(registryPath, async () => {
      const registry = await readRegistry(registryPath);
      const db = registry.databases.find((d) => d.id === dbId);
      if (!db) return { ok: false as const, error: `Database not found: ${dbId}` };
      if (icon === null) delete db.icon;
      else db.icon = icon;
      await assertPhysicalContainment(root, registryPath, "write");
      await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
      invalidateRegistryCache(registryPath);
      return { ok: true as const, value: db };
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function addDatabaseColumn(
  root: string,
  slug: string,
  dbId: string,
  input: {
    name: string;
    type: DatabaseColumnType;
    options?: string[];
    relationDatabaseId?: string;
  },
): Promise<Result<DatabaseMeta>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const nameCheck = validateColumnName(input.name);
    if (!nameCheck.ok) return nameCheck;
    if (!isColumnType(input.type)) {
      return { ok: false, error: `Unknown column type: ${String(input.type)}` };
    }
    if (input.type === "select") {
      if (!input.options || input.options.length < 1) {
        return { ok: false, error: "select requires at least one option" };
      }
    }
    if (input.type === "relation") {
      if (!input.relationDatabaseId) {
        return { ok: false, error: "relation requires relationDatabaseId" };
      }
    }

    const registryPath = area.value.paths.registry;

    // Same critical section as createDatabase, and the same re-read inside it.
    return await withRegistryLock(registryPath, async () => {
      const registry = await readRegistry(registryPath);
      const db = registry.databases.find((d) => d.id === dbId);
      if (!db) return { ok: false as const, error: `Database not found: ${dbId}` };

      // One name, one column, and case-insensitive for the same reason
      // `create_database` is: the schema reads as a header row, and two headers
      // differing only in case read as one column repeated. A duplicate is not
      // merely untidy — everything that resolves a column BY NAME (relation
      // labels, row titles, the finance amount and payee lookups) takes the
      // first match, `merge_databases` refuses a table that has two, and there
      // is no rename or delete column, so the duplicate would never be fixable.
      const trimmedName = input.name.trim();
      const clash = db.columns.find(
        (column) => column.name.trim().toLowerCase() === trimmedName.toLowerCase(),
      );
      if (clash) {
        return {
          ok: false as const,
          error: `A column named "${clash.name}" already exists in "${db.name}"`,
        };
      }

      if (input.type === "relation") {
        const targetExists = registry.databases.some(
          (d) => d.id === input.relationDatabaseId,
        );
        if (!targetExists) {
          return {
            ok: false as const,
            error: `Target database not found: ${input.relationDatabaseId}`,
          };
        }
      }

      const col: DatabaseColumn = {
        id: randomUUID(),
        name: trimmedName,
        type: input.type,
      };
      if (input.options) col.options = input.options;
      if (input.relationDatabaseId) col.relationDatabaseId = input.relationDatabaseId;

      db.columns.push(col);
      db.updatedAt = new Date().toISOString();

      await assertPhysicalContainment(root, registryPath, "write");
      await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
      invalidateRegistryCache(registryPath);
      await ensureDatabaseIndexesInternal(
        root,
        slug,
        db,
        domainSqlites.get(sqlitePoolKey(root, slug))?.readWrite ?? null,
      );
      return { ok: true as const, value: db };
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Rewrite one column's `select` options in the registry.
 *
 * Used by an approved merge, which unions a source column's choices into the
 * target's before moving rows whose cells may rely on them. Logs nothing of its
 * own: the merge writes one `database.merged` line, and a schema tweak that is
 * one half of that operation must not read to the operator as a second change.
 */
export async function updateDatabaseColumnOptions(
  root: string,
  slug: string,
  dbId: string,
  columnId: string,
  options: string[],
): Promise<Result<DatabaseMeta>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    if (!Array.isArray(options)) return { ok: false, error: "options must be an array" };
    const registryPath = area.value.paths.registry;
    // Same read-modify-write cycle as addDatabaseColumn: re-read *inside* the
    // lock so a concurrent writer's column cannot be lost.
    return await withRegistryLock(registryPath, async () => {
      const registry = await readRegistry(registryPath);
      const db = registry.databases.find((d) => d.id === dbId);
      if (!db) return { ok: false as const, error: `Database not found: ${dbId}` };
      const col = db.columns.find((c) => c.id === columnId);
      if (!col) return { ok: false as const, error: `Column not found: ${columnId}` };
      if (col.type !== "select") {
        return { ok: false as const, error: `Column ${col.name} is not a select` };
      }
      // The caller computed the union; this only stores it. Duplicates are
      // dropped because two sources offering the same choice is still one row
      // in the operator's options list.
      col.options = [...new Set(options.map(String))];
      db.updatedAt = new Date().toISOString();
      await assertPhysicalContainment(root, registryPath, "write");
      await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
      invalidateRegistryCache(registryPath);
      return { ok: true as const, value: db };
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function validateCells(
  registry: DomainDatabaseRegistry,
  dbId: string,
  slug: string,
  cells: Record<string, unknown>,
): Result<true> {
  const db = registry.databases.find((d) => d.id === dbId);
  if (!db) return { ok: false, error: `Database not found: ${dbId}` };

  const colIds = new Set(db.columns.map((c) => c.id));
  const colById = new Map(db.columns.map((c) => [c.id, c]));

  for (const key of Object.keys(cells)) {
    if (!colIds.has(key)) {
      return { ok: false, error: `Unknown column id in cells: ${key}` };
    }
  }

  for (const col of db.columns) {
    const val = cells[col.id];
    if (val === undefined || val === null) continue;
    switch (col.type) {
      case "text":
        if (typeof val !== "string") {
          return { ok: false, error: `Column ${col.name} expects string` };
        }
        break;
      case "number":
        if (typeof val !== "number" || !Number.isFinite(val)) {
          return { ok: false, error: `Column ${col.name} expects finite number` };
        }
        break;
      case "date":
        if (typeof val !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          return { ok: false, error: `Column ${col.name} expects YYYY-MM-DD` };
        }
        break;
      case "select":
        if (typeof val !== "string" || !col.options?.includes(val)) {
          return { ok: false, error: `Column ${col.name} value not in options` };
        }
        break;
      case "checkbox":
        if (typeof val !== "boolean") {
          return { ok: false, error: `Column ${col.name} expects boolean` };
        }
        break;
      case "relation":
        if (typeof val !== "string") {
          return { ok: false, error: `Column ${col.name} expects relation row id` };
        }
        // Validate target db exists in registry
        if (!registry.databases.some((d) => d.id === col.relationDatabaseId)) {
          return { ok: false, error: `Column ${col.name} relation target missing` };
        }
        break;
      case "file": {
        if (typeof val !== "string") {
          return { ok: false, error: `Column ${col.name} expects file path string` };
        }
        // A `file` cell names an attachment one of two ways: the unified
        // asset store's `asset:<uuid>` (what every new save writes), or the
        // legacy `domains/<slug>/data/files/<folder>/<name>` path a vault
        // written before the store still holds. Both are accepted here; the
        // asset's existence is checked by `checkFileCellsExist`, which has the
        // vault root this synchronous validator does not.
        if (parseAssetRef(val)) break;
        if (!databaseFileSegments(slug, val)) {
          return { ok: false, error: `Column ${col.name} invalid file path` };
        }
        break;
      }
    }
  }

  return { ok: true, value: true };
}

/** Type-check one row's cells. checkDatabaseCells does not reject a mistyped value. */
export async function validateRowCells(
  root: string,
  slug: string,
  dbId: string,
  cells: Record<string, unknown>,
): Promise<Result<true>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) return area;
    const registry = await readRegistry(area.value.paths.registry);
    const typed = validateCells(registry, dbId, slug, cells);
    if (!typed.ok) return typed;
    return checkFileCellsExist(root, registry, slug, dbId, cells);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Every `asset:<uuid>` a row names must really be in the store.
 *
 * `validateCells` is synchronous and rootless — a dozen call sites hold a
 * registry and nothing else — so it can only check the SHAPE of a file cell.
 * This is the async half the write funnels call: an `asset:` reference that
 * points at nothing is refused before a row is written, exactly as an unknown
 * column is, rather than stored and drawn as a broken thumbnail later.
 */
export async function checkFileCellsExist(
  root: string,
  registry: DomainDatabaseRegistry,
  slug: string,
  dbId: string,
  cells: Record<string, unknown>,
): Promise<Result<true>> {
  const database = registry.databases.find((entry) => entry.id === dbId);
  if (!database) return { ok: true, value: true };
  for (const column of database.columns) {
    if (column.type !== "file") continue;
    // The cells object is keyed by column ID, not by column name — reading the
    // name here meant the value was never found and this guard never ran, so a
    // cell could name an asset the store had never held.
    const id = parseAssetRef(cells[column.id]);
    if (!id) continue;
    // The asset must belong to this area too: checking only that SOME id exists
    // let a one-area agent probe and plant another area's `asset:<uuid>` into
    // its own table, where the thumbnail door would serve it back.
    if (!(await assetExistsInArea(root, id, slug))) {
      return {
        ok: false,
        error: `Column ${column.name} names an asset that is not in the store`,
      };
    }
  }
  return { ok: true, value: true };
}

/**
 * KAR-64: the extra checks a proposed or applied database row write needs, beyond
 * what `validateCells` does. validateCells type-checks values and confirms a
 * relation's *target database* exists — it does not confirm the referenced *row*
 * exists, and enforces no posted-transaction invariants. Deliberately narrow:
 * these cover the posted-row rules the spec names, and are not a general
 * constraint engine.
 *
 * Every failure here is permanent: re-running it on the same cells gives the same
 * answer, so an approved apply that trips one must not stay retryable.
 */
export async function checkDatabaseCells(
  root: string,
  slug: string,
  dbId: string,
  cells: Record<string, unknown>,
): Promise<Result<true>> {
  const dbRes = await getDatabase(root, slug, dbId);
  if (!dbRes.ok) return dbRes;
  const db = dbRes.value;

  // Unknown column ids are rejected up front, the same rule validateCells
  // applies on write. Without this a typo'd column would pass every check here
  // and only fail at approve time, leaving a Decision the operator reviewed and
  // then could not apply.
  const colIds = new Set(db.columns.map((c) => c.id));
  for (const key of Object.keys(cells)) {
    if (!colIds.has(key)) {
      return { ok: false, error: `Unknown column id in cells: ${key}` };
    }
  }

  for (const col of db.columns) {
    const val = cells[col.id];
    if (val === undefined || val === null) continue;
    if (col.type === "relation") {
      if (typeof val !== "string" || !val) {
        return { ok: false, error: `Column ${col.name} expects relation row id` };
      }
      const target = await getRow(root, slug, col.relationDatabaseId as string, val);
      if (!target.ok) {
        return {
          ok: false,
          error: `Column ${col.name} references a row that does not exist: ${val}`,
        };
      }
    }
  }

  if (slug === FINANCE_DOMAIN_SLUG && dbId === FINANCE_DB_IDS.transactions) {
    // Columns are addressed by name so this holds regardless of the minted ids.
    const colId = (name: string) => db.columns.find((c) => c.name.toLowerCase() === name)?.id;
    const dateColId = colId("date");
    const amountColId = colId("amount");
    const provenanceColId = colId("provenance");
    const date = dateColId ? cells[dateColId] : undefined;
    if (date === undefined || date === null) {
      return { ok: false, error: "A posted transaction needs a date" };
    }
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { ok: false, error: "A posted transaction date must be YYYY-MM-DD" };
    }
    const amount = amountColId ? cells[amountColId] : undefined;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) {
      return { ok: false, error: "A posted transaction needs a finite non-zero amount" };
    }
    // provenance's value is not judged here: validateCells types it, and the
    // tool door stamps `agent` on everything it writes (stampAgentProvenance).
    if (provenanceColId) {
      const prov = cells[provenanceColId];
      if (prov !== undefined && prov !== null && typeof prov !== "string") {
        return { ok: false, error: "provenance expects a string" };
      }
    }
  }

  return { ok: true, value: true };
}

/**
 * Who wrote a ledger row, stamped by the door that wrote it.
 *
 * `provenance` is free text, so nothing but this stops the model from labelling
 * its own transaction `operator` and leaving a ledger that reads as if the
 * operator typed it. The tool door writes as the agent, so it says so — the
 * comment above claimed this default long before anything applied it. Capture
 * does not come through here and keeps its own `chat:<threadId>`.
 */
export const AGENT_PROVENANCE = "agent";

export function stampAgentProvenance(
  slug: string,
  dbId: string,
  db: DatabaseMeta,
  cells: Record<string, unknown>,
): Record<string, unknown> {
  if (slug !== FINANCE_DOMAIN_SLUG || dbId !== FINANCE_DB_IDS.transactions) return cells;
  const provenanceColId = db.columns.find((c) => c.name.toLowerCase() === "provenance")?.id;
  if (!provenanceColId) return cells;
  if (cells[provenanceColId] === AGENT_PROVENANCE) return cells;
  return { ...cells, [provenanceColId]: AGENT_PROVENANCE };
}

/**
 * KAR-64: `opts` is optional and defaults to the previous full-read behaviour, so
 * every existing call site is unaffected. When a limit is given the paging is
 * pushed into SQL — a tool-level slice of an unordered result set skips and
 * duplicates rows, and a ledger grows every time the user chats.
 */
export async function listRows(
  root: string,
  slug: string,
  dbId: string,
  opts?: { limit?: number; offset?: number },
): Promise<Result<DatabaseRow[]>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const sqlitePath = area.value.paths.sqlite;
    await assertPhysicalContainment(root, sqlitePath, "read");
    try {
      await fs.access(sqlitePath);
    } catch {
      return { ok: true, value: [] };
    }
    const limit =
      opts?.limit !== undefined && Number.isInteger(opts.limit) && opts.limit > 0
        ? opts.limit
        : null;
    const offset =
      opts?.offset !== undefined && Number.isInteger(opts.offset) && opts.offset > 0
        ? opts.offset
        : 0;
    const sqlite = await openDomainSqlite(root, slug);
    {
      // Deterministic order, always: paged and unpaged reads must agree.
      const base =
        "SELECT id, database_id, created_at, updated_at, cells FROM rows " +
        "WHERE database_id = ? ORDER BY created_at ASC, id ASC";
      const stmt = limit === null
        ? sqlite.prepare(base)
        : sqlite.prepare(`${base} LIMIT ? OFFSET ?`);
      const rows = (limit === null ? stmt.all(dbId) : stmt.all(dbId, limit, offset)) as Array<{
        id: string;
        database_id: string;
        created_at: string;
        updated_at: string;
        cells: string;
      }>;
      const result: DatabaseRow[] = rows.map((r) => ({
        id: r.id,
        databaseId: r.database_id,
        domainSlug: slug,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        cells: JSON.parse(r.cells),
      }));
      return { ok: true, value: result };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * KAR-64: the row count for a database, so `list_rows` can tell the agent
 * "50 of 12,000 rows" from "these are all the rows". Without it a truncation is
 * indistinguishable from a complete answer.
 */
export async function countRows(
  root: string,
  slug: string,
  dbId: string,
): Promise<Result<number>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const sqlitePath = area.value.paths.sqlite;
    await assertPhysicalContainment(root, sqlitePath, "read");
    try {
      await fs.access(sqlitePath);
    } catch {
      return { ok: true, value: 0 };
    }
    const sqlite = await openDomainSqlite(root, slug);
    {
      const row = sqlite
        .prepare("SELECT COUNT(*) AS n FROM rows WHERE database_id = ?")
        .get(dbId) as { n: number } | undefined;
      return { ok: true, value: row?.n ?? 0 };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getRow(
  root: string,
  slug: string,
  dbId: string,
  rowId: string,
): Promise<Result<DatabaseRow>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const sqlitePath = area.value.paths.sqlite;
    await assertPhysicalContainment(root, sqlitePath, "read");
    try {
      await fs.access(sqlitePath);
    } catch {
      return { ok: false, error: `Row not found: ${rowId}` };
    }
    const sqlite = await openDomainSqlite(root, slug);
    {
      const stmt = sqlite.prepare(
        "SELECT id, database_id, created_at, updated_at, cells FROM rows WHERE database_id = ? AND id = ?",
      );
      const r = stmt.get(dbId, rowId) as
        | { id: string; database_id: string; created_at: string; updated_at: string; cells: string }
        | undefined;
      if (!r) return { ok: false, error: `Row not found: ${rowId}` };
      return {
        ok: true,
        value: {
          id: r.id,
          databaseId: r.database_id,
          domainSlug: slug,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          cells: JSON.parse(r.cells),
        },
      };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * A short human label for a row: the Decision title the operator reads, and the
 * value a relation cell resolves to. One rule in one place — a second copy that
 * drifts from this one is how an inbox starts showing a row id underneath a
 * title that already names the row.
 */
export function rowDisplayLabel(db: DatabaseMeta, cells: Record<string, unknown>): string {
  const byName = (name: string) => db.columns.find((c) => c.name.toLowerCase() === name)?.id;
  for (const key of ["payee", "name", "title", "account", "category", "date"]) {
    const id = byName(key);
    if (!id) continue;
    const v = cells[id];
    if (typeof v === "string" && v.trim()) return v;
  }
  return "";
}

/**
 * A relation cell holds the target row's id, which is noise to an operator
 * reviewing a Decision. Resolve every relation column to the target row's label,
 * keyed by column id.
 *
 * `cache` is keyed on (database id, row id) and is per read, so a vault with
 * dozens of decisions about one account reads that row once instead of once per
 * Decision.
 *
 * A dangling id or a missing target row gets no entry at all: the caller falls
 * back to its own rendering rather than being handed a label nobody wrote.
 */
export async function cellDisplayLabels(
  root: string,
  slug: string,
  db: DatabaseMeta,
  cells: Record<string, unknown> | null,
  cache?: Map<string, string | null>,
): Promise<Record<string, string>> {
  const labels: Record<string, string> = {};
  if (!cells) return labels;
  for (const column of db.columns) {
    if (column.type !== "relation" || !column.relationDatabaseId) continue;
    const value = cells[column.id];
    if (typeof value !== "string" || !value.trim()) continue;
    const cacheKey = `${column.relationDatabaseId}::${value}`;
    let label = cache?.get(cacheKey);
    if (label === undefined) {
      label = await relationRowLabel(root, slug, column.relationDatabaseId, value);
      cache?.set(cacheKey, label);
    }
    if (label) labels[column.id] = label;
  }
  return labels;
}

/** One relation target row's label, or null when it cannot be resolved. */
async function relationRowLabel(
  root: string,
  slug: string,
  dbId: string,
  rowId: string,
): Promise<string | null> {
  const target = await getDatabase(root, slug, dbId);
  if (!target.ok) return null;
  const row = await getRow(root, slug, dbId, rowId);
  if (!row.ok) return null;
  return rowDisplayLabel(target.value, row.value.cells);
}

/**
 * The write-time payee rule for the finance ledger.
 *
 * Every finance:transactions write funnels through here (chat capture,
 * statement import, adapter sync, manual add, correction, an approved
 * Decision), so the rule lives at the funnel instead of being restated by each
 * caller. The raw field is never stored when it is polluted: the payee becomes
 * the merchant or item, and the operator's own words move into `notes` when
 * nothing is there yet.
 */
export type FinancePayeeNormalisation = {
  cells: Record<string, unknown>;
  rawPayee: string | null;
  payee: string | null;
  issues: PayeeLintIssue[];
  notesPreserved: boolean;
  changed: boolean;
};

const PAYEE_ISSUE_TEXT: Record<PayeeLintIssue, string> = {
  date: "payee contained a date",
  "account-name": "payee contained an account name",
  "category-name": "payee contained a category name",
  filler: "payee contained filler text",
};

/** Human warnings for a write result, in the order the sanitiser found them. */
export function describePayeeIssues(issues: PayeeLintIssue[]): string[] {
  return issues.map((issue) => PAYEE_ISSUE_TEXT[issue]);
}

function unchangedPayee(cells: Record<string, unknown>): FinancePayeeNormalisation {
  return {
    cells,
    rawPayee: null,
    payee: null,
    issues: [],
    notesPreserved: false,
    changed: false,
  };
}

/** Resolve the names the rule needs from the vault's own account/category rows. */
async function payeeContext(
  root: string,
  slug: string,
  cells: Record<string, unknown>,
  db: DatabaseMeta,
): Promise<{
  accountNames: string[];
  categoryNames: string[];
  assignedCategoryName: string | null;
  payeeColId: string;
  notesColId: string | null;
}> {
  const colId = (name: string) =>
    db.columns.find((c) => c.name.toLowerCase() === name)?.id;
  const payeeColId = colId("payee")!;
  const accounts = await listRows(root, slug, FINANCE_DB_IDS.accounts);
  const categories = await listRows(root, slug, FINANCE_DB_IDS.categories);
  const accountNames = accounts.ok
    ? accounts.value.map((r) => (r.cells.name as string) ?? "").filter(Boolean)
    : [];
  const categoryRows = categories.ok ? categories.value : [];
  const categoryColId = colId("category");
  const assignedCategoryId = categoryColId ? cells[categoryColId] : undefined;
  const assignedCategoryName =
    typeof assignedCategoryId === "string"
      ? ((categoryRows.find((r) => r.id === assignedCategoryId)?.cells.name as string) ?? null)
      : null;
  return {
    accountNames,
    categoryNames: categoryRows.map((r) => (r.cells.name as string) ?? "").filter(Boolean),
    assignedCategoryName,
    payeeColId,
    notesColId: colId("notes") ?? null,
  };
}

export async function normaliseFinancePayeeCells(
  root: string,
  slug: string,
  dbId: string,
  cells: Record<string, unknown>,
): Promise<FinancePayeeNormalisation> {
  // Only the ledger has this meaning. A generic database's payee-shaped column
  // is not ours to rewrite.
  if (slug !== FINANCE_DOMAIN_SLUG || dbId !== FINANCE_DB_IDS.transactions) {
    return unchangedPayee(cells);
  }
  try {
    const dbRes = await getDatabase(root, slug, dbId);
    if (!dbRes.ok) return unchangedPayee(cells);
    const db = dbRes.value;
    const colId = (name: string) =>
      db.columns.find((c) => c.name.toLowerCase() === name)?.id;
    const payeeColId = colId("payee");
    if (!payeeColId) return unchangedPayee(cells);
    const raw = cells[payeeColId];
    if (typeof raw !== "string" || !raw.trim()) return unchangedPayee(cells);

    const context = await payeeContext(root, slug, cells, db);
    const result = sanitisePayee({
      raw,
      accountNames: context.accountNames,
      categoryNames: context.categoryNames,
      assignedCategoryName: context.assignedCategoryName,
    });
    const rawTrimmed = raw.trim();
    const changed = (result.payee ?? "") !== rawTrimmed;
    if (!changed) {
      return {
        cells,
        rawPayee: rawTrimmed,
        payee: result.payee,
        issues: result.issues,
        notesPreserved: false,
        changed: false,
      };
    }

    const next: Record<string, unknown> = { ...cells, [context.payeeColId]: result.payee };
    let notesPreserved = false;
    // The payee was the only copy of the operator's words. Before it is
    // replaced, those words go to notes — an empty notes field, never an
    // occupied one.
    if (context.notesColId) {
      const notes = next[context.notesColId];
      const empty = notes === undefined || notes === null || (typeof notes === "string" && !notes.trim());
      if (empty) {
        next[context.notesColId] = rawTrimmed;
        notesPreserved = true;
      }
    }
    return {
      cells: next,
      rawPayee: rawTrimmed,
      payee: result.payee,
      issues: result.issues,
      notesPreserved,
      changed: true,
    };
  } catch {
    // A repair must never fail the write it repairs.
    return unchangedPayee(cells);
  }
}

/** One life-log line per normalised row: the lint signal, not a silent store. */
async function logPayeeNormalisation(
  root: string,
  slug: string,
  rowId: string,
  normalised: FinancePayeeNormalisation,
): Promise<void> {
  // Log every normalised row, not only the ones that carried a named lint
  // class: the operator's ", ," filler and a casing-only repair are still the
  // write changing what they typed, and they must see that.
  if (!normalised.changed) return;
  const result = await appendLog(root, {
    domainSlug: slug,
    type: "finance.payee.normalised",
    summary: `Normalised payee for ${rowId}: ${normalised.rawPayee ?? "(none)"} → ${normalised.payee ?? "(none)"}`,
    payload: {
      rowId,
      rawPayee: normalised.rawPayee,
      payee: normalised.payee,
      issues: normalised.issues,
      notesPreserved: normalised.notesPreserved,
    },
  });
  // The row is already being written; a missing log line must not fail it.
  void result;
}

/** Bulk row repair used by the one-time history migration (no Decisions). */
export async function updateRowCellsBulk(
  root: string,
  slug: string,
  dbId: string,
  updates: Array<{ id: string; cells: Record<string, unknown> }>,
): Promise<Result<{ updated: number }>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    if (updates.length === 0) return { ok: true, value: { updated: 0 } };
    await assertPhysicalContainment(root, area.value.paths.sqlite, "write");
    const sqlite = await openDomainSqlite(root, slug);
    try {
      sqlite.exec("BEGIN");
      const stmt = sqlite.prepare(
        "UPDATE rows SET cells = ?, updated_at = ? WHERE database_id = ? AND id = ?",
      );
      const now = new Date().toISOString();
      let updated = 0;
      for (const update of updates) {
        const info = stmt.run(JSON.stringify(update.cells), now, dbId, update.id);
        updated += Number(info.changes ?? 0);
      }
      sqlite.exec("COMMIT");
      bumpDomainSqliteVersion(root, slug);
      return { ok: true, value: { updated } };
    } catch (e) {
      try {
        sqlite.exec("ROLLBACK");
      } catch {
        // The transaction is already closed.
      }
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function upsertRow(
  root: string,
  slug: string,
  dbId: string,
  input: { id?: string; cells: Record<string, unknown> },
): Promise<Result<DatabaseRow>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const registryPath = area.value.paths.registry;

    const registry = await readRegistry(registryPath);

    // One rule on the write funnel: the stored payee is the merchant/item, and
    // the operator's own wording is kept in notes rather than discarded.
    const normalised = await normaliseFinancePayeeCells(root, slug, dbId, input.cells);
    const cells = normalised.cells;

    // Validate cells against registry
    const validation = validateCells(registry, dbId, slug, cells);
    if (!validation.ok) return validation;
    const assetsCheck = await checkFileCellsExist(root, registry, slug, dbId, cells);
    if (!assetsCheck.ok) return assetsCheck;

    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();

    const sqlite = await openDomainSqlite(root, slug);
    {
      // Check if row exists
      const existing = sqlite
        .prepare("SELECT created_at FROM rows WHERE database_id = ? AND id = ?")
        .get(dbId, id) as { created_at: string } | undefined;

      const created = existing?.created_at ?? now;

      const stmt = sqlite.prepare(
        "INSERT OR REPLACE INTO rows (database_id, id, created_at, updated_at, cells) VALUES (?, ?, ?, ?, ?)",
      );
      stmt.run(dbId, id, created, now, JSON.stringify(cells));
      bumpDomainSqliteVersion(root, slug);
      await logPayeeNormalisation(root, slug, id, normalised);

      return {
        ok: true,
        value: {
          id,
          databaseId: dbId,
          domainSlug: slug,
          createdAt: created,
          updatedAt: now,
          cells,
          ...(normalised.issues.length > 0
            ? { warnings: describePayeeIssues(normalised.issues) }
            : {}),
        },
      };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function insertRows(
  root: string,
  slug: string,
  dbId: string,
  rows: Array<{ id: string; cells: Record<string, unknown> }>,
): Promise<Result<{ ids: string[]; warnings?: string[] }>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    if (rows.length < 1) return { ok: false, error: "rows must not be empty" };
    const registry = await readRegistry(area.value.paths.registry);
    const normalisedRows: Array<{ id: string; cells: Record<string, unknown>; normalised: FinancePayeeNormalisation }> = [];
    const warnings = new Set<string>();
    for (const row of rows) {
      if (!row.id.trim()) return { ok: false, error: "Row id is required" };
      const normalised = await normaliseFinancePayeeCells(root, slug, dbId, row.cells);
      const validation = validateCells(registry, dbId, slug, normalised.cells);
      if (!validation.ok) return validation;
      const assetsCheck = await checkFileCellsExist(root, registry, slug, dbId, normalised.cells);
      if (!assetsCheck.ok) return assetsCheck;
      for (const issue of normalised.issues) warnings.add(PAYEE_ISSUE_TEXT[issue]);
      normalisedRows.push({ id: row.id, cells: normalised.cells, normalised });
    }

    const now = new Date().toISOString();
    const sqlite = await openDomainSqlite(root, slug);
    try {
      sqlite.exec("BEGIN");
      const existing = sqlite.prepare(
        "SELECT id FROM rows WHERE database_id = ? AND id = ?",
      );
      const insert = sqlite.prepare(
        "INSERT INTO rows (database_id, id, created_at, updated_at, cells) VALUES (?, ?, ?, ?, ?)",
      );
      for (const row of normalisedRows) {
        const found = existing.get(dbId, row.id) as { id: string } | undefined;
        if (found) {
          sqlite.exec("ROLLBACK");
          return { ok: false, error: `Row id already exists: ${row.id}` };
        }
        insert.run(dbId, row.id, now, now, JSON.stringify(row.cells));
      }
      sqlite.exec("COMMIT");
      bumpDomainSqliteVersion(root, slug);
      for (const row of normalisedRows) {
        await logPayeeNormalisation(root, slug, row.id, row.normalised);
      }
      return {
        ok: true,
        value: {
          ids: rows.map((row) => row.id),
          ...(warnings.size > 0 ? { warnings: [...warnings] } : {}),
        },
      };
    } catch (e) {
      try {
        sqlite.exec("ROLLBACK");
      } catch {
        // The transaction is already closed.
      }
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Move a merge's rows into the surviving database in ONE sqlite transaction.
 *
 * The approved merge already mapped every source cell onto a target column id;
 * this primitive is the write, and it refuses to write half a move:
 *
 *  - first it re-counts each source's stored rows and requires exactly the rows
 *    it was given. The merge checked fingerprints a moment ago, but the vault is
 *    live: a row added between the check and this transaction would otherwise be
 *    deleted with the source without ever reaching the target. A mismatch rolls
 *    the whole move back.
 *  - then it inserts each moved row under a fresh UUID, keeping the source's own
 *    `created_at` and `updated_at`. A merged time-ordered table must keep its
 *    order; re-stamping the rows would file everything as "added today".
 *  - finally it deletes each listed source row, including the duplicates the
 *    merge chose not to insert (`skip`): a skipped row is redundant in the
 *    target, not preserved in a database that is about to disappear.
 *
 * The per-source row counts are verified against the full row list, skipped
 * rows included — `skip` changes what is inserted, never what must be present.
 */
export async function insertMovedRows(
  root: string,
  slug: string,
  targetDbId: string,
  sources: Array<{
    sourceDatabaseId: string;
    rows: Array<{
      sourceRowId: string;
      cells: Record<string, unknown>;
      createdAt: string;
      updatedAt: string;
      /** A duplicate the merge is not inserting but is removing with its source. */
      skip?: boolean;
    }>;
  }>,
): Promise<Result<{ inserted: number }>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    if (sources.length === 0) return { ok: false, error: "sources must not be empty" };
    if (sources.some((source) => source.sourceDatabaseId === targetDbId)) {
      return { ok: false, error: "A database cannot be merged into itself" };
    }
    // Validate against the registry as it stands *after* the merge added its new
    // columns: a mapped cell that still does not fit the target is a schema the
    // operator never approved, so it is refused rather than stored.
    const registry = await readRegistry(area.value.paths.registry);
    for (const source of sources) {
      for (const row of source.rows) {
        if (typeof row.sourceRowId !== "string" || !row.sourceRowId.trim()) {
          return { ok: false, error: "Row id is required" };
        }
        const validation = validateCells(registry, targetDbId, slug, row.cells);
        if (!validation.ok) return validation;
        const assetsCheck = await checkFileCellsExist(root, registry, slug, targetDbId, row.cells);
        if (!assetsCheck.ok) return assetsCheck;
      }
    }

    await assertPhysicalContainment(root, area.value.paths.sqlite, "write");
    const sqlite = await openDomainSqlite(root, slug);
    try {
      sqlite.exec("BEGIN");
      const countStmt = sqlite.prepare("SELECT COUNT(*) AS n FROM rows WHERE database_id = ?");
      for (const source of sources) {
        const stored = countStmt.get(source.sourceDatabaseId) as { n: number } | undefined;
        const now = stored?.n ?? 0;
        if (now !== source.rows.length) {
          sqlite.exec("ROLLBACK");
          return {
            ok: false,
            error:
              `Database ${source.sourceDatabaseId} changed since this was proposed ` +
              `(it now has ${now} rows). Re-read it and propose again.`,
          };
        }
      }

      const insert = sqlite.prepare(
        "INSERT INTO rows (database_id, id, created_at, updated_at, cells) VALUES (?, ?, ?, ?, ?)",
      );
      const remove = sqlite.prepare("DELETE FROM rows WHERE database_id = ? AND id = ?");
      let inserted = 0;
      for (const source of sources) {
        for (const row of source.rows) {
          if (!row.skip) {
            insert.run(
              targetDbId,
              randomUUID(),
              row.createdAt,
              row.updatedAt,
              JSON.stringify(row.cells),
            );
            inserted += 1;
          }
          remove.run(source.sourceDatabaseId, row.sourceRowId);
        }
      }
      sqlite.exec("COMMIT");
      bumpDomainSqliteVersion(root, slug);
      return { ok: true, value: { inserted } };
    } catch (e) {
      try {
        sqlite.exec("ROLLBACK");
      } catch {
        // The transaction is already closed.
      }
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteRow(
  root: string,
  slug: string,
  dbId: string,
  rowId: string,
): Promise<Result<{ id: string }>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    await assertPhysicalContainment(root, area.value.paths.sqlite, "write");
    const sqlite = await openDomainSqlite(root, slug);
    {
      const info = sqlite
        .prepare("DELETE FROM rows WHERE database_id = ? AND id = ?")
        .run(dbId, rowId);
      if (info.changes === 0) {
        return { ok: false, error: `Row not found: ${rowId}` };
      }
      bumpDomainSqliteVersion(root, slug);
      return { ok: true, value: { id: rowId } };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Delete a whole database: its rows, then its registry entry.
 *
 * Operator-only until 2026-11-15, when the Decision-gated `delete_database` tool
 * gave the approval queue a way to reach it. The rows go first and the registry
 * entry second on purpose: a crash between the two leaves an EMPTY database the
 * operator can see and delete again, never rows with no registry entry to reach
 * them. A row-count mismatch after such a crash is what the Decision's
 * fingerprint guard reports, instead of deleting a database the operator never
 * reviewed.
 *
 * `actor` is optional because the engine has no propose/approve context of its
 * own; an approved Decision passes the proposing actor so the Life log names who
 * asked for the deletion rather than nobody.
 */
export async function deleteDatabase(
  root: string,
  slug: string,
  dbId: string,
  actor?: Actor,
): Promise<Result<{ id: string; name: string; rowCount: number; columnCount: number }>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    const registryPath = area.value.paths.registry;
    const removed = await withRegistryLock(registryPath, async () => {
      const registry = await readRegistry(registryPath);
      const index = registry.databases.findIndex((d) => d.id === dbId);
      if (index < 0) {
        return { ok: false as const, error: `Database not found: ${dbId}` };
      }
      const db = registry.databases[index]!;

      // Rows before registry: a database whose sqlite file never existed has no
      // rows to delete, and this guard keeps the call from opening (and so
      // creating) a file for a database that was only ever a registry entry.
      let rowCount = 0;
      const sqlitePath = area.value.paths.sqlite;
      await assertPhysicalContainment(root, sqlitePath, "write");
      let hasSqlite = true;
      try {
        await fs.access(sqlitePath);
      } catch {
        hasSqlite = false;
      }
      if (hasSqlite) {
        const sqlite = await openDomainSqlite(root, slug);
        {
          const info = sqlite
            .prepare("DELETE FROM rows WHERE database_id = ?")
            .run(dbId);
          rowCount = Number(info.changes ?? 0);
        }
      }

      registry.databases.splice(index, 1);
      await assertPhysicalContainment(root, registryPath, "write");
      await atomicWriteFile(registryPath, JSON.stringify(registry, null, 2) + "\n");
      invalidateRegistryCache(registryPath);
      return {
        ok: true as const,
        value: { id: db.id, name: db.name, rowCount, columnCount: db.columns.length },
      };
    });
    if (!removed.ok) return removed;
    bumpDomainSqliteVersion(root, slug);

    // A log line that cannot be appended must not fail a deletion that already
    // happened: the next approval would find nothing and call the operator's own
    // yes a stale proposal.
    await appendLog(root, {
      domainSlug: slug,
      type: "database.deleted",
      summary: `Deleted database "${removed.value.name}" in ${slug}`,
      payload: {
        databaseId: removed.value.id,
        name: removed.value.name,
        rowCount: removed.value.rowCount,
        columnCount: removed.value.columnCount,
      },
      actor: actor ?? null,
    });
    return removed;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveDatabaseFile(
  root: string,
  slug: string,
  input: { bytes: Uint8Array; mime: string; name: string },
): Promise<Result<{ relPath: string; fileId: string }>> {
  try {
    // The caller is the renderer (a Data Studio attachment) or a receipt, so the
    // bytes are attacker-influenced: bound the size, refuse active content, and
    // reduce the name to one safe segment rather than trusting it.
    if (!(input.bytes instanceof Uint8Array)) {
      return { ok: false, error: "Invalid file bytes" };
    }
    if (input.bytes.byteLength === 0) {
      return { ok: false, error: "File is empty" };
    }
    if (input.bytes.byteLength > DATABASE_FILE_MAX_BYTES) {
      return {
        ok: false,
        error: `That file is larger than ${Math.round(DATABASE_FILE_MAX_BYTES / (1024 * 1024))} MB.`,
      };
    }
    const mime = typeof input.mime === "string" ? input.mime.trim().toLowerCase() : "";
    if (DATABASE_FILE_FORBIDDEN_MIMES.has(mime)) {
      return { ok: false, error: `Files of type ${mime} are not stored in the vault.` };
    }
    if (!(await isDomainLive(root, slug))) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }

    const rawName = typeof input.name === "string" ? input.name : "";
    if (!rawName || path.isAbsolute(rawName) || /^[a-zA-Z]:/.test(rawName)) {
      return { ok: false, error: "Invalid file name" };
    }

    // Every NEW database file lands in the one asset store, and the cell keeps
    // the store's reference. The store applies the same bounds (25 MB, a byte
    // sniff, active-content refusal by bytes AND by name) that this door always
    // applied, so the cell value changes and nothing about the safety does.
    const saved = await saveAsset(root, {
      bytes: input.bytes,
      mime,
      name: rawName,
      areaSlugs: [slug],
      source: { kind: "database", refId: slug },
    });
    if (!saved.ok) return saved;
    return { ok: true, value: { relPath: `asset:${saved.value.id}`, fileId: saved.value.id } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The bytes of one stored attachment, for the renderer to draw.
 *
 * Two references are accepted: the unified store's `asset:<uuid>` (what every
 * new file cell holds) and the legacy `domains/<slug>/data/files/<folder>/<name>`
 * a vault written before the store still holds. The legacy path is checked by
 * the same parser `validateCells` uses — one rule, one prefix, exactly two
 * segments, each a safe vault segment — so a path the writer would refuse can
 * never be read back.
 *
 * Only the picture types the library already knows are served: a PDF or a
 * spreadsheet has no business being turned into a blob URL and drawn, and the
 * caller renders the plain path instead of a broken image.
 */
export async function readDatabaseFile(
  root: string,
  slug: string,
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
  if (!(await isDomainLive(root, slug))) {
    return { ok: false, error: `Domain not found or archived: ${slug}` };
  }
  const assetId = parseAssetRef(relPath);
  if (assetId) {
    // The thumbnail door serves a database attachment only from an asset the
    // table's own area holds; a raw `asset:<uuid>` naming another area's file
    // is refused as missing.
    const owned = await getAsset(root, assetId);
    if (!owned.ok || !owned.value.areaSlugs.includes(slug)) {
      return { ok: false, error: "Asset not found" };
    }
    const asset = await readAsset(root, assetId);
    if (!asset.ok) return asset;
    if (!IMAGE_MIMES.has(asset.value.mime)) {
      return { ok: false, error: `Unsupported file type: ${asset.value.mime}` };
    }
    return { ok: true, value: { bytes: asset.value.bytes, mime: asset.value.mime } };
  }
  const segments = databaseFileSegments(slug, relPath);
  if (!segments) {
    return { ok: false, error: `Invalid database file path: ${String(relPath)}` };
  }
  const [folder, name] = segments;
  const ext = path.extname(name).slice(1).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    return { ok: false, error: `Unsupported file type: ${ext || "none"}` };
  }
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) return area;
    const fullPath = area.value.paths.file(folder, name);
    await assertPhysicalContainment(root, fullPath, "read");
    await assertNoSymlinkLeaf(fullPath);
    const bytes = await fs.readFile(fullPath);
    return { ok: true, value: { bytes: new Uint8Array(bytes), mime } };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, error: "That file is missing from the vault." };
    }
    return { ok: false, error: `Could not read that file: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export { ensureVaultDatabaseGitignore };

export async function invalidateDomainCache(root: string): Promise<void> {
  const paths = vaultPaths(root);
  try {
    await assertPhysicalContainment(root, paths.cacheDir, "write");
    const entries = await fs.readdir(paths.cacheDir);
    for (const entry of entries) {
      await fs.rm(path.join(paths.cacheDir, entry), { recursive: true, force: true });
    }
  } catch {
    // cache dir may not exist
  }
  await fs.mkdir(paths.cacheDir, { recursive: true });
}
