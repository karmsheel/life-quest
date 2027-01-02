import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile } from "./atomic-write.ts";
import { assetRef, parseAssetRef, readAsset, saveAsset, getAsset } from "./assets.ts";
import { isDomainLive, openLiveDomain } from "./area-fence.ts";
import {
  actorDisplayName,
  assertEditable,
  lockedFromFrontmatter,
} from "./documents.ts";
import { appendDoctrineRevision } from "./doctrine-history.ts";
import { parseFrontmatter, serializeFrontmatter } from "./frontmatter.ts";
import { appendLog } from "./log.ts";
import {
  assertNoSymlinkLeaf,
  assertPhysicalContainment,
  VaultSymlinkError,
} from "./paths.ts";
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  USER_ACTOR,
  type Actor,
  type DocumentKind,
  type DoctrineDocument,
  type DoctrineSourceRef,
  type Result,
} from "./types.ts";

export const DOCUMENT_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
export const DOCUMENT_MEDIA_REL = /^media\/[A-Za-z0-9._-]+$/;

const MEDIA_EXT: Record<string, { ext: string; mime: string }> = {
  "image/png": { ext: "png", mime: "image/png" },
  "image/jpeg": { ext: "jpg", mime: "image/jpeg" },
  "image/gif": { ext: "gif", mime: "image/gif" },
  "image/webp": { ext: "webp", mime: "image/webp" },
};

const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function isDocumentKind(kind: string): kind is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(kind);
}

function lockedAreaError(slug: string): string {
  return `Area is locked or unavailable: ${slug}`;
}

function doctrineMatter(title: string, locked: boolean, updatedAt: string) {
  return { title, locked, updatedAt };
}

/**
 * The vault root that owns a doctrine path.
 *
 * Doctrine paths are always built by `vaultPaths(root).documentMd(slug, kind)`,
 * i.e. `<root>/domains/<slug>/<kind>.md`, and the two callers (open-vault and
 * domains) pass exactly that. Deriving the root here lets the open path — which
 * does not hand this module the root — run the full physical walk, so a
 * symlinked `domains` directory or domain directory is refused before its files
 * are read. A symlink here is not a doctrine file: reading it would copy the
 * bytes it points at (an SSH key, a config file) into the snapshot the renderer
 * draws and agent tools return.
 */
function doctrineRootOf(filePath: string): string {
  return path.dirname(path.dirname(path.dirname(path.resolve(filePath))));
}

async function readDoctrineFile(
  filePath: string,
  kind: DocumentKind,
): Promise<DoctrineDocument> {
  await assertPhysicalContainment(doctrineRootOf(filePath), filePath, "read");
  await assertNoSymlinkLeaf(filePath);
  const raw = await fs.readFile(filePath, "utf8");
  const st = await fs.stat(filePath);
  const { data, body } = parseFrontmatter(raw);
  return {
    kind,
    title: typeof data.title === "string" ? data.title : DOCUMENT_KIND_LABELS[kind],
    locked: lockedFromFrontmatter(data),
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : st.mtime.toISOString(),
    bodyMarkdown: body,
    mtimeMs: st.mtimeMs,
  };
}

export async function readOrCreateDoctrineFile(
  filePath: string,
  kind: DocumentKind,
): Promise<DoctrineDocument> {
  try {
    return await readDoctrineFile(filePath, kind);
  } catch (e) {
    if (e instanceof VaultSymlinkError) {
      // Fail closed but keep the vault openable: the operator gets an empty room
      // with the standard title instead of the target's bytes, and the file is
      // left exactly as it is on disk (never followed, never replaced).
      return {
        kind,
        title: DOCUMENT_KIND_LABELS[kind],
        locked: false,
        updatedAt: new Date(0).toISOString(),
        bodyMarkdown: "",
        mtimeMs: 0,
      };
    }
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const now = new Date().toISOString();
  const title = DOCUMENT_KIND_LABELS[kind];
  const md = serializeFrontmatter(
    doctrineMatter(title, false, now),
    "",
  );
  await atomicWriteFile(filePath, md);
  return readDoctrineFile(filePath, kind);
}

export async function getDocument(
  rootPath: string,
  slug: string,
  kind: DocumentKind,
): Promise<Result<DoctrineDocument>> {
  try {
    if (!isDocumentKind(kind)) {
      return { ok: false, error: `Invalid document kind: ${kind}` };
    }
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) {
      return { ok: false, error: lockedAreaError(slug) };
    }
    const filePath = area.value.paths.documentMd(kind);
    await assertPhysicalContainment(rootPath, filePath, "read");
    try {
      const doc = await readDoctrineFile(filePath, kind);
      return { ok: true, value: doc };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Document not found: ${slug}/${kind}` };
      }
      throw e;
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveDocument(
  rootPath: string,
  slug: string,
  kind: DocumentKind,
  bodyMarkdown: string,
  title?: string,
  actor: Actor = USER_ACTOR,
  changeNote?: string,
  sourceRef?: DoctrineSourceRef | null,
): Promise<Result<DoctrineDocument>> {
  try {
    if (!isDocumentKind(kind)) {
      return { ok: false, error: `Invalid document kind: ${kind}` };
    }
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) {
      return { ok: false, error: lockedAreaError(slug) };
    }
    const filePath = area.value.paths.documentMd(kind);
    await assertPhysicalContainment(rootPath, filePath, "read");

    let existing: DoctrineDocument;
    try {
      existing = await readDoctrineFile(filePath, kind);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Document not found: ${slug}/${kind}` };
      }
      throw e;
    }

    const editable = assertEditable(existing.locked);
    if (!editable.ok) {
      return { ok: false, error: editable.reason };
    }

    const now = new Date().toISOString();
    const nextTitle = title !== undefined ? title : existing.title;
    // The file writer normalises a non-empty body to end with one newline, so
    // compare against that same form: a caller passing the same text without
    // the newline is not a change.
    const nextBody =
      bodyMarkdown === "" || bodyMarkdown.endsWith("\n")
        ? bodyMarkdown
        : `${bodyMarkdown}\n`;
    const md = serializeFrontmatter(
      doctrineMatter(nextTitle, existing.locked, now),
      nextBody,
    );
    await assertPhysicalContainment(rootPath, filePath, "write");
    await atomicWriteFile(filePath, md);

    // Append-only evolution snapshot: only a real change (title or body) is a
    // revision; a no-op save leaves the history untouched.
    if (existing.bodyMarkdown !== nextBody || existing.title !== nextTitle) {
      const revisionRes = await appendDoctrineRevision(rootPath, slug, kind, {
        savedAt: now,
        title: nextTitle,
        previousTitle: existing.title,
        bodyMarkdown: nextBody,
        previousBodyMarkdown: existing.bodyMarkdown,
        note: changeNote ?? null,
        source: "save",
        actor,
        sourceRef: sourceRef ?? null,
      });
      if (!revisionRes.ok) return revisionRes;
    }

    const logRes = await appendLog(rootPath, {
      domainSlug: slug,
      type: "document.updated",
      summary: `${actorDisplayName(actor)} updated ${DOCUMENT_KIND_LABELS[kind]}`,
      payload: { kind, title: nextTitle },
      actor,
    });
    if (!logRes.ok) return logRes;

    const doc = await readDoctrineFile(filePath, kind);
    return { ok: true, value: doc };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function setDocumentLocked(
  rootPath: string,
  slug: string,
  kind: DocumentKind,
  locked: boolean,
  actor: Actor = USER_ACTOR,
): Promise<Result<DoctrineDocument>> {
  try {
    if (!isDocumentKind(kind)) {
      return { ok: false, error: `Invalid document kind: ${kind}` };
    }
    if (actor.type !== "user") {
      return { ok: false, error: "Only the user can lock or unlock documents" };
    }
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) {
      return { ok: false, error: lockedAreaError(slug) };
    }
    const filePath = area.value.paths.documentMd(kind);
    await assertPhysicalContainment(rootPath, filePath, "read");

    let existing: DoctrineDocument;
    try {
      existing = await readDoctrineFile(filePath, kind);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: `Document not found: ${slug}/${kind}` };
      }
      throw e;
    }

    if (existing.locked === locked) {
      return { ok: true, value: existing };
    }

    const now = new Date().toISOString();
    const md = serializeFrontmatter(
      doctrineMatter(existing.title, locked, now),
      existing.bodyMarkdown,
    );
    await assertPhysicalContainment(rootPath, filePath, "write");
    await atomicWriteFile(filePath, md);

    const logRes = await appendLog(rootPath, {
      domainSlug: slug,
      type: "document.lock_changed",
      summary: `${actorDisplayName(actor)} ${locked ? "locked" : "unlocked"} ${DOCUMENT_KIND_LABELS[kind]}`,
      payload: { kind, locked },
      actor,
    });
    if (!logRes.ok) return logRes;

    const doc = await readDoctrineFile(filePath, kind);
    return { ok: true, value: doc };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function saveDocumentMedia(
  rootPath: string,
  slug: string,
  input: { bytes: Uint8Array; mime: string },
): Promise<Result<{ relPath: string }>> {
  try {
    const kind = MEDIA_EXT[input.mime];
    if (!kind) return { ok: false, error: `Unsupported image type: ${input.mime}` };
    if (input.bytes.byteLength === 0) {
      return { ok: false, error: "Image is empty" };
    }
    if (input.bytes.byteLength > DOCUMENT_MEDIA_MAX_BYTES) {
      return { ok: false, error: "Image is larger than 8 MB" };
    }
    if (!(await isDomainLive(rootPath, slug))) {
      return { ok: false, error: lockedAreaError(slug) };
    }
    // The picture lands in the one asset store and the markdown cites its
    // reference. The store sniffs the bytes, so the declared mime is a hint
    // here rather than the decision.
    const saved = await saveAsset(rootPath, {
      bytes: input.bytes,
      mime: kind.mime,
      name: `document-${slug}.${kind.ext}`,
      areaSlugs: [slug],
      source: { kind: "database", refId: slug },
    });
    if (!saved.ok) return { ok: false, error: saved.error };
    return { ok: true, value: { relPath: assetRef(saved.value.id) } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function readDocumentMedia(
  rootPath: string,
  slug: string,
  relPath: string,
): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
  try {
    const assetId = parseAssetRef(relPath);
    if (assetId) {
      const asset = await readAsset(rootPath, assetId);
      if (!asset.ok) return { ok: false, error: asset.error };
      const meta = await getAsset(rootPath, assetId);
      if (!meta.ok) return { ok: false, error: meta.error };
      for (const areaSlug of meta.value.areaSlugs) {
        if (!(await isDomainLive(rootPath, areaSlug))) {
          return { ok: false, error: `Media not found: ${relPath}` };
        }
      }
      if (!asset.value.mime.startsWith("image/")) {
        return { ok: false, error: `Unsupported image type: ${asset.value.mime}` };
      }
      return { ok: true, value: { bytes: asset.value.bytes, mime: asset.value.mime } };
    }
    if (!DOCUMENT_MEDIA_REL.test(relPath)) {
      return { ok: false, error: `Invalid media path: ${relPath}` };
    }
    const area = await openLiveDomain(rootPath, slug);
    if (!area.ok) {
      return { ok: false, error: lockedAreaError(slug) };
    }
    const name = relPath.slice("media/".length);
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    const mime = EXT_MIME[ext];
    if (!mime) return { ok: false, error: `Unsupported image type: ${ext}` };
    const filePath = area.value.paths.mediaFile(name);
    await assertPhysicalContainment(rootPath, filePath, "read");
    await assertNoSymlinkLeaf(filePath);
    const buf = await fs.readFile(filePath);
    return { ok: true, value: { bytes: new Uint8Array(buf), mime } };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, error: `Media not found: ${slug}/${relPath}` };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
