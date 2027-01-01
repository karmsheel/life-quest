/**
 * E2E harness proving bidirectional Task ↔ Chat linking across all three
 * shipped surfaces: ActPage (Task Manager), TodayWeekCard (Dashboard), and
 * ChatPanel + ChatsSidebar (Companion dock & rail).
 *
 * Uses `installMockBridge` backed by the real `applyCommand` engine from
 * `@lifequest/vault-core/map`, so every link, create, archive-to-done, and
 * delete-to-unlink transition runs through real vault-core logic.
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { applyMapCommandPure, type MapCommand, type StoreState, type Task } from "@lifequest/vault-core/map";
import type { VaultSnapshot } from "@lifequest/vault-core";
import ActPage from "@/pages/ActPage";
import { TodayWeekCard } from "@/pages/home-pins/TodayWeekCard";
import { ChatPanel } from "@/components/hermes/ChatPanel";
import { ChatsSidebar } from "@/components/hermes/ChatsSidebar";
import { ChatDockProvider } from "@/state/ChatDockProvider";
import { ChatSessionsProvider } from "@/state/ChatSessionsProvider";
import { LiveDataProvider } from "@/state/LiveDataProvider";
import { VaultProvider } from "@/state/VaultProvider";
import type { HermesSession } from "@/vite-env";
import { applyAppSkin } from "./apply-app-skin";
import {
  installMockBridge,
  mockDomainRecord,
  mockHermesSession,
  mockMapState,
  mockVaultSnapshot,
  ok,
} from "./mock-bridge";
import "@/styles/global.css";

applyAppSkin("light");

const CHAT_NVIDIA = "chat-nvidia-1";
const CHAT_INTERVIEW = "chat-nvidia-2";
const CHAT_COVER = "chat-cover-3";
const CHAT_GENERAL = "chat-general-4";

const SEED_TASKS: Task[] = [
  {
    id: "t-nvidia",
    title: "NVIDIA application",
    notes: "Tailor resume and submit ML Systems application.",
    column: "today",
    links: { domainSlug: "career", chatIds: [CHAT_INTERVIEW] },
    origin: "operator",
  },
  {
    id: "t-cover",
    title: "Draft cover letter",
    notes: "Short cover note for hiring manager.",
    column: "in-progress",
    links: { domainSlug: "career", chatIds: [CHAT_COVER] },
    origin: "operator",
  },
  {
    id: "t-portfolio",
    title: "Draft portfolio case study",
    notes: "",
    column: "this-week",
    links: { domainSlug: "career" },
    origin: "operator",
  },
];

let mapState: StoreState = mockMapState({
  tasks: structuredClone(SEED_TASKS),
});
let nextTaskSeq = 1;

let sessions: HermesSession[] = [
  mockHermesSession({
    id: CHAT_NVIDIA,
    title: "NVIDIA ML role",
    preview: "Help me tailor my resume for NVIDIA",
    lastActive: 1_700_000_300,
  }),
  mockHermesSession({
    id: CHAT_INTERVIEW,
    title: "NVIDIA interview prep",
    preview: "Prep system design questions",
    lastActive: 1_700_000_200,
  }),
  mockHermesSession({
    id: CHAT_COVER,
    title: "Cover note draft",
    preview: "Draft a concise cover note",
    source: "telegram",
    lastActive: 1_700_000_100,
  }),
  mockHermesSession({
    id: CHAT_GENERAL,
    title: "Weekend coffee spots",
    preview: "Where should I grab coffee on Saturday?",
    lastActive: 1_700_000_050,
  }),
];

const assistantReplyWithProposals = [
  "I tightened your ML Systems summary and pulled the strongest distributed training metrics.",
  "",
  "```lifequest-task-link",
  JSON.stringify({
    proposals: [
      {
        mode: "link",
        taskId: "t-nvidia",
        title: "NVIDIA application",
        newTitle: "NVIDIA ML Systems application",
      },
      {
        mode: "create",
        title: "Update ML resume",
        domainSlug: "career",
        notes: "Highlight CUDA kernel and training throughput wins.",
      },
      {
        mode: "create",
        title: "Ignore noise suggestion",
      },
    ],
  }),
  "```",
].join("\n");

const transcripts: Record<
  string,
  Array<{ role: "user" | "assistant"; content: string; at: number }>
> = {
  [CHAT_NVIDIA]: [
    {
      role: "user",
      content: "Help me tailor my resume for the NVIDIA ML Systems role.",
      at: 1_700_000_290_000,
    },
    {
      role: "assistant",
      content: assistantReplyWithProposals,
      at: 1_700_000_300_000,
    },
  ],
  [CHAT_INTERVIEW]: [
    {
      role: "user",
      content: "Let's prep for the NVIDIA systems interview.",
      at: 1_700_000_190_000,
    },
    {
      role: "assistant",
      content: "Let's start with GPU memory hierarchy and NCCL collectives.",
      at: 1_700_000_200_000,
    },
  ],
  [CHAT_COVER]: [
    {
      role: "user",
      content: "Help draft a short cover note.",
      at: 1_700_000_090_000,
    },
    {
      role: "assistant",
      content: "Here is a crisp 3-paragraph cover note.",
      at: 1_700_000_100_000,
    },
  ],
};

function currentSnapshot(): VaultSnapshot {
  return mockVaultSnapshot({
    domains: [
      mockDomainRecord("life", { name: "Life" }),
      mockDomainRecord("career", {
        name: "Career",
        meta: { color: "#2563A6" },
      }),
    ],
    map: structuredClone(mapState),
  });
}

const mapCommandsLog: MapCommand[] = [];
let nextSessionSeq = 1;

installMockBridge({
  vaultGetSnapshot: () => ok(currentSnapshot()),
  domainGetActive: () => null,
  domainSetActive: () => ok(null),
  projectsList: () => ok({ records: [], skipped: 0 }),
  logList: () => ok([]),
  mapApply: (command) => {
    mapCommandsLog.push(command);
    const applied = applyMapCommandPure(mapState, command, {
      actor: "user",
      today: "2026-10-22",
      id: () => `t-created-${nextTaskSeq++}`,
      liveDomainSlugs: ["life", "career"],
      goalIds: [],
    });
    if (!applied.ok) {
      return { ok: false, error: `${applied.error.code}: ${applied.error.message}` };
    }
    mapState = applied.value;
    return ok(currentSnapshot());
  },
  companionSessionsList: (options?: { includeArchived?: boolean }) => {
    const includeArchived = Boolean(options?.includeArchived);
    const list = includeArchived
      ? sessions
      : sessions.filter((s) => !s.archived);
    return ok(structuredClone(list));
  },
  companionSessionMessages: (id) => ok(structuredClone(transcripts[id] ?? [])),
  companionSessionCreate: (title) => {
    const id = `chat-created-${nextSessionSeq++}`;
    const created = mockHermesSession({
      id,
      title: title || "New chat",
      preview: "",
      lastActive: 1_700_000_400 + nextSessionSeq,
    });
    sessions = [created, ...sessions];
    transcripts[id] = [];
    return ok(created);
  },
  companionSessionPatch: (id, patch) => {
    sessions = sessions.map((s) =>
      s.id === id
        ? {
            ...s,
            ...(typeof patch.title === "string" ? { title: patch.title } : {}),
            ...(typeof patch.pinned === "boolean" ? { pinned: patch.pinned } : {}),
            ...(typeof patch.archived === "boolean"
              ? { archived: patch.archived }
              : {}),
          }
        : s,
    );
    const updated = sessions.find((s) => s.id === id) ?? mockHermesSession({ id });
    return ok(updated);
  },
  companionSessionDelete: (id) => {
    sessions = sessions.filter((s) => s.id !== id);
    return ok({ id, deleted: true });
  },
  sessionJournalRead: () =>
    ok({ status: "missing" as const, header: null, turns: [], queue: [], droppedTail: 0 }),
  sessionJournalStatus: () => ok({ status: "missing" as const }),
  companionStatus: () => ({
    kind: "ready" as const,
    harness: "pi" as const,
    detail: "Ready",
  }),
});

window.localStorage.removeItem("lifequest-dismissed-task-link-proposals");

function HarnessSurface() {
  const navigate = useNavigate();
  const [dockOpen, setDockOpen] = useState(true);
  return (
    <div className="shell">
      <div className="nav-rail" style={{ paddingTop: "0.5rem" }}>
        <div
          style={{
            display: "flex",
            gap: "0.35rem",
            padding: "0.4rem 0.65rem 0.6rem",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <button
            type="button"
            data-testid="switch-act"
            onClick={() => navigate("/act")}
          >
            Task Manager
          </button>
          <button
            type="button"
            data-testid="switch-home"
            onClick={() => navigate("/")}
          >
            Dashboard
          </button>
        </div>
        <ChatsSidebar />
      </div>
      <div className="shell__main">
        <div className="shell__content" style={{ padding: "1rem 1.25rem", overflow: "auto" }}>
          <Routes>
            <Route path="/act" element={<ActPage />} />
            <Route
              path="/"
              element={
                <div className="home-dashboard" style={{ maxWidth: "52rem" }}>
                  <TodayWeekCard />
                </div>
              }
            />
          </Routes>
        </div>
      </div>
      <ChatPanel open={dockOpen} onOpenChange={setDockOpen} />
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
              <HarnessSurface />
            </ChatSessionsProvider>
          </ChatDockProvider>
        </LiveDataProvider>
      </VaultProvider>
    </MemoryRouter>
  </StrictMode>,
);

declare global {
  interface Window {
    taskChatLinkState?: () => {
      tasks: Task[];
      sessions: HermesSession[];
      commands: MapCommand[];
    };
  }
}

window.taskChatLinkState = () => ({
  tasks: structuredClone(mapState.tasks),
  sessions: structuredClone(sessions),
  commands: structuredClone(mapCommandsLog),
});
