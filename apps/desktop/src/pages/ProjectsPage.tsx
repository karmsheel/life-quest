import "@/styles/projects.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Plus, Search, Star, X } from "lucide-react";
import {
  daysUntilDeadline,
  lensSlug,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  recordVisible,
  todayLocalIso,
  unlockedAreas,
  type Project,
  type ProjectPriority,
  type ProjectStatus,
} from "@lifequest/vault-core/pure";
import type { Task } from "@lifequest/vault-core/map";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { Button, buttonClassName } from "@/components/ui/Button";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { api } from "@/lib/ipc";
import {
  formatProjectDay,
  PROJECT_PRIORITY_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_SUGGESTIONS,
  TASK_COLUMN_LABELS,
} from "@/lib/projects";
import { useLiveData } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";

type StatusFilter = "all" | ProjectStatus;
type GroupMode = "status" | "area" | "flat";

const STATUS_GROUP_ORDER: readonly ProjectStatus[] = [
  "blocked",
  "active",
  "open",
  "paused",
  "done",
  "closed",
];

type Composer = {
  title: string;
  summary: string;
  projectType: string;
  source: string;
  sourceUrl: string;
  goalId: string;
  domainSlug: string;
  status: ProjectStatus;
  priority: "" | ProjectPriority;
  startDate: string;
  targetDate: string;
  nextAction: string;
  stateNote: string;
  context: string;
};

function emptyComposer(domainSlug: string): Composer {
  return {
    title: "",
    summary: "",
    projectType: "",
    source: "",
    sourceUrl: "",
    goalId: "",
    domainSlug,
    status: "open",
    priority: "",
    startDate: "",
    targetDate: "",
    nextAction: "",
    stateNote: "",
    context: "",
  };
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.trunc(value)));
}

function targetPressure(targetDate: string | null, today: string): {
  label: string;
  tone: "normal" | "amber" | "red";
} | null {
  if (!targetDate) return null;
  const days = daysUntilDeadline(targetDate, today);
  if (days === null) return { label: formatProjectDay(targetDate), tone: "normal" };
  if (days < 0) return { label: `${Math.abs(days)}d overdue`, tone: "red" };
  if (days === 0) return { label: "Due today", tone: "red" };
  if (days <= 14) return { label: `${days}d left`, tone: "red" };
  if (days <= 30) return { label: formatProjectDay(targetDate), tone: "amber" };
  return { label: formatProjectDay(targetDate), tone: "normal" };
}

export default function ProjectsPage() {
  const { snapshot, refresh, reloadGeneration } = useVault();
  const lens = useDomainLens();
  const liveRevision = useLiveData();
  const today = todayLocalIso();

  const [projects, setProjects] = useState<Project[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [groupMode, setGroupMode] = useState<GroupMode>("flat");
  const [searchQuery, setSearchQuery] = useState("");
  const [domainDirty, setDomainDirty] = useState(false);
  const [composer, setComposer] = useState<Composer>(() =>
    emptyComposer(lensSlug(lens) ?? ""),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Inline quick progress logger right inside the Portfolio Ledger.
  const [quickLogId, setQuickLogId] = useState<string | null>(null);
  const [quickLogPct, setQuickLogPct] = useState<number>(0);
  const [quickLogNote, setQuickLogNote] = useState("");
  const [quickLogBusy, setQuickLogBusy] = useState(false);
  const [quickLogError, setQuickLogError] = useState<string | null>(null);

  const newButtonRef = useRef<HTMLButtonElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const liveDomains = useMemo(
    () => unlockedAreas(snapshot?.domains ?? []),
    [snapshot],
  );
  const goals = snapshot?.goals ?? [];
  const allTasks = snapshot?.map?.tasks ?? [];

  const tasksByProject = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const task of allTasks) {
      const pid = task.links.projectId;
      if (!pid) continue;
      const list = map.get(pid);
      if (list) list.push(task);
      else map.set(pid, [task]);
    }
    return map;
  }, [allTasks]);

  const load = useCallback(async () => {
    try {
      const result = await api().projectsList();
      if (!result.ok) {
        setLoadError(result.error);
        return;
      }
      setLoadError(null);
      setProjects(result.value.records);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Failed to load projects");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadGeneration, liveRevision]);

  const visible = useMemo(
    () => projects.filter((p) => recordVisible(lens, p.domainSlug)),
    [projects, lens],
  );

  const domainName = useCallback(
    (slugValue: string | null): string => {
      if (!slugValue) return "Unassigned";
      return (
        snapshot?.domains.find((d) => d.slug === slugValue)?.meta.name ??
        slugValue
      );
    },
    [snapshot],
  );

  const goalLabel = useCallback(
    (id: string | null): string => {
      if (!id) return "No goal";
      const goal = goals.find((g) => g.id === id);
      return goal?.name ?? `${id} (missing)`;
    },
    [goals],
  );

  const listed = useMemo(() => {
    const byStatus =
      statusFilter === "all"
        ? visible
        : visible.filter((p) => p.status === statusFilter);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter((p) => {
      const hay = [
        p.title,
        p.summary,
        p.stateNote,
        p.nextAction,
        p.projectType,
        domainName(p.domainSlug),
        goalLabel(p.goalId),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [statusFilter, visible, searchQuery, domainName, goalLabel]);

  // Option C Active Briefs strip: blocked + active projects surfaced at top.
  const activeBriefs = useMemo(() => {
    if (
      searchQuery.trim() !== "" ||
      (statusFilter !== "all" && statusFilter !== "active" && statusFilter !== "blocked")
    ) {
      return [];
    }
    return listed
      .filter((p) => p.status === "blocked" || p.status === "active")
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "blocked" ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .slice(0, 3);
  }, [listed, searchQuery, statusFilter]);

  const groupedSections = useMemo(() => {
    if (groupMode === "flat") {
      return [{ key: "all", label: null as string | null, status: null as ProjectStatus | null, items: listed }];
    }
    if (groupMode === "status") {
      return STATUS_GROUP_ORDER.map((st) => ({
        key: st,
        label: PROJECT_STATUS_LABELS[st],
        status: st,
        items: listed.filter((p) => p.status === st),
      })).filter((g) => g.items.length > 0);
    }
    // Group by area
    const buckets = new Map<string, Project[]>();
    for (const p of listed) {
      const k = p.domainSlug ?? "__unassigned__";
      const arr = buckets.get(k);
      if (arr) arr.push(p);
      else buckets.set(k, [p]);
    }
    return Array.from(buckets.entries()).map(([k, items]) => ({
      key: k,
      label: k === "__unassigned__" ? "Unassigned" : domainName(k),
      status: null as ProjectStatus | null,
      items,
    }));
  }, [groupMode, listed, domainName]);

  const statusCounts = useMemo(() => {
    const active = visible.filter((p) => p.status === "active").length;
    const blocked = visible.filter((p) => p.status === "blocked").length;
    return { active, blocked };
  }, [visible]);

  useEffect(() => {
    if (domainDirty) return;
    setComposer((prev) => ({ ...prev, domainSlug: lensSlug(lens) ?? "" }));
  }, [domainDirty, lens]);

  const setField = <K extends keyof Composer>(key: K, value: Composer[K]) => {
    setComposer((prev) => ({ ...prev, [key]: value }));
  };

  const openCreate = useCallback(() => {
    setComposer(emptyComposer(lensSlug(lens) ?? ""));
    setDomainDirty(false);
    setError(null);
    setCreating(true);
  }, [lens]);

  const closeCreate = useCallback(() => {
    setCreating(false);
    setError(null);
    requestAnimationFrame(() => newButtonRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!creating) return;
    titleInputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      closeCreate();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [creating, closeCreate, busy]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!composer.title.trim()) {
      setError("Title is required");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api().projectsCreate({
        title: composer.title.trim(),
        summary: composer.summary.trim(),
        projectType: composer.projectType.trim() || null,
        source: composer.source.trim() || null,
        sourceUrl: composer.sourceUrl.trim() || null,
        bodyMarkdown: composer.context,
        stateNote: composer.stateNote.trim(),
        goalId: composer.goalId || null,
        domainSlug: composer.domainSlug || null,
        status: composer.status,
        priority: composer.priority || null,
        startDate: composer.startDate || null,
        targetDate: composer.targetDate || null,
        nextAction: composer.nextAction.trim() || null,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setComposer(emptyComposer(lensSlug(lens) ?? ""));
      setDomainDirty(false);
      closeCreate();
      await refresh();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setBusy(false);
    }
  }

  function openQuickLog(project: Project) {
    if (quickLogId === project.id) {
      setQuickLogId(null);
      return;
    }
    setQuickLogId(project.id);
    setQuickLogPct(project.progress);
    setQuickLogNote("");
    setQuickLogError(null);
  }

  async function submitQuickLog(project: Project, e: FormEvent) {
    e.preventDefault();
    if (quickLogBusy) return;
    if (!quickLogNote.trim()) {
      setQuickLogError("Write a short note for this progress log.");
      return;
    }
    setQuickLogBusy(true);
    setQuickLogError(null);
    try {
      const res = await api().projectsUpdate(project.id, {
        progress: quickLogPct,
        addUpdate: { note: quickLogNote.trim(), progress: quickLogPct },
      });
      if (!res.ok) {
        setQuickLogError(res.error);
        return;
      }
      setQuickLogId(null);
      setQuickLogNote("");
      await refresh();
      await load();
    } catch (err) {
      setQuickLogError(err instanceof Error ? err.message : "Failed to log progress");
    } finally {
      setQuickLogBusy(false);
    }
  }

  return (
    <div className="projects-page studio-sheet" data-testid="projects-page">
      <header className="act-page__header studio-sheet__head projects-page__head">
        <div className="projects-page__head-title">
          <WingEyebrow page="Projects" />
          <div className="projects-page__head-row">
            <h1 className="act-page__title studio-sheet__title">Projects</h1>
            <div className="projects-page__header-actions studio-sheet__actions">
              <span className="muted projects-page__count">
                {visible.length === 1 ? "1 project" : `${visible.length} projects`}
              </span>
              <button
                ref={newButtonRef}
                type="button"
                className={buttonClassName({ variant: "primary" })}
                onClick={openCreate}
                data-testid="project-new"
              >
                New project
              </button>
            </div>
          </div>
          <p className="studio-sheet__lead">
            Active briefs surface immediate next actions; the ledger below tracks every project.
          </p>
        </div>
      </header>

      {loadError ? (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      ) : null}

      {/* Option C Active Briefs strip for Blocked & Active work */}
      {activeBriefs.length > 0 ? (
        <section
          className="project-briefs"
          aria-label="Active project briefs"
          data-testid="project-active-briefs"
        >
          <div className="project-briefs__grid">
            {activeBriefs.map((project) => {
              const pTasks = tasksByProject.get(project.id) ?? [];
              const openTasks = pTasks.filter((t) => t.column !== "done").slice(0, 2);
              const pressure = targetPressure(project.targetDate, today);
              const isBlocked = project.status === "blocked";
              return (
                <article
                  key={project.id}
                  className={`project-brief${isBlocked ? " is-blocked" : ""}`}
                  data-testid="project-brief-card"
                >
                  <div className="project-brief__head">
                    <div className="project-brief__titles">
                      <Link
                        to={`/projects/${project.id}`}
                        className="project-brief__title"
                      >
                        {project.title}
                      </Link>
                      <span className="project-brief__sub muted">
                        {domainName(project.domainSlug)} · {goalLabel(project.goalId)}
                      </span>
                    </div>
                    <span className={`projects-chip projects-chip--${project.status}`}>
                      {PROJECT_STATUS_LABELS[project.status]}
                    </span>
                  </div>

                  <div className={`project-brief__callout${isBlocked ? " is-blocked" : ""}`}>
                    <span className="project-brief__callout-label">
                      {isBlocked ? "Blocker / Standing" : "Next action"}
                    </span>
                    <span className="project-brief__callout-text">
                      {isBlocked
                        ? project.stateNote || project.nextAction || project.summary || "No blocker note yet."
                        : project.nextAction || project.stateNote || project.summary || "Nothing chosen yet."}
                    </span>
                  </div>

                  {openTasks.length > 0 ? (
                    <ul className="project-brief__tasks">
                      {openTasks.map((task) => (
                        <li key={task.id} className="project-brief__task">
                          <span
                            className={`project-brief__task-dot project-brief__task-dot--${task.column}`}
                            aria-hidden
                          />
                          <Link
                            to={`/act?task=${encodeURIComponent(task.id)}`}
                            className="project-brief__task-link"
                          >
                            {task.title}
                          </Link>
                          <span className="projects-chip">
                            {TASK_COLUMN_LABELS[task.column]}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <div className="project-brief__foot">
                    <span className="projects-progress project-brief__progress">
                      <span className="projects-progress__track" aria-hidden="true">
                        <span
                          className={`projects-progress__fill${isBlocked ? " is-blocked" : ""}`}
                          style={{ width: `${project.progress}%` }}
                        />
                      </span>
                      <span className="projects-progress__value">
                        {project.progress}%
                      </span>
                    </span>
                    {pressure ? (
                      <span
                        className={`projects-chip${
                          pressure.tone === "red"
                            ? " projects-chip--blocked"
                            : pressure.tone === "amber"
                              ? " projects-chip--paused"
                              : ""
                        }`}
                      >
                        {pressure.label}
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Toolbar: status filter + search + grouping */}
      <div className="projects-page__toolbar">
        <div
          className="ui-segmented projects-page__filters"
          role="radiogroup"
          aria-label="Project status filter"
        >
          {(["all", ...PROJECT_STATUSES] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={statusFilter === value}
              className={`ui-segmented__option${statusFilter === value ? " is-active" : ""}`}
              onClick={() => setStatusFilter(value)}
              data-testid={`project-filter-${value}`}
            >
              {value === "all" ? "All" : PROJECT_STATUS_LABELS[value]}
            </button>
          ))}
        </div>

        <div className="projects-page__tools-right">
          <label className="projects-search">
            <Search size={13} aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter projects, goals, next actions…"
              aria-label="Filter projects"
              data-testid="project-search"
            />
          </label>
          <div
            className="ui-segmented"
            role="radiogroup"
            aria-label="Group projects by"
          >
            {(
              [
                ["status", "Status"],
                ["area", "Area"],
                ["flat", "Flat"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={groupMode === mode}
                className={`ui-segmented__option${groupMode === mode ? " is-active" : ""}`}
                onClick={() => setGroupMode(mode)}
                data-testid={`project-group-${mode}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="muted projects-page__scope">
            {statusCounts.active > 0 ? `${statusCounts.active} active · ` : ""}
            {statusCounts.blocked > 0 ? `${statusCounts.blocked} blocked · ` : ""}
            {lens.kind === "overview"
              ? "Life — every area"
              : `Scoped to ${domainName(lens.slug)}`}
          </p>
        </div>
      </div>

      {/* Option B Horizon Portfolio Ledger */}
      <section className="studio-panel projects-ledger" aria-labelledby="projects-register-heading">
        <div className="studio-panel__head projects-ledger__head">
          <h2 id="projects-register-heading">Register</h2>
          <span className="studio-panel__count">{listed.length}</span>
        </div>

        {projects.length === 0 ? (
          <p className="muted projects-page__empty" data-testid="projects-empty">
            No projects yet. Use New project above — it becomes a markdown file in
            the vault the moment you create it.
          </p>
        ) : visible.length === 0 ? (
          <p className="muted projects-page__empty">
            No projects in {domainName(lens.kind === "domain" ? lens.slug : null)}.
          </p>
        ) : listed.length === 0 ? (
          <p className="muted projects-page__empty">
            {searchQuery.trim()
              ? `No projects matching "${searchQuery.trim()}".`
              : `No ${statusFilter === "all" ? "" : `${statusFilter} `}projects.`}
          </p>
        ) : (
          <div className="projects-ledger__body">
            <div className="projects-ledger__cols" aria-hidden="true">
              <span>Project & Next Action</span>
              <span>Tasks</span>
              <span>Target</span>
              <span>Progress</span>
              <span>Quick</span>
            </div>

            {groupedSections.map((group) => (
              <div key={group.key} className="projects-ledger__group">
                {group.label ? (
                  <div className="projects-ledger__band">
                    {group.status ? (
                      <span
                        className={`projects-ledger__dot projects-ledger__dot--${group.status}`}
                        aria-hidden
                      />
                    ) : null}
                    <span>
                      {group.label} · {group.items.length}
                    </span>
                  </div>
                ) : null}

                <ul className="projects-list" aria-label={group.label ? `${group.label} projects` : "Projects"}>
                  {group.items.map((project) => {
                    const pTasks = tasksByProject.get(project.id) ?? [];
                    const doneTasks = pTasks.filter((t) => t.column === "done").length;
                    const pressure = targetPressure(project.targetDate, today);
                    const isLogging = quickLogId === project.id;

                    return (
                      <li key={project.id} className="projects-list__item">
                        <div className="projects-ledger__row-wrap">
                          <Link
                            to={`/projects/${project.id}`}
                            className="projects-row"
                            data-testid="project-row"
                            data-project-id={project.id}
                            data-status={project.status}
                          >
                            <span className="projects-row__main">
                              <span className="projects-row__head">
                                {project.pinned ? (
                                  <span
                                    className="projects-row__pin-mark"
                                    title="Pinned to rail"
                                    aria-label="Pinned"
                                  >
                                    <Star size={12} aria-hidden />
                                  </span>
                                ) : null}
                                <span className="projects-row__title">{project.title}</span>
                                {project.projectType ? (
                                  <span
                                    className="projects-row__type muted"
                                    data-testid="project-row-type"
                                  >
                                    {project.projectType}
                                  </span>
                                ) : null}
                                <span
                                  className={`projects-chip projects-chip--${project.status}`}
                                >
                                  {PROJECT_STATUS_LABELS[project.status]}
                                </span>
                                {project.priority ? (
                                  <span className="projects-row__priority muted">
                                    {PROJECT_PRIORITY_LABELS[project.priority]}
                                  </span>
                                ) : null}
                              </span>
                              {project.stateNote || project.summary ? (
                                <span className="projects-row__summary">
                                  {project.stateNote || project.summary}
                                </span>
                              ) : null}
                              <span className="projects-row__meta">
                                <span>{goalLabel(project.goalId)}</span>
                                <span>{domainName(project.domainSlug)}</span>
                                {project.targetDate ? (
                                  <span>Target {formatProjectDay(project.targetDate)}</span>
                                ) : null}
                                {project.nextAction ? (
                                  <span className="projects-row__next">
                                    Next: {project.nextAction}
                                  </span>
                                ) : null}
                              </span>
                            </span>

                            <span className="projects-row__tasks muted">
                              {pTasks.length > 0
                                ? `${doneTasks} / ${pTasks.length} done`
                                : "—"}
                            </span>

                            <span className="projects-row__target">
                              {pressure ? (
                                <span
                                  className={`projects-chip${
                                    pressure.tone === "red"
                                      ? " projects-chip--blocked"
                                      : pressure.tone === "amber"
                                        ? " projects-chip--paused"
                                        : ""
                                  }`}
                                >
                                  {pressure.label}
                                </span>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </span>

                            <span
                              className="projects-row__aside"
                              aria-label={`${project.progress}% complete`}
                            >
                              <span className="projects-progress">
                                <span className="projects-progress__track" aria-hidden="true">
                                  <span
                                    className={`projects-progress__fill${
                                      project.status === "blocked" ? " is-blocked" : ""
                                    }`}
                                    style={{ width: `${project.progress}%` }}
                                  />
                                </span>
                                <span className="projects-progress__value">
                                  {project.progress}%
                                </span>
                              </span>
                            </span>
                          </Link>

                          <div className="projects-ledger__quick">
                            <Button
                              type="button"
                              variant="outline"
                              className="projects-ledger__log-btn"
                              onClick={() => openQuickLog(project)}
                              data-testid="project-quick-log"
                              aria-expanded={isLogging}
                            >
                              <Plus size={12} aria-hidden /> Log
                            </Button>
                          </div>
                        </div>

                        {isLogging ? (
                          <form
                            className="projects-quicklog"
                            onSubmit={(e) => void submitQuickLog(project, e)}
                            data-testid="project-quick-log-form"
                          >
                            <label className="projects-quicklog__pct">
                              <span>%</span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                value={quickLogPct}
                                onChange={(e) =>
                                  setQuickLogPct(clampPercent(Number(e.target.value)))
                                }
                                aria-label="New progress percent"
                                data-testid="project-quick-log-pct"
                              />
                            </label>
                            <input
                              type="text"
                              className="projects-quicklog__note"
                              value={quickLogNote}
                              onChange={(e) => setQuickLogNote(e.target.value)}
                              placeholder="What moved since last time?"
                              aria-label="Progress note"
                              data-testid="project-quick-log-note"
                              autoFocus
                            />
                            <Button
                              type="submit"
                              variant="primary"
                              disabled={quickLogBusy || !quickLogNote.trim()}
                              data-testid="project-quick-log-submit"
                            >
                              {quickLogBusy ? "Saving…" : "Log progress"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => setQuickLogId(null)}
                            >
                              Cancel
                            </Button>
                            {quickLogError ? (
                              <span className="form-error" role="alert">
                                {quickLogError}
                              </span>
                            ) : null}
                          </form>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {creating
        ? createPortal(
            <div
              className="project-modal-backdrop"
              role="presentation"
              data-testid="project-create-backdrop"
              onClick={(event) => {
                if (event.target === event.currentTarget && !busy) closeCreate();
              }}
            >
          <div
            className="project-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-project-title"
            data-testid="project-create-modal"
          >
            <div className="project-modal__head">
              <div className="project-modal__heading">
                <h2 className="project-modal__title" id="new-project-title">
                  New project
                </h2>
                <p className="muted project-modal__hint">
                  Every attribute is optional except the title. A project can
                  start before it is filed under a goal.
                </p>
              </div>
              <button
                type="button"
                className="project-modal__close"
                aria-label="Close new project"
                onClick={closeCreate}
                disabled={busy}
                data-testid="project-create-close"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            <form
              className="projects-page__composer project-modal__form"
              onSubmit={(e) => void onCreate(e)}
              data-testid="project-create"
            >
              <div className="projects-page__grid">
                <label className="field projects-page__span2">
                  <span>Title</span>
                  <input
                    ref={titleInputRef}
                    value={composer.title}
                    onChange={(e) => setField("title", e.target.value)}
                    aria-label="Project title"
                    data-testid="project-create-title"
                    required
                  />
                </label>
                <label className="field projects-page__span2">
                  <span>Summary</span>
                  <input
                    value={composer.summary}
                    onChange={(e) => setField("summary", e.target.value)}
                    aria-label="Project summary"
                    data-testid="project-create-summary"
                    placeholder="One line: what this is"
                  />
                </label>
                <label className="field">
                  <span>Type</span>
                  <input
                    value={composer.projectType}
                    onChange={(e) => setField("projectType", e.target.value)}
                    aria-label="Project type"
                    data-testid="project-create-type"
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
                    value={composer.source}
                    onChange={(e) => setField("source", e.target.value)}
                    aria-label="Project source"
                    data-testid="project-create-source"
                    placeholder="The person or place the idea came from"
                  />
                </label>
                <label className="field projects-page__span2">
                  <span>Source link</span>
                  <input
                    type="text"
                    inputMode="url"
                    value={composer.sourceUrl}
                    onChange={(e) => setField("sourceUrl", e.target.value)}
                    aria-label="Project source URL"
                    data-testid="project-create-source-url"
                    placeholder="https://…"
                  />
                </label>
                <label className="field">
                  <span>Goal</span>
                  <select
                    value={composer.goalId}
                    onChange={(e) => setField("goalId", e.target.value)}
                    aria-label="Project goal"
                    data-testid="project-create-goal"
                  >
                    <option value="">No goal</option>
                    {goals.map((goal) => (
                      <option key={goal.id} value={goal.id}>
                        {goal.status === "done" ? `${goal.name} (done)` : goal.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Area</span>
                  <select
                    value={composer.domainSlug}
                    onChange={(e) => {
                      setDomainDirty(true);
                      setField("domainSlug", e.target.value);
                    }}
                    aria-label="Project domain"
                    data-testid="project-create-domain"
                  >
                    <option value="">Unassigned</option>
                    {liveDomains.map((domain) => (
                      <option key={domain.slug} value={domain.slug}>
                        {domain.meta.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Status</span>
                  <select
                    value={composer.status}
                    onChange={(e) =>
                      setField("status", e.target.value as ProjectStatus)
                    }
                    aria-label="Project status"
                    data-testid="project-create-status"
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
                    value={composer.priority}
                    onChange={(e) =>
                      setField("priority", e.target.value as "" | ProjectPriority)
                    }
                    aria-label="Project priority"
                    data-testid="project-create-priority"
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
                  <span>Start date</span>
                  <input
                    type="date"
                    value={composer.startDate}
                    onChange={(e) => setField("startDate", e.target.value)}
                    aria-label="Project start date"
                    data-testid="project-create-start"
                  />
                </label>
                <label className="field">
                  <span>Target date</span>
                  <input
                    type="date"
                    value={composer.targetDate}
                    onChange={(e) => setField("targetDate", e.target.value)}
                    aria-label="Project target date"
                    data-testid="project-create-target"
                  />
                </label>
                <label className="field projects-page__span2">
                  <span>Next action</span>
                  <input
                    value={composer.nextAction}
                    onChange={(e) => setField("nextAction", e.target.value)}
                    aria-label="Project next action"
                    data-testid="project-create-next-action"
                    placeholder="The one thing to do next"
                  />
                </label>
                <label className="field projects-page__span2">
                  <span>State note</span>
                  <input
                    value={composer.stateNote}
                    onChange={(e) => setField("stateNote", e.target.value)}
                    aria-label="Project state note"
                    data-testid="project-create-state-note"
                    placeholder="Where it stands right now"
                  />
                </label>
              </div>

              <div className="field projects-page__context">
                <span>Context</span>
                <LiveMarkdownEditor
                  value={composer.context}
                  onChange={(next) => setField("context", next)}
                  slug={composer.domainSlug || (lensSlug(lens) ?? "")}
                  ariaLabel="Project context"
                  placeholder="The project's own context document. Markdown, saved with the project."
                  testId="project-create-context"
                />
              </div>

              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}

              <div className="projects-page__actions project-modal__actions">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={closeCreate}
                  disabled={busy}
                  data-testid="project-create-cancel"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={busy || !composer.title.trim()}
                  data-testid="project-create-submit"
                >
                  {busy ? "Creating…" : "Create project"}
                </Button>
              </div>
            </form>
          </div>
        </div>,
            document.body,
          )
        : null}
    </div>
  );
}
