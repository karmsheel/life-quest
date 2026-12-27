import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  applyGoalsCommand,
  applyMapCommand,
  buildPhoneTaskHandover,
  createVault,
  domainLens,
  filterByLens,
  listDomains,
  liveDomainSlugs,
  loadGoals,
  loadMapState,
  overviewLens,
  projectClose,
  projectCreate,
  projectGet,
  projectList,
  projectUpdate,
  readPhoneNotebox,
  readPhoneStudio,
  readPhoneToday,
  recordVisible,
  unlockDomain,
  withLiveAreas,
  type Result,
} from "@lifequest/vault-core";

/**
 * A locked or archived area is invisible — including on Life (the overview
 * lens), on the phone, and to the engine verbs that edit or read by id.
 *
 * Failure modes this file pins down:
 * 1. The overview lens the app builds (`withLiveAreas(overviewLens(), live)`)
 *    must not let a project, goal or map event filed to a locked area through
 *    `recordVisible`/`filterByLens`, while unassigned records (the base area)
 *    and live-area records stay in view.
 * 2. An overview lens with no live list (`overviewLens()` alone) keeps its
 *    "everything" meaning, so a caller that never loads the areas is not
 *    silently shown an empty screen.
 * 3. `projectGet` must answer as a miss for a locked area's project (the page,
 *    a palette jump, the companion's get_project), and `projectUpdate` /
 *    `projectClose` must refuse it — the check is on the project's current
 *    area, not only a slug the patch names.
 * 4. `applyGoalsCommand` updateGoal/deleteGoal must refuse a goal in a locked
 *    area, and still apply to one in a live area.
 * 5. The phone lists (`readPhoneNotebox`, `readPhoneToday`, `readPhoneStudio`)
 *    must not carry a locked area's project, goal or task — a task filed to the
 *    area, or pointing at its project or goal, is hidden too — and
 *    `buildPhoneTaskHandover` must refuse that task.
 */

function must<T>(res: Result<T>): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-locked-area-pg-"));
  must(await createVault(root, "T"));
  must(await unlockDomain(root, "financial"));
  const project = must(
    await projectCreate(root, {
      title: "Locked project",
      domainSlug: "financial",
    }),
  );
  const goals = must(
    await applyGoalsCommand(root, {
      type: "createGoal",
      name: "Locked goal",
      domainSlug: "financial",
    }),
  );
  const goalId = goals[goals.length - 1]!.id;
  const year = new Date().getFullYear();
  must(
    await applyMapCommand(
      root,
      {
        type: "createEvent",
        year,
        title: "Locked event",
        date: `${year}-12-30`,
        domainSlug: "financial",
      },
      "operator",
    ),
  );
  // An unassigned project and a live-area one: the base area and `life`.
  const baseProject = must(await projectCreate(root, { title: "Base project" }));
  const liveProject = must(
    await projectCreate(root, { title: "Life project", domainSlug: "life" }),
  );

  // Tasks filed to the area, or pointing at its project or goal: hidden from
  // the phone once the area locks. A base task and a live-area task stay.
  const taskIdOf = (state: { tasks: Array<{ id: string; title: string }> }, title: string) =>
    state.tasks.find((t) => t.title === title)!.id;
  const lockedTaskId = taskIdOf(
    must(
      await applyMapCommand(
        root,
        {
          type: "createTask",
          title: "Locked area task",
          column: "today",
          links: { domainSlug: "financial" },
        },
        "operator",
      ),
    ),
    "Locked area task",
  );
  const lockedProjectTaskId = taskIdOf(
    must(
      await applyMapCommand(
        root,
        {
          type: "createTask",
          title: "Locked project task",
          column: "today",
          links: { projectId: project.id },
        },
        "operator",
      ),
    ),
    "Locked project task",
  );
  const lockedGoalTaskId = taskIdOf(
    must(
      await applyMapCommand(
        root,
        {
          type: "createTask",
          title: "Locked goal task",
          column: "today",
          links: { goalId },
        },
        "operator",
      ),
    ),
    "Locked goal task",
  );
  const baseTaskId = taskIdOf(
    must(
      await applyMapCommand(
        root,
        { type: "createTask", title: "Base task", column: "today" },
        "operator",
      ),
    ),
    "Base task",
  );
  const liveTaskId = taskIdOf(
    must(
      await applyMapCommand(
        root,
        {
          type: "createTask",
          title: "Life task",
          column: "today",
          links: { domainSlug: "life" },
        },
        "operator",
      ),
    ),
    "Life task",
  );

  // Re-lock the area the way the vault stores a lock.
  const domainJson = path.join(root, "domains", "financial", "domain.json");
  const meta = JSON.parse(fs.readFileSync(domainJson, "utf8")) as { unlockedAt: string | null };
  meta.unlockedAt = null;
  fs.writeFileSync(domainJson, `${JSON.stringify(meta, null, 2)}\n`);

  const domains = must(await listDomains(root));
  const lens = withLiveAreas(overviewLens(), liveDomainSlugs(domains));
  return {
    root,
    projectId: project.id,
    goalId,
    baseProjectId: baseProject.id,
    liveProjectId: liveProject.id,
    lockedTaskId,
    lockedProjectTaskId,
    lockedGoalTaskId,
    baseTaskId,
    liveTaskId,
    lens,
    year,
  };
}

describe("a locked area is invisible on the overview lens", () => {
  it("hides a locked area's project, goal and event; keeps base and live ones", async () => {
    const { root, lens, year } = await setup();

    const projects = must(await projectList(root)).records;
    const visibleProjects = filterByLens(projects, lens).map((p) => p.title).sort();
    assert.deepEqual(visibleProjects, ["Base project", "Life project"]);

    const goals = must(await loadGoals(root));
    const visibleGoals = filterByLens(goals, lens).map((g) => g.name);
    assert.deepEqual(visibleGoals, []);

    const map = must(await loadMapState(root));
    const events = map.years.filter((y) => y.year === year).flatMap((y) => y.events);
    assert.equal(events.some((e) => e.title === "Locked event"), true);
    assert.equal(
      filterByLens(events, lens).some((e) => e.title === "Locked event"),
      false,
    );
  });

  it("keeps the old everything meaning when the lens carries no live list", async () => {
    const { root } = await setup();
    const bare = overviewLens();
    assert.equal(recordVisible(bare, "financial"), true);
    assert.equal(recordVisible(bare, null), true);
    assert.equal(recordVisible(domainLens("financial"), "financial"), true);
    // A domain lens on a locked area is not what the app shows, but the pure
    // rule is unchanged: it still matches by slug.
    const projects = must(await projectList(root)).records;
    assert.equal(filterByLens(projects, bare).length, projects.length);
  });
});

describe("a locked area's records are out of reach by id and by write", () => {
  it("projectGet misses, projectUpdate and projectClose refuse", async () => {
    const { root, projectId } = await setup();
    assert.equal((await projectGet(root, projectId)).ok, false);
    assert.equal(
      (await projectUpdate(root, projectId, { title: "Renamed" })).ok,
      false,
    );
    assert.equal((await projectClose(root, projectId)).ok, false);
    // The record is still on disk, unchanged: the refusals wrote nothing.
    const stored = must(await projectList(root)).records.find((p) => p.id === projectId);
    assert.equal(stored?.title, "Locked project");
    assert.equal(stored?.status, "open");
  });

  it("a live-area project still reads and updates", async () => {
    const { root, liveProjectId, baseProjectId } = await setup();
    assert.equal((await projectGet(root, liveProjectId)).ok, true);
    assert.equal(
      (await projectUpdate(root, liveProjectId, { title: "Life project 2" })).ok,
      true,
    );
    assert.equal((await projectGet(root, baseProjectId)).ok, true);
  });

  it("updateGoal and deleteGoal refuse a locked goal, and still work on a live one", async () => {
    const { root, goalId } = await setup();
    assert.equal(
      (await applyGoalsCommand(root, { type: "updateGoal", id: goalId, name: "x" })).ok,
      false,
    );
    assert.equal(
      (await applyGoalsCommand(root, { type: "deleteGoal", id: goalId })).ok,
      false,
    );
    const goals = must(await loadGoals(root));
    assert.equal(goals.some((g) => g.id === goalId && g.name === "Locked goal"), true);

    const live = must(
      await applyGoalsCommand(root, { type: "createGoal", name: "Open goal", domainSlug: "life" }),
    );
    const liveId = live[live.length - 1]!.id;
    assert.equal(
      (await applyGoalsCommand(root, { type: "updateGoal", id: liveId, name: "Renamed" })).ok,
      true,
    );
    assert.equal((await applyGoalsCommand(root, { type: "deleteGoal", id: liveId })).ok, true);
  });
});

describe("the phone lists leave a locked area out", () => {
  it("Notebox, Today and Studio carry no locked project or goal", async () => {
    const { root } = await setup();
    const notebox = must(await readPhoneNotebox(root));
    assert.equal(notebox.projects.some((p) => p.title === "Locked project"), false);
    assert.equal(notebox.projects.some((p) => p.title === "Life project"), true);

    const today = must(await readPhoneToday(root));
    assert.equal(today.projects.some((p) => p.title === "Locked project"), false);

    const studio = await readPhoneStudio(root);
    assert.equal(studio.projects.some((p) => p.title === "Locked project"), false);
    assert.equal(studio.goals.some((g) => g.name === "Locked goal"), false);
  });

  it("Today and Studio carry no locked task, and handover refuses it", async () => {
    const {
      root,
      lockedTaskId,
      lockedProjectTaskId,
      lockedGoalTaskId,
      baseTaskId,
      liveTaskId,
    } = await setup();
    const hidden = [lockedTaskId, lockedProjectTaskId, lockedGoalTaskId];
    const shown = [baseTaskId, liveTaskId];

    const today = must(await readPhoneToday(root));
    const todayIds = [...today.todayTasks, ...today.thisWeekTasks].map((t) => t.id);
    assert.equal(hidden.some((id) => todayIds.includes(id)), false);
    assert.equal(shown.every((id) => todayIds.includes(id)), true);

    const studio = await readPhoneStudio(root);
    const studioIds = studio.tasks.map((t) => t.id);
    assert.equal(hidden.some((id) => studioIds.includes(id)), false);
    assert.equal(shown.every((id) => studioIds.includes(id)), true);

    for (const id of hidden) {
      assert.equal((await buildPhoneTaskHandover(root, id)).ok, false);
    }
    const visible = await buildPhoneTaskHandover(root, liveTaskId);
    assert.equal(visible.ok, true);
  });
});
