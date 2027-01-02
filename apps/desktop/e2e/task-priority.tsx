/**
 * E2E harness proving Task Priority, Calendar-Derived Urgency, Soft Goal/Project
 * Inheritance, Mindshare Mentions, and Backlog Sorting on the real ActPage and
 * TodayWeekCard backed by the real `applyMapCommandPure` engine.
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import {
  addDays,
  applyMapCommandPure,
  todayLocalIso,
  type MapCommand,
  type StoreState,
  type Task,
} from "@lifequest/vault-core/map";
import type { Goal, Project, VaultSnapshot } from "@lifequest/vault-core";
import ActPage from "@/pages/ActPage";
import { TodayWeekCard } from "@/pages/home-pins/TodayWeekCard";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { ChatSessionsProvider } from "@/state/ChatSessionsProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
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

const mode =
  new URLSearchParams(window.location.search).get("mode") === "light"
    ? "light"
    : "dark";
applyAppSkin(mode);

const TODAY = todayLocalIso();
const NOW = `${TODAY}T08:00:00.000Z`;

const SEED_GOALS: Goal[] = [
  {
    id: "g-v1",
    name: "Ship v1 launch",
    notes: "",
    status: "open",
    domainSlug: "work",
    deadline: addDays(TODAY, 3),
    metric: null,
    target: null,
    definitionOfDone: null,
    current: null,
  },
  {
    id: "g-distant",
    name: "Long-term reserve",
    notes: "",
    status: "open",
    domainSlug: "finance",
    deadline: addDays(TODAY, 90),
    metric: null,
    target: null,
    definitionOfDone: null,
    current: null,
  },
];

const SEED_PROJECTS: Project[] = [
  {
    id: "p-launch",
    title: "Launch v1",
    projectType: null,
    source: null,
    sourceUrl: null,
    repoUrls: [],
    bodyMarkdown: "",
    goalId: "g-v1",
    domainSlug: "work",
    status: "active",
    priority: "high",
    summary: "Public launch of v1",
    stateNote: "Finalizing copy",
    nextAction: "Publish pricing page",
    startDate: null,
    targetDate: addDays(TODAY, 14),
    progress: 65,
    updates: [],
    createdAt: NOW,
    updatedAt: NOW,
  },
  {
    id: "p-admin",
    title: "House admin",
    projectType: null,
    source: null,
    sourceUrl: null,
    repoUrls: [],
    bodyMarkdown: "",
    goalId: null,
    domainSlug: "life",
    status: "open",
    priority: "normal",
    summary: "",
    stateNote: "",
    nextAction: null,
    startDate: null,
    targetDate: null,
    progress: 0,
    updates: [],
    createdAt: NOW,
    updatedAt: NOW,
  },
];

const SEED_TASKS: Task[] = [
  {
    id: "t-tax",
    title: "Submit Q4 provisional tax return",
    notes: "Verify provisional amount with accountant before filing.",
    column: "today",
    priority: "high",
    links: { domainSlug: "finance", date: addDays(TODAY, -1) },
    mentions: [
      {
        date: addDays(TODAY, -6),
        source: "journal",
        note: "Still need to pull Q4 invoices for provisional tax.",
      },
      {
        date: addDays(TODAY, -3),
        source: "journal",
        note: "Tax return is weighing on me, finish before Friday.",
      },
      {
        date: addDays(TODAY, -1),
        source: "chat",
        note: "Asked companion to check provisional tax deductions.",
      },
    ],
    origin: "operator",
  },
  {
    id: "t-copy",
    title: "Finalize pricing page copy",
    notes: "Align tier names with the v1 launch post.",
    column: "today",
    links: { domainSlug: "work", projectId: "p-launch", goalId: "g-v1" },
    origin: "operator",
  },
  {
    id: "t-gasket",
    title: "Buy replacement espresso gasket",
    notes: "",
    column: "today",
    links: { domainSlug: "life", projectId: "p-admin" },
    origin: "operator",
  },
  {
    id: "t-ship-notes",
    title: "Review release notes",
    notes: "",
    column: "this-week",
    links: { domainSlug: "work", date: TODAY },
    origin: "operator",
  },
  {
    id: "t-active",
    title: "Draft onboarding guide",
    notes: "",
    column: "in-progress",
    links: { domainSlug: "work" },
    origin: "agent",
  },
  // Supply Rail — Backlog (intentionally uneven for sort verification)
  {
    id: "t-sleep",
    title: "Fix inconsistent sleep schedule",
    notes: "Lights out by 23:00 for two straight weeks.",
    column: "backlog",
    links: { domainSlug: "life" },
    mentions: [
      { date: addDays(TODAY, -14), source: "journal", note: "Stayed up too late again." },
      { date: addDays(TODAY, -10), source: "journal", note: "Sleep drift hurting morning focus." },
      { date: addDays(TODAY, -5), source: "journal", note: "Reset bedtime alarm." },
      { date: addDays(TODAY, -1), source: "review", note: "Top friction item in weekly review." },
    ],
    origin: "operator",
  },
  {
    id: "t-insurance",
    title: "Renew car insurance policy",
    notes: "Compare annual vs monthly quote.",
    column: "backlog",
    priority: "high",
    links: { domainSlug: "finance", date: addDays(TODAY, 2) },
    origin: "operator",
  },
  {
    id: "t-photos",
    title: "Organize old travel photos",
    notes: "",
    column: "backlog",
    priority: "low",
    links: { domainSlug: "life" },
    origin: "operator",
  },
  {
    id: "t-dentist",
    title: "Book annual dentist checkup",
    notes: "",
    column: "backlog",
    links: { domainSlug: "life", date: addDays(TODAY, 14) },
    mentions: [
      // Outside the 30-day rolling window — must NOT count toward recent 2×
      { date: addDays(TODAY, -45), source: "journal", note: "Old reminder from last quarter." },
      { date: addDays(TODAY, -12), source: "journal", note: "Need to book cleaning." },
      { date: addDays(TODAY, -2), source: "notebox", note: "Dentist phone number." },
    ],
    origin: "operator",
  },
  {
    id: "t-done-late",
    title: "Close old brokerage account",
    notes: "",
    column: "done",
    priority: "high",
    links: { domainSlug: "finance", date: addDays(TODAY, -5) },
    origin: "operator",
  },
];

let mapState: StoreState = mockMapState({
  tasks: structuredClone(SEED_TASKS),
});
let nextTaskSeq = 1;
const mapCommandsLog: MapCommand[] = [];

function currentSnapshot(): VaultSnapshot {
  return mockVaultSnapshot({
    domains: [
      mockDomainRecord("life", { name: "Life" }),
      mockDomainRecord("work", { name: "Work", meta: { color: "#2563A6" } }),
      mockDomainRecord("finance", { name: "Finance", meta: { color: "#2F7D5B" } }),
    ],
    goals: structuredClone(SEED_GOALS),
    map: structuredClone(mapState),
  });
}

installMockBridge({
  vaultGetSnapshot: () => ok(currentSnapshot()),
  domainGetActive: () => null,
  domainSetActive: () => ok(null),
  projectsList: () => ok({ records: structuredClone(SEED_PROJECTS), skipped: 0 }),
  logList: () => ok([]),
  mapApply: (command) => {
    mapCommandsLog.push(command);
    const applied = applyMapCommandPure(mapState, command, {
      actor: "user",
      today: TODAY,
      id: () => `t-created-${nextTaskSeq++}`,
      liveDomainSlugs: ["life", "work", "finance"],
      goalIds: SEED_GOALS.map((g) => g.id),
    });
    if (!applied.ok) {
      return { ok: false, error: `${applied.error.code}: ${applied.error.message}` };
    }
    mapState = applied.value;
    return ok(currentSnapshot());
  },
  companionSessionsList: () => ok([]),
  sessionJournalRead: () =>
    ok({
      status: "missing" as const,
      header: null,
      turns: [],
      queue: [],
      droppedTail: 0,
    }),
  sessionJournalStatus: () => ok({ status: "missing" as const }),
  companionStatus: () => ({
    kind: "ready" as const,
    harness: "pi" as const,
    detail: "Ready",
  }),
});

declare global {
  interface Window {
    __taskPriorityCommands?: MapCommand[];
    __taskPriorityGo?: (path: string) => void;
    __taskPriorityState?: () => StoreState;
  }
}

window.__taskPriorityCommands = mapCommandsLog;
window.__taskPriorityState = () => structuredClone(mapState);

function HarnessShell() {
  const navigate = useNavigate();
  const [route, setRoute] = useState("/act");
  window.__taskPriorityGo = (nextPath: string) => {
    setRoute(nextPath);
    navigate(nextPath);
  };

  return (
    <div
      className="shell__content"
      data-route={route}
      style={{
        minHeight: "100vh",
        padding: "1.25rem 2rem 1.5rem",
        background: "var(--background)",
        color: "var(--foreground)",
      }}
    >
      <Routes>
        <Route path="/act" element={<ActPage />} />
        <Route
          path="/home"
          element={
            <div style={{ maxWidth: "46rem" }}>
              <TodayWeekCard />
            </div>
          }
        />
      </Routes>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/act"]}>
      <VaultProvider>
        <LiveDataProvider>
          <ChatDockProvider>
            <ChatSessionsProvider>
              <HarnessShell />
            </ChatSessionsProvider>
          </ChatDockProvider>
        </LiveDataProvider>
      </VaultProvider>
    </MemoryRouter>
  </StrictMode>,
);
