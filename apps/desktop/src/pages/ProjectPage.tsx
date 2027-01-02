import "@/styles/projects.css";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  Bot,
  CalendarRange,
  Clock,
  Columns3,
  GitBranch,
  Inbox,
  LayoutGrid,
  PencilLine,
  Plus,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  daysUntilDeadline,
  liveAreas,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  projectDelegationOf,
  todayLocalIso,
  unlockedAreas,
  type Asset,
  type ConnectedAgent,
  type Project,
  type ProjectDelegationConfig,
  type ProjectPriority,
  type ProjectSection,
  type ProjectSectionKind,
  type ProjectSectionPlacement,
  type ProjectStatus,
  type ProjectUpdatePatch,
  type ProjectWorkshopConnectorKind,
  type ProjectWorkshopMachine,
  type ProjectWorkshopRun,
  type SignalRecord,
} from "@lifequest/vault-core/pure";
import type { MapCommand, Task } from "@lifequest/vault-core/map";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import {
  createEmptyProjectSection,
  ProjectCustomSections,
  ProjectSectionPicker,
} from "@/components/projects/ProjectCustomSections";
import { ProjectGantt } from "@/components/projects/ProjectGantt";
import {
  ProjectDelegateModal,
  ProjectWorkshopPanel,
  type ConnectorInfo,
  type WorkspaceOption,
} from "@/components/projects/ProjectWorkshopPanel";
import { TaskBoard } from "@/components/tasks/TaskBoard";
import { Button } from "@/components/ui/Button";
import { api, hasBridgeMethod } from "@/lib/ipc";
import {
  formatProjectDay,
  formatProjectWhen,
  PROJECT_PRIORITY_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_SUGGESTIONS,
} from "@/lib/projects";
import {
  sendToAgentContext,
  sendToAgentKickoff,
  sendToAgentTitle,
} from "@/lib/task-send";
import { useChatDock } from "@/state/ChatDockProvider";
import { useChatSessionsOptional } from "@/state/ChatSessionsProvider";
import { useLiveData } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";

/**
 * Execute · one project — the Project HQ dashboard, collection point and
 * control space.
 *
 * Separates the visual/action workspace (`Action`: Notebox → Kanban pipeline,
 * full-bleed TaskBoard, and Roadmap Gantt) from the calm thinking/reference
 * space (`Knowledge`: Context doc, user-added Markdown/Checklist/Links/
 * Milestones sections, editable Repositories, Notebox archive, and Assets) and
 * the audit trail (`History`: Progress timeline, Decisions, Activity).
 */

type ProjectRoom = "action" | "knowledge" | "agents" | "history";
type ActionView = "pipeline" | "board" | "roadmap";

const DECISION_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
};

type Attrs = {
  title: string;
  summary: string;
  projectType: string;
  source: string;
  sourceUrl: string;
  status: ProjectStatus;
  priority: "" | ProjectPriority;
  goalId: string;
  domainSlug: string;
  startDate: string;
  targetDate: string;
};

type Standing = {
  stateNote: string;
  nextAction: string;
};

const EMPTY_ATTRS: Attrs = {
  title: "",
  summary: "",
  projectType: "",
  source: "",
  sourceUrl: "",
  status: "open",
  priority: "",
  goalId: "",
  domainSlug: "",
  startDate: "",
  targetDate: "",
};

function attrsFrom(project: Project): Attrs {
  return {
    title: project.title,
    summary: project.summary ?? "",
    projectType: project.projectType ?? "",
    source: project.source ?? "",
    sourceUrl: project.sourceUrl ?? "",
    status: project.status,
    priority: project.priority ?? "",
    goalId: project.goalId ?? "",
    domainSlug: project.domainSlug ?? "",
    startDate: project.startDate ?? "",
    targetDate: project.targetDate ?? "",
  };
}

function standingFrom(project: Project): Standing {
  return {
    stateNote: project.stateNote ?? "",
    nextAction: project.nextAction ?? "",
  };
}

function payloadId(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const id = (payload as { id?: unknown }).id;
  return typeof id === "string" ? id : null;
}

function byNewest<T extends { createdAt: string }>(records: T[]): T[] {
  return records.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.trunc(value)));
}

function clip(value: string, max = 180): string {
  const line = value.trim().replace(/\s+/g, " ");
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function signalSummary(signal: SignalRecord): string {
  if (signal.body.trim()) return clip(signal.body);
  if (signal.attachment?.kind === "link") return clip(signal.attachment.url);
  if (signal.attachment?.kind === "image") return clip(signal.attachment.name);
  if (signal.attachment?.kind === "file") return clip(signal.attachment.name);
  return "";
}

function signalTaskTitle(signal: SignalRecord): string {
  if (signal.title?.trim()) return clip(signal.title, 120);
  return clip(signalSummary(signal) || "Captured note", 120);
}

function targetPressure(
  targetDate: string | null,
  today: string,
): { label: string; tone: "normal" | "amber" | "red" } | null {
  if (!targetDate) return null;
  const days = daysUntilDeadline(targetDate, today);
  if (days === null) return { label: `Target ${formatProjectDay(targetDate)}`, tone: "normal" };
  if (days < 0) return { label: `${Math.abs(days)}d overdue`, tone: "red" };
  if (days === 0) return { label: "Due today", tone: "red" };
  if (days <= 14) return { label: `${days}d left`, tone: "red" };
  if (days <= 30) return { label: `Target ${formatProjectDay(targetDate)}`, tone: "amber" };
  return { label: `Target ${formatProjectDay(targetDate)}`, tone: "normal" };
}

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { snapshot, refresh, reloadGeneration } = useVault();
  const liveRevision = useLiveData();
  const chatDock = useChatDock();
  const chatSessions = useChatSessionsOptional();
  const today = todayLocalIso();

  const [project, setProject] = useState<Project | null>(null);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [signals, setSignals] = useState<SignalRecord[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [connectedAgents, setConnectedAgents] = useState<ConnectedAgent[]>([]);
  const [connectors, setConnectors] = useState<ConnectorInfo[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [delegatingTask, setDelegatingTask] = useState<Task | null>(null);
  const [delegateError, setDelegateError] = useState<string | null>(null);
  const [syncingRunId, setSyncingRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Room & view state
  const [room, setRoom] = useState<ProjectRoom>("action");
  const [actionView, setActionView] = useState<ActionView>("pipeline");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editingStanding, setEditingStanding] = useState(false);

  // Form drafts
  const [attrs, setAttrs] = useState<Attrs>(EMPTY_ATTRS);
  const [standing, setStanding] = useState<Standing>({
    stateNote: "",
    nextAction: "",
  });
  const [progressDraft, setProgressDraft] = useState(0);
  const [progressNote, setProgressNote] = useState("");
  const [contextDraft, setContextDraft] = useState("");
  const [repoDraft, setRepoDraft] = useState("");
  const [captureDraft, setCaptureDraft] = useState("");
  const [capturing, setCapturing] = useState(false);

  const load = useCallback(async () => {
    if (!id) {
      setPageError("Project id is missing from the address.");
      setProject(null);
      setLoading(false);
      return;
    }
    try {
      const result = await api().projectsGet(id);
      if (!result.ok) {
        setPageError(result.error);
        setProject(null);
        return;
      }
      setProject(result.value);
      setPageError(null);
    } catch (e) {
      setPageError(e instanceof Error ? e.message : "Failed to load project");
      setProject(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load, reloadGeneration, liveRevision]);

  useEffect(() => {
    if (!project) return;
    setAttrs(attrsFrom(project));
    setStanding(standingFrom(project));
    setContextDraft(project.bodyMarkdown ?? "");
    setProgressDraft(project.progress ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const loadWorkshopMeta = useCallback(() => {
    void (async () => {
      try {
        if (!hasBridgeMethod("connectedAgentsList")) return;
        const result = await api().connectedAgentsList();
        if (result.ok) setConnectedAgents(result.value);
      } catch {
        setConnectedAgents([]);
      }
    })();
    void (async () => {
      try {
        if (!hasBridgeMethod("workshopConnectors")) return;
        const result = await api().workshopConnectors!();
        if (result.ok) setConnectors(result.value);
      } catch {
        setConnectors([]);
      }
    })();
    void (async () => {
      try {
        if (!hasBridgeMethod("workshopWorkspaces")) return;
        const result = await api().workshopWorkspaces!("cloudroom");
        if (result.ok) setWorkspaces(result.value);
      } catch {
        setWorkspaces([]);
      }
    })();
  }, []);

  useEffect(() => {
    loadWorkshopMeta();
  }, [loadWorkshopMeta, reloadGeneration]);

  useEffect(() => {
    void (async () => {
      try {
        const result = await api().signalChainList();
        setSignals(result.ok ? result.value.records : []);
      } catch {
        setSignals([]);
      }
    })();
    void (async () => {
      try {
        if (!hasBridgeMethod("projectsList")) return;
        const result = await api().projectsList();
        if (result.ok) setAllProjects(result.value.records);
      } catch {
        // Keep current list on transient error.
      }
    })();
    void (async () => {
      try {
        if (!hasBridgeMethod("assetsList")) return;
        const result = await api().assetsList();
        if (result.ok) setAssets(result.value);
      } catch {
        setAssets([]);
      }
    })();
  }, [reloadGeneration, liveRevision]);

  const goalLabel = useMemo(() => {
    if (!project?.goalId) return "No goal";
    const goal = (snapshot?.goals ?? []).find((g) => g.id === project.goalId);
    return goal?.name ?? `${project.goalId} (missing)`;
  }, [project?.goalId, snapshot]);

  const domainLabel = useMemo(() => {
    if (!project?.domainSlug) return "Unassigned";
    return (
      (snapshot?.domains ?? []).find((d) => d.slug === project.domainSlug)?.meta
        .name ?? project.domainSlug
    );
  }, [project?.domainSlug, snapshot]);

  const liveDomains = useMemo(
    () => unlockedAreas(snapshot?.domains ?? []),
    [snapshot],
  );

  const boardAreas = useMemo(
    () => liveAreas(snapshot?.domains ?? []).map((d) => ({ slug: d.slug, name: d.meta.name })),
    [snapshot],
  );

  const tasks = useMemo(
    () => (snapshot?.map?.tasks ?? []).filter((t) => t.links.projectId === id),
    [snapshot, id],
  );

  const doneTaskCount = useMemo(
    () => tasks.filter((t) => t.column === "done").length,
    [tasks],
  );

  const promotedSignalIds = useMemo(() => {
    const ids = new Set<string>();
    for (const task of tasks) {
      if (task.links.signalId) ids.add(task.links.signalId);
    }
    return ids;
  }, [tasks]);

  /**
   * Both direct Notebox captures tagged to this project (`signal.projectId === id`)
   * AND captures linked through this project's tasks (`task.links.signalId`).
   */
  const projectSignals = useMemo(() => {
    const seen = new Set<string>();
    const list: SignalRecord[] = [];
    for (const record of signals) {
      if (record.deletedAt) continue;
      const isDirect = record.projectId === id;
      const isViaTask = promotedSignalIds.has(record.id);
      if (!isDirect && !isViaTask) continue;
      if (seen.has(record.id)) continue;
      seen.add(record.id);
      list.push(record);
    }
    return byNewest(list);
  }, [signals, id, promotedSignalIds]);

  const projectAssets = useMemo(
    () => assets.filter((asset) => Boolean(id && asset.projectIds?.includes(id))),
    [assets, id],
  );

  const decisions = useMemo(
    () =>
      byNewest(
        (snapshot?.decisions ?? []).filter(
          (d) => d.target.type === "project" && d.target.id === id,
        ),
      ),
    [snapshot, id],
  );

  const pendingDecisionsCount = useMemo(
    () => decisions.filter((d) => d.status === "pending").length,
    [decisions],
  );

  const logLines = useMemo(
    () =>
      byNewest(
        (snapshot?.log ?? []).filter((event) => payloadId(event.payload) === id),
      ),
    [snapshot, id],
  );

  const updates = useMemo(
    () => (project ? [...project.updates].reverse() : []),
    [project],
  );

  const delegation = useMemo(() => projectDelegationOf(project), [project]);
  const workshopRunsByTaskId = useMemo(() => {
    const map = new Map<string, ProjectWorkshopRun>();
    for (const run of delegation.runs) {
      if (!map.has(run.taskId)) map.set(run.taskId, run);
    }
    return map;
  }, [delegation.runs]);
  const activeRunCount = useMemo(
    () =>
      delegation.runs.filter(
        (r) => r.status === "running" || r.status === "spawning" || r.status === "idle",
      ).length,
    [delegation.runs],
  );

  const sections = project?.sections ?? [];
  const knowledgeSectionCount = sections.filter(
    (s) => (s.placement ?? "knowledge") === "knowledge",
  ).length;
  const milestoneCount = sections.reduce(
    (acc, sec) => acc + (sec.kind === "milestones" ? sec.items.length : 0),
    0,
  );

  const attrsDirty =
    project !== null &&
    (attrs.title !== project.title ||
      attrs.summary !== (project.summary ?? "") ||
      attrs.projectType !== (project.projectType ?? "") ||
      attrs.source !== (project.source ?? "") ||
      attrs.sourceUrl !== (project.sourceUrl ?? "") ||
      attrs.status !== project.status ||
      attrs.priority !== (project.priority ?? "") ||
      attrs.goalId !== (project.goalId ?? "") ||
      attrs.domainSlug !== (project.domainSlug ?? "") ||
      attrs.startDate !== (project.startDate ?? "") ||
      attrs.targetDate !== (project.targetDate ?? ""));

  const standingDirty =
    project !== null &&
    (standing.stateNote !== (project.stateNote ?? "") ||
      standing.nextAction !== (project.nextAction ?? ""));

  const contextDirty = project !== null && contextDraft !== project.bodyMarkdown;

  async function save(patch: ProjectUpdatePatch): Promise<Project | null> {
    if (!project || busy) return null;
    setBusy(true);
    setActionError(null);
    try {
      const result = await api().projectsUpdate(project.id, patch);
      if (!result.ok) {
        setActionError(result.error);
        return null;
      }
      setProject(result.value);
      await refresh();
      return result.value;
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to save project");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function onTogglePin() {
    if (!project) return;
    await save({ pinned: !(project.pinned ?? false) });
  }

  async function onSaveAttrs(e: FormEvent) {
    e.preventDefault();
    if (!attrs.title.trim()) {
      setActionError("Title is required");
      return;
    }
    const next = await save({
      title: attrs.title.trim(),
      summary: attrs.summary.trim(),
      projectType: attrs.projectType.trim() || null,
      source: attrs.source.trim() || null,
      sourceUrl: attrs.sourceUrl.trim() || null,
      status: attrs.status,
      priority: attrs.priority || null,
      goalId: attrs.goalId || null,
      domainSlug: attrs.domainSlug || null,
      startDate: attrs.startDate || null,
      targetDate: attrs.targetDate || null,
    });
    if (next) setAttrs(attrsFrom(next));
  }

  async function onSaveStanding(e: FormEvent) {
    e.preventDefault();
    const next = await save({
      stateNote: standing.stateNote.trim(),
      nextAction: standing.nextAction.trim() || null,
    });
    if (next) {
      setStanding(standingFrom(next));
      setEditingStanding(false);
    }
  }

  async function onLogProgress(e?: FormEvent) {
    e?.preventDefault();
    if (!progressNote.trim()) {
      setActionError("Write a note with the progress you are logging.");
      return;
    }
    const next = await save({
      progress: progressDraft,
      addUpdate: { note: progressNote.trim(), progress: progressDraft },
    });
    if (next) {
      setProgressDraft(next.progress);
      setProgressNote("");
      setLogOpen(false);
    }
  }

  async function onSaveContext() {
    const next = await save({ bodyMarkdown: contextDraft });
    if (next) setContextDraft(next.bodyMarkdown);
  }

  async function onSaveSections(nextSections: ProjectSection[]) {
    await save({ sections: nextSections });
  }

  async function onSaveDelegation(nextDelegation: ProjectDelegationConfig) {
    await save({ delegation: nextDelegation });
  }

  async function onSyncWorkshopRun(runId: string) {
    if (!project || !hasBridgeMethod("workshopSyncRun")) return;
    setSyncingRunId(runId);
    setActionError(null);
    try {
      const res = await api().workshopSyncRun!(project.id, runId);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      setProject(res.value.project);
      await refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to sync workshop run");
    } finally {
      setSyncingRunId(null);
    }
  }

  async function onApplyWorkshopReport(runId: string, markTaskDone: boolean) {
    if (!project || !hasBridgeMethod("workshopApplyReport")) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api().workshopApplyReport!({
        projectId: project.id,
        runId,
        markTaskDone,
      });
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      setProject(res.value.project);
      await refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Failed to apply workshop report");
    } finally {
      setBusy(false);
    }
  }

  async function onConfirmDelegate(payload: {
    connector: ProjectWorkshopConnectorKind;
    workspaceRef: string;
    machine: ProjectWorkshopMachine;
    provider: string | null;
    model: string | null;
    extraNote: string;
    saveAsRule: { match: string; instruction: string | null } | null;
  }) {
    if (!project || !delegatingTask) return;
    if (payload.connector === "companion") {
      setBusy(true);
      setDelegateError(null);
      try {
        if (payload.saveAsRule) {
          const cur = projectDelegationOf(project);
          await save({
            delegation: {
              ...cur,
              rules: [
                {
                  id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  match: payload.saveAsRule.match,
                  connector: "companion",
                  provider: null,
                  model: null,
                  machine: cur.defaultMachine,
                  instruction: payload.saveAsRule.instruction,
                },
                ...cur.rules,
              ],
            },
          });
        }
        const res = await onSendToAgent(delegatingTask);
        if (!res.ok) {
          setDelegateError(res.error);
          return;
        }
        setDelegatingTask(null);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!hasBridgeMethod("workshopDelegate")) {
      setDelegateError("Workshop connector bridge is unavailable in this environment.");
      return;
    }
    setBusy(true);
    setDelegateError(null);
    try {
      const res = await api().workshopDelegate!({
        projectId: project.id,
        taskId: delegatingTask.id,
        connector: payload.connector,
        workspaceRef: payload.workspaceRef,
        machine: payload.machine,
        provider: payload.provider,
        model: payload.model,
        extraNote: payload.extraNote,
        saveAsRule: payload.saveAsRule,
      });
      if (!res.ok) {
        setDelegateError(res.error);
        return;
      }
      setProject(res.value.project);
      setDelegatingTask(null);
      await refresh();
    } catch (e) {
      setDelegateError(e instanceof Error ? e.message : "Failed to delegate task");
    } finally {
      setBusy(false);
    }
  }

  async function onAddSection(
    kind: ProjectSectionKind,
    title: string,
    placement: ProjectSectionPlacement,
  ) {
    const created = createEmptyProjectSection(kind, title, placement);
    const updated = await save({ sections: [...sections, created] });
    if (updated) {
      setPickerOpen(false);
      setRoom(placement === "action" ? "action" : "knowledge");
    }
  }

  async function onAddRepo(e: FormEvent) {
    e.preventDefault();
    if (!project) return;
    const url = repoDraft.trim();
    if (!url) return;
    const nextUrls = [...(project.repoUrls ?? []), url];
    const updated = await save({ repoUrls: nextUrls });
    if (updated) setRepoDraft("");
  }

  async function onRemoveRepo(url: string) {
    if (!project) return;
    const nextUrls = (project.repoUrls ?? []).filter((item) => item !== url);
    await save({ repoUrls: nextUrls });
  }

  const onMapCommand = useCallback(
    async (command: MapCommand) => {
      if (!hasBridgeMethod("mapApply")) return;
      const result = await api().mapApply(command);
      if (result.ok) await refresh();
      else setActionError(result.error);
    },
    [refresh],
  );

  const onPromoteSignal = useCallback(
    async (signal: SignalRecord) => {
      if (!project) return;
      await onMapCommand({
        type: "createTask",
        title: signalTaskTitle(signal),
        column: "today",
        links: {
          projectId: project.id,
          signalId: signal.id,
          ...(project.domainSlug ? { domainSlug: project.domainSlug } : {}),
        },
      });
    },
    [onMapCommand, project],
  );

  const onPromoteTextToTask = useCallback(
    async (text: string) => {
      if (!project || !text.trim()) return;
      await onMapCommand({
        type: "createTask",
        title: clip(text, 120),
        column: "backlog",
        links: {
          projectId: project.id,
          ...(project.domainSlug ? { domainSlug: project.domainSlug } : {}),
        },
      });
    },
    [onMapCommand, project],
  );

  async function onCaptureNote(e: FormEvent) {
    e.preventDefault();
    if (!project || capturing) return;
    const body = captureDraft.trim();
    if (!body || !hasBridgeMethod("signalChainCreate")) return;
    setCapturing(true);
    setActionError(null);
    try {
      const result = await api().signalChainCreate({
        type: "idea",
        body,
        projectId: project.id,
        domainSlug: project.domainSlug,
      });
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setCaptureDraft("");
      setSignals((prev) => [result.value, ...prev]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to capture note");
    } finally {
      setCapturing(false);
    }
  }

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
        const projectRoster = allProjects.length > 0 ? allProjects : project ? [project] : [];
        chatDock.requestSession({
          id: created.value.id,
          kickoff: sendToAgentKickoff(
            task,
            sendToAgentContext(snapshot.map, task, snapshot.goals, projectRoster, boardAreas),
          ),
          session: created.value,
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
    [allProjects, boardAreas, chatDock, project, refresh, snapshot],
  );

  const onOpenChat = useCallback(
    (chatId: string) => {
      chatDock.requestSession({ id: chatId });
    },
    [chatDock],
  );

  if (loading && !project) {
    return <p className="muted">Loading project…</p>;
  }

  if (!project) {
    return (
      <div className="project-detail studio-sheet" data-testid="project-detail">
        <Link to="/projects" className="project-detail__back" data-testid="project-back">
          ← Projects
        </Link>
        <p className="form-error" role="alert" data-testid="project-missing">
          {pageError ?? "Project not found."}
        </p>
      </div>
    );
  }

  const pressure = targetPressure(project.targetDate, today);
  const canCapture = hasBridgeMethod("signalChainCreate");
  const boardProjects = allProjects.length > 0 ? allProjects : [project];

  return (
    <div className="project-detail project-hq studio-sheet" data-testid="project-detail">
      {/* ── Command Header ─────────────────────────────────────────────── */}
      <div className="project-hq__top">
        <Link to="/projects" className="project-detail__back" data-testid="project-back">
          ← Projects
        </Link>

        <header className="project-hq__header">
          <div className="project-hq__title-block">
            <p className="act-page__eyebrow muted">Project</p>
            <div className="project-hq__title-row">
              <h1 className="studio-sheet__title" data-testid="project-title">
                {project.title}
              </h1>
              <span
                className={`projects-chip projects-chip--${project.status}`}
                data-testid="project-status"
                data-status={project.status}
              >
                {PROJECT_STATUS_LABELS[project.status]}
              </span>
              <button
                type="button"
                className={`project-hq__pin-btn${project.pinned ? " is-pinned" : ""}`}
                onClick={() => void onTogglePin()}
                disabled={busy}
                aria-pressed={Boolean(project.pinned)}
                data-testid="project-pin"
                title={
                  project.pinned
                    ? "Unpin project from the navigation rail"
                    : "Pin project to the navigation rail"
                }
              >
                <Star size={13} aria-hidden />
                {project.pinned ? "Pinned" : "Pin"}
              </button>
            </div>
            {project.summary ? (
              <p className="project-detail__summary muted">{project.summary}</p>
            ) : null}
          </div>

          <div className="project-hq__header-actions">
            <Button
              type="button"
              variant={pickerOpen ? "primary" : "outline"}
              onClick={() => setPickerOpen((v) => !v)}
              data-testid="project-add-section"
              aria-expanded={pickerOpen}
            >
              <Plus size={14} aria-hidden /> Add section
            </Button>
            <Button
              type="button"
              variant={logOpen ? "primary" : "outline"}
              onClick={() => setLogOpen((v) => !v)}
              data-testid="project-toggle-log"
              aria-expanded={logOpen}
            >
              <Plus size={14} aria-hidden /> Log progress
            </Button>
            <Button
              type="button"
              variant={detailsOpen ? "primary" : "outline"}
              onClick={() => setDetailsOpen((v) => !v)}
              data-testid="project-toggle-details"
              aria-expanded={detailsOpen}
            >
              <SlidersHorizontal size={13} aria-hidden /> Details
            </Button>
          </div>
        </header>

        {/* Provenance & Meta strip */}
        <div className="project-detail__meta">
          <span>{goalLabel}</span>
          <span>{domainLabel}</span>
          {project.projectType ? (
            <span data-testid="project-type">{project.projectType}</span>
          ) : null}
          {project.source ? (
            <span data-testid="project-source">From {project.source}</span>
          ) : null}
          {project.sourceUrl ? (
            <a
              className="project-detail__source-link"
              data-testid="project-source-link"
              href={project.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {project.sourceUrl}
            </a>
          ) : null}
          {project.priority ? (
            <span>{PROJECT_PRIORITY_LABELS[project.priority]}</span>
          ) : null}
          {delegation.managerAgentName ? (
            <span data-testid="project-manager-pill">
              Manager: {delegation.managerAgentName}
            </span>
          ) : null}
          {delegation.workspaceRef ? (
            <span data-testid="project-workspace-pill">
              Workshop: {delegation.workspaceRef}
            </span>
          ) : null}
          {project.startDate ? (
            <span>Started {formatProjectDay(project.startDate)}</span>
          ) : null}
          {project.targetDate ? (
            <span
              className={
                pressure?.tone === "red"
                  ? "project-hq__meta-urgent"
                  : pressure?.tone === "amber"
                    ? "project-hq__meta-warn"
                    : undefined
              }
            >
              Target {formatProjectDay(project.targetDate)}
              {pressure && !pressure.label.startsWith("Target")
                ? ` (${pressure.label})`
                : ""}
            </span>
          ) : null}
          <span className="muted">
            Updated {formatProjectWhen(project.updatedAt)}
          </span>
        </div>

        {/* Progress strip */}
        <div
          className="project-detail__progress"
          data-testid="project-progress"
          data-value={project.progress}
        >
          <span className="project-detail__progress-caption muted">Progress</span>
          <span className="project-detail__progress-value">
            <span data-testid="project-progress-value">{project.progress}%</span>
          </span>
          <span className="projects-progress__track project-detail__bar">
            <span
              className={`projects-progress__fill${
                project.status === "blocked" ? " is-blocked" : ""
              }`}
              style={{ width: `${project.progress}%` }}
            />
          </span>
          <span className="muted project-hq__task-ratio">
            {doneTaskCount}/{tasks.length} tasks done
          </span>
        </div>

        {/* Compact inline-editable Standing + Next Action strip */}
        {editingStanding ? (
          <form
            className="studio-panel project-hq__standing-form"
            onSubmit={(e) => void onSaveStanding(e)}
          >
            <div className="project-detail__grid">
              <label className="field">
                <span>Next action</span>
                <input
                  value={standing.nextAction}
                  onChange={(e) =>
                    setStanding((prev) => ({ ...prev, nextAction: e.target.value }))
                  }
                  aria-label="Project next action"
                  data-testid="project-next-action"
                  placeholder="The one thing to do next"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>State note</span>
                <input
                  value={standing.stateNote}
                  onChange={(e) =>
                    setStanding((prev) => ({ ...prev, stateNote: e.target.value }))
                  }
                  aria-label="Project state note"
                  data-testid="project-state-note"
                  placeholder="Where it stands right now, in your own words"
                />
              </label>
            </div>
            <div className="project-detail__actions">
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !standingDirty}
                data-testid="project-standing-save"
              >
                Save standing
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setStanding(standingFrom(project));
                  setEditingStanding(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="project-hq__standing-strip">
            <div className="project-hq__callout project-hq__callout--next">
              <span className="project-detail__next-label">Next action</span>
              <span className="project-detail__next-text">
                {project.nextAction || "Nothing chosen yet."}
              </span>
            </div>
            <div className="project-hq__callout project-hq__callout--state">
              <span className="project-detail__next-label">Where it stands</span>
              <p className="project-detail__state-note">
                {project.stateNote || "No standing note yet."}
              </p>
            </div>
            <button
              type="button"
              className="project-hq__standing-edit"
              onClick={() => setEditingStanding(true)}
              aria-label="Edit standing and next action"
              data-testid="project-standing-edit"
            >
              <PencilLine size={13} aria-hidden /> Edit
            </button>
          </div>
        )}
      </div>

      {actionError ? (
        <p className="form-error" role="alert">
          {actionError}
        </p>
      ) : null}

      {/* ── Collapsible Header Drawers: Add Section, Log Progress, Details ── */}
      {pickerOpen ? (
        <ProjectSectionPicker
          busy={busy}
          onAdd={onAddSection}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}

      {logOpen ? (
        <form
          className="studio-panel project-hq__quick-log"
          onSubmit={(e) => void onLogProgress(e)}
          data-testid="project-progress-section"
        >
          <div className="project-hq__drawer-head">
            <h2>Log progress</h2>
            <button
              type="button"
              className="project-hq__drawer-close"
              onClick={() => setLogOpen(false)}
              aria-label="Close progress logger"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          <div className="project-hq__log-row">
            <label className="field project-detail__progress-number">
              <span>New percent</span>
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                value={progressDraft}
                onChange={(e) => setProgressDraft(clampPercent(Number(e.target.value)))}
                aria-label="Progress percent to log"
                data-testid="project-progress-input"
              />
            </label>
            <label className="field project-hq__log-note">
              <span>Note</span>
              <textarea
                value={progressNote}
                onChange={(e) => setProgressNote(e.target.value)}
                rows={2}
                aria-label="Progress note"
                data-testid="project-progress-note"
                placeholder="What moved since last time?"
              />
            </label>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !progressNote.trim()}
              data-testid="project-log-progress"
            >
              Log progress
            </Button>
          </div>
        </form>
      ) : null}

      {detailsOpen ? (
        <section className="studio-panel project-hq__details-drawer" data-testid="project-details">
          <div className="project-hq__drawer-head">
            <h2>Project details</h2>
            <button
              type="button"
              className="project-hq__drawer-close"
              onClick={() => setDetailsOpen(false)}
              aria-label="Close details"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          <form
            className="project-detail__grid"
            onSubmit={(e) => void onSaveAttrs(e)}
          >
            <label className="field project-detail__span2">
              <span>Title</span>
              <input
                value={attrs.title}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, title: e.target.value }))
                }
                aria-label="Project title"
                data-testid="project-detail-title"
              />
            </label>
            <label className="field project-detail__span2">
              <span>Summary</span>
              <input
                value={attrs.summary}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, summary: e.target.value }))
                }
                aria-label="Project summary"
                data-testid="project-detail-summary"
              />
            </label>
            <label className="field">
              <span>Type</span>
              <input
                value={attrs.projectType}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, projectType: e.target.value }))
                }
                aria-label="Project type"
                data-testid="project-detail-type"
                list="project-type-suggestions"
                placeholder="e.g. Mobile App"
              />
              <datalist id="project-type-suggestions">
                {PROJECT_TYPE_SUGGESTIONS.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span>Source</span>
              <input
                value={attrs.source}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, source: e.target.value }))
                }
                aria-label="Project source"
                data-testid="project-detail-source"
                placeholder="The person or place the idea came from"
              />
            </label>
            <label className="field project-detail__span2">
              <span>Source link</span>
              <input
                type="text"
                inputMode="url"
                value={attrs.sourceUrl}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, sourceUrl: e.target.value }))
                }
                aria-label="Project source URL"
                data-testid="project-detail-source-url"
                placeholder="https://…"
              />
            </label>
            <label className="field">
              <span>Status</span>
              <select
                value={attrs.status}
                onChange={(e) =>
                  setAttrs((prev) => ({
                    ...prev,
                    status: e.target.value as ProjectStatus,
                  }))
                }
                aria-label="Project status"
                data-testid="project-detail-status"
              >
                {PROJECT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {PROJECT_STATUS_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Priority</span>
              <select
                value={attrs.priority}
                onChange={(e) =>
                  setAttrs((prev) => ({
                    ...prev,
                    priority: e.target.value as "" | ProjectPriority,
                  }))
                }
                aria-label="Project priority"
                data-testid="project-detail-priority"
              >
                <option value="">No priority</option>
                {PROJECT_PRIORITIES.map((value) => (
                  <option key={value} value={value}>
                    {PROJECT_PRIORITY_LABELS[value]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Goal</span>
              <select
                value={attrs.goalId}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, goalId: e.target.value }))
                }
                aria-label="Project goal"
                data-testid="project-detail-goal"
              >
                <option value="">No goal</option>
                {(snapshot?.goals ?? []).map((goal) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.status === "done" ? `${goal.name} (done)` : goal.name}
                  </option>
                ))}
                {attrs.goalId &&
                !(snapshot?.goals ?? []).some((g) => g.id === attrs.goalId) ? (
                  <option value={attrs.goalId}>
                    {attrs.goalId} (missing)
                  </option>
                ) : null}
              </select>
            </label>
            <label className="field">
              <span>Area</span>
              <select
                value={attrs.domainSlug}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, domainSlug: e.target.value }))
                }
                aria-label="Project domain"
                data-testid="project-detail-domain"
              >
                <option value="">Unassigned</option>
                {liveDomains.map((domain) => (
                  <option key={domain.slug} value={domain.slug}>
                    {domain.meta.name}
                  </option>
                ))}
                {attrs.domainSlug &&
                !liveDomains.some((d) => d.slug === attrs.domainSlug) ? (
                  <option value={attrs.domainSlug}>
                    {attrs.domainSlug} (archived)
                  </option>
                ) : null}
              </select>
            </label>
            <label className="field">
              <span>Start date</span>
              <input
                type="date"
                value={attrs.startDate}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, startDate: e.target.value }))
                }
                aria-label="Project start date"
                data-testid="project-detail-start"
              />
            </label>
            <label className="field">
              <span>Target date</span>
              <input
                type="date"
                value={attrs.targetDate}
                onChange={(e) =>
                  setAttrs((prev) => ({ ...prev, targetDate: e.target.value }))
                }
                aria-label="Project target date"
                data-testid="project-detail-target"
              />
            </label>
            <div className="project-detail__actions project-detail__span2">
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !attrsDirty || !attrs.title.trim()}
                data-testid="project-save"
              >
                Save details
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {/* ── Room Switcher (Action Space vs Knowledge/Context vs History) ── */}
      <div className="project-hq__room-bar">
        <div
          className="ui-segmented project-hq__rooms"
          role="tablist"
          aria-label="Project workspace rooms"
          data-testid="project-room-tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={room === "action"}
            className={`ui-segmented__option${room === "action" ? " is-active" : ""}`}
            onClick={() => setRoom("action")}
            data-testid="project-tab-action"
          >
            <Columns3 size={13} aria-hidden />
            Action
            <span className="project-hq__tab-count">{tasks.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={room === "knowledge"}
            className={`ui-segmented__option${room === "knowledge" ? " is-active" : ""}`}
            onClick={() => setRoom("knowledge")}
            data-testid="project-tab-knowledge"
          >
            <BookOpen size={13} aria-hidden />
            Knowledge
            {knowledgeSectionCount > 0 ? (
              <span className="project-hq__tab-count">+{knowledgeSectionCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={room === "agents"}
            className={`ui-segmented__option${room === "agents" ? " is-active" : ""}`}
            onClick={() => setRoom("agents")}
            data-testid="project-tab-agents"
          >
            <Bot size={13} aria-hidden />
            Agents
            {activeRunCount > 0 ? (
              <span className="project-hq__tab-count project-hq__tab-count--warn">
                {activeRunCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={room === "history"}
            className={`ui-segmented__option${room === "history" ? " is-active" : ""}`}
            onClick={() => setRoom("history")}
            data-testid="project-tab-history"
          >
            <Clock size={13} aria-hidden />
            History
            {pendingDecisionsCount > 0 ? (
              <span className="project-hq__tab-count project-hq__tab-count--warn">
                {pendingDecisionsCount}
              </span>
            ) : null}
          </button>
        </div>

        {room === "action" ? (
          <div
            className="ui-segmented project-hq__action-modes"
            role="radiogroup"
            aria-label="Action space mode"
            data-testid="project-action-modes"
          >
            <button
              type="button"
              role="radio"
              aria-checked={actionView === "pipeline"}
              className={`ui-segmented__option${actionView === "pipeline" ? " is-active" : ""}`}
              onClick={() => setActionView("pipeline")}
              data-testid="project-mode-pipeline"
            >
              <LayoutGrid size={13} aria-hidden /> Pipeline
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={actionView === "board"}
              className={`ui-segmented__option${actionView === "board" ? " is-active" : ""}`}
              onClick={() => setActionView("board")}
              data-testid="project-mode-board"
            >
              <Columns3 size={13} aria-hidden /> Full Board
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={actionView === "roadmap"}
              className={`ui-segmented__option${actionView === "roadmap" ? " is-active" : ""}`}
              onClick={() => setActionView("roadmap")}
              data-testid="project-mode-roadmap"
            >
              <CalendarRange size={13} aria-hidden />
              Roadmap{milestoneCount > 0 ? ` (${milestoneCount})` : ""}
            </button>
          </div>
        ) : null}
      </div>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* ROOM 1: ACTION SPACE (Pipeline / Full Board / Roadmap Gantt)       */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      {room === "action" ? (
        <div className="project-hq__room" data-testid="project-room-action">
          {actionView === "pipeline" ? (
            <div className="project-pipeline" data-testid="project-pipeline">
              {/* Stage 1: Project Notebox Intake */}
              <aside
                className="studio-panel project-pipeline__intake"
                data-testid="project-notebox-intake"
              >
                <div className="studio-panel__head">
                  <div className="project-pipeline__intake-title">
                    <Inbox size={14} aria-hidden />
                    <h2>Project Notebox</h2>
                  </div>
                  <span className="studio-panel__count">{projectSignals.length}</span>
                </div>

                {canCapture ? (
                  <form
                    className="project-pipeline__capture"
                    onSubmit={(e) => void onCaptureNote(e)}
                  >
                    <input
                      type="text"
                      value={captureDraft}
                      onChange={(e) => setCaptureDraft(e.target.value)}
                      placeholder="Capture a raw note for this project…"
                      aria-label="Capture note to project"
                      data-testid="project-capture-input"
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={capturing || !captureDraft.trim()}
                      data-testid="project-capture-submit"
                    >
                      Add
                    </Button>
                  </form>
                ) : null}

                {projectSignals.length === 0 ? (
                  <p className="muted project-detail__empty">
                    No Notebox captures tagged to this project yet. Tag notes in Notebox
                    or capture one above to feed the board.
                  </p>
                ) : (
                  <ul className="project-pipeline__notes">
                    {projectSignals.map((signal) => {
                      const alreadyOnBoard = promotedSignalIds.has(signal.id);
                      return (
                        <li
                          key={signal.id}
                          className="project-pipeline__note"
                          data-testid="project-intake-note"
                        >
                          <div className="project-pipeline__note-body">
                            {signal.title ? (
                              <strong className="project-detail__signal-title">
                                {signal.title}
                              </strong>
                            ) : null}
                            <p className="project-pipeline__note-text">
                              {signalSummary(signal)}
                            </p>
                          </div>
                          <div className="project-pipeline__note-foot">
                            <span className="muted project-pipeline__note-meta">
                              {signal.type} · {formatProjectWhen(signal.createdAt)}
                            </span>
                            {alreadyOnBoard ? (
                              <span className="projects-chip projects-chip--active">
                                On board
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="project-checklist__promote"
                                onClick={() => void onPromoteSignal(signal)}
                                data-testid="project-signal-promote"
                                title="Create a Today task linked to this note"
                              >
                                <ArrowRight size={12} aria-hidden /> Task
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>

              {/* Stage 2: Scoped Project Kanban */}
              <div className="project-pipeline__board" data-testid="project-tasks">
                {snapshot?.map ? (
                  <TaskBoard
                    state={snapshot.map}
                    goals={snapshot.goals}
                    projects={boardProjects}
                    areas={boardAreas}
                    weekStartDay={snapshot.settings.weekStartDay}
                    onCommand={(c) => void onMapCommand(c)}
                    onSendToAgent={onSendToAgent}
                    onDelegateTask={(task) => {
                      setDelegateError(null);
                      setDelegatingTask(task);
                    }}
                    workshopRunsByTaskId={workshopRunsByTaskId}
                    onOpenWorkshopRun={() => setRoom("agents")}
                    chatSessions={chatSessions?.sessions ?? []}
                    onOpenChat={onOpenChat}
                    lockedProjectId={project.id}
                    defaultDomainSlug={project.domainSlug}
                    hideRecurring
                  />
                ) : (
                  <p className="muted">Task board is loading…</p>
                )}
              </div>
            </div>
          ) : null}

          {actionView === "board" ? (
            <div className="project-hq__full-board" data-testid="project-tasks">
              {snapshot?.map ? (
                <TaskBoard
                  state={snapshot.map}
                  goals={snapshot.goals}
                  projects={boardProjects}
                  areas={boardAreas}
                  weekStartDay={snapshot.settings.weekStartDay}
                  onCommand={(c) => void onMapCommand(c)}
                  onSendToAgent={onSendToAgent}
                  onDelegateTask={(task) => {
                    setDelegateError(null);
                    setDelegatingTask(task);
                  }}
                  workshopRunsByTaskId={workshopRunsByTaskId}
                  onOpenWorkshopRun={() => setRoom("agents")}
                  chatSessions={chatSessions?.sessions ?? []}
                  onOpenChat={onOpenChat}
                  lockedProjectId={project.id}
                  defaultDomainSlug={project.domainSlug}
                  hideRecurring
                />
              ) : (
                <p className="muted">Task board is loading…</p>
              )}
            </div>
          ) : null}

          {actionView === "roadmap" ? (
            <ProjectGantt
              startDate={project.startDate}
              targetDate={project.targetDate}
              sections={sections}
              tasks={tasks}
              busy={busy}
              onSaveSections={onSaveSections}
            />
          ) : null}

          {/* User-added sections placed in the Action room */}
          <ProjectCustomSections
            allSections={sections}
            placement="action"
            domainSlug={project.domainSlug ?? ""}
            busy={busy}
            onSaveSections={onSaveSections}
            onPromoteToTask={onPromoteTextToTask}
          />
        </div>
      ) : null}

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* ROOM 2: KNOWLEDGE & CONTEXT SPACE                                  */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      {room === "knowledge" ? (
        <div className="project-hq__room project-hq__knowledge" data-testid="project-room-knowledge">
          {/* Primary Context Document */}
          <section className="studio-panel project-hq__context-panel">
            <div className="studio-panel__head">
              <h2>Context</h2>
              <span className="muted project-detail__section-hint">
                Markdown body read by the companion via <code>get_project</code>
              </span>
            </div>
            <LiveMarkdownEditor
              value={contextDraft}
              onChange={setContextDraft}
              slug={project.domainSlug ?? ""}
              ariaLabel="Project context"
              placeholder="Write the project's context here — the background, the shape of the work, what matters."
              testId="project-context"
            />
            <div className="project-detail__actions">
              <Button
                variant="primary"
                onClick={() => void onSaveContext()}
                disabled={busy || !contextDirty}
                data-testid="project-context-save"
              >
                Save context
              </Button>
              {contextDirty ? (
                <Button
                  onClick={() => setContextDraft(project.bodyMarkdown)}
                  disabled={busy}
                >
                  Discard
                </Button>
              ) : null}
            </div>
          </section>

          {/* User-added sections placed in Knowledge */}
          <ProjectCustomSections
            allSections={sections}
            placement="knowledge"
            domainSlug={project.domainSlug ?? ""}
            busy={busy}
            onSaveSections={onSaveSections}
            onPromoteToTask={onPromoteTextToTask}
          />

          {/* Editable Repositories */}
          <section
            className="studio-panel project-hq__repos-panel"
            data-testid="project-repositories"
          >
            <div className="studio-panel__head">
              <div className="project-pipeline__intake-title">
                <GitBranch size={14} aria-hidden />
                <h2 className="project-detail__section-title">Repositories</h2>
              </div>
              <span className="studio-panel__count">{(project.repoUrls ?? []).length}</span>
            </div>
            {(project.repoUrls ?? []).length === 0 ? (
              <p className="muted project-detail__empty">
                No repositories linked yet. Add a GitHub or GitLab URL below.
              </p>
            ) : (
              <ul className="project-detail__repos">
                {(project.repoUrls ?? []).map((url) => (
                  <li key={url} className="project-hq__repo-row">
                    <a
                      className="project-detail__repo-link"
                      data-testid="project-repo-link"
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {url}
                    </a>
                    <button
                      type="button"
                      className="project-custom-section__icon-btn"
                      onClick={() => void onRemoveRepo(url)}
                      disabled={busy}
                      aria-label={`Remove repository ${url}`}
                    >
                      <Trash2 size={12} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="project-inline-add"
              onSubmit={(e) => void onAddRepo(e)}
            >
              <input
                type="url"
                value={repoDraft}
                onChange={(e) => setRepoDraft(e.target.value)}
                placeholder="https://github.com/owner/repo"
                aria-label="Add repository URL"
                data-testid="project-repo-input"
              />
              <Button
                type="submit"
                variant="outline"
                disabled={busy || !repoDraft.trim()}
                data-testid="project-repo-add"
              >
                Add repo
              </Button>
            </form>
          </section>

          {/* Collated Signals / Notebox Archive */}
          <section className="studio-panel" data-testid="project-signals">
            <div className="studio-panel__head">
              <h2>Signals &amp; Notebox</h2>
              <span className="studio-panel__count">{projectSignals.length}</span>
            </div>
            {projectSignals.length === 0 ? (
              <p className="muted project-detail__empty">
                No signals are tagged to this project or linked through its tasks yet.
              </p>
            ) : (
              <ul className="act-activity-list">
                {projectSignals.map((signal) => (
                  <li
                    key={signal.id}
                    className="act-activity-row"
                    data-testid="project-signal-row"
                  >
                    <span className="act-activity-row__type">{signal.type}</span>
                    <span className="act-activity-row__summary">
                      {signal.title ? (
                        <strong className="project-detail__signal-title">
                          {signal.title}
                        </strong>
                      ) : null}
                      {signal.title ? " — " : null}
                      {signalSummary(signal)}
                      <span className="project-detail__signal-meta muted">
                        {formatProjectWhen(signal.createdAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Tagged Library Assets (when present) */}
          {projectAssets.length > 0 ? (
            <section className="studio-panel" data-testid="project-assets">
              <div className="studio-panel__head">
                <h2>Library assets</h2>
                <span className="studio-panel__count">{projectAssets.length}</span>
              </div>
              <ul className="act-activity-list">
                {projectAssets.map((asset) => (
                  <li key={asset.id} className="act-activity-row">
                    <span className="act-activity-row__type">{asset.kind}</span>
                    <span className="act-activity-row__summary">
                      {asset.url ? (
                        <a
                          href={asset.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="project-detail__repo-link"
                        >
                          {asset.name}
                        </a>
                      ) : (
                        <strong>{asset.name}</strong>
                      )}
                      {asset.caption ? (
                        <span className="muted"> — {clip(asset.caption, 120)}</span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* ROOM 3: AGENTS & WORKSHOP (Manager, ADE Connector, Playbook)       */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      {room === "agents" ? (
        <div className="project-hq__room project-hq__knowledge">
          <ProjectWorkshopPanel
            project={project}
            connectedAgents={connectedAgents}
            hiredAgents={snapshot?.agents ?? []}
            connectors={connectors}
            workspaces={workspaces}
            busy={busy}
            syncingRunId={syncingRunId}
            onSaveDelegation={onSaveDelegation}
            onSyncRun={onSyncWorkshopRun}
            onApplyReport={onApplyWorkshopReport}
            onRefreshConnectors={loadWorkshopMeta}
          />
        </div>
      ) : null}

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* ROOM 4: HISTORY (Progress Timeline, Decisions, Life Log)           */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      {room === "history" ? (
        <div className="project-hq__room project-hq__history" data-testid="project-room-history">
          <section className="studio-panel" data-testid="project-history-timeline">
            <div className="studio-panel__head">
              <h2>Progress timeline</h2>
              <span className="studio-panel__count">{updates.length}</span>
            </div>
            {updates.length === 0 ? (
              <p className="muted project-detail__empty">
                No progress logged yet. Use Log progress in the header to start the timeline.
              </p>
            ) : (
              <ul className="project-detail__timeline" data-testid="project-timeline">
                {updates.map((update) => (
                  <li
                    key={update.id}
                    className="project-detail__timeline-item"
                    data-testid="project-update-row"
                  >
                    <time
                      className="project-detail__when muted"
                      dateTime={update.at}
                    >
                      {formatProjectWhen(update.at)}
                    </time>
                    <span className="project-detail__timeline-note">
                      {update.note}
                    </span>
                    {update.progress !== null ? (
                      <span className="projects-chip projects-chip--progress">
                        {update.progress}%
                      </span>
                    ) : null}
                    {update.actorName ? (
                      <span className="project-detail__actor muted">
                        {update.actorName}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="studio-panel" data-testid="project-decisions">
            <div className="studio-panel__head">
              <h2>Decisions</h2>
              <span className="studio-panel__count">{decisions.length}</span>
            </div>
            {decisions.length === 0 ? (
              <p className="muted project-detail__empty">
                No Decisions have been filed for this project.
              </p>
            ) : (
              <ul className="act-activity-list">
                {decisions.map((decision) => (
                  <li
                    key={decision.id}
                    className="act-activity-row"
                    data-testid="project-decision-row"
                  >
                    <span className="act-activity-row__type">
                      {DECISION_STATUS_LABELS[decision.status] ?? decision.status}
                    </span>
                    <span className="act-activity-row__summary">
                      <Link
                        to="/decisions"
                        className="project-detail__row-link"
                      >
                        {decision.title}
                      </Link>
                      {decision.rationale ? (
                        <span className="muted"> — {clip(decision.rationale, 140)}</span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="studio-panel" data-testid="project-log">
            <div className="studio-panel__head">
              <h2>Activity</h2>
              <span className="studio-panel__count">{logLines.length}</span>
            </div>
            {logLines.length === 0 ? (
              <p className="muted project-detail__empty">
                No life-log lines for this project yet.
              </p>
            ) : (
              <ul className="act-activity-list">
                {logLines.map((event) => (
                  <li
                    key={event.id}
                    className="act-activity-row"
                    data-testid="project-log-row"
                  >
                    <span className="act-activity-row__type">{event.type}</span>
                    <span className="act-activity-row__summary">
                      {event.summary}
                      <span className="project-detail__signal-meta muted">
                        {formatProjectWhen(event.createdAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      {delegatingTask ? (
        <ProjectDelegateModal
          project={project}
          task={delegatingTask}
          workspaces={workspaces}
          busy={busy}
          error={delegateError}
          onCancel={() => {
            setDelegatingTask(null);
            setDelegateError(null);
          }}
          onConfirm={onConfirmDelegate}
        />
      ) : null}
    </div>
  );
}
