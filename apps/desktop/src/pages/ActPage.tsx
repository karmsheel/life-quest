import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2, Play, Send } from "lucide-react";
import type {
  AgentHire,
  DomainRecord,
  LifeEvent,
  Project,
} from "@lifequest/vault-core";
import {
  canDispatchAgent,
  DOCUMENT_KIND_LABELS,
  DOCTRINE_ORDER,
  liveAreas,
  recordVisible,
} from "@lifequest/vault-core/pure";
import type { MapCommand, Task } from "@lifequest/vault-core/map";
import { api } from "@/lib/ipc";
import {
  sendToAgentContext,
  sendToAgentKickoff,
  sendToAgentTitle,
} from "@/lib/task-send";
import { useChatDock } from "@/state/ChatDockProvider";
import { useChatSessionsOptional } from "@/state/ChatSessionsProvider";
import {
  documentsToUnlockDocs,
  useActiveDomain,
  useDomainLens,
} from "@/components/shell/useActiveDomain";
import { useVault } from "@/state/VaultProvider";
import { TaskBoard } from "@/components/tasks/TaskBoard";
import { RecurringTasksSection } from "@/components/recurring/RecurringTasksSection";
import { WingEyebrow } from "@/components/shell/WingEyebrow";

/**
 * The doctrine headings the agent prompt carries. The page no longer renders
 * this brief, but a dispatched agent still needs the domain's premise, vision,
 * purpose and strategy as context.
 */
const BRIEF_KINDS = DOCTRINE_ORDER.map((kind) => ({
  kind,
  label: DOCUMENT_KIND_LABELS[kind],
}));

type AgentRun = {
  id: string;
  agentId: string;
  agentName: string;
  prompt: string;
  reply: string;
  error: string | null;
};

function domainBrief(domain: DomainRecord): string {
  return BRIEF_KINDS.map(({ kind, label }) => {
    const body = domain.documents[kind]?.bodyMarkdown.trim() ?? "";
    return `## ${label}\n${body || "(empty)"}`;
  }).join("\n\n");
}

function buildBrief(
  active: DomainRecord | null,
  liveDomains: DomainRecord[],
): string {
  if (active) return domainBrief(active);
  return liveDomains
    .map((d) => `## ${d.meta.name}\n${domainBrief(d)}`)
    .join("\n\n");
}

export default function ActPage() {
  return <ActContent />;
}

function ActContent() {
  const { snapshot, reloadGeneration, refresh } = useVault();
  const [params] = useSearchParams();
  const taskParam = params.get("task");
  // The Dashboard's manage link lands here already asking to be shown the
  // recurring section.
  const manageRecurring = params.get("manage") === "recurring";
  const lens = useDomainLens();
  const activeDomain = useActiveDomain();
  const chatDock = useChatDock();
  const chatSessions = useChatSessionsOptional();

  // Every live area, base included: the brief on Life carries all of them.
  const liveDomains = useMemo(
    () => liveAreas(snapshot?.domains ?? []),
    [snapshot],
  );

  /** The board's area options, in one place: the board draws them and the
   *  handover brief names the task's area the same way. */
  const areas = useMemo(
    () => liveDomains.map((d) => ({ slug: d.slug, name: d.meta.name })),
    [liveDomains],
  );

  const activeAgents = useMemo(
    () => (snapshot?.agents ?? []).filter((a) => a.status === "active"),
    [snapshot],
  );
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recentEvents, setRecentEvents] = useState<LifeEvent[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  const title = activeDomain?.meta.name ?? "Life";

  useEffect(() => {
    void (async () => {
      try {
        const result = await api().logList();
        if (!result.ok) return;
        const scoped = result.value.filter((e) =>
          recordVisible(lens, e.domainSlug),
        );
        setRecentEvents(
          scoped
            .slice()
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 5),
        );
      } catch {
        setRecentEvents([]);
      }
    })();
    // KAR-7: a task may point at a project, so the board needs the list.
    void (async () => {
      try {
        const result = await api().projectsList();
        setProjects(result.ok ? result.value.records : []);
      } catch {
        setProjects([]);
      }
    })();
  }, [lens, reloadGeneration]);

  // Default the selected agent once the roster loads.
  useEffect(() => {
    if (!selectedAgentId && activeAgents.length > 0) {
      setSelectedAgentId(activeAgents[0].id);
    }
  }, [activeAgents, selectedAgentId]);

  const selectedAgent: AgentHire | null = useMemo(
    () => activeAgents.find((a) => a.id === selectedAgentId) ?? null,
    [activeAgents, selectedAgentId],
  );

  const briefForAgent = useCallback(
    (agent: AgentHire): string => {
      const head = `You are acting as "${agent.name}"${
        agent.roleLabel ? ` (${agent.roleLabel})` : ""
      } for the area "${title}".`;
      const brief = buildBrief(activeDomain, liveDomains);
      return `${head}\n\nExecute against this doctrine — stay aligned with Premise → Vision → Purpose → Strategy (How):\n\n${brief}\n\nTask: ${
        promptDraft.trim() || "Propose the next concrete action for this area."
      }`;
    },
    [activeDomain, liveDomains, promptDraft, title],
  );

  async function runAgent(agent: AgentHire) {
    if (running) return;
    setRunning(true);
    setError(null);
    const prompt = briefForAgent(agent);
    const runId = `${agent.id}:${Date.now().toString(36)}`;
    setRuns((prev) => [
      { id: runId, agentId: agent.id, agentName: agent.name, prompt, reply: "", error: null },
      ...prev,
    ]);
    try {
      // KAR-9: the hire is named in data so the life log can attribute the
      // writes. No key ever crosses into the renderer.
      const result = await api().hermesChatTools(
        [{ role: "user", content: prompt }],
        { id: agent.id, name: agent.name },
      );
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                reply: result.ok ? result.value.content : "",
                error: result.ok ? null : result.error,
              }
            : r,
        ),
      );
      if (result.ok) {
        void refresh();
      } else {
        setError(result.error);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach Hermes";
      setError(msg);
      setRuns((prev) =>
        prev.map((r) => (r.id === runId ? { ...r, error: msg } : r)),
      );
    } finally {
      setRunning(false);
    }
  }

  const canDispatch = activeDomain
    ? canDispatchAgent(documentsToUnlockDocs(activeDomain.documents))
    : liveDomains.some((d) =>
        canDispatchAgent(documentsToUnlockDocs(d.documents)),
      );

  async function onMapCommand(command: MapCommand) {
    const result = await api().mapApply(command);
    if (result.ok) await refresh();
  }

  /**
   * Give a task to a fresh companion chat.
   *
   * The chat is created first so the dock can open onto its real session id;
   * the task is immediately linked to that chat and moved to In-progress so the
   * board, the Dashboard and the chat header all agree that work is underway.
   */
  const onSendToAgent = useCallback(
    async (task: Task): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!snapshot?.map) {
        return { ok: false, error: "The task board is still loading." };
      }
      try {
        const created = await api().companionSessionCreate(sendToAgentTitle(task));
        if (!created.ok) return { ok: false, error: created.error };
        const linked = await api().mapApply({
          type: "linkTaskChat",
          taskId: task.id,
          chatId: created.value.id,
        });
        if (linked.ok) void refresh();
        chatDock.requestSession({
          id: created.value.id,
          kickoff: sendToAgentKickoff(
            task,
            sendToAgentContext(snapshot.map, task, snapshot.goals, projects, areas),
          ),
          session: created.value,
          // The tab wears the Act board's mark: this chat is a task's work.
          icon: "task",
        });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : "Failed to hand the task over",
        };
      }
    },
    [areas, chatDock, projects, refresh, snapshot],
  );

  const onOpenChat = useCallback(
    (chatId: string) => {
      chatDock.requestSession({ id: chatId });
    },
    [chatDock],
  );

  return (
    <div className="act-page studio-sheet" data-testid="act-page">
      <header className="act-page__header studio-sheet__head">
        <div>
          <WingEyebrow page="Task Manager" />
          <h1 className="act-page__title studio-sheet__title">{title}</h1>
          <p className="studio-sheet__lead">
            Active work on the left, supply rail on the right — or switch to Horizon
            Ledger for a stacked list with a persistent inspector.
          </p>
        </div>
      </header>

      {snapshot?.map ? (
        <TaskBoard
          state={snapshot.map}
          goals={snapshot.goals}
          projects={projects}
          areas={areas}
          weekStartDay={snapshot.settings.weekStartDay}
          onCommand={(c) => void onMapCommand(c)}
          onSendToAgent={onSendToAgent}
          chatSessions={chatSessions?.sessions ?? []}
          onOpenChat={onOpenChat}
          initialOpenId={taskParam}
        />
      ) : snapshot?.mapError ? (
        <p className="form-error" role="alert">{snapshot.mapError}</p>
      ) : null}

      {/* Directly after the board and before the agent runner: recurrence is a
          schedule beside the board's horizons, not a seventh column on it. */}
      {snapshot?.map ? (
        <RecurringTasksSection scrollOnMount={manageRecurring} />
      ) : null}

      <section className="act-page__section studio-panel">
        <div className="act-page__section-head">
          <h2 className="act-page__section-title">Run an agent</h2>
          <Link to="/personnel" className="btn btn-secondary">
            Manage agents
          </Link>
        </div>

        {activeAgents.length === 0 ? (
          <div className="act-page__empty">
            <p className="muted">
              No active agents. Scan Hermes and hire agents in Agents, then
              return here to dispatch them against this doctrine.
            </p>
            <Link to="/personnel" className="act-page__link">
              Go to Agents →
            </Link>
          </div>
        ) : (
          <>
            <label className="field act-run__agent-field">
              <span>Agent</span>
              <select
                className="act-run__agent-select"
                value={selectedAgentId ?? ""}
                onChange={(e) => setSelectedAgentId(e.target.value)}
              >
                {activeAgents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.roleLabel ? ` — ${a.roleLabel}` : ""}
                  </option>
                ))}
              </select>
            </label>

            <label className="field act-run__prompt-field">
              <span>Task (optional)</span>
              <textarea
                className="act-run__prompt"
                value={promptDraft}
                onChange={(e) => setPromptDraft(e.target.value)}
                rows={3}
                placeholder="Leave blank to ask the agent for the next concrete action."
                disabled={running}
              />
            </label>

            <button
              type="button"
              className="btn btn-primary act-run__send"
              onClick={() => selectedAgent && void runAgent(selectedAgent)}
              disabled={running || !selectedAgent || !canDispatch}
            >
              {running ? (
                <>
                  <Loader2 size={14} className="spin" /> Running…
                </>
              ) : (
                <>
                  <Play size={14} /> Run {selectedAgent?.name ?? "agent"}
                </>
              )}
            </button>

            {!canDispatch ? (
              <p className="muted act-run__gate">
                Add a Strategy (How) in Blueprints to enable dispatch.
              </p>
            ) : null}

            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}

            {runs.length > 0 ? (
              <div className="act-run__results">
                {runs.map((run) => (
                  <div key={run.id} className="act-run__result">
                    <div className="act-run__result-head">
                      <Send size={13} aria-hidden />
                      <span className="act-run__result-agent">
                        {run.agentName}
                      </span>
                      {run.error ? (
                        <span className="act-run__result-error">failed</span>
                      ) : run.reply ? (
                        <span className="act-run__result-ok">done</span>
                      ) : null}
                    </div>
                    {run.error ? (
                      <p className="form-error" role="alert">
                        {run.error}
                      </p>
                    ) : (
                      <pre className="act-run__reply">{run.reply || "…"}</pre>
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="act-page__section studio-panel">
        <h2 className="act-page__section-title">Recent activity</h2>
        {recentEvents.length === 0 ? (
          <p className="muted act-page__empty-note">No activity yet.</p>
        ) : (
          <ul className="act-activity-list">
            {recentEvents.map((e) => (
              <li key={e.id} className="act-activity-row">
                <span className="act-activity-row__type">{e.type}</span>
                <span className="act-activity-row__summary">{e.summary}</span>
              </li>
            ))}
          </ul>
        )}
        <Link to="/log" className="act-page__link">
          View full log →
        </Link>
      </section>
    </div>
  );
}
