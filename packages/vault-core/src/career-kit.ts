import fs from "node:fs/promises";
import { atomicWriteFile } from "./atomic-write.ts";
import { appendLog } from "./log.ts";
import { vaultPaths, assertPhysicalContainment } from "./paths.ts";
import {
  ensureVaultDatabaseGitignore,
  listRows,
  openDomainSqlite,
  readRegistry,
  upsertRow,
  withRegistryLock,
} from "./domain-databases.ts";
import { createDomain, unlockDomain } from "./domains.ts";
import { isLiveAreaMeta } from "./domain-lens.ts";
import type {
  Actor,
  DatabaseColumn,
  DatabaseRow,
  DomainDatabaseRegistry,
  Result,
} from "./types.ts";

/**
 * Career skills book.
 *
 * A path is a direction (one of them is current). A skill is what the person
 * can do, learned once and shared across paths. The bar on the path–skill
 * link is the stage that path needs. A source is something they are studying.
 * A routine is the agent's procedure. A gap is not stored: it is a required
 * skill whose stage is still below that path's bar. Reading a source does
 * not move the stage.
 */

export const CAREER_KIT_ID = "career";
export const CAREER_DOMAIN_SLUG = "career";

export const CAREER_ARCHIVED_ERROR =
  "Career is archived. Unarchive it in Settings, then set up the book.";

export const CAREER_DB_IDS = {
  paths: "career:paths",
  skills: "career:skills",
  pathSkills: "career:path-skills",
  needs: "career:needs",
  sources: "career:sources",
  routines: "career:routines",
} as const;

export const PATH_STATUSES = ["current", "exploring", "parked"] as const;
export const SKILL_STAGES = ["spotted", "practicing", "can-do"] as const;
export const SOURCE_KINDS = ["tweet", "article", "video", "course", "other"] as const;
export const SOURCE_STATUSES = ["inbox", "studying", "absorbed"] as const;

export type PathStatus = (typeof PATH_STATUSES)[number];
export type SkillStage = (typeof SKILL_STAGES)[number];
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export type CareerPath = {
  id: string;
  name: string;
  status: PathStatus;
  summary: string;
  goalId: string;
};

export type CareerSkill = {
  id: string;
  name: string;
  stage: SkillStage;
  note: string;
};

export type CareerLink = {
  id: string;
  pathId: string;
  skillId: string;
  bar: SkillStage;
};

export type CareerNeed = {
  id: string;
  skillId: string;
  needsId: string;
};

export type CareerSource = {
  id: string;
  name: string;
  kind: SourceKind;
  url: string;
  pathId: string;
  skillId: string;
  status: SourceStatus;
  position: number;
};

export type CareerRoutine = {
  id: string;
  name: string;
  skillId: string;
  url: string;
  installed: boolean;
};

export type CareerGap = {
  pathId: string;
  skillId: string;
  skillName: string;
  stage: SkillStage;
  bar: SkillStage;
  deficit: number;
};

export type CareerBook = {
  installed: boolean;
  domainLive: boolean;
  archived: boolean;
  paths: CareerPath[];
  skills: CareerSkill[];
  links: CareerLink[];
  needs: CareerNeed[];
  sources: CareerSource[];
  routines: CareerRoutine[];
  gaps: CareerGap[];
  /** Furthest below the bar on the current path. Null when nothing is current. */
  nextGap: CareerGap | null;
};

export type CareerCommand =
  | { type: "install" }
  | { type: "createPath"; name: string; status?: PathStatus; summary?: string; goalId?: string }
  | { type: "setPathStatus"; id: string; status: PathStatus }
  | { type: "setPathSummary"; id: string; summary: string }
  | { type: "setPathGoal"; id: string; goalId: string }
  | { type: "createSkill"; name: string; stage?: SkillStage; note?: string }
  | { type: "setSkillStage"; id: string; stage: SkillStage }
  | { type: "linkSkill"; pathId: string; skillId: string; bar?: SkillStage }
  | { type: "setBar"; pathId: string; skillId: string; bar: SkillStage }
  | { type: "addNeed"; skillId: string; needsId: string }
  | {
      type: "addSource";
      name: string;
      kind: SourceKind;
      url?: string;
      pathId?: string;
      skillId?: string;
    }
  | { type: "setSourceStatus"; id: string; status: SourceStatus }
  | { type: "addRoutine"; name: string; skillId: string; url?: string }
  | { type: "setRoutineInstalled"; id: string; installed: boolean };

const STAGE_RANK: Record<SkillStage, number> = {
  spotted: 0,
  practicing: 1,
  "can-do": 2,
};

const AGENT_ROW_ERROR =
  "Agent writes go through the career databases. Propose the row there.";

type ColDef = {
  id: string;
  name: string;
  type: DatabaseColumn["type"];
  options?: string[];
  relationDatabaseId?: string;
};

const CAREER_DB_DEFS: Array<{ id: string; name: string; columns: ColDef[] }> = [
  {
    id: CAREER_DB_IDS.paths,
    name: "Paths",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "status", name: "status", type: "select", options: [...PATH_STATUSES] },
      { id: "summary", name: "summary", type: "text" },
      { id: "goal_id", name: "goal_id", type: "text" },
    ],
  },
  {
    id: CAREER_DB_IDS.skills,
    name: "Skills",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "stage", name: "stage", type: "select", options: [...SKILL_STAGES] },
      { id: "note", name: "note", type: "text" },
    ],
  },
  {
    id: CAREER_DB_IDS.pathSkills,
    name: "Path skills",
    columns: [
      { id: "path", name: "path", type: "relation", relationDatabaseId: CAREER_DB_IDS.paths },
      { id: "skill", name: "skill", type: "relation", relationDatabaseId: CAREER_DB_IDS.skills },
      { id: "bar", name: "bar", type: "select", options: [...SKILL_STAGES] },
    ],
  },
  {
    id: CAREER_DB_IDS.needs,
    name: "Needs",
    columns: [
      { id: "skill", name: "skill", type: "relation", relationDatabaseId: CAREER_DB_IDS.skills },
      { id: "needs", name: "needs", type: "relation", relationDatabaseId: CAREER_DB_IDS.skills },
    ],
  },
  {
    id: CAREER_DB_IDS.sources,
    name: "Sources",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "kind", name: "kind", type: "select", options: [...SOURCE_KINDS] },
      { id: "url", name: "url", type: "text" },
      { id: "path", name: "path", type: "relation", relationDatabaseId: CAREER_DB_IDS.paths },
      { id: "skill", name: "skill", type: "relation", relationDatabaseId: CAREER_DB_IDS.skills },
      { id: "status", name: "status", type: "select", options: [...SOURCE_STATUSES] },
      { id: "position", name: "position", type: "number" },
    ],
  },
  {
    id: CAREER_DB_IDS.routines,
    name: "Routines",
    columns: [
      { id: "name", name: "name", type: "text" },
      { id: "skill", name: "skill", type: "relation", relationDatabaseId: CAREER_DB_IDS.skills },
      { id: "url", name: "url", type: "text" },
      { id: "installed", name: "installed", type: "checkbox" },
    ],
  },
];

type AreaState = {
  exists: boolean;
  archived: boolean;
  live: boolean;
  installed: boolean;
};

function emptyBook(flags: Pick<CareerBook, "installed" | "domainLive" | "archived">): CareerBook {
  return {
    ...flags,
    paths: [],
    skills: [],
    links: [],
    needs: [],
    sources: [],
    routines: [],
    gaps: [],
    nextGap: null,
  };
}

function textOf(cells: Record<string, unknown>, key: string): string {
  const value = cells[key];
  return typeof value === "string" ? value : "";
}

function oneOf<T extends string>(value: string, options: readonly T[], fallback: T): T {
  return (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function fail(error: string): Result<never> {
  return { ok: false, error };
}

async function areaState(root: string): Promise<AreaState> {
  const paths = vaultPaths(root);
  let meta: { archivedAt?: string | null; unlockedAt?: string | null } | null = null;
  try {
    meta = JSON.parse(await fs.readFile(paths.domainJson(CAREER_DOMAIN_SLUG), "utf8")) as {
      archivedAt?: string | null;
      unlockedAt?: string | null;
    };
  } catch {
    meta = null;
  }
  const registry = await readRegistry(paths.domainRegistry(CAREER_DOMAIN_SLUG));
  const archived = meta?.archivedAt != null;
  return {
    exists: meta !== null,
    archived,
    live: meta !== null && isLiveAreaMeta(meta),
    installed: registry.installedKits.includes(CAREER_KIT_ID),
  };
}

function project(rows: DatabaseRow[]): CareerBook {
  const paths: CareerPath[] = [];
  const skills: CareerSkill[] = [];
  const links: CareerLink[] = [];
  const needs: CareerNeed[] = [];
  const sources: CareerSource[] = [];
  const routines: CareerRoutine[] = [];

  for (const row of rows) {
    const cells = row.cells;
    if (row.databaseId === CAREER_DB_IDS.paths) {
      paths.push({
        id: row.id,
        name: textOf(cells, "name"),
        status: oneOf(textOf(cells, "status"), PATH_STATUSES, "exploring"),
        summary: textOf(cells, "summary"),
        goalId: textOf(cells, "goal_id"),
      });
    } else if (row.databaseId === CAREER_DB_IDS.skills) {
      skills.push({
        id: row.id,
        name: textOf(cells, "name"),
        stage: oneOf(textOf(cells, "stage"), SKILL_STAGES, "spotted"),
        note: textOf(cells, "note"),
      });
    } else if (row.databaseId === CAREER_DB_IDS.pathSkills) {
      const pathId = textOf(cells, "path");
      const skillId = textOf(cells, "skill");
      if (!pathId || !skillId) continue;
      links.push({
        id: row.id,
        pathId,
        skillId,
        bar: oneOf(textOf(cells, "bar"), SKILL_STAGES, "can-do"),
      });
    } else if (row.databaseId === CAREER_DB_IDS.needs) {
      const skillId = textOf(cells, "skill");
      const needsId = textOf(cells, "needs");
      if (!skillId || !needsId) continue;
      needs.push({ id: row.id, skillId, needsId });
    } else if (row.databaseId === CAREER_DB_IDS.sources) {
      const position = cells.position;
      sources.push({
        id: row.id,
        name: textOf(cells, "name"),
        kind: oneOf(textOf(cells, "kind"), SOURCE_KINDS, "other"),
        url: textOf(cells, "url"),
        pathId: textOf(cells, "path"),
        skillId: textOf(cells, "skill"),
        status: oneOf(textOf(cells, "status"), SOURCE_STATUSES, "inbox"),
        position: typeof position === "number" && Number.isFinite(position) ? position : 0,
      });
    } else if (row.databaseId === CAREER_DB_IDS.routines) {
      const skillId = textOf(cells, "skill");
      if (!skillId) continue;
      routines.push({
        id: row.id,
        name: textOf(cells, "name"),
        skillId,
        url: textOf(cells, "url"),
        installed: cells.installed === true,
      });
    }
  }

  const statusRank: Record<PathStatus, number> = { current: 0, exploring: 1, parked: 2 };
  paths.sort(
    (a, b) => statusRank[a.status] - statusRank[b.status] || a.name.localeCompare(b.name),
  );
  skills.sort((a, b) => a.name.localeCompare(b.name));
  sources.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  routines.sort((a, b) => a.name.localeCompare(b.name));

  const skillById = new Map(skills.map((skill) => [skill.id, skill]));
  const gaps: CareerGap[] = [];
  for (const link of links) {
    const skill = skillById.get(link.skillId);
    if (!skill) continue;
    const deficit = STAGE_RANK[link.bar] - STAGE_RANK[skill.stage];
    if (deficit <= 0) continue;
    gaps.push({
      pathId: link.pathId,
      skillId: skill.id,
      skillName: skill.name,
      stage: skill.stage,
      bar: link.bar,
      deficit,
    });
  }
  const current = paths.find((path) => path.status === "current");
  const nextGap = current
    ? (gaps
        .filter((gap) => gap.pathId === current.id)
        .sort((a, b) => b.deficit - a.deficit || a.skillName.localeCompare(b.skillName))[0] ??
      null)
    : null;

  return {
    installed: true,
    domainLive: true,
    archived: false,
    paths,
    skills,
    links,
    needs,
    sources,
    routines,
    gaps,
    nextGap,
  };
}

async function loadRows(root: string): Promise<Result<DatabaseRow[]>> {
  const rows: DatabaseRow[] = [];
  for (const def of CAREER_DB_DEFS) {
    const listed = await listRows(root, CAREER_DOMAIN_SLUG, def.id);
    if (!listed.ok) return listed;
    rows.push(...listed.value);
  }
  return { ok: true, value: rows };
}

export async function readCareerBook(root: string): Promise<Result<CareerBook>> {
  const state = await areaState(root);
  if (!state.exists) return { ok: true, value: emptyBook({ installed: false, domainLive: false, archived: false }) };
  if (state.archived) {
    return { ok: true, value: emptyBook({ installed: state.installed, domainLive: false, archived: true }) };
  }
  if (!state.installed || !state.live) {
    return {
      ok: true,
      value: emptyBook({ installed: state.installed, domainLive: state.live, archived: false }),
    };
  }
  const rows = await loadRows(root);
  if (!rows.ok) return rows;
  return { ok: true, value: project(rows.value) };
}

function mergeColumns(existing: DatabaseColumn[], defs: ColDef[]): DatabaseColumn[] {
  const result = [...existing];
  const ids = new Set(existing.map((column) => column.id));
  for (const def of defs) {
    if (ids.has(def.id)) continue;
    result.push({
      id: def.id,
      name: def.name,
      type: def.type,
      ...(def.options ? { options: def.options } : {}),
      ...(def.relationDatabaseId ? { relationDatabaseId: def.relationDatabaseId } : {}),
    });
  }
  return result;
}

async function writeKitRegistry(root: string): Promise<void> {
  const paths = vaultPaths(root);
  const registryPath = paths.domainRegistry(CAREER_DOMAIN_SLUG);
  await fs.mkdir(paths.domainDataDir(CAREER_DOMAIN_SLUG), { recursive: true });
  // Same per-path registry lock every other writer holds, re-read inside it:
  // an unlocked read-modify-write here could drop a concurrent column or
  // adapter change (and vice versa).
  await withRegistryLock(registryPath, async () => {
    const registry = await readRegistry(registryPath);
    const now = new Date().toISOString();
    for (const def of CAREER_DB_DEFS) {
      const existing = registry.databases.find((database) => database.id === def.id);
      if (existing) {
        existing.columns = mergeColumns(existing.columns, def.columns);
        existing.updatedAt = now;
      } else {
        registry.databases.push({
          id: def.id,
          name: def.name,
          sotMode: "local-only",
          adapter: null,
          columns: mergeColumns([], def.columns),
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    const merged: DomainDatabaseRegistry = {
      schemaVersion: 1,
      databases: registry.databases,
      installedKits: Array.from(new Set([...registry.installedKits, CAREER_KIT_ID])),
    };
    await assertPhysicalContainment(root, registryPath, "write");
    await atomicWriteFile(registryPath, `${JSON.stringify(merged, null, 2)}\n`);
  });
}

async function ensureSqlite(root: string): Promise<void> {
  // Through the pool: the book stays open for the writes that follow the setup.
  await openDomainSqlite(root, CAREER_DOMAIN_SLUG);
  await ensureVaultDatabaseGitignore(root);
}

async function ensureCareerArea(root: string): Promise<Result<true>> {
  const state = await areaState(root);
  if (!state.exists) {
    const created = await createDomain(root, { name: "Career", slug: CAREER_DOMAIN_SLUG });
    if (!created.ok) return created;
    if (created.value.slug !== CAREER_DOMAIN_SLUG) {
      return fail(
        `The Career area resolved to "${created.value.slug}" instead of career. Rename or remove that area, then set the book up again.`,
      );
    }
    return { ok: true, value: true };
  }
  if (state.archived) return fail(CAREER_ARCHIVED_ERROR);
  if (!state.live) {
    const unlocked = await unlockDomain(root, CAREER_DOMAIN_SLUG);
    if (!unlocked.ok) return unlocked;
  }
  return { ok: true, value: true };
}

/**
 * The install write. User installs call this directly. An approved kit-install
 * Decision calls it too. It does not file a Decision.
 */
export async function applyCareerKitInstall(
  root: string,
  actor: Actor,
): Promise<Result<CareerBook>> {
  const ready = await ensureCareerArea(root);
  if (!ready.ok) return ready;
  const state = await areaState(root);
  if (state.installed) return readCareerBook(root);

  await writeKitRegistry(root);
  await ensureSqlite(root);
  await appendLog(root, {
    domainSlug: CAREER_DOMAIN_SLUG,
    type: "kit.installed",
    summary: `Installed career kit into ${CAREER_DOMAIN_SLUG}`,
    payload: { kit: CAREER_KIT_ID, domainSlug: CAREER_DOMAIN_SLUG },
    actor,
  });
  return readCareerBook(root);
}

async function putRow(
  root: string,
  databaseId: string,
  id: string | undefined,
  cells: Record<string, unknown>,
): Promise<Result<string>> {
  const written = await upsertRow(root, CAREER_DOMAIN_SLUG, databaseId, { id, cells });
  if (!written.ok) return written;
  return { ok: true, value: written.value.id };
}

function pathCells(path: CareerPath): Record<string, unknown> {
  return {
    name: path.name,
    status: path.status,
    summary: path.summary,
    goal_id: path.goalId,
  };
}

function skillCells(skill: CareerSkill): Record<string, unknown> {
  return { name: skill.name, stage: skill.stage, note: skill.note };
}

function sourceCells(source: CareerSource): Record<string, unknown> {
  return {
    name: source.name,
    kind: source.kind,
    url: source.url,
    status: source.status,
    position: source.position,
    ...(source.pathId ? { path: source.pathId } : {}),
    ...(source.skillId ? { skill: source.skillId } : {}),
  };
}

function requireName(value: unknown): Result<string> {
  if (typeof value !== "string" || !value.trim()) return fail("Name is required");
  return { ok: true, value: value.trim() };
}

function requireId(value: unknown, label: string): Result<string> {
  if (typeof value !== "string" || !value.trim()) return fail(`${label} is required`);
  return { ok: true, value: value };
}

function optionalText(value: unknown): Result<string> {
  if (value === undefined || value === null) return { ok: true, value: "" };
  if (typeof value !== "string") return fail("Text is required");
  return { ok: true, value: value.trim() };
}

function member<T extends string>(
  value: unknown,
  options: readonly T[],
  label: string,
): Result<T> {
  if (typeof value === "string" && (options as readonly string[]).includes(value)) {
    return { ok: true, value: value as T };
  }
  return fail(`${label} must be ${options.join(", ")}`);
}

function optionalMember<T extends string>(
  value: unknown,
  options: readonly T[],
  fallback: T,
  label: string,
): Result<T> {
  if (value === undefined) return { ok: true, value: fallback };
  return member(value, options, label);
}

async function logCommand(root: string, actor: Actor, type: string): Promise<void> {
  await appendLog(root, {
    domainSlug: CAREER_DOMAIN_SLUG,
    type: "career.updated",
    summary: `Career ${type}`,
    payload: { type },
    actor,
  });
}

async function requireBook(root: string): Promise<Result<CareerBook>> {
  const state = await areaState(root);
  if (state.archived) return fail(CAREER_ARCHIVED_ERROR);
  if (!state.installed || !state.live) return fail("Set up the career book first");
  return readCareerBook(root);
}

async function demoteCurrent(root: string, book: CareerBook, keepId: string): Promise<Result<true>> {
  for (const path of book.paths) {
    if (path.id === keepId || path.status !== "current") continue;
    const written = await putRow(root, CAREER_DB_IDS.paths, path.id, pathCells({ ...path, status: "exploring" }));
    if (!written.ok) return written;
  }
  return { ok: true, value: true };
}

async function runCommand(
  root: string,
  command: Record<string, unknown>,
  actor: Actor,
): Promise<Result<CareerBook>> {
  const type = command.type;
  if (type === "install") {
    const state = await areaState(root);
    if (state.archived) return fail(CAREER_ARCHIVED_ERROR);
    if (state.installed && state.exists) {
      if (!state.live) {
        const unlocked = await unlockDomain(root, CAREER_DOMAIN_SLUG);
        if (!unlocked.ok) return unlocked;
      }
      return readCareerBook(root);
    }
    if (actor.type === "agent") {
      const { createDecision } = await import("./decisions.ts");
      const filed = await createDecision(root, {
        target: { type: "kit-install", kit: "career" },
        proposedBodyMarkdown: JSON.stringify({ kit: CAREER_KIT_ID }),
        actor,
      });
      if (!filed.ok) return filed;
      return readCareerBook(root);
    }
    return applyCareerKitInstall(root, actor);
  }

  if (actor.type === "agent") return fail(AGENT_ROW_ERROR);

  const book = await requireBook(root);
  if (!book.ok) return book;
  const current = book.value;

  if (type === "createPath") {
    const name = requireName(command.name);
    if (!name.ok) return name;
    const status = optionalMember(command.status, PATH_STATUSES, current.paths.length === 0 ? "current" : "exploring", "Status");
    if (!status.ok) return status;
    const summary = optionalText(command.summary);
    if (!summary.ok) return summary;
    const goalId = optionalText(command.goalId);
    if (!goalId.ok) return goalId;
    if (status.value === "current") {
      const demoted = await demoteCurrent(root, current, "");
      if (!demoted.ok) return demoted;
    }
    const written = await putRow(root, CAREER_DB_IDS.paths, undefined, {
      name: name.value,
      status: status.value,
      summary: summary.value,
      goal_id: goalId.value,
    });
    if (!written.ok) return written;
  } else if (type === "setPathStatus") {
    const id = requireId(command.id, "Path");
    if (!id.ok) return id;
    const status = member(command.status, PATH_STATUSES, "Status");
    if (!status.ok) return status;
    const path = current.paths.find((item) => item.id === id.value);
    if (!path) return fail("Path not found");
    if (status.value === "current") {
      const demoted = await demoteCurrent(root, current, path.id);
      if (!demoted.ok) return demoted;
    }
    const written = await putRow(root, CAREER_DB_IDS.paths, path.id, pathCells({ ...path, status: status.value }));
    if (!written.ok) return written;
  } else if (type === "setPathSummary") {
    const id = requireId(command.id, "Path");
    if (!id.ok) return id;
    const summary = optionalText(command.summary);
    if (!summary.ok) return summary;
    const path = current.paths.find((item) => item.id === id.value);
    if (!path) return fail("Path not found");
    const written = await putRow(root, CAREER_DB_IDS.paths, path.id, pathCells({ ...path, summary: summary.value }));
    if (!written.ok) return written;
  } else if (type === "setPathGoal") {
    const id = requireId(command.id, "Path");
    if (!id.ok) return id;
    const goalId = optionalText(command.goalId);
    if (!goalId.ok) return goalId;
    const path = current.paths.find((item) => item.id === id.value);
    if (!path) return fail("Path not found");
    const written = await putRow(root, CAREER_DB_IDS.paths, path.id, pathCells({ ...path, goalId: goalId.value }));
    if (!written.ok) return written;
  } else if (type === "createSkill") {
    const name = requireName(command.name);
    if (!name.ok) return name;
    const stage = optionalMember(command.stage, SKILL_STAGES, "spotted", "Stage");
    if (!stage.ok) return stage;
    const note = optionalText(command.note);
    if (!note.ok) return note;
    const written = await putRow(root, CAREER_DB_IDS.skills, undefined, {
      name: name.value,
      stage: stage.value,
      note: note.value,
    });
    if (!written.ok) return written;
  } else if (type === "setSkillStage") {
    const id = requireId(command.id, "Skill");
    if (!id.ok) return id;
    const stage = member(command.stage, SKILL_STAGES, "Stage");
    if (!stage.ok) return stage;
    const skill = current.skills.find((item) => item.id === id.value);
    if (!skill) return fail("Skill not found");
    const written = await putRow(root, CAREER_DB_IDS.skills, skill.id, skillCells({ ...skill, stage: stage.value }));
    if (!written.ok) return written;
  } else if (type === "linkSkill" || type === "setBar") {
    const pathId = requireId(command.pathId, "Path");
    if (!pathId.ok) return pathId;
    const skillId = requireId(command.skillId, "Skill");
    if (!skillId.ok) return skillId;
    const fallback = type === "linkSkill" ? "can-do" : undefined;
    const bar =
      command.bar === undefined && fallback
        ? ({ ok: true, value: fallback } as Result<SkillStage>)
        : member(command.bar, SKILL_STAGES, "Bar");
    if (!bar.ok) return bar;
    if (!current.paths.some((path) => path.id === pathId.value)) return fail("Path not found");
    if (!current.skills.some((skill) => skill.id === skillId.value)) return fail("Skill not found");
    const existing = current.links.find(
      (link) => link.pathId === pathId.value && link.skillId === skillId.value,
    );
    if (!existing && type === "setBar") return fail("That skill is not on this path");
    const written = await putRow(root, CAREER_DB_IDS.pathSkills, existing?.id, {
      path: pathId.value,
      skill: skillId.value,
      bar: bar.value,
    });
    if (!written.ok) return written;
  } else if (type === "addNeed") {
    const skillId = requireId(command.skillId, "Skill");
    if (!skillId.ok) return skillId;
    const needsId = requireId(command.needsId, "Skill");
    if (!needsId.ok) return needsId;
    if (skillId.value === needsId.value) return fail("A skill cannot require itself");
    if (!current.skills.some((skill) => skill.id === skillId.value)) return fail("Skill not found");
    if (!current.skills.some((skill) => skill.id === needsId.value)) return fail("Skill not found");
    if (current.needs.some((need) => need.skillId === skillId.value && need.needsId === needsId.value)) {
      return fail("That prerequisite is already filed");
    }
    const written = await putRow(root, CAREER_DB_IDS.needs, undefined, {
      skill: skillId.value,
      needs: needsId.value,
    });
    if (!written.ok) return written;
  } else if (type === "addSource") {
    const name = requireName(command.name);
    if (!name.ok) return name;
    const kind = member(command.kind, SOURCE_KINDS, "Kind");
    if (!kind.ok) return kind;
    const url = optionalText(command.url);
    if (!url.ok) return url;
    const pathId = typeof command.pathId === "string" ? command.pathId.trim() : "";
    const skillId = typeof command.skillId === "string" ? command.skillId.trim() : "";
    if (pathId && !current.paths.some((path) => path.id === pathId)) return fail("Path not found");
    if (skillId && !current.skills.some((skill) => skill.id === skillId)) return fail("Skill not found");
    const position = current.sources.reduce((max, source) => Math.max(max, source.position), 0) + 1;
    const written = await putRow(root, CAREER_DB_IDS.sources, undefined, sourceCells({
      id: "",
      name: name.value,
      kind: kind.value,
      url: url.value,
      pathId,
      skillId,
      status: "inbox",
      position,
    }));
    if (!written.ok) return written;
  } else if (type === "setSourceStatus") {
    const id = requireId(command.id, "Source");
    if (!id.ok) return id;
    const status = member(command.status, SOURCE_STATUSES, "Status");
    if (!status.ok) return status;
    const source = current.sources.find((item) => item.id === id.value);
    if (!source) return fail("Source not found");
    // The stage stays where the person left it. Absorbing a source is not mastery.
    const written = await putRow(
      root,
      CAREER_DB_IDS.sources,
      source.id,
      sourceCells({ ...source, status: status.value }),
    );
    if (!written.ok) return written;
  } else if (type === "addRoutine") {
    const name = requireName(command.name);
    if (!name.ok) return name;
    const skillId = requireId(command.skillId, "Skill");
    if (!skillId.ok) return skillId;
    const url = optionalText(command.url);
    if (!url.ok) return url;
    if (!current.skills.some((skill) => skill.id === skillId.value)) return fail("Skill not found");
    const written = await putRow(root, CAREER_DB_IDS.routines, undefined, {
      name: name.value,
      skill: skillId.value,
      url: url.value,
      installed: false,
    });
    if (!written.ok) return written;
  } else if (type === "setRoutineInstalled") {
    const id = requireId(command.id, "Routine");
    if (!id.ok) return id;
    if (typeof command.installed !== "boolean") return fail("Installed must be yes or no");
    const routine = current.routines.find((item) => item.id === id.value);
    if (!routine) return fail("Routine not found");
    const written = await putRow(root, CAREER_DB_IDS.routines, routine.id, {
      name: routine.name,
      skill: routine.skillId,
      url: routine.url,
      installed: command.installed,
    });
    if (!written.ok) return written;
  } else {
    return fail("Unknown career command");
  }

  await logCommand(root, actor, String(type));
  return readCareerBook(root);
}

export async function applyCareerCommand(
  root: string,
  command: unknown,
  actor: Actor,
): Promise<Result<CareerBook>> {
  if (!isRecord(command) || typeof command.type !== "string") return fail("Career command is required");
  return runCommand(root, command, actor);
}
