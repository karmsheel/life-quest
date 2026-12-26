/**
 * The one-time consolidation: every file the vault kept before the asset store
 * becomes an asset in it.
 *
 * WHY THIS IS A MIGRATION AND NOT A READ FALLBACK
 *
 * The store has always read the legacy references (an `images/` picture, a
 * database `file` cell's `domains/<slug>/data/files/…` path, a capture's
 * `.lifequest/signal-chain/files/…` attachment, a doctrine document's
 * `media/<name>`), so a vault written before the cutover keeps working. What a
 * fallback cannot do is make the files ONE library: a picture in `images/` is
 * invisible to the Library page, a doctrine picture cannot be tagged with an
 * area, and the same photograph kept twice costs its bytes twice. So the files
 * are MOVED — once, with the operator's approval, resumably, and with every
 * reference rewritten to the `asset:<uuid>` the store understands.
 *
 * WHY A JOURNAL, AND WHY THE ORDER IS MOVE → INDEX → REFERENCE → JOURNAL
 *
 * A vault can hold thousands of pictures and take minutes; a laptop closed
 * mid-run is a normal thing, not an exotic failure. Each item therefore leaves
 * a record under `.lifequest/migrations/assets-v1.json`, and the record is
 * written LAST. A crash between the move and the record leaves the source gone
 * and no asset row, so the next run finds the intent still unfinished and
 * finishes it from the store's own bytes rather than re-copying anything.
 * Nothing is ever copied twice and an item already recorded is not touched.
 *
 * WHY A REFUSAL IS DECIDED BEFORE ANY BYTE MOVES
 *
 * The scan runs over the whole vault and collects the items it cannot honestly
 * move — a symlink that escapes the vault, a JSON record that does not parse, a
 * hash that collides with an asset whose bytes are missing. If any of those is
 * found, a real run refuses with the offending item NAMED and writes nothing at
 * all: a half-consolidated vault is worse than an unconsolidated one, because
 * the operator can no longer tell which of their files moved.
 *
 * A MISSING FILE IS NOT A REFUSAL. A legacy record can name a picture that was
 * deleted years ago; refusing the whole vault over it would leave the operator
 * with no way forward, so it is reported (WARNINGS + MISSING in the report) and
 * the migration continues. The reference is left exactly as it was.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile } from "./atomic-write.ts";
import {
  adoptAsset,
  assetBytesOnDisk,
  assetDisplayName,
  assetFileName,
  assetSha256,
  classifyByExtension,
  ensureExtension,
  listAssets,
  sniffActiveContent,
  sniffAssetMime,
} from "./assets.ts";
import { isActiveContentName } from "./file-policy.ts";
import { appendLog } from "./log.ts";
import {
  assertNoSymlinkLeaf,
  assertPhysicalContainment,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "./paths.ts";
import type {
  Actor,
  Asset,
  AssetKind,
  AssetSource,
  Result,
  VisionBoardBlock,
} from "./types.ts";

/** The journal's shape version. A newer one is not guessed at. */
export const ASSET_MIGRATION_VERSION = 1;
/** The store's ceiling, restated: a legacy file over it is left where it is. */
const MIGRATION_MAX_BYTES = 25 * 1024 * 1024;

/** The six legacy stores, in the order they are drained. */
export const CONSOLIDATION_STORES = [
  "images",
  "database-files",
  "doctrine-media",
  "signal-captures",
  "chat-attachments",
  "chat-pictures",
] as const;
export type ConsolidationStore = (typeof CONSOLIDATION_STORES)[number];

/** How each store is named in the report and in the Decision's prose. */
const STORE_LABELS: Record<ConsolidationStore, string> = {
  images: "the picture library",
  "database-files": "database file cells",
  "doctrine-media": "doctrine media",
  "signal-captures": "signal captures",
  "chat-attachments": "chat attachments",
  "chat-pictures": "chat pictures",
};

const UUID_SOURCE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const IMAGE_REL = new RegExp(`^images/files/(${UUID_SOURCE})\\.(png|jpg|gif|webp)$`, "i");
const LEGACY_DB_FILE = (slug: string) =>
  new RegExp(`^domains/${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/data/files/([^/]+)/([^/]+)$`);
const SIGNAL_FILE_REL = new RegExp(`^\\.lifequest/signal-chain/files/(${UUID_SOURCE})(?:\\.([a-z0-9]{1,8}))?$`, "i");
const ATTACHMENT_REL = new RegExp(`^attachments/files/(${UUID_SOURCE})/([^/]+)$`);
const CHAT_PICTURE_REL = /^attachments\/chat\/([^/]+)$/;
const ASSET_REF = new RegExp(`^asset:(${UUID_SOURCE})$`, "i");
const ASSET_REF_ANYWHERE = new RegExp(`asset:${UUID_SOURCE}`, "gi");

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException).code === "ENOENT";
}

function errorCode(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException).code;
}

/**
 * Whether a directory entry is something the scan should look at.
 *
 * A SYMLINK counts, deliberately: `inspectSource` refuses it by name, and a link
 * quietly skipped would be a file the operator believes was migrated and which
 * never was. Everything else that is not a regular file (a nested directory, a
 * socket) is not a file this store ever held.
 */
function isScannable(entry: { isFile(): boolean; isSymbolicLink(): boolean }): boolean {
  return entry.isFile() || entry.isSymbolicLink();
}

/** One file the consolidation will move, with everything its asset row needs. */
type Pending = {
  /** Stable across runs: `<store>:<vault-relative source path>`. */
  key: string;
  store: ConsolidationStore;
  /** Vault-relative path of the bytes today. */
  relPath: string;
  /** Display name the operator will read. */
  name: string;
  /** The stored file's extension, already reduced to a safe segment. */
  ext: string;
  bytes: number;
  sha256: string;
  kind: AssetKind;
  mime: string;
  caption: string;
  width: number | null;
  height: number | null;
  areaSlugs: string[];
  tags: string[];
  createdAt: string | null;
  source: AssetSource;
  /** The legacy reference another record stores, when one names this file. */
  legacyRef?: string;
};

/** A reference the migration found before it moved anything. */
type BrokenReference = {
  where: string;
  reference: string;
  reason: string;
};

/** What one store's scan found. `extra` carries what its rewrite needs. */
type StoreScan = {
  store: ConsolidationStore;
  pending: Pending[];
  warnings: string[];
  unparseable: string[];
  missing: string[];
  broken: BrokenReference[];
  extra: unknown;
};

/** What one store's run did. */
type StoreOutcome = {
  moved: number;
  deduped: number;
  resumed: number;
  referencesRewritten: number;
  warnings: string[];
};

export type ConsolidationStoreReport = {
  store: ConsolidationStore;
  label: string;
  /** `done` ran now, `already-done` was drained by an earlier run, `empty` had nothing. */
  state: "done" | "already-done" | "empty";
  files: number;
  bytes: number;
  moved: number;
  deduped: number;
  resumed: number;
  referencesRewritten: number;
  warnings: string[];
  unparseable: string[];
  missing: string[];
};

export type ConsolidationReport = {
  dryRun: boolean;
  /** True when the scan found something it must refuse to write through. */
  blocked: boolean;
  startedAt: string;
  finishedAt: string;
  journalPath: string;
  stores: ConsolidationStoreReport[];
  totals: {
    files: number;
    bytes: number;
    moved: number;
    deduped: number;
    resumed: number;
    referencesRewritten: number;
    warnings: number;
    missing: number;
    unparseable: number;
  };
  /** The same bytes found twice: the second copy becomes one asset, not two. */
  duplicates: Array<{ sha256: string; sources: string[] }>;
  brokenReferences: BrokenReference[];
  refusals: Array<{ item: string; reason: string }>;
  verified: {
    checked: number;
    verified: number;
    failed: BrokenReference[];
  };
  warnings: string[];
  missing: string[];
  unparseable: string[];
};

type JournalItem = {
  key: string;
  store: ConsolidationStore;
  state: "intent" | "done";
  assetId: string;
  /** The vault-relative source this item came from. */
  source: string;
  /**
   * The legacy reference a record stored for it (an image library id, a
   * `domains/…/data/files/…` path, `media/<name>`, a capture attachment path, a
   * chat picture path). It is journalled because a run interrupted after the
   * move but before the rewrite must still know what text to change.
   */
  ref?: string;
  /**
   * What adopting it needs, recorded with the INTENT.
   *
   * A kill between the byte move and the index write leaves a file at its
   * `assets/` path with no index row and no source left in the legacy store — so
   * the next run's SCAN cannot see it (there is nothing at the source to scan)
   * and the recovery cannot re-derive its name, mime or hash from anything. The
   * metadata therefore travels in the journal, beside the id it belongs to.
   */
  meta?: {
    name: string;
    ext: string;
    kind: AssetKind;
    mime: string;
    sha256: string;
    bytes: number;
    areaSlugs: string[];
    caption: string;
    createdAt: string | null;
  };
  at: string;
};

type Journal = {
  version: number;
  stores: Partial<Record<ConsolidationStore, "done">>;
  items: JournalItem[];
};

function emptyJournal(): Journal {
  return { version: ASSET_MIGRATION_VERSION, stores: {}, items: [] };
}

async function readJournal(rootPath: string): Promise<Journal> {
  const paths = vaultPaths(rootPath);
  let raw: string;
  try {
    await assertPhysicalContainment(rootPath, paths.assetMigrationJournal, "read");
    raw = await fs.readFile(paths.assetMigrationJournal, "utf8");
  } catch (e) {
    if (isMissing(e)) return emptyJournal();
    throw e;
  }
  const parsed = JSON.parse(raw) as Partial<Journal> | null;
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
    throw new Error(`${paths.assetMigrationJournal} is not a consolidation journal`);
  }
  const items: JournalItem[] = [];
  for (const entry of parsed.items) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.key !== "string" || typeof item.assetId !== "string") continue;
    if (item.state !== "intent" && item.state !== "done") continue;
    if (!(CONSOLIDATION_STORES as readonly string[]).includes(String(item.store))) continue;
    items.push({
      key: item.key,
      store: item.store as ConsolidationStore,
      state: item.state,
      assetId: item.assetId,
      source: typeof item.source === "string" ? item.source : "",
      ...(typeof item.ref === "string" && item.ref ? { ref: item.ref } : {}),
      ...(item.meta && typeof item.meta === "object"
        ? { meta: item.meta as JournalItem["meta"] }
        : {}),
      at: typeof item.at === "string" ? item.at : new Date(0).toISOString(),
    });
  }
  return {
    version: ASSET_MIGRATION_VERSION,
    stores: (parsed.stores ?? {}) as Journal["stores"],
    items,
  };
}

async function writeJournal(rootPath: string, journal: Journal): Promise<void> {
  const paths = vaultPaths(rootPath);
  await assertPhysicalContainment(rootPath, paths.assetMigrationJournal, "write");
  await fs.mkdir(paths.migrationsDir, { recursive: true });
  await atomicWriteFile(
    paths.assetMigrationJournal,
    `${JSON.stringify({ ...journal, version: ASSET_MIGRATION_VERSION }, null, 2)}\n`,
  );
}

/** The extension a stored file keeps, decided by the sniffed kind where there is one. */
function storedName(name: string, ext: string): string {
  return ensureExtension(assetFileName(name), ext);
}

/** A display name for bytes nobody named: `2026-04-03-shot.png` loses its id only. */
function nameFromFile(fileName: string, fallback: string): string {
  return assetDisplayName(fileName, fallback);
}

/**
 * Resolve one legacy source into a pending item.
 *
 * Every refusal in this migration passes through here: the path is checked for
 * containment and for a symlink leaf BEFORE its bytes are read, and the byte
 * sniff decides whether the store would even accept it. `null` means "not
 * movable" and always comes with a reason in `warnings`, `missing` or
 * `unparseable`, so the report can say what happened to the operator's file.
 */
async function inspectSource(
  rootPath: string,
  input: {
    store: ConsolidationStore;
    relPath: string;
    name: string;
    areaSlugs?: string[];
    caption?: string;
    width?: number | null;
    height?: number | null;
    createdAt?: string | null;
    source: AssetSource;
    legacyRef?: string;
    /** The record that named it, for a refusal's wording. */
    where: string;
  },
  sink: { warnings: string[]; missing: string[]; broken: BrokenReference[]; refusals: Array<{ item: string; reason: string }> },
): Promise<Pending | null> {
  const paths = vaultPaths(rootPath);
  const full = path.join(paths.root, ...input.relPath.split("/"));
  try {
    await assertPhysicalContainment(rootPath, full, "read");
    await assertNoSymlinkLeaf(full);
  } catch (e) {
    sink.refusals.push({
      item: input.relPath,
      reason: `it is a link or a path that leaves the vault (${message(e)})`,
    });
    return null;
  }
  let stat;
  try {
    stat = await fs.stat(full);
  } catch (e) {
    if (isMissing(e)) {
      sink.missing.push(input.relPath);
      sink.broken.push({
        where: input.where,
        reference: input.legacyRef ?? input.relPath,
        reason: "the file it names is not in the vault",
      });
      return null;
    }
    sink.warnings.push(`${input.relPath}: ${message(e)}`);
    return null;
  }
  if (!stat.isFile()) {
    sink.warnings.push(`${input.relPath}: not a file`);
    return null;
  }
  if (stat.size === 0) {
    sink.warnings.push(`${input.relPath}: empty, so it is left alone`);
    return null;
  }
  if (stat.size > MIGRATION_MAX_BYTES) {
    sink.warnings.push(
      `${input.relPath}: ${stat.size} bytes is over the store's 25 MB ceiling, so it is left alone`,
    );
    return null;
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await fs.readFile(full));
  } catch (e) {
    sink.warnings.push(`${input.relPath}: ${message(e)}`);
    return null;
  }
  const active = sniffActiveContent(bytes);
  if (active) {
    sink.warnings.push(
      `${input.relPath}: its bytes are ${active} content, which the store never holds — left alone`,
    );
    return null;
  }
  const sniffed = sniffAssetMime(bytes);
  const fallback = classifyByExtension(input.name);
  const kind = sniffed?.kind ?? fallback.kind;
  const mime = sniffed?.mime ?? fallback.mime;
  const ext = sniffed?.ext ?? fallback.ext;
  // The store refuses an active-content NAME as well as active-content bytes.
  // A legacy `.html` or `.sh` stays exactly where it is, and the report says so.
  if (isActiveContentName(input.name) || isActiveContentName(storedName(input.name, ext))) {
    sink.warnings.push(
      `${input.relPath}: its name is active content, which the store never holds — left alone`,
    );
    return null;
  }
  return {
    key: `${input.store}:${input.relPath}`,
    store: input.store,
    relPath: input.relPath,
    name: nameFromFile(input.name, "File"),
    ext,
    bytes: bytes.byteLength,
    sha256: assetSha256(bytes),
    kind,
    mime,
    caption: input.caption ?? "",
    width: input.width ?? null,
    height: input.height ?? null,
    areaSlugs: input.areaSlugs ?? [],
    tags: [],
    createdAt: input.createdAt ?? null,
    source: input.source,
    ...(input.legacyRef ? { legacyRef: input.legacyRef } : {}),
  };
}

/* ── 1. the picture library ───────────────────────────────────────────────── */

type ImagesExtra = {
  /** The blocks `images/board.json` held, awaiting their id rewrite. */
  blocks: VisionBoardBlock[] | null;
  boardUpdatedAt: string | null;
  /** `images/files/…` file names the index never listed. */
  orphans: string[];
};

async function scanImages(
  rootPath: string,
  sink: { warnings: string[]; missing: string[]; broken: BrokenReference[]; refusals: Array<{ item: string; reason: string }> },
  done: ReadonlySet<string>,
): Promise<StoreScan> {
  const paths = vaultPaths(rootPath);
  const pending: Pending[] = [];
  const unparseable: string[] = [];
  let library: Array<Record<string, unknown>> = [];
  let raw: string | null = null;
  try {
    await assertPhysicalContainment(rootPath, paths.imagesLibraryJson, "read");
    raw = await fs.readFile(paths.imagesLibraryJson, "utf8");
  } catch (e) {
    if (!isMissing(e)) {
      sink.refusals.push({ item: "images/library.json", reason: message(e) });
    }
  }
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as { images?: unknown };
      if (!parsed || !Array.isArray(parsed.images)) throw new Error("no images array");
      library = parsed.images.filter(
        (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object",
      );
      if (library.length !== parsed.images.length) unparseable.push("images/library.json (entries)");
    } catch (e) {
      sink.refusals.push({ item: "images/library.json", reason: `it is not valid JSON (${message(e)})` });
    }
  }

  const listed = new Set<string>();
  for (const entry of library) {
    const relPath = typeof entry.relPath === "string" ? entry.relPath : "";
    const match = IMAGE_REL.exec(relPath);
    if (!match) {
      unparseable.push(`images/library.json → ${String(entry.id ?? "entry")}`);
      continue;
    }
    listed.add(relPath);
    // Already drained by an earlier run: there are no bytes left at the source,
    // so looking for them would report the operator's own migration as a
    // missing file.
    if (done.has(`images:${String(entry.id ?? relPath)}`)) continue;
    const item = await inspectSource(
      rootPath,
      {
        store: "images",
        relPath,
        name:
          typeof entry.name === "string" && entry.name.trim()
            ? entry.name
            : nameFromFile(path.posix.basename(relPath), "Image"),
        caption: typeof entry.caption === "string" ? entry.caption : "",
        width: typeof entry.width === "number" ? entry.width : null,
        height: typeof entry.height === "number" ? entry.height : null,
        createdAt: typeof entry.createdAt === "string" ? entry.createdAt : null,
        source: { kind: "migration", refId: "images" },
        legacyRef: String(entry.id ?? ""),
        where: "the vision board's image block",
      },
      sink,
    );
    // The legacy board names a picture by its LIBRARY id, so the rewrite map
    // keys off that id rather than off the path.
    if (item) {
      item.key = `images:${String(entry.id ?? relPath)}`;
      pending.push(item);
    }
  }

  // A file in `images/files/` the index never listed is still the operator's
  // picture. It is moved too; the name is the file's own.
  const orphans: string[] = [];
  try {
    const files = await fs.readdir(paths.imagesFilesDir, { withFileTypes: true });
    for (const entry of files) {
      if (!isScannable(entry)) continue;
      const relPath = `images/files/${entry.name}`;
      if (listed.has(relPath)) continue;
      if (!IMAGE_REL.test(relPath)) {
        unparseable.push(relPath);
        continue;
      }
      orphans.push(relPath);
      if (done.has(`images:${relPath}`)) continue;
      const item = await inspectSource(
        rootPath,
        {
          store: "images",
          relPath,
          name: entry.name,
          source: { kind: "migration", refId: "images" },
          where: "images/files",
        },
        sink,
      );
      if (item) pending.push(item);
    }
  } catch (e) {
    if (!isMissing(e)) sink.warnings.push(`images/files: ${message(e)}`);
  }

  let blocks: VisionBoardBlock[] | null = null;
  let boardUpdatedAt: string | null = null;
  let boardRaw: string | null = null;
  try {
    await assertPhysicalContainment(rootPath, paths.imagesBoardJson, "read");
    boardRaw = await fs.readFile(paths.imagesBoardJson, "utf8");
  } catch (e) {
    if (!isMissing(e)) sink.refusals.push({ item: "images/board.json", reason: message(e) });
  }
  if (boardRaw !== null) {
    try {
      const parsed = JSON.parse(boardRaw) as { blocks?: unknown; updatedAt?: unknown };
      if (!parsed || !Array.isArray(parsed.blocks)) throw new Error("no blocks array");
      blocks = parsed.blocks as VisionBoardBlock[];
      boardUpdatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : null;
    } catch (e) {
      sink.refusals.push({ item: "images/board.json", reason: `it is not valid JSON (${message(e)})` });
    }
  }

  const extra: ImagesExtra = { blocks, boardUpdatedAt, orphans };
  return {
    store: "images",
    pending,
    warnings: sink.warnings,
    unparseable,
    missing: sink.missing,
    broken: sink.broken,
    extra,
  };
}

async function rewriteImagesBoard(
  rootPath: string,
  scan: StoreScan,
  refs: Map<string, string>,
  outcome: StoreOutcome,
): Promise<void> {
  const extra = scan.extra as ImagesExtra;
  if (!extra.blocks) return;
  const paths = vaultPaths(rootPath);
  let assetsBoardExists = true;
  try {
    await fs.access(paths.assetsBoardJson);
  } catch {
    assetsBoardExists = false;
  }
  const rewritten = extra.blocks.map((block) => {
    if (block.kind !== "image") return block;
    // The legacy board names a picture by its LIBRARY id, which is the
    // reference the journal recorded for it.
    const next = refs.get(block.imageId.toLowerCase()) ?? refs.get(block.imageId);
    if (!next) {
      outcome.warnings.push(
        `the vision board names a picture the library no longer holds (${block.imageId}); the block is kept as it is`,
      );
      return block;
    }
    outcome.referencesRewritten += 1;
    return { ...block, imageId: next };
  });
  if (assetsBoardExists) {
    // The store's own board is the operator's newer document: writing the legacy
    // one over it would replace what they wrote after the cutover.
    outcome.warnings.push(
      "the Vision page already has a board in the store; images/board.json is left in place",
    );
    return;
  }
  await assertPhysicalContainment(rootPath, paths.assetsBoardJson, "write");
  await atomicWriteFile(
    paths.assetsBoardJson,
    `${JSON.stringify(
      {
        version: 1,
        blocks: rewritten,
        updatedAt: extra.boardUpdatedAt ?? new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  );
  await fs.rm(paths.imagesBoardJson, { force: true });
}

/* ── 2. database file cells ───────────────────────────────────────────────── */

type DatabaseCellRewrite = {
  databaseId: string;
  rowId: string;
  column: string;
  from: string;
  key: string;
};

type DatabasesExtra = {
  rows: Array<{ slug: string; databaseId: string; rowId: string; cells: Record<string, unknown> }>;
  rewrites: DatabaseCellRewrite[];
};

type FileColumn = { databaseId: string; columnId: string };

async function readFileColumns(
  rootPath: string,
  slug: string,
  sink: { refusals: Array<{ item: string; reason: string }>; unparseable: string[] },
): Promise<FileColumn[]> {
  const registryPath = unsafeAdminDomainPaths(rootPath, slug).registry;
  let raw: string;
  try {
    raw = await fs.readFile(registryPath, "utf8");
  } catch (e) {
    if (isMissing(e)) return [];
    sink.unparseable.push(`domains/${slug}/data/registry.json`);
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as { databases?: unknown };
    if (!parsed || !Array.isArray(parsed.databases)) throw new Error("no databases array");
    const columns: FileColumn[] = [];
    for (const entry of parsed.databases) {
      if (!entry || typeof entry !== "object") continue;
      const database = entry as { id?: unknown; columns?: unknown };
      if (typeof database.id !== "string" || !Array.isArray(database.columns)) continue;
      for (const column of database.columns) {
        if (!column || typeof column !== "object") continue;
        const col = column as { id?: unknown; type?: unknown };
        if (col.type === "file" && typeof col.id === "string") {
          columns.push({ databaseId: database.id, columnId: col.id });
        }
      }
    }
    return columns;
  } catch (e) {
    sink.refusals.push({
      item: `domains/${slug}/data/registry.json`,
      reason: `it is not valid JSON (${message(e)})`,
    });
    return [];
  }
}

async function scanDomainDatabases(
  rootPath: string,
  sink: { warnings: string[]; missing: string[]; broken: BrokenReference[]; refusals: Array<{ item: string; reason: string }> },
  done: ReadonlySet<string>,
): Promise<StoreScan> {
  const paths = vaultPaths(rootPath);
  const pending: Pending[] = [];
  const unparseable: string[] = [];
  const rows: DatabasesExtra["rows"] = [];
  const rewrites: DatabaseCellRewrite[] = [];

  let slugs: string[] = [];
  try {
    const entries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
    slugs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (e) {
    if (!isMissing(e)) sink.warnings.push(`domains: ${message(e)}`);
  }

  const { openDomainSqliteReadOnly } = await import("./domain-databases.ts");
  for (const slug of slugs.sort()) {
    const seenRelPaths = new Set<string>();
    const columns = await readFileColumns(rootPath, slug, { refusals: sink.refusals, unparseable });
    if (columns.length > 0) {
      let sqlite;
      try {
        sqlite = await openDomainSqliteReadOnly(rootPath, slug);
      } catch (e) {
        sink.warnings.push(`domains/${slug}/data/domain.sqlite: ${message(e)}`);
        sqlite = null;
      }
      if (sqlite) {
        const byDatabase = new Map<string, string[]>();
        for (const column of columns) {
          const list = byDatabase.get(column.databaseId) ?? [];
          list.push(column.columnId);
          byDatabase.set(column.databaseId, list);
        }
        let raw: Array<{ id: string; database_id: string; cells: string }> = [];
        try {
          raw = sqlite
            .prepare("SELECT id, database_id, cells FROM rows")
            .all() as Array<{ id: string; database_id: string; cells: string }>;
        } catch (e) {
          sink.warnings.push(`domains/${slug}: ${message(e)}`);
        }
        const filePattern = LEGACY_DB_FILE(slug);
        for (const row of raw) {
          let cells: Record<string, unknown>;
          try {
            cells = JSON.parse(row.cells) as Record<string, unknown>;
            if (!cells || typeof cells !== "object") throw new Error("cells is not an object");
          } catch {
            unparseable.push(`domains/${slug}/data/domain.sqlite → row ${row.id}`);
            continue;
          }
          rows.push({ slug, databaseId: row.database_id, rowId: row.id, cells });
          for (const columnId of byDatabase.get(row.database_id) ?? []) {
            const value = cells[columnId];
            if (value === undefined || value === null || value === "") continue;
            if (typeof value !== "string") {
              unparseable.push(`domains/${slug} → row ${row.id}, column ${columnId}`);
              continue;
            }
            const assetId = ASSET_REF.exec(value);
            if (assetId) {
              if (!(await assetBytesOnDisk(rootPath, assetId[1]!))) {
                sink.broken.push({
                  where: `domains/${slug} → row ${row.id}, column ${columnId}`,
                  reference: value,
                  reason: "it names an asset the store does not hold",
                });
              }
              continue;
            }
            const match = filePattern.exec(value);
            if (!match) {
              unparseable.push(`domains/${slug} → row ${row.id}, column ${columnId}: ${value}`);
              continue;
            }
            seenRelPaths.add(value);
            // The rewrite is recorded even when the item is already drained: a run
            // interrupted between a store's last move and its rewrite finishes the
            // rewrite from the journal, and the cell is where it lands.
            rewrites.push({
              databaseId: row.database_id,
              rowId: row.id,
              column: columnId,
              from: value,
              key: `database-files:${value}`,
            });
            if (done.has(`database-files:${value}`)) continue;
            const item = await inspectSource(
              rootPath,
              {
                store: "database-files",
                relPath: value,
                name: match[2]!,
                areaSlugs: [slug],
                source: { kind: "database", refId: slug },
                legacyRef: value,
                where: `domains/${slug} → row ${row.id}, column ${columnId}`,
              },
              sink,
            );
            if (item) pending.push(item);
          }
        }
      }
    }

    // Also account for any files sitting directly in `domains/<slug>/data/files/`
    // (including unreferenced attachments whose database row was removed or that
    // live outside a `file` column) so Library truly sees every vault file.
    const filesDir = unsafeAdminDomainPaths(rootPath, slug).filesDir;
    let topEntries: import("node:fs").Dirent[];
    try {
      topEntries = await fs.readdir(filesDir, { withFileTypes: true });
    } catch (e) {
      if (isMissing(e)) continue;
      sink.warnings.push(`domains/${slug}/data/files: ${message(e)}`);
      continue;
    }
    for (const entry of topEntries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        const subDir = path.join(filesDir, entry.name);
        let subEntries: import("node:fs").Dirent[];
        try {
          subEntries = await fs.readdir(subDir, { withFileTypes: true });
        } catch (e) {
          if (!isMissing(e)) {
            sink.warnings.push(`domains/${slug}/data/files/${entry.name}: ${message(e)}`);
          }
          continue;
        }
        for (const sub of subEntries.sort((a, b) => a.name.localeCompare(b.name))) {
          if (!isScannable(sub)) continue;
          const relPath = `domains/${slug}/data/files/${entry.name}/${sub.name}`;
          if (seenRelPaths.has(relPath) || done.has(`database-files:${relPath}`)) continue;
          seenRelPaths.add(relPath);
          const item = await inspectSource(
            rootPath,
            {
              store: "database-files",
              relPath,
              name: sub.name,
              areaSlugs: [slug],
              source: { kind: "database", refId: slug },
              where: `domains/${slug}/data/files/${entry.name}/${sub.name}`,
            },
            sink,
          );
          if (item) pending.push(item);
        }
      } else if (isScannable(entry)) {
        const relPath = `domains/${slug}/data/files/${entry.name}`;
        if (seenRelPaths.has(relPath) || done.has(`database-files:${relPath}`)) continue;
        seenRelPaths.add(relPath);
        const item = await inspectSource(
          rootPath,
          {
            store: "database-files",
            relPath,
            name: entry.name,
            areaSlugs: [slug],
            source: { kind: "database", refId: slug },
            where: `domains/${slug}/data/files/${entry.name}`,
          },
          sink,
        );
        if (item) pending.push(item);
      }
    }
  }

  const extra: DatabasesExtra = { rows, rewrites };
  return {
    store: "database-files",
    pending,
    warnings: sink.warnings,
    unparseable,
    missing: sink.missing,
    broken: sink.broken,
    extra,
  };
}

async function rewriteDatabaseCells(
  rootPath: string,
  scan: StoreScan,
  refs: Map<string, string>,
  outcome: StoreOutcome,
): Promise<void> {
  const extra = scan.extra as DatabasesExtra;
  if (extra.rewrites.length === 0) return;
  const bySlug = new Map<string, DatabasesExtra["rows"]>();
  for (const row of extra.rows) {
    const list = bySlug.get(row.slug) ?? [];
    list.push(row);
    bySlug.set(row.slug, list);
  }
  const { openDomainSqlite } = await import("./domain-databases.ts");
  for (const [slug, rows] of bySlug) {
    const sqlite = await openDomainSqlite(rootPath, slug);
    for (const row of rows) {
      const changes = extra.rewrites.filter(
        (entry) => entry.rowId === row.rowId && entry.databaseId === row.databaseId,
      );
      if (changes.length === 0) continue;
      const cells = { ...row.cells };
      let touched = false;
      for (const change of changes) {
        const assetId = refs.get(change.from);
        if (!assetId) continue;
        cells[change.column] = `asset:${assetId}`;
        touched = true;
        outcome.referencesRewritten += 1;
      }
      if (!touched) continue;
      const updatedAt = new Date().toISOString();
      sqlite
        .prepare("UPDATE rows SET cells = ?, updated_at = ? WHERE database_id = ? AND id = ?")
        .run(JSON.stringify(cells), updatedAt, row.databaseId, row.rowId);
    }
  }
}

/* ── 3. doctrine media ────────────────────────────────────────────────────── */

type MediaExtra = { documents: Array<{ relPath: string; markdown: string }> };

const MEDIA_REF = /media\/([A-Za-z0-9._-]+)/g;

async function scanDoctrineMedia(
  rootPath: string,
  sink: { warnings: string[]; missing: string[]; broken: BrokenReference[]; refusals: Array<{ item: string; reason: string }> },
  done: ReadonlySet<string>,
): Promise<StoreScan> {
  const paths = vaultPaths(rootPath);
  const pending: Pending[] = [];
  const unparseable: string[] = [];
  const documents: MediaExtra["documents"] = [];

  let slugs: string[] = [];
  try {
    const entries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
    slugs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (e) {
    if (!isMissing(e)) sink.warnings.push(`domains: ${message(e)}`);
  }

  for (const slug of slugs.sort()) {
    const dir = unsafeAdminDomainPaths(rootPath, slug).mediaDir;
    let files: string[] = [];
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      files = entries.filter((entry) => isScannable(entry)).map((entry) => entry.name);
    } catch (e) {
      if (!isMissing(e)) sink.warnings.push(`domains/${slug}/media: ${message(e)}`);
    }
    for (const name of files.sort()) {
      if (done.has(`doctrine-media:domains/${slug}/media/${name}`)) continue;
      const item = await inspectSource(
        rootPath,
        {
          store: "doctrine-media",
          relPath: `domains/${slug}/media/${name}`,
          name,
          areaSlugs: [slug],
          source: { kind: "migration", refId: slug },
          legacyRef: `media/${name}`,
          where: `domains/${slug}`,
        },
        sink,
      );
      if (item) pending.push(item);
    }

    // The doctrine documents themselves: the pictures they cite are what the
    // rewrite has to change.
    let entries: Array<{ name: string }> = [];
    const domainDir = unsafeAdminDomainPaths(rootPath, slug).dir;
    try {
      const listing = await fs.readdir(domainDir, { withFileTypes: true });
      entries = listing.filter((entry) => entry.isFile() && entry.name.endsWith(".md")).map((entry) => ({
        name: entry.name,
      }));
    } catch {
      // No domain directory: nothing to rewrite.
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const relPath = `domains/${slug}/${entry.name}`;
      try {
        const markdown = await fs.readFile(path.join(domainDir, entry.name), "utf8");
        if (!markdown.includes("media/")) continue;
        documents.push({ relPath, markdown });
        for (const match of markdown.matchAll(MEDIA_REF)) {
          const name = match[1]!;
          if (!files.includes(name)) {
            sink.missing.push(`domains/${slug}/media/${name}`);
            sink.broken.push({
              where: relPath,
              reference: `media/${name}`,
              reason: "the picture it names is not in the vault",
            });
          }
        }
      } catch (e) {
        unparseable.push(`${relPath} (${message(e)})`);
      }
    }
  }

  const extra: MediaExtra = { documents };
  return {
    store: "doctrine-media",
    pending,
    warnings: sink.warnings,
    unparseable,
    missing: sink.missing,
    broken: sink.broken,
    extra,
  };
}

async function rewriteDoctrineMedia(
  rootPath: string,
  scan: StoreScan,
  refs: Map<string, string>,
  outcome: StoreOutcome,
): Promise<void> {
  const extra = scan.extra as MediaExtra;
  // Longest name first, so `media/exhibit.png` is never half-matched by
  // `media/exhibit.p`.
  const media = [...refs.entries()]
    .filter(([from]) => from.startsWith("media/"))
    .map(([from, id]) => ({ from, id }))
    .sort((a, b) => b.from.length - a.from.length);
  if (media.length === 0) return;
  for (const document of extra.documents) {
    let markdown = document.markdown;
    let touched = false;
    for (const ref of media) {
      if (!markdown.includes(ref.from)) continue;
      const before = markdown;
      // The reference is a whole path token (`media/<name>`), so a bare
      // replacement covers every syntax a document can cite it in — `![a](…)`,
      // `![a](… "a title")`, an HTML tag, and a sentence that names it.
      markdown = markdown.split(ref.from).join(`asset:${ref.id}`);
      if (markdown !== before) {
        touched = true;
        outcome.referencesRewritten += 1;
      }
    }
    if (!touched) continue;
    const full = path.join(vaultPaths(rootPath).root, ...document.relPath.split("/"));
    await assertPhysicalContainment(rootPath, full, "write");
    await atomicWriteFile(full, markdown);
  }
}

/* ── 4. signal captures ───────────────────────────────────────────────────── */

type SignalExtra = { records: Array<{ relPath: string; record: Record<string, unknown> }> };

async function scanSignalCaptures(
  rootPath: string,
  sink: { warnings: string[]; missing: string[]; broken: BrokenReference[]; refusals: Array<{ item: string; reason: string }> },
  done: ReadonlySet<string>,
): Promise<StoreScan> {
  const paths = vaultPaths(rootPath);
  const pending: Pending[] = [];
  const unparseable: string[] = [];
  const records: SignalExtra["records"] = [];
  const cited = new Set<string>();

  let files: string[] = [];
  try {
    const entries = await fs.readdir(paths.signalChainDir, { withFileTypes: true });
    files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".json")).map((entry) => entry.name);
  } catch (e) {
    if (!isMissing(e)) sink.warnings.push(`.lifequest/signal-chain: ${message(e)}`);
  }
  for (const name of files.sort()) {
    const relPath = `.lifequest/signal-chain/${name}`;
    let record: Record<string, unknown>;
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(paths.signalChainDir, name), "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object") throw new Error("not an object");
      record = parsed as Record<string, unknown>;
    } catch (e) {
      sink.refusals.push({ item: relPath, reason: `it is not valid JSON (${message(e)})` });
      continue;
    }
    if (record.deletedAt) continue; // A deleted capture's attachment was already removed.
    records.push({ relPath, record });
    const attachment = record.attachment;
    if (!attachment || typeof attachment !== "object") continue;
    const a = attachment as Record<string, unknown>;
    if (a.kind !== "image" && a.kind !== "file") continue;
    const rel = typeof a.relPath === "string" ? a.relPath : "";
    const match = SIGNAL_FILE_REL.exec(rel);
    if (!match) {
      if (rel.startsWith("asset:")) continue; // Already the store's own reference.
      unparseable.push(`${relPath} → attachment ${rel}`);
      continue;
    }
    cited.add(rel);
    if (done.has(`signal-captures:${rel}`)) continue;
    const item = await inspectSource(
      rootPath,
      {
        store: "signal-captures",
        relPath: rel,
        name: typeof a.name === "string" && a.name ? a.name : nameFromFile(path.posix.basename(rel), "Capture"),
        width: typeof a.width === "number" ? a.width : null,
        height: typeof a.height === "number" ? a.height : null,
        createdAt: typeof record.createdAt === "string" ? record.createdAt : null,
        source: { kind: "signal", refId: typeof record.id === "string" ? record.id : name },
        legacyRef: rel,
        where: relPath,
      },
      sink,
    );
    if (item) pending.push(item);
  }

  // Files in the chain's own folder that no record cites are still bytes the
  // operator dropped: moved, named by their file name.
  try {
    const entries = await fs.readdir(paths.signalChainFilesDir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!isScannable(entry)) continue;
      const rel = `.lifequest/signal-chain/files/${entry.name}`;
      if (cited.has(rel)) continue;
      if (!SIGNAL_FILE_REL.test(rel)) {
        unparseable.push(rel);
        continue;
      }
      if (done.has(`signal-captures:${rel}`)) continue;
      const item = await inspectSource(
        rootPath,
        {
          store: "signal-captures",
          relPath: rel,
          name: entry.name,
          source: { kind: "signal" },
          where: ".lifequest/signal-chain/files",
        },
        sink,
      );
      if (item) pending.push(item);
    }
  } catch (e) {
    if (!isMissing(e)) sink.warnings.push(`.lifequest/signal-chain/files: ${message(e)}`);
  }

  const extra: SignalExtra = { records };
  return {
    store: "signal-captures",
    pending,
    warnings: sink.warnings,
    unparseable,
    missing: sink.missing,
    broken: sink.broken,
    extra,
  };
}

async function rewriteSignalRecords(
  rootPath: string,
  scan: StoreScan,
  refs: Map<string, string>,
  outcome: StoreOutcome,
): Promise<void> {
  const extra = scan.extra as SignalExtra;
  for (const entry of extra.records) {
    const attachment = entry.record.attachment;
    if (!attachment || typeof attachment !== "object") continue;
    const a = { ...(attachment as Record<string, unknown>) };
    if (a.kind !== "image" && a.kind !== "file") continue;
    const rel = typeof a.relPath === "string" ? a.relPath : "";
    if (!rel || rel.startsWith("asset:")) continue;
    const assetId = refs.get(rel);
    if (!assetId) continue;
    a.relPath = `asset:${assetId}`;
    const next = { ...entry.record, attachment: a };
    const full = path.join(vaultPaths(rootPath).root, ...entry.relPath.split("/"));
    await assertPhysicalContainment(rootPath, full, "write");
    await atomicWriteFile(full, `${JSON.stringify(next, null, 2)}\n`);
    outcome.referencesRewritten += 1;
  }
}

/* ── 5 and 6. the chat's files ────────────────────────────────────────────── */

type ChatExtra = { pictures: string[] };

async function scanChatFiles(
  rootPath: string,
  store: "chat-attachments" | "chat-pictures",
  sink: { warnings: string[]; missing: string[]; broken: BrokenReference[]; refusals: Array<{ item: string; reason: string }> },
  done: ReadonlySet<string>,
): Promise<StoreScan> {
  const paths = vaultPaths(rootPath);
  const pending: Pending[] = [];
  const unparseable: string[] = [];
  const pictures: string[] = [];
  const dir = store === "chat-attachments" ? paths.attachmentFilesDir : paths.chatPicturesDir;

  if (store === "chat-attachments") {
    let folders: string[] = [];
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    } catch (e) {
      if (!isMissing(e)) sink.warnings.push(`attachments/files: ${message(e)}`);
    }
    for (const folder of folders.sort()) {
      let files: Array<{ name: string; isFile(): boolean; isSymbolicLink(): boolean }> = [];
      try {
        files = await fs.readdir(path.join(dir, folder), { withFileTypes: true });
      } catch (e) {
        sink.warnings.push(`attachments/files/${folder}: ${message(e)}`);
        continue;
      }
      for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!isScannable(file)) continue;
        const relPath = `attachments/files/${folder}/${file.name}`;
        if (!ATTACHMENT_REL.test(relPath)) {
          unparseable.push(relPath);
          continue;
        }
        pictures.push(relPath);
        if (done.has(`${store}:${relPath}`)) continue;
        const item = await inspectSource(
          rootPath,
          {
            store,
            relPath,
            name: file.name,
            source: { kind: "chat" },
            legacyRef: relPath,
            where: "a chat turn",
          },
          sink,
        );
        if (item) pending.push(item);
      }
    }
  } else {
    let files: Array<{ name: string; isFile(): boolean; isSymbolicLink(): boolean }> = [];
    try {
      files = await fs.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (!isMissing(e)) sink.warnings.push(`attachments/chat: ${message(e)}`);
    }
    for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!isScannable(file)) continue;
      const relPath = `attachments/chat/${file.name}`;
      if (!CHAT_PICTURE_REL.test(relPath)) {
        unparseable.push(relPath);
        continue;
      }
      pictures.push(relPath);
      if (done.has(`${store}:${relPath}`)) continue;
      const item = await inspectSource(
        rootPath,
        {
          store,
          relPath,
          name: file.name,
          source: { kind: "chat" },
          legacyRef: relPath,
          where: "a chat bubble",
        },
        sink,
      );
      if (item) pending.push(item);
    }
  }

  const extra: ChatExtra = { pictures };
  return {
    store,
    pending,
    warnings: sink.warnings,
    unparseable,
    missing: sink.missing,
    broken: sink.broken,
    extra,
  };
}

/**
 * Rewrite the chat pictures a session journal names.
 *
 * The gateway owns the transcript, but the vault keeps its own copy of every
 * settled turn in `.lifequest/sessions/<chat>.jsonl`, and that copy is what a
 * reloaded chat draws from. So the old path is replaced there and nowhere else:
 * a line that stops parsing after the replacement is left untouched and named,
 * because a rewrite that corrupts a transcript is worse than a missing chip.
 */
async function rewriteChatReferences(
  rootPath: string,
  refs: Map<string, string>,
  outcome: StoreOutcome,
): Promise<void> {
  const paths = vaultPaths(rootPath);
  const replacements = [...refs.entries()]
    .filter(([from]) => from.startsWith("attachments/"))
    .map(([from, id]) => ({ from, to: `asset:${id}` }))
    .sort((a, b) => b.from.length - a.from.length);
  if (replacements.length === 0) return;

  let files: string[] = [];
  try {
    const entries = await fs.readdir(paths.sessionsDir, { withFileTypes: true });
    files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl")).map((entry) => entry.name);
  } catch (e) {
    if (!isMissing(e)) outcome.warnings.push(`.lifequest/sessions: ${message(e)}`);
    return;
  }
  for (const name of files.sort()) {
    const full = path.join(paths.sessionsDir, name);
    let raw: string;
    try {
      raw = await fs.readFile(full, "utf8");
    } catch (e) {
      outcome.warnings.push(`.lifequest/sessions/${name}: ${message(e)}`);
      continue;
    }
    if (!replacements.some((entry) => raw.includes(entry.from))) continue;
    let next = raw;
    let changed = 0;
    for (const entry of replacements) {
      if (!next.includes(entry.from)) continue;
      const count = next.split(entry.from).length - 1;
      next = next.split(entry.from).join(entry.to);
      changed += count;
    }
    const lines = next.split("\n");
    const valid = lines.every((line) => {
      if (!line.trim()) return true;
      try {
        JSON.parse(line);
        return true;
      } catch {
        return false;
      }
    });
    if (!valid) {
      outcome.warnings.push(`.lifequest/sessions/${name}: the rewrite would break a line, so it is untouched`);
      continue;
    }
    await atomicWriteFile(full, next);
    outcome.referencesRewritten += changed;
  }
}

/* ── the run ──────────────────────────────────────────────────────────────── */

type Sink = {
  warnings: string[];
  missing: string[];
  broken: BrokenReference[];
  unparseable: string[];
  refusals: Array<{ item: string; reason: string }>;
};

function emptySink(): Sink {
  return { warnings: [], missing: [], broken: [], unparseable: [], refusals: [] };
}

/**
 * Scan every store, each into its OWN sink.
 *
 * The sinks are per store because the report names what happened inside each
 * one — "62 database files, 0 missing" is only true if the pictures' missing
 * files are not counted in it. They are merged afterwards into the one sink the
 * report prints at the top level.
 */
async function scanAll(
  rootPath: string,
  sink: Sink,
  done: ReadonlySet<string>,
): Promise<StoreScan[]> {
  const scanners: Array<
    [ConsolidationStore, (root: string, s: Sink, d: ReadonlySet<string>) => Promise<StoreScan>]
  > = [
    ["images", scanImages],
    ["database-files", scanDomainDatabases],
    ["doctrine-media", scanDoctrineMedia],
    ["signal-captures", scanSignalCaptures],
    ["chat-attachments", (root, s, d) => scanChatFiles(root, "chat-attachments", s, d)],
    ["chat-pictures", (root, s, d) => scanChatFiles(root, "chat-pictures", s, d)],
  ];
  const scans: StoreScan[] = [];
  for (const [, scanner] of scanners) {
    const own = emptySink();
    scans.push(await scanner(rootPath, own, done));
    sink.warnings.push(...own.warnings);
    sink.missing.push(...own.missing);
    sink.broken.push(...own.broken);
    sink.unparseable.push(...own.unparseable);
    sink.refusals.push(...own.refusals);
  }
  return scans;
}

/**
 * A sha256 that already names an asset whose bytes are gone.
 *
 * This is the one hash question the migration cannot answer for itself: the file
 * it is holding may be the only copy left of bytes the index already claims. It
 * is refused rather than merged, because merging would point a record at a row
 * whose file does not exist, and moving on would hide a real data loss.
 */
async function conflictingHashes(rootPath: string): Promise<Map<string, Asset>> {
  const listed = await listAssets(rootPath);
  const conflicts = new Map<string, Asset>();
  if (!listed.ok) return conflicts;
  for (const asset of listed.value) {
    if (!asset.sha256 || !asset.relPath) continue;
    if (await assetBytesOnDisk(rootPath, asset.id)) continue;
    conflicts.set(asset.sha256, asset);
  }
  return conflicts;
}

async function moveBytes(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to);
  } catch (e) {
    if (errorCode(e) !== "EXDEV") throw e;
    // A vault on another filesystem (a synced folder, a mounted drive): copy and
    // unlink, which is the same move with a window where both exist.
    await fs.copyFile(from, to);
    await fs.unlink(from);
  }
}

/**
 * Move one store's files and return every legacy reference they answered to.
 *
 * `refs` is keyed by the reference a RECORD stored — an image library id, a
 * `domains/…/data/files/…` path, `media/<name>`, a capture's attachment path, a
 * chat picture path — because that text is what the rewrite has to find. It is
 * built from the JOURNAL, not from this run's work, so a run that was
 * interrupted after its moves still rewrites what the earlier run moved.
 */
async function runStore(
  rootPath: string,
  scan: StoreScan,
  journal: Journal,
  known: Map<string, Asset>,
): Promise<{ outcome: StoreOutcome; refs: Map<string, string> }> {
  const paths = vaultPaths(rootPath);
  const outcome: StoreOutcome = {
    moved: 0,
    deduped: 0,
    resumed: 0,
    referencesRewritten: 0,
    warnings: [],
  };
  const done = new Map(
    journal.items.filter((item) => item.state === "done").map((item) => [item.key, item] as const),
  );

  // FINISH WHAT A KILL LEFT BETWEEN THE MOVE AND THE INDEX.
  //
  // The scan works from the LEGACY stores, so a file whose bytes already moved
  // is invisible to it: there is nothing at the source any more. Without this
  // pass the next run would simply not know the file existed, and it would be
  // lost — indexed nowhere, named nowhere, silently gone from the operator's
  // library. The journal's intent carries the id and the metadata; if the bytes
  // are at that id's path and the index has no row, the row is written now.
  for (const intent of journal.items) {
    if (intent.store !== scan.store || intent.state !== "intent") continue;
    const indexed = await assetBytesOnDisk(rootPath, intent.assetId);
    if (indexed) {
      intent.state = "done";
      intent.at = new Date().toISOString();
      await writeJournal(rootPath, journal);
      continue;
    }
    if (!intent.meta) continue;
    const fileName = storedName(intent.meta.name, intent.meta.ext);
    const target = paths.assetFile(intent.assetId, fileName);
    let present = false;
    try {
      const stat = await fs.stat(target);
      present = stat.isFile() && stat.size > 0;
    } catch {
      present = false;
    }
    if (!present) {
      // The move never happened, so the source is still there — or the kill landed
      // somewhere this pass cannot explain, and saying so beats a silent file.
      let sourceThere = false;
      try {
        const stat = await fs.stat(path.join(paths.root, ...(intent.source || "").split("/")));
        sourceThere = stat.isFile();
      } catch {
        sourceThere = false;
      }
      if (!sourceThere && intent.source) {
        outcome.warnings.push(
          `${intent.source}: the interrupted run left neither the store's file nor the source — check this one by hand`,
        );
      }
      continue;
    }
    const adopted = await adoptAsset(rootPath, {
      id: intent.assetId,
      fileName,
      name: intent.meta.name,
      mime: intent.meta.mime,
      kind: intent.meta.kind,
      bytes: intent.meta.bytes,
      sha256: intent.meta.sha256,
      caption: intent.meta.caption,
      areaSlugs: intent.meta.areaSlugs,
      createdAt: intent.meta.createdAt ?? undefined,
      source: { kind: "migration", refId: "resume" },
    });
    if (!adopted.ok) {
      outcome.warnings.push(
        `${intent.source || intent.key}: the interrupted run's file could not be indexed (${adopted.error})`,
      );
      continue;
    }
    if (adopted.value.deduped) {
      await fs.rm(paths.assetDir(intent.assetId), { recursive: true, force: true });
    }
    known.set(`${adopted.value.asset.sha256}:${adopted.value.asset.kind}`, adopted.value.asset);
    intent.state = "done";
    intent.assetId = adopted.value.asset.id;
    intent.at = new Date().toISOString();
    await writeJournal(rootPath, journal);
  }

  for (const item of scan.pending) {
    const recorded = done.get(item.key);
    if (recorded) {
      outcome.resumed += 1;
      continue;
    }

    // An intent that never finished: the bytes may already be in the store.
    const intent = [...journal.items]
      .reverse()
      .find((entry) => entry.key === item.key && entry.state === "intent");
    if (intent && (await assetBytesOnDisk(rootPath, intent.assetId))) {
      journal.items.push({ ...intent, state: "done", at: new Date().toISOString() });
      await fs.rm(path.join(paths.root, ...item.relPath.split("/")), { force: true });
      outcome.resumed += 1;
      continue;
    }

    const duplicate = known.get(`${item.sha256}:${item.kind}`);
    if (duplicate && (await assetBytesOnDisk(rootPath, duplicate.id))) {
      await fs.rm(path.join(paths.root, ...item.relPath.split("/")), { force: true });
      journal.items.push({
        key: item.key,
        store: item.store,
        state: "done",
        assetId: duplicate.id,
        source: item.relPath,
        ref: item.legacyRef ?? item.relPath,
        at: new Date().toISOString(),
      });
      await writeJournal(rootPath, journal);
      outcome.deduped += 1;
      continue;
    }

    const id = randomUUID();
    const fileName = storedName(item.name, item.ext);
    const target = paths.assetFile(id, fileName);
    await assertPhysicalContainment(rootPath, target, "write");
    await fs.mkdir(paths.assetDir(id), { recursive: true });
    journal.items.push({
      key: item.key,
      store: item.store,
      state: "intent",
      assetId: id,
      source: item.relPath,
      ref: item.legacyRef ?? item.relPath,
      meta: {
        name: item.name,
        ext: item.ext,
        kind: item.kind,
        mime: item.mime,
        sha256: item.sha256,
        bytes: item.bytes,
        areaSlugs: item.areaSlugs,
        caption: item.caption,
        createdAt: item.createdAt,
      },
      at: new Date().toISOString(),
    });
    await writeJournal(rootPath, journal);

    const from = path.join(paths.root, ...item.relPath.split("/"));
    await moveBytes(from, target);

    const adopted = await adoptAsset(rootPath, {
      id,
      fileName,
      name: item.name,
      mime: item.mime,
      kind: item.kind,
      bytes: item.bytes,
      sha256: item.sha256,
      caption: item.caption,
      width: item.width,
      height: item.height,
      createdAt: item.createdAt ?? undefined,
      areaSlugs: item.areaSlugs,
      tags: item.tags,
      source: item.source,
    });
    if (!adopted.ok) {
      // Put the operator's file back exactly where it was, then stop: a refusal
      // that consumed the source would be worse than the refusal.
      await moveBytes(target, from).catch(() => undefined);
      throw new Error(`${item.relPath}: ${adopted.error}`);
    }
    const asset = adopted.value.asset;
    known.set(`${asset.sha256}:${asset.kind}`, asset);
    if (adopted.value.deduped) {
      // The store already had these bytes: the copy just moved is dropped.
      await fs.rm(paths.assetDir(id), { recursive: true, force: true });
      outcome.deduped += 1;
    } else {
      outcome.moved += 1;
    }
    journal.items.push({
      key: item.key,
      store: item.store,
      state: "done",
      assetId: asset.id,
      source: item.relPath,
      ref: item.legacyRef ?? item.relPath,
      at: new Date().toISOString(),
    });
    await writeJournal(rootPath, journal);
  }

  // What this run found already done. The scan skips a drained source (there are
  // no bytes left to look at), so the count comes from the journal rather than
  // from the loop: "N file(s) were already recorded and left alone".
  outcome.resumed = journal.items.filter(
    (entry) => entry.store === scan.store && entry.state === "done",
  ).length;

  // Every reference this store answers for: what this run moved, and what an
  // earlier run moved before it stopped.
  const refs = new Map<string, string>();
  for (const entry of journal.items) {
    if (entry.store !== scan.store || entry.state !== "done") continue;
    const ref = entry.ref ?? entry.source;
    if (!ref) continue;
    refs.set(ref, entry.assetId);
    if (entry.store === "images") refs.set(ref.toLowerCase(), entry.assetId);
  }
  return { outcome, refs };
}

/** Every `asset:<uuid>` a vault record names, walked after the run. */
async function verifyReferences(rootPath: string): Promise<ConsolidationReport["verified"]> {
  const found: BrokenReference[] = [];
  let checked = 0;
  const paths = vaultPaths(rootPath);

  const check = async (where: string, reference: string): Promise<void> => {
    const match = ASSET_REF.exec(reference);
    if (!match) return;
    checked += 1;
    if (!(await assetBytesOnDisk(rootPath, match[1]!))) {
      found.push({ where, reference, reason: "the asset it names has no bytes on disk" });
    }
  };

  // The vision board.
  for (const candidate of [paths.assetsBoardJson, paths.imagesBoardJson]) {
    try {
      const parsed = JSON.parse(await fs.readFile(candidate, "utf8")) as { blocks?: unknown };
      if (!Array.isArray(parsed.blocks)) continue;
      for (const block of parsed.blocks as Array<Record<string, unknown>>) {
        if (block.kind !== "image" || typeof block.imageId !== "string") continue;
        await check(candidate, `asset:${block.imageId}`);
      }
      break;
    } catch {
      // No board, or a board this run did not write: nothing to verify.
    }
  }

  // Database cells.
  const { openDomainSqliteReadOnly } = await import("./domain-databases.ts");
  let slugs: string[] = [];
  try {
    const entries = await fs.readdir(paths.domainsDir, { withFileTypes: true });
    slugs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    slugs = [];
  }
  for (const slug of slugs.sort()) {
    const sqlite = await openDomainSqliteReadOnly(rootPath, slug).catch(() => null);
    if (!sqlite) continue;
    let rows: Array<{ id: string; cells: string }> = [];
    try {
      rows = sqlite.prepare("SELECT id, cells FROM rows").all() as Array<{ id: string; cells: string }>;
    } catch {
      continue;
    }
    for (const row of rows) {
      let cells: Record<string, unknown>;
      try {
        cells = JSON.parse(row.cells) as Record<string, unknown>;
      } catch {
        continue;
      }
      for (const value of Object.values(cells)) {
        if (typeof value !== "string" || !value.startsWith("asset:")) continue;
        await check(`domains/${slug} → row ${row.id}`, value);
      }
    }
  }

  // Doctrine documents, whose media references are prose.
  for (const slug of slugs.sort()) {
    const domainDir = unsafeAdminDomainPaths(rootPath, slug).dir;
    let names: string[] = [];
    try {
      const listing = await fs.readdir(domainDir, { withFileTypes: true });
      names = listing.filter((entry) => entry.isFile() && entry.name.endsWith(".md")).map((entry) => entry.name);
    } catch {
      continue;
    }
    for (const name of names) {
      const relPath = `domains/${slug}/${name}`;
      let markdown: string;
      try {
        markdown = await fs.readFile(path.join(domainDir, name), "utf8");
      } catch {
        continue;
      }
      for (const match of markdown.matchAll(ASSET_REF_ANYWHERE)) {
        await check(relPath, match[0]);
      }
    }
  }

  // Signal captures.
  try {
    const entries = await fs.readdir(paths.signalChainDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const relPath = `.lifequest/signal-chain/${entry.name}`;
      try {
        const parsed = JSON.parse(
          await fs.readFile(path.join(paths.signalChainDir, entry.name), "utf8"),
        ) as { attachment?: { relPath?: unknown } };
        if (typeof parsed.attachment?.relPath === "string") {
          await check(relPath, parsed.attachment.relPath);
        }
      } catch {
        // A record this run did not write: not its claim to make.
      }
    }
  } catch {
    // No chain.
  }

  // The session journals.
  try {
    const entries = await fs.readdir(paths.sessionsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const relPath = `.lifequest/sessions/${entry.name}`;
      const raw = await fs.readFile(path.join(paths.sessionsDir, entry.name), "utf8");
      for (const match of raw.matchAll(ASSET_REF_ANYWHERE)) {
        await check(relPath, match[0]);
      }
    }
  } catch {
    // No journal.
  }

  return { checked, verified: checked - found.length, failed: found };
}

/**
 * Drain every legacy store into `assets/`.
 *
 * `dryRun: true` writes NOTHING — no journal, no index, no byte move — and
 * reports the per-store file count, the bytes, the hash duplicates that would
 * merge, the paths it cannot parse, the references it already knows are broken,
 * and the items it would refuse. That report is what the operator's Decision
 * carries, so approving it is a decision about a measured vault.
 */
export async function consolidateLibrary(
  rootPath: string,
  options: { dryRun?: boolean } = {},
): Promise<Result<ConsolidationReport>> {
  const dryRun = options.dryRun === true;
  const startedAt = new Date().toISOString();
  const paths = vaultPaths(rootPath);
  const sink = emptySink();

  let journal: Journal;
  try {
    journal = await readJournal(rootPath);
  } catch (e) {
    return { ok: false, error: `The consolidation journal is unreadable: ${message(e)}` };
  }

  let scans: StoreScan[];
  let conflicts: Map<string, Asset>;
  try {
    const drained = new Set(
      journal.items.filter((item) => item.state === "done").map((item) => item.key),
    );
    [scans, conflicts] = await Promise.all([
      scanAll(rootPath, sink, drained),
      conflictingHashes(rootPath),
    ]);
  } catch (e) {
    return { ok: false, error: `The vault could not be scanned: ${message(e)}` };
  }

  // What each store could not parse, in one list for the report's own totals.
  {
    const seen = new Set(sink.unparseable);
    for (const scan of scans) {
      for (const entry of scan.unparseable) {
        if (seen.has(entry)) continue;
        seen.add(entry);
        sink.unparseable.push(entry);
      }
    }
  }

  // A hash the store already claims but cannot produce: the file in hand may be
  // the last copy, so nothing is written and the operator is told which two.
  for (const scan of scans) {
    for (const item of scan.pending) {
      const conflict = conflicts.get(item.sha256);
      if (!conflict) continue;
      if (conflict.kind !== item.kind) continue;
      sink.refusals.push({
        item: item.relPath,
        reason:
          `it holds the same bytes as the "${conflict.name}" asset (${conflict.id}), whose ` +
          "file is missing from the store — merging would point a record at nothing",
      });
    }
  }

  const duplicates: ConsolidationReport["duplicates"] = [];
  {
    const byHash = new Map<string, string[]>();
    for (const scan of scans) {
      for (const item of scan.pending) {
        const list = byHash.get(item.sha256) ?? [];
        list.push(item.relPath);
        byHash.set(item.sha256, list);
      }
    }
    const listed = await listAssets(rootPath);
    const existing = new Map<string, number>();
    if (listed.ok) {
      for (const asset of listed.value) {
        if (asset.sha256) existing.set(asset.sha256, (existing.get(asset.sha256) ?? 0) + 1);
      }
    }
    for (const [sha256, sources] of byHash) {
      if (sources.length > 1 || existing.has(sha256)) duplicates.push({ sha256, sources });
    }
  }

  const blocked = sink.refusals.length > 0;
  const stores: ConsolidationStoreReport[] = [];
  const known = new Map<string, Asset>();
  {
    const listed = await listAssets(rootPath);
    if (listed.ok) {
      for (const asset of listed.value) {
        if (asset.sha256) known.set(`${asset.sha256}:${asset.kind}`, asset);
      }
    }
  }

  if (!dryRun && blocked) {
    const first = sink.refusals[0]!;
    return {
      ok: false,
      error: `The consolidation refused to start: ${first.item} — ${first.reason}. Nothing was moved.`,
    };
  }

  for (const scan of scans) {
    const storeState = journal.stores[scan.store];
    const base: ConsolidationStoreReport = {
      store: scan.store,
      label: STORE_LABELS[scan.store],
      state: "done",
      files: scan.pending.length,
      bytes: scan.pending.reduce((sum, item) => sum + item.bytes, 0),
      moved: 0,
      deduped: 0,
      resumed: 0,
      referencesRewritten: 0,
      warnings: scan.warnings,
      unparseable: scan.unparseable,
      missing: scan.missing,
    };
    // A store can have nothing left to scan and still have work: a kill between
    // the byte move and the index write leaves an intent whose source is gone.
    // Skipping it here is how a file is silently lost, so an unfinished intent
    // keeps the store alive.
    const unfinished = journal.items.some(
      (entry) => entry.store === scan.store && entry.state === "intent",
    );
    if (scan.pending.length === 0 && !unfinished && storeState !== "done") {
      base.state = "empty";
      stores.push(base);
      continue;
    }
    if (storeState === "done" && !dryRun) {
      // Drain already recorded: only the reference rewrite is re-offered, so a
      // run interrupted between a store's last move and its rewrite finishes.
      base.state = "already-done";
    }

    if (dryRun) {
      stores.push(base);
      continue;
    }

    let run: { outcome: StoreOutcome; refs: Map<string, string> };
    try {
      run = await runStore(rootPath, scan, journal, known);
    } catch (e) {
      return {
        ok: false,
        error: `The consolidation stopped while moving ${scan.store}: ${message(e)}. ` +
          "It resumes where it stopped; nothing already moved is copied again.",
      };
    }
    base.moved = run.outcome.moved;
    base.deduped = run.outcome.deduped;
    base.resumed = run.outcome.resumed;
    base.warnings.push(...run.outcome.warnings);

    try {
      if (scan.store === "images") {
        await rewriteImagesBoard(rootPath, scan, run.refs, run.outcome);
      } else if (scan.store === "database-files") {
        await rewriteDatabaseCells(rootPath, scan, run.refs, run.outcome);
      } else if (scan.store === "doctrine-media") {
        await rewriteDoctrineMedia(rootPath, scan, run.refs, run.outcome);
      } else if (scan.store === "signal-captures") {
        await rewriteSignalRecords(rootPath, scan, run.refs, run.outcome);
      }
    } catch (e) {
      return {
        ok: false,
        error: `The consolidation moved ${STORE_LABELS[scan.store]} but could not rewrite its ` +
          `references: ${message(e)}. Run it again to finish.`,
      };
    }
    base.referencesRewritten = run.outcome.referencesRewritten;
    journal.stores[scan.store] = "done";
    await writeJournal(rootPath, journal);
    stores.push(base);
  }

  // The chat's own references are rewritten once, after both chat stores have
  // moved, because one session line can name either of them.
  if (!dryRun) {
    const chatRefs = new Map<string, string>();
    for (const entry of journal.items) {
      if (entry.state !== "done") continue;
      if (entry.store !== "chat-attachments" && entry.store !== "chat-pictures") continue;
      const ref = entry.ref ?? entry.source;
      if (ref) chatRefs.set(ref, entry.assetId);
    }
    if (chatRefs.size > 0) {
      const outcome: StoreOutcome = {
        moved: 0,
        deduped: 0,
        resumed: 0,
        referencesRewritten: 0,
        warnings: [],
      };
      await rewriteChatReferences(rootPath, chatRefs, outcome);
      const target = stores.find(
        (entry) => entry.store === "chat-pictures" || entry.store === "chat-attachments",
      );
      if (target) {
        target.referencesRewritten += outcome.referencesRewritten;
        target.warnings.push(...outcome.warnings);
      }
    }
  }

  const verified = dryRun ? { checked: 0, verified: 0, failed: [] } : await verifyReferences(rootPath);
  const finishedAt = new Date().toISOString();

  const report: ConsolidationReport = {
    dryRun,
    blocked,
    startedAt,
    finishedAt,
    journalPath: paths.assetMigrationJournal,
    stores,
    totals: {
      files: stores.reduce((sum, store) => sum + store.files, 0),
      bytes: stores.reduce((sum, store) => sum + store.bytes, 0),
      moved: stores.reduce((sum, store) => sum + store.moved, 0),
      deduped: stores.reduce((sum, store) => sum + store.deduped, 0),
      resumed: stores.reduce((sum, store) => sum + store.resumed, 0),
      referencesRewritten: stores.reduce((sum, store) => sum + store.referencesRewritten, 0),
      warnings: stores.reduce((sum, store) => sum + store.warnings.length, 0),
      missing: stores.reduce((sum, store) => sum + store.missing.length, 0),
      unparseable: stores.reduce((sum, store) => sum + store.unparseable.length, 0),
    },
    duplicates,
    brokenReferences: sink.broken,
    refusals: sink.refusals,
    verified,
    warnings: sink.warnings,
    missing: sink.missing,
    unparseable: sink.unparseable,
  };

  if (!dryRun) {
    await appendLog(rootPath, {
      domainSlug: null,
      type: "library.consolidated",
      summary:
        `Library consolidation: ${report.totals.moved} file(s) moved, ` +
        `${report.totals.deduped} merged, ${report.totals.referencesRewritten} reference(s) rewritten`,
      payload: {
        moved: report.totals.moved,
        deduped: report.totals.deduped,
        resumed: report.totals.resumed,
        referencesRewritten: report.totals.referencesRewritten,
        verified: report.verified,
      },
      actor: { type: "user" },
    }).catch(() => undefined);
  }

  return { ok: true, value: report };
}

/**
 * File the Decision that asks the operator to run the consolidation.
 *
 * The preview is the proposal: the operator sees the counts the dry run
 * measured, and approving the Decision is what runs the real one. Nothing here
 * writes to the vault's files, which is the whole point — the migration must
 * never run on its own, and a button that migrated on press would be exactly
 * that with a label.
 */
export async function proposeLibraryConsolidation(
  rootPath: string,
  actor: Actor,
): Promise<Result<{ decisionId: string; report: ConsolidationReport }>> {
  const preview = await consolidateLibrary(rootPath, { dryRun: true });
  if (!preview.ok) return preview;
  const report = preview.value;
  if (report.blocked) {
    const first = report.refusals[0]!;
    return {
      ok: false,
      error: `The consolidation cannot run: ${first.item} — ${first.reason}`,
    };
  }
  if (report.totals.files === 0) {
    return { ok: false, error: "There is nothing left to consolidate; every file is already an asset." };
  }
  const { createDecision, listDecisions } = await import("./decisions.ts");
  const existingDecisions = await listDecisions(rootPath);
  if (existingDecisions.ok) {
    const pending = existingDecisions.value.find(
      (d) => d.status === "pending" && d.target.type === "library-consolidation",
    );
    if (pending) {
      return { ok: true, value: { decisionId: pending.id, report } };
    }
  }
  const lines = [
    `Move ${report.totals.files} file(s) (${Math.round(report.totals.bytes / 1024)} KB) into the Library.`,
    "",
    ...report.stores
      .filter((store) => store.files > 0)
      .map((store) => `- ${store.label}: ${store.files} file(s), ${store.bytes} bytes`),
  ];
  if (report.duplicates.length > 0) {
    lines.push("", `${report.duplicates.length} duplicate set(s) will merge into one asset each.`);
  }
  if (report.missing.length > 0) {
    lines.push("", `${report.missing.length} reference(s) name a file that is already gone.`);
  }
  const filed = await createDecision(rootPath, {
    target: { type: "library-consolidation" },
    proposedTitle: `Consolidate ${report.totals.files} file(s) into the Library`,
    proposedBodyMarkdown: lines.join("\n"),
    actor,
  });
  if (!filed.ok) return filed;
  return { ok: true, value: { decisionId: filed.value.id, report } };
}
