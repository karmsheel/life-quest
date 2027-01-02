import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import type {
  DatabaseColumn,
  DatabaseListEntry,
  DatabaseMeta,
  DatabaseRow,
  IngestBatch,
  IngestRow,
  SyncConflict,
} from "@lifequest/vault-core";
import { isCalendarDate } from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { useLiveData } from "@/state/LiveDataProvider";
import { Button } from "@/components/ui/Button";
import { DataDialog } from "@/components/data/DataDialog";
import {
  DatabaseGlyph,
  DatabaseGlyphPicker,
  resolveDatabaseGlyphId,
} from "@/components/data/DatabaseGlyph";
import { useDatabaseFileThumbs, type FileThumbs } from "@/components/data/useDatabaseFileThumbs";
import { useVirtualRows } from "@/components/ui/useVirtualRows";
import "@/styles/data.css";

async function loadBatches(slug: string, id: string, setBatches: (b: IngestBatch[]) => void, setErr: (e: string | null) => void) {
  const res = await api().ingestListBatches(slug, id);
  if (res.ok) {
    setBatches((res.value as IngestBatch[]).filter((b) => b.status !== "accepted"));
  } else {
    setErr(res.error);
  }
}

/**
 * A period deep link's parameters. The Analytics matrix links a derived cell
 * here as `/data/<areaSlug>/<dbId>?from=<YYYY-MM-DD>&to=<YYYY-MM-DD>&columnId=<id>`
 * so the operator lands on the rows behind that cell's number.
 */
type PeriodFilter = { from: string; to: string; columnId: string };

/**
 * The period a link asked for, or null when the link is incomplete or cannot be
 * trusted. The column is checked later, once `dbGet` says which columns exist:
 * a `columnId` that is missing, unknown or not a date column means the page
 * behaves exactly as it does without a link.
 */
function readPeriodFilter(params: URLSearchParams): PeriodFilter | null {
  const from = params.get("from");
  const to = params.get("to");
  const columnId = params.get("columnId");
  if (!from || !to || !columnId) return null;
  if (!isCalendarDate(from) || !isCalendarDate(to)) return null;
  if (from > to) return null;
  return { from, to, columnId };
}

/**
 * `/data/:slug/:dbId` — one database, read as a sheet.
 *
 * WHY A READING-FIRST SHEET
 *
 * The page used to open on two permanent admin forms (`Adapter`, `Columns`) and
 * a table of always-live `<input>`s: Row 1 sat halfway down the screen, every
 * keystroke was a vault write plus a full reload, and each row ended in a loud
 * `Delete`. So:
 *
 *  - the two forms moved into `DataDialog` modals behind `Link & sync` and
 *    `+ Column`, and the header carries the same continuity `/data` has (the
 *    breadcrumb, the clickable pixel glyph, the status badge, `rows · cols`),
 *  - the rows are a `.db-sheet`: calm display cells that turn into one input on
 *    click and commit on Enter or blur — never on every keystroke — with Escape
 *    to cancel,
 *  - and the toolbar above it searches rows, names the active period link and
 *    the active sort, so the sheet is read first and edited second.
 *
 * Every contract the rest of the app depends on is preserved: `?from=&to=&
 * columnId=` period filtering (`db-period-filter` / `db-period-filter-clear`),
 * `?row=` scroll-into-view (`data-row-id`), the lazy file thumbnails
 * (`.data-cell-file`, `.data-cell-file__thumb`, `.data-cell-file__path`), and
 * ingest batch review (which is drawn only when a batch is staged).
 */
export default function DatabasePage() {
  const { slug = "", dbId = "" } = useParams<{ slug: string; dbId: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  /**
   * The period a link asked for, read ONCE as the page opens. It is state rather
   * than a derived value on purpose: clearing the chip strips the URL, and the
   * rows it showed must stay on screen instead of the page falling back to
   * whatever a re-read of the now-empty URL would mean.
   */
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter | null>(() =>
    readPeriodFilter(searchParams),
  );
  const { snapshot } = useVault();
  /** The vault's live revision: the ledger table re-reads when a row lands. */
  const live = useLiveData();
  /**
   * A `file` cell's picture. The table is not paginated, so this is what keeps
   * opening a 314-row table from reading 314 files: nothing is fetched until a
   * cell is in view, four at a time.
   */
  const fileThumbs = useDatabaseFileThumbs(slug);

  const [meta, setMeta] = useState<DatabaseMeta | null>(null);
  const [rows, setRows] = useState<DatabaseRow[]>([]);
  // A row named by address (the palette's `?row=`) is scrolled to once the
  // table has rows; a filter that hides it leaves the page where it was.
  const linkedRow = searchParams.get("row");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reconNotice, setReconNotice] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColType, setNewColType] = useState("text");
  const [newColOptions, setNewColOptions] = useState("");
  const [newColRelation, setNewColRelation] = useState("");
  const [colError, setColError] = useState<string | null>(null);
  const [domainDbs, setDomainDbs] = useState<DatabaseListEntry[]>([]);
  const [ingestBatches, setIngestBatches] = useState<IngestBatch[]>([]);
  /** Which header dialog is open: the adapter/conflicts or the columns. */
  const [dialog, setDialog] = useState<"link" | "column" | null>(null);
  const [glyphPickerOpen, setGlyphPickerOpen] = useState(false);
  /** The row search, matched against every cell of every row. */
  const [query, setQuery] = useState("");
  /** The active column sort, or null for the database's own order. */
  const [sort, setSort] = useState<{ columnId: string; dir: "asc" | "desc" } | null>(null);
  /** A row that arrived and should take the caret in its first editable cell. */
  const [focusRow, setFocusRow] = useState<string | null>(null);
  /** The sheet's scroll box, for the row windower. */
  const sheetScrollRef = useRef<HTMLDivElement | null>(null);
  /**
   * When this page's own write will raise a live revision bump, recorded as a
   * timestamp. The bump caused by our own optimistic edit must not trigger a
   * full re-read of every row from SQLite; a bump outside the short window (a
   * companion write, another tab, a focus rescan) still reloads normally.
   */
  const skipNextLiveRef = useRef(0);
  /** `dbList` is only read by the Add-column dialog's relation picker. */
  const domainDbsLoadedRef = useRef(false);
  const markSelfWrite = useCallback(() => {
    skipNextLiveRef.current = Date.now();
  }, []);

  // KAR-59 adapter state
  const [adapterKind, setAdapterKind] = useState<"google-sheet" | "notion" | "url">("google-sheet");
  const [adapterBindingId, setAdapterBindingId] = useState("");
  const [adapterSecret, setAdapterSecret] = useState("");
  const [adapterSotMode, setAdapterSotMode] = useState<"linked-canonical" | "local-canonical-mirror">("linked-canonical");
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);

  /**
   * The rows the sheet actually draws: the period link's filter, then the
   * search, then the sort. Kept above the early returns so the row windower is
   * called unconditionally with the real count.
   */
  const columnsForRows = meta?.columns ?? [];
  const filterColumn = periodFilter
    ? columnsForRows.find((col) => col.id === periodFilter.columnId && col.type === "date") ?? null
    : null;
  const periodRows =
    periodFilter && filterColumn
      ? rows.filter((row) => {
          const cell = row.cells[periodFilter.columnId];
          return (
            typeof cell === "string" &&
            cell >= periodFilter.from &&
            cell <= periodFilter.to
          );
        })
      : rows;
  const trimmedQuery = query.trim().toLowerCase();
  const searchedRows = trimmedQuery
    ? periodRows.filter((row) =>
        Object.values(row.cells).some((cell) =>
          String(cell ?? "").toLowerCase().includes(trimmedQuery),
        ),
      )
    : periodRows;
  const sortColumn = sort ? columnsForRows.find((col) => col.id === sort.columnId) ?? null : null;
  const visibleRows =
    sort && sortColumn
      ? [...searchedRows].sort((a, b) => {
          const left = a.cells[sortColumn.id];
          const right = b.cells[sortColumn.id];
          const leftEmpty = left === undefined || left === null || left === "";
          const rightEmpty = right === undefined || right === null || right === "";
          if (leftEmpty || rightEmpty) return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1;
          let order: number;
          if (sortColumn.type === "number" || sortColumn.type === "checkbox") {
            order = Number(left) - Number(right);
          } else {
            order = String(left).localeCompare(String(right));
          }
          return sort.dir === "asc" ? order : -order;
        })
      : searchedRows;
  const colCountForRows = columnsForRows.length + 2;

  const {
    virtualized: rowsVirtualized,
    startIndex: rowStartIndex,
    endIndex: rowEndIndex,
    topSpacerPx: rowTopSpacerPx,
    bottomSpacerPx: rowBottomSpacerPx,
    scrollToIndex: scrollToRowIndex,
  } = useVirtualRows({
    count: visibleRows.length,
    rowHeight: 38,
    overscan: 12,
    threshold: 80,
    containerRef: sheetScrollRef,
  });
  const renderedRows = rowsVirtualized
    ? visibleRows.slice(rowStartIndex, rowEndIndex)
    : visibleRows;
  const rowNumberOffset = rowsVirtualized ? rowStartIndex : 0;

  // `?row=` deep link: bring the row into the window first, then center the DOM row.
  useEffect(() => {
    if (!linkedRow) return;
    const index = visibleRows.findIndex((row) => row.id === linkedRow);
    if (index < 0) return;
    if (rowsVirtualized) scrollToRowIndex(index);
    const frame = requestAnimationFrame(() => {
      document
        .querySelector(`[data-row-id="${linkedRow}"]`)
        ?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedRow, rows, query, periodFilter, sort, rowsVirtualized, scrollToRowIndex]);

  const load = useCallback(async () => {
    const metaRes = await api().dbGet(slug, dbId);
    if (!metaRes.ok) {
      setLoadError(metaRes.error);
      return;
    }
    setLoadError(null);
    setMeta(metaRes.value as DatabaseMeta);
    const rowsRes = await api().dbListRows(slug, dbId);
    if (rowsRes.ok) {
      setRows(rowsRes.value as DatabaseRow[]);
    }
    await loadBatches(slug, dbId, setIngestBatches, setError);
  }, [slug, dbId]);

  // The database list is only shown by the Add-column dialog's relation picker.
  useEffect(() => {
    domainDbsLoadedRef.current = false;
    setDomainDbs([]);
  }, [slug]);

  useEffect(() => {
    if (dialog !== "column" || domainDbsLoadedRef.current) return;
    domainDbsLoadedRef.current = true;
    void (async () => {
      const res = await api().dbList(slug);
      if (res.ok) {
        setDomainDbs(res.value as DatabaseListEntry[]);
      } else {
        domainDbsLoadedRef.current = false;
      }
    })();
  }, [dialog, slug]);

  useEffect(() => {
    const skippedAt = skipNextLiveRef.current;
    skipNextLiveRef.current = 0;
    if (skippedAt !== 0 && Date.now() - skippedAt < 1500) return;
    void load();
  }, [load, live]);

  // A new row asks for the caret rather than for a second click. The cell is
  // entered the way a click enters it, so there is one edit path, not two.
  useEffect(() => {
    if (!focusRow) return;
    const index = visibleRows.findIndex((row) => row.id === focusRow);
    if (index >= 0 && rowsVirtualized) scrollToRowIndex(index);
    const frame = requestAnimationFrame(() => {
      const row = document.querySelector(`[data-row-id="${focusRow}"]`);
      const cell = row?.querySelector<HTMLElement>("[data-cell-editable]");
      setFocusRow(null);
      if (!cell) return;
      cell.scrollIntoView({ block: "nearest", inline: "nearest" });
      cell.click();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRow, rows, rowsVirtualized, scrollToRowIndex]);

  const columnTypeOptions = ["text", "number", "date", "select", "checkbox", "relation", "file"];

  async function onAddColumn(e: React.FormEvent) {
    e.preventDefault();
    setColError(null);
    if (!newColName.trim()) {
      setColError("Column name is required");
      return;
    }
    const input: {
      name: string;
      type: string;
      options?: string[];
      relationDatabaseId?: string;
    } = {
      name: newColName.trim(),
      type: newColType,
    };
    if (newColType === "select") {
      const opts = newColOptions.split(",").map((s) => s.trim()).filter(Boolean);
      if (opts.length < 1) {
        setColError("Enter at least one comma-separated option");
        return;
      }
      input.options = opts;
    }
    if (newColType === "relation") {
      input.relationDatabaseId = newColRelation;
    }
    markSelfWrite();
    const res = await api().dbAddColumn(slug, dbId, input);
    if (!res.ok) {
      skipNextLiveRef.current = 0;
      setColError(res.error);
    } else {
      setNewColName("");
      setNewColOptions("");
      setNewColRelation("");
      setDialog(null);
      setMeta(res.value as DatabaseMeta);
    }
  }

  async function onAddRow() {
    markSelfWrite();
    const res = await api().dbUpsertRow(slug, dbId, { cells: {} });
    if (!res.ok) {
      skipNextLiveRef.current = 0;
      setError(res.error);
      return;
    }
    const created = res.value;
    setRows((prev) =>
      prev.some((r) => r.id === created.id)
        ? prev.map((r) => (r.id === created.id ? created : r))
        : [...prev, created],
    );
    if (created.id) setFocusRow(created.id);
  }

  async function onCellChange(
    row: DatabaseRow,
    col: DatabaseColumn,
    value: string | boolean,
  ) {
    const newCells = { ...row.cells };
    if (typeof value === "boolean") {
      newCells[col.id] = value;
    } else if (value === "") {
      delete newCells[col.id];
    } else if (col.type === "number") {
      const n = Number(value);
      if (!Number.isFinite(n)) {
        setError(`Column ${col.name} expects a number`);
        return;
      }
      newCells[col.id] = n;
    } else {
      newCells[col.id] = value;
    }
    markSelfWrite();
    const res = await api().dbUpsertRow(slug, dbId, {
      id: row.id,
      cells: newCells,
    });
    if (!res.ok) {
      skipNextLiveRef.current = 0;
      setError(res.error);
      return;
    }
    setError(null);
    const saved = res.value;
    setRows((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
  }

  async function onDeleteRow(rowId: string) {
    markSelfWrite();
    const res = await api().dbDeleteRow(slug, dbId, rowId);
    if (!res.ok) {
      skipNextLiveRef.current = 0;
      setError(res.error);
      return;
    }
    setRows((prev) => prev.filter((r) => r.id !== rowId));
  }

  async function onFileUpload(row: DatabaseRow, colId: string, file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    markSelfWrite();
    const res = await api().dbFileSave(slug, { bytes, mime: file.type || "application/octet-stream", name: file.name });
    if (!res.ok) {
      skipNextLiveRef.current = 0;
      setError(res.error);
      return;
    }
    const upsert = await api().dbUpsertRow(slug, dbId, {
      id: row.id,
      cells: { ...row.cells, [colId]: res.value.relPath },
    });
    if (!upsert.ok) {
      skipNextLiveRef.current = 0;
      setError(upsert.error);
      return;
    }
    setError(null);
    const saved = upsert.value;
    setRows((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
  }

  /** Drop the period: all rows again, and the link's three params leave the URL. */
  function clearPeriodFilter() {
    setPeriodFilter(null);
    const next = new URLSearchParams(searchParams);
    next.delete("from");
    next.delete("to");
    next.delete("columnId");
    const search = next.toString();
    navigate({ search: search ? `?${search}` : "" }, { replace: true });
  }

  /**
   * Saving a glyph is a vault write, so the tile redraws from what the engine
   * says rather than from what was clicked: a failed write leaves the mark the
   * vault actually holds, and the banner says why.
   */
  async function pickGlyph(icon: string | null) {
    setGlyphPickerOpen(false);
    setError(null);
    markSelfWrite();
    const res = await api().dbSetIcon(slug, dbId, icon);
    if (!res.ok) {
      skipNextLiveRef.current = 0;
      setError(res.error);
      return;
    }
    setMeta(res.value as DatabaseMeta);
  }

  async function refreshConflicts() {
    const res = await api().dbListConflicts(slug, dbId);
    if (res.ok) setConflicts(res.value as SyncConflict[]);
  }

  if (loadError) {
    return (
      <div className="page-content data-studio database-page">
        <p className="data-studio__banner data-studio__banner--error">{loadError}</p>
        <Button onClick={() => navigate("/data")}>Back to Data</Button>
      </div>
    );
  }

  if (!meta) {
    return <p className="muted">Loading…</p>;
  }

  const domainName = snapshot?.domains.find((d) => d.slug === slug)?.meta.name ?? slug;

  const resolvedGlyph = resolveDatabaseGlyphId(meta.name, meta.id, meta.icon);
  const badge =
    meta.id.startsWith("finance:") ||
    meta.id.startsWith("mentors:") ||
    meta.id.startsWith("career:")
      ? "Kit"
    : meta.sotMode === "linked-canonical"
      ? "Linked"
      : meta.sotMode === "local-canonical-mirror"
        ? "Mirror"
        : null;
  const linked = Boolean(meta.adapter);
  const lastSynced = meta.adapter?.lastSyncedAt ?? null;

  /** none → asc → desc → none, the cycle every sheet's header has. */
  function cycleSort(column: DatabaseColumn) {
    setSort((current) => {
      if (!current || current.columnId !== column.id) return { columnId: column.id, dir: "asc" };
      if (current.dir === "asc") return { columnId: column.id, dir: "desc" };
      return null;
    });
  }

  const rowCountLabel =
    visibleRows.length === rows.length
      ? `${rows.length} ${rows.length === 1 ? "row" : "rows"}`
      : `Showing ${visibleRows.length} of ${rows.length} rows`;

  return (
    <div className="page-content data-studio database-page">
      <header className="db-head">
        <nav className="db-head__crumbs" aria-label="Breadcrumb">
          <button type="button" className="db-head__back" onClick={() => navigate("/data")}>
            ← Databases
          </button>
          <span className="db-head__sep" aria-hidden="true"> / </span>
          <span className="db-head__area">{domainName}</span>
        </nav>

        <div className="db-head__row">
          <div className="db-head__glyph-wrap">
            <button
              type="button"
              className="db-head__glyph"
              data-glyph-trigger
              aria-label={`Change glyph for ${meta.name}`}
              aria-haspopup="true"
              aria-expanded={glyphPickerOpen}
              onClick={() => setGlyphPickerOpen((open) => !open)}
            >
              <DatabaseGlyph icon={meta.icon} name={meta.name} databaseId={meta.id} size={20} />
            </button>
            {glyphPickerOpen ? (
              <DatabaseGlyphPicker
                icon={meta.icon}
                resolved={resolvedGlyph}
                onPick={(icon) => void pickGlyph(icon)}
                onClose={() => setGlyphPickerOpen(false)}
              />
            ) : null}
          </div>

          <div className="db-head__title-wrap">
            <div className="db-head__title-row">
              <h1 className="db-head__title data-studio__title">
                <span className="db-head__name">{meta.name}</span>
              </h1>
              {badge ? (
                <span className="db-head__badge" data-badge={badge}>{badge}</span>
              ) : null}
            </div>
            <p className="db-head__sub data-studio__lead">
              {rows.length} {rows.length === 1 ? "row" : "rows"} · {meta.columns.length}{" "}
              {meta.columns.length === 1 ? "column" : "columns"}
              {lastSynced ? ` · Synced ${lastSynced.slice(0, 10)}` : null}
            </p>
          </div>

          <div className="db-head__actions">
            {slug === "financial" && dbId === "finance:manual-captures" ? (
              <Button
                variant="outline"
                data-testid="db-reconcile-captures"
                disabled={reconciling}
                onClick={async () => {
                  setError(null);
                  setReconNotice(null);
                  setReconciling(true);
                  try {
                    const res = await api().kitReconcileCaptures();
                    if (!res.ok) {
                      setError(res.error);
                    } else {
                      const r = res.value;
                      setReconNotice(
                        r.matched > 0
                          ? `Matched ${r.matched} of ${r.scanned} unreconciled capture${r.scanned === 1 ? "" : "s"}${r.unmatched > 0 ? ` · ${r.unmatched} still unreconciled` : ""}.`
                          : r.scanned === 0
                            ? "No unreconciled captures to match."
                            : `No statement matches found for ${r.scanned} unreconciled capture${r.scanned === 1 ? "" : "s"}.`,
                      );
                      await load();
                    }
                  } finally {
                    setReconciling(false);
                  }
                }}
              >
                {reconciling ? "Reconciling…" : "Reconcile"}
              </Button>
            ) : null}
            {linked ? (
              <Button
                variant="ghost"
                onClick={async () => {
                  markSelfWrite();
                  const res = await api().dbSync(slug, dbId);
                  if (res.ok) {
                    await load();
                    await refreshConflicts();
                  } else {
                    skipNextLiveRef.current = 0;
                    setError(res.error);
                  }
                }}
              >
                Sync
              </Button>
            ) : null}
            <Button
              variant="outline"
              data-testid="db-link-dialog"
              onClick={() => {
                setError(null);
                setDialog("link");
                void refreshConflicts();
              }}
            >
              {conflicts.length > 0 ? <span className="db-head__dot" aria-hidden="true" /> : null}
              Link &amp; sync
            </Button>
            <Button
              variant="outline"
              data-testid="db-column-dialog"
              onClick={() => {
                setColError(null);
                setDialog("column");
              }}
            >
              + Column
            </Button>
            <Button variant="primary" data-testid="db-new-row" data-new-row onClick={onAddRow}>
              + New row
            </Button>
          </div>
        </div>
      </header>

      {error && dialog === null ? (
        <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p>
      ) : null}
      {reconNotice && dialog === null ? (
        <p className="data-studio__banner" data-testid="db-reconcile-notice" role="status">{reconNotice}</p>
      ) : null}

      <div className="db-toolbar">
        <input
          type="search"
          className="input-field db-toolbar__search"
          data-testid="db-row-search"
          aria-label={`Search ${rows.length} rows`}
          placeholder={`Search ${rows.length} ${rows.length === 1 ? "row" : "rows"}…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="db-toolbar__chips">
          {periodFilter && filterColumn ? (
            <span className="data-studio__period-filter" data-testid="db-period-filter">
              <span className="data-studio__period-filter-range">
                Showing {periodFilter.from} → {periodFilter.to}
              </span>
              <Button
                variant="ghost"
                className="data-studio__period-filter-clear"
                data-testid="db-period-filter-clear"
                onClick={clearPeriodFilter}
              >
                Clear
              </Button>
            </span>
          ) : null}
          {sort && sortColumn ? (
            <button
              type="button"
              className="db-chip"
              data-testid="db-sort-chip"
              onClick={() => setSort(null)}
            >
              Sort: {sortColumn.name} {sort.dir === "asc" ? "↑" : "↓"} ×
            </button>
          ) : null}
        </div>
        <span className="db-toolbar__count" data-testid="db-row-count">{rowCountLabel}</span>
      </div>

      {/* Staged batches only: with nothing staged the section is not drawn at all. */}
      {ingestBatches.length > 0 ? (
        <IngestSection
          slug={slug}
          dbId={dbId}
          meta={meta}
          ingestBatches={ingestBatches}
          onReload={() => {
            markSelfWrite();
            void load();
          }}
        />
      ) : null}

      <section className="db-sheet-card" aria-label={`${meta.name} rows`}>
        {meta.columns.length === 0 ? (
          <div className="db-sheet__empty">
            <p>No columns yet. A table needs one before it can hold a row.</p>
            <Button
              variant="outline"
              onClick={() => {
                setColError(null);
                setDialog("column");
              }}
            >
              + Add first column
            </Button>
          </div>
        ) : (
          <>
            <div className="data-studio__table-scroll db-sheet__scroll" ref={sheetScrollRef}>
              <table className="db-sheet">
                <thead>
                  <tr>
                    <th className="db-sheet__index" scope="col" aria-label="Row number">
                      <span aria-hidden="true">#</span>
                    </th>
                    {meta.columns.map((col) => {
                      const active = sort?.columnId === col.id ? sort.dir : null;
                      return (
                        <th
                          key={col.id}
                          scope="col"
                          className="db-sheet__col"
                          data-column-id={col.id}
                          data-column-type={col.type}
                          aria-sort={
                            active === "asc"
                              ? "ascending"
                              : active === "desc"
                                ? "descending"
                                : "none"
                          }
                        >
                          <button
                            type="button"
                            className="db-sheet__sort"
                            data-sort-column={col.id}
                            onClick={() => cycleSort(col)}
                          >
                            <span className="db-sheet__type" aria-hidden="true">
                              {COLUMN_MARKER[col.type] ?? "Aa"}
                            </span>
                            <span className="db-sheet__col-name">{col.name}</span>
                            {active ? (
                              <span className="db-sheet__sort-dir" aria-hidden="true">
                                {active === "asc" ? "↑" : "↓"}
                              </span>
                            ) : null}
                          </button>
                        </th>
                      );
                    })}
                    <th className="db-sheet__add" scope="col">
                      <button
                        type="button"
                        className="db-sheet__add-key"
                        aria-label="Add column"
                        title="Add column"
                        onClick={() => {
                          setColError(null);
                          setDialog("column");
                        }}
                      >
                        +
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rowsVirtualized && rowTopSpacerPx > 0 ? (
                    <tr aria-hidden="true">
                      <td
                        colSpan={colCountForRows}
                        style={{ height: rowTopSpacerPx, padding: 0, border: 0 }}
                      />
                    </tr>
                  ) : null}
                  {renderedRows.map((row, index) => (
                    <tr key={row.id} data-row-id={row.id}>
                      <td className="db-sheet__index">{rowNumberOffset + index + 1}</td>
                      {meta.columns.map((col) => (
                        <td
                          key={col.id}
                          className="db-sheet__cell"
                          data-column-id={col.id}
                          data-column-type={col.type}
                        >
                          <SheetCell
                            row={row}
                            column={col}
                            value={row.cells[col.id]}
                            thumbs={fileThumbs}
                            onCommit={(value) => onCellChange(row, col, value)}
                            onFile={(file) => onFileUpload(row, col.id, file)}
                            onClearFile={() => void onCellChange(row, col, "")}
                          />
                        </td>
                      ))}
                      <td className="db-sheet__row-action">
                        <button
                          type="button"
                          className="db-sheet__delete"
                          aria-label="Delete row"
                          title="Delete row"
                          onClick={() => void onDeleteRow(row.id)}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                  {rowsVirtualized && rowBottomSpacerPx > 0 ? (
                    <tr aria-hidden="true">
                      <td
                        colSpan={colCountForRows}
                        style={{ height: rowBottomSpacerPx, padding: 0, border: 0 }}
                      />
                    </tr>
                  ) : null}
                  {visibleRows.length === 0 ? (
                    <tr className="db-sheet__empty-row">
                      <td colSpan={meta.columns.length + 2}>
                        <div className="db-sheet__empty">
                          {trimmedQuery ? (
                            <>
                              <p>No rows match “{query.trim()}”.</p>
                              <Button variant="outline" onClick={() => setQuery("")}>
                                Clear search
                              </Button>
                            </>
                          ) : (
                            <>
                              <p>No rows yet.</p>
                              <Button
                                variant="outline"
                                data-new-row
                                onClick={onAddRow}
                              >
                                + New row
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <div className="db-sheet__foot">
              <button
                type="button"
                className="db-sheet__new-row"
                data-new-row
                onClick={onAddRow}
              >
                + New row
              </button>
              <span className="db-sheet__hint">
                Click any cell to edit · Enter saves · Esc cancels
              </span>
            </div>
          </>
        )}
      </section>

      {/* ── Link & sync: the adapter form and the conflicts it raised ────── */}
      <DataDialog
        open={dialog === "link"}
        title="Link & sync"
        hint="Point this database at a Google Sheet, a Notion database or an operator URL, and settle the rows both sides changed."
        onClose={() => setDialog(null)}
      >
        {meta.adapter ? (
          <div className="db-dialog__linked">
            <p className="data-studio__hint">
              Linked: {meta.adapter.kind} · {meta.sotMode} · last synced:{" "}
              {meta.adapter.lastSyncedAt ?? "never"}
            </p>
            <div className="db-dialog__actions">
              <Button
                onClick={async () => {
                  markSelfWrite();
                  const res = await api().dbSync(slug, dbId);
                  if (res.ok) {
                    await load();
                    await refreshConflicts();
                  } else {
                    skipNextLiveRef.current = 0;
                    setError(res.error);
                  }
                }}
              >
                Sync now
              </Button>
              <Button
                destructive
                onClick={async () => {
                  markSelfWrite();
                  const res = await api().dbUnlinkAdapter(slug, dbId);
                  if (res.ok) {
                    setDialog(null);
                    await load();
                  } else {
                    skipNextLiveRef.current = 0;
                    setError(res.error);
                  }
                }}
              >
                Unlink
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              markSelfWrite();
              const res = await api().dbLinkAdapter(slug, dbId, {
                kind: adapterKind,
                bindingId: adapterBindingId || undefined,
                secret: adapterSecret,
                sotMode: adapterSotMode,
              });
              if (res.ok) {
                setDialog(null);
                await load();
              } else {
                skipNextLiveRef.current = 0;
                setError(res.error);
              }
            }}
            className="adapter-form data-new-form"
          >
            <label className="data-field">
              <span className="data-field__label">Source</span>
              <select
                value={adapterKind}
                onChange={(e) => setAdapterKind(e.target.value as "google-sheet" | "notion" | "url")}
                className="input-field"
                data-dialog-initial
              >
                <option value="google-sheet">Google Sheet</option>
                <option value="notion">Notion</option>
                <option value="url">Operator URL</option>
              </select>
            </label>
            {adapterKind !== "url" ? (
              <label className="data-field">
                <span className="data-field__label">Binding id</span>
                <input
                  type="text"
                  placeholder={adapterKind === "google-sheet" ? "Spreadsheet ID" : "Notion Database ID"}
                  value={adapterBindingId}
                  onChange={(e) => setAdapterBindingId(e.target.value)}
                  className="input-field"
                />
              </label>
            ) : null}
            <label className="data-field">
              <span className="data-field__label">{adapterKind === "url" ? "URL" : "Token"}</span>
              <input
                type="password"
                placeholder={adapterKind === "url" ? "URL" : "Token"}
                value={adapterSecret}
                onChange={(e) => setAdapterSecret(e.target.value)}
                className="input-field"
              />
            </label>
            <label className="data-field">
              <span className="data-field__label">Source of truth</span>
              <select
                value={adapterSotMode}
                onChange={(e) => setAdapterSotMode(e.target.value as "linked-canonical" | "local-canonical-mirror")}
                className="input-field"
              >
                <option value="linked-canonical">Linked canonical</option>
                <option value="local-canonical-mirror">Local canonical (mirror)</option>
              </select>
            </label>
            {error ? (
              <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p>
            ) : null}
            <div className="data-dialog__actions">
              <Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
              <Button type="submit" variant="primary">Link</Button>
            </div>
          </form>
        )}

        {conflicts.length > 0 ? (
          <div className="conflicts-list">
            <h3>Conflicts</h3>
            {conflicts.map((c) => (
              <div key={c.id} className="conflict-item">
                <p className="muted">Row {c.externalId} · default: {c.defaultChoice}</p>
                <Button
                  onClick={async () => {
                    markSelfWrite();
                    const res = await api().dbResolveConflict(slug, c.id, "keep-local");
                    if (res.ok) {
                      setConflicts((prev) => prev.filter((x) => x.id !== c.id));
                      await load();
                    } else {
                      skipNextLiveRef.current = 0;
                    }
                  }}
                >
                  Keep local
                </Button>
                <Button
                  onClick={async () => {
                    markSelfWrite();
                    const res = await api().dbResolveConflict(slug, c.id, "keep-remote");
                    if (res.ok) {
                      setConflicts((prev) => prev.filter((x) => x.id !== c.id));
                      await load();
                    } else {
                      skipNextLiveRef.current = 0;
                    }
                  }}
                >
                  Keep remote
                </Button>
                <Button
                  onClick={async () => {
                    markSelfWrite();
                    const res = await api().dbResolveConflict(slug, c.id, "skip");
                    if (res.ok) {
                      setConflicts((prev) => prev.filter((x) => x.id !== c.id));
                      await load();
                    } else {
                      skipNextLiveRef.current = 0;
                    }
                  }}
                >
                  Skip
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </DataDialog>

      {/* ── + Column: one column at a time, appended to the right ────────── */}
      <DataDialog
        open={dialog === "column"}
        title="Add column"
        hint="Columns append to the right of the sheet. `select` needs its options; `relation` needs its target database."
        onClose={() => setDialog(null)}
      >
        <form onSubmit={onAddColumn} className="data-add-column data-new-form">
          <label className="data-field">
            <span className="data-field__label">Name</span>
            <input
              type="text"
              placeholder="New column name"
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              className="input-field"
              data-dialog-initial
            />
          </label>
          <label className="data-field">
            <span className="data-field__label">Type</span>
            <select
              value={newColType}
              onChange={(e) => setNewColType(e.target.value)}
              className="input-field"
            >
              {columnTypeOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          {newColType === "select" ? (
            <label className="data-field">
              <span className="data-field__label">Options</span>
              <input
                type="text"
                placeholder="Options (comma-separated)"
                value={newColOptions}
                onChange={(e) => setNewColOptions(e.target.value)}
                className="input-field"
              />
            </label>
          ) : null}
          {newColType === "relation" ? (
            <label className="data-field">
              <span className="data-field__label">Related database</span>
              <select
                value={newColRelation}
                onChange={(e) => setNewColRelation(e.target.value)}
                className="input-field"
              >
                <option value="">Select database…</option>
                {domainDbs.map((entry) => (
                  <option key={entry.database.id} value={entry.database.id}>
                    {entry.database.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {colError ? (
            <p className="data-studio__banner data-studio__banner--error" role="alert">{colError}</p>
          ) : null}
          <div className="data-dialog__actions">
            <Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
            <Button type="submit" variant="primary">Add column</Button>
          </div>
        </form>
      </DataDialog>
    </div>
  );
}

/** The monochrome mark a column wears in the header, one per type. */
const COLUMN_MARKER: Record<string, string> = {
  text: "Aa",
  number: "#",
  date: "◷",
  select: "▾",
  checkbox: "☑",
  relation: "↗",
  file: "⊞",
};

/**
 * One cell of the sheet.
 *
 * At rest it is text, not an input: a table of forty rows is read far more often
 * than it is edited, and forty live inputs is forty boxes of chrome around the
 * thing the operator came to read. A click turns this one cell into an input
 * with a single `--primary` ring; **Enter** or **blur** commits it, and only when
 * the value actually changed — the page's old per-keystroke write is what made
 * typing a payee six vault writes and six reloads. **Escape** puts the old value
 * back.
 *
 * `select` commits on change (there is no half-typed choice), and `checkbox`
 * toggles in one click with no edit mode at all.
 */
function SheetCell({
  row,
  column,
  value,
  onCommit,
  onFile,
  onClearFile,
  thumbs,
}: {
  row: DatabaseRow;
  column: DatabaseColumn;
  value: unknown;
  onCommit: (value: string | boolean) => void;
  onFile?: (file: File) => void;
  /** Clear a `file` cell; the row keeps its other cells. */
  onClearFile?: () => void;
  /** The pictures behind `file` cells; unused by every other column type. */
  thumbs?: FileThumbs;
}) {
  const asText = value == null ? "" : String(value);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(asText);
  /**
   * Enter, Escape and the blur that follows either must commit only once.
   *
   * The caret is taken by `autoFocus`, not by an effect: React focuses an
   * `autoFocus` input in the commit phase, so the value is focused before a paint
   * — and before any blur the operator's next click can cause. A passive effect
   * runs after paint, which is a window in which a fast second click blurs
   * nothing and leaves the editor open.
   */
  const settled = useRef(false);
  /** The live editor, so the commit reads what is in the box right now — a
   *  draft state lags by one keystroke when a composition is in flight. */
  const inputRef = useRef<HTMLInputElement | null>(null);

  function begin() {
    settled.current = false;
    setDraft(asText);
    setEditing(true);
  }

  function commit(rawValue?: string) {
    if (settled.current) return;
    settled.current = true;
    const nextValue = rawValue ?? draft;
    setEditing(false);
    if (nextValue === asText) return;
    onCommit(nextValue);
  }

  function cancel() {
    settled.current = true;
    setDraft(asText);
    setEditing(false);
  }

  if (column.type === "checkbox") {
    return (
      <label className="db-check">
        <input
          type="checkbox"
          checked={Boolean(value)}
          aria-label={column.name}
          onChange={(event) => onCommit(event.target.checked)}
        />
      </label>
    );
  }

  if (column.type === "file") {
    return (
      <FileCell
        relPath={value ? String(value) : null}
        onFile={onFile}
        onClear={onClearFile}
        thumbs={thumbs}
      />
    );
  }

  if (column.type === "select") {
    if (editing) {
      return (
        <select
          className="db-cell__input db-cell__input--select"
          aria-label={column.name}
          autoFocus
          value={asText}
          onChange={(event) => {
            settled.current = true;
            setEditing(false);
            onCommit(event.target.value);
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setEditing(false);
            }
          }}
        >
          <option value="">—</option>
          {(column.options ?? []).map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      );
    }
    return (
      <button
        type="button"
        className="db-cell db-cell--select"
        data-cell-editable
        aria-label={`${column.name}: ${asText || "empty"}`}
        onClick={begin}
      >
        {asText ? (
          <span className={`db-pill ${pillTone(asText)}`}>{asText}</span>
        ) : (
          <span className="db-cell__empty">—</span>
        )}
      </button>
    );
  }

  if (editing) {
    const inputType =
      column.type === "number" ? "number" : column.type === "date" ? "date" : "text";
    return (
      <input
        ref={inputRef}
        type={inputType}
        className="db-cell__input"
        aria-label={column.name}
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit(event.currentTarget.value);
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
      />
    );
  }

  const tone =
    column.type === "number"
      ? " db-cell--number"
      : column.type === "date"
        ? " db-cell--date"
        : "";
  return (
    <button
      type="button"
      className={`db-cell${tone}`}
      data-cell-editable
      aria-label={`${column.name}: ${asText || "empty"}`}
      onClick={begin}
    >
      {asText ? (
        <span className="db-cell__text" title={asText}>{asText}</span>
      ) : (
        <span className="db-cell__empty">—</span>
      )}
    </button>
  );
}

/**
 * The one state word a `select` pill may colour: green for done/active, amber
 * for waiting, blue for in-review. Anything else stays neutral, because colour
 * on this page means state and nothing else.
 */
function pillTone(value: string): string {
  const word = value.trim().toLowerCase();
  if (["done", "active", "paid", "complete", "completed", "approved"].includes(word)) {
    return "db-pill--green";
  }
  if (["blocked", "overdue", "failed", "paused"].includes(word)) {
    return "db-pill--amber";
  }
  if (["review", "in review", "pending"].includes(word)) {
    return "db-pill--blue";
  }
  return "";
}

function IngestSection({ slug, dbId, meta, ingestBatches, onReload }: {
  slug: string;
  dbId: string;
  meta: DatabaseMeta;
  ingestBatches: IngestBatch[];
  onReload: () => void;
}) {
  const [rows, setRows] = useState<Record<string, IngestRow[]>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const next: Record<string, IngestRow[]> = {};
      for (const batch of ingestBatches) {
        const res = await api().ingestListRows(slug, batch.id);
        if (res.ok) {
          next[batch.id] = res.value as IngestRow[];
        }
      }
      setRows(next);
    })();
  }, [ingestBatches, slug]);

  async function onAccept(batchId: string, rowIds?: string[]) {
    const res = await api().ingestAccept(slug, batchId, rowIds);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    // Accept posts the rows it can and reports the ones it refused. Saying
    // nothing here would leave a row sitting `proposed` while the screen reads
    // as if the whole batch landed.
    const failed = res.value.failed;
    setError(
      failed.length === 0
        ? null
        : `Accepted ${res.value.accepted} row${res.value.accepted === 1 ? "" : "s"}; ${failed.length} could not be posted: ${failed[0]!.error}`,
    );
    onReload();
  }

  async function onReject(batchId: string, rowIds?: string[]) {
    const res = await api().ingestReject(slug, batchId, rowIds);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onReload();
  }

  // Nothing staged is nothing to review: the panel is not drawn at all, rather
  // than left as a line of grey type at the bottom of a clean table.
  if (ingestBatches.length === 0) return null;

  return (
    <section className="data-studio__panel ingest-section" data-testid="db-ingest">
      <div className="data-studio__panel-head">
        <h2>Ingest</h2>
      </div>
      {error ? <p className="data-studio__banner data-studio__banner--error" role="alert">{error}</p> : null}
      {ingestBatches.map((batch) => (
        <div key={batch.id} className="ingest-batch">
          <p className="muted">{batch.fingerprint.slice(0, 16)}… ({batch.sourceKind})</p>
          <div className="data-studio__table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                {meta.columns.map((col) => (
                  <th key={col.id}>{col.name}</th>
                ))}
                <th>Duplicate</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(rows[batch.id] ?? []).filter((r) => r.status === "proposed").map((row) => (
                <tr key={row.id}>
                  {meta.columns.map((col) => (
                    <td key={col.id}>
                      <input
                        className="data-cell-input"
                        value={String(row.cells[col.id] ?? "")}
                        onChange={(e) => {
                          const next = { ...row, cells: { ...row.cells, [col.id]: e.target.value } };
                          setRows((prev) => ({
                            ...prev,
                            [batch.id]: (prev[batch.id] ?? []).map((r) =>
                              r.id === row.id ? next : r,
                            ),
                          }));
                        }}
                        onBlur={(e) => {
                          void api().ingestEditRow(slug, batch.id, row.id, {
                            ...row.cells,
                            [col.id]: e.target.value,
                          });
                        }}
                      />
                    </td>
                  ))}
                  <td>{row.duplicate ? "Yes" : ""}</td>
                  <td>
                    <Button onClick={() => onAccept(batch.id, [row.id])}>Accept</Button>
                    <Button destructive onClick={() => onReject(batch.id, [row.id])}>Reject</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <div className="ingest-batch__actions">
            <Button onClick={() => onAccept(batch.id)}>Accept all</Button>
            <Button destructive onClick={() => onReject(batch.id)}>Reject all</Button>
          </div>
        </div>
      ))}
    </section>
  );
}

/**
 * A `file` cell: the stored picture, the path it lives under, and the picker.
 *
 * The rows table is not paginated — every row renders — so the picture is asked
 * for only when this cell is in view inside the table's scroll box, four reads
 * at a time and once per path (see `useDatabaseFileThumbs`). Main answers with a
 * resized JPEG, never the original.
 *
 * The picker is a quiet `Attach` / `Replace` key over a visually hidden
 * `<input type="file">`: the native control's own chrome in every row is the
 * loudest thing the table had. An empty cell is that key alone. A filled cell
 * whose picture cannot be drawn — a file deleted from the vault, a PDF, bytes
 * that will not decode — falls back to the plain muted path, silently; a column
 * of error banners would be worse than the path it already had.
 */
function FileCell({
  relPath,
  onFile,
  onClear,
  thumbs,
}: {
  relPath: string | null;
  onFile?: (file: File) => void;
  onClear?: () => void;
  thumbs?: FileThumbs;
}) {
  const holder = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const observe = thumbs?.observe;
  useEffect(() => {
    const el = holder.current;
    if (!el || !relPath || !observe) return;
    return observe(el, relPath);
  }, [observe, relPath]);
  const thumb = relPath && thumbs ? thumbs.urlFor(relPath) : undefined;
  return (
    <div className="data-cell-file" ref={holder}>
      {thumb ? <img className="data-cell-file__thumb" src={thumb} alt="" /> : null}
      {relPath ? (
        <span className="data-cell-file__path muted" title={relPath}>
          {relPath}
        </span>
      ) : null}
      <button
        type="button"
        className="data-cell-file__pick"
        onClick={() => input.current?.click()}
      >
        {relPath ? "Replace" : "Attach"}
      </button>
      {relPath && onClear ? (
        <button
          type="button"
          className="data-cell-file__clear"
          aria-label="Remove file"
          title="Remove file"
          onClick={onClear}
        >
          ×
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        className="data-cell-file__input"
        tabIndex={-1}
        aria-label="Choose a file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && onFile) onFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}
