import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { atomicWriteFile } from "./atomic-write.ts";
import { appendLog } from "./log.ts";
import { assertNoSymlinkLeaf, assertPhysicalContainment } from "./paths.ts";
import {
  PAGE_BLOCK_KINDS,
  METRIC_AGGS,
  CHART_TYPES,
  type Actor,
  type PageBlock,
  type PageBlockKind,
  type PageListEntry,
  type PageRecord,
  type PageWriteResult,
  type Result,
} from "./types.ts";
import { isDomainLive, liveAreaSlugs, openLiveDomain } from "./area-fence.ts";
import { withPageLock } from "./page-lock.ts";
import { withPinBoardLock } from "./pin-lock.ts";
import { parseScriptSource } from "./script-block.ts";

// The three predicates below read a block field that arrives as `unknown` —
// a page's blocks are operator/agent-authored JSON — so each one takes the raw
// value and answers both "is this one of ours" and "what type is it" at once.
function isPageBlockKind(kind: unknown): kind is PageBlockKind {
  return typeof kind === "string" && (PAGE_BLOCK_KINDS as readonly string[]).includes(kind);
}

function isMetricAgg(agg: unknown): agg is "sum" | "count" | "last" {
  return typeof agg === "string" && (METRIC_AGGS as readonly string[]).includes(agg);
}

function isChartType(t: unknown): t is "bar" | "line" {
  return typeof t === "string" && (CHART_TYPES as readonly string[]).includes(t);
}

function isValidDate(s: string | null): boolean {
  if (s === null) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function validateBlocks(
  blocks: unknown,
  registry: { databases: Array<{ id: string; columns: Array<{ id: string }> }> } | null,
): Result<PageBlock[]> {
  if (!Array.isArray(blocks)) {
    return { ok: false, error: "blocks must be an array" };
  }
  let dateRangeCount = 0;
  for (const raw of blocks) {
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "block must be an object" };
    }
    const b = raw as Record<string, unknown>;
    if (typeof b.id !== "string" || !b.id) {
      return { ok: false, error: "block id is required" };
    }
    if (!isPageBlockKind(b.kind)) {
      return { ok: false, error: `Unknown block kind: ${String(b.kind)}` };
    }
    if (b.kind === "date-range") {
      dateRangeCount++;
      if (dateRangeCount > 1) {
        return { ok: false, error: "At most one date-range block per page" };
      }
      if (!isValidDate(b.start as string | null) || !isValidDate(b.end as string | null)) {
        return { ok: false, error: "date-range start/end must be YYYY-MM-DD or null" };
      }
      if (b.start !== null && b.end !== null && (b.start as string) > (b.end as string)) {
        return { ok: false, error: "date-range start must be <= end" };
      }
    }
    if (b.kind === "markdown") {
      if (typeof b.markdown !== "string") {
        return { ok: false, error: "markdown block requires markdown string" };
      }
    }
    if (b.kind === "bound-table") {
      if (typeof b.databaseId !== "string" || !b.databaseId) {
        return { ok: false, error: "bound-table requires databaseId" };
      }
      if (registry) {
        if (!registry.databases.some((d) => d.id === b.databaseId)) {
          return { ok: false, error: `Database not found: ${b.databaseId}` };
        }
      }
    }
    if (b.kind === "metric") {
      if (typeof b.databaseId !== "string" || !b.databaseId) {
        return { ok: false, error: "metric requires databaseId" };
      }
      if (typeof b.columnId !== "string" || !b.columnId) {
        return { ok: false, error: "metric requires columnId" };
      }
      if (!isMetricAgg(b.agg)) {
        return { ok: false, error: `Invalid metric agg: ${String(b.agg)}` };
      }
      if (registry) {
        const db = registry.databases.find((d) => d.id === b.databaseId);
        if (!db) return { ok: false, error: `Database not found: ${b.databaseId}` };
        if (!db.columns.some((c) => c.id === b.columnId)) {
          return { ok: false, error: `Column not found: ${b.columnId}` };
        }
      }
      if (b.convertToZar !== undefined && typeof b.convertToZar !== "boolean") {
        return { ok: false, error: "convertToZar must be boolean" };
      }
    }
    if (b.kind === "chart") {
      if (!isChartType(b.chartType)) {
        return { ok: false, error: `Invalid chart type: ${String(b.chartType)}` };
      }
      if (typeof b.databaseId !== "string" || !b.databaseId) {
        return { ok: false, error: "chart requires databaseId" };
      }
      if (typeof b.xColumnId !== "string" || !b.xColumnId) {
        return { ok: false, error: "chart requires xColumnId" };
      }
      if (typeof b.yColumnId !== "string" || !b.yColumnId) {
        return { ok: false, error: "chart requires yColumnId" };
      }
      if (registry) {
        const db = registry.databases.find((d) => d.id === b.databaseId);
        if (!db) return { ok: false, error: `Database not found: ${b.databaseId}` };
        if (!db.columns.some((c) => c.id === b.xColumnId)) {
          return { ok: false, error: `Column not found: ${b.xColumnId}` };
        }
        if (!db.columns.some((c) => c.id === b.yColumnId)) {
          return { ok: false, error: `Column not found: ${b.yColumnId}` };
        }
      }
    }
    // goal-progress, deadline, budget-vs-actual, net-worth have no extra fields to validate
    if (b.kind === "script") {
      if (typeof b.name !== "string" || !b.name.trim()) {
        return { ok: false, error: "script block requires a non-empty name" };
      }
      if (typeof b.source !== "string") {
        return { ok: false, error: "script block requires a source string" };
      }
      const parsed = parseScriptSource(b.source);
      if (!parsed.ok) {
        return { ok: false, error: `script block source invalid: ${parsed.error}` };
      }
    }
    if (b.kind === "scenario-compare") {
      if (typeof b.assumptionSetId !== "string" || !(b.assumptionSetId as string).trim()) {
        return { ok: false, error: "scenario-compare requires a non-empty assumptionSetId" };
      }
      if (b.compareSetId !== undefined && b.compareSetId !== null) {
        if (typeof b.compareSetId !== "string" || !(b.compareSetId as string).trim()) {
          return { ok: false, error: "scenario-compare compareSetId must be a non-empty string" };
        }
      }
    }
    if (b.kind === "view-ref") {
      if (typeof b.viewId !== "string" || !b.viewId.trim()) {
        return { ok: false, error: "view-ref requires a non-empty viewId" };
      }
    }
    if (b.kind === "html") {
      if (typeof b.title !== "string" || !b.title.trim()) {
        return { ok: false, error: "html block requires a non-empty title" };
      }
      if (typeof b.html !== "string") {
        return { ok: false, error: "html block requires an html string" };
      }
      if (b.html.length > 256 * 1024) {
        return { ok: false, error: "html block source exceeds 256 KB limit" };
      }
      if (b.querySource !== undefined && b.querySource !== "") {
        if (typeof b.querySource !== "string") {
          return { ok: false, error: "html block querySource must be a string" };
        }
        const parsed = parseScriptSource(b.querySource);
        if (!parsed.ok) {
          return { ok: false, error: `html block querySource invalid: ${parsed.error}` };
        }
        if (parsed.value.fetches.length > 0) {
          return {
            ok: false,
            error: "html block querySource allows read-only SQL queries only (no fetches)",
          };
        }
      }
      if (b.height !== undefined) {
        if (typeof b.height !== "number" || !Number.isFinite(b.height) || b.height < 120 || b.height > 1600) {
          return { ok: false, error: "html block height must be a number between 120 and 1600" };
        }
      }
    }
  }
  return { ok: true, value: blocks as PageBlock[] };
}

/**
 * Script fetches are the operator's: an agent writing page blocks must not
 * smuggle a fetch URL onto a page for the operator's Run button to execute.
 */
function refuseAgentScriptFetches(blocks: PageBlock[], actor: Actor | undefined): Result<true> {
  if (actor?.type !== "agent") return { ok: true, value: true };
  for (const block of blocks) {
    if (block.kind !== "script") continue;
    const parsed = parseScriptSource(block.source);
    if (parsed.ok && parsed.value.fetches.length > 0) {
      return {
        ok: false,
        error:
          "Script fetches are the operator's: an agent may write read-only queries only.",
      };
    }
  }
  return { ok: true, value: true };
}

async function readRegistry(
  registryPath: string,
): Promise<{ databases: Array<{ id: string; columns: Array<{ id: string }> }> } | null> {
  try {
    await assertNoSymlinkLeaf(registryPath);
    const raw = await fs.readFile(registryPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.databases)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function readPageFile(filePath: string): Promise<PageRecord | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.id === "string" &&
      typeof parsed.domainSlug === "string" &&
      typeof parsed.title === "string" &&
      Array.isArray(parsed.blocks)
    ) {
      return parsed as PageRecord;
    }
    return null;
  } catch {
    return null;
  }
}

const PAGE_LIST_CONCURRENCY = 16;

/** Bounded parallel map preserving input order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      out[index] = await run(items[index]!, index);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return out;
}

export async function listPages(
  root: string,
  domainSlug?: string | null,
): Promise<Result<PageListEntry[]>> {
  try {
    const slugs: string[] =
      domainSlug == null ? [...(await liveAreaSlugs(root))] : [domainSlug];

    const areas = await mapLimit(slugs, PAGE_LIST_CONCURRENCY, async (slug) => {
      const area = await openLiveDomain(root, slug);
      if (!area.ok) return { slug, filePaths: [] as string[] };
      const paths = area.value.paths;
      try {
        // Validate the directory once per area instead of once per page file.
        await assertPhysicalContainment(root, paths.pagesDir, "read");
        const pageEntries = await fs.readdir(paths.pagesDir, { withFileTypes: true });
        const filePaths: string[] = [];
        for (const entry of pageEntries) {
          if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
          if (entry.isSymbolicLink()) continue;
          const pageId = entry.name.replace(/\.json$/, "");
          try {
            // The path builder enforces the page-id segment fence; an invalid
            // name is refused here and skipped like the old per-file check.
            filePaths.push(paths.page(pageId));
          } catch {
            // skipped: invalid page id
          }
        }
        return { slug, filePaths };
      } catch {
        // missing or invalid pages/ → that domain contributes []
        return { slug, filePaths: [] as string[] };
      }
    });

    const tasks = areas.flatMap(({ slug, filePaths }) =>
      filePaths.map((filePath) => ({ slug, filePath })),
    );
    const read = await mapLimit(tasks, PAGE_LIST_CONCURRENCY, async ({ slug, filePath }) => ({
      slug,
      page: await readPageFile(filePath),
    }));
    const entries: PageListEntry[] = [];
    for (const item of read) {
      if (item.page) entries.push({ domainSlug: item.slug, page: item.page });
    }

    return { ok: true, value: entries };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getPage(
  root: string,
  slug: string,
  pageId: string,
): Promise<Result<PageRecord>> {
  try {
    const area = await openLiveDomain(root, slug);
    if (!area.ok) return area;
    const filePath = area.value.paths.page(pageId);
    await assertPhysicalContainment(root, filePath, "read");
    const page = await readPageFile(filePath);
    if (!page) {
      return { ok: false, error: `Page not found: ${pageId}` };
    }
    return { ok: true, value: page };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function createPage(
  root: string,
  slug: string,
  input: { title: string; blocks?: PageBlock[]; icon?: string | null },
  actor?: Actor,
): Promise<Result<PageRecord>> {
  try {
    const title = input.title?.trim();
    if (!title) return { ok: false, error: "Page title is required" };
    const area = await openLiveDomain(root, slug);
    if (!area.ok) {
      return { ok: false, error: `Domain not found or archived: ${slug}` };
    }
    let blocks: PageBlock[] = [];
    if (input.blocks !== undefined) {
      const registry = await readRegistry(area.value.paths.registry);
      const validation = validateBlocks(input.blocks, registry);
      if (!validation.ok) return validation;
      const fetchesRefused = refuseAgentScriptFetches(validation.value, actor);
      if (!fetchesRefused.ok) return fetchesRefused;
      blocks = validation.value;
    }

    const pagesDir = area.value.paths.pagesDir;
    await fs.mkdir(pagesDir, { recursive: true });

    const now = new Date().toISOString();
    const page: PageRecord = {
      id: randomUUID(),
      domainSlug: slug,
      title,
      ...(input.icon !== undefined ? { icon: input.icon } : {}),
      blocks,
      createdAt: now,
      updatedAt: now,
    };

    const filePath = area.value.paths.page(page.id);
    await assertPhysicalContainment(root, filePath, "write");
    await atomicWriteFile(filePath, `${JSON.stringify(page, null, 2)}\n`);

    await appendLog(root, {
      domainSlug: slug,
      type: "page.created",
      summary: `Created page ${title}`,
      payload: { pageId: page.id, title, ...(actor ? { actor } : {}) },
      // The log feed reads the top-level actor for the attribution chip.
      actor: actor ?? null,
    });

    return { ok: true, value: page };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function updatePage(
  root: string,
  slug: string,
  pageId: string,
  input: {
    title?: string;
    blocks?: PageBlock[];
    appendBlocks?: PageBlock[];
    icon?: string | null;
  },
  actor: Actor,
  opts?: { directApply?: boolean },
): Promise<Result<PageWriteResult>> {
  // The read and the write are one critical section: every edit is a whole-file
  // read-modify-write, so two overlapping callers would otherwise each write a
  // page built from the same stale read and one edit would vanish.
  return withPageLock(root, slug, pageId, async () => {
    try {
      const area = await openLiveDomain(root, slug);
      if (!area.ok) return area;
      const filePath = area.value.paths.page(pageId);
      await assertPhysicalContainment(root, filePath, "read");
      const existing = await readPageFile(filePath);
      if (!existing) {
        return { ok: false, error: `Page not found: ${pageId}` };
      }

      // Validate blocks if provided. `appendBlocks` is merged here, inside the
      // lock, so two appends cannot both start from the same page snapshot.
      let blocks = existing.blocks;
      if (input.blocks !== undefined) {
        const registryPath = area.value.paths.registry;
        const registry = await readRegistry(registryPath);
        const validation = validateBlocks(input.blocks, registry);
        if (!validation.ok) return validation;
        const fetchesRefused = refuseAgentScriptFetches(validation.value, actor);
        if (!fetchesRefused.ok) return fetchesRefused;
        blocks = validation.value;
      }
      if (input.appendBlocks !== undefined) {
        const registryPath = area.value.paths.registry;
        const registry = await readRegistry(registryPath);
        const validation = validateBlocks(input.appendBlocks, registry);
        if (!validation.ok) return validation;
        const fetchesRefused = refuseAgentScriptFetches(validation.value, actor);
        if (!fetchesRefused.ok) return fetchesRefused;
        blocks = [...blocks, ...validation.value];
      }

      const title = input.title !== undefined ? input.title.trim() : existing.title;
      if (!title) return { ok: false, error: "Page title is required" };

      const now = new Date().toISOString();
      const updated: PageRecord = {
        ...existing,
        title,
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        blocks,
        updatedAt: now,
      };

      // Agent actor → create Decision unless directApply was requested
      if (actor.type === "agent" && !opts?.directApply) {
        const { createDecision } = await import("./decisions.ts");
        const decisionRes = await createDecision(root, {
          target: { type: "page", domainSlug: slug, pageId },
          proposedTitle: title,
          previousTitle: existing.title,
          proposedBodyMarkdown: JSON.stringify({ title, blocks }, null, 2),
          // The page as it stood when the proposal was filed: approval refuses if
          // the blocks moved since, exactly as a doctrine document does.
          previousBodyMarkdown: JSON.stringify(
            { title: existing.title, blocks: existing.blocks },
            null,
            2,
          ),
          actor,
        });
        if (!decisionRes.ok) return decisionRes;
        return { ok: true, value: { applied: false, decision: decisionRes.value } };
      }

      // User actor or direct-apply agent write → write file
      await assertPhysicalContainment(root, filePath, "write");
      await atomicWriteFile(filePath, `${JSON.stringify(updated, null, 2)}\n`);
      if (actor.type === "agent") {
        await appendLog(root, {
          domainSlug: slug,
          type: "page.updated",
          summary: `Updated page ${title}`,
          payload: { pageId, title, blockCount: blocks.length, actor },
          // The log feed reads the top-level actor for the attribution chip.
          actor,
        });
      }
      return { ok: true, value: { applied: true, page: updated } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

export async function deletePage(
  root: string,
  slug: string,
  pageId: string,
): Promise<Result<{ id: string }>> {
  return withPageLock(root, slug, pageId, async () => {
    try {
      const area = await openLiveDomain(root, slug);
      if (!area.ok) return area;
      const filePath = area.value.paths.page(pageId);
      await assertPhysicalContainment(root, filePath, "write");
      try {
        await fs.unlink(filePath);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
          return { ok: false, error: `Page not found: ${pageId}` };
        }
        throw e;
      }

      // Strip matching page pins from domain board and overview board. Each
      // board's read-filter-write is one section under the board lock, so a
      // concurrent save_view or arrange_dashboard cannot drop a pin (or be
      // dropped by this one).
      const { listPins, setPins, defaultPins } = await import("./pins.ts");

      // Domain board
      await withPinBoardLock(root, slug, async () => {
        const domainPinsRes = await listPins(root, slug);
        if (domainPinsRes.ok) {
          const remaining = domainPinsRes.value.filter(
            (p) => !(p.kind === "page" && p.domainSlug === slug && p.pageId === pageId),
          );
          if (remaining.length !== domainPinsRes.value.length) {
            await setPins(root, slug, remaining, { type: "user" });
          }
        }
      });

      // Overview board
      await withPinBoardLock(root, null, async () => {
        const overviewPinsRes = await listPins(root, null);
        if (overviewPinsRes.ok) {
          const remaining = overviewPinsRes.value.filter(
            (p) => !(p.kind === "page" && p.domainSlug === slug && p.pageId === pageId),
          );
          if (remaining.length !== overviewPinsRes.value.length) {
            await setPins(root, null, remaining, { type: "user" });
          }
        }
      });

      return { ok: true, value: { id: pageId } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
