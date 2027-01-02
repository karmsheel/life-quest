import "@/styles/data.css";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import type {
  DatabaseListEntry,
  IngestFileResult,
  IngestSourceKind,
} from "@lifequest/vault-core";
import {
  findBaseArea,
  isAreaLive,
  liveAreas,
  unlockedAreas,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { useLiveData } from "@/state/LiveDataProvider";
import { useDomainLens } from "@/components/shell/useActiveDomain";
import { WingEyebrow } from "@/components/shell/WingEyebrow";
import { Button } from "@/components/ui/Button";
import { FxRatePanel } from "@/components/data/FxRatePanel";
import {
  DatabaseGlyph,
  DatabaseGlyphPicker,
  resolveDatabaseGlyphId,
} from "@/components/data/DatabaseGlyph";
import { DataDialog } from "@/components/data/DataDialog";
import {
  databaseKey,
  readDataPagePrefs,
  withRecent,
  writeDataPagePrefs,
  type DataPagePrefs,
  type DataViewMode,
} from "@/state/data-page-prefs";

/**
 * `/data` — the vault's catalog of area books.
 *
 * WHY THIS IS A CARD BOARD
 *
 * The page used to be one vertical list inside a panel with a permanent right
 * rail holding `New database`, `Import`, `Capture` and `Exchange rate`. At fifty
 * databases that spent ~75% of every row on nothing, repeated the same area badge
 * on every row instead of grouping by area, and gave a third of the sheet to
 * controls used once a week. So:
 *
 *  - the rail is gone; its three acts are header buttons opening the dialogs in
 *    `components/data/DataDialog.tsx`,
 *  - databases are grouped by area in collapsible sections, as a responsive card
 *    grid that reclaims the full sheet (`page-measure.ts` already calls `/data` a
 *    board),
 *  - every card carries a pixel glyph auto-matched from its name (overridable,
 *    stored on `DatabaseMeta.icon`), its `rows · cols` shape, and its pin,
 *  - and the strip above the sections remembers the four databases the operator
 *    actually uses, so a daily driver is one press away in a catalog of fifty.
 *
 * Reading preferences (view mode, pins, recent, folded sections) are app state
 * keyed by vault — see `state/data-page-prefs.ts`.
 */

type SortKey = "recent" | "az" | "rows";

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

/** `2026-11-04T…` → `Nov 04`. Built by hand so a rig sees one string everywhere. */
function shortDate(iso: string): string {
  const day = iso.slice(8, 10);
  const month = Number(iso.slice(5, 7));
  if (!day || !Number.isInteger(month) || month < 1 || month > 12) return iso.slice(0, 10);
  return `${MONTHS[month - 1]} ${day}`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** How a database is fed: the badge a card wears when it is not local. */
function sourceBadge(entry: DatabaseListEntry): string | null {
  if (
    entry.database.id.startsWith("finance:") ||
    entry.database.id.startsWith("mentors:") ||
    entry.database.id.startsWith("career:")
  ) {
    return "Kit";
  }
  if (entry.database.sotMode === "linked-canonical") return "Linked";
  if (entry.database.sotMode === "local-canonical-mirror") return "Mirror";
  return null;
}

export default function DataPage() {
  const { snapshot } = useVault();
  const lens = useDomainLens();
  /*
   * The vault's live revision. A database can be merged or deleted by
   * approving a Decision, and the Decisions sheet is painted OVER this page
   * rather than replacing it (AppRoutes keeps this route mounted while
   * `/decisions` is in the address bar), so without this the catalog would keep
   * drawing the duplicates the operator just collapsed.
   */
  const live = useLiveData();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const vaultId = snapshot?.lifequest.id ?? null;

  const [entries, setEntries] = useState<DatabaseListEntry[]>([]);
  const [prefs, setPrefs] = useState<DataPagePrefs>(() => readDataPagePrefs(vaultId));
  const [query, setQuery] = useState("");
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [dialog, setDialog] = useState<"new" | "import" | "settings" | null>(null);
  /** The area `+ New in <Area>` pre-targeted, or null for "the lens's own area". */
  const [newArea, setNewArea] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ingestStatus, setIngestStatus] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [selectedDbKey, setSelectedDbKey] = useState<string>("");
  const [installedKits, setInstalledKits] = useState<string[] | null>(null);
  const [lifeInstalledKits, setLifeInstalledKits] = useState<string[] | null>(null);
  const [defaultCaptureAccount, setDefaultCaptureAccount] = useState<string | null>(null);
  const [transactionalAccounts, setTransactionalAccounts] = useState<Array<{ id: string; name: string }>>([]);
  /** The card whose glyph picker is open, by `${domainSlug}:${databaseId}`. */
  const [glyphPickerFor, setGlyphPickerFor] = useState<string | null>(null);
  const [pendingMap, setPendingMap] = useState<{
    fingerprint: string;
    sourceKind: IngestSourceKind;
    sourceColumns: string[];
    mappingId: string;
    columnIds: Record<string, string>;
  } | null>(null);

  const domainSlug = lens.kind === "domain" ? lens.slug : null;
  /** The vault's own container: new records on Life land here, no selector. */
  const baseArea = findBaseArea(snapshot?.domains ?? []);
  /**
   * Life creates into the base area when the vault has one. A legacy vault has
   * no base area, so it keeps the selector it always had. A domain lens already
   * names its target and shows no selector either way.
   */
  const showDomainSelect = lens.kind !== "domain" && !baseArea;
  /** Everything the operator can see, base included (its name is "Life"). */
  const liveDomains = liveAreas(snapshot?.domains ?? []);
  /** What a new database can be assigned to: unlocked areas, never the base. */
  const pickAreas = unlockedAreas(snapshot?.domains ?? []);
  const financialLive = liveDomains.some((d) => d.slug === "financial");
  const showFinanceInstall =
    financialLive &&
    installedKits !== null &&
    !installedKits.includes("finance") &&
    (lens.kind !== "domain" || lens.slug === "financial");
  const mentorsInstalled = lifeInstalledKits?.includes("mentors") ?? false;
  const showMentorsInstall =
    Boolean(baseArea) &&
    lifeInstalledKits !== null &&
    !mentorsInstalled;

  // One read of the operator's own preferences per vault: a second vault's pins
  // must never land on these cards.
  useEffect(() => {
    setPrefs(readDataPagePrefs(vaultId));
    setQuery("");
    setAreaFilter("all");
    setGlyphPickerFor(null);
  }, [vaultId]);

  /** Every preference change is remembered at once; there is no Save button. */
  const updatePrefs = useCallback(
    (next: DataPagePrefs) => {
      setPrefs(next);
      writeDataPagePrefs(vaultId, next);
    },
    [vaultId],
  );

  const load = useCallback(async () => {
    const res = await api().dbList(domainSlug);
    if (res.ok) {
      setEntries(res.value as DatabaseListEntry[]);
    } else {
      setError(res.error);
    }
    const kitRes = await api().kitList("financial");
    setInstalledKits(kitRes.ok ? (kitRes.value as string[]) : []);
    const lifeKitRes = await api().kitList("life");
    setLifeInstalledKits(lifeKitRes.ok ? (lifeKitRes.value as string[]) : []);

    // Load financial capture settings if the Finance area is live and the kit is installed
    const finLive = (snapshot?.domains ?? []).some(
      (d) => d.slug === "financial" && isAreaLive(d),
    );
    const kitInstalled = kitRes.ok && (kitRes.value as string[]).includes("finance");
    if (finLive && kitInstalled) {
      const settingsRes = await api().kitFinanceSettings();
      if (settingsRes.ok && settingsRes.value) {
        const settings = settingsRes.value as {
          defaultCaptureAccountId?: string | null;
          homeCurrency?: string;
        };
        setDefaultCaptureAccount(settings.defaultCaptureAccountId ?? null);
      }
      // Load accounts
      const accountsRes = await api().dbListRows("financial", "finance:accounts");
      if (accountsRes.ok && Array.isArray(accountsRes.value)) {
        const accounts = accountsRes.value as Array<{ id: string; cells: Record<string, unknown> }>;
        const transactional = accounts.filter((a) => {
          const type = a.cells.type as string;
          return ["checking", "credit", "cash", "other"].includes(type);
        });
        setTransactionalAccounts(transactional.map((a) => ({ id: a.id, name: a.cells.name as string })));
      }
    }
  }, [domainSlug, snapshot?.domains, live]);

  useEffect(() => {
    void load();
  }, [load]);

  const areaName = useCallback(
    (slug: string) =>
      liveDomains.find((d) => d.slug === slug)?.meta.name ?? slug,
    [liveDomains],
  );

  /** How many areas hold at least one database in the current lens. */
  const areasWithDatabases = useMemo(() => {
    const slugs = new Set(entries.map((entry) => entry.domainSlug));
    return liveDomains.filter((domain) => slugs.has(domain.slug));
  }, [entries, liveDomains]);

  const scoped = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (trimmed) {
        const haystack =
          `${entry.database.name} ${areaName(entry.domainSlug)}`.toLowerCase();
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
      if (sort === "az") return a.database.name.localeCompare(b.database.name);
      if (sort === "rows") {
        return (
          (b.rowCount ?? 0) - (a.rowCount ?? 0) ||
          a.database.name.localeCompare(b.database.name)
        );
      }
      return (
        b.database.updatedAt.localeCompare(a.database.updatedAt) ||
        a.database.name.localeCompare(b.database.name)
      );
    });
    return copy;
  }, [scoped, sort]);

  const byKey = useMemo(() => {
    const map = new Map<string, DatabaseListEntry>();
    for (const entry of entries) {
      map.set(databaseKey(entry.domainSlug, entry.database.id), entry);
    }
    return map;
  }, [entries]);

  /**
   * Folded per area: one key per area section. Only the LIVED lens groups, so a
   * single area's own lens never hides its cards behind a header it does not draw.
   */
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

  // ── the pinned / recent strip ───────────────────────────────────────────────
  const pinnedEntries = useMemo(
    () =>
      prefs.pinned
        .map((key) => byKey.get(key))
        .filter((entry): entry is DatabaseListEntry => Boolean(entry))
        .slice(0, 4),
    [prefs.pinned, byKey],
  );
  const recentEntries = useMemo(
    () =>
      prefs.recent
        .map((key) => byKey.get(key))
        .filter((entry): entry is DatabaseListEntry => Boolean(entry))
        .slice(0, 4),
    [prefs.recent, byKey],
  );
  const strip = pinnedEntries.length > 0
    ? { title: "PINNED", entries: pinnedEntries }
    : recentEntries.length > 0
      ? { title: "RECENT", entries: recentEntries }
      : null;

  // ── writes ─────────────────────────────────────────────────────────────────
  function openNewDatabase(area: string | null) {
    setError(null);
    setNewArea(area);
    setName("");
    setSelectedDomain(area ?? "");
    setDialog("new");
  }

  /**
   * The area the new-database dialog will write into. On an area lens it is the
   * lens; on Life it is the base area unless a section's `+ New in <Area>` named
   * one. A legacy vault with no base area still asks.
   */
  const needsAreaChoice = showDomainSelect || newArea !== null;
  const areaValue = newArea ?? (showDomainSelect ? selectedDomain : "");
  const targetDomain = needsAreaChoice
    ? areaValue
    : (domainSlug ?? baseArea?.slug);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsAreaChoice && !areaValue) {
      setError("Select an area to create a database in.");
      return;
    }
    const target = targetDomain;
    if (!target) {
      setError("No area available.");
      return;
    }
    setBusy(true);
    try {
      const res = await api().dbCreate(target, { name });
      if (!res.ok) {
        setError(res.error);
      } else {
        setName("");
        setDialog(null);
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    } finally {
      setBusy(false);
    }
  }

  /** The database the import dialog is pointed at, from its `${slug}:${id}` key. */
  const importEntry = selectedDbKey ? byKey.get(selectedDbKey) : undefined;

  async function onIngestFile(file: File) {
    setError(null);
    setIngestStatus(null);
    if (!importEntry) {
      setError("Select a database to ingest into.");
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const res = await api().ingestFile(importEntry.domainSlug, {
      databaseId: importEntry.database.id,
      bytes,
      mime: file.type || (file.name.endsWith(".pdf") ? "application/pdf" : "text/csv"),
      name: file.name,
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const value = res.value as IngestFileResult;
    if (value.kind === "needs-mapping") {
      const db = importEntry.database;
      const columnIds: Record<string, string> = {};
      for (const src of value.sourceColumns) {
        const match = db.columns.find(
          (c) => c.name.toLowerCase() === src.trim().toLowerCase(),
        );
        columnIds[src] = match?.id ?? "";
      }
      const mappingId =
        value.decision.target.type === "mapping"
          ? value.decision.target.mappingId
          : "";
      setPendingMap({
        fingerprint: value.fingerprint,
        sourceKind: value.sourceKind,
        sourceColumns: value.sourceColumns,
        mappingId,
        columnIds,
      });
      setIngestStatus(
        "Map source columns, then submit. The mapping is a Decision; rows are not posted yet.",
      );
    } else if (value.kind === "staged") {
      setPendingMap(null);
      setIngestStatus(`Staged ${value.rows.length} rows.`);
      navigate(`/data/${importEntry.domainSlug}/${importEntry.database.id}`);
    }
  }

  async function onProposeMapping(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!pendingMap || !importEntry) {
      setError("Select a database to propose a mapping.");
      return;
    }
    const res = await api().ingestProposeMapping(importEntry.domainSlug, {
      mappingId: pendingMap.mappingId || undefined,
      databaseId: importEntry.database.id,
      fingerprint: pendingMap.fingerprint,
      sourceKind: pendingMap.sourceKind,
      columns: pendingMap.sourceColumns.map((source) => ({
        source,
        columnId: pendingMap.columnIds[source] ?? "",
      })),
    });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPendingMap(null);
    setIngestStatus(
      "Mapping proposed as a Decision. Approve it, then drop the file again to stage rows.",
    );
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) void onIngestFile(file);
  }

  /**
   * The card's link navigates; this only remembers that it was opened. It must
   * not navigate a second time — `Link` already pushed the route, and a second
   * push would make Back need two presses to leave the database.
   */
  function rememberOpened(entry: DatabaseListEntry) {
    updatePrefs({
      ...prefs,
      recent: withRecent(prefs.recent, databaseKey(entry.domainSlug, entry.database.id)),
    });
  }

  function togglePin(entry: DatabaseListEntry) {
    const key = databaseKey(entry.domainSlug, entry.database.id);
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

  function setViewMode(mode: DataViewMode) {
    updatePrefs({ ...prefs, viewMode: mode });
  }

  /**
   * Saving a glyph is a vault write, so the card redraws from what the engine
   * says rather than from what was clicked: a failed write leaves the mark the
   * vault actually holds, and the banner says why.
   */
  async function pickGlyph(entry: DatabaseListEntry, icon: string | null) {
    setGlyphPickerFor(null);
    setError(null);
    const res = await api().dbSetIcon(entry.domainSlug, entry.database.id, icon);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEntries((current) =>
      current.map((item) =>
        item.domainSlug === entry.domainSlug && item.database.id === entry.database.id
          ? { ...item, database: res.value as DatabaseListEntry["database"] }
          : item,
      ),
    );
  }

  if (!snapshot) {
    return <p className="muted">No vault open.</p>;
  }

  const subtitle =
    lens.kind === "domain"
      ? `${plural(entries.length, "book", "books")} in ${areaName(lens.slug)}`
      : `${plural(entries.length, "book", "books")} across ${plural(areasWithDatabases.length, "area", "areas")}`;

  const emptyText = query.trim()
    ? `No databases match “${query.trim()}”.`
    : "No databases yet.";

  const collapsedSet = new Set(prefs.collapsed);
  const pinnedSet = new Set(prefs.pinned);

  /** One card, in either view mode: the grid card or its row-shaped reading. */
  function renderCard(entry: DatabaseListEntry): React.ReactElement {
    const key = databaseKey(entry.domainSlug, entry.database.id);
    const pinned = pinnedSet.has(key);
    const badge = sourceBadge(entry);
    const rows = entry.rowCount ?? 0;
    const cols = entry.database.columns.length;
    const resolved = resolveDatabaseGlyphId(
      entry.database.name,
      entry.database.id,
      entry.database.icon,
    );
    return (
      <article
        key={key}
        className={
          prefs.viewMode === "list" ? "database-card database-card--row" : "database-card"
        }
        data-database-key={key}
        data-database-id={entry.database.id}
        data-area-slug={entry.domainSlug}
        data-pinned={pinned ? "true" : undefined}
        data-glyph={resolved}
      >
        <div className="database-card__top">
          <button
            type="button"
            className="database-card__glyph"
            data-glyph-trigger
            aria-label={`Change glyph for ${entry.database.name}`}
            aria-haspopup="true"
            aria-expanded={glyphPickerFor === key}
            onClick={() =>
              setGlyphPickerFor((current) => (current === key ? null : key))
            }
          >
            <DatabaseGlyph
              icon={entry.database.icon}
              name={entry.database.name}
              databaseId={entry.database.id}
              size={20}
            />
          </button>
          <Link
            className="database-card__open"
            to={`/data/${entry.domainSlug}/${entry.database.id}`}
            onClick={() => rememberOpened(entry)}
          >
            <span className="database-card__name">{entry.database.name}</span>
          </Link>
          <div className="database-card__marks">
            <button
              type="button"
              className="database-card__pin"
              aria-pressed={pinned}
              aria-label={`${pinned ? "Unpin" : "Pin"} ${entry.database.name}`}
              onClick={() => togglePin(entry)}
            >
              <svg viewBox="0 0 16 16" width={13} height={13} aria-hidden="true">
                <path
                  d="M9.6 1.8 14.2 6.4l-2 .4-2.4 2.4.3 3.1-1.4 1.4-2.2-2.2-3.4 3.4-.9-.9 3.4-3.4-2.2-2.2L4.8 6l3.1.3L10.3 4l.4-2z"
                  fill="currentColor"
                />
              </svg>
            </button>
            {badge ? (
              <span className="database-card__badge" data-badge={badge}>
                {badge}
              </span>
            ) : null}
          </div>
          {glyphPickerFor === key ? (
            <DatabaseGlyphPicker
              icon={entry.database.icon}
              resolved={resolved}
              onPick={(icon) => void pickGlyph(entry, icon)}
              onClose={() => setGlyphPickerFor(null)}
            />
          ) : null}
        </div>
        <p className="database-card__foot">
          <span className="database-card__count">
            {plural(rows, "row", "rows")} · {plural(cols, "col", "cols")}
          </span>
          <time className="database-card__date" dateTime={entry.database.updatedAt}>
            {shortDate(entry.database.updatedAt)}
          </time>
        </p>
      </article>
    );
  }

  return (
    <div className="page-content data-studio" data-view-mode={prefs.viewMode}>
      <header className="data-studio__header">
        <div className="data-studio__headline">
          <WingEyebrow page="Databases" />
          <h1 className="data-studio__title">Databases</h1>
          <p className="data-studio__lead">{subtitle}</p>
        </div>
        <div className="data-studio__actions">
          <Button
            variant="ghost"
            onClick={async () => {
              setError(null);
              const res = await api().dbSync(domainSlug ?? "");
              if (!res.ok) {
                setError(res.error);
              } else {
                await load();
              }
            }}
          >
            Refresh linked
          </Button>
          <Button variant="outline" onClick={() => setDialog("settings")}>
            Data settings
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setError(null);
              setIngestStatus(null);
              setDialog("import");
            }}
          >
            Import CSV / PDF
          </Button>
          <Button variant="primary" onClick={() => openNewDatabase(null)}>
            + New database
          </Button>
        </div>
      </header>

      {error && dialog === null ? (
        <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p>
      ) : null}
      {ingestStatus ? (
        <p className="data-studio__banner" role="status">{ingestStatus}</p>
      ) : null}

      <div className="data-toolbar">
        <div className="data-toolbar__search data-studio__filter">
          <input
            type="search"
            className="input-field"
            placeholder={`Filter ${entries.length} databases…`}
            aria-label="Filter databases"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {lens.kind !== "domain" && areasWithDatabases.length > 1 ? (
          <div className="data-chips" role="group" aria-label="Filter by area">
            <button
              type="button"
              className="data-chip"
              data-area-chip="all"
              aria-pressed={areaFilter === "all"}
              onClick={() => setAreaFilter("all")}
            >
              All <span className="data-chip__count">{entries.length}</span>
            </button>
            {areasWithDatabases.map((domain) => (
              <button
                key={domain.slug}
                type="button"
                className="data-chip"
                aria-pressed={areaFilter === domain.slug}
                data-area-chip={domain.slug}
                onClick={() => setAreaFilter(domain.slug)}
              >
                {domain.meta.name}{" "}
                <span className="data-chip__count">
                  {entries.filter((entry) => entry.domainSlug === domain.slug).length}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <label className="data-toolbar__sort">
          <span className="data-toolbar__label">Sort</span>
          <select
            className="input-field"
            value={sort}
            aria-label="Sort databases"
            onChange={(event) => setSort(event.target.value as SortKey)}
          >
            <option value="recent">Recently updated</option>
            <option value="az">A–Z</option>
            <option value="rows">Most rows</option>
          </select>
        </label>
        <div className="data-toggle" role="group" aria-label="View mode">
          <button
            type="button"
            className="data-toggle__key"
            data-view="cards"
            aria-pressed={prefs.viewMode === "cards"}
            onClick={() => setViewMode("cards")}
          >
            Cards
          </button>
          <button
            type="button"
            className="data-toggle__key"
            data-view="list"
            aria-pressed={prefs.viewMode === "list"}
            onClick={() => setViewMode("list")}
          >
            List
          </button>
        </div>
      </div>

      {entries.length === 0 ? (
        <p className="data-studio__empty">{emptyText}</p>
      ) : (
        <>
          {strip && !query.trim() ? (
            <section className="data-strip" data-testid="database-strip">
              <h2 className="data-strip__title">{strip.title}</h2>
              <div className="data-strip__grid">{strip.entries.map(renderCard)}</div>
            </section>
          ) : null}

          {sorted.length === 0 ? (
            <p className="data-studio__empty">{emptyText}</p>
          ) : grouped ? (
            sections.map((section) => {
              const collapsed = collapsedSet.has(section.slug);
              return (
                <section
                  key={section.slug}
                  className="data-area"
                  data-area-slug={section.slug}
                  data-collapsed={collapsed ? "true" : undefined}
                >
                  <div className="data-area__head">
                    <button
                      type="button"
                      className="data-area__toggle"
                      aria-expanded={!collapsed}
                      onClick={() => toggleSection(section.slug)}
                    >
                      <svg
                        className="data-area__chevron"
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
                      <span className="data-area__name">{section.name}</span>
                    </button>
                    <span className="data-area__count">{section.entries.length}</span>
                    <button
                      type="button"
                      className="data-area__new"
                      data-new-in={section.slug}
                      onClick={() => openNewDatabase(section.slug)}
                    >
                      + New in {section.name}
                    </button>
                  </div>
                  {collapsed ? null : (
                    <div className="database-grid">{section.entries.map(renderCard)}</div>
                  )}
                </section>
              );
            })
          ) : (
            <div className="database-grid">{sorted.map(renderCard)}</div>
          )}
        </>
      )}

      {/* ── New database ────────────────────────────────────────────────── */}
      <DataDialog
        open={dialog === "new"}
        title="New database"
        hint={
          showDomainSelect || newArea !== null
            ? "Name it and choose the area it belongs to."
            : "It lands in this area, empty, with no columns."
        }
        onClose={() => setDialog(null)}
      >
        <form onSubmit={onCreate} className="data-new-form">
          <label className="data-field">
            <span className="data-field__label">Name</span>
            <input
              type="text"
              placeholder="New database name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
              className="input-field"
              data-dialog-initial
            />
          </label>
          {showDomainSelect || newArea !== null ? (
            <label className="data-field">
              <span className="data-field__label">Area</span>
              <select
                value={newArea ?? (showDomainSelect ? selectedDomain : "")}
                onChange={(e) => {
                  setNewArea(e.target.value);
                  setSelectedDomain(e.target.value);
                }}
                className="input-field"
              >
                <option value="">Select area…</option>
                {pickAreas.map((d) => (
                  <option key={d.slug} value={d.slug}>{d.meta.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {error ? (
            <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p>
          ) : null}
          <div className="data-dialog__actions">
            <Button variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              {busy ? "Creating…" : "New database"}
            </Button>
          </div>
        </form>
      </DataDialog>

      {/* ── Import CSV / PDF ────────────────────────────────────────────── */}
      <DataDialog
        open={dialog === "import"}
        title="Import CSV / PDF"
        wide
        hint="A file stages rows against one database. Nothing posts until you accept it."
        onClose={() => setDialog(null)}
      >
        <div className="ingest-drop-zone">
          <label className="data-field">
            <span className="data-field__label">Target database</span>
            <select
              value={selectedDbKey}
              onChange={(e) => setSelectedDbKey(e.target.value)}
              className="input-field"
              data-dialog-initial
            >
              <option value="">Select target database…</option>
              {entries.map((entry) => (
                <option
                  key={databaseKey(entry.domainSlug, entry.database.id)}
                  value={databaseKey(entry.domainSlug, entry.database.id)}
                >
                  {lens.kind === "domain"
                    ? entry.database.name
                    : `${areaName(entry.domainSlug)} — ${entry.database.name}`}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={dragOver ? "drop-zone is-hot" : "drop-zone"}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
          >
            <span className="drop-zone__title">Drop a .csv or .pdf file</span>
            <span className="drop-zone__hint">or click to choose one</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.pdf,text/csv,application/pdf"
            className="data-studio__file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onIngestFile(f);
              e.target.value = "";
            }}
          />
          {pendingMap ? (
            <form onSubmit={onProposeMapping} className="ingest-mapping-form">
              <p className="data-studio__hint">Map each source column to a database column.</p>
              {pendingMap.sourceColumns.map((src) => (
                <label key={src} className="data-field data-field--map">
                  <span className="data-field__label">{src}</span>
                  <select
                    className="input-field"
                    value={pendingMap.columnIds[src] ?? ""}
                    onChange={(e) =>
                      setPendingMap((prev) =>
                        prev
                          ? {
                              ...prev,
                              columnIds: { ...prev.columnIds, [src]: e.target.value },
                            }
                          : prev,
                      )
                    }
                  >
                    <option value="">—</option>
                    {(importEntry?.database.columns ?? []).map((column) => (
                      <option key={column.id} value={column.id}>
                        {column.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <Button type="submit" variant="primary" className="data-studio__submit">
                Propose mapping
              </Button>
            </form>
          ) : null}
          {error ? (
            <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p>
          ) : null}
          {ingestStatus ? (
            <p className="data-studio__banner" role="status">{ingestStatus}</p>
          ) : null}
        </div>
      </DataDialog>

      {/* ── Data settings ───────────────────────────────────────────────── */}
      <DataDialog
        open={dialog === "settings"}
        title="Data settings"
        wide
        hint="Optional kits, where a captured transaction lands, and the exchange rate this vault converts with."
        onClose={() => setDialog(null)}
      >
        <div className="data-settings">
          {showMentorsInstall ? (
            <section className="data-studio__panel data-rail__mentors-cta">
              <div className="data-studio__panel-head">
                <h2>Digital Mentors</h2>
              </div>
              <p className="data-studio__hint">
                Install the kit into the Life area. It adds the Mentors and Mentor resources
                databases (prompts, strategies, tools, books, recommendations) plus a starter
                directory page.
              </p>
              <Button
                variant="primary"
                className="data-studio__submit"
                onClick={async () => {
                  const res = await api().kitInstallMentors();
                  if (!res.ok) {
                    setError(res.error);
                  } else {
                    setLifeInstalledKits((prev) =>
                      Array.from(new Set([...(prev ?? []), "mentors"])),
                    );
                    await load();
                  }
                }}
              >
                Install Digital Mentors kit
              </Button>
            </section>
          ) : mentorsInstalled ? (
            <section className="data-studio__panel data-rail__mentors-cta">
              <div className="data-studio__panel-head">
                <h2>Digital Mentors</h2>
              </div>
              <p className="data-studio__hint">
                Installed in Life with the Mentors and Mentor resources databases.
              </p>
              <Button
                className="data-studio__submit"
                onClick={() => {
                  setDialog(null);
                  navigate("/pages/life/mentors-page-directory");
                }}
              >
                Open Digital Mentors page
              </Button>
            </section>
          ) : null}

          {showFinanceInstall ? (
            <section className="data-studio__panel data-rail__finance-cta">
              <div className="data-studio__panel-head">
                <h2>Finance</h2>
              </div>
              <p className="data-studio__hint">
                Install the kit into the Finance area. It adds the ledger databases and starter pages.
              </p>
              <Button
                variant="primary"
                className="data-studio__submit"
                onClick={async () => {
                  const res = await api().kitInstallFinance();
                  if (!res.ok) {
                    setError(res.error);
                  } else {
                    setInstalledKits(["finance"]);
                    await load();
                  }
                }}
              >
                Install Finance kit
              </Button>
            </section>
          ) : null}

          {installedKits?.includes("finance") ? (
            <section className="data-studio__panel data-rail__capture-account">
              <div className="data-studio__panel-head">
                <h2>Capture</h2>
              </div>
              <label className="data-field">
                <span className="data-field__label">Default capture account</span>
                <select
                  value={defaultCaptureAccount ?? ""}
                  onChange={async (e) => {
                    const value = e.target.value || null;
                    const res = await api().kitSetCaptureAccount(value);
                    if (!res.ok) {
                      setError(res.error);
                    } else {
                      setDefaultCaptureAccount(value);
                    }
                  }}
                  className="input-field"
                >
                  <option value="">Ask each time</option>
                  {transactionalAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </label>
            </section>
          ) : null}

          <FxRatePanel />

          {error ? (
            <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p>
          ) : null}
        </div>
      </DataDialog>
    </div>
  );
}
