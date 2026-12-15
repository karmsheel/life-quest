import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWriteFile } from "./atomic-write.ts";
import { chatQuestionsFromUnknown, parseChatQuestionsPatch } from "./chat-questions.ts";
import {
  decisionInboxFromUnknown,
  parseDecisionInboxPatch,
} from "./decision-inbox.ts";
import { vaultPaths } from "./paths.ts";
import { isWeekStartDay } from "./period.ts";
import {
  parseReviewAvailabilityPatch,
  reviewAvailabilityFromUnknown,
} from "./review-availability.ts";
import type { AgentHire, AgentScope, AutoApproveInsert, ChatQuestion, Result, VaultSettings, WeekStartDay } from "./types.ts";

type AgentsFile = { hires: AgentHire[] };

async function readAgentsFile(rootPath: string): Promise<AgentsFile> {
  const paths = vaultPaths(rootPath);
  try {
    const raw = await fs.readFile(paths.agentsJson, "utf8");
    const parsed = JSON.parse(raw) as { hires?: AgentHire[] };
    return { hires: Array.isArray(parsed.hires) ? parsed.hires : [] };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { hires: [] };
    }
    throw e;
  }
}

async function writeAgentsFile(rootPath: string, data: AgentsFile): Promise<void> {
  const paths = vaultPaths(rootPath);
  await atomicWriteFile(paths.agentsJson, `${JSON.stringify(data, null, 2)}\n`);
}

export async function listAgents(rootPath: string): Promise<Result<AgentHire[]>> {
  try {
    const data = await readAgentsFile(rootPath);
    return { ok: true, value: data.hires };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function hireAgent(
  rootPath: string,
  input: Omit<AgentHire, "id" | "status" | "createdAt" | "dismissedAt">,
): Promise<Result<AgentHire>> {
  try {
    const hermesAgentId = input.hermesAgentId?.trim();
    if (!hermesAgentId) {
      return { ok: false, error: "hermesAgentId is required" };
    }
    const name = input.name?.trim();
    if (!name) {
      return { ok: false, error: "name is required" };
    }

    const data = await readAgentsFile(rootPath);
    const now = new Date().toISOString();
    const domainSlugs = normaliseDomainSlugs(input.domainSlugs);
    // `domainSlug` stays the single-area field the older readers use, and it is
    // derived from the list so the two can never disagree.
    const domainSlug = domainSlugs[0] ?? trimOrNull(input.domainSlug);
    const hire: AgentHire = {
      id: randomUUID(),
      hermesAgentId,
      name,
      roleLabel: input.roleLabel ?? null,
      domainSlug,
      ...(domainSlugs.length > 0 ? { domainSlugs } : {}),
      status: "active",
      createdAt: now,
      dismissedAt: null,
    };
    data.hires.push(hire);
    await writeAgentsFile(rootPath, data);
    return { ok: true, value: hire };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** What a hire's operator-editable fields may be changed to. */
export type AgentHirePatch = {
  name?: string;
  roleLabel?: string | null;
  domainSlug?: string | null;
  domainSlugs?: string[];
};

/**
 * Change one hire's name, role label or areas.
 *
 * The two area fields are kept consistent whichever one the caller sends: an
 * explicit `domainSlugs` wins and sets `domainSlug` to its first entry, and a
 * lone `domainSlug` becomes the whole list. That is the only way a hire written
 * by the old one-area shape and one written by the multi-area picker can be read
 * back by both.
 */
export async function updateAgent(
  rootPath: string,
  id: string,
  patch: AgentHirePatch,
): Promise<Result<AgentHire>> {
  try {
    const data = await readAgentsFile(rootPath);
    const idx = data.hires.findIndex((h) => h.id === id);
    if (idx === -1) {
      return { ok: false, error: `Agent not found: ${id}` };
    }
    const existing = data.hires[idx]!;
    const next: AgentHire = { ...existing };

    if (patch.name !== undefined) {
      const name = typeof patch.name === "string" ? patch.name.trim() : "";
      if (!name) return { ok: false, error: "name is required" };
      next.name = name;
    }
    if (patch.roleLabel !== undefined) {
      next.roleLabel = trimOrNull(patch.roleLabel);
    }
    if (patch.domainSlugs !== undefined) {
      const slugs = normaliseDomainSlugs(patch.domainSlugs);
      if (slugs.length > 0) next.domainSlugs = slugs;
      else delete next.domainSlugs;
      next.domainSlug = slugs[0] ?? null;
    } else if (patch.domainSlug !== undefined) {
      const slug = trimOrNull(patch.domainSlug);
      if (slug === null) delete next.domainSlugs;
      else next.domainSlugs = [slug];
      next.domainSlug = slug;
    }

    data.hires[idx] = next;
    await writeAgentsFile(rootPath, data);
    return { ok: true, value: next };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** A trimmed string, or null when there is nothing left after trimming. */
function trimOrNull(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed : null;
}

/** Area slugs, trimmed and deduplicated, with empty entries dropped. */
function normaliseDomainSlugs(value: string[] | null | undefined): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const slug = typeof entry === "string" ? entry.trim() : "";
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

export async function dismissAgent(
  rootPath: string,
  id: string,
): Promise<Result<AgentHire>> {
  try {
    const data = await readAgentsFile(rootPath);
    const idx = data.hires.findIndex((h) => h.id === id);
    if (idx === -1) {
      return { ok: false, error: `Agent not found: ${id}` };
    }
    const existing = data.hires[idx]!;
    if (existing.status === "dismissed") {
      return { ok: false, error: `Agent is already dismissed: ${id}` };
    }
    const now = new Date().toISOString();
    const updated: AgentHire = {
      ...existing,
      status: "dismissed",
      dismissedAt: now,
    };
    data.hires[idx] = updated;
    await writeAgentsFile(rootPath, data);
    return { ok: true, value: updated };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Accept only http(s) Hermes gateway URLs (blocks file:, javascript:, etc.). */
export function isHttpOrHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function countMdFiles(dir: string): Promise<number> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && e.name.endsWith(".md")).length;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw e;
  }
}

export async function countWeeklyVaultFiles(rootPath: string): Promise<number> {
  const paths = vaultPaths(rootPath);
  const reviews = await countWeeklyReviewPeriods(paths.reviewsCadenceDir("weekly"));
  const planning = await countMdFiles(paths.planningCadenceDir("weekly"));
  return reviews + planning;
}

/**
 * Weekly review periods, whichever layout they are in: a notebook directory
 * (one holding review.json) is one period, and a compatibility-release `.md`
 * file that the migration has not reached is one period too. Counting the
 * directory's page files instead would inflate the count by one per area.
 */
async function countWeeklyReviewPeriods(dir: string): Promise<number> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw e;
  }
  let count = 0;
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      count += 1;
      continue;
    }
    if (!entry.isDirectory()) continue;
    try {
      await fs.access(path.join(dir, entry.name, "review.json"));
      count += 1;
    } catch {
      // A directory without a manifest is not a review period; leave it out.
    }
  }
  return count;
}

export function autoApproveInsertsFromUnknown(value: unknown): AutoApproveInsert[] {
  if (!Array.isArray(value)) return [];
  const out: AutoApproveInsert[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const domainSlug = (entry as { domainSlug?: unknown }).domainSlug;
    const databaseId = (entry as { databaseId?: unknown }).databaseId;
    if (typeof domainSlug !== "string" || !domainSlug.trim()) continue;
    if (typeof databaseId !== "string" || !databaseId.trim()) continue;
    const key = `${domainSlug}\0${databaseId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ domainSlug, databaseId });
  }
  return out;
}

function parseAutoApprovePatch(value: unknown): Result<AutoApproveInsert[]> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "autoApproveInserts must be an array" };
  }
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "autoApproveInserts entry must have domainSlug and databaseId" };
    }
    const domainSlug = (entry as { domainSlug?: unknown }).domainSlug;
    const databaseId = (entry as { databaseId?: unknown }).databaseId;
    if (typeof domainSlug !== "string" || !domainSlug.trim()) {
      return { ok: false, error: "autoApproveInserts entry must have domainSlug and databaseId" };
    }
    if (typeof databaseId !== "string" || !databaseId.trim()) {
      return { ok: false, error: "autoApproveInserts entry must have domainSlug and databaseId" };
    }
  }
  return { ok: true, value: autoApproveInsertsFromUnknown(value) };
}

export async function readAutoApproveInserts(rootPath: string): Promise<AutoApproveInsert[]> {
  try {
    const raw = await fs.readFile(vaultPaths(rootPath).settingsJson, "utf8");
    const parsed = JSON.parse(raw) as { autoApproveInserts?: unknown };
    return autoApproveInsertsFromUnknown(parsed.autoApproveInserts);
  } catch {
    return [];
  }
}

/**
 * Validate the stored scopes.
 *
 * A malformed entry is dropped rather than failing the whole settings write: a
 * scope list is configuration, and one bad row must not make the vault's other
 * settings unsavable.
 */
export function agentScopesFromUnknown(value: unknown): AgentScope[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: AgentScope[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as { agentId?: unknown; domains?: unknown; defaultFor?: unknown };
    const agentId = typeof entry.agentId === "string" ? entry.agentId.trim() : "";
    if (!agentId || seen.has(agentId)) continue;
    const clean = (list: unknown): string[] =>
      Array.isArray(list)
        ? Array.from(
            new Set(
              list.filter(
                (slug): slug is string => typeof slug === "string" && slug.trim() !== "",
              ),
            ),
          )
        : [];
    const domains = clean(entry.domains);
    const defaultFor = clean(entry.defaultFor).filter((slug) => domains.length === 0 || domains.includes(slug));
    seen.add(agentId);
    out.push({ agentId, domains, defaultFor });
  }
  return out;
}

export async function updateSettings(
  rootPath: string,
  patch: Partial<VaultSettings>,
): Promise<Result<VaultSettings>> {
  try {
    const paths = vaultPaths(rootPath);
    let current: VaultSettings;
    try {
      const raw = await fs.readFile(paths.settingsJson, "utf8");
      current = JSON.parse(raw) as VaultSettings;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        return { ok: false, error: "settings.json not found" };
      }
      throw e;
    }

    const currentWeekStart: WeekStartDay =
      current.weekStartDay === "sunday" || current.weekStartDay === "monday"
        ? current.weekStartDay
        : "monday";
    const currentInserts = autoApproveInsertsFromUnknown(current.autoApproveInserts);
    const currentQuestions: ChatQuestion[] = chatQuestionsFromUnknown(
      current.chatQuestions,
    );
    // `next` is rebuilt from named fields rather than spread from `current`, so
    // every field this function does not know about is dropped on the next
    // unrelated write. The new switches therefore have to be carried through
    // explicitly, normalized so a legacy vault gains the defaults.
    const currentInbox = decisionInboxFromUnknown(current.decisionInbox);
    // The review windows are the other new settings block: carried through the
    // explicit rebuild below so an unrelated write does not drop it, and
    // normalized so a legacy vault gains the defaults on its first save.
    const currentAvailability = reviewAvailabilityFromUnknown(
      current.reviewAvailability,
    );
    const currentScopes = agentScopesFromUnknown(current.agentScopes);
    const next: VaultSettings = {
      hermesBaseUrl:
        patch.hermesBaseUrl !== undefined ? patch.hermesBaseUrl : current.hermesBaseUrl,
      theme: patch.theme !== undefined ? patch.theme : current.theme,
      weekStartDay: currentWeekStart,
      autoApproveInserts: currentInserts,
      chatQuestions: currentQuestions,
      decisionInbox: currentInbox,
      reviewAvailability: currentAvailability,
      agentScopes: currentScopes,
    };

    if (patch.hermesBaseUrl !== undefined) {
      const trimmed = String(patch.hermesBaseUrl).trim().replace(/\/$/, "");
      if (!trimmed) {
        return { ok: false, error: "Hermes base URL must not be empty" };
      }
      if (!isHttpOrHttpsUrl(trimmed)) {
        return {
          ok: false,
          error: `Hermes base URL must be http(s): ${patch.hermesBaseUrl}`,
        };
      }
      next.hermesBaseUrl = trimmed;
    }

    if (patch.theme !== undefined) {
      if (next.theme !== "system" && next.theme !== "light" && next.theme !== "dark") {
        return { ok: false, error: `Invalid theme: ${String(patch.theme)}` };
      }
    }

    if (patch.weekStartDay !== undefined) {
      if (!isWeekStartDay(patch.weekStartDay)) {
        return { ok: false, error: `Invalid weekStartDay: ${String(patch.weekStartDay)}` };
      }
      if (patch.weekStartDay !== currentWeekStart) {
        const n = await countWeeklyVaultFiles(rootPath);
        if (n > 0) {
          return {
            ok: false,
            error: `Cannot change week start while ${n} weekly review/planning file(s) exist.`,
          };
        }
      }
      next.weekStartDay = patch.weekStartDay;
    }

    if (patch.autoApproveInserts !== undefined) {
      const parsedInserts = parseAutoApprovePatch(patch.autoApproveInserts);
      if (!parsedInserts.ok) return parsedInserts;
      next.autoApproveInserts = parsedInserts.value;
    }

    if (patch.chatQuestions !== undefined) {
      const parsedQuestions = parseChatQuestionsPatch(patch.chatQuestions);
      if (!parsedQuestions.ok) return parsedQuestions;
      next.chatQuestions = parsedQuestions.value;
    }

    if (patch.agentScopes !== undefined) {
      next.agentScopes = agentScopesFromUnknown(patch.agentScopes);
    }

    if (patch.decisionInbox !== undefined) {
      // Merge the patch over the value already stored, not over the defaults:
      // a caller that writes one switch (the settings page sends both, but the
      // IPC channel is public) must not silently reset the other to its default
      // and undo a choice the operator made. Field types are still validated on
      // the merged object, so a hand-edited string is refused.
      const parsedInbox = parseDecisionInboxPatch({
        ...currentInbox,
        ...patch.decisionInbox,
      });
      if (!parsedInbox.ok) return parsedInbox;
      next.decisionInbox = parsedInbox.value;
    }

    if (patch.reviewAvailability !== undefined) {
      // Same merge rule, one level deeper: a patch may carry only the daily
      // window (the settings page saves the single cadence it edited), and the
      // other four have to keep what is stored rather than snap back to the
      // defaults. The parser merges over `currentAvailability` and validates
      // the merged windows, so a partial edit cannot smuggle in a bad value.
      const parsedAvailability = parseReviewAvailabilityPatch(
        patch.reviewAvailability,
        currentAvailability,
      );
      if (!parsedAvailability.ok) return parsedAvailability;
      next.reviewAvailability = parsedAvailability.value;
    }

    await atomicWriteFile(paths.settingsJson, `${JSON.stringify(next, null, 2)}\n`);
    return { ok: true, value: next };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
