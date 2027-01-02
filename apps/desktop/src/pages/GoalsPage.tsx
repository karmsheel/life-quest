import "@/styles/goals.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import { Calendar, Check, Plus, X } from "lucide-react";
import {
  currentPeriod,
  daysUntilDeadline,
  filterByLens,
  lensSlug,
  unlockedAreas,
  type Goal,
  type GoalStatus,
  type GoalsCommand,
  type ReviewCadence,
} from "@lifequest/vault-core/pure";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/SegmentedControl";
import { useConfirm } from "@/components/ui/useConfirm";
import { api } from "@/lib/ipc";
import { useChatDock } from "@/state/ChatDockProvider";
import { useVault } from "@/state/VaultProvider";

type StatusFilter = "open" | "done" | "all";
type GoalShape = "numeric" | "done";
type DeadlineTone = "quiet" | "soon" | "overdue";

function shapeOf(goal: Goal): GoalShape {
  if (goal.definitionOfDone) return "done";
  return "numeric";
}

function domainLabel(
  slug: string | null,
  domains: { slug: string; meta: { name: string } }[],
): string {
  if (!slug) return "Unassigned";
  return domains.find((d) => d.slug === slug)?.meta.name ?? "Unassigned";
}

function truncateNotes(notes: string): string {
  const trimmed = notes.trim();
  if (trimmed.length <= 140) return trimmed;
  return `${trimmed.slice(0, 137).trimEnd()}…`;
}

/** Quiet by default; amber inside a week; red once an open goal is past due. */
function deadlineTone(goal: Goal): DeadlineTone {
  if (!goal.deadline || goal.status !== "open") return "quiet";
  const days = daysUntilDeadline(goal.deadline);
  if (days < 0) return "overdue";
  if (days <= 7) return "soon";
  return "quiet";
}

/** Percent toward a numeric target, clamped to 0–100 for the bar. */
function progressPercent(current: number, target: number): number {
  if (!Number.isFinite(target) || target <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((current / target) * 100)));
}

export default function GoalsPage() {
  const { snapshot, refresh } = useVault();
  const lens = useDomainLens();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [domainValue, setDomainValue] = useState("");
  const [status, setStatus] = useState<GoalStatus>("open");
  const [deadline, setDeadline] = useState("");
  const [shape, setShape] = useState<GoalShape>("numeric");
  const [metric, setMetric] = useState("");
  const [target, setTarget] = useState("");
  const [current, setCurrent] = useState("");
  const [definitionOfDone, setDefinitionOfDone] = useState("");
  const [domainDirty, setDomainDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cadence, setCadence] = useState<ReviewCadence>("weekly");
  const [planOpen, setPlanOpen] = useState(false);
  const chatDock = useChatDock();
  /** The goal's delete asks first, in the app's own dialog rather than the platform's. */
  const { ask, dialog } = useConfirm();
  const weekStartDay = snapshot?.settings.weekStartDay ?? "monday";

  const planWrapRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  // A goal is assigned to an area, so the picker offers unlocked areas only —
  // never the base `life` container, whose records read as unassigned here.
  const liveDomains = useMemo(
    () => unlockedAreas(snapshot?.domains ?? []),
    [snapshot],
  );

  const defaultDomain = useCallback((): string => {
    return lensSlug(lens) ?? "";
  }, [lens]);

  const resetComposer = useCallback(() => {
    setCreating(false);
    setEditingId(null);
    setName("");
    setNotes("");
    setStatus("open");
    setDeadline("");
    setShape("numeric");
    setMetric("");
    setTarget("");
    setCurrent("");
    setDefinitionOfDone("");
    setDomainDirty(false);
    setDomainValue(defaultDomain());
  }, [defaultDomain]);

  const openEdit = useCallback(
    (goal: Goal) => {
      if (busy) return;
      setCreating(false);
      setEditingId(goal.id);
      setName(goal.name);
      setNotes(goal.notes);
      setStatus(goal.status);
      setDomainValue(goal.domainSlug ?? "");
      setDeadline(goal.deadline ?? "");
      setShape(shapeOf(goal));
      setMetric(goal.metric ?? "");
      setTarget(goal.target === null ? "" : String(goal.target));
      setCurrent(
        goal.current === null || goal.current === undefined
          ? ""
          : String(goal.current),
      );
      setDefinitionOfDone(goal.definitionOfDone ?? "");
      setDomainDirty(true);
      setError(null);
    },
    [busy],
  );

  const openCreate = useCallback(() => {
    if (busy) return;
    resetComposer();
    setError(null);
    setCreating(true);
  }, [busy, resetComposer]);

  const closeComposer = useCallback(() => {
    resetComposer();
    setError(null);
  }, [resetComposer]);

  const composerOpen = creating || editingId !== null;

  useEffect(() => {
    if (editingId || domainDirty) return;
    setDomainValue(defaultDomain());
  }, [defaultDomain, domainDirty, editingId]);

  const goals = snapshot?.goals ?? [];

  /**
   * `?goal=` opens one goal: the palette and stored addresses name a record,
   * and the page's own "open" is the row that shows its editor. The filter is
   * cleared first so a done or filtered goal is not invisible when it is named.
   */
  const [searchParams] = useSearchParams();
  const linkedGoal = searchParams.get("goal");
  const appliedLinkedGoal = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedGoal || appliedLinkedGoal.current === linkedGoal) return;
    const goal = goals.find((entry) => entry.id === linkedGoal);
    if (!goal) return;
    appliedLinkedGoal.current = linkedGoal;
    setStatusFilter("all");
    openEdit(goal);
  }, [linkedGoal, goals, openEdit]);

  const visible = useMemo(() => filterByLens(goals, lens), [goals, lens]);
  const listed = useMemo(
    () =>
      statusFilter === "all"
        ? visible
        : visible.filter((g) => g.status === statusFilter),
    [statusFilter, visible],
  );

  const counts = useMemo(
    () => ({
      open: visible.filter((g) => g.status === "open").length,
      done: visible.filter((g) => g.status === "done").length,
      all: visible.length,
    }),
    [visible],
  );

  const filterOptions: SegmentedOption<StatusFilter>[] = [
    { value: "open", label: `Open · ${counts.open}` },
    { value: "done", label: `Done · ${counts.done}` },
    { value: "all", label: `All · ${counts.all}` },
  ];

  const pickerDomains = useMemo(() => {
    const live = liveDomains.map((d) => ({ slug: d.slug, name: d.meta.name }));
    if (!editingId) return live;
    const currentGoal =
      goals.find((g) => g.id === editingId)?.domainSlug ?? null;
    if (!currentGoal || live.some((d) => d.slug === currentGoal)) return live;
    const stored = snapshot?.domains.find((d) => d.slug === currentGoal);
    return [
      ...live,
      { slug: currentGoal, name: stored?.meta.name ?? currentGoal },
    ];
  }, [editingId, goals, liveDomains, snapshot]);

  const eventsByGoal = useMemo(() => {
    const countsByGoal = new Map<string, number>();
    for (const event of snapshot?.map?.years.flatMap((y) => y.events) ?? []) {
      if (!event.goalId) continue;
      countsByGoal.set(event.goalId, (countsByGoal.get(event.goalId) ?? 0) + 1);
    }
    return countsByGoal;
  }, [snapshot]);

  const goalsError = snapshot?.goalsError ?? null;
  const domainName =
    lens.kind === "domain"
      ? (snapshot?.domains.find((d) => d.slug === lens.slug)?.meta.name ??
        lens.slug)
      : null;

  // The inspector opens on demand: focus the name field so typing starts immediately.
  useEffect(() => {
    if (!composerOpen) return;
    nameInputRef.current?.focus();
  }, [composerOpen, editingId]);

  // Escape closes the inspector, unless a write is in flight (its failure
  // would have nowhere to be reported).
  useEffect(() => {
    if (!composerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      closeComposer();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composerOpen, busy, closeComposer]);

  // The plan menu is a small anchored popover: a press outside or Escape closes it.
  useEffect(() => {
    if (!planOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!planWrapRef.current?.contains(event.target as Node)) {
        setPlanOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPlanOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [planOpen]);

  async function apply(command: GoalsCommand): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const result = await api().goalsApply(command);
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply goal");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    const domainSlug = domainValue === "" ? null : domainValue;
    const deadlineValue = deadline.trim() === "" ? null : deadline.trim();
    const measure =
      shape === "numeric"
        ? {
            metric: metric.trim() === "" ? null : metric.trim(),
            target: target.trim() === "" ? null : Number(target),
            current: current.trim() === "" ? null : Number(current),
            definitionOfDone: null as string | null,
          }
        : {
            metric: null as string | null,
            target: null as number | null,
            current: null as number | null,
            definitionOfDone:
              definitionOfDone.trim() === "" ? null : definitionOfDone.trim(),
          };
    if (editingId) {
      const existing = goals.find((g) => g.id === editingId);
      const patch: Extract<GoalsCommand, { type: "updateGoal" }> = {
        type: "updateGoal",
        id: editingId,
        name: trimmed,
        notes,
        status,
        deadline: deadlineValue,
        metric: measure.metric,
        target: measure.target,
        current: measure.current,
        definitionOfDone: measure.definitionOfDone,
      };
      if ((existing?.domainSlug ?? null) !== domainSlug) {
        patch.domainSlug = domainSlug;
      }
      const saved = await apply(patch);
      if (saved) resetComposer();
      return;
    }
    const ok = await apply({
      type: "createGoal",
      name: trimmed,
      notes,
      domainSlug,
      deadline: deadlineValue,
      metric: measure.metric,
      target: measure.target,
      current: measure.current,
      definitionOfDone: measure.definitionOfDone,
    });
    if (ok) resetComposer();
  }

  /** Delete asks first: the goal leaves the vault, and nothing restores it. */
  function onDelete() {
    if (!editingId || busy) return;
    const id = editingId;
    ask({
      title: "Delete goal",
      message: "The goal leaves the vault, and so does everything it measures.",
      confirmLabel: "Delete goal",
      destructive: true,
      run: () => void runDelete(id),
    });
  }

  async function runDelete(id: string) {
    const ok = await apply({ type: "deleteGoal", id });
    if (ok) resetComposer();
  }

  /** Quick status flip from a definition-of-done row; no editor opens. */
  async function toggleStatus(goal: Goal) {
    if (busy) return;
    await apply({
      type: "updateGoal",
      id: goal.id,
      status: goal.status === "done" ? "open" : "done",
    });
  }

  /** Quick +1 on a numeric goal's current value. */
  async function bumpCurrent(goal: Goal) {
    if (busy) return;
    await apply({
      type: "updateGoal",
      id: goal.id,
      current: (goal.current ?? 0) + 1,
    });
  }

  const onPlanThis = useCallback(async () => {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const period = currentPeriod(cadence, weekStartDay);
      const scope =
        lens.kind === "domain" && lens.slug ? lens.slug : "overall";
      const plan = await api().planningStartOrResume(cadence, period, scope);
      if (!plan.ok) {
        setError(plan.error);
        return;
      }
      const kickoff = plan.value.created ? plan.value.kickoff : undefined;
      chatDock.requestSession({
        id: plan.value.sessionId,
        kickoff,
        // The plan chat's own row, so the dock lists it in Chats from the first
        // paint instead of waiting for the next session-list read.
        session: plan.value.session,
        icon: "plan",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [cadence, chatDock, lens, snapshot, weekStartDay]);

  function onRowKeyDown(
    event: ReactKeyboardEvent<HTMLDivElement>,
    goal: Goal,
  ) {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openEdit(goal);
  }

  if (!snapshot) {
    return <p className="muted">Loading goals…</p>;
  }

  return (
    <div className="goals-page studio-sheet">
      <header className="goals-page__header studio-sheet__head">
        <div>
          <WingEyebrow page="Goals" />
          <h1 className="studio-sheet__title">Goals</h1>
          <p className="studio-sheet__lead">
            Vault-wide outcomes with deadlines, metrics, or definitions of done.
          </p>
        </div>
        <div className="goals-page__actions studio-sheet__actions">
          <div className="goals-page__plan" ref={planWrapRef}>
            <Button
              variant="ghost"
              aria-haspopup="dialog"
              aria-expanded={planOpen}
              aria-controls="goals-plan-popover"
              onClick={() => setPlanOpen((wasOpen) => !wasOpen)}
            >
              <Calendar size={15} aria-hidden />
              Plan period
            </Button>
            {planOpen ? (
              <div
                id="goals-plan-popover"
                className="goals-page__plan-popover"
                role="dialog"
                aria-label="Plan a period"
              >
                <p className="goals-page__plan-label">Cadence</p>
                <SegmentedControl
                  value={cadence}
                  options={[
                    { value: "weekly", label: "Weekly" },
                    { value: "monthly", label: "Monthly" },
                    { value: "quarterly", label: "Quarterly" },
                    { value: "yearly", label: "Yearly" },
                  ]}
                  onChange={setCadence}
                  ariaLabel="Plan cadence"
                  className="goals-page__cadence"
                />
                <Button
                  variant="primary"
                  className="goals-page__plan-submit"
                  onClick={() => {
                    setPlanOpen(false);
                    void onPlanThis();
                  }}
                  disabled={busy}
                >
                  {busy ? "Opening…" : "Plan this period"}
                </Button>
              </div>
            ) : null}
          </div>
          <Button variant="primary" onClick={openCreate} disabled={busy}>
            <Plus size={15} aria-hidden />
            New goal
          </Button>
        </div>
      </header>

      {goalsError ? (
        <p className="form-error" role="alert">
          {goalsError}
        </p>
      ) : null}

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {!goalsError ? (
        <div
          className={
            composerOpen
              ? "goals-page__layout goals-page__layout--editing"
              : "goals-page__layout"
          }
        >
          <section className="goals-page__board" aria-label="Goals">
            <div className="goals-page__toolbar">
              <SegmentedControl
                value={statusFilter}
                options={filterOptions}
                onChange={setStatusFilter}
                ariaLabel="Goal status"
                className="goals-page__filters"
              />
            </div>

            {visible.length === 0 ? (
              <p className="muted goals-page__empty">
                {lens.kind === "overview"
                  ? "No goals yet."
                  : `No goals in ${domainName}.`}
              </p>
            ) : listed.length === 0 ? (
              <p className="muted goals-page__empty">
                {statusFilter === "done" ? "No done goals." : "No open goals."}
              </p>
            ) : (
              <ul className="goals-page__list" aria-label="Goal list">
                {listed.map((goal) => {
                  const count = eventsByGoal.get(goal.id) ?? 0;
                  const tone = deadlineTone(goal);
                  const progress =
                    goal.metric !== null && goal.target !== null
                      ? {
                          current: goal.current ?? 0,
                          target: goal.target,
                          pct: progressPercent(
                            goal.current ?? 0,
                            goal.target,
                          ),
                        }
                      : null;
                  const selected = editingId === goal.id;
                  return (
                    <li key={goal.id} data-goal-id={goal.id}>
                      <div
                        className={
                          selected
                            ? "goals-page__row is-selected"
                            : "goals-page__row"
                        }
                        role="button"
                        tabIndex={0}
                        aria-disabled={busy || undefined}
                        onClick={() => openEdit(goal)}
                        onKeyDown={(event) => onRowKeyDown(event, goal)}
                      >
                        <div className="goals-page__row-head">
                          <span className="goals-page__row-name">
                            {goal.name}
                          </span>
                          <span className="goals-page__row-tags">
                            {goal.status === "done" ? (
                              <span className="goals-page__status">Done</span>
                            ) : null}
                            <span className="goals-page__chip">
                              {domainLabel(goal.domainSlug, snapshot.domains)}
                            </span>
                            {goal.deadline ? (
                              <span
                                className={`goals-page__deadline goals-page__deadline--${tone}`}
                                title={
                                  tone === "overdue"
                                    ? `Overdue: ${goal.deadline}`
                                    : tone === "soon"
                                      ? `Due soon: ${goal.deadline}`
                                      : `Deadline: ${goal.deadline}`
                                }
                              >
                                <Calendar size={11} aria-hidden />
                                {goal.deadline}
                              </span>
                            ) : null}
                          </span>
                        </div>

                        {progress ? (
                          <div className="goals-page__progress">
                            <div
                              className="goals-page__progress-track"
                              role="progressbar"
                              aria-label={`${goal.name} progress`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={progress.pct}
                            >
                              <span
                                className="goals-page__progress-fill"
                                style={{ width: `${progress.pct}%` }}
                              />
                            </div>
                            <span className="goals-page__progress-value">
                              {progress.current} / {progress.target}{" "}
                              {goal.metric}
                            </span>
                            {goal.status === "open" ? (
                              <Button
                                variant="ghost"
                                className="goals-page__quick"
                                aria-label={`Add 1 to ${goal.name}`}
                                title="Add 1"
                                disabled={busy}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void bumpCurrent(goal);
                                }}
                              >
                                +1
                              </Button>
                            ) : null}
                          </div>
                        ) : null}

                        {goal.definitionOfDone ? (
                          <div className="goals-page__dod">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={goal.status === "done"}
                              aria-label={
                                goal.status === "done"
                                  ? `Reopen ${goal.name}`
                                  : `Mark ${goal.name} done`
                              }
                              className={
                                goal.status === "done"
                                  ? "goals-page__check is-done"
                                  : "goals-page__check"
                              }
                              disabled={busy}
                              onClick={(event) => {
                                event.stopPropagation();
                                void toggleStatus(goal);
                              }}
                            >
                              {goal.status === "done" ? (
                                <Check size={12} aria-hidden />
                              ) : null}
                            </button>
                            <span className="goals-page__dod-text">
                              {truncateNotes(goal.definitionOfDone)}
                            </span>
                          </div>
                        ) : null}

                        {goal.notes.trim() || count > 0 ? (
                          <div className="goals-page__row-foot">
                            {goal.notes.trim() ? (
                              <span className="goals-page__row-notes">
                                {truncateNotes(goal.notes)}
                              </span>
                            ) : null}
                            {count > 0 ? (
                              <span className="goals-page__events">
                                {count === 1
                                  ? "1 linked event"
                                  : `${count} linked events`}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {composerOpen ? (
            <aside
              className="goals-page__composer studio-panel"
              aria-label={editingId ? "Edit goal" : "New goal"}
            >
              <div className="goals-page__composer-head">
                <h2 className="goals-page__composer-title">
                  {editingId ? "Edit goal" : "New goal"}
                </h2>
                <Button
                  variant="ghost"
                  className="goals-page__composer-close"
                  aria-label="Close goal panel"
                  onClick={closeComposer}
                  disabled={busy}
                >
                  <X size={16} aria-hidden />
                </Button>
              </div>
              <form
                className="goals-page__composer-form"
                onSubmit={(e) => void onSubmit(e)}
              >
                <label className="field">
                  <span>Name</span>
                  <input
                    ref={nameInputRef}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </label>
                <div className="goals-page__pair">
                  <label className="field">
                    <span>Area</span>
                    <select
                      value={domainValue}
                      onChange={(e) => {
                        setDomainDirty(true);
                        setDomainValue(e.target.value);
                      }}
                    >
                      <option value="">Unassigned</option>
                      {pickerDomains.map((d) => (
                        <option key={d.slug} value={d.slug}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Deadline</span>
                    <input
                      type="date"
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                    />
                  </label>
                </div>
                <div className="goals-page__measure-switch">
                  <span className="goals-page__field-label">Measure</span>
                  <SegmentedControl
                    value={shape}
                    options={[
                      { value: "numeric", label: "Metric" },
                      { value: "done", label: "Definition of done" },
                    ]}
                    onChange={setShape}
                    ariaLabel="Goal measure"
                    size="sm"
                    className="goals-page__shape"
                  />
                </div>
                {shape === "numeric" ? (
                  <div className="goals-page__measure">
                    <label className="field">
                      <span>Metric</span>
                      <input
                        value={metric}
                        onChange={(e) => setMetric(e.target.value)}
                        placeholder="km, pages, sessions"
                      />
                    </label>
                    <label className="field">
                      <span>Current</span>
                      <input
                        type="number"
                        value={current}
                        onChange={(e) => setCurrent(e.target.value)}
                        placeholder="0"
                      />
                    </label>
                    <label className="field">
                      <span>Target</span>
                      <input
                        type="number"
                        value={target}
                        onChange={(e) => setTarget(e.target.value)}
                      />
                    </label>
                  </div>
                ) : (
                  <label className="field">
                    <span>Definition of done</span>
                    <textarea
                      value={definitionOfDone}
                      onChange={(e) => setDefinitionOfDone(e.target.value)}
                      rows={3}
                    />
                  </label>
                )}
                <label className="field">
                  <span>Notes</span>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={3}
                  />
                </label>
                {editingId ? (
                  <label className="field">
                    <span>Status</span>
                    <select
                      value={status}
                      onChange={(e) =>
                        setStatus(e.target.value as GoalStatus)
                      }
                    >
                      <option value="open">Open</option>
                      <option value="done">Done</option>
                    </select>
                  </label>
                ) : null}
                <div className="goals-page__composer-actions">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || !name.trim()}
                  >
                    {editingId ? "Save" : "Add"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={closeComposer}
                    disabled={busy}
                  >
                    Cancel
                  </Button>
                  {editingId ? (
                    <Button
                      type="button"
                      destructive
                      onClick={() => void onDelete()}
                      disabled={busy}
                    >
                      Delete
                    </Button>
                  ) : null}
                </div>
              </form>
            </aside>
          ) : null}
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
