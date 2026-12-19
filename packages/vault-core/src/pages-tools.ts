import { randomUUID } from "node:crypto";
import type { MapToolDef } from "./map/tools.ts";
import type { Actor, PageBlock } from "./types.ts";
import { createPage, getPage, listPages, updatePage } from "./pages.ts";
import { isDomainLive } from "./domain-databases.ts";

/**
 * Fort-Knox AGENT-03: pageId is concatenated into `domains/<slug>/pages/<id>.json`.
 * Reject any path separator, dot, or traversal before it reaches the filesystem.
 */
const PAGE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function pageIdOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return PAGE_ID.test(id) ? id : null;
}

/**
 * Normalize raw LLM-supplied blocks by ensuring each object has a string `id`.
 * Full semantic validation runs inside `createPage` / `updatePage`.
 */
function normalizeBlocks(raw: unknown): PageBlock[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return item as PageBlock;
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj.id === "string" && obj.id.trim()) {
      return obj as unknown as PageBlock;
    }
    return {
      ...obj,
      id: `blk-${randomUUID().slice(0, 8)}`,
    } as unknown as PageBlock;
  });
}

/**
 * The companion's page studio surface: read, create, and update pages directly.
 *
 * A page is an area-owned canvas made of ordered blocks — markdown prose, live
 * database tables/metrics/charts, saved views, finance reports, read-only SQL
 * scripts, and sandboxed live HTML artifacts (`kind: "html"`). Creates and
 * updates apply immediately and log the writer so the operator sees the new or
 * updated canvas right away and the companion names it in chat.
 *
 * The failure shape is the database tools' one ({ error: { code, message } }),
 * so a model reads one refusal vocabulary across the harness.
 */
export const PAGE_TOOL_DEFS: MapToolDef[] = [
  {
    name: "list_pages",
    description:
      "List pages in one live domain, or in every live domain when no domainSlug is " +
      "given. Each entry names its domain and carries the full page (id, title, blocks, " +
      "timestamps). Returns { pages, total }. Use get_page for one page.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: {
          type: "string",
          description: "Optional domain slug to limit results, e.g. 'health'.",
        },
      },
    },
  },
  {
    name: "get_page",
    description:
      "Read one page by domain slug and page id, including its blocks. Returns { page }. " +
      "Use list_pages first to learn the page ids in a domain.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string" },
        pageId: { type: "string" },
      },
      required: ["domainSlug", "pageId"],
    },
  },
  {
    name: "create_page",
    description:
      "Create a new page in a live domain, optionally populated with blocks (including live " +
      "sandboxed HTML artifacts). Applies immediately without filing a Decision — name the " +
      "created page in your reply. Block kinds: 'markdown' ({ markdown }), 'bound-table' " +
      "({ databaseId }), 'metric' ({ databaseId, columnId, agg }), 'date-range' ({ start, end }), " +
      "'chart' ({ chartType, databaseId, xColumnId, yColumnId }), 'view-ref' ({ viewId }), " +
      "'goal-progress', 'deadline', 'budget-vs-actual', 'net-worth', 'scenario-compare' " +
      "({ assumptionSetId, compareSetId? }), 'script' ({ name, source }), and 'html' " +
      "({ title, html, querySource?, height? }). For 'html' blocks, render self-contained HTML/CSS/JS " +
      "using the injected LifeQuest CSS variables (--background, --card, --foreground, --muted-foreground, " +
      "--primary, --border, --font-sans, --font-mono) so it matches day/night themes automatically; " +
      "if you provide read-only SQL in querySource (one SELECT or JSON { queries: [...] }), the host " +
      "executes it against the domain's SQLite database and injects live results as window.LIFEQUEST_DATA.",
    parameters: {
      type: "object",
      properties: {
        domainSlug: {
          type: "string",
          description: "Target live domain slug, e.g. 'financial', 'health', or 'life'.",
        },
        title: {
          type: "string",
          description: "Page title shown in the Pages catalog and header.",
        },
        icon: {
          type: "string",
          description: "Optional monochrome pixel glyph id (e.g. 'chart', 'coin', 'heart', 'book').",
        },
        blocks: {
          type: "array",
          description: "Optional ordered array of page blocks. Block ids are auto-generated if omitted.",
          items: { type: "object" },
        },
      },
      required: ["domainSlug", "title"],
    },
  },
  {
    name: "update_page",
    description:
      "Update an existing page's title, icon, or blocks. Applies immediately without filing a " +
      "Decision — name what changed in your reply. Pass mode='append' to append the given blocks " +
      "to the existing page instead of replacing the entire block list. Supports all block kinds " +
      "including live theme-aware 'html' artifact blocks ({ kind: 'html', title, html, querySource?, height? }).",
    parameters: {
      type: "object",
      properties: {
        domainSlug: { type: "string", description: "Domain slug that owns the page." },
        pageId: { type: "string", description: "Page id (letters, digits, dashes, underscores)." },
        title: { type: "string", description: "Optional new page title." },
        icon: { type: "string", description: "Optional pixel glyph id (or empty string to reset)." },
        blocks: {
          type: "array",
          description: "Optional array of blocks to replace or append.",
          items: { type: "object" },
        },
        mode: {
          type: "string",
          enum: ["replace", "append"],
          description: "Whether `blocks` replaces existing blocks (default) or appends to them.",
        },
      },
      required: ["domainSlug", "pageId"],
    },
  },
];

export type PageErrorCode = "NOT_FOUND" | "VALIDATION" | "FAILED";

export type PageToolResult =
  | Record<string, unknown>
  | { error: { code: PageErrorCode; message: string } };

function fail(code: PageErrorCode, message: string): PageToolResult {
  return { error: { code, message } };
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * Archived and absent domains are indistinguishable to the agent by design, as
 * in the database tools; the message names the slug. Checking here rather than
 * trusting listPages also stops the silent-empty trap: a read against a missing
 * domain would otherwise answer "this domain has no pages".
 */
async function requireLiveDomain(
  root: string,
  domainSlug: unknown,
): Promise<{ ok: true; slug: string } | { ok: false; result: PageToolResult }> {
  if (!isNonEmptyString(domainSlug)) {
    return { ok: false, result: fail("VALIDATION", "domainSlug is required") };
  }
  if (!(await isDomainLive(root, domainSlug))) {
    return {
      ok: false,
      result: fail(
        "NOT_FOUND",
        `Domain not found or archived: ${domainSlug}. It may not exist, or it may be archived.`,
      ),
    };
  }
  return { ok: true, slug: domainSlug };
}

export async function executePageTool(
  root: string,
  actor: Actor,
  name: string,
  args: Record<string, unknown>,
): Promise<PageToolResult> {
  switch (name) {
    case "list_pages": {
      let slug: string | null = null;
      if (args.domainSlug !== undefined && args.domainSlug !== null) {
        const live = await requireLiveDomain(root, args.domainSlug);
        if (!live.ok) return live.result;
        slug = live.slug;
      }
      const listed = await listPages(root, slug);
      if (!listed.ok) return fail("FAILED", listed.error);
      return { pages: listed.value, total: listed.value.length };
    }

    case "get_page": {
      const pageId = pageIdOf(args.pageId);
      if (!pageId) {
        return fail("VALIDATION", "pageId must be a valid page id (letters, digits, dashes, underscores)");
      }
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;
      const page = await getPage(root, live.slug, pageId);
      if (!page.ok) {
        return fail(/^Page not found/.test(page.error) ? "NOT_FOUND" : "FAILED", page.error);
      }
      return { page: page.value };
    }

    case "create_page": {
      if (!isNonEmptyString(args.title)) {
        return fail("VALIDATION", "title is required");
      }
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;

      let blocks: PageBlock[] | undefined;
      if (args.blocks !== undefined) {
        const normalized = normalizeBlocks(args.blocks);
        if (!normalized) {
          return fail("VALIDATION", "blocks must be an array");
        }
        blocks = normalized;
      }

      const icon =
        typeof args.icon === "string"
          ? args.icon.trim() || null
          : args.icon === null
            ? null
            : undefined;

      const created = await createPage(
        root,
        live.slug,
        { title: args.title, ...(blocks !== undefined ? { blocks } : {}), ...(icon !== undefined ? { icon } : {}) },
        actor,
      );
      if (!created.ok) {
        return fail("VALIDATION", created.error);
      }
      return { applied: true, page: created.value };
    }

    case "update_page": {
      const pageId = pageIdOf(args.pageId);
      if (!pageId) {
        return fail("VALIDATION", "pageId must be a valid page id (letters, digits, dashes, underscores)");
      }
      const live = await requireLiveDomain(root, args.domainSlug);
      if (!live.ok) return live.result;

      const existingRes = await getPage(root, live.slug, pageId);
      if (!existingRes.ok) {
        return fail(/^Page not found/.test(existingRes.error) ? "NOT_FOUND" : "FAILED", existingRes.error);
      }

      const mode = args.mode === "append" ? "append" : "replace";
      let blocks: PageBlock[] | undefined;
      if (args.blocks !== undefined) {
        const normalized = normalizeBlocks(args.blocks);
        if (!normalized) {
          return fail("VALIDATION", "blocks must be an array");
        }
        blocks = normalized;
      }

      const title = typeof args.title === "string" ? args.title : undefined;
      const icon =
        typeof args.icon === "string"
          ? args.icon.trim() || null
          : args.icon === null
            ? null
            : undefined;

      if (title === undefined && blocks === undefined && icon === undefined) {
        return fail("VALIDATION", "Provide at least one of title, icon, or blocks to update");
      }

      const updated = await updatePage(
        root,
        live.slug,
        pageId,
        {
          ...(title !== undefined ? { title } : {}),
          // An append is merged inside `updatePage`'s page lock: reading the
          // page here and passing the whole merged list would let two appends
          // start from the same snapshot and lose one of them.
          ...(blocks !== undefined && mode === "replace" ? { blocks } : {}),
          ...(blocks !== undefined && mode === "append" ? { appendBlocks: blocks } : {}),
          ...(icon !== undefined ? { icon } : {}),
        },
        actor,
        { directApply: true },
      );
      if (!updated.ok) {
        return fail("VALIDATION", updated.error);
      }
      return {
        applied: true,
        page: updated.value.applied ? updated.value.page : existingRes.value,
      };
    }

    default:
      return fail("VALIDATION", `Unknown page tool: ${name}`);
  }
}
