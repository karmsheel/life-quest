import "@/styles/data.css";
import { useEffect, useMemo, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import type { PageBlock, PageListEntry } from "@lifequest/vault-core";
import {
  findBaseArea,
  liveAreas,
  unlockedAreas,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { useLiveData } from "@/state/LiveDataProvider";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataDialog } from "@/components/data/DataDialog";
import {
  DatabaseGlyph,
  DatabaseGlyphPicker,
  resolveDatabaseGlyphId,
} from "@/components/data/DatabaseGlyph";
import {
  pageKey,
  readPagesPagePrefs,
  withRecentPage,
  writePagesPagePrefs,
  type PagesPagePrefs,
  type PagesViewMode,
} from "@/state/pages-page-prefs";

/**
 * `/pages` — the vault's catalog of area canvases and live HTML artifacts.
 *
 * Mirrors `/data` (`DataPage.tsx`) as a full-width card board:
 *  - permanent right rail removed; `+ New page` opens a `DataDialog` modal,
 *  - pages grouped by area in collapsible sections with responsive card grids,
 *  - every card carries a pixel glyph (customizable and stored on `PageRecord.icon`),
 *    block-composition chips, pin toggle, hover delete (`ConfirmDialog`), block
 *    count, and short updated date,
 *  - `PINNED` / `RECENT` strip surfaces daily-driver pages at the top.
 */

type SortKey = "recent" | "az" | "blocks";
type StarterTemplate = "blank" | "brief" | "artifact";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function shortDate(iso: string): string {
  const day = iso.slice(8, 10);
  const month = Number(iso.slice(5, 7));
  if (!day || !Number.isInteger(month) || month < 1 || month > 12) return iso.slice(0, 10);
  return `${MONTHS[month - 1]} ${day}`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

const BLOCK_CHIP_LABELS: Record<string, string> = {
  markdown: "Notes",
  "bound-table": "Table",
  metric: "Metric",
  "date-range": "Date range",
  chart: "Chart",
  "goal-progress": "Goals",
  deadline: "Deadlines",
  "budget-vs-actual": "Budget",
  "net-worth": "Net worth",
  "scenario-compare": "Scenarios",
  script: "SQL",
  "view-ref": "View",
  html: "HTML",
};

function pageBadge(entry: PageListEntry): string | null {
  if (entry.page.blocks.some((b) => b.kind === "html")) return "Artifact";
  if (entry.page.id.startsWith("finance-")) return "Kit";
  return null;
}

function blockChips(blocks: PageBlock[]): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const b of blocks) {
    const label = BLOCK_CHIP_LABELS[b.kind] ?? b.kind;
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
    if (labels.length === 3) break;
  }
  return labels;
}

function starterBlocks(template: StarterTemplate, title: string): PageBlock[] {
  const id = (suffix: string) => `blk-${Date.now()}-${suffix}`;
  if (template === "brief") {
    return [
      {
        id: id("md"),
        kind: "markdown",
        markdown: `## ${title.trim() || "Overview"}\n\nCapture notes, key figures, and next moves here.`,
      },
      { id: id("goals"), kind: "goal-progress" },
    ];
  }
  if (template === "artifact") {
    const heading = title.trim() || "Live artifact";
    return [
      {
        id: id("html"),
        kind: "html",
        title: heading,
        height: 260,
        html: `<div style="display:grid;gap:12px;">
  <div style="display:flex;justify-content:space-between;align-items:baseline;">
    <h2 style="margin:0;font-size:1rem;">${heading.replace(/</g, "&lt;")}</h2>
    <span style="font-size:0.75rem;color:var(--muted-foreground);">Live HTML artifact</span>
  </div>
  <p style="margin:0;color:var(--muted-foreground);font-size:0.875rem;">
    Edit this block or ask the companion to build an interactive report, calculator, or chart using your area's live SQLite data.
  </p>
</div>`,
      },
    ];
  }
  return [];
}

export default function PagesPage() {
  const { snapshot } = useVault();
  const lens = useDomainLens();
  const live = useLiveData();
  const vaultId = snapshot?.lifequest.id ?? null;

  const [entries, setEntries] = useState<PageListEntry[]>([]);
  const [prefs, setPrefs] = useState<PagesPagePrefs>(() => readPagesPagePrefs(vaultId));
  const [query, setQuery] = useState("");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [newOpen, setNewOpen] = useState(false);
  /** The area `+ New in <Area>` pre-targeted, or null for the active lens. */
  const [newArea, setNewArea] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string>("");
  const [template, setTemplate] = useState<StarterTemplate>("blank");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [glyphPickerFor, setGlyphPickerFor] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PageListEntry | null>(null);

  const domainSlug = lens.kind === "domain" ? lens.slug : null;
  const baseArea = findBaseArea(snapshot?.domains ?? []);
  const showDomainSelect = lens.kind !== "domain" && !baseArea;
  const liveDomains = liveAreas(snapshot?.domains ?? []);
  const pickAreas = unlockedAreas(snapshot?.domains ?? []);

  useEffect(() => {
    setPrefs(readPagesPagePrefs(vaultId));
    setQuery("");
    setAreaFilter("all");
    setGlyphPickerFor(null);
  }, [vaultId]);

  const updatePrefs = useCallback(
    (next: PagesPagePrefs) => {
      setPrefs(next);
      writePagesPagePrefs(vaultId, next);
    },
    [vaultId],
  );

  const load = useCallback(async () => {
    const res = await api().pageList(domainSlug);
    if (res.ok) {
      setEntries(res.value as PageListEntry[]);
    } else {
      setError(res.error);
    }
  }, [domainSlug, live]);

  useEffect(() => {
    void load();
  }, [load]);

  const areaName = useCallback(
    (slug: string) => liveDomains.find((d) => d.slug === slug)?.meta.name ?? slug,
    [liveDomains],
  );

  const areasWithPages = useMemo(() => {
    const slugs = new Set(entries.map((entry) => entry.domainSlug));
    return liveDomains.filter((domain) => slugs.has(domain.slug));
  }, [entries, liveDomains]);

  const scoped = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (trimmed) {
        const haystack = `${entry.page.title} ${areaName(entry.domainSlug)}`.toLowerCase();
        if (!haystack.includes(trimmed)) return false;
      }
      if (lens.kind !== "domain" && areaFilter !== "all" && entry.domainSlug !== areaFilter) {
        return false;
      }
      return true;
    });
  }, [entries, query, areaFilter, areaName, lens.kind]);

  const sorted = useMemo(() => {
    const copy = [...scoped];
    copy.sort((a, b) => {
      if (sort === "az") return a.page.title.localeCompare(b.page.title);
      if (sort === "blocks") {
        return (
          b.page.blocks.length - a.page.blocks.length ||
          a.page.title.localeCompare(b.page.title)
        );
      }
      return (
        b.page.updatedAt.localeCompare(a.page.updatedAt) ||
        a.page.title.localeCompare(b.page.title)
      );
    });
    return copy;
  }, [scoped, sort]);

  const byKey = useMemo(() => {
    const map = new Map<string, PageListEntry>();
    for (const entry of entries) {
      map.set(pageKey(entry.domainSlug, entry.page.id), entry);
    }
    return map;
  }, [entries]);

  const grouped = lens.kind !== "domain" && areaFilter === "all";

  const sections = useMemo(() => {
    if (!grouped) return [];
    return liveDomains
      .map((domain) => ({
        slug: domain.slug,
        name: domain.meta.name,
        entries: sorted.filter((entry) => entry.domainSlug === domain.slug),
      }))
      .filter((section) => section.entries.length > 0);
  }, [grouped, liveDomains, sorted]);

  const pinnedEntries = useMemo(
    () =>
      prefs.pinned
        .map((key) => byKey.get(key))
        .filter((entry): entry is PageListEntry => Boolean(entry))
        .slice(0, 4),
    [prefs.pinned, byKey],
  );
  const recentEntries = useMemo(
    () =>
      prefs.recent
        .map((key) => byKey.get(key))
        .filter((entry): entry is PageListEntry => Boolean(entry))
        .slice(0, 4),
    [prefs.recent, byKey],
  );
  const strip =
    pinnedEntries.length > 0
      ? { title: "PINNED", entries: pinnedEntries }
      : recentEntries.length > 0
        ? { title: "RECENT", entries: recentEntries }
        : null;

  function openNewPage(area: string | null) {
    setError(null);
    setNewArea(area);
    setName("");
    setSelectedDomain(area ?? "");
    setTemplate("blank");
    setNewOpen(true);
  }

  const needsAreaChoice = showDomainSelect || newArea !== null;
  const areaValue = newArea ?? (showDomainSelect ? selectedDomain : "");
  const targetDomain = needsAreaChoice ? areaValue : (domainSlug ?? baseArea?.slug);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsAreaChoice && !areaValue) {
      setError("Select an area to create a page in.");
      return;
    }
    const target = targetDomain;
    if (!target) {
      setError("No area available.");
      return;
    }
    setBusy(true);
    try {
      const blocks = starterBlocks(template, name);
      const res = await api().pageCreate(target, {
        title: name,
        ...(blocks.length > 0 ? { blocks } : {}),
      });
      if (!res.ok) {
        setError(res.error);
      } else {
        setName("");
        setNewOpen(false);
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    } finally {
      setBusy(false);
    }
  }

  function rememberOpened(entry: PageListEntry) {
    updatePrefs({
      ...prefs,
      recent: withRecentPage(prefs.recent, pageKey(entry.domainSlug, entry.page.id)),
    });
  }

  function togglePin(entry: PageListEntry) {
    const key = pageKey(entry.domainSlug, entry.page.id);
    const pinned = prefs.pinned.includes(key)
      ? prefs.pinned.filter((item) => item !== key)
      : [...prefs.pinned, key];
    updatePrefs({ ...prefs, pinned });
  }

  function toggleSection(slug: string) {
    const collapsed = prefs.collapsed.includes(slug)
      ? prefs.collapsed.filter((item) => item !== slug)
      : [...prefs.collapsed, slug];
    updatePrefs({ ...prefs, collapsed });
  }

  function setViewMode(mode: PagesViewMode) {
    updatePrefs({ ...prefs, viewMode: mode });
  }

  async function pickGlyph(entry: PageListEntry, icon: string | null) {
    setGlyphPickerFor(null);
    setError(null);
    const res = await api().pageUpdate(entry.domainSlug, entry.page.id, { icon });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.value.applied) {
      const updated = res.value.page;
      setEntries((current) =>
        current.map((item) =>
          item.domainSlug === entry.domainSlug && item.page.id === entry.page.id
            ? { ...item, page: updated }
            : item,
        ),
      );
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setError(null);
    const res = await api().pageDelete(target.domainSlug, target.page.id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const key = pageKey(target.domainSlug, target.page.id);
    updatePrefs({
      ...prefs,
      pinned: prefs.pinned.filter((k) => k !== key),
      recent: prefs.recent.filter((k) => k !== key),
    });
    await load();
  }

  if (!snapshot) {
    return <p className="muted">No vault open.</p>;
  }

  const subtitle =
    lens.kind === "domain"
      ? `${plural(entries.length, "page", "pages")} in ${areaName(lens.slug)}`
      : `${plural(entries.length, "page", "pages")} across ${plural(areasWithPages.length, "area", "areas")}`;

  const emptyText = query.trim()
    ? `No pages match “${query.trim()}”.`
    : "No pages yet.";

  const collapsedSet = new Set(prefs.collapsed);
  const pinnedSet = new Set(prefs.pinned);

  function renderCard(entry: PageListEntry): React.ReactElement {
    const key = pageKey(entry.domainSlug, entry.page.id);
    const pinned = pinnedSet.has(key);
    const badge = pageBadge(entry);
    const chips = blockChips(entry.page.blocks);
    const resolved = resolveDatabaseGlyphId(
      entry.page.title,
      entry.page.id,
      entry.page.icon ?? (badge === "Artifact" ? "chip" : undefined),
    );
    return (
      <article
        key={key}
        className={prefs.viewMode === "list" ? "page-card page-card--row" : "page-card"}
        data-page-key={key}
        data-page-id={entry.page.id}
        data-area-slug={entry.domainSlug}
        data-pinned={pinned ? "true" : undefined}
        data-glyph={resolved}
      >
        <div className="page-card__top">
          <button
            type="button"
            className="page-card__glyph"
            data-glyph-trigger
            aria-label={`Change glyph for ${entry.page.title}`}
            aria-haspopup="true"
            aria-expanded={glyphPickerFor === key}
            onClick={() =>
              setGlyphPickerFor((current) => (current === key ? null : key))
            }
          >
            <DatabaseGlyph
              icon={entry.page.icon ?? (badge === "Artifact" ? "chip" : null)}
              name={entry.page.title}
              databaseId={entry.page.id}
              size={20}
            />
          </button>
          <Link
            className="page-card__open"
            to={`/pages/${entry.domainSlug}/${entry.page.id}`}
            onClick={() => rememberOpened(entry)}
          >
            <span className="page-card__name">{entry.page.title}</span>
          </Link>
          <div className="page-card__marks">
            <button
              type="button"
              className="page-card__pin"
              aria-pressed={pinned}
              aria-label={`${pinned ? "Unpin" : "Pin"} ${entry.page.title}`}
              onClick={() => togglePin(entry)}
            >
              <svg viewBox="0 0 16 16" width={13} height={13} aria-hidden="true">
                <path
                  d="M9.6 1.8 14.2 6.4l-2 .4-2.4 2.4.3 3.1-1.4 1.4-2.2-2.2-3.4 3.4-.9-.9 3.4-3.4-2.2-2.2L4.8 6l3.1.3L10.3 4l.4-2z"
                  fill="currentColor"
                />
              </svg>
            </button>
            <button
              type="button"
              className="page-card__delete"
              aria-label={`Delete ${entry.page.title}`}
              title="Delete page"
              onClick={() => setDeleteTarget(entry)}
            >
              <svg viewBox="0 0 16 16" width={12} height={12} aria-hidden="true">
                <path
                  d="M4 4l8 8M12 4l-8 8"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            {badge ? (
              <span className="page-card__badge" data-badge={badge}>
                {badge}
              </span>
            ) : null}
          </div>
          {glyphPickerFor === key ? (
            <DatabaseGlyphPicker
              icon={entry.page.icon ?? null}
              resolved={resolved}
              onPick={(icon) => void pickGlyph(entry, icon)}
              onClose={() => setGlyphPickerFor(null)}
            />
          ) : null}
        </div>
        {chips.length > 0 && prefs.viewMode === "cards" ? (
          <div className="page-card__kinds" aria-label="Block types">
            {chips.map((label) => (
              <span key={label} className="page-card__kind">
                {label}
              </span>
            ))}
          </div>
        ) : null}
        <p className="page-card__foot">
          <span className="page-card__count">
            {plural(entry.page.blocks.length, "block", "blocks")}
          </span>
          <time className="page-card__date" dateTime={entry.page.updatedAt}>
            {shortDate(entry.page.updatedAt)}
          </time>
        </p>
      </article>
    );
  }

  return (
    <div className="page-content pages-studio" data-view-mode={prefs.viewMode}>
      <header className="pages-studio__header">
        <div className="pages-studio__headline">
          <WingEyebrow page="Pages" />
          <h1 className="pages-studio__title">Pages</h1>
          <p className="pages-studio__lead">{subtitle}</p>
        </div>
        <div className="pages-studio__actions">
          <Button variant="primary" onClick={() => openNewPage(null)}>
            + New page
          </Button>
        </div>
      </header>

      {error && !newOpen ? (
        <p className="pages-studio__banner pages-studio__banner--error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="pages-toolbar">
        <div className="pages-toolbar__search pages-studio__filter">
          <input
            type="search"
            className="input-field"
            placeholder={`Filter ${entries.length} pages…`}
            aria-label="Filter pages"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {lens.kind !== "domain" && areasWithPages.length > 1 ? (
          <div className="pages-chips" role="group" aria-label="Filter by area">
            <button
              type="button"
              className="pages-chip"
              data-area-chip="all"
              aria-pressed={areaFilter === "all"}
              onClick={() => setAreaFilter("all")}
            >
              All <span className="pages-chip__count">{entries.length}</span>
            </button>
            {areasWithPages.map((domain) => (
              <button
                key={domain.slug}
                type="button"
                className="pages-chip"
                data-area-chip={domain.slug}
                aria-pressed={areaFilter === domain.slug}
                onClick={() => setAreaFilter(domain.slug)}
              >
                {domain.meta.name}{" "}
                <span className="pages-chip__count">
                  {entries.filter((entry) => entry.domainSlug === domain.slug).length}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <label className="pages-toolbar__sort">
          <span className="pages-toolbar__label">Sort</span>
          <select
            className="input-field"
            value={sort}
            aria-label="Sort pages"
            onChange={(event) => setSort(event.target.value as SortKey)}
          >
            <option value="recent">Recently updated</option>
            <option value="az">A–Z</option>
            <option value="blocks">Most blocks</option>
          </select>
        </label>
        <div className="pages-toggle" role="group" aria-label="View mode">
          <button
            type="button"
            className="pages-toggle__key"
            data-view="cards"
            aria-pressed={prefs.viewMode === "cards"}
            onClick={() => setViewMode("cards")}
          >
            Cards
          </button>
          <button
            type="button"
            className="pages-toggle__key"
            data-view="list"
            aria-pressed={prefs.viewMode === "list"}
            onClick={() => setViewMode("list")}
          >
            List
          </button>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="pages-studio__empty-state">
          <p className="pages-studio__empty-title">{emptyText}</p>
          <p className="pages-studio__empty-hint">
            Create a live canvas or ask the companion to build an HTML artifact for an area.
          </p>
          <Button variant="outline" onClick={() => openNewPage(null)}>
            + Create first page
          </Button>
        </div>
      ) : (
        <>
          {strip && !query.trim() ? (
            <section className="pages-strip" data-testid="pages-strip">
              <h2 className="pages-strip__title">{strip.title}</h2>
              <div className="pages-strip__grid">{strip.entries.map(renderCard)}</div>
            </section>
          ) : null}

          {sorted.length === 0 ? (
            <p className="pages-studio__empty">{emptyText}</p>
          ) : grouped ? (
            sections.map((section) => {
              const collapsed = collapsedSet.has(section.slug);
              return (
                <section
                  key={section.slug}
                  className="pages-area"
                  data-area-slug={section.slug}
                  data-collapsed={collapsed ? "true" : undefined}
                >
                  <div className="pages-area__head">
                    <button
                      type="button"
                      className="pages-area__toggle"
                      aria-expanded={!collapsed}
                      onClick={() => toggleSection(section.slug)}
                    >
                      <svg
                        className="pages-area__chevron"
                        viewBox="0 0 16 16"
                        width={12}
                        height={12}
                        aria-hidden="true"
                      >
                        <path
                          d={collapsed ? "M6 3.5 10.5 8 6 12.5" : "M3.5 6 8 10.5 12.5 6"}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className="pages-area__name">{section.name}</span>
                    </button>
                    <span className="pages-area__count">{section.entries.length}</span>
                    <button
                      type="button"
                      className="pages-area__new"
                      data-new-in={section.slug}
                      onClick={() => openNewPage(section.slug)}
                    >
                      + New in {section.name}
                    </button>
                  </div>
                  {collapsed ? null : (
                    <div className="pages-grid">{section.entries.map(renderCard)}</div>
                  )}
                </section>
              );
            })
          ) : (
            <div className="pages-grid">{sorted.map(renderCard)}</div>
          )}
        </>
      )}

      <DataDialog
        open={newOpen}
        title="New page"
        hint="Create a canvas of live blocks or a sandboxed HTML artifact."
        onClose={() => setNewOpen(false)}
      >
        <form onSubmit={onCreate} className="pages-studio__form">
          {error ? (
            <p className="pages-studio__banner pages-studio__banner--error" role="alert">
              {error}
            </p>
          ) : null}
          <label className="pages-field">
            <span className="pages-field__label">Title</span>
            <input
              type="text"
              data-dialog-initial
              placeholder="New page title"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
              className="input-field"
            />
          </label>
          {needsAreaChoice ? (
            <label className="pages-field">
              <span className="pages-field__label">Area</span>
              <select
                value={areaValue}
                onChange={(e) => {
                  setNewArea(e.target.value || null);
                  setSelectedDomain(e.target.value);
                }}
                className="input-field"
              >
                <option value="">Select area…</option>
                {pickAreas.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.meta.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="pages-field">
            <span className="pages-field__label">Starter</span>
            <div className="pages-template-row" role="radiogroup" aria-label="Page starter">
              {(
                [
                  { id: "blank", label: "Blank canvas" },
                  { id: "brief", label: "Notes + goals" },
                  { id: "artifact", label: "HTML artifact" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={template === opt.id}
                  className="pages-template-chip"
                  onClick={() => setTemplate(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <Button
            type="submit"
            variant="primary"
            className="pages-studio__submit"
            disabled={busy || !name.trim()}
          >
            Create page
          </Button>
        </form>
      </DataDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget ? `Delete “${deleteTarget.page.title}”?` : "Delete page?"}
        message="This removes the page and its blocks, and strips any pins pointing to it from your Dashboards. Databases and rows it reads are untouched."
        confirmLabel="Delete page"
        destructive
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
