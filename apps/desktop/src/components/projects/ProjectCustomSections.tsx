import { useState, type FormEvent } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarRange,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileText,
  Link2,
  Plus,
  Trash2,
} from "lucide-react";
import {
  PROJECT_MILESTONE_STATUSES,
  todayLocalIso,
  type ProjectChecklistItem,
  type ProjectLinkItem,
  type ProjectMilestoneStatus,
  type ProjectSection,
  type ProjectSectionKind,
  type ProjectSectionPlacement,
} from "@lifequest/vault-core/pure";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { Button } from "@/components/ui/Button";
import { formatProjectDay } from "@/lib/projects";

export const PROJECT_SECTION_CATALOG: ReadonlyArray<{
  kind: ProjectSectionKind;
  label: string;
  hint: string;
  defaultTitle: string;
  defaultPlacement: ProjectSectionPlacement;
}> = [
  {
    kind: "markdown",
    label: "Markdown note",
    hint: "Architecture, research, meeting notes, or specs in a square sheet.",
    defaultTitle: "Notes",
    defaultPlacement: "knowledge",
  },
  {
    kind: "checklist",
    label: "Checklist",
    hint: "Lightweight deliverables with one-click promote to the Kanban board.",
    defaultTitle: "Checklist",
    defaultPlacement: "knowledge",
  },
  {
    kind: "links",
    label: "Links & resources",
    hint: "Labeled references, docs, Figma files, or staging URLs.",
    defaultTitle: "Resources",
    defaultPlacement: "knowledge",
  },
  {
    kind: "milestones",
    label: "Milestones track",
    hint: "Date-ranged phases that also plot on the Roadmap Gantt chart.",
    defaultTitle: "Milestones",
    defaultPlacement: "knowledge",
  },
];

function genId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createEmptyProjectSection(
  kind: ProjectSectionKind,
  customTitle?: string,
  placement?: ProjectSectionPlacement,
): ProjectSection {
  const entry = PROJECT_SECTION_CATALOG.find((c) => c.kind === kind)!;
  const title = customTitle?.trim() || entry.defaultTitle;
  const place = placement ?? entry.defaultPlacement;
  const id = genId("sec");
  switch (kind) {
    case "markdown":
      return { id, kind: "markdown", title, markdown: "", placement: place };
    case "checklist":
      return { id, kind: "checklist", title, items: [], placement: place };
    case "links":
      return { id, kind: "links", title, items: [], placement: place };
    case "milestones":
      return { id, kind: "milestones", title, items: [], placement: place };
  }
}

type PickerProps = {
  busy: boolean;
  onAdd: (kind: ProjectSectionKind, title: string, placement: ProjectSectionPlacement) => Promise<void>;
  onClose: () => void;
};

export function ProjectSectionPicker({ busy, onAdd, onClose }: PickerProps) {
  const [selectedKind, setSelectedKind] = useState<ProjectSectionKind>("markdown");
  const [titleDraft, setTitleDraft] = useState("");
  const [placement, setPlacement] = useState<ProjectSectionPlacement>("knowledge");

  const meta = PROJECT_SECTION_CATALOG.find((c) => c.kind === selectedKind)!;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await onAdd(selectedKind, titleDraft.trim() || meta.defaultTitle, placement);
    setTitleDraft("");
  }

  return (
    <form
      className="studio-panel project-section-picker"
      onSubmit={(e) => void onSubmit(e)}
      data-testid="project-section-picker"
    >
      <div className="project-section-picker__head">
        <span className="project-section-picker__eyebrow">Add section to project</span>
        <button
          type="button"
          className="project-section-picker__close"
          onClick={onClose}
        >
          Close
        </button>
      </div>
      <div className="project-section-picker__kinds" role="radiogroup" aria-label="Section type">
        {PROJECT_SECTION_CATALOG.map((item) => {
          const Icon =
            item.kind === "markdown"
              ? FileText
              : item.kind === "checklist"
                ? CheckSquare
                : item.kind === "links"
                  ? Link2
                  : CalendarRange;
          return (
            <button
              key={item.kind}
              type="button"
              role="radio"
              aria-checked={selectedKind === item.kind}
              className={`project-section-picker__kind${
                selectedKind === item.kind ? " is-active" : ""
              }`}
              onClick={() => setSelectedKind(item.kind)}
              data-testid={`project-section-kind-${item.kind}`}
            >
              <span className="project-section-picker__kind-head">
                <Icon size={14} aria-hidden />
                <strong>{item.label}</strong>
              </span>
              <span className="muted project-section-picker__kind-hint">{item.hint}</span>
            </button>
          );
        })}
      </div>
      <div className="project-section-picker__row">
        <input
          type="text"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          placeholder={`Section title (default: ${meta.defaultTitle})`}
          aria-label="New section title"
          data-testid="project-section-title-input"
        />
        <select
          value={placement}
          onChange={(e) => setPlacement(e.target.value as ProjectSectionPlacement)}
          aria-label="Section space"
          data-testid="project-section-placement"
        >
          <option value="knowledge">Place in Knowledge</option>
          <option value="action">Place in Action</option>
        </select>
        <Button
          type="submit"
          variant="primary"
          disabled={busy}
          data-testid="project-section-create"
        >
          <Plus size={13} aria-hidden /> Add section
        </Button>
      </div>
    </form>
  );
}

type SectionsProps = {
  allSections: ProjectSection[];
  placement: ProjectSectionPlacement;
  domainSlug: string;
  busy: boolean;
  onSaveSections: (next: ProjectSection[]) => Promise<void>;
  onPromoteToTask?: (text: string) => Promise<void>;
};

export function ProjectCustomSections({
  allSections,
  placement,
  domainSlug,
  busy,
  onSaveSections,
  onPromoteToTask,
}: SectionsProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [mdDrafts, setMdDrafts] = useState<Record<string, string>>({});
  const [checkDrafts, setCheckDrafts] = useState<Record<string, string>>({});
  const [linkDrafts, setLinkDrafts] = useState<
    Record<string, { label: string; url: string; error?: string }>
  >({});
  const [msDrafts, setMsDrafts] = useState<
    Record<
      string,
      {
        title: string;
        startDate: string;
        endDate: string;
        status: ProjectMilestoneStatus;
        error?: string;
      }
    >
  >({});

  const visible = allSections.filter((s) => (s.placement ?? "knowledge") === placement);
  if (visible.length === 0) return null;

  async function replaceSection(updated: ProjectSection) {
    await onSaveSections(
      allSections.map((s) => (s.id === updated.id ? updated : s)),
    );
  }

  async function removeSection(id: string) {
    await onSaveSections(allSections.filter((s) => s.id !== id));
  }

  async function moveSection(id: string, delta: -1 | 1) {
    const idx = allSections.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= allSections.length) return;
    const copy = allSections.slice();
    const [item] = copy.splice(idx, 1);
    if (!item) return;
    copy.splice(nextIdx, 0, item);
    await onSaveSections(copy);
  }

  async function togglePlacement(section: ProjectSection) {
    const nextPlace: ProjectSectionPlacement =
      (section.placement ?? "knowledge") === "knowledge" ? "action" : "knowledge";
    await replaceSection({ ...section, placement: nextPlace });
  }

  return (
    <div className="project-custom-sections" data-testid={`project-custom-sections-${placement}`}>
      {visible.map((section) => {
        const isCollapsed = collapsed[section.id] === true;
        const globalIdx = allSections.findIndex((s) => s.id === section.id);
        const mdValue =
          section.kind === "markdown"
            ? (mdDrafts[section.id] ?? section.markdown)
            : "";
        const mdDirty = section.kind === "markdown" && mdValue !== section.markdown;

        const checklistDone =
          section.kind === "checklist"
            ? section.items.filter((i) => i.done).length
            : 0;

        return (
          <section
            key={section.id}
            className="studio-panel project-custom-section"
            data-testid="project-custom-section"
            data-section-kind={section.kind}
          >
            <div className="project-custom-section__head">
              <button
                type="button"
                className="project-custom-section__toggle"
                onClick={() =>
                  setCollapsed((prev) => ({ ...prev, [section.id]: !prev[section.id] }))
                }
                aria-expanded={!isCollapsed}
              >
                {isCollapsed ? (
                  <ChevronRight size={14} aria-hidden />
                ) : (
                  <ChevronDown size={14} aria-hidden />
                )}
                <h3 className="project-custom-section__title">{section.title}</h3>
                {section.kind === "checklist" ? (
                  <span className="studio-panel__count">
                    {checklistDone}/{section.items.length}
                  </span>
                ) : null}
                {section.kind === "links" ? (
                  <span className="studio-panel__count">{section.items.length}</span>
                ) : null}
                {section.kind === "milestones" ? (
                  <span className="studio-panel__count">{section.items.length}</span>
                ) : null}
              </button>

              <div className="project-custom-section__controls">
                <button
                  type="button"
                  className="project-custom-section__ctrl"
                  onClick={() => void togglePlacement(section)}
                  disabled={busy}
                  title={`Move to ${placement === "knowledge" ? "Action" : "Knowledge"} tab`}
                >
                  Move to {placement === "knowledge" ? "Action" : "Knowledge"}
                </button>
                <button
                  type="button"
                  className="project-custom-section__icon-btn"
                  onClick={() => void moveSection(section.id, -1)}
                  disabled={busy || globalIdx <= 0}
                  aria-label={`Move ${section.title} up`}
                >
                  <ArrowUp size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  className="project-custom-section__icon-btn"
                  onClick={() => void moveSection(section.id, 1)}
                  disabled={busy || globalIdx >= allSections.length - 1}
                  aria-label={`Move ${section.title} down`}
                >
                  <ArrowDown size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  className="project-custom-section__icon-btn project-custom-section__icon-btn--danger"
                  onClick={() => void removeSection(section.id)}
                  disabled={busy}
                  aria-label={`Remove section ${section.title}`}
                  data-testid="project-custom-section-remove"
                >
                  <Trash2 size={13} aria-hidden />
                </button>
              </div>
            </div>

            {!isCollapsed ? (
              <div className="project-custom-section__body">
                {section.kind === "markdown" ? (
                  <>
                    <LiveMarkdownEditor
                      value={mdValue}
                      onChange={(next) =>
                        setMdDrafts((prev) => ({ ...prev, [section.id]: next }))
                      }
                      slug={domainSlug}
                      ariaLabel={section.title}
                      placeholder={`Write ${section.title.toLowerCase()}…`}
                      testId={`project-section-md-${section.id}`}
                    />
                    {mdDirty ? (
                      <div className="project-detail__actions">
                        <Button
                          variant="primary"
                          disabled={busy}
                          onClick={() =>
                            void replaceSection({ ...section, markdown: mdValue }).then(
                              () =>
                                setMdDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[section.id];
                                  return next;
                                }),
                            )
                          }
                          data-testid="project-section-md-save"
                        >
                          Save section
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            setMdDrafts((prev) => {
                              const next = { ...prev };
                              delete next[section.id];
                              return next;
                            })
                          }
                        >
                          Discard
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : null}

                {section.kind === "checklist" ? (
                  <div className="project-checklist">
                    {section.items.length === 0 ? (
                      <p className="muted project-detail__empty">
                        No checklist items yet.
                      </p>
                    ) : (
                      <ul className="project-checklist__list">
                        {section.items.map((item) => (
                          <li
                            key={item.id}
                            className={`project-checklist__row${item.done ? " is-done" : ""}`}
                            data-testid="project-checklist-item"
                          >
                            <label className="project-checklist__label">
                              <input
                                type="checkbox"
                                checked={item.done}
                                disabled={busy}
                                onChange={() =>
                                  void replaceSection({
                                    ...section,
                                    items: section.items.map((entry) =>
                                      entry.id === item.id
                                        ? { ...entry, done: !entry.done }
                                        : entry,
                                    ),
                                  })
                                }
                              />
                              <span>{item.text}</span>
                            </label>
                            <div className="project-checklist__row-actions">
                              {onPromoteToTask ? (
                                <button
                                  type="button"
                                  className="project-checklist__promote"
                                  onClick={() => void onPromoteToTask(item.text)}
                                  disabled={busy}
                                  title="Add to project Kanban board"
                                  data-testid="project-checklist-promote"
                                >
                                  <ArrowRight size={12} aria-hidden /> Task
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="project-custom-section__icon-btn"
                                onClick={() =>
                                  void replaceSection({
                                    ...section,
                                    items: section.items.filter((e) => e.id !== item.id),
                                  })
                                }
                                disabled={busy}
                                aria-label={`Delete ${item.text}`}
                              >
                                <Trash2 size={12} aria-hidden />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      className="project-inline-add"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const text = (checkDrafts[section.id] ?? "").trim();
                        if (!text) return;
                        const item: ProjectChecklistItem = {
                          id: genId("chk"),
                          text,
                          done: false,
                        };
                        setCheckDrafts((prev) => ({ ...prev, [section.id]: "" }));
                        void replaceSection({
                          ...section,
                          items: [...section.items, item],
                        });
                      }}
                    >
                      <input
                        type="text"
                        value={checkDrafts[section.id] ?? ""}
                        onChange={(e) =>
                          setCheckDrafts((prev) => ({
                            ...prev,
                            [section.id]: e.target.value,
                          }))
                        }
                        placeholder="Add checklist item…"
                        aria-label={`Add item to ${section.title}`}
                        data-testid="project-checklist-input"
                      />
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={busy || !(checkDrafts[section.id] ?? "").trim()}
                        data-testid="project-checklist-add"
                      >
                        Add
                      </Button>
                    </form>
                  </div>
                ) : null}

                {section.kind === "links" ? (
                  <div className="project-links-sec">
                    {section.items.length === 0 ? (
                      <p className="muted project-detail__empty">No links saved yet.</p>
                    ) : (
                      <ul className="project-links-sec__list">
                        {section.items.map((item) => (
                          <li key={item.id} className="project-links-sec__row">
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="project-detail__repo-link"
                            >
                              {item.label}
                            </a>
                            <span className="muted project-links-sec__url">{item.url}</span>
                            <button
                              type="button"
                              className="project-custom-section__icon-btn"
                              onClick={() =>
                                void replaceSection({
                                  ...section,
                                  items: section.items.filter((e) => e.id !== item.id),
                                })
                              }
                              disabled={busy}
                              aria-label={`Remove link ${item.label}`}
                            >
                              <Trash2 size={12} aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      className="project-inline-add project-inline-add--links"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const draft = linkDrafts[section.id] ?? { label: "", url: "" };
                        const url = draft.url.trim();
                        let valid = false;
                        try {
                          const parsed = new URL(url);
                          valid = parsed.protocol === "http:" || parsed.protocol === "https:";
                        } catch {
                          valid = false;
                        }
                        if (!valid) {
                          setLinkDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              ...draft,
                              error: "Enter a full http:// or https:// URL.",
                            },
                          }));
                          return;
                        }
                        const item: ProjectLinkItem = {
                          id: genId("lnk"),
                          label: draft.label.trim() || url,
                          url,
                        };
                        setLinkDrafts((prev) => ({
                          ...prev,
                          [section.id]: { label: "", url: "" },
                        }));
                        void replaceSection({
                          ...section,
                          items: [...section.items, item],
                        });
                      }}
                    >
                      <input
                        type="text"
                        value={linkDrafts[section.id]?.label ?? ""}
                        onChange={(e) =>
                          setLinkDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              url: prev[section.id]?.url ?? "",
                              label: e.target.value,
                            },
                          }))
                        }
                        placeholder="Label (optional)"
                        aria-label="Link label"
                      />
                      <input
                        type="url"
                        value={linkDrafts[section.id]?.url ?? ""}
                        onChange={(e) =>
                          setLinkDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              label: prev[section.id]?.label ?? "",
                              url: e.target.value,
                            },
                          }))
                        }
                        placeholder="https://…"
                        aria-label="Link URL"
                      />
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={busy || !(linkDrafts[section.id]?.url ?? "").trim()}
                      >
                        Add link
                      </Button>
                    </form>
                    {linkDrafts[section.id]?.error ? (
                      <p className="form-error" role="alert">
                        {linkDrafts[section.id]?.error}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {section.kind === "milestones" ? (
                  <div className="project-milestones-sec">
                    {section.items.length === 0 ? (
                      <p className="muted project-detail__empty">
                        No milestones yet. Add one below or from Action → Roadmap.
                      </p>
                    ) : (
                      <ul className="project-checklist__list">
                        {section.items.map((item) => (
                          <li key={item.id} className="project-checklist__row">
                            <span className="project-milestones-sec__main">
                              <strong>{item.title}</strong>
                              <span className="muted">
                                {formatProjectDay(item.startDate)} – {formatProjectDay(item.endDate)}
                              </span>
                            </span>
                            <div className="project-checklist__row-actions">
                              <span
                                className={`projects-chip projects-chip--${
                                  item.status === "done"
                                    ? "done"
                                    : item.status === "active"
                                      ? "active"
                                      : "open"
                                }`}
                              >
                                {item.status}
                              </span>
                              <button
                                type="button"
                                className="project-custom-section__icon-btn"
                                onClick={() =>
                                  void replaceSection({
                                    ...section,
                                    items: section.items.filter((e) => e.id !== item.id),
                                  })
                                }
                                disabled={busy}
                                aria-label={`Remove milestone ${item.title}`}
                              >
                                <Trash2 size={12} aria-hidden />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      className="project-inline-add project-inline-add--milestones"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const today = todayLocalIso();
                        const draft = msDrafts[section.id] ?? {
                          title: "",
                          startDate: today,
                          endDate: today,
                          status: "planned" as ProjectMilestoneStatus,
                        };
                        if (!draft.title.trim()) return;
                        if (draft.endDate < draft.startDate) {
                          setMsDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              ...draft,
                              error: "End date must be on or after start date.",
                            },
                          }));
                          return;
                        }
                        setMsDrafts((prev) => ({
                          ...prev,
                          [section.id]: {
                            title: "",
                            startDate: draft.startDate,
                            endDate: draft.endDate,
                            status: "planned",
                          },
                        }));
                        void replaceSection({
                          ...section,
                          items: [
                            ...section.items,
                            {
                              id: genId("ms"),
                              title: draft.title.trim(),
                              startDate: draft.startDate,
                              endDate: draft.endDate,
                              status: draft.status,
                            },
                          ],
                        });
                      }}
                    >
                      <input
                        type="text"
                        value={msDrafts[section.id]?.title ?? ""}
                        onChange={(e) => {
                          const today = todayLocalIso();
                          setMsDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              startDate: prev[section.id]?.startDate ?? today,
                              endDate: prev[section.id]?.endDate ?? today,
                              status: prev[section.id]?.status ?? "planned",
                              title: e.target.value,
                            },
                          }));
                        }}
                        placeholder="Milestone title…"
                        aria-label="Milestone title"
                      />
                      <input
                        type="date"
                        value={msDrafts[section.id]?.startDate ?? todayLocalIso()}
                        onChange={(e) => {
                          const today = todayLocalIso();
                          setMsDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              title: prev[section.id]?.title ?? "",
                              endDate: prev[section.id]?.endDate ?? today,
                              status: prev[section.id]?.status ?? "planned",
                              startDate: e.target.value,
                            },
                          }));
                        }}
                        aria-label="Milestone start"
                      />
                      <input
                        type="date"
                        value={msDrafts[section.id]?.endDate ?? todayLocalIso()}
                        onChange={(e) => {
                          const today = todayLocalIso();
                          setMsDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              title: prev[section.id]?.title ?? "",
                              startDate: prev[section.id]?.startDate ?? today,
                              status: prev[section.id]?.status ?? "planned",
                              endDate: e.target.value,
                            },
                          }));
                        }}
                        aria-label="Milestone end"
                      />
                      <select
                        value={msDrafts[section.id]?.status ?? "planned"}
                        onChange={(e) => {
                          const today = todayLocalIso();
                          setMsDrafts((prev) => ({
                            ...prev,
                            [section.id]: {
                              title: prev[section.id]?.title ?? "",
                              startDate: prev[section.id]?.startDate ?? today,
                              endDate: prev[section.id]?.endDate ?? today,
                              status: e.target.value as ProjectMilestoneStatus,
                            },
                          }));
                        }}
                        aria-label="Milestone status"
                      >
                        {PROJECT_MILESTONE_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={busy || !(msDrafts[section.id]?.title ?? "").trim()}
                      >
                        Add
                      </Button>
                    </form>
                    {msDrafts[section.id]?.error ? (
                      <p className="form-error" role="alert">
                        {msDrafts[section.id]?.error}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
