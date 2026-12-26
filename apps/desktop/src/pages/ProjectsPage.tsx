import "@/styles/projects.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import {
  lensSlug,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  recordVisible,
  unlockedAreas,
  type Project,
  type ProjectPriority,
  type ProjectStatus,
} from "@lifequest/vault-core/pure";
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
} from "@/lib/projects";
import { useLiveData } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";

/**
 * Execute · Projects.
 *
 * A Project is not a database the operator has to build first: every vault ships
 * with the schema, one markdown file per project, and the body is its context
 * document. This page is the register — the rows say where each project stands
 * and open the project's own page, which is where the work around it collates.
 *
 * KAR-7: an operator write here goes straight to the vault; no Decision.
 */

type StatusFilter = "all" | ProjectStatus;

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

export default function ProjectsPage() {
  const { snapshot, refresh, reloadGeneration } = useVault();
  const lens = useDomainLens();
  const liveRevision = useLiveData();

  const [projects, setProjects] = useState<Project[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [domainDirty, setDomainDirty] = useState(false);
  const [composer, setComposer] = useState<Composer>(() =>
    emptyComposer(lensSlug(lens) ?? ""),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Creating is a modal over the register, not a section below it: the register
   * is the page, and a project starts from the heading's own button. The form is
   * the same form; only where it lives changed.
   */
  const [creating, setCreating] = useState(false);
  /** The button that opened the modal, so closing hands focus back to it. */
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  // The composer assigns a project to an area: unlocked areas only, base hidden.
  const liveDomains = useMemo(
    () => unlockedAreas(snapshot?.domains ?? []),
    [snapshot],
  );

  const goals = snapshot?.goals ?? [];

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

  // The area lens is the app's, not a second filter on the page: Life shows
  // every project, an area lens shows that area's own.
  const visible = useMemo(
    () => projects.filter((p) => recordVisible(lens, p.domainSlug)),
    [projects, lens],
  );

  const listed = useMemo(
    () =>
      statusFilter === "all"
        ? visible
        : visible.filter((p) => p.status === statusFilter),
    [statusFilter, visible],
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

  // Keep the composer's domain following the lens until the operator picks one.
  useEffect(() => {
    if (domainDirty) return;
    setComposer((prev) => ({ ...prev, domainSlug: lensSlug(lens) ?? "" }));
  }, [domainDirty, lens]);

  const setField = <K extends keyof Composer>(key: K, value: Composer[K]) => {
    setComposer((prev) => ({ ...prev, [key]: value }));
  };

  const openCreate = useCallback(() => {
    // Each opening starts clean, on the lens's domain, with no stale error from
    // the last attempt.
    setComposer(emptyComposer(lensSlug(lens) ?? ""));
    setDomainDirty(false);
    setError(null);
    setCreating(true);
  }, [lens]);

  const closeCreate = useCallback(() => {
    setCreating(false);
    setError(null);
    // The modal was opened from the heading's button; leaving returns to it
    // rather than dropping the caret at the top of the document.
    requestAnimationFrame(() => newButtonRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!creating) return;
    titleInputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      // A create in flight keeps the modal up: closing it would hide the only
      // place the failure can be reported.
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

  return (
    <div className="projects-page studio-sheet" data-testid="projects-page">
      <header className="act-page__header studio-sheet__head">
        <div>
          <WingEyebrow page="Projects" />
          <h1 className="act-page__title studio-sheet__title">Projects</h1>
          <p className="studio-sheet__lead">
            One vault document per project. Open it to log progress and see the
            tasks, signals, Decisions and log lines around it.
          </p>
        </div>
        <div className="projects-page__header-actions studio-sheet__actions">
          <span className="muted projects-page__count">
            {visible.length === 1 ? "1 project" : `${visible.length} projects`}
          </span>          <button
            ref={newButtonRef}
            type="button"
            className={buttonClassName({ variant: "primary" })}
            onClick={openCreate}
            data-testid="project-new"
          >
            New project
          </button>
        </div>
      </header>

      {loadError ? (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      ) : null}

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
        <p className="muted projects-page__scope">
          {lens.kind === "overview"
            ? "Life — every area"
            : `Scoped to ${domainName(lens.slug)}`}
        </p>
      </div>

      <section className="studio-panel" aria-labelledby="projects-register-heading">
        <div className="studio-panel__head">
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
          No {statusFilter === "all" ? "" : `${statusFilter} `}projects.
        </p>
      ) : (
        <ul className="projects-list" aria-label="Projects">
          {listed.map((project) => (
            <li key={project.id} className="projects-list__item">
              <Link
                to={`/projects/${project.id}`}
                className="projects-row"
                data-testid="project-row"
                data-project-id={project.id}
                data-status={project.status}
              >
                <span className="projects-row__main">
                  <span className="projects-row__head">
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
                <span
                  className="projects-row__aside"
                  aria-label={`${project.progress}% complete`}
                >
                  <span className="projects-progress">
                    <span className="projects-progress__track" aria-hidden="true">
                      <span
                        className="projects-progress__fill"
                        style={{ width: `${project.progress}%` }}
                      />
                    </span>
                    <span className="projects-progress__value">
                      {project.progress}%
                    </span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        )}
      </section>

      {creating ? (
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
        </div>
      ) : null}
    </div>
  );
}
