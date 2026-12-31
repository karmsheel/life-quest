import { randomUUID } from "node:crypto";
import type { MapToolDef } from "./map/tools.ts";
import {
  DOCUMENT_KINDS,
  DOCTRINE_ORDER,
  type Actor,
  type DocumentKind,
  type DoctrineDocument,
  type LibraryDocument,
  type LibraryUpdatePatch,
} from "./types.ts";
import {
  libraryCreate,
  libraryUpdate,
  libraryList,
  libraryGet,
} from "./library-documents.ts";
import { getDocument, saveDocument } from "./domain-documents.ts";
import { listDoctrineRevisions } from "./doctrine-history.ts";
import { listDomains } from "./domains.ts";
import { isLiveAreaMeta } from "./domain-lens.ts";
import { isDomainLive, liveAreaSlugs } from "./area-fence.ts";
import { createDecision } from "./decisions.ts";
import { projectGet } from "./projects.ts";

export const DOCUMENT_TOOL_DEFS: MapToolDef[] = [
  {
    name: "list_documents",
    description: "List all notes plus one representative item per live doctrine",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_document",
    description: "Read a note by id or a doctrine document by domainSlug + kind",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        domainSlug: { type: "string" },
        kind: { type: "string" },
      },
    },
  },
  {
    name: "create_library_document",
    description: "Create a new note",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        body: { type: "string" },
        domainSlugs: { type: "array", items: { type: "string" } },
      },
      required: ["title"],
    },
  },
  {
    name: "update_document",
    description: "Update a note by id (title, body, domain slugs), or a doctrine document by domainSlug + kind (locked → pending decision)",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        domainSlug: { type: "string" },
        kind: { type: "string" },
        title: { type: "string" },
        body: { type: "string" },
        domainSlugs: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "get_doctrine_history",
    description: "Read the append-only evolution history of a doctrine document (newest first)",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        kind: { type: "string", enum: [...DOCUMENT_KINDS] },
      },
      required: ["domainSlug", "kind"],
    },
  },
];

type DocumentToolResult =
  | Record<string, unknown>
  | { error: { code: string; message: string } };

async function asLibraryRecord(root: string, doc: LibraryDocument): Promise<Record<string, unknown>> {
  const live = await liveAreaSlugs(root);
  return {
    type: "library",
    id: doc.id,
    title: doc.title,
    bodyMarkdown: doc.bodyMarkdown,
    // A locked or archived area is invisible to every read, so its tag is not
    // named on the record the companion reads either. The stored note keeps the
    // tag (libraryUpdate must not strip it); only this view drops it.
    domainSlugs: doc.domainSlugs.filter((slug) => live.has(slug)),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    locked: doc.locked,
  };
}

function asDoctrineRecord(doc: DoctrineDocument, domainSlug: string): Record<string, unknown> {
  return {
    type: "doctrine",
    domainSlug,
    kind: doc.kind,
    title: doc.title,
    bodyMarkdown: doc.bodyMarkdown,
    locked: doc.locked,
    updatedAt: doc.updatedAt,
  };
}

export async function executeDocumentTool(
  root: string,
  actor: Actor,
  name: string,
  args: Record<string, unknown>,
): Promise<DocumentToolResult> {
  switch (name) {
    case "list_documents": {
      const domainsResult = await listDomains(root);
      if (!domainsResult.ok) {
        return { error: { code: "MALFORMED", message: domainsResult.error } };
      }
      const libResult = await libraryList(root);
      const records: Record<string, unknown>[] = [];
      if (libResult.ok) {
        for (const rec of libResult.value.records) {
          records.push(await asLibraryRecord(root, rec));
        }
      }
      for (const domain of domainsResult.value) {
        // Locked areas do not exist for the companion either: their doctrine is
        // not a document it can read or list.
        if (!isLiveAreaMeta(domain.meta)) continue;
        for (const kind of DOCTRINE_ORDER) {
          const doc = await getDocument(root, domain.slug, kind);
          if (doc.ok) {
            records.push(asDoctrineRecord(doc.value, domain.slug));
          }
        }
      }
      return { records };
    }

    case "get_document": {
      const id = args.id;
      if (typeof id === "string" && id.length > 0) {
        const libResult = await libraryGet(root, id);
        if (!libResult.ok) {
          // A project id and a library id are both filenames, so a caller that
          // holds one and reaches for get_document gets "Document not found"
          // with no way forward. Name the right tool instead: the id is real, it
          // is just not a document.
          const project = await projectGet(root, id);
          if (project.ok) {
            return {
              error: {
                code: "MALFORMED",
                message:
                  `${JSON.stringify(project.value.title)} is a Project, not a document. ` +
                  `Call get_project with id ${id}.`,
              },
            };
          }
          return { error: { code: "MALFORMED", message: libResult.error } };
        }
        return await asLibraryRecord(root, libResult.value);
      }
      const domainSlug = args.domainSlug;
      const kind = args.kind;
      if (typeof domainSlug !== "string" || typeof kind !== "string") {
        return { error: { code: "MALFORMED", message: "domainSlug and kind are required" } };
      }
      if (!isDocumentKind(kind)) {
        return { error: { code: "MALFORMED", message: `Unknown document kind: ${kind}` } };
      }
      if (!(await isDomainLive(root, domainSlug))) {
        return { error: { code: "NOT_FOUND", message: `Document not found: ${domainSlug}/${kind}` } };
      }
      const docResult = await getDocument(root, domainSlug, kind);
      if (!docResult.ok) {
        return { error: { code: "MALFORMED", message: docResult.error } };
      }
      return asDoctrineRecord(docResult.value, domainSlug);
    }

    case "create_library_document": {
      const title = args.title;
      if (typeof title !== "string" || !title.trim()) {
        return { error: { code: "MALFORMED", message: "title is required" } };
      }
      const body = typeof args.body === "string" ? args.body : "";
      const domainSlugs =
        Array.isArray(args.domainSlugs) && args.domainSlugs.every((s) => typeof s === "string")
          ? args.domainSlugs
          : undefined;
      if (actor.type === "agent") {
        // An agent proposes a new note; the markdown file is created on approve.
        const id = randomUUID();
        const decisionResult = await createDecision(root, {
          target: { type: "library", id },
          proposedTitle: title,
          proposedBodyMarkdown: body,
          domainSlugs,
          actor,
        });
        if (!decisionResult.ok) {
          return { error: { code: "MALFORMED", message: decisionResult.error } };
        }
        return { decisionId: decisionResult.value.id, status: decisionResult.value.status };
      }
      const created = await libraryCreate(root, { title, bodyMarkdown: body, domainSlugs }, actor);
      if (!created.ok) {
        return { error: { code: "MALFORMED", message: created.error } };
      }
      return { record: await asLibraryRecord(root, created.value) };
    }

    case "update_document": {
      // A library note's domain list is part of the note the operator sees, so an
      // agent may propose it alongside a title and body. Not doctrine: its one
      // area comes from the target, and the tool says so rather than silently
      // dropping the argument.
      const domainSlugsArg = args.domainSlugs;
      let requestedDomainSlugs: string[] | undefined;
      if (domainSlugsArg !== undefined) {
        if (
          !Array.isArray(domainSlugsArg) ||
          !domainSlugsArg.every((slug) => typeof slug === "string")
        ) {
          return {
            error: { code: "MALFORMED", message: "domainSlugs must be an array of strings" },
          };
        }
        requestedDomainSlugs = domainSlugsArg;
      }
      const id = args.id;
      if (typeof id === "string" && id.length > 0) {
        const libResult = await libraryGet(root, id);
        if (!libResult.ok) {
          return { error: { code: "MALFORMED", message: libResult.error } };
        }
        const patch: LibraryUpdatePatch = {};
        if (typeof args.title === "string" && args.title.trim()) patch.title = args.title;
        if (typeof args.body === "string") patch.bodyMarkdown = args.body;
        if (requestedDomainSlugs !== undefined) {
          const nextDomains = uniqueDomains(requestedDomainSlugs);
          if (!sameDomains(nextDomains, libResult.value.domainSlugs)) {
            patch.domainSlugs = nextDomains;
          }
        }
        if (
          patch.title === undefined &&
          patch.bodyMarkdown === undefined &&
          patch.domainSlugs === undefined
        ) {
          return { error: { code: "MALFORMED", message: "No changes provided" } };
        }
        if (actor.type === "agent") {
          // An agent proposes the change; libraryUpdate is what approve ends up
          // equivalent to, and it stays off this path.
          const existing = libResult.value;
          const decisionResult = await createDecision(root, {
            target: { type: "library", id },
            proposedTitle: patch.title ?? existing.title,
            previousTitle: existing.title,
            proposedBodyMarkdown: patch.bodyMarkdown ?? existing.bodyMarkdown,
            previousBodyMarkdown: existing.bodyMarkdown,
            ...(patch.domainSlugs !== undefined
              ? { proposedDomainSlugs: patch.domainSlugs }
              : {}),
            actor,
          });
          if (!decisionResult.ok) {
            return { error: { code: "MALFORMED", message: decisionResult.error } };
          }
          return { decisionId: decisionResult.value.id, status: decisionResult.value.status };
        }
        const updated = await libraryUpdate(root, id, patch, actor);
        if (!updated.ok) {
          return { error: { code: "MALFORMED", message: updated.error } };
        }
        return { record: await asLibraryRecord(root, updated.value) };
      }

      const domainSlug = args.domainSlug;
      const kind = args.kind;
      if (typeof domainSlug !== "string" || typeof kind !== "string") {
        return { error: { code: "MALFORMED", message: "domainSlug and kind are required" } };
      }
      if (!isDocumentKind(kind)) {
        return { error: { code: "MALFORMED", message: `Unknown document kind: ${kind}` } };
      }
      if (requestedDomainSlugs !== undefined) {
        return {
          error: {
            code: "MALFORMED",
            message:
              "domainSlugs only applies to a library note; a doctrine document's area comes from domainSlug",
          },
        };
      }
      const current = await getDocument(root, domainSlug, kind);
      if (!current.ok) {
        return { error: { code: "MALFORMED", message: current.error } };
      }
      const proposedTitle =
        typeof args.title === "string" && args.title.trim() ? args.title : current.value.title;
      const proposedBodyMarkdown = typeof args.body === "string" ? args.body : current.value.bodyMarkdown;
      if (proposedTitle === current.value.title && proposedBodyMarkdown === current.value.bodyMarkdown) {
        return { error: { code: "MALFORMED", message: "No changes provided" } };
      }
      if (actor.type === "agent") {
        // An agent always proposes, whether or not the document is locked.
        const decisionResult = await createDecision(root, {
          target: { type: "doctrine", domainSlug, kind },
          proposedTitle,
          previousTitle: current.value.title,
          proposedBodyMarkdown,
          previousBodyMarkdown: current.value.bodyMarkdown,
          actor,
        });
        if (!decisionResult.ok) {
          return { error: { code: "MALFORMED", message: decisionResult.error } };
        }
        return { decisionId: decisionResult.value.id, status: decisionResult.value.status };
      }
      if (!current.value.locked) {
        const updated = await saveDocument(root, domainSlug, kind, proposedBodyMarkdown, proposedTitle, actor);
        if (!updated.ok) {
          return { error: { code: "MALFORMED", message: updated.error } };
        }
        return { record: asDoctrineRecord(updated.value, domainSlug) };
      }
      const decisionResult = await createDecision(root, {
        target: { type: "doctrine", domainSlug, kind },
        proposedTitle,
        previousTitle: current.value.title,
        proposedBodyMarkdown,
        previousBodyMarkdown: current.value.bodyMarkdown,
        actor,
      });
      if (!decisionResult.ok) {
        return { error: { code: "MALFORMED", message: decisionResult.error } };
      }
      return { decisionId: decisionResult.value.id, status: decisionResult.value.status };
    }

    case "get_doctrine_history": {
      const domainSlug = args.domainSlug;
      const kind = args.kind;
      if (typeof domainSlug !== "string" || typeof kind !== "string") {
        return { error: { code: "MALFORMED", message: "domainSlug and kind are required" } };
      }
      if (!isDocumentKind(kind)) {
        return { error: { code: "MALFORMED", message: `Unknown document kind: ${kind}` } };
      }
      if (!(await isDomainLive(root, domainSlug))) {
        return {
          error: {
            code: "NOT_FOUND",
            message: `Document not found: ${domainSlug}/${kind}`,
          },
        };
      }
      const historyResult = await listDoctrineRevisions(root, domainSlug, kind);
      if (!historyResult.ok) {
        return { error: { code: "MALFORMED", message: historyResult.error } };
      }
      return { domainSlug, kind, revisions: historyResult.value };
    }

    default:
      return { error: { code: "MALFORMED", message: "Unknown tool" } };
  }
}

/** The vault's domain rule, applied to an argument before it is compared or written. */
function uniqueDomains(slugs: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of slugs) {
    const slug = raw.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

/** Same tags in any order: an argument that changes nothing files no Decision. */
function sameDomains(a: string[], b: string[]): boolean {
  const left = uniqueDomains(a);
  const right = uniqueDomains(b);
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((slug) => rightSet.has(slug));
}

function isDocumentKind(kind: string): kind is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(kind);
}
