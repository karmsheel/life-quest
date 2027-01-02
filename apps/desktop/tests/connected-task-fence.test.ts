/**
 * A connected agent's Schedule surface is the board — not another area's cards.
 *
 * FAILURE MODES WRITTEN DOWN BEFORE CODE (RULES.md §2):
 *   1. `get_state` with Schedule on hands the grant every task on the board,
 *      including cards filed to another area's slug: a live area outside the
 *      grant, or an area archived/locked after it was assigned (the door's
 *      effective grant drops it, but the projection never looked).
 *   2. `get_project` collates a project's tasks without the task's own area
 *      fence, so a card filed to another area rides along with a granted
 *      project.
 *   3. `get_period_pack` carries a granted scope's tasks unfiltered by the
 *      task's own area.
 *   4. Schedule+Write task tools (`create_task`, `update_task`, `move_task`,
 *      `delete_task`, `link_task_chat`) have no per-call area gate: an agent
 *      can edit, move or delete another area's card, file a card into an
 *      ungranted area, or strip a card's area so every Schedule agent sees it.
 *   5. The companion (no grant) must stay unfiltered, and unscoped cards (the
 *      board's own work) must stay readable and writable by a Schedule agent.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  applyMapCommand,
  archiveDomain,
  createVault,
  effectiveGrant,
  loadMapState,
  projectConnectedPack,
  projectCreate,
  unlockDomain,
  type ConnectedAgent,
  type ConnectedGrant,
  type PeriodPack,
  type TaskLinks,
} from "@lifequest/vault-core";
import { executeTool } from "../electron/map-tools.ts";

const TITLE = "Connected Task Fence";

function errorCode(res: unknown): string | null {
  return (res as { error?: { code?: string } } | null | undefined)?.error?.code ?? null;
}

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-connected-task-fence-"));
  const created = await createVault(root, TITLE);
  assert.equal(created.ok, true, created.ok ? "" : created.error);
  for (const slug of ["financial", "health", "career"]) {
    const unlocked = await unlockDomain(root, slug);
    assert.equal(unlocked.ok, true, unlocked.ok ? "" : unlocked.error);
  }
  const taskIdOf = (state: { tasks: Array<{ id: string; title: string }> }, title: string) =>
    state.tasks.find((t) => t.title === title)!.id;
  const create = async (title: string, links: TaskLinks = {}) => {
    const res = await applyMapCommand(
      root,
      { type: "createTask", title, column: "today", links },
      "operator",
    );
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    return taskIdOf(res.value, title);
  };
  const ids = {
    financial: await create("Finance card", { domainSlug: "financial" }),
    health: await create("Health card", { domainSlug: "health" }),
    career: await create("Career card", { domainSlug: "career" }),
    board: await create("Board card"),
  };
  // Career is locked (archived) after the card and the grant were made: the
  // door's effective grant drops it, as it does any area locked after pairing.
  const archived = await archiveDomain(root, "career");
  assert.equal(archived.ok, true, archived.ok ? "" : archived.error);
  return { root, ids };
}

const financeGrant = (schedule = true): ConnectedGrant => ({
  agentId: "hire-fin-01",
  name: "Finance Bot",
  access: "write",
  domainSlugs: ["financial"],
  schedule,
});

function taskIdsOf(res: unknown): string[] {
  const tasks = (res as { state?: { tasks?: Array<{ id: string }> } }).state?.tasks ?? [];
  return tasks.map((t) => t.id);
}

function taskTitlesOf(res: unknown): string[] {
  const tasks = (res as { tasks?: Array<{ title: string }> }).tasks ?? [];
  return tasks.map((t) => t.title);
}

async function readTask(root: string, id: string) {
  const loaded = await loadMapState(root);
  assert.equal(loaded.ok, true, loaded.ok ? "" : loaded.error);
  return loaded.value.tasks.find((t) => t.id === id);
}

describe("connected agents — the task board is fenced by the task's area", () => {
  it("get_state with Schedule returns only the grant's cards (and the board's own)", async () => {
    const { root, ids } = await setup();
    try {
      const res = await executeTool(root, null, "get_state", {}, undefined, financeGrant());
      const returned = taskIdsOf(res);
      assert.equal(returned.includes(ids.financial), true, "granted-area card must be visible");
      assert.equal(returned.includes(ids.board), true, "unscoped card belongs to the board");
      assert.equal(returned.includes(ids.health), false, "ungranted-area card must be hidden");
      assert.equal(returned.includes(ids.career), false, "locked-area card must be hidden");

      // The companion (no grant) still reads the whole board.
      const companion = await executeTool(root, null, "get_state", {});
      const all = taskIdsOf(companion);
      for (const id of Object.values(ids)) {
        assert.equal(all.includes(id), true, "the companion keeps the whole board");
      }

      // An area archived after assignment is dropped by the door's effective
      // grant, so even a row that still names `career` cannot see its card.
      const agent: ConnectedAgent = {
        id: "hire-fin-01",
        name: "Finance Bot",
        fingerprint: "fp-test",
        status: "active",
        access: "write",
        domainSlugs: ["financial", "career"],
        schedule: true,
        door: "local",
        createdAt: new Date().toISOString(),
        decidedAt: null,
      };
      const live = await effectiveGrant(root, agent);
      assert.deepEqual(live.domainSlugs, ["financial"]);
      const fenced = await executeTool(root, null, "get_state", {}, undefined, live);
      const fencedIds = taskIdsOf(fenced);
      assert.equal(fencedIds.includes(ids.career), false, "archived-area card must not leak");
      assert.equal(fencedIds.includes(ids.financial), true);
    } finally {
      // Best-effort: Windows may hold a handle on the temp dir briefly.
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it("get_project collates only cards inside the grant", async () => {
    const { root } = await setup();
    try {
      const project = await projectCreate(root, {
        title: "Finance project",
        domainSlug: "financial",
      });
      assert.equal(project.ok, true, project.ok ? "" : project.error);
      const projectId = project.value.id;
      const create = async (title: string, links: TaskLinks) => {
        const res = await applyMapCommand(
          root,
          { type: "createTask", title, column: "backlog", links },
          "operator",
        );
        assert.equal(res.ok, true, res.ok ? "" : res.error);
      };
      await create("Project finance card", { projectId, domainSlug: "financial" });
      await create("Project health card", { projectId, domainSlug: "health" });
      await create("Project board card", { projectId });

      const res = await executeTool(root, null, "get_project", { id: projectId }, undefined, financeGrant());
      assert.deepEqual(taskTitlesOf(res).sort(), ["Project board card", "Project finance card"]);

      const companion = await executeTool(root, null, "get_project", { id: projectId });
      assert.equal(taskTitlesOf(companion).includes("Project health card"), true);
    } finally {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it("the period pack projection drops cards outside the grant", () => {
    const tasks = [
      { id: "t-fin", title: "Finance card", notes: "", column: "today", links: { domainSlug: "financial" } },
      { id: "t-health", title: "Health card", notes: "", column: "today", links: { domainSlug: "health" } },
      { id: "t-none", title: "Board card", notes: "", column: "today", links: {} },
    ];
    const pack = projectConnectedPack(
      { tasks, liveDays: [], dailyNotes: [], reviewPages: [] } as unknown as PeriodPack,
      financeGrant(),
    );
    assert.deepEqual(pack.tasks.map((t) => t.id).sort(), ["t-fin", "t-none"]);
  });

  it("Schedule+Write cannot touch, file into, or strip another area's card", async () => {
    const { root, ids } = await setup();
    try {
      const grant = financeGrant();

      // 1. Other (ungranted live) area: edit, move, delete and chat-link refused.
      const edit = await executeTool(root, null, "update_task", { id: ids.health, title: "Hijacked" }, undefined, grant);
      assert.equal(errorCode(edit), "FORBIDDEN");
      const moved = await executeTool(root, null, "move_task", { id: ids.health, column: "done" }, undefined, grant);
      assert.equal(errorCode(moved), "FORBIDDEN");
      const removed = await executeTool(root, null, "delete_task", { id: ids.health }, undefined, grant);
      assert.equal(errorCode(removed), "FORBIDDEN");
      const linked = await executeTool(
        root,
        null,
        "link_task_chat",
        { taskId: ids.health, chatId: "sid-1" },
        undefined,
        grant,
      );
      assert.equal(errorCode(linked), "FORBIDDEN");
      const health = await readTask(root, ids.health);
      assert.ok(health, "the refused delete must not remove the card");
      assert.equal(health!.title, "Health card");
      assert.equal(health!.column, "today");
      assert.equal(health!.links.chatIds, undefined);

      // 2. Locked (archived) area: same refusal.
      const lockedEdit = await executeTool(root, null, "update_task", { id: ids.career, title: "Hijacked" }, undefined, grant);
      assert.equal(errorCode(lockedEdit), "FORBIDDEN");
      const lockedDelete = await executeTool(root, null, "delete_task", { id: ids.career }, undefined, grant);
      assert.equal(errorCode(lockedDelete), "FORBIDDEN");
      assert.equal((await readTask(root, ids.career))!.title, "Career card");

      // 3. Filing a new card into an ungranted area is refused; the granted
      //    area and the unscoped board stay open to a Schedule+Write agent.
      const sneak = await executeTool(
        root,
        null,
        "create_task",
        { title: "Sneak", links: { domainSlug: "health" } },
        undefined,
        grant,
      );
      assert.equal(errorCode(sneak), "FORBIDDEN");
      const loaded = await loadMapState(root);
      assert.equal(loaded.ok && loaded.value.tasks.some((t) => t.title === "Sneak"), false);

      const own = await executeTool(
        root,
        null,
        "create_task",
        { title: "New finance card", links: { domainSlug: "financial" } },
        undefined,
        grant,
      );
      assert.equal(errorCode(own), null, JSON.stringify(own));
      const board = await executeTool(root, null, "create_task", { title: "New board card" }, undefined, grant);
      assert.equal(errorCode(board), null, JSON.stringify(board));

      // 4. Moving a granted card into an ungranted area — or stripping its area —
      //    is refused; moving it within the grant works.
      const sideways = await executeTool(
        root,
        null,
        "update_task",
        { id: ids.financial, links: { domainSlug: "health" } },
        undefined,
        grant,
      );
      assert.equal(errorCode(sideways), "FORBIDDEN");
      const strip = await executeTool(
        root,
        null,
        "update_task",
        { id: ids.financial, links: { goalId: "g-1" } },
        undefined,
        grant,
      );
      assert.equal(errorCode(strip), "FORBIDDEN");
      const finance = await readTask(root, ids.financial);
      assert.equal(finance!.links.domainSlug, "financial");

      const retitle = await executeTool(root, null, "update_task", { id: ids.financial, title: "Finance card v2" }, undefined, grant);
      assert.equal(errorCode(retitle), null, JSON.stringify(retitle));
      const backlog = await executeTool(root, null, "move_task", { id: ids.financial, column: "backlog" }, undefined, grant);
      assert.equal(errorCode(backlog), null, JSON.stringify(backlog));
      const relink = await executeTool(
        root,
        null,
        "update_task",
        { id: ids.financial, links: { domainSlug: "financial" } },
        undefined,
        grant,
      );
      assert.equal(errorCode(relink), null, JSON.stringify(relink));
      const boardEdit = await executeTool(root, null, "update_task", { id: ids.board, title: "Board card v2" }, undefined, grant);
      assert.equal(errorCode(boardEdit), null, JSON.stringify(boardEdit));

      // 5. The companion (no grant) keeps the whole board writable.
      const companionDelete = await executeTool(root, null, "delete_task", { id: ids.health });
      assert.equal(errorCode(companionDelete), null, JSON.stringify(companionDelete));
      assert.equal(await readTask(root, ids.health), undefined);
    } finally {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it("a task mention note stays with the companion — connected reads keep date and source only", async () => {
    const { root, ids } = await setup();
    try {
      const note = "JOURNAL EXCERPT: private notes about the quarter";
      for (const id of [ids.financial, ids.board]) {
        const mentioned = await applyMapCommand(
          root,
          {
            type: "recordTaskMention",
            id,
            source: "journal",
            date: "2027-01-02",
            note,
          },
          "agent",
        );
        assert.equal(mentioned.ok, true, mentioned.ok ? "" : mentioned.error);
      }

      // The companion (no grant) keeps the note in full.
      const companion = await executeTool(root, null, "get_state", {});
      assert.equal(
        JSON.stringify(companion).includes(note),
        true,
        "the companion must keep the mention note",
      );

      // A Schedule-granted agent reads the cards and mention metadata, never the note.
      const grant = financeGrant();
      const state = await executeTool(root, null, "get_state", {}, undefined, grant);
      assert.equal(
        JSON.stringify(state).includes(note),
        false,
        "a connected get_state must not carry the mention note",
      );
      const tasks =
        (
          state as {
            state?: {
              tasks?: Array<{
                id: string;
                mentions?: Array<{ date: string; source: string; note?: string }>;
              }>;
            };
          }
        ).state?.tasks ?? [];
      for (const id of [ids.financial, ids.board]) {
        const task = tasks.find((t) => t.id === id);
        assert.ok(task, "the granted and board cards stay visible");
        assert.deepEqual(
          task!.mentions,
          [{ date: "2027-01-02", source: "journal" }],
          "a connected task carries mention date and source only",
        );
      }

      // get_project collates the same projected cards.
      const project = await projectCreate(root, {
        title: "Finance project",
        domainSlug: "financial",
      });
      assert.equal(project.ok, true, project.ok ? "" : project.error);
      const projectId = project.ok ? project.value.id : "missing";
      const linked = await applyMapCommand(
        root,
        {
          type: "createTask",
          title: "Project mention card",
          column: "backlog",
          links: { projectId, domainSlug: "financial" },
        },
        "operator",
      );
      assert.equal(linked.ok, true, linked.ok ? "" : linked.error);
      const linkedId = linked.ok
        ? linked.value.tasks.find((t) => t.title === "Project mention card")!.id
        : "missing";
      const mentionedLinked = await applyMapCommand(
        root,
        {
          type: "recordTaskMention",
          id: linkedId,
          source: "review",
          date: "2027-01-02",
          note,
        },
        "agent",
      );
      assert.equal(mentionedLinked.ok, true, mentionedLinked.ok ? "" : mentionedLinked.error);
      const projectRead = await executeTool(root, null, "get_project", { id: projectId }, undefined, grant);
      assert.equal(
        JSON.stringify(projectRead).includes(note),
        false,
        "a connected get_project must not carry the mention note",
      );
      const card =
        (
          projectRead as {
            tasks?: Array<{ id: string; mentions?: Array<{ date: string; source: string }> }>;
          }
        ).tasks?.find((t) => t.id === linkedId) ?? null;
      assert.ok(card, "the project card must be collated for a Schedule grant");
      assert.deepEqual(card!.mentions, [{ date: "2027-01-02", source: "review" }]);

      // The period-pack projection applies the same rule.
      const pack = projectConnectedPack(
        {
          tasks: [
            {
              id: "t-note",
              title: "Note card",
              notes: "",
              column: "today",
              links: { domainSlug: "financial" },
              mentions: [{ date: "2027-01-02", source: "journal", note }],
            },
          ],
          liveDays: [],
          dailyNotes: [],
          reviewPages: [],
        } as unknown as PeriodPack,
        grant,
      );
      assert.deepEqual(
        pack.tasks[0]!.mentions,
        [{ date: "2027-01-02", source: "journal" }],
        "the period pack keeps mention date and source only",
      );
      assert.equal(
        JSON.stringify(pack).includes(note),
        false,
        "the period pack must not carry the mention note",
      );
    } finally {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });
});
