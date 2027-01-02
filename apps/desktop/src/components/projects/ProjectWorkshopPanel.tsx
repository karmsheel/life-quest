import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Bot,
  Check,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  PROJECT_WORKSHOP_CONNECTORS,
  PROJECT_WORKSHOP_MACHINES,
  projectDelegationOf,
  resolveTaskRoute,
  type AgentHire,
  type ConnectedAgent,
  type Project,
  type ProjectDelegationConfig,
  type ProjectRoutingRule,
  type ProjectWorkshopConnectorKind,
  type ProjectWorkshopMachine,
  type ProjectWorkshopRun,
} from "@lifequest/vault-core/pure";
import type { Task } from "@lifequest/vault-core/map";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { Button } from "@/components/ui/Button";
import { formatProjectWhen } from "@/lib/projects";

export type ConnectorInfo = {
  id: ProjectWorkshopConnectorKind;
  label: string;
  available: boolean;
  detail: string;
  serverUrl?: string | null;
};

export type WorkspaceOption = {
  id: string;
  name: string;
  path?: string | null;
};

const MODEL_SUGGESTIONS = [
  "Gemini Neon",
  "opencode-go:deepseek-v4.1-flash",
  "opencode-go:subq-savant-1.4-free",
  "opencode-go:iceman-contributor-free",
  "claude-sonnet-4-5",
] as const;

const PROVIDER_SUGGESTIONS = [
  "google",
  "opencode-go",
  "acp-hermes-agent",
  "anthropic",
  "codex",
] as const;

const CONNECTOR_LABELS: Record<ProjectWorkshopConnectorKind, string> = {
  cloudroom: "Cloudroom ADE",
  companion: "Built-in Companion",
};

const RUN_STATUS_LABELS: Record<ProjectWorkshopRun["status"], string> = {
  spawning: "Spawning",
  running: "Running",
  idle: "Report ready",
  done: "Done",
  failed: "Failed",
};

type PanelProps = {
  project: Project;
  connectedAgents: ConnectedAgent[];
  hiredAgents: AgentHire[];
  connectors: ConnectorInfo[];
  workspaces: WorkspaceOption[];
  busy: boolean;
  syncingRunId: string | null;
  onSaveDelegation: (next: ProjectDelegationConfig) => Promise<void>;
  onSyncRun: (runId: string) => Promise<void>;
  onApplyReport: (runId: string, markTaskDone: boolean) => Promise<void>;
  onRefreshConnectors: () => void;
};

export function ProjectWorkshopPanel({
  project,
  connectedAgents,
  hiredAgents,
  connectors,
  workspaces,
  busy,
  syncingRunId,
  onSaveDelegation,
  onSyncRun,
  onApplyReport,
  onRefreshConnectors,
}: PanelProps) {
  const cfg = useMemo(() => projectDelegationOf(project), [project]);

  const [managerVal, setManagerVal] = useState(cfg.managerAgentId ?? "");
  const [connector, setConnector] = useState<ProjectWorkshopConnectorKind>(cfg.connector);
  const [workspaceRef, setWorkspaceRef] = useState(cfg.workspaceRef ?? "");
  const [defaultMachine, setDefaultMachine] = useState<ProjectWorkshopMachine>(
    cfg.defaultMachine,
  );
  const [defaultProvider, setDefaultProvider] = useState(cfg.defaultProvider ?? "");
  const [defaultModel, setDefaultModel] = useState(cfg.defaultModel ?? "");
  const [playbookDraft, setPlaybookDraft] = useState(cfg.playbookMarkdown);

  // New routing rule draft
  const [ruleMatch, setRuleMatch] = useState("");
  const [ruleConnector, setRuleConnector] = useState<ProjectWorkshopConnectorKind>(
    cfg.connector,
  );
  const [ruleProvider, setRuleProvider] = useState("");
  const [ruleModel, setRuleModel] = useState("");
  const [ruleMachine, setRuleMachine] = useState<ProjectWorkshopMachine>(cfg.defaultMachine);
  const [ruleInstruction, setRuleInstruction] = useState("");

  useEffect(() => {
    setManagerVal(cfg.managerAgentId ?? "");
    setConnector(cfg.connector);
    setWorkspaceRef(cfg.workspaceRef ?? "");
    setDefaultMachine(cfg.defaultMachine);
    setDefaultProvider(cfg.defaultProvider ?? "");
    setDefaultModel(cfg.defaultModel ?? "");
    setPlaybookDraft(cfg.playbookMarkdown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const managerOptions = useMemo(() => {
    const options: Array<{ id: string; name: string; label: string }> = [];
    for (const agent of connectedAgents) {
      if (agent.status !== "active") continue;
      options.push({
        id: `connected:${agent.id}`,
        name: agent.name,
        label: `${agent.name} (Connected · Hermes/MCP)`,
      });
    }
    for (const hire of hiredAgents) {
      if (hire.status !== "active") continue;
      options.push({
        id: `hire:${hire.id}`,
        name: hire.name,
        label: hire.roleLabel ? `${hire.name} (${hire.roleLabel})` : hire.name,
      });
    }
    return options;
  }, [connectedAgents, hiredAgents]);

  const defaultsDirty =
    managerVal !== (cfg.managerAgentId ?? "") ||
    connector !== cfg.connector ||
    workspaceRef.trim() !== (cfg.workspaceRef ?? "") ||
    defaultMachine !== cfg.defaultMachine ||
    defaultProvider.trim() !== (cfg.defaultProvider ?? "") ||
    defaultModel.trim() !== (cfg.defaultModel ?? "");

  const playbookDirty = playbookDraft !== cfg.playbookMarkdown;

  async function saveDefaults(e: FormEvent) {
    e.preventDefault();
    const picked = managerOptions.find((m) => m.id === managerVal);
    await onSaveDelegation({
      ...cfg,
      managerAgentId: managerVal || null,
      managerAgentName: picked?.name ?? (managerVal ? cfg.managerAgentName : null),
      connector,
      workspaceRef: workspaceRef.trim() || null,
      defaultMachine,
      defaultProvider: defaultProvider.trim() || null,
      defaultModel: defaultModel.trim() || null,
    });
  }

  async function savePlaybook() {
    await onSaveDelegation({
      ...cfg,
      playbookMarkdown: playbookDraft,
    });
  }

  async function addRule(e: FormEvent) {
    e.preventDefault();
    const match = ruleMatch.trim();
    if (!match) return;
    const rule: ProjectRoutingRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      match,
      connector: ruleConnector,
      provider: ruleProvider.trim() || null,
      model: ruleModel.trim() || null,
      machine: ruleMachine,
      instruction: ruleInstruction.trim() || null,
    };
    await onSaveDelegation({
      ...cfg,
      rules: [...cfg.rules, rule],
    });
    setRuleMatch("");
    setRuleProvider("");
    setRuleModel("");
    setRuleInstruction("");
  }

  async function deleteRule(id: string) {
    await onSaveDelegation({
      ...cfg,
      rules: cfg.rules.filter((r) => r.id !== id),
    });
  }

  const cloudroomInfo = connectors.find((c) => c.id === "cloudroom");

  return (
    <div className="project-workshop" data-testid="project-room-agents">
      {/* 1. Manager & ADE Connector Settings */}
      <section className="studio-panel project-workshop__config">
        <div className="studio-panel__head">
          <div className="project-pipeline__intake-title">
            <Bot size={14} aria-hidden />
            <h2>Manager Agent &amp; ADE Workshop</h2>
          </div>
          <div className="project-workshop__conn-status">
            <span
              className={`projects-chip ${
                cloudroomInfo?.available ? "projects-chip--active" : "projects-chip--paused"
              }`}
              data-testid="workshop-cloudroom-status"
            >
              {cloudroomInfo?.available ? "Cloudroom ready" : "Cloudroom offline"}
            </span>
            <button
              type="button"
              className="project-custom-section__icon-btn"
              onClick={onRefreshConnectors}
              title="Refresh ADE connector status"
              aria-label="Refresh ADE connector status"
            >
              <RefreshCw size={12} aria-hidden />
            </button>
          </div>
        </div>

        <form
          className="project-detail__grid"
          onSubmit={(e) => void saveDefaults(e)}
        >
          <label className="field">
            <span>Project Manager / Triage Agent</span>
            <select
              value={managerVal}
              onChange={(e) => setManagerVal(e.target.value)}
              aria-label="Assigned project manager agent"
              data-testid="project-manager-select"
            >
              <option value="">Auto triage (Playbook rules)</option>
              {managerOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
              {managerVal && !managerOptions.some((o) => o.id === managerVal) ? (
                <option value={managerVal}>
                  {cfg.managerAgentName ?? managerVal}
                </option>
              ) : null}
            </select>
          </label>

          <label className="field">
            <span>Default ADE Workshop Connector</span>
            <select
              value={connector}
              onChange={(e) =>
                setConnector(e.target.value as ProjectWorkshopConnectorKind)
              }
              aria-label="Default workshop connector"
              data-testid="project-connector-select"
            >
              {PROJECT_WORKSHOP_CONNECTORS.map((id) => (
                <option key={id} value={id}>
                  {CONNECTOR_LABELS[id]}
                </option>
              ))}
            </select>
          </label>

          {connector === "cloudroom" ? (
            <>
              <label className="field">
                <span>Cloudroom Project</span>
                <input
                  type="text"
                  list="project-cloudroom-workspaces"
                  value={workspaceRef}
                  onChange={(e) => setWorkspaceRef(e.target.value)}
                  placeholder="e.g. proj_rbrfa73x9x"
                  aria-label="Cloudroom project workspace"
                  data-testid="project-workspace-input"
                />
                <datalist id="project-cloudroom-workspaces">
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                    </option>
                  ))}
                </datalist>
              </label>

              <label className="field">
                <span>Default Execution Machine</span>
                <select
                  value={defaultMachine}
                  onChange={(e) =>
                    setDefaultMachine(e.target.value as ProjectWorkshopMachine)
                  }
                  aria-label="Default Cloudroom machine"
                  data-testid="project-machine-select"
                >
                  {PROJECT_WORKSHOP_MACHINES.map((m) => (
                    <option key={m} value={m}>
                      {m === "local" ? "Local worktree" : "Cloud VM"}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}

          <label className="field">
            <span>Default Provider / Harness</span>
            <input
              type="text"
              list="project-provider-suggestions"
              value={defaultProvider}
              onChange={(e) => setDefaultProvider(e.target.value)}
              placeholder="e.g. google, opencode-go, acp-hermes-agent"
              aria-label="Default provider"
              data-testid="project-default-provider"
            />
            <datalist id="project-provider-suggestions">
              {PROVIDER_SUGGESTIONS.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </label>

          <label className="field">
            <span>Default Model</span>
            <input
              type="text"
              list="project-model-suggestions"
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              placeholder="e.g. Gemini Neon, opencode-go:deepseek-v4.1-flash"
              aria-label="Default model"
              data-testid="project-default-model"
            />
            <datalist id="project-model-suggestions">
              {MODEL_SUGGESTIONS.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>

          <div className="project-detail__actions project-detail__span2">
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !defaultsDirty}
              data-testid="project-delegation-save"
            >
              Save routing defaults
            </Button>
            {cloudroomInfo?.detail ? (
              <span className="muted project-workshop__conn-detail">
                {cloudroomInfo.detail}
              </span>
            ) : null}
          </div>
        </form>
      </section>

      {/* 2. Active & Recent Workshop Runs */}
      <section className="studio-panel" data-testid="project-workshop-runs">
        <div className="studio-panel__head">
          <div className="project-pipeline__intake-title">
            <Play size={14} aria-hidden />
            <h2>Workshop Runs</h2>
          </div>
          <span className="studio-panel__count">{cfg.runs.length}</span>
        </div>

        {cfg.runs.length === 0 ? (
          <p className="muted project-detail__empty">
            No delegated workshop runs yet. Press <strong>Delegate</strong> on any card
            in the Action Kanban board to spin up a model-routed thread.
          </p>
        ) : (
          <ul className="project-workshop__run-list">
            {cfg.runs.map((run) => {
              const syncing = syncingRunId === run.id;
              return (
                <li
                  key={run.id}
                  className="project-workshop__run"
                  data-testid="project-workshop-run"
                  data-run-status={run.status}
                >
                  <div className="project-workshop__run-head">
                    <div className="project-workshop__run-title">
                      <strong>{run.taskTitle}</strong>
                      <span className="muted project-workshop__run-id">
                        {CONNECTOR_LABELS[run.connector]} · {run.externalId}
                        {run.model ? ` · ${run.model}` : ""}
                        {run.machine ? ` (${run.machine})` : ""}
                      </span>
                    </div>
                    <div className="project-workshop__run-actions">
                      <span
                        className={`projects-chip projects-chip--${
                          run.status === "done"
                            ? "done"
                            : run.status === "failed"
                              ? "blocked"
                              : run.status === "idle"
                                ? "paused"
                                : "active"
                        }`}
                      >
                        {RUN_STATUS_LABELS[run.status]}
                      </span>
                      {run.connector === "cloudroom" && run.status !== "done" ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy || syncing}
                          onClick={() => void onSyncRun(run.id)}
                          data-testid="project-run-sync"
                        >
                          <RefreshCw size={12} aria-hidden />
                          {syncing ? "Syncing…" : "Sync"}
                        </Button>
                      ) : null}
                      {run.status !== "done" ? (
                        <Button
                          type="button"
                          variant="primary"
                          disabled={busy}
                          onClick={() => void onApplyReport(run.id, true)}
                          data-testid="project-run-apply"
                        >
                          <Check size={12} aria-hidden /> Accept &amp; Done
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {run.ruleSummary ? (
                    <span className="muted project-workshop__run-rule">
                      Routed by rule: “{run.ruleSummary}” · Started{" "}
                      {formatProjectWhen(run.startedAt)}
                    </span>
                  ) : (
                    <span className="muted project-workshop__run-rule">
                      Started {formatProjectWhen(run.startedAt)}
                    </span>
                  )}
                  {run.report ? (
                    <pre
                      className="project-workshop__run-report"
                      data-testid="project-run-report"
                    >
                      {run.report}
                    </pre>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 3. Living Playbook & Triage Routing Rules */}
      <section className="studio-panel" data-testid="project-playbook-panel">
        <div className="studio-panel__head">
          <div className="project-pipeline__intake-title">
            <Sparkles size={14} aria-hidden />
            <h2>Triage Playbook &amp; Routing Rules</h2>
          </div>
          <span className="studio-panel__count">{cfg.rules.length} rules</span>
        </div>

        <p className="muted project-detail__section-hint">
          When you delegate a task, LifeQuest matches its title and notes against these
          rules in order to pick the right ADE connector and model — and embeds your
          Playbook corpus in the worker prompt.
        </p>

        {cfg.rules.length > 0 ? (
          <ul className="project-workshop__rules">
            {cfg.rules.map((rule) => (
              <li
                key={rule.id}
                className="project-workshop__rule"
                data-testid="project-routing-rule"
              >
                <div className="project-workshop__rule-body">
                  <span className="project-workshop__rule-if">
                    IF matches <strong>{rule.match}</strong>
                  </span>
                  <span className="muted project-workshop__rule-then">
                    → {CONNECTOR_LABELS[rule.connector]}
                    {rule.provider ? ` · ${rule.provider}` : ""}
                    {rule.model ? ` · ${rule.model}` : ""} ({rule.machine})
                    {rule.instruction ? ` — ${rule.instruction}` : ""}
                  </span>
                </div>
                <button
                  type="button"
                  className="project-custom-section__icon-btn project-custom-section__icon-btn--danger"
                  onClick={() => void deleteRule(rule.id)}
                  disabled={busy}
                  aria-label={`Delete rule ${rule.match}`}
                >
                  <Trash2 size={12} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted project-detail__empty">
            No routing rules yet. Add one below (for example: match{" "}
            <code>architecture, UI, spec</code> → <code>Gemini Neon</code>).
          </p>
        )}

        <form
          className="project-workshop__rule-form"
          onSubmit={(e) => void addRule(e)}
        >
          <input
            type="text"
            value={ruleMatch}
            onChange={(e) => setRuleMatch(e.target.value)}
            placeholder="Match keywords (e.g. UI, architecture, spec)"
            aria-label="Rule match keywords"
            data-testid="project-rule-match"
          />
          <select
            value={ruleConnector}
            onChange={(e) =>
              setRuleConnector(e.target.value as ProjectWorkshopConnectorKind)
            }
            aria-label="Rule connector"
          >
            {PROJECT_WORKSHOP_CONNECTORS.map((id) => (
              <option key={id} value={id}>
                {CONNECTOR_LABELS[id]}
              </option>
            ))}
          </select>
          <input
            type="text"
            list="project-provider-suggestions"
            value={ruleProvider}
            onChange={(e) => setRuleProvider(e.target.value)}
            placeholder="Provider (optional)"
            aria-label="Rule provider"
            data-testid="project-rule-provider"
          />
          <input
            type="text"
            list="project-model-suggestions"
            value={ruleModel}
            onChange={(e) => setRuleModel(e.target.value)}
            placeholder="Model (e.g. Gemini Neon)"
            aria-label="Rule model"
            data-testid="project-rule-model"
          />
          <select
            value={ruleMachine}
            onChange={(e) =>
              setRuleMachine(e.target.value as ProjectWorkshopMachine)
            }
            aria-label="Rule machine"
          >
            {PROJECT_WORKSHOP_MACHINES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={ruleInstruction}
            onChange={(e) => setRuleInstruction(e.target.value)}
            placeholder="Extra instruction for this rule (optional)"
            aria-label="Rule instruction"
            data-testid="project-rule-instruction"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={busy || !ruleMatch.trim()}
            data-testid="project-rule-add"
          >
            <Plus size={13} aria-hidden /> Add rule
          </Button>
        </form>

        <div className="project-workshop__corpus">
          <span className="project-detail__next-label">
            Project Playbook Corpus (inherited by every delegated thread)
          </span>
          <LiveMarkdownEditor
            value={playbookDraft}
            onChange={setPlaybookDraft}
            slug={project.domainSlug ?? ""}
            ariaLabel="Project playbook corpus"
            placeholder="Record how you want agents to manage this project — coding standards, review expectations, preferred verification steps…"
            testId="project-playbook-editor"
          />
          <div className="project-detail__actions">
            <Button
              type="button"
              variant="primary"
              disabled={busy || !playbookDirty}
              onClick={() => void savePlaybook()}
              data-testid="project-playbook-save"
            >
              Save playbook
            </Button>
            {playbookDirty ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setPlaybookDraft(cfg.playbookMarkdown)}
              >
                Discard
              </Button>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}

type DelegateModalProps = {
  project: Project;
  task: Task;
  workspaces: WorkspaceOption[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (payload: {
    connector: ProjectWorkshopConnectorKind;
    workspaceRef: string;
    machine: ProjectWorkshopMachine;
    provider: string | null;
    model: string | null;
    extraNote: string;
    saveAsRule: { match: string; instruction: string | null } | null;
  }) => Promise<void>;
};

export function ProjectDelegateModal({
  project,
  task,
  workspaces,
  busy,
  error,
  onCancel,
  onConfirm,
}: DelegateModalProps) {
  const cfg = useMemo(() => projectDelegationOf(project), [project]);
  const resolved = useMemo(() => resolveTaskRoute(task, project), [task, project]);

  const [connector, setConnector] = useState<ProjectWorkshopConnectorKind>(
    resolved.connector,
  );
  const [workspaceRef, setWorkspaceRef] = useState(
    cfg.workspaceRef ?? workspaces[0]?.id ?? "",
  );
  const [machine, setMachine] = useState<ProjectWorkshopMachine>(resolved.machine);
  const [provider, setProvider] = useState(resolved.provider ?? "");
  const [model, setModel] = useState(resolved.model ?? "");
  const [extraNote, setExtraNote] = useState("");
  const [rememberRule, setRememberRule] = useState(false);
  const [ruleMatch, setRuleMatch] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onCancel]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await onConfirm({
      connector,
      workspaceRef: workspaceRef.trim(),
      machine,
      provider: provider.trim() || null,
      model: model.trim() || null,
      extraNote: extraNote.trim(),
      saveAsRule:
        rememberRule && ruleMatch.trim()
          ? { match: ruleMatch.trim(), instruction: extraNote.trim() || null }
          : null,
    });
  }

  return createPortal(
    <div
      className="project-modal-backdrop"
      data-testid="project-delegate-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="project-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delegate-modal-title"
        data-testid="project-delegate-modal"
      >
        <div className="project-modal__head">
          <div className="project-modal__heading">
            <h2 id="delegate-modal-title" className="project-modal__title">
              Delegate task to Workshop
            </h2>
            <p className="muted project-modal__hint">
              {task.title}
            </p>
          </div>
          <button
            type="button"
            className="project-modal__close"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close delegate dialog"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <form className="project-modal__form" onSubmit={(e) => void onSubmit(e)}>
          <div className="project-workshop__triage-banner" data-testid="delegate-triage-reason">
            <SlidersHorizontal size={13} aria-hidden />
            <span>
              <strong>Triage:</strong> {resolved.reason}
              {cfg.managerAgentName ? ` · Manager: ${cfg.managerAgentName}` : ""}
            </span>
          </div>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="project-detail__grid">
            <label className="field">
              <span>ADE Workshop Connector</span>
              <select
                value={connector}
                onChange={(e) =>
                  setConnector(e.target.value as ProjectWorkshopConnectorKind)
                }
                data-testid="delegate-connector"
              >
                {PROJECT_WORKSHOP_CONNECTORS.map((id) => (
                  <option key={id} value={id}>
                    {CONNECTOR_LABELS[id]}
                  </option>
                ))}
              </select>
            </label>

            {connector === "cloudroom" ? (
              <label className="field">
                <span>Cloudroom Project</span>
                <input
                  type="text"
                  list="delegate-workspaces-list"
                  value={workspaceRef}
                  onChange={(e) => setWorkspaceRef(e.target.value)}
                  placeholder="e.g. proj_rbrfa73x9x"
                  data-testid="delegate-workspace"
                />
                <datalist id="delegate-workspaces-list">
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                    </option>
                  ))}
                </datalist>
              </label>
            ) : (
              <div className="field">
                <span>Target</span>
                <p className="muted" style={{ margin: "0.45rem 0 0", fontSize: "0.82rem" }}>
                  Opens a task-linked chat in the LifeQuest Companion dock.
                </p>
              </div>
            )}

            {connector === "cloudroom" ? (
              <>
                <label className="field">
                  <span>Machine</span>
                  <select
                    value={machine}
                    onChange={(e) =>
                      setMachine(e.target.value as ProjectWorkshopMachine)
                    }
                    data-testid="delegate-machine"
                  >
                    {PROJECT_WORKSHOP_MACHINES.map((m) => (
                      <option key={m} value={m}>
                        {m === "local" ? "Local worktree" : "Cloud VM"}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Provider</span>
                  <input
                    type="text"
                    list="delegate-providers"
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                    placeholder="e.g. google, opencode-go"
                    data-testid="delegate-provider"
                  />
                  <datalist id="delegate-providers">
                    {PROVIDER_SUGGESTIONS.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </label>

                <label className="field project-detail__span2">
                  <span>Model</span>
                  <input
                    type="text"
                    list="delegate-models"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="e.g. Gemini Neon, opencode-go:deepseek-v4.1-flash"
                    data-testid="delegate-model"
                  />
                  <datalist id="delegate-models">
                    {MODEL_SUGGESTIONS.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </label>
              </>
            ) : null}

            <label className="field project-detail__span2">
              <span>Instruction for this run (optional)</span>
              <textarea
                rows={2}
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                placeholder="Any specific direction or constraints to include with the project Playbook…"
                data-testid="delegate-note"
              />
            </label>

            <div className="project-detail__span2 project-workshop__learn-box">
              <label className="project-checklist__label">
                <input
                  type="checkbox"
                  checked={rememberRule}
                  onChange={(e) => setRememberRule(e.target.checked)}
                  data-testid="delegate-remember-rule"
                />
                <span>Save this routing choice as a Playbook rule for future tasks</span>
              </label>
              {rememberRule ? (
                <input
                  type="text"
                  value={ruleMatch}
                  onChange={(e) => setRuleMatch(e.target.value)}
                  placeholder="Match keywords (e.g. UI, architecture, MCP)"
                  aria-label="Keywords to remember for this routing rule"
                  data-testid="delegate-remember-match"
                />
              ) : null}
            </div>
          </div>

          <div className="project-detail__actions project-modal__actions">
            <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || (connector === "cloudroom" && !workspaceRef.trim())}
              data-testid="project-delegate-submit"
            >
              {busy
                ? "Spawning…"
                : connector === "cloudroom"
                  ? "Spin up Cloudroom thread"
                  : "Send to Companion"}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
