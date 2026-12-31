/**
 * The vault's one asset store.
 *
 * Every file the operator keeps — a photograph, a PDF, a document, a video, a
 * recording, a link — is an ASSET. The bytes are files under
 * `assets/files/<uuid>/<name>`; one JSON index (`assets/index.json`) names them
 * with their display name, kind, size, hash, caption, areas and tags. A `link`
 * carries a URL instead of bytes.
 *
 * WHY FILES AND AN INDEX, NOT A DATABASE:
 *
 * The vault is a folder the operator syncs, copies and commits. A picture the
 * operator uploaded must still be openable without this app, so the bytes stay
 * where they landed and the index is a cache beside them — the same rule the
 * Images library kept. An index row whose file has gone is STILL LISTED and
 * returned, so the page can draw it as missing instead of it vanishing from the
 * operator's library with no explanation.
 *
 * WHY THE BYTES DECIDE THE KIND:
 *
 * The name and the declared mime are both strings an operator (or an agent)
 * controls. So a leading-bytes sniff decides the kind wherever a signature
 * exists, an extension decides only the formats that have none, and active
 * content — HTML, SVG, script, executables — is refused by BOTH the sniffed
 * bytes and the extension the file keeps, because a stored `.html` inside a
 * shared vault is a thing that runs somewhere later.
 *
 * The caption, areas and tags are the operator's words about the asset, so they
 * are bounded and normalized rather than trusted: a tag is lowercased and
 * short, an area is checked against the live domains, and nothing here is ever
 * used as a path.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { liveAreaSlugs, openLiveDomain } from "./area-fence.ts";
import { atomicWriteBytes, atomicWriteFile } from "./atomic-write.ts";
import { fileLockKey, withFileLock } from "./file-lock.ts";
import { activeContentRefusal, isActiveContentName } from "./file-policy.ts";
import {
  assertNoSymlinkLeaf,
  assertPhysicalContainment,
  unsafeAdminDomainPaths,
  vaultPaths,
} from "./paths.ts";
import { BASE_AREA_SLUG, DOCUMENT_KINDS, IMAGE_MIME_EXT, type ImageMimeType } from "./types.ts";
import type {
  Asset,
  AssetFilter,
  AssetKind,
  AssetSaveInput,
  AssetSource,
  AssetUpdatePatch,
  Result,
  VisionBoard,
  VisionBoardBlock,
  VisionBoardLayout,
} from "./types.ts";

/** The unified ceiling, matching the database file door's 25 MB. */
export const ASSET_MAX_BYTES = 25 * 1024 * 1024;
/** A display name is a label, not a path and not a paragraph. */
export const ASSET_NAME_MAX = 200;
export const ASSET_CAPTION_MAX = 2000;
export const ASSET_TAG_MAX = 32;
export const ASSET_TAGS_MAX = 50;
/** The stored file's own segment, bounded by the vault's segment rule. */
const ASSET_FILE_NAME_MAX = 100;

/** The ids this module mints and the ids it will accept back. */
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A stored asset path: ours only, one directory per asset. */
const ASSET_REL_PATH =
  /^assets\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([^/\\]+)$/i;
/** The reference another record stores when it points at an asset. */
export const ASSET_REF_PREFIX = "asset:";
const ASSET_REF = /^asset:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Mimes the store refuses whatever the bytes are.
 *
 * This is the list the database file door and the composer's attachment store
 * keep, because the reason is the same: these formats execute or render
 * themselves. The byte sniff below catches the ones that announce themselves;
 * this list catches a caller that DECLARED one.
 */
export const ASSET_FORBIDDEN_MIMES: ReadonlySet<string> = new Set([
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

/** Extensions a document-kind asset may keep. Everything else is `other`. */
const DOCUMENT_EXTENSIONS: Readonly<Record<string, string>> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  yaml: "application/yaml",
  yml: "application/yaml",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
  rtf: "application/rtf",
  epub: "application/epub+zip",
};

/** The sniffed identity of some bytes: what it is, and what to call the file. */
export type SniffedAsset = {
  mime: string;
  kind: AssetKind;
  ext: string;
};

type IndexFile = { version: 1; assets: Asset[] };
type BoardFile = {
  version: 1;
  blocks: VisionBoardBlock[];
  layout?: VisionBoardLayout;
  updatedAt: string;
};

const BOARD_MAX_BLOCKS = 1000;
const BOARD_TEXT_MAX = 20_000;
const BOARD_HEADING_MAX = 500;
const BOARD_ITEMS_MAX = 200;
const BOARD_ITEM_MAX = 2000;
const BOARD_IMAGE_CAPTION_MAX = 2000;
const BOARD_MAX_BYTES = 2 * 1024 * 1024;
const BLOCK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const BLOCK_KINDS = ["text", "heading", "bullets", "image"] as const;

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isMissing(e: unknown): boolean {
  return (e as NodeJS.ErrnoException).code === "ENOENT";
}

function starts(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, i) => bytes[offset + i] === byte);
}

function startsWithText(bytes: Uint8Array, text: string): boolean {
  const head = Buffer.from(bytes.subarray(0, text.length + 8)).toString("latin1");
  return head.trimStart().toLowerCase().startsWith(text);
}

function containsText(bytes: Uint8Array, text: string, window = 1024): boolean {
  const head = Buffer.from(bytes.subarray(0, window)).toString("latin1").toLowerCase();
  return head.includes(text);
}

/**
 * Active content, read from the bytes.
 *
 * A file the operator renames to `.png` is still what it is, so the payloads
 * that execute or render themselves are named here by their own signature.
 * This runs BEFORE the kind sniff: an HTML document that happens to start with
 * whitespace is refused rather than stored as `other`.
 */
export function sniffActiveContent(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return null;
  if (starts(bytes, [0x7f, 0x45, 0x4c, 0x46])) return "elf";
  if (starts(bytes, [0x4d, 0x5a])) return "pe";
  if (
    starts(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    starts(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    starts(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    starts(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    starts(bytes, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return "macho";
  }
  if (startsWithText(bytes, "#!")) return "shebang";
  if (startsWithText(bytes, "<!doctype html") || startsWithText(bytes, "<html")) return "html";
  if (containsText(bytes, "<svg") && (startsWithText(bytes, "<?xml") || startsWithText(bytes, "<svg"))) {
    return "svg";
  }
  if (containsText(bytes, "<script") && startsWithText(bytes, "<?xml")) return "xml-script";
  return null;
}

/**
 * The kind and mime, read from the bytes.
 *
 * Images, PDF, video and audio each carry a cheap signature. Everything else
 * answers null and is classified by its extension in `classifyByExtension`,
 * because a `.md` or a `.docx` has no leading bytes worth trusting.
 */
export function sniffAssetMime(bytes: Uint8Array): SniffedAsset | null {
  const image = sniffImageKind(bytes);
  if (image) return image;

  if (bytes.length >= 5 && startsWithText(bytes, "%pdf-")) {
    return { mime: "application/pdf", kind: "pdf", ext: "pdf" };
  }

  if (bytes.length >= 12 && starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x41, 0x56, 0x45], 8)) {
    return { mime: "audio/wav", kind: "audio", ext: "wav" };
  }
  if (bytes.length >= 4 && starts(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    return { mime: "audio/ogg", kind: "audio", ext: "ogg" };
  }
  if (bytes.length >= 3 && starts(bytes, [0x49, 0x44, 0x33])) {
    return { mime: "audio/mpeg", kind: "audio", ext: "mp3" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0 && bytes.length >= 3) {
    // An MPEG frame header (`0xFF Ex/Fx`), which is what an `.mp3` starts with
    // when it carries no ID3 tag.
    return { mime: "audio/mpeg", kind: "audio", ext: "mp3" };
  }
  if (bytes.length >= 4 && starts(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    // EBML — WebM and Matroska share the container.
    return { mime: "video/webm", kind: "video", ext: "webm" };
  }
  if (bytes.length >= 12 && starts(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = Buffer.from(bytes.subarray(8, 12)).toString("latin1").toLowerCase();
    if (brand.startsWith("qt")) {
      return { mime: "video/quicktime", kind: "video", ext: "mov" };
    }
    if (brand.startsWith("m4a") || brand.startsWith("m4b")) {
      return { mime: "audio/mp4", kind: "audio", ext: "m4a" };
    }
    return { mime: "video/mp4", kind: "video", ext: "mp4" };
  }
  return null;
}

/** The image formats the store sniffs, which are the four the page can draw. */
function sniffImageKind(bytes: Uint8Array): SniffedAsset | null {
  const mime = sniffImageMimeBytes(bytes);
  if (!mime) return null;
  return { mime, kind: "image", ext: IMAGE_MIME_EXT[mime] };
}

/**
 * The four image signatures, shared with every door that needs to know whether
 * bytes are a picture without trusting the name.
 */
function sniffImageMimeBytes(bytes: Uint8Array): ImageMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (starts(bytes, png)) return "image/png";
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    starts(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  return null;
}

/** The extension of a name, lowercased, or "" when it has none. */
function extensionOf(name: string): string {
  const base = String(name ?? "")
    .trim()
    .replace(/[. ]+$/, "");
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/**
 * The kind of a format that has no cheap signature, decided by its extension.
 *
 * Only the formats a person actually keeps are documents; everything else is
 * `other` — a safe bucket that is stored, listed and downloadable, and never
 * drawn as a picture it is not.
 */
export function classifyByExtension(name: string): SniffedAsset {
  const ext = extensionOf(name);
  const documentMime = ext ? DOCUMENT_EXTENSIONS[ext] : undefined;
  if (documentMime) return { mime: documentMime, kind: "document", ext };
  return { mime: "application/octet-stream", kind: "other", ext: ext || "bin" };
}

/**
 * A label a page may show: one path segment's worth, no control characters.
 * The display name never becomes a path — the stored file has its own reduced
 * name — so the only bound here is what a card can draw.
 */
export function assetDisplayName(raw: unknown, fallback = "File"): string {
  const source = typeof raw === "string" ? raw : "";
  const base = source.split(/[/\\]/).pop() ?? "";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, ASSET_NAME_MAX)
    .trim();
  return cleaned || fallback;
}

/**
 * The stored file's own name: the display name reduced to one safe segment.
 *
 * Separators and reserved characters become `_`, `..` collapses, a leading dot
 * and a trailing dot/space are stripped (Windows ignores them, so a name can
 * reappear as something else), and the whole thing is bounded so the vault's
 * 128-character segment rule can never be tripped by an operator's file name.
 */
export function assetFileName(raw: unknown): string {
  const base = path.basename(String(raw ?? "").trim());
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/\.\.+/g, "_")
    .replace(/^[. ]+/, "")
    .replace(/[. ]+$/, "")
    .slice(0, ASSET_FILE_NAME_MAX)
    .replace(/[. ]+$/, "");
  return cleaned || "file";
}

function captionOf(raw: unknown): string {
  return typeof raw === "string" ? raw.slice(0, ASSET_CAPTION_MAX) : "";
}

/** A tag is a short lowercase label; duplicates and empties are dropped. */
export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const tag = entry.trim().toLowerCase().slice(0, ASSET_TAG_MAX).trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= ASSET_TAGS_MAX) break;
  }
  return out;
}

function normalizeProjects(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const id = entry.trim().slice(0, 128);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeAreas(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const slug = entry.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

/** An absolute `http:`/`https:` URL, normalized, or null. */
export function normalizeAssetUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.toString();
}

function sha256Of(bytes: Uint8Array): string {
  return createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

/** `asset:<uuid>` for a record that points at an asset. */
export function assetRef(id: string): string {
  return `${ASSET_REF_PREFIX}${id}`;
}

/** The asset id inside an `asset:<uuid>` reference, or null. */
export function parseAssetRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = ASSET_REF.exec(value.trim());
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * One library mutation at a time.
 *
 * Save, update and delete are read-modify-write over one JSON file, and the
 * doors above them (a composer drop, an agent tool, a database cell) can be in
 * flight together. Without this the later write would silently drop the
 * earlier one. The shared keyed file lock holds the read and the write
 * together.
 */
function withAssetLibraryLock<T>(rootPath: string, work: () => Promise<T>): Promise<T> {
  return withFileLock(`${fileLockKey(rootPath)}\u0000assets-index`, work);
}

/**
 * One vision-board write at a time, per board file.
 *
 * The board is a whole-document replace, and the page autosaves on a timer,
 * on Ctrl/Cmd+S and on unmount. Two saves in flight together race: the older
 * one can land after the newer and silently revert the last edits. Serialising
 * keeps them in call order so the newest document is the one on disk. Keyed by
 * the resolved board path so each area's own board writes independently.
 */
function withAssetBoardLock<T>(
  rootPath: string,
  boardPath: string,
  work: () => Promise<T>,
): Promise<T> {
  return withFileLock(
    `${fileLockKey(rootPath)}\u0000vision-board\u0000${path.resolve(boardPath)}`,
    work,
  );
}

/** Optional policy for one save; omitted by the operator's own doors. */
export type AssetSaveOptions = {
  /**
   * Restrict de-duplication to assets whose areas intersect this list. A
   * connected agent's save must not fold into an asset filed outside its
   * assignment, which would both leak that record and adopt it into the
   * agent's area. Matching bytes under another area become a separate record.
   */
  dedupeWithin?: readonly string[];
};

/** Read the index. A missing file is an empty store, not an error. */
async function readIndex(rootPath: string): Promise<Result<IndexFile>> {
  const paths = vaultPaths(rootPath);
  let raw: string;
  try {
    await assertPhysicalContainment(rootPath, paths.assetsIndexJson, "read");
    await assertNoSymlinkLeaf(paths.assetsIndexJson);
    raw = await fs.readFile(paths.assetsIndexJson, "utf8");
  } catch (e) {
    if (isMissing(e)) return { ok: true, value: { version: 1, assets: [] } };
    return { ok: false, error: `Could not read the asset index: ${message(e)}` };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as IndexFile).assets)) {
      return { ok: false, error: "The asset index is malformed" };
    }
    const assets: Asset[] = [];
    for (const entry of (parsed as IndexFile).assets) {
      const asset = normalizeStoredAsset(entry);
      if (!asset) return { ok: false, error: "The asset index is malformed" };
      assets.push(asset);
    }
    return { ok: true, value: { version: 1, assets } };
  } catch (e) {
    return { ok: false, error: `Could not read the asset index: ${message(e)}` };
  }
}

/** An index entry as the page expects it, or null when it is not ours. */
function normalizeStoredAsset(raw: unknown): Asset | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.id !== "string" || !ASSET_ID.test(entry.id)) return null;
  if (!(typeof entry.kind === "string" && isAssetKind(entry.kind))) return null;
  const kind = entry.kind;
  let relPath: string | null = null;
  if (kind !== "link") {
    if (typeof entry.relPath !== "string" || !ASSET_REL_PATH.test(entry.relPath)) return null;
    relPath = entry.relPath;
  }
  const url = kind === "link" ? normalizeAssetUrl(entry.url) : null;
  if (kind === "link" && !url) return null;
  const source = normalizeSource(entry.source);
  return {
    id: entry.id.toLowerCase(),
    relPath,
    name: assetDisplayName(entry.name),
    mime: typeof entry.mime === "string" && entry.mime ? entry.mime : "application/octet-stream",
    kind,
    bytes: typeof entry.bytes === "number" && entry.bytes >= 0 ? entry.bytes : 0,
    sha256: typeof entry.sha256 === "string" && entry.sha256 ? entry.sha256 : null,
    width: canvasEdge(entry.width),
    height: canvasEdge(entry.height),
    caption: captionOf(entry.caption),
    url,
    areaSlugs: normalizeAreas(entry.areaSlugs),
    projectIds: normalizeProjects(entry.projectIds),
    tags: normalizeTags(entry.tags),
    source,
    createdAt:
      typeof entry.createdAt === "string" && entry.createdAt
        ? entry.createdAt
        : new Date(0).toISOString(),
  };
}

function isAssetKind(value: string): value is AssetKind {
  return ["image", "pdf", "document", "video", "audio", "link", "other"].includes(value);
}

function normalizeSource(raw: unknown): AssetSource {
  const entry = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kinds = ["upload", "database", "signal", "chat", "agent", "migration"] as const;
  const kind = typeof entry.kind === "string" && (kinds as readonly string[]).includes(entry.kind)
    ? (entry.kind as (typeof kinds)[number])
    : "upload";
  const source: AssetSource = { kind };
  if (typeof entry.refId === "string" && entry.refId) source.refId = entry.refId.slice(0, 200);
  return source;
}

/** A finite positive integer canvas edge, or null when the caller did not say. */
function canvasEdge(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 100_000) {
    return null;
  }
  return raw;
}

async function writeIndex(rootPath: string, assets: Asset[]): Promise<void> {
  const paths = vaultPaths(rootPath);
  await assertPhysicalContainment(rootPath, paths.assetsIndexJson, "write");
  const body: IndexFile = { version: 1, assets };
  await atomicWriteFile(paths.assetsIndexJson, `${JSON.stringify(body, null, 2)}\n`);
}

/**
 * Which areas this vault can show right now: unlocked and not archived.
 *
 * A locked or archived area is invisible to every read, so an asset filed only
 * under one is not listed, not returned by id and its bytes are not served. A
 * record that also sits in a live area is shown with only its live areas.
 */
async function liveAreasFor(
  rootPath: string,
  assets: ReadonlyArray<{ areaSlugs: readonly string[] }>,
): Promise<Set<string>> {
  const slugs = new Set<string>();
  for (const asset of assets) for (const slug of asset.areaSlugs) slugs.add(slug);
  const live = new Set<string>();
  if (slugs.size === 0) return live;
  const liveSlugs = await liveAreaSlugs(rootPath);
  for (const slug of slugs) {
    if (liveSlugs.has(slug)) live.add(slug);
  }
  return live;
}

/** The asset with non-live areas dropped, or null when none is visible. */
function visibleAsset(asset: Asset, live: ReadonlySet<string>): Asset | null {
  if (asset.areaSlugs.length === 0) return asset;
  const areaSlugs = asset.areaSlugs.filter((slug) => live.has(slug));
  if (areaSlugs.length === 0) return null;
  return areaSlugs.length === asset.areaSlugs.length ? asset : { ...asset, areaSlugs };
}

/**
 * The refused areas in a requested list: a slug that is not a live area is a
 * typo or a stale thought, and storing it would make the asset invisible to
 * every lens. The caller is told which one, rather than having it dropped.
 */
async function checkAreas(rootPath: string, slugs: string[]): Promise<Result<true>> {
  if (slugs.length === 0) return { ok: true, value: true };
  const liveSlugs = await liveAreaSlugs(rootPath);
  for (const slug of slugs) {
    if (!liveSlugs.has(slug)) {
      return { ok: false, error: `Unknown area: ${slug}` };
    }
  }
  return { ok: true, value: true };
}

/** Every visible asset in the store, in save order, optionally filtered. */
export async function listAssets(
  rootPath: string,
  filter: AssetFilter = {},
): Promise<Result<Asset[]>> {
  const index = await readIndex(rootPath);
  if (!index.ok) return index;
  const live = await liveAreasFor(rootPath, index.value.assets);
  const visible: Asset[] = [];
  for (const entry of index.value.assets) {
    const shown = visibleAsset(entry, live);
    if (shown) visible.push(shown);
  }
  let assets = visible;
  if (filter.kind) assets = assets.filter((asset) => asset.kind === filter.kind);
  if (filter.areaSlug) {
    const slug = filter.areaSlug;
    assets = assets.filter((asset) => asset.areaSlugs.includes(slug));
  }
  if (filter.tag) {
    const tag = filter.tag.trim().toLowerCase();
    assets = assets.filter((asset) => asset.tags.includes(tag));
  }
  if (filter.limit !== undefined && Number.isInteger(filter.limit) && filter.limit > 0) {
    assets = assets.slice(0, filter.limit);
  }
  return { ok: true, value: assets };
}

/** One visible asset by id. Still returned when its bytes have gone. */
export async function getAsset(rootPath: string, id: string): Promise<Result<Asset>> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) {
    return { ok: false, error: "Invalid asset id" };
  }
  const index = await readIndex(rootPath);
  if (!index.ok) return index;
  const asset = index.value.assets.find((entry) => entry.id === id.toLowerCase());
  if (!asset) return { ok: false, error: "Asset not found" };
  const shown = visibleAsset(asset, await liveAreasFor(rootPath, [asset]));
  return shown ? { ok: true, value: shown } : { ok: false, error: "Asset not found" };
}

/**
 * Whether a vault path may be read by a path-based door right now.
 *
 * Most vault reads go through a record layer that asks the area fence first.
 * Two picture doors take a raw path instead — the chat bubble's
 * `chat:imageRead` and the companion's `store_background_picture` — and a path
 * alone must not become a way to read a locked area's files:
 *
 *  - `domains/<slug>/...` is readable only while that area is live (unlocked
 *    and not archived), the same rule every other locked-area read keeps;
 *  - `assets/files/<uuid>/...` is readable only when its index row is a visible
 *    asset, so an asset filed under a locked area stays hidden by its path too;
 *  - anything else in the vault (attachments, legacy folders) is not
 *    area-scoped.
 *
 * A path outside the vault root answers false rather than trusting the caller
 * to have checked containment.
 */
export async function isVaultPathVisible(
  rootPath: string,
  candidate: string,
): Promise<boolean> {
  if (typeof candidate !== "string" || candidate.trim() === "") return false;
  let root = path.resolve(rootPath);
  try {
    // `assertPhysicalContainment` answers with real paths; compare the vault
    // the same way so a symlinked root (macOS /var, a linked folder) still
    // matches its own files.
    root = await fs.realpath(root);
  } catch {
    // Root not on disk yet: the lexical check below still answers.
  }
  const abs = path.isAbsolute(candidate)
    ? path.resolve(candidate)
    : path.resolve(root, candidate);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]+/).filter((part) => part.length > 0);
  if (parts.length === 0) return false;
  if (parts[0] === "domains") {
    const slug = parts[1];
    if (!slug) return false;
    return (await liveAreaSlugs(root)).has(slug);
  }
  if (parts[0] === "assets" && parts[1] === "files" && parts[2]) {
    return (await getAsset(root, parts[2])).ok;
  }
  return true;
}

/** Whether an id names a visible asset in the index. Used by the `file` cell validator. */
export async function assetExists(rootPath: string, id: string): Promise<boolean> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) return false;
  const index = await readIndex(rootPath);
  if (!index.ok) return false;
  const asset = index.value.assets.find((entry) => entry.id === id.toLowerCase());
  if (!asset) return false;
  return visibleAsset(asset, await liveAreasFor(rootPath, [asset])) !== null;
}

/**
 * Whether an id names a visible asset TAGGED with this area.
 *
 * A database `file` cell (a receipt on a transaction, a picture in a table)
 * belongs to the table's area, so its asset must carry that area too. The
 * existence-only check let a one-area connected agent write another area's
 * `asset:<uuid>` into its own table and have the thumbnail door serve it.
 */
export async function assetExistsInArea(
  rootPath: string,
  id: string,
  areaSlug: string,
): Promise<boolean> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) return false;
  if (typeof areaSlug !== "string" || !areaSlug.trim()) return false;
  const index = await readIndex(rootPath);
  if (!index.ok) return false;
  const asset = index.value.assets.find((entry) => entry.id === id.toLowerCase());
  if (!asset) return false;
  if (!asset.areaSlugs.includes(areaSlug)) return false;
  return visibleAsset(asset, await liveAreasFor(rootPath, [asset])) !== null;
}

/**
 * Store one asset: bytes, or a link.
 *
 * The bytes are written BEFORE the index, so a crash between the two leaves an
 * orphan file rather than an index row that points at nothing. A refused save
 * leaves the store exactly as it was, and a save whose `sha256` already exists
 * (with its bytes still on disk) returns that asset and merges the new
 * areas/tags/projects into it instead of duplicating the bytes.
 */
export async function saveAsset(
  rootPath: string,
  input: AssetSaveInput,
  options: AssetSaveOptions = {},
): Promise<Result<Asset>> {
  const requestedAreas = normalizeAreas(input.areaSlugs);
  // A connected agent de-duplicates only within the areas it holds; the
  // operator's own save (no options) still folds every identical file together.
  const inScope = (asset: Asset): boolean =>
    options.dedupeWithin === undefined
      ? true
      : asset.areaSlugs.some((slug) => options.dedupeWithin!.includes(slug));

  // ── a link ────────────────────────────────────────────────────────────────
  if (input.url !== undefined && input.bytes === undefined) {
    const url = normalizeAssetUrl(input.url);
    if (!url) return { ok: false, error: "Links must be an absolute http or https URL." };
    return withAssetLibraryLock(rootPath, async () => {
      try {
        const index = await readIndex(rootPath);
        if (!index.ok) return index;
        const areas = await checkAreas(rootPath, requestedAreas);
        if (!areas.ok) return areas;
        const live = await liveAreasFor(rootPath, [
          ...index.value.assets,
          { areaSlugs: requestedAreas },
        ]);
        const duplicate = index.value.assets.find(
          (asset) =>
            asset.kind === "link" &&
            asset.url === url &&
            inScope(asset) &&
            visibleAsset(asset, live) !== null,
        );
        if (duplicate) {
          const merged = mergeAsset(duplicate, input);
          await writeIndex(rootPath, replaceAsset(index.value.assets, merged));
          return { ok: true, value: visibleAsset(merged, live) ?? merged };
        }
        const asset: Asset = {
          id: randomUUID(),
          relPath: null,
          name: assetDisplayName(input.name || url, "Link"),
          mime: "text/uri-list",
          kind: "link",
          bytes: 0,
          sha256: null,
          width: null,
          height: null,
          caption: captionOf(input.caption),
          url,
          areaSlugs: normalizeAreas(input.areaSlugs),
          projectIds: normalizeProjects(input.projectIds),
          tags: normalizeTags(input.tags),
          source: input.source ?? { kind: "upload" },
          createdAt: new Date().toISOString(),
        };
        await writeIndex(rootPath, [...index.value.assets, asset]);
        return { ok: true, value: asset };
      } catch (e) {
        return { ok: false, error: `Could not save that link: ${message(e)}` };
      }
    });
  }

  // ── bytes ─────────────────────────────────────────────────────────────────
  const bytes = input.bytes;
  if (!(bytes instanceof Uint8Array)) {
    return { ok: false, error: "Invalid asset bytes" };
  }
  if (bytes.byteLength === 0) return { ok: false, error: "That file is empty." };
  if (bytes.byteLength > ASSET_MAX_BYTES) {
    return {
      ok: false,
      error: `That file is larger than ${Math.round(ASSET_MAX_BYTES / (1024 * 1024))} MB.`,
    };
  }

  const declared = typeof input.mime === "string" ? input.mime.trim().toLowerCase() : "";
  if (declared && ASSET_FORBIDDEN_MIMES.has(declared.split(";")[0]!.trim())) {
    return { ok: false, error: `Files of type ${declared} are not stored in the vault.` };
  }

  // The bytes decide wherever a signature exists; the extension decides only
  // the formats that have none. Active content is refused by both.
  const active = sniffActiveContent(bytes);
  if (active) return { ok: false, error: `Files of type .${active} are not stored in the vault.` };

  const displayName = assetDisplayName(input.name);
  if (isActiveContentName(displayName)) {
    return { ok: false, error: activeContentRefusal(displayName) };
  }

  const sniffed = sniffAssetMime(bytes);
  const fallback = classifyByExtension(displayName);
  const kind = sniffed?.kind ?? fallback.kind;
  const mime = sniffed?.mime ?? fallback.mime;
  const ext = sniffed?.ext ?? fallback.ext;
  const fileName = ensureExtension(assetFileName(displayName), ext);
  if (isActiveContentName(fileName)) {
    return { ok: false, error: activeContentRefusal(fileName) };
  }
  const id = randomUUID();
  const relPath = `assets/files/${id}/${fileName}`;
  const sha256 = sha256Of(bytes);

  return withAssetLibraryLock(rootPath, async () => {
    try {
      const index = await readIndex(rootPath);
      if (!index.ok) return index;

      const areas = await checkAreas(rootPath, requestedAreas);
      if (!areas.ok) return areas;

      const live = await liveAreasFor(rootPath, [
        ...index.value.assets,
        { areaSlugs: requestedAreas },
      ]);

      // De-duplicate first: a re-upload of the same bytes is the same asset,
      // and the caller's new areas/tags are merged into it rather than lost.
      // Only an asset the caller can see and is in scope for may be folded
      // into: a hidden locked-area record or another assignment's file is
      // never merged (or revealed) by a save.
      const duplicate = index.value.assets.find(
        (asset) =>
          asset.sha256 === sha256 &&
          asset.relPath !== null &&
          asset.kind === kind &&
          inScope(asset) &&
          visibleAsset(asset, live) !== null,
      );
      if (duplicate && (await bytesExist(rootPath, duplicate))) {
        const merged = mergeAsset(duplicate, input);
        await writeIndex(rootPath, replaceAsset(index.value.assets, merged));
        return { ok: true, value: visibleAsset(merged, live) ?? merged };
      }

      const asset: Asset = {
        id,
        relPath,
        name: displayName,
        mime,
        kind,
        bytes: bytes.byteLength,
        sha256,
        width: canvasEdge(input.width),
        height: canvasEdge(input.height),
        caption: captionOf(input.caption),
        url: null,
        areaSlugs: normalizeAreas(input.areaSlugs),
        projectIds: normalizeProjects(input.projectIds),
        tags: normalizeTags(input.tags),
        source: input.source ?? { kind: "upload" },
        createdAt: new Date().toISOString(),
      };

      const paths = vaultPaths(rootPath);
      const filePath = paths.assetFile(id, fileName);
      await assertPhysicalContainment(rootPath, filePath, "write");
      await assertNoSymlinkLeaf(path.dirname(filePath));
      await atomicWriteBytes(filePath, bytes);
      try {
        await writeIndex(rootPath, [...index.value.assets, asset]);
      } catch (e) {
        await fs.rm(path.dirname(filePath), { recursive: true, force: true }).catch(() => undefined);
        throw e;
      }
      return { ok: true, value: asset };
    } catch (e) {
      return { ok: false, error: `Could not save that file: ${message(e)}` };
    }
  });
}

/**
 * Import a local file into the store.
 *
 * The read is bounded, the bytes are sniffed exactly as an upload is, and the
 * file's own name becomes the display name. This is the door an agent uses for
 * `create_asset({ sourcePath })`: it reads one regular file, never a directory,
 * a device or a fifo, and never more than the store's ceiling.
 */
export async function saveAssetFromPath(
  rootPath: string,
  sourcePath: string,
  input: Omit<AssetSaveInput, "bytes"> = {},
): Promise<Result<Asset>> {
  if (typeof sourcePath !== "string" || !sourcePath.trim()) {
    return { ok: false, error: "sourcePath is required" };
  }
  const resolved = path.resolve(sourcePath.trim());
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) return { ok: false, error: "sourcePath must name a regular file" };
    if (stat.size === 0) return { ok: false, error: "That file is empty." };
    if (stat.size > ASSET_MAX_BYTES) {
      return {
        ok: false,
        error: `That file is larger than ${Math.round(ASSET_MAX_BYTES / (1024 * 1024))} MB.`,
      };
    }
    const bytes = new Uint8Array(await fs.readFile(resolved));
    return saveAsset(rootPath, { ...input, bytes, name: input.name ?? path.basename(resolved) });
  } catch (e) {
    if (isMissing(e)) return { ok: false, error: `File not found: ${resolved}` };
    return { ok: false, error: `Could not read that file: ${message(e)}` };
  }
}

/** The store's hash, for a caller that must compare bytes before moving them. */
export function assetSha256(bytes: Uint8Array): string {
  return sha256Of(bytes);
}

/** One asset the consolidation has already moved into the store. */
export type AssetAdoption = {
  /** The id minted for it; its bytes must already sit at `assets/files/<id>/<fileName>`. */
  id: string;
  fileName: string;
  name: string;
  mime: string;
  kind: AssetKind;
  bytes: number;
  sha256: string;
  caption?: string;
  width?: number | null;
  height?: number | null;
  createdAt?: string;
  areaSlugs?: string[];
  projectIds?: string[];
  tags?: string[];
  source: AssetSource;
};

/**
 * Index one asset whose bytes are ALREADY in the store.
 *
 * This is `saveAsset` minus the byte write, and it exists for exactly one
 * caller: the consolidation, which MOVES the operator's legacy files rather
 * than copying them. A move cannot go through `saveAsset` (it would mint a
 * second id and copy the bytes), and doing the index write by hand in the
 * migration would mean a second copy of the dedupe rule, the area check and the
 * merge — three things that must not have two versions.
 *
 * A `sha256` that already exists in the store (with its bytes still on disk) is
 * the same file arriving by another route: the areas and tags it brings are
 * merged into the asset that is already there, and the caller is told so it can
 * drop the copy it moved. That is what makes two identical pictures in two
 * legacy stores cost one asset, not two.
 */
export async function adoptAsset(
  rootPath: string,
  input: AssetAdoption,
): Promise<Result<{ asset: Asset; deduped: boolean }>> {
  if (!ASSET_ID.test(input.id)) return { ok: false, error: "Invalid asset id" };
  const fileName = assetFileName(input.fileName);
  if (fileName !== input.fileName) return { ok: false, error: "Invalid asset file name" };
  if (!Number.isInteger(input.bytes) || input.bytes < 0) {
    return { ok: false, error: "Invalid asset size" };
  }
  return withAssetLibraryLock(rootPath, async () => {
    try {
      const index = await readIndex(rootPath);
      if (!index.ok) return index;
      const duplicate = index.value.assets.find(
        (asset) =>
          asset.sha256 === input.sha256 && asset.relPath !== null && asset.kind === input.kind,
      );
      if (duplicate && (await bytesExist(rootPath, duplicate))) {
        const merged = mergeAsset(duplicate, {
          bytes: new Uint8Array(),
          name: input.name,
          caption: input.caption,
          areaSlugs: input.areaSlugs,
          tags: input.tags,
          projectIds: input.projectIds,
        });
        await writeIndex(rootPath, replaceAsset(index.value.assets, merged));
        return { ok: true, value: { asset: merged, deduped: true } };
      }

      const areas = await checkAreas(rootPath, normalizeAreas(input.areaSlugs));
      if (!areas.ok) return areas;

      const relPath = `assets/files/${input.id}/${fileName}`;
      const paths = vaultPaths(rootPath);
      const filePath = paths.assetFile(input.id, fileName);
      await assertPhysicalContainment(rootPath, filePath, "read");
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) return { ok: false, error: "That asset's bytes are not a file" };

      const asset: Asset = {
        id: input.id.toLowerCase(),
        relPath,
        name: assetDisplayName(input.name),
        mime: input.mime,
        kind: input.kind,
        bytes: input.bytes,
        sha256: input.sha256,
        width: canvasEdge(input.width),
        height: canvasEdge(input.height),
        caption: captionOf(input.caption),
        url: null,
        areaSlugs: normalizeAreas(input.areaSlugs),
        projectIds: normalizeProjects(input.projectIds),
        tags: normalizeTags(input.tags),
        source: input.source,
        createdAt:
          typeof input.createdAt === "string" && input.createdAt
            ? input.createdAt
            : new Date().toISOString(),
      };
      await writeIndex(rootPath, [...index.value.assets, asset]);
      return { ok: true, value: { asset, deduped: false } };
    } catch (e) {
      return { ok: false, error: `Could not index that file: ${message(e)}` };
    }
  });
}

/** Whether an asset's bytes are still on disk, by id. Used by the post-verify. */
export async function assetBytesOnDisk(rootPath: string, id: string): Promise<boolean> {
  const found = await getAsset(rootPath, id);
  if (!found.ok) return false;
  return bytesExist(rootPath, found.value);
}

/** Whether the bytes an index row names are still on disk. */
async function bytesExist(rootPath: string, asset: Asset): Promise<boolean> {
  if (!asset.relPath) return true;
  const match = ASSET_REL_PATH.exec(asset.relPath);
  if (!match) return false;
  try {
    const filePath = vaultPaths(rootPath).assetFile(match[1]!, match[2]!);
    await assertPhysicalContainment(rootPath, filePath, "read");
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

/** Force the sniffed extension onto the stored name, so a card can tell the kind. */
export function ensureExtension(name: string, ext: string): string {
  if (!ext) return name;
  const current = extensionOf(name);
  if (current === ext) return name;
  const stem = current ? name.slice(0, name.length - current.length - 1) : name;
  const next = `${stem}.${ext}`;
  return next.length <= ASSET_FILE_NAME_MAX ? next : `${next.slice(0, ASSET_FILE_NAME_MAX - ext.length - 1)}.${ext}`;
}

function replaceAsset(assets: Asset[], next: Asset): Asset[] {
  return assets.map((asset) => (asset.id === next.id ? next : asset));
}

/** Fold a duplicate save's areas, tags, projects (and a blank caption) into one. */
function mergeAsset(existing: Asset, input: AssetSaveInput): Asset {
  const areas = new Set(existing.areaSlugs);
  for (const slug of normalizeAreas(input.areaSlugs)) areas.add(slug);
  const tags = new Set(existing.tags);
  for (const tag of normalizeTags(input.tags)) tags.add(tag);
  const projects = new Set(existing.projectIds);
  for (const id of normalizeProjects(input.projectIds)) projects.add(id);
  return {
    ...existing,
    areaSlugs: [...areas],
    tags: [...tags],
    projectIds: [...projects],
    caption: existing.caption || captionOf(input.caption),
  };
}

/**
 * The bytes of one asset, for the renderer to draw from a blob URL, and for any
 * other reader that holds an `asset:<id>` reference.
 */
export async function readAsset(
  rootPath: string,
  id: string,
): Promise<Result<{ bytes: Uint8Array; mime: string; name: string }>> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) {
    return { ok: false, error: "Invalid asset id" };
  }
  const found = await getAsset(rootPath, id);
  if (!found.ok) return found;
  const asset = found.value;
  if (!asset.relPath) {
    return { ok: false, error: "That asset is a link; it has no bytes." };
  }
  const match = ASSET_REL_PATH.exec(asset.relPath);
  if (!match) return { ok: false, error: "That asset path is not ours." };
  try {
    const filePath = vaultPaths(rootPath).assetFile(match[1]!, match[2]!);
    await assertPhysicalContainment(rootPath, filePath, "read");
    await assertNoSymlinkLeaf(filePath);
    const bytes = await fs.readFile(filePath);
    return {
      ok: true,
      value: { bytes: new Uint8Array(bytes), mime: asset.mime, name: asset.name },
    };
  } catch (e) {
    if (isMissing(e)) return { ok: false, error: "That asset is missing from the vault." };
    return { ok: false, error: `Could not read that asset: ${message(e)}` };
  }
}

/** Rewrite an asset's words: caption, name, areas, tags, projects. */
export async function updateAsset(
  rootPath: string,
  id: string,
  patch: AssetUpdatePatch,
): Promise<Result<Asset>> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) {
    return { ok: false, error: "Invalid asset id" };
  }
  return withAssetLibraryLock(rootPath, async () => {
    try {
      const index = await readIndex(rootPath);
      if (!index.ok) return index;
      const existing = index.value.assets.find((asset) => asset.id === id.toLowerCase());
      if (!existing) return { ok: false, error: "Asset not found" };
      const liveNow = await liveAreasFor(rootPath, [existing]);
      if (!visibleAsset(existing, liveNow)) return { ok: false, error: "Asset not found" };

      let areaSlugs = existing.areaSlugs;
      if (patch.areaSlugs !== undefined) {
        const requested = normalizeAreas(patch.areaSlugs);
        const allowed = await checkAreas(rootPath, requested);
        if (!allowed.ok) return allowed;
        areaSlugs = requested;
      }

      let url = existing.url ?? null;
      if (patch.url !== undefined) {
        if (existing.kind !== "link") {
          return { ok: false, error: "Only a link's URL can be changed" };
        }
        url = normalizeAssetUrl(patch.url);
        if (!url) return { ok: false, error: "Links must be an absolute http or https URL." };
      }

      const next: Asset = {
        ...existing,
        name: patch.name === undefined ? existing.name : assetDisplayName(patch.name, existing.name),
        caption: patch.caption === undefined ? existing.caption : captionOf(patch.caption),
        areaSlugs,
        projectIds:
          patch.projectIds === undefined
            ? existing.projectIds
            : normalizeProjects(patch.projectIds),
        tags: patch.tags === undefined ? existing.tags : normalizeTags(patch.tags),
        url,
      };
      await writeIndex(rootPath, replaceAsset(index.value.assets, next));
      const liveAfter = await liveAreasFor(rootPath, [next]);
      return { ok: true, value: visibleAsset(next, liveAfter) ?? next };
    } catch (e) {
      return { ok: false, error: `Could not update that asset: ${message(e)}` };
    }
  });
}

/** Tag one asset with a live area, appending it to whatever it already has. */
export async function linkAssetArea(
  rootPath: string,
  id: string,
  areaSlug: string,
): Promise<Result<Asset>> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) {
    return { ok: false, error: "Invalid asset id" };
  }
  const slug = typeof areaSlug === "string" ? areaSlug.trim() : "";
  if (!slug) return { ok: false, error: "areaSlug is required" };
  const allowed = await checkAreas(rootPath, [slug]);
  if (!allowed.ok) return allowed;
  return withAssetLibraryLock(rootPath, async () => {
    try {
      const index = await readIndex(rootPath);
      if (!index.ok) return index;
      const existing = index.value.assets.find((asset) => asset.id === id.toLowerCase());
      if (!existing) return { ok: false, error: "Asset not found" };
      const live = await liveAreasFor(rootPath, [{ areaSlugs: [...existing.areaSlugs, slug] }]);
      const current = visibleAsset(existing, live);
      if (!current) return { ok: false, error: "Asset not found" };
      if (existing.areaSlugs.includes(slug)) return { ok: true, value: current };
      const next: Asset = { ...existing, areaSlugs: [...existing.areaSlugs, slug] };
      await writeIndex(rootPath, replaceAsset(index.value.assets, next));
      return { ok: true, value: visibleAsset(next, live) ?? current };
    } catch (e) {
      return { ok: false, error: `Could not link that area: ${message(e)}` };
    }
  });
}

/** The operator's name for an area, or its slug when `domain.json` cannot be read. */
async function liveAreaLabel(area: { readonly slug: string; readonly paths: { readonly json: string } }): Promise<string> {
  try {
    const raw = await fs.readFile(area.paths.json, "utf8");
    const meta = JSON.parse(raw) as { name?: unknown };
    if (typeof meta.name === "string" && meta.name.trim()) return meta.name.trim();
  } catch {
    // An unreadable area record still names its area by slug.
  }
  return area.slug;
}

/** The row's first non-empty text cell, so a refusal can name the row to fix. */
function databaseRowLabel(
  database: { columns: ReadonlyArray<{ id: string; name: string; type: string }> },
  cells: Record<string, unknown>,
): string | null {
  for (const column of database.columns) {
    if (column.type !== "text") continue;
    const raw = cells[column.id] ?? cells[column.name];
    if (typeof raw !== "string") continue;
    const label = raw.replace(/\s+/g, " ").trim();
    if (!label) continue;
    return label.length > 40 ? `${label.slice(0, 39)}…` : label;
  }
  return null;
}

/**
 * Every area directory slug under `domains/`, locked or live, sorted.
 *
 * Reference-integrity checks must see a locked or archived area's records:
 * locking an area must not let its attachments be deleted from under it. A
 * user-facing read never uses this list — it goes through `liveAreaSlugs`.
 */
async function allAreaSlugs(rootPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(vaultPaths(rootPath).domainsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** An area's own paths, or null for a directory name that is not a valid slug. */
function areaPathsFor(rootPath: string, slug: string): ReturnType<typeof unsafeAdminDomainPaths> | null {
  try {
    return unsafeAdminDomainPaths(rootPath, slug);
  } catch {
    return null;
  }
}

/** Database `file` cells citing the asset, across the given areas (locked or live). */
async function databaseCitations(
  rootPath: string,
  id: string,
  slugs: readonly string[],
): Promise<string | null> {
  const { openDomainSqliteReadOnlyForReference, readRegistry } = await import(
    "./domain-databases.ts"
  );
  for (const slug of slugs) {
    const dp = areaPathsFor(rootPath, slug);
    if (!dp) continue;
    let registry;
    try {
      await assertPhysicalContainment(rootPath, dp.registry, "read");
      await assertNoSymlinkLeaf(dp.registry);
      registry = await readRegistry(dp.registry);
    } catch {
      continue;
    }
    const sqlite = await openDomainSqliteReadOnlyForReference(rootPath, slug).catch(() => null);
    if (!sqlite) continue;
    try {
      for (const database of registry.databases) {
        const fileColumns = database.columns.filter((column) => column.type === "file");
        if (fileColumns.length === 0) continue;
        let rows: Array<{ cells: string }>;
        try {
          rows = sqlite
            .prepare("SELECT cells FROM rows WHERE database_id = ?")
            .all(database.id) as Array<{ cells: string }>;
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
          for (const column of fileColumns) {
            // Cells are keyed by column id; the name is only a fallback for a
            // legacy row, never the key for a user- or agent-created column.
            const value = cells[column.id] ?? cells[column.name];
            if (parseAssetRef(value) === id) {
              const label = databaseRowLabel(database, cells);
              const where = await liveAreaLabel({ slug, paths: dp });
              return label
                ? `the "${label}" row of the ${database.name} database in ${where} (${column.name})`
                : `the ${database.name} database row in ${where} (${column.name})`;
            }
          }
        }
      }
    } finally {
      try {
        sqlite.close();
      } catch {
        // Already closed.
      }
    }
  }
  return null;
}

/** Vision board picture blocks citing the asset, across the given areas. */
async function boardCitations(
  rootPath: string,
  id: string,
  slugs: readonly string[],
): Promise<string | null> {
  const normalizedId = id.toLowerCase();
  for (const slug of slugs) {
    if (slug === BASE_AREA_SLUG) continue;
    const dp = areaPathsFor(rootPath, slug);
    if (!dp) continue;
    let raw: string;
    try {
      await assertPhysicalContainment(rootPath, dp.visionBoardJson, "read");
      await assertNoSymlinkLeaf(dp.visionBoardJson);
      raw = await fs.readFile(dp.visionBoardJson, "utf8");
    } catch {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const blocks = (parsed as { blocks?: unknown }).blocks;
    if (!Array.isArray(blocks)) continue;
    const hit = blocks.some((candidate) => {
      if (!candidate || typeof candidate !== "object") return false;
      const block = candidate as { kind?: unknown; imageId?: unknown };
      return (
        block.kind === "image" &&
        typeof block.imageId === "string" &&
        block.imageId.toLowerCase() === normalizedId
      );
    });
    if (hit) return `the ${slug} vision board`;
  }
  return null;
}

/** Doctrine documents citing the asset's ref, across the given areas. */
async function documentCitations(
  rootPath: string,
  ref: string,
  slugs: readonly string[],
): Promise<string | null> {
  for (const slug of slugs) {
    const dp = areaPathsFor(rootPath, slug);
    if (!dp) continue;
    for (const kind of DOCUMENT_KINDS) {
      try {
        const filePath = dp.documentMd(kind);
        await assertPhysicalContainment(rootPath, filePath, "read");
        await assertNoSymlinkLeaf(filePath);
        const raw = await fs.readFile(filePath, "utf8");
        if (raw.includes(ref)) return `the ${slug} ${kind} document`;
      } catch {
        // No such document.
      }
    }
  }
  return null;
}

/**
 * What still points at an asset, in the operator's words, or null.
 *
 * Deletion is refused while anything cites the asset, because a reference that
 * silently starts drawing "missing" is worse than a refusal: the operator is
 * told which record holds it and can go and change it. Four records can cite
 * one: a database `file` cell, a vision board block, a signal-chain record, and
 * a doctrine document's markdown. A locked or archived area still counts — its
 * records are scanned here even though every user-facing read hides them.
 */
async function assetReference(rootPath: string, id: string): Promise<string | null> {
  const ref = assetRef(id);
  const slugs = await allAreaSlugs(rootPath);

  // 1. A database `file` cell — in ANY area, locked or live, because locking an
  //    area must not let its attachments be deleted out from under it.
  const inDatabase = await databaseCitations(rootPath, id, slugs);
  if (inDatabase) return inDatabase;

  // 2. The vision boards: the Life board and every area's own board.
  const lifeBoard = await getAssetBoard(rootPath, null);
  if (lifeBoard.ok) {
    const block = lifeBoard.value.blocks.find(
      (candidate) => candidate.kind === "image" && candidate.imageId === id.toLowerCase(),
    );
    if (block) return "the vision board";
  }
  const inBoard = await boardCitations(rootPath, id, slugs);
  if (inBoard) return inBoard;

  // 3. A signal-chain record.
  const signals = await signalReference(rootPath, id);
  if (signals) return signals;

  // 4. A doctrine document.
  const documents = await documentCitations(rootPath, ref, slugs);
  if (documents) return documents;

  return null;
}

/** Whether any capture record carries `asset:<id>`. */
async function signalReference(rootPath: string, id: string): Promise<string | null> {
  const dir = vaultPaths(rootPath).signalChainDir;
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }
  const needle = `"asset:${id}"`;
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await fs.readFile(path.join(dir, entry), "utf8");
      if (raw.includes(needle)) return `a signal capture (${entry.replace(/\.json$/, "")})`;
    } catch {
      // A torn record cannot cite anything; skip it.
    }
  }
  return null;
}

/** Options for deleting an asset from the Library. */
export type DeleteAssetOptions = {
  /**
   * When true, clear every citing reference (database `file` cells, vision
   * board image blocks, signal-chain capture attachments, and unlocked doctrine
   * document markdown references) before deleting the asset. Locked doctrine
   * documents are never modified in place and still refuse the deletion.
   */
  unlink?: boolean;
};

/** Remove markdown references to `asset:<id>` from a doctrine document body. */
function stripAssetFromMarkdown(markdown: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const linkPattern = new RegExp(`!?\\[[^\\]]*\\]\\(asset:${escaped}\\)`, "gi");
  const barePattern = new RegExp(`asset:${escaped}`, "gi");
  return markdown
    .replace(linkPattern, "")
    .replace(barePattern, "")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * Clear every reference to `id` across databases, vision boards, signal-chain
 * captures and unlocked doctrine documents.
 *
 * Checks for locked doctrine documents first so a refusal never leaves partial
 * unlinks behind.
 */
async function unlinkAssetReferences(
  rootPath: string,
  id: string,
): Promise<Result<number>> {
  const ref = assetRef(id);
  const now = new Date().toISOString();
  const liveSlugs = await liveAreaSlugs(rootPath);
  const slugs = [...liveSlugs].sort();
  const { parseFrontmatter, serializeFrontmatter } = await import("./frontmatter.ts");
  const { lockedFromFrontmatter } = await import("./documents.ts");

  // 0. Pre-flight: a locked or archived area is never edited or silently left
  //    with a dangling citation. Check its records before any live reference is
  //    cleared, so a refusal never leaves partial unlinks behind.
  const lockedSlugs = (await allAreaSlugs(rootPath)).filter((slug) => !liveSlugs.has(slug));
  if (lockedSlugs.length > 0) {
    const lockedCitation =
      (await databaseCitations(rootPath, id, lockedSlugs)) ??
      (await boardCitations(rootPath, id, lockedSlugs)) ??
      (await documentCitations(rootPath, ref, lockedSlugs));
    if (lockedCitation) {
      return {
        ok: false,
        error:
          `That asset is still used by ${lockedCitation} in a locked or archived area. ` +
          "Unlock that area first.",
      };
    }
  }

  // 0b. Pre-flight: never edit a locked doctrine document in place.
  const doctrineTargets: Array<{ filePath: string; raw: string; slug: string; kind: string }> = [];
  for (const slug of slugs) {
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) continue;
    for (const kind of DOCUMENT_KINDS) {
      const filePath = area.value.paths.documentMd(kind);
      let raw: string;
      try {
        await assertPhysicalContainment(rootPath, filePath, "read");
        await assertNoSymlinkLeaf(filePath);
        raw = await fs.readFile(filePath, "utf8");
      } catch {
        continue;
      }
      if (!raw.toLowerCase().includes(ref.toLowerCase())) continue;
      const { data } = parseFrontmatter(raw);
      if (lockedFromFrontmatter(data)) {
        return {
          ok: false,
          error: `Cannot unlink from locked document: the ${slug} ${kind} document. Unlock it first.`,
        };
      }
      doctrineTargets.push({ filePath, raw, slug, kind });
    }
  }

  let unlinked = 0;

  // 1. Database `file` cells across live areas.
  const {
    bumpDomainSqliteVersion,
    openDomainSqlite,
    openDomainSqliteReadOnly,
    readRegistry,
  } = await import("./domain-databases.ts");
  for (const slug of slugs) {
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) continue;
    let registry;
    try {
      registry = await readRegistry(area.value.paths.registry);
    } catch {
      continue;
    }
    const readSqlite = await openDomainSqliteReadOnly(rootPath, slug).catch(() => null);
    if (!readSqlite) continue;
    const updates: Array<{ databaseId: string; rowId: string; cells: Record<string, unknown> }> = [];
    for (const database of registry.databases) {
      const fileColumns = database.columns.filter((column) => column.type === "file");
      if (fileColumns.length === 0) continue;
      let rows: Array<{ id: string; cells: string }>;
      try {
        rows = readSqlite
          .prepare("SELECT id, cells FROM rows WHERE database_id = ?")
          .all(database.id) as Array<{ id: string; cells: string }>;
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
        let changed = false;
        for (const column of fileColumns) {
          if (parseAssetRef(cells[column.id]) === id) {
            delete cells[column.id];
            changed = true;
          }
          if (parseAssetRef(cells[column.name]) === id) {
            delete cells[column.name];
            changed = true;
          }
        }
        if (changed) {
          updates.push({ databaseId: database.id, rowId: row.id, cells });
        }
      }
    }
    if (updates.length > 0) {
      await assertPhysicalContainment(rootPath, area.value.paths.sqlite, "write");
      const writeSqlite = await openDomainSqlite(rootPath, slug);
      const stmt = writeSqlite.prepare(
        "UPDATE rows SET cells = ?, updated_at = ? WHERE database_id = ? AND id = ?",
      );
      for (const update of updates) {
        stmt.run(JSON.stringify(update.cells), now, update.databaseId, update.rowId);
        unlinked += 1;
      }
      bumpDomainSqliteVersion(rootPath, slug);
    }
  }

  // 2. Vision boards (Life board and every live area's own board).
  const boards: Array<string | null> = [null];
  for (const slug of slugs) {
    if (slug === BASE_AREA_SLUG) continue;
    boards.push(slug);
  }
  for (const slug of boards) {
    const board = await getAssetBoard(rootPath, slug);
    if (!board.ok) continue;
    const kept = board.value.blocks.filter(
      (candidate) => !(candidate.kind === "image" && candidate.imageId === id),
    );
    const removedCount = board.value.blocks.length - kept.length;
    if (removedCount === 0) continue;
    const saved = await saveAssetBoard(rootPath, {
      blocks: kept,
      layout: board.value.layout,
      domainSlug: slug,
    });
    if (!saved.ok) return saved;
    unlinked += removedCount;
  }

  // 3. Signal-chain capture records.
  const signalDir = vaultPaths(rootPath).signalChainDir;
  let signalEntries: string[] = [];
  try {
    signalEntries = await fs.readdir(signalDir);
  } catch {
    signalEntries = [];
  }
  const needle = `"asset:${id}"`;
  for (const entry of signalEntries) {
    if (!entry.endsWith(".json")) continue;
    const filePath = path.join(signalDir, entry);
    let raw: string;
    try {
      await assertPhysicalContainment(rootPath, filePath, "read");
      await assertNoSymlinkLeaf(filePath);
      raw = await fs.readFile(filePath, "utf8");
    } catch {
      continue;
    }
    if (!raw.includes(needle)) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    const attachment = parsed.attachment;
    if (
      attachment &&
      typeof attachment === "object" &&
      parseAssetRef((attachment as Record<string, unknown>).relPath) === id
    ) {
      parsed.attachment = null;
      parsed.updatedAt = now;
      await assertPhysicalContainment(rootPath, filePath, "write");
      await assertNoSymlinkLeaf(filePath);
      await atomicWriteFile(filePath, `${JSON.stringify(parsed, null, 2)}\n`);
      unlinked += 1;
    }
  }

  // 4. Unlocked doctrine documents.
  for (const target of doctrineTargets) {
    const { data, body } = parseFrontmatter(target.raw);
    const nextBody = stripAssetFromMarkdown(body, id);
    if (nextBody === body) continue;
    await assertPhysicalContainment(rootPath, target.filePath, "write");
    await assertNoSymlinkLeaf(target.filePath);
    const nextContent = serializeFrontmatter({ ...data, updatedAt: now }, nextBody);
    await atomicWriteFile(target.filePath, nextContent);
    unlinked += 1;
  }

  return { ok: true, value: unlinked };
}

/**
 * Remove an asset and its bytes — unless something cites it.
 *
 * The refusal names the record, so the operator knows what to change rather
 * than being told "in use" by a machine that knows more than it says. Passing
 * `{ unlink: true }` clears citing references first and then removes the asset
 * in one step.
 */
export async function deleteAsset(
  rootPath: string,
  id: string,
  options?: DeleteAssetOptions,
): Promise<Result<{ id: string; unlinked?: number }>> {
  if (typeof id !== "string" || !ASSET_ID.test(id)) {
    return { ok: false, error: "Invalid asset id" };
  }
  const normalizedId = id.toLowerCase();
  const visible = await getAsset(rootPath, normalizedId);
  if (!visible.ok) return { ok: false, error: "Asset not found" };

  let unlinkedCount: number | undefined;
  if (options?.unlink) {
    const cleared = await unlinkAssetReferences(rootPath, normalizedId);
    if (!cleared.ok) return cleared;
    unlinkedCount = cleared.value;
  }

  const referenced = await assetReference(rootPath, normalizedId);
  if (referenced) {
    return { ok: false, error: `That asset is still used by ${referenced}.` };
  }
  return withAssetLibraryLock(rootPath, async () => {
    try {
      const index = await readIndex(rootPath);
      if (!index.ok) return index;
      const existing = index.value.assets.find((asset) => asset.id === normalizedId);
      if (!existing) return { ok: false, error: "Asset not found" };
      const live = await liveAreasFor(rootPath, [existing]);
      if (!visibleAsset(existing, live)) return { ok: false, error: "Asset not found" };
      await writeIndex(
        rootPath,
        index.value.assets.filter((asset) => asset.id !== existing.id),
      );
      const match = existing.relPath ? ASSET_REL_PATH.exec(existing.relPath) : null;
      if (match) {
        const dir = vaultPaths(rootPath).assetDir(match[1]!);
        await assertPhysicalContainment(rootPath, dir, "write");
        await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
      return {
        ok: true,
        value:
          unlinkedCount !== undefined
            ? { id: existing.id, unlinked: unlinkedCount }
            : { id: existing.id },
      };
    } catch (e) {
      return { ok: false, error: `Could not remove that asset: ${message(e)}` };
    }
  });
}

// ── The vision board ────────────────────────────────────────────────────────
//
// The board is the one long document written beside the assets: text, heading,
// bullets, and a picture block naming an asset id. It lives at
// `assets/board.json`; a vault that still has the pre-consolidation
// `images/board.json` is read from there until the migration moves it, so the
// Vision page works across the cutover with no operator step.

/** `"life"`, `""`, null or undefined all name the vault-level Life board. */
function normalizeBoardScope(domainSlug: string | null | undefined): string | null {
  if (typeof domainSlug !== "string") return null;
  const slug = domainSlug.trim();
  if (!slug || slug === BASE_AREA_SLUG) return null;
  return slug;
}

function validateLayout(raw: unknown): Result<VisionBoardLayout | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === "canvas" || raw === "document") return { ok: true, value: raw };
  return { ok: false, error: "The vision board layout must be canvas or document" };
}

function validateSpan(raw: unknown): Result<1 | 2 | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === 1 || raw === 2) return { ok: true, value: raw };
  return { ok: false, error: "A block span must be 1 or 2" };
}

function parseBoardFile(raw: string): Result<BoardFile> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (e) {
    return { ok: false, error: `Could not read the vision document: ${message(e)}` };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "The vision document is malformed" };
  }
  const file = parsed as BoardFile;
  const checked = validateBlocks(file.blocks);
  if (!checked.ok) {
    return { ok: false, error: `The vision document is malformed: ${checked.error}` };
  }
  const layout = validateLayout(file.layout);
  if (!layout.ok) {
    return { ok: false, error: `The vision document is malformed: ${layout.error}` };
  }
  return {
    ok: true,
    value: {
      version: 1,
      blocks: checked.value,
      layout: layout.value ?? "canvas",
      updatedAt:
        typeof file.updatedAt === "string" && file.updatedAt
          ? file.updatedAt
          : new Date(0).toISOString(),
    },
  };
}

async function readBoardFile(rootPath: string): Promise<Result<BoardFile>> {
  const paths = vaultPaths(rootPath);
  // The Life board falls back to the pre-consolidation `images/board.json`
  // until the migration moves it.
  for (const candidate of [paths.assetsBoardJson, paths.imagesBoardJson]) {
    let raw: string;
    try {
      await assertPhysicalContainment(rootPath, candidate, "read");
      await assertNoSymlinkLeaf(candidate);
      raw = await fs.readFile(candidate, "utf8");
    } catch (e) {
      if (isMissing(e)) continue;
      return { ok: false, error: `Could not read the vision document: ${message(e)}` };
    }
    return parseBoardFile(raw);
  }
  return {
    ok: true,
    value: { version: 1, blocks: [], layout: "canvas", updatedAt: new Date(0).toISOString() },
  };
}

/**
 * Read one area's own board at `domains/<slug>/vision-board.json`. Fails closed
 * on a locked, archived or invalid area; a missing file reads as an empty
 * canvas board.
 */
async function readAreaBoardFile(
  rootPath: string,
  boardPath: string,
): Promise<Result<BoardFile>> {
  return withAssetBoardLock(rootPath, boardPath, async () => {
    try {
      await assertPhysicalContainment(rootPath, boardPath, "read");
      await assertNoSymlinkLeaf(boardPath);
      let raw: string;
      try {
        raw = await fs.readFile(boardPath, "utf8");
      } catch (e) {
        if (isMissing(e)) {
          return {
            ok: true as const,
            value: {
              version: 1,
              blocks: [],
              layout: "canvas",
              updatedAt: new Date(0).toISOString(),
            },
          };
        }
        throw e;
      }
      return parseBoardFile(raw);
    } catch (e) {
      return { ok: false, error: `Could not read the vision document: ${message(e)}` };
    }
  });
}

/**
 * The vision document. With no `domainSlug` (or `null`, `""`, or `"life"`) it
 * is the vault-level Life board at `assets/board.json`. With a live area slug
 * it is that area's own board at `domains/<slug>/vision-board.json`. A board
 * that has never been saved reads as empty.
 */
export async function getAssetBoard(
  rootPath: string,
  domainSlug?: string | null,
): Promise<Result<VisionBoard>> {
  const scope = normalizeBoardScope(domainSlug);
  if (scope === null) {
    const file = await readBoardFile(rootPath);
    if (!file.ok) return file;
    return {
      ok: true,
      value: {
        blocks: file.value.blocks,
        layout: file.value.layout ?? "canvas",
        updatedAt: file.value.updatedAt,
      },
    };
  }
  const area = await openLiveDomain(rootPath, scope);
  if (!area.ok) return { ok: false, error: area.error };
  const file = await readAreaBoardFile(rootPath, area.value.paths.visionBoardJson);
  if (!file.ok) return file;
  return {
    ok: true,
    value: {
      blocks: file.value.blocks,
      layout: file.value.layout ?? "canvas",
      updatedAt: file.value.updatedAt,
    },
  };
}

/** Replace the vision document. The whole block list and layout are the write. */
export async function saveAssetBoard(
  rootPath: string,
  input: { blocks: unknown; layout?: unknown; domainSlug?: string | null },
): Promise<Result<VisionBoard>> {
  const checked = validateBlocks(input?.blocks);
  if (!checked.ok) return checked;
  const layoutChecked = validateLayout(input?.layout);
  if (!layoutChecked.ok) return layoutChecked;
  const layout = layoutChecked.value ?? "canvas";
  const scope = normalizeBoardScope(input?.domainSlug);
  let boardPath: string;
  if (scope === null) {
    boardPath = vaultPaths(rootPath).assetsBoardJson;
  } else {
    const area = await openLiveDomain(rootPath, scope);
    if (!area.ok) return { ok: false, error: area.error };
    boardPath = area.value.paths.visionBoardJson;
  }
  return withAssetBoardLock(rootPath, boardPath, async () => {
    try {
      await assertPhysicalContainment(rootPath, boardPath, "write");
      await assertNoSymlinkLeaf(boardPath);
      const value: VisionBoard = {
        blocks: checked.value,
        layout,
        updatedAt: new Date().toISOString(),
      };
      const body: BoardFile = {
        version: 1,
        blocks: value.blocks,
        layout,
        updatedAt: value.updatedAt,
      };
      await atomicWriteFile(boardPath, `${JSON.stringify(body, null, 2)}\n`);
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: `Could not save the vision document: ${message(e)}` };
    }
  });
}

/**
 * Validate blocks on their way into the vault. Unknown kinds are refused rather
 * than dropped: a document the page cannot draw is a bug, not a silent edit.
 */
function validateBlocks(raw: unknown): Result<VisionBoardBlock[]> {
  if (!Array.isArray(raw)) return { ok: false, error: "blocks must be an array" };
  if (raw.length > BOARD_MAX_BLOCKS) {
    return { ok: false, error: `A vision document holds at most ${BOARD_MAX_BLOCKS} blocks` };
  }
  const blocks: VisionBoardBlock[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "A block must be an object" };
    }
    const block = entry as Record<string, unknown>;
    if (typeof block.id !== "string" || !BLOCK_ID.test(block.id)) {
      return { ok: false, error: "A block needs a safe id" };
    }
    if (ids.has(block.id)) return { ok: false, error: `Duplicate block id: ${block.id}` };
    ids.add(block.id);
    const kind = block.kind;
    if (typeof kind !== "string" || !(BLOCK_KINDS as readonly string[]).includes(kind)) {
      return { ok: false, error: `Unknown block kind: ${String(kind)}` };
    }
    const spanChecked = validateSpan(block.span);
    if (!spanChecked.ok) return spanChecked;
    const span = spanChecked.value;
    const spanField = span === undefined ? {} : { span };
    if (kind === "text" || kind === "heading") {
      if (typeof block.text !== "string") {
        return { ok: false, error: `${kind} block requires text` };
      }
      const max = kind === "text" ? BOARD_TEXT_MAX : BOARD_HEADING_MAX;
      if (block.text.length > max) {
        return { ok: false, error: `${kind} block is longer than ${max} characters` };
      }
      blocks.push(
        kind === "text"
          ? { id: block.id, kind: "text", text: block.text, ...spanField }
          : { id: block.id, kind: "heading", text: block.text, ...spanField },
      );
      continue;
    }
    if (kind === "bullets") {
      if (!Array.isArray(block.items)) {
        return { ok: false, error: "bullets block requires items" };
      }
      if (block.items.length > BOARD_ITEMS_MAX) {
        return { ok: false, error: `bullets block holds at most ${BOARD_ITEMS_MAX} lines` };
      }
      const items: string[] = [];
      for (const item of block.items) {
        if (typeof item !== "string") return { ok: false, error: "a bullet must be text" };
        if (item.length > BOARD_ITEM_MAX) {
          return { ok: false, error: `a bullet is longer than ${BOARD_ITEM_MAX} characters` };
        }
        items.push(item);
      }
      blocks.push({ id: block.id, kind: "bullets", items, ...spanField });
      continue;
    }
    // image
    if (typeof block.imageId !== "string" || !ASSET_ID.test(block.imageId)) {
      return { ok: false, error: "image block requires an image id" };
    }
    if (block.caption !== undefined && typeof block.caption !== "string") {
      return { ok: false, error: "image caption must be text" };
    }
    if (typeof block.caption === "string" && block.caption.length > BOARD_IMAGE_CAPTION_MAX) {
      return { ok: false, error: "image caption is too long" };
    }
    blocks.push({
      id: block.id,
      kind: "image",
      imageId: block.imageId.toLowerCase(),
      caption: typeof block.caption === "string" ? block.caption : "",
      ...spanField,
    });
  }
  const size = JSON.stringify(blocks).length;
  if (size > BOARD_MAX_BYTES) {
    return { ok: false, error: "A vision document is larger than 2 MB" };
  }
  return { ok: true, value: blocks };
}
