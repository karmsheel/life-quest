/**
 * E2E harness for the redesigned Plan wing: Life Map (`/chart`), Blueprints
 * (`/blueprints`), and read-first Goals (`/goals`).
 *
 * Uses `installMockBridge` and `applyMapCommandPure` so clicks, quick-adds,
 * view toggles, tab switches, and goal updates exercise the real pages and
 * real map command engine in Electron.
 */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import type { Goal, GoalsCommand, VaultSnapshot } from "@lifequest/vault-core/pure";
import {
  applyMapCommandPure,
  type MapCommand,
  type MapStoreState,
  type YearRecord,
} from "@lifequest/vault-core/map";
import BlueprintsPage from "@/pages/BlueprintsPage";
import ChartPage from "@/pages/ChartPage";
import GoalsPage from "@/pages/GoalsPage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { MapYearProvider } from "@/state/MapYearProvider";
import { VaultProvider } from "@/state/VaultProvider";
import { applyAppSkin } from "./apply-app-skin";
import {
  installMockBridge,
  mockDomainRecord,
  mockMapState,
  mockVaultSnapshot,
  ok,
} from "./mock-bridge";
import "@/styles/global.css";

function emptyMonths(): YearRecord["months"] {
  return Array.from({ length: 12 }, (_, idx) => ({
    objectives:
      idx === 10
        ? "Ship Atlas v1.0 & close beta feedback"
        : idx === 11
          ? "Complete annual review & hit savings target"
          : "",
    notes: idx === 10 ? "Keep Fridays protected for launch polish." : "",
    days: (idx === 10 ? { "12": "Launch day — stay calm" } : {}) as Record<string, string>,
  }));
}

let idSeq = 1;
const nextId = () => `pw-id-${idSeq++}`;

let mapState: MapStoreState = mockMapState({
  dayTypes: [
    {
      id: "dt-deep",
      name: "Deep Work",
      color: "blue",
      items: [
        { id: "it-1", text: "90m flagship block before messages" },
        { id: "it-2", text: "No meetings before noon" },
        { id: "it-3", text: "Afternoon 30m walk" },
      ],
    },
    {
      id: "dt-ops",
      name: "Builder & Ops",
      color: "teal",
      items: [
        { id: "it-4", text: "Inbox zero & admin sweep" },
        { id: "it-5", text: "Strength training" },
      ],
    },
    {
      id: "dt-rest",
      name: "Recovery",
      color: "green",
      items: [
        { id: "it-6", text: "Long outdoor run" },
        { id: "it-7", text: "Unplugged afternoon" },
      ],
    },
  ],
  defaultWeek: {
    dayTypeByWeekday: [
      "dt-deep",
      "dt-deep",
      "dt-ops",
      "dt-deep",
      "dt-ops",
      "dt-rest",
      "dt-rest",
    ],
    weeklyItems: [
      { id: "wk-1", text: "Call parents" },
      { id: "wk-2", text: "Reconcile receipts" },
    ],
  },
  years: [
    {
      year: 2026,
      status: "live",
      events: [
        {
          id: "ev-1",
          title: "10K Race Day",
          date: "2026-04-12",
          notes: "Pace 4:45/km",
          domainSlug: "health",
          goalId: "goal-run",
        },
        {
          id: "ev-2",
          title: "Product launch v1.0",
          date: "2026-11-12",
          notes: "Final release build and changelog post.",
          domainSlug: "career",
          goalId: "goal-atlas",
        },
        {
          id: "ev-3",
          title: "Annual savings check",
          date: "2026-12-15",
          notes: "Verify ISA & emergency buffer.",
          domainSlug: "finance",
          goalId: null,
        },
      ],
      months: emptyMonths(),
      detachedWeeks: {},
    },
  ],
});

let goalsState: Goal[] = [
  {
    id: "goal-run",
    name: "Run 500 km this year",
    notes: "Build steady aerobic base.",
    status: "open",
    domainSlug: "health",
    deadline: "2026-12-31",
    metric: "km",
    target: 500,
    current: 320,
    definitionOfDone: null,
  },
  {
    id: "goal-atlas",
    name: "Ship Atlas v1.0",
    notes: "Desktop installer live and documented.",
    status: "open",
    domainSlug: "career",
    deadline: "2026-11-12",
    metric: null,
    target: null,
    current: null,
    definitionOfDone: "Signed release published with green smoke test",
  },
];

const DOMAINS = [
  mockDomainRecord("life", { name: "Life" }),
  mockDomainRecord("health", { name: "Health", meta: { color: "green", sortOrder: 1 } }),
  mockDomainRecord("career", { name: "Career", meta: { color: "blue", sortOrder: 2 } }),
  mockDomainRecord("finance", { name: "Finance", meta: { color: "gold", sortOrder: 3 } }),
];

function currentSnapshot(): VaultSnapshot {
  return mockVaultSnapshot({
    domains: DOMAINS,
    map: mapState,
    goals: goalsState,
  });
}

function applyGoalLocal(command: GoalsCommand): Goal[] {
  if (command.type === "createGoal") {
    return [
      ...goalsState,
      {
        id: nextId(),
        name: command.name.trim(),
        notes: command.notes ?? "",
        status: "open",
        domainSlug: command.domainSlug ?? null,
        deadline: command.deadline ?? null,
        metric: command.metric ?? null,
        target: command.target ?? null,
        current: command.metric ? (command.current ?? 0) : null,
        definitionOfDone: command.definitionOfDone ?? null,
      },
    ];
  }
  if (command.type === "updateGoal") {
    return goalsState.map((g) => {
      if (g.id !== command.id) return g;
      return {
        ...g,
        ...(command.name !== undefined ? { name: command.name } : {}),
        ...(command.notes !== undefined ? { notes: command.notes } : {}),
        ...(command.status !== undefined ? { status: command.status } : {}),
        ...(command.domainSlug !== undefined ? { domainSlug: command.domainSlug } : {}),
        ...(command.deadline !== undefined ? { deadline: command.deadline } : {}),
        ...(command.metric !== undefined ? { metric: command.metric } : {}),
        ...(command.target !== undefined ? { target: command.target } : {}),
        ...(command.current !== undefined ? { current: command.current } : {}),
        ...(command.definitionOfDone !== undefined
          ? { definitionOfDone: command.definitionOfDone }
          : {}),
      };
    });
  }
  return goalsState.filter((g) => g.id !== command.id);
}

installMockBridge({
  vaultGetSnapshot: () => ok(currentSnapshot()),
  mapApply: (command: MapCommand) => {
    const res = applyMapCommandPure(mapState, command, {
      actor: "user",
      today: "2026-12-26",
      id: nextId,
      liveDomainSlugs: DOMAINS.filter((d) => d.slug !== "life").map((d) => d.slug),
      goalIds: goalsState.map((g) => g.id),
    });
    if (!res.ok) return { ok: false, error: `${res.error.code}: ${res.error.message}` };
    mapState = res.value;
    return ok(currentSnapshot());
  },
  goalsApply: (command: GoalsCommand) => {
    goalsState = applyGoalLocal(command);
    return ok(currentSnapshot());
  },
});

applyAppSkin("dark");

type HarnessWindow = Window & {
  planWingGo?: (route: string) => void;
  planWingReady?: Promise<void>;
};
const harness = window as unknown as HarnessWindow;

function RouterBridge() {
  const navigate = useNavigate();
  useEffect(() => {
    harness.planWingGo = (route: string) => {
      void navigate(route);
    };
  }, [navigate]);
  return (
    <div className="pw-frame">
      <Routes>
        <Route path="/chart" element={<ChartPage />} />
        <Route path="/blueprints" element={<BlueprintsPage />} />
        <Route path="/goals" element={<GoalsPage />} />
      </Routes>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from plan-wing.html");

createRoot(root).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/chart"]}>
      <ThemeProvider>
        <VaultProvider>
          <MapYearProvider>
            <ChatDockProvider>
              <RouterBridge />
            </ChatDockProvider>
          </MapYearProvider>
        </VaultProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);

harness.planWingReady = new Promise<void>((resolve) => {
  const wait = () => {
    if (document.querySelector(".life-map .lm-year-wall") && harness.planWingGo) {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      return;
    }
    requestAnimationFrame(wait);
  };
  requestAnimationFrame(wait);
});
