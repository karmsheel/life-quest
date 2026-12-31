import { useMemo, useState, type FormEvent } from "react";
import { CalendarRange, Plus, Trash2 } from "lucide-react";
import {
  PROJECT_MILESTONE_STATUSES,
  todayLocalIso,
  type ProjectMilestoneItem,
  type ProjectMilestoneStatus,
  type ProjectSection,
} from "@lifequest/vault-core/pure";
import type { Task } from "@lifequest/vault-core/map";
import { Button } from "@/components/ui/Button";
import { formatProjectDay } from "@/lib/projects";

type Props = {
  startDate: string | null;
  targetDate: string | null;
  sections: ProjectSection[];
  tasks: Task[];
  busy: boolean;
  onSaveSections: (next: ProjectSection[]) => Promise<void>;
};

const STATUS_LABELS: Record<ProjectMilestoneStatus, string> = {
  planned: "Planned",
  active: "Active",
  done: "Done",
};

const NEXT_STATUS: Record<ProjectMilestoneStatus, ProjectMilestoneStatus> = {
  planned: "active",
  active: "done",
  done: "planned",
};

function parseDayMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1);
}

function addDaysIso(iso: string, days: number): string {
  const ms = parseDayMs(iso) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function formatAxisLabel(ms: number): string {
  const date = new Date(ms);
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function ProjectGantt({
  startDate,
  targetDate,
  sections,
  tasks,
  busy,
  onSaveSections,
}: Props) {
  const today = todayLocalIso();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [mStart, setMStart] = useState(startDate || today);
  const [mEnd, setMEnd] = useState(
    targetDate && targetDate >= (startDate || today)
      ? targetDate
      : addDaysIso(startDate || today, 14),
  );
  const [mStatus, setMStatus] = useState<ProjectMilestoneStatus>("planned");
  const [formError, setFormError] = useState<string | null>(null);

  const milestoneEntries = useMemo(() => {
    const rows: Array<{
      sectionId: string;
      sectionTitle: string;
      item: ProjectMilestoneItem;
    }> = [];
    for (const sec of sections) {
      if (sec.kind !== "milestones") continue;
      for (const item of sec.items) {
        rows.push({ sectionId: sec.id, sectionTitle: sec.title, item });
      }
    }
    return rows.sort((a, b) => a.item.startDate.localeCompare(b.item.startDate));
  }, [sections]);

  const datedTasks = useMemo(
    () =>
      tasks
        .filter((t): t is Task & { links: { date: string } } =>
          Boolean(t.links.date && /^\d{4}-\d{2}-\d{2}$/.test(t.links.date)),
        )
        .sort((a, b) => a.links.date.localeCompare(b.links.date)),
    [tasks],
  );

  const bounds = useMemo(() => {
    const points: number[] = [parseDayMs(today)];
    if (startDate) points.push(parseDayMs(startDate));
    if (targetDate) points.push(parseDayMs(targetDate));
    for (const row of milestoneEntries) {
      points.push(parseDayMs(row.item.startDate));
      points.push(parseDayMs(row.item.endDate));
    }
    for (const task of datedTasks) {
      points.push(parseDayMs(task.links.date));
    }
    let min = Math.min(...points);
    let max = Math.max(...points);
    if (max - min < 14 * 86_400_000) {
      max = min + 28 * 86_400_000;
    }
    const pad = Math.max(2 * 86_400_000, Math.round((max - min) * 0.06));
    min -= pad;
    max += pad;
    const span = Math.max(86_400_000, max - min);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
      pct: frac * 100,
      label: formatAxisLabel(min + span * frac),
    }));
    const todayPct = ((parseDayMs(today) - min) / span) * 100;
    return { min, max, span, ticks, todayPct };
  }, [today, startDate, targetDate, milestoneEntries, datedTasks]);

  function barGeometry(sIso: string, eIso: string): { left: number; width: number } {
    const s = parseDayMs(sIso);
    const e = Math.max(s + 86_400_000, parseDayMs(eIso) + 86_400_000);
    const left = Math.max(0, Math.min(96, ((s - bounds.min) / bounds.span) * 100));
    const right = Math.max(left + 3, Math.min(100, ((e - bounds.min) / bounds.span) * 100));
    return { left, width: Math.max(3, right - left) };
  }

  function pointPct(iso: string): number {
    return Math.max(1, Math.min(98, ((parseDayMs(iso) - bounds.min) / bounds.span) * 100));
  }

  async function onAddMilestone(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setFormError("Milestone title is required.");
      return;
    }
    if (!mStart || !mEnd) {
      setFormError("Start and end dates are required.");
      return;
    }
    if (mEnd < mStart) {
      setFormError("End date must be on or after the start date.");
      return;
    }
    setFormError(null);
    const item: ProjectMilestoneItem = {
      id: `ms-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmed,
      startDate: mStart,
      endDate: mEnd,
      status: mStatus,
    };
    const existingIdx = sections.findIndex((s) => s.kind === "milestones");
    const nextSections: ProjectSection[] =
      existingIdx >= 0
        ? sections.map((sec, idx) =>
            idx === existingIdx && sec.kind === "milestones"
              ? { ...sec, items: [...sec.items, item] }
              : sec,
          )
        : [
            ...sections,
            {
              id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              kind: "milestones",
              title: "Roadmap milestones",
              placement: "knowledge",
              items: [item],
            },
          ];
    await onSaveSections(nextSections);
    setTitle("");
    setAdding(false);
  }

  async function cycleStatus(sectionId: string, itemId: string) {
    const nextSections = sections.map((sec) => {
      if (sec.id !== sectionId || sec.kind !== "milestones") return sec;
      return {
        ...sec,
        items: sec.items.map((item) =>
          item.id === itemId ? { ...item, status: NEXT_STATUS[item.status] } : item,
        ),
      };
    });
    await onSaveSections(nextSections);
  }

  async function removeMilestone(sectionId: string, itemId: string) {
    const nextSections = sections.map((sec) => {
      if (sec.id !== sectionId || sec.kind !== "milestones") return sec;
      return {
        ...sec,
        items: sec.items.filter((item) => item.id !== itemId),
      };
    });
    await onSaveSections(nextSections);
  }

  const hasSpan = Boolean(startDate && targetDate && targetDate >= startDate);

  return (
    <section className="studio-panel project-gantt" data-testid="project-gantt">
      <div className="studio-panel__head project-gantt__head">
        <div className="project-gantt__title-wrap">
          <CalendarRange size={14} aria-hidden />
          <h2>Roadmap &amp; Gantt</h2>
          <span className="studio-panel__count">
            {milestoneEntries.length + datedTasks.length}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setAdding((v) => !v)}
          data-testid="project-gantt-add-toggle"
        >
          <Plus size={13} aria-hidden /> Add milestone
        </Button>
      </div>

      {adding ? (
        <form
          className="project-gantt__form"
          onSubmit={(e) => void onAddMilestone(e)}
          data-testid="project-gantt-form"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Milestone name (e.g. Ship scoped Kanban)"
            aria-label="Milestone title"
            data-testid="project-gantt-title"
            autoFocus
          />
          <input
            type="date"
            value={mStart}
            onChange={(e) => setMStart(e.target.value)}
            aria-label="Milestone start date"
            data-testid="project-gantt-start"
          />
          <input
            type="date"
            value={mEnd}
            onChange={(e) => setMEnd(e.target.value)}
            aria-label="Milestone end date"
            data-testid="project-gantt-end"
          />
          <select
            value={mStatus}
            onChange={(e) => setMStatus(e.target.value as ProjectMilestoneStatus)}
            aria-label="Milestone status"
          >
            {PROJECT_MILESTONE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {STATUS_LABELS[st]}
              </option>
            ))}
          </select>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !title.trim()}
            data-testid="project-gantt-submit"
          >
            Save
          </Button>
          <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
            Cancel
          </Button>
          {formError ? (
            <p className="form-error project-gantt__error" role="alert">
              {formError}
            </p>
          ) : null}
        </form>
      ) : null}

      {!hasSpan && milestoneEntries.length === 0 && datedTasks.length === 0 ? (
        <p className="muted project-detail__empty">
          No milestones or dated tasks on this project yet. Add a milestone above or
          set a start and target date in Details to map the timeline.
        </p>
      ) : (
        <div className="project-gantt__chart">
          <div className="project-gantt__axis">
            <span className="project-gantt__axis-label muted">Track</span>
            <div className="project-gantt__axis-ticks">
              {bounds.ticks.map((tick) => (
                <span
                  key={tick.pct}
                  className="project-gantt__tick muted"
                  style={{ left: `${tick.pct}%` }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          </div>

          {hasSpan && startDate && targetDate ? (
            <div className="project-gantt__row project-gantt__row--span">
              <div className="project-gantt__label">
                <span className="project-gantt__name">Project window</span>
                <span className="muted project-gantt__dates">
                  {formatProjectDay(startDate)} → {formatProjectDay(targetDate)}
                </span>
              </div>
              <div className="project-gantt__track">
                <span
                  className="project-gantt__today"
                  style={{ left: `${bounds.todayPct}%` }}
                  title={`Today (${today})`}
                />
                <div
                  className="project-gantt__bar project-gantt__bar--window"
                  style={{
                    left: `${barGeometry(startDate, targetDate).left}%`,
                    width: `${barGeometry(startDate, targetDate).width}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          {milestoneEntries.map(({ sectionId, item }) => {
            const geom = barGeometry(item.startDate, item.endDate);
            return (
              <div
                key={item.id}
                className="project-gantt__row"
                data-testid="project-gantt-milestone"
              >
                <div className="project-gantt__label">
                  <span className="project-gantt__name">{item.title}</span>
                  <span className="project-gantt__meta">
                    <button
                      type="button"
                      className={`projects-chip projects-chip--${
                        item.status === "done"
                          ? "done"
                          : item.status === "active"
                            ? "active"
                            : "open"
                      } project-gantt__status-btn`}
                      onClick={() => void cycleStatus(sectionId, item.id)}
                      disabled={busy}
                      title="Click to cycle status"
                    >
                      {STATUS_LABELS[item.status]}
                    </button>
                    <span className="muted project-gantt__dates">
                      {formatProjectDay(item.startDate)} – {formatProjectDay(item.endDate)}
                    </span>
                    <button
                      type="button"
                      className="project-gantt__del"
                      onClick={() => void removeMilestone(sectionId, item.id)}
                      disabled={busy}
                      aria-label={`Remove milestone ${item.title}`}
                    >
                      <Trash2 size={12} aria-hidden />
                    </button>
                  </span>
                </div>
                <div className="project-gantt__track">
                  <span
                    className="project-gantt__today"
                    style={{ left: `${bounds.todayPct}%` }}
                    title={`Today (${today})`}
                  />
                  <div
                    className={`project-gantt__bar project-gantt__bar--${item.status}`}
                    style={{ left: `${geom.left}%`, width: `${geom.width}%` }}
                    title={`${item.title}: ${item.startDate} to ${item.endDate}`}
                  >
                    <span className="project-gantt__bar-text">{item.title}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {datedTasks.map((task) => (
            <div key={task.id} className="project-gantt__row">
              <div className="project-gantt__label">
                <span className="project-gantt__name">{task.title}</span>
                <span className="muted project-gantt__dates">
                  Task · {formatProjectDay(task.links.date)}
                </span>
              </div>
              <div className="project-gantt__track">
                <span
                  className="project-gantt__today"
                  style={{ left: `${bounds.todayPct}%` }}
                />
                <span
                  className={`project-gantt__marker${
                    task.column === "done" ? " is-done" : ""
                  }`}
                  style={{ left: `${pointPct(task.links.date)}%` }}
                  title={`${task.title} (${task.links.date})`}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
