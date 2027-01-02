import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  appendLog,
  applyGoalsCommand,
  applyMapCommand,
  createVault,
  getPeriodPack,
  todayLocalIso,
  unlockDomain,
  weekStartOnOrBefore,
  type Result,
} from "@lifequest/vault-core";

/**
 * A locked or archived area is absent from every review read, and the overall
 * period pack is no exception.
 *
 * The pack is what the companion reads in a bound review session and what the
 * `get_period_pack` tool returns (scope defaults to `overall`), so anything it
 * still carries from a locked area reaches the model.
 *
 * Failure modes this file pins down:
 * 1. The named-area pack for a locked area refused, but the overall pack still
 *    carrying that area's log lines.
 * 2. The overall pack still carrying that area's goals.
 * 3. The overall pack still carrying that area's map events.
 * 4. The overall pack still carrying a task linked to that area's goal.
 * 5. A live area's records (and unscoped base-area records) dropped by the
 *    same fence, which would make the overall review blind instead of private.
 */

function must<T>(res: Result<T>): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lq-locked-pack-"));
  must(await createVault(root, "T"));
  must(await unlockDomain(root, "financial"));
  must(await unlockDomain(root, "mind"));

  const today = todayLocalIso();
  const period = weekStartOnOrBefore(today, "monday");
  const year = new Date().getFullYear();

  must(
    await appendLog(root, {
      domainSlug: "financial",
      type: "task.completed",
      summary: "Locked area log line",
    }),
  );
  must(
    await appendLog(root, {
      domainSlug: null,
      type: "task.completed",
      summary: "Base area log line",
    }),
  );
  must(
    await appendLog(root, {
      domainSlug: "mind",
      type: "task.completed",
      summary: "Live area log line",
    }),
  );

  const financialGoals = must(
    await applyGoalsCommand(root, {
      type: "createGoal",
      name: "Locked area goal",
      domainSlug: "financial",
    }),
  );
  const lockedGoalId = financialGoals[financialGoals.length - 1]!.id;
  const baseGoals = must(
    await applyGoalsCommand(root, {
      type: "createGoal",
      name: "Base area goal",
    }),
  );
  const baseGoalId = baseGoals[baseGoals.length - 1]!.id;

  must(
    await applyMapCommand(
      root,
      {
        type: "createEvent",
        year,
        title: "Locked area event",
        date: today,
        domainSlug: "financial",
      },
      "operator",
    ),
  );
  must(
    await applyMapCommand(
      root,
      {
        type: "createEvent",
        year,
        title: "Base area event",
        date: today,
        domainSlug: null,
      },
      "operator",
    ),
  );

  must(
    await applyMapCommand(
      root,
      {
        type: "createTask",
        title: "Locked goal task",
        column: "today",
        links: { goalId: lockedGoalId, date: today },
      },
      "operator",
    ),
  );
  must(
    await applyMapCommand(
      root,
      {
        type: "createTask",
        title: "Base goal task",
        column: "today",
        links: { goalId: baseGoalId, date: today },
      },
      "operator",
    ),
  );

  const before = must(
    await getPeriodPack(root, {
      cadence: "weekly",
      period,
      scope: "overall",
    }),
  );

  // Re-lock the area the way the vault stores a lock.
  const domainJson = path.join(root, "domains", "financial", "domain.json");
  const meta = JSON.parse(fs.readFileSync(domainJson, "utf8")) as {
    unlockedAt: string | null;
  };
  meta.unlockedAt = null;
  fs.writeFileSync(domainJson, `${JSON.stringify(meta, null, 2)}\n`);

  return { root, period, before, lockedGoalId };
}

describe("the overall period pack keeps a locked area out", () => {
  it("drops a locked area's log, goals, events and goal tasks; keeps base records", async () => {
    const { root, period, before, lockedGoalId } = await setup();

    // While unlocked, the same records are in the pack: the fence is what hides
    // them, not an empty window or a missing source.
    assert.equal(
      before.log.some((e) => e.summary === "Locked area log line"),
      true,
      "the unlocked area's log line was not in the overall pack to begin with",
    );
    assert.equal(
      before.goals.some((g) => g.name === "Locked area goal"),
      true,
      "the unlocked area's goal was not in the overall pack to begin with",
    );
    assert.equal(
      before.events.some((e) => e.title === "Locked area event"),
      true,
      "the unlocked area's event was not in the overall pack to begin with",
    );
    assert.equal(
      before.tasks.some((t) => t.links?.goalId === lockedGoalId),
      true,
      "the unlocked area's goal task was not in the overall pack to begin with",
    );

    const after = must(
      await getPeriodPack(root, {
        cadence: "weekly",
        period,
        scope: "overall",
      }),
    );

    assert.equal(
      after.log.some((e) => e.summary === "Locked area log line"),
      false,
      "a locked area's log line leaked into the overall pack",
    );
    assert.equal(
      after.log.some((e) => e.summary === "Base area log line"),
      true,
      "the base area's log line was dropped with the locked area",
    );
    assert.equal(
      after.log.some((e) => e.summary === "Live area log line"),
      true,
      "a live area's log line was dropped with the locked area",
    );
    assert.equal(
      after.goals.some((g) => g.name === "Locked area goal"),
      false,
      "a locked area's goal leaked into the overall pack",
    );
    assert.equal(
      after.goals.some((g) => g.name === "Base area goal"),
      true,
      "the base area's goal was dropped with the locked area",
    );
    assert.equal(
      after.events.some((e) => e.title === "Locked area event"),
      false,
      "a locked area's event leaked into the overall pack",
    );
    assert.equal(
      after.events.some((e) => e.title === "Base area event"),
      true,
      "the base area's event was dropped with the locked area",
    );
    assert.equal(
      after.tasks.some((t) => t.links?.goalId === lockedGoalId),
      false,
      "a task pointing at a locked area's goal leaked into the overall pack",
    );
    assert.equal(
      after.tasks.some((t) => t.title === "Base goal task"),
      true,
      "a task pointing at a base goal was dropped with the locked area",
    );

    // The named pack for the locked area was already refused; keep it so.
    const named = await getPeriodPack(root, {
      cadence: "weekly",
      period,
      scope: "financial",
    });
    assert.equal(named.ok, false, "a named pack for a locked area was served");

    // And a live area's pack is unchanged.
    const mind = must(
      await getPeriodPack(root, {
        cadence: "weekly",
        period,
        scope: "mind",
      }),
    );
    assert.equal(
      mind.log.some((e) => e.summary === "Live area log line"),
      true,
      "a live area's own pack lost its own log line",
    );
    assert.equal(
      mind.log.some((e) => e.summary === "Locked area log line"),
      false,
      "a locked area's log line leaked into a live area's pack",
    );
  });
});
