import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type {
  ExternalCalendarState,
  MapCommand,
  MapStoreState,
  Project,
  VaultSnapshot,
} from "@lifequest/vault-core";
import {
  applyMapCommandPure,
  todayLocalIso,
  yearOf,
} from "@lifequest/vault-core/map";
import { AppShell } from "@/components/shell/AppShell";
import { WindowTitleBar } from "@/components/shell/WindowTitleBar";
import ActPage from "@/pages/ActPage";
import ChartPage from "@/pages/ChartPage";
import DailySchedulePage from "@/pages/DailySchedulePage";
import ProjectPage from "@/pages/ProjectPage";
import ProjectsPage from "@/pages/ProjectsPage";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { AgentsProvider } from "@/state/AgentsProvider";
import { ChatDisplayProvider } from "@/state/ChatDisplayProvider";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { CompanionProvider } from "@/state/CompanionProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { NavDockProvider } from "@/state/NavDockProvider";
import { PageZoomProvider } from "@/state/PageZoomProvider";
import { ShortcutsProvider } from "@/state/ShortcutsProvider";
import { UpdateProvider } from "@/state/UpdateProvider";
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

const query = new URLSearchParams(location.search);
const initialRoute = query.get("route") || "/daily";
try {
  localStorage.setItem("lifequest.theme", "dark");
  localStorage.setItem("lifequest.skin", "forge");
} catch {
  /* ignore */
}
applyAppSkin("dark");

const today = todayLocalIso();
const thisYear = yearOf(today);

let nextId = 1;
const mkId = () => `e2e-${nextId++}`;

let mapState: MapStoreState = mockMapState({
  years: [
    {
      year: thisYear,
      status: "live",
      events: [],
      months: Array.from({ length: 12 }, () => ({ objectives: "", notes: "", days: {} })),
      detachedWeeks: {},
    },
  ],
  dayTypes: [
    {
      id: "dt-deep",
      name: "Deep Work",
      color: "orange",
      items: [
        { id: "dti-1", text: "Morning mobility + coffee review" },
        { id: "dti-2", text: "Evening shutdown & tomorrow check" },
      ],
    },
  ],
  defaultWeek: {
    dayTypeByWeekday: ["dt-deep", "dt-deep", "dt-deep", "dt-deep", "dt-deep", "dt-deep", "dt-deep"],
    weeklyItems: [],
  },
  tasks: [
    {
      id: "t-act-spec",
      title: "Ship Act Wing redesign spec & E2E twin plan",
      notes: "Cover Daily Schedule, Projects, Task Manager + Life Map sync.",
      column: "today",
      links: { projectId: "proj-act", domainSlug: "career", date: today },
      origin: "operator",
    },
    {
      id: "t-cal-audit",
      title: "Audit calendar sync conflict edge cases",
      notes: "Verify cascade around read-only anchors.",
      column: "today",
      links: { projectId: "proj-cal", domainSlug: "career" },
      origin: "operator",
    },
    {
      id: "t-map-uid",
      title: "Extend MapEvent & cache model for external calendars",
      notes: "",
      column: "in-progress",
      links: { projectId: "proj-cal", domainSlug: "career" },
      origin: "agent",
    },
    {
      id: "t-reconcile",
      title: "Reconcile Dec manual captures",
      notes: "",
      column: "this-week",
      links: { projectId: "proj-tax", domainSlug: "finance" },
      origin: "operator",
    },
    {
      id: "t-flight",
      title: "Book January summit flight",
      notes: "",
      column: "backlog",
      links: { domainSlug: "life" },
      origin: "operator",
    },
    {
      id: "t-done-1",
      title: "Verify v0.5.0 packaged smoke test",
      notes: "",
      column: "done",
      links: { projectId: "proj-act", domainSlug: "career" },
      origin: "operator",
    },
  ],
  recurring: [
    {
      id: "rec-gym",
      title: "Pay monthly gym invoice",
      notes: "Auto-check bank draft",
      recurrence: { unit: "day" },
      dueDate: today,
      paused: false,
      history: [],
      origin: "operator",
    },
  ],
  liveDays: {
    [today]: {
      date: today,
      dayTypeId: "dt-deep",
      leftover: [
        {
          id: "lo-tpl-1",
          text: "Evening shutdown & tomorrow check",
          done: false,
          source: { type: "template", dayTypeItemId: "dti-2" },
        },
        {
          id: "lo-adhoc-1",
          text: "Call accountant re Q4 invoice",
          done: false,
          source: { type: "ad-hoc" },
        },
      ],
      blocks: [
        {
          id: "blk-morning",
          text: "Morning mobility + coffee review",
          startMinutes: 480,
          durationMinutes: 60,
          done: true,
          source: { type: "template", dayTypeItemId: "dti-1" },
        },
        {
          id: "blk-focus-1",
          text: "Ship Act Wing redesign spec & E2E twin plan",
          startMinutes: 600,
          durationMinutes: 90,
          done: false,
          source: { type: "task", taskId: "t-act-spec" },
        },
        {
          id: "blk-focus-2",
          text: "Review Q4 numbers",
          startMinutes: 690,
          durationMinutes: 30,
          done: false,
          source: { type: "ad-hoc" },
        },
      ],
    },
  },
});

let projects: Project[] = [
  {
    id: "proj-act",
    title: "Act Wing UX Overhaul",
    summary: "Upgrade Daily Schedule, Projects, and Task Manager.",
    projectType: "Desktop/web",
    source: null,
    sourceUrl: null,
    bodyMarkdown: "# Act Wing\nTime-Axis Desk, Portfolio Ledger + Briefs, Command Triage.",
    stateNote: "Implementing all 3 selected redesigns",
    goalId: "goal-studio",
    domainSlug: "career",
    status: "active",
    priority: "high",
    startDate: today,
    targetDate: `${thisYear}-12-31`,
    progress: 65,
    nextAction: "Verify real Electron E2E rigs & screenshots",
    repoUrls: [],
    updates: [],
    createdAt: `${today}T08:00:00.000Z`,
    updatedAt: `${today}T10:00:00.000Z`,
  },
  {
    id: "proj-cal",
    title: "Life Map Calendar Sync",
    summary: "Read-only Google Calendar & ICS URL integration.",
    projectType: "Desktop/web",
    source: null,
    sourceUrl: null,
    bodyMarkdown: "# Calendar Sync\nSealed secretFetch + digital twin verified.",
    stateNote: "Digital twin passing",
    goalId: "goal-studio",
    domainSlug: "career",
    status: "active",
    priority: "high",
    startDate: today,
    targetDate: `${thisYear + 1}-01-18`,
    progress: 50,
    nextAction: "Surface anchors on Life Map & Daily Schedule",
    repoUrls: [],
    updates: [],
    createdAt: `${today}T08:00:00.000Z`,
    updatedAt: `${today}T09:30:00.000Z`,
  },
  {
    id: "proj-tax",
    title: "Q1 Tax & Ledger Close",
    summary: "Close annual personal ledger.",
    projectType: null,
    source: null,
    sourceUrl: null,
    bodyMarkdown: "",
    stateNote: "Waiting on brokerage 1099 CSV export",
    goalId: null,
    domainSlug: "finance",
    status: "blocked",
    priority: "high",
    startDate: null,
    targetDate: `${thisYear + 1}-02-15`,
    progress: 20,
    nextAction: "Follow up on brokerage export",
    repoUrls: [],
    updates: [],
    createdAt: `${today}T08:00:00.000Z`,
    updatedAt: `${today}T09:00:00.000Z`,
  },
];

let calendarState: ExternalCalendarState = {
  calendars: [
    {
      id: "cal-google-work",
      provider: "google",
      name: "Work Google",
      color: "blue",
      calendarId: "primary",
      domainSlug: "career",
      enabled: true,
      readOnly: true,
      lastSyncedAt: `${today}T11:00:00.000Z`,
      lastError: null,
      eventCount: 1,
      createdAt: `${today}T08:00:00.000Z`,
    },
    {
      id: "cal-ics-personal",
      provider: "ics-url",
      name: "Personal ICS",
      color: "teal",
      calendarId: "",
      domainSlug: null,
      enabled: true,
      readOnly: true,
      lastSyncedAt: `${today}T11:00:00.000Z`,
      lastError: null,
      eventCount: 2,
      createdAt: `${today}T08:00:00.000Z`,
    },
  ],
  events: [
    {
      id: `cal-google-work:g1:${today}`,
      calendarId: "cal-google-work",
      externalUid: "g1",
      title: "Architecture sync with Sam",
      date: today,
      allDay: false,
      startMinutes: 540,
      durationMinutes: 50,
      location: "Google Meet",
      domainSlug: "career",
      provider: "google",
      calendarName: "Work Google",
      color: "blue",
    },
    {
      id: `cal-ics-personal:i1:${today}`,
      calendarId: "cal-ics-personal",
      externalUid: "i1",
      title: "Dentist checkup",
      date: today,
      allDay: false,
      startMinutes: 720,
      durationMinutes: 50,
      location: "Downtown Clinic",
      domainSlug: null,
      provider: "ics-url",
      calendarName: "Personal ICS",
      color: "teal",
    },
    {
      id: `cal-ics-personal:i2:${today}`,
      calendarId: "cal-ics-personal",
      externalUid: "i2",
      title: "v0.5.0 Release Milestone",
      date: today,
      allDay: true,
      domainSlug: null,
      provider: "ics-url",
      calendarName: "Personal ICS",
      color: "teal",
    },
  ],
};

function currentSnapshot(): VaultSnapshot {
  return mockVaultSnapshot({
    domains: [
      mockDomainRecord("life", { name: "Life", meta: { sortOrder: 0 } }),
      mockDomainRecord("career", { name: "Career", meta: { sortOrder: 1, color: "blue" } }),
      mockDomainRecord("finance", { name: "Finance", meta: { sortOrder: 2, color: "green" } }),
    ],
    goals: [
      {
        id: "goal-studio",
        name: "Ship Local Studio",
        domainSlug: "career",
        status: "open",
        deadline: `${thisYear + 1}-03-01`,
        notes: "",
        metric: null,
        target: null,
        current: null,
        definitionOfDone: "Act wing & calendar sync shipped",
      },
    ],
    map: mapState,
  });
}

installMockBridge({
  vaultGetSnapshot: () => ok(currentSnapshot()),
  mapGetState: () => ok(mapState),
  mapApply: (command: MapCommand) => {
    const res = applyMapCommandPure(mapState, command, {
      actor: "user",
      today,
      id: mkId,
      liveDomainSlugs: ["life", "career", "finance"],
      goalIds: ["goal-studio"],
    });
    if (!res.ok) return { ok: false, error: res.error.message };
    mapState = res.value;
    return ok(currentSnapshot());
  },
  projectsList: () => ok({ records: projects, skipped: 0 }),
  projectsGet: (id: string) => {
    const found = projects.find((p) => p.id === id);
    return found ? ok(found) : { ok: false, error: "Not found" };
  },
  projectsUpdate: (id: string, patch) => {
    const idx = projects.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false, error: "Not found" };
    const cur = projects[idx]!;
    const next: Project = {
      ...cur,
      ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
      ...(patch.addUpdate
        ? {
            updates: [
              ...cur.updates,
              {
                id: mkId(),
                at: new Date().toISOString(),
                note: patch.addUpdate.note,
                progress: patch.addUpdate.progress ?? cur.progress,
                actorName: "Operator",
              },
            ],
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    projects = projects.map((p, i) => (i === idx ? next : p));
    return ok(next);
  },
  calendarList: () => ok(calendarState),
  calendarSync: () => ok(calendarState),
  logList: () => ok([]),
  signalChainList: () => ok({ records: [], skipped: 0 }),
  agentsList: () => ok([]),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MemoryRouter initialEntries={[initialRoute]}>
      <ThemeProvider>
        <UpdateProvider>
          <CompanionProvider>
            <VaultProvider>
              <LiveDataProvider>
                <AgentsProvider>
                  <ChatDockProvider>
                    <NavDockProvider>
                      <ShortcutsProvider>
                        <ChatDisplayProvider>
                          <PageZoomProvider>
                            <div className="app-root">
                              <WindowTitleBar />
                              <div className="app-root__body">
                                <Routes>
                                  <Route element={<AppShell />}>
                                    <Route path="/daily" element={<DailySchedulePage />} />
                                    <Route path="/projects" element={<ProjectsPage />} />
                                    <Route path="/projects/:id" element={<ProjectPage />} />
                                    <Route path="/act" element={<ActPage />} />
                                    <Route path="/chart" element={<ChartPage />} />
                                  </Route>
                                </Routes>
                              </div>
                            </div>
                          </PageZoomProvider>
                        </ChatDisplayProvider>
                      </ShortcutsProvider>
                    </NavDockProvider>
                  </ChatDockProvider>
                </AgentsProvider>
              </LiveDataProvider>
            </VaultProvider>
          </CompanionProvider>
        </UpdateProvider>
      </ThemeProvider>
    </MemoryRouter>
  </StrictMode>,
);
