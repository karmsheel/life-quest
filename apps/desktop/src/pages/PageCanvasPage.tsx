import "@/styles/data.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type {
  PageBlock,
  PageBlockKind,
  PageRecord,
  DatabaseListEntry,
  DatabaseRow,
  BudgetVsActualReport,
  NetWorthReport,
  ScenarioCompareReport,
  ScriptRunResult,
  SavedView,
  Pin,
} from "@lifequest/vault-core";
import {
  METRIC_AGGS,
  CHART_TYPES,
  deadlinePressureGoals,
  daysUntilDeadline,
  todayLocalIso as localIsoDate,
  BASE_AREA_SLUG,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useVault } from "@/state/VaultProvider";
import { useLiveData } from "@/state/LiveDataProvider";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ViewCard } from "@/components/ui/ViewCard";
import { DataDialog } from "@/components/data/DataDialog";
import {
  DatabaseGlyph,
  DatabaseGlyphPicker,
  resolveDatabaseGlyphId,
} from "@/components/data/DatabaseGlyph";
import { LiveMarkdownEditor } from "@/components/documents/LiveMarkdownEditor";
import { HtmlArtifactFrame } from "@/components/pages/HtmlArtifactFrame";

type ScriptRunState =
  | { running: true }
  | { running: false; result: ScriptRunResult }
  | { running: false; error: string };

const BLOCK_LABELS: Record<PageBlockKind, string> = {
  html: "HTML artifact",
  markdown: "Markdown",
  "bound-table": "Bound table",
  metric: "Metric",
  chart: "Chart",
  "view-ref": "Saved view",
  "date-range": "Date range",
  script: "SQL script",
  "goal-progress": "Goal progress",
  deadline: "Deadline",
  "budget-vs-actual": "Budget vs actual",
  "net-worth": "Net worth",
  "scenario-compare": "Scenario compare",
};

const BLOCK_CATALOG: ReadonlyArray<{
  group: string;
  items: ReadonlyArray<{ kind: PageBlockKind; label: string; hint: string }>;
}> = [
  {
    group: "Content & Artifacts",
    items: [
      {
        kind: "html",
        label: "HTML artifact",
        hint: "Sandboxed HTML/CSS/JS card with theme tokens and optional live SQL.",
      },
      {
        kind: "markdown",
        label: "Markdown",
        hint: "Formatted prose edited inline with LiveMarkdownEditor.",
      },
      {
        kind: "date-range",
        label: "Date range",
        hint: "One page-wide date filter for tables, metrics, and charts.",
      },
    ],
  },
  {
    group: "Live Data",
    items: [
      {
        kind: "bound-table",
        label: "Bound table",
        hint: "Live rows from any database in this area.",
      },
      {
        kind: "metric",
        label: "Metric",
        hint: "Sum, count, or latest value from a database column.",
      },
      {
        kind: "chart",
        label: "Chart",
        hint: "Themed bar or line chart bound to a database.",
      },
      {
        kind: "view-ref",
        label: "Saved view",
        hint: "Embed an existing saved dashboard view.",
      },
      {
        kind: "script",
        label: "SQL script",
        hint: "Read-only SQLite query or operator fetch block.",
      },
    ],
  },
  {
    group: "Life & Finance",
    items: [
      {
        kind: "goal-progress",
        label: "Goal progress",
        hint: "Open goals and target progress for this area.",
      },
      {
        kind: "deadline",
        label: "Deadline",
        hint: "Upcoming goal deadlines ordered soonest first.",
      },
      {
        kind: "budget-vs-actual",
        label: "Budget vs actual",
        hint: "Finance kit planned vs spent breakdown.",
      },
      {
        kind: "net-worth",
        label: "Net worth",
        hint: "Finance kit balances across accounts and holdings.",
      },
      {
        kind: "scenario-compare",
        label: "Scenario compare",
        hint: "Compare Finance kit assumption sets over time.",
      },
    ],
  },
];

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

function genId(): string {
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(cellText).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function formatNumber(n: number): string {
  return Number.isInteger(n)
    ? n.toLocaleString("en-US")
    : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function rowDate(row: DatabaseRow, dateColumnIds: string[]): string | null {
  for (const id of dateColumnIds) {
    const v = row.cells?.[id];
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  }
  return row.createdAt ? row.createdAt.slice(0, 10) : null;
}

function filterRowsByDate(
  rows: DatabaseRow[],
  start: string | null,
  end: string | null,
  dateColumnIds: string[] = [],
): DatabaseRow[] {
  if (!start && !end) return rows;
  return rows.filter((r) => {
    const dateStr = rowDate(r, dateColumnIds);
    if (!dateStr) return false;
    if (start && dateStr < start) return false;
    if (end && dateStr > end) return false;
    return true;
  });
}

function computeMetric(
  rows: DatabaseRow[],
  columnId: string,
  agg: string,
): number | null {
  if (agg === "count") {
    return rows.filter((r) => {
      const v = r.cells?.[columnId];
      return v !== null && v !== undefined && v !== "";
    }).length;
  }
  const vals = rows
    .map((r) => r.cells?.[columnId])
    .filter((v) => typeof v === "number" && Number.isFinite(v)) as number[];
  if (vals.length === 0) return null;
  if (agg === "sum") return vals.reduce((a, b) => a + b, 0);
  return vals[vals.length - 1] ?? null;
}

function ScriptRunOutput({ result }: { result: ScriptRunResult }) {
  return (
    <div className="page-block__script-output">
      {result.warnings.length > 0 ? (
        <p className="page-block__note">{result.warnings.join(" · ")}</p>
      ) : null}
      {result.queries.map((q, i) => (
        <div key={`q${i}`} className="page-block__script-query">
          <p className="page-block__sql-echo">{q.sql}</p>
          {q.columns.length === 0 ? (
            <p className="page-block__empty">No columns returned.</p>
          ) : (
            <div className="page-sheet__scroll">
              <table className="page-block__table">
                <thead>
                  <tr>
                    {q.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {q.rows.map((row, ri) => (
                    <tr key={`r${ri}`}>
                      {row.map((cell, ci) => (
                        <td key={`c${ci}`}>{cellText(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {q.rows.length === 0 ? <p className="page-block__empty">No rows.</p> : null}
        </div>
      ))}
      {result.fetches.map((f, i) => (
        <div key={`f${i}`} className="page-block__script-fetch">
          <p className="page-block__sql-echo">
            {f.url} — HTTP {f.status}
          </p>
          <pre className="page-block__script-body">{f.body}</pre>
        </div>
      ))}
      {result.queries.length === 0 && result.fetches.length === 0 ? (
        <p className="page-block__empty">Nothing returned.</p>
      ) : null}
    </div>
  );
}

/**
 * Themed inline SVG chart: every stroke and fill reads CSS variables so bars,
 * lines, gridlines, and axis ticks stay crisp in Forge and Nous, day and night.
 */
function ChartSvg({
  rows,
  xCol,
  yCol,
  chartType,
}: {
  rows: DatabaseRow[];
  xCol: string;
  yCol: string;
  chartType: "bar" | "line";
}) {
  const W = 640;
  const H = 240;
  const padLeft = 52;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 34;

  const data = rows
    .map((r) => ({
      x: cellText(r.cells?.[xCol]),
      y: Number(r.cells?.[yCol]) || 0,
    }))
    .filter((d) => d.x !== "");

  if (data.length === 0) {
    return <p className="page-block__empty">No data in range.</p>;
  }

  const values = data.map((d) => d.y);
  const rawMin = Math.min(0, ...values);
  const rawMax = Math.max(0, ...values);
  const span = rawMax - rawMin || 1;
  const plotW = W - padLeft - padRight;
  const plotH = H - padTop - padBottom;
  const bw = plotW / data.length;

  const yPos = (val: number) => padTop + ((rawMax - val) / span) * plotH;
  const zeroY = yPos(0);

  const pts = data.map((d, i) => ({
    x: padLeft + i * bw + bw / 2,
    y: yPos(d.y),
    label: d.x,
    val: d.y,
  }));

  const ticks = [rawMax, rawMin + span / 2, rawMin];
  const labelStride = Math.max(1, Math.ceil(data.length / 10));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="page-chart"
      role="img"
      aria-label={`${chartType} chart`}
    >
      {ticks.map((t, idx) => {
        const ty = yPos(t);
        return (
          <g key={`tick-${idx}`}>
            <line
              x1={padLeft}
              y1={ty}
              x2={W - padRight}
              y2={ty}
              className="page-chart__grid"
            />
            <text
              x={padLeft - 8}
              y={ty + 3.5}
              textAnchor="end"
              className="page-chart__tick"
            >
              {Math.abs(t) >= 1000 ? `${(t / 1000).toFixed(1)}k` : Math.round(t)}
            </text>
          </g>
        );
      })}
      <line
        x1={padLeft}
        y1={zeroY}
        x2={W - padRight}
        y2={zeroY}
        className="page-chart__axis"
      />
      {chartType === "bar" ? (
        pts.map((pt, i) => {
          const barW = Math.max(6, Math.min(44, bw * 0.64));
          const top = Math.min(pt.y, zeroY);
          const barH = Math.max(2, Math.abs(zeroY - pt.y));
          return (
            <rect
              key={`b${i}`}
              x={pt.x - barW / 2}
              y={top}
              width={barW}
              height={barH}
              rx={2}
              className={pt.val < 0 ? "page-chart__bar page-chart__bar--neg" : "page-chart__bar"}
            >
              <title>{`${pt.label}: ${formatNumber(pt.val)}`}</title>
            </rect>
          );
        })
      ) : (
        <>
          <polyline
            fill="none"
            points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
            className="page-chart__line"
          />
          {pts.map((pt, i) => (
            <circle key={`c${i}`} cx={pt.x} cy={pt.y} r={3.5} className="page-chart__dot">
              <title>{`${pt.label}: ${formatNumber(pt.val)}`}</title>
            </circle>
          ))}
        </>
      )}
      {pts.map((pt, i) =>
        i % labelStride === 0 || i === pts.length - 1 ? (
          <text
            key={`l${i}`}
            x={pt.x}
            y={H - 10}
            textAnchor="middle"
            className="page-chart__label"
          >
            {pt.label.length > 10 ? `${pt.label.slice(0, 9)}…` : pt.label}
          </text>
        ) : null,
      )}
    </svg>
  );
}

export default function PageCanvasPage() {
  const { slug, pageId } = useParams<{ slug: string; pageId: string }>();
  const navigate = useNavigate();
  const { snapshot } = useVault();
  const live = useLiveData();

  const [page, setPage] = useState<PageRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [blocks, setBlocks] = useState<PageBlock[]>([]);
  const [dirty, setDirty] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [configOpen, setConfigOpen] = useState<Record<string, boolean>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [glyphPickerOpen, setGlyphPickerOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const [installedKits, setInstalledKits] = useState<string[] | null>(null);
  const [usdZarRate, setUsdZarRate] = useState<number | null>(null);
  const [assumptionSets, setAssumptionSets] = useState<Array<{ id: string; name: string }>>([]);
  const [budgetReport, setBudgetReport] = useState<BudgetVsActualReport | null>(null);
  const [netWorthReport, setNetWorthReport] = useState<NetWorthReport | null>(null);
  const [scenarioReport, setScenarioReport] = useState<ScenarioCompareReport | null>(null);

  const [dbs, setDbs] = useState<DatabaseListEntry[]>([]);
  const [views, setViews] = useState<SavedView[]>([]);
  const [rowsByDb, setRowsByDb] = useState<Record<string, DatabaseRow[]>>({});
  const [scriptRuns, setScriptRuns] = useState<Record<string, ScriptRunState>>({});
  const [boardPins, setBoardPins] = useState<Pin[]>([]);
  const [boardLocked, setBoardLocked] = useState(false);

  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const areaName = useMemo(() => {
    if (!slug) return "";
    return snapshot?.domains.find((d) => d.slug === slug)?.meta.name ?? slug;
  }, [snapshot?.domains, slug]);

  const loadRows = useCallback(
    async (dbId: string, opts?: { force?: boolean }) => {
      if (!slug || !dbId) return;
      if (!opts?.force && rowsByDb[dbId]) return;
      const res = await api().dbListRows(slug, dbId);
      if (res.ok) {
        setRowsByDb((prev) => ({ ...prev, [dbId]: res.value as DatabaseRow[] }));
      }
    },
    [slug, rowsByDb],
  );

  const loadPage = useCallback(async () => {
    if (!slug || !pageId) return;
    const res = await api().pageGet(slug, pageId);
    if (res.ok) {
      const p = res.value as PageRecord;
      setPage(p);
      setTitle(p.title);
      setBlocks(p.blocks);
      setDirty(false);
      setError(null);
      const dbIds = p.blocks
        .map((b) => ("databaseId" in b ? b.databaseId : null))
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      for (const dbId of [...new Set(dbIds)]) {
        const rowsRes = await api().dbListRows(slug, dbId);
        if (rowsRes.ok) {
          setRowsByDb((prev) => ({ ...prev, [dbId]: rowsRes.value as DatabaseRow[] }));
        }
      }
    } else {
      setError(res.error);
      setPage(null);
    }
  }, [slug, pageId]);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const loadAreaMeta = useCallback(async () => {
    if (!slug) return;
    const [dbRes, kitRes, viewRes, pinsRes] = await Promise.all([
      api().dbList(slug),
      api().kitList(slug),
      api().viewList(slug),
      api().pinsList(slug),
    ]);
    if (dbRes.ok) setDbs(dbRes.value as DatabaseListEntry[]);
    if (viewRes.ok) setViews(viewRes.value as SavedView[]);
    if (pinsRes.ok) {
      const read = pinsRes.value as { pins: Pin[]; locked?: boolean };
      setBoardPins(read.pins ?? []);
      setBoardLocked(Boolean(read.locked));
    }
    if (kitRes.ok) {
      const kits = kitRes.value as string[];
      setInstalledKits(kits);
      if (kits.includes("finance")) {
        const [rowsRes, settingsRes] = await Promise.all([
          api().dbListRows("financial", "finance:assumption-sets"),
          api().kitFinanceSettings(),
        ]);
        if (rowsRes.ok) {
          setAssumptionSets(
            (rowsRes.value as Array<{ id: string; cells: Record<string, unknown> }>).map((r) => ({
              id: r.id,
              name: String(r.cells.name ?? r.id),
            })),
          );
        }
        if (settingsRes.ok && settingsRes.value) {
          const settings = settingsRes.value as { usdZarRate?: number | null };
          setUsdZarRate(typeof settings.usdZarRate === "number" ? settings.usdZarRate : null);
        }
        for (const dbId of ["finance:accounts", "finance:holdings", "finance:budgets"]) {
          const extra = await api().dbListRows("financial", dbId);
          if (extra.ok) {
            setRowsByDb((prev) => ({ ...prev, [dbId]: extra.value as DatabaseRow[] }));
          }
        }
      }
    } else {
      setInstalledKits([]);
    }
  }, [slug]);

  useEffect(() => {
    void loadAreaMeta();
  }, [loadAreaMeta]);

  const hasBudgetBlock = blocks.some((b) => b.kind === "budget-vs-actual");
  const hasNetWorthBlock = blocks.some((b) => b.kind === "net-worth");
  const scenarioBlock = blocks.find((b) => b.kind === "scenario-compare") as
    | { assumptionSetId: string; compareSetId?: string | null }
    | undefined;

  const loadFinanceReports = useCallback(async () => {
    if (!installedKits?.includes("finance")) return;
    const asOf = localIsoDate();
    if (hasBudgetBlock) {
      const res = await api().financeBudgetVsActual(asOf);
      if (res.ok) setBudgetReport(res.value as BudgetVsActualReport);
    }
    if (hasNetWorthBlock) {
      const res = await api().financeNetWorth(asOf);
      if (res.ok) setNetWorthReport(res.value as NetWorthReport);
    }
    if (scenarioBlock?.assumptionSetId) {
      const res = await api().financeScenarioCompare({
        asOf,
        assumptionSetId: scenarioBlock.assumptionSetId,
        compareSetId: scenarioBlock.compareSetId ?? null,
      });
      if (res.ok) setScenarioReport(res.value as ScenarioCompareReport);
    }
  }, [
    installedKits,
    hasBudgetBlock,
    hasNetWorthBlock,
    scenarioBlock?.assumptionSetId,
    scenarioBlock?.compareSetId,
  ]);

  useEffect(() => {
    void loadFinanceReports();
  }, [loadFinanceReports]);

  // Live updates: refresh rows, reports, and (if clean) the page itself when companion writes.
  useEffect(() => {
    if (live === 0 || !slug) return;
    if (!dirtyRef.current) {
      void loadPage();
    }
    void loadAreaMeta();
    void loadFinanceReports();
  }, [live]);

  async function onRunScript(blockId: string, source: string) {
    if (!slug) return;
    setScriptRuns((prev) => ({ ...prev, [blockId]: { running: true } }));
    try {
      const res = await api().scriptRun({ domainSlug: page?.domainSlug ?? slug, source });
      if (res.ok) {
        setScriptRuns((prev) => ({
          ...prev,
          [blockId]: { running: false, result: res.value as ScriptRunResult },
        }));
      } else {
        setScriptRuns((prev) => ({ ...prev, [blockId]: { running: false, error: res.error } }));
      }
    } catch (e) {
      setScriptRuns((prev) => ({
        ...prev,
        [blockId]: { running: false, error: e instanceof Error ? e.message : "Run failed" },
      }));
    }
  }

  function setBlock(id: string, patch: Partial<PageBlock>) {
    setBlocks((prev) => prev.map((b) => (b.id === id ? ({ ...b, ...patch } as PageBlock) : b)));
    setDirty(true);
    setNotice(null);
  }

  function moveBlock(index: number, delta: -1 | 1) {
    setBlocks((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      if (item) copy.splice(nextIndex, 0, item);
      return copy;
    });
    setDirty(true);
    setNotice(null);
  }

  function removeBlock(id: string) {
    setBlocks((prev) => prev.filter((b) => b.id !== id));
    setDirty(true);
    setNotice(null);
  }

  function addBlockOfKind(kind: PageBlockKind) {
    const id = genId();
    let created: PageBlock;
    if (kind === "markdown") {
      created = { id, kind: "markdown", markdown: "" };
    } else if (kind === "date-range") {
      created = { id, kind: "date-range", start: null, end: null };
    } else if (kind === "bound-table") {
      const firstDb = dbs[0]?.database.id ?? "";
      created = { id, kind: "bound-table", databaseId: firstDb };
      if (firstDb) void loadRows(firstDb);
    } else if (kind === "metric") {
      const firstDb = dbs[0]?.database;
      const numCol =
        firstDb?.columns.find((c) => c.type === "number")?.id ??
        firstDb?.columns[0]?.id ??
        "";
      created = {
        id,
        kind: "metric",
        databaseId: firstDb?.id ?? "",
        columnId: numCol,
        agg: "sum",
      };
      if (firstDb?.id) void loadRows(firstDb.id);
    } else if (kind === "chart") {
      const firstDb = dbs[0]?.database;
      const xCol = firstDb?.columns[0]?.id ?? "";
      const yCol =
        firstDb?.columns.find((c) => c.type === "number")?.id ??
        firstDb?.columns[1]?.id ??
        xCol;
      created = {
        id,
        kind: "chart",
        chartType: "bar",
        databaseId: firstDb?.id ?? "",
        xColumnId: xCol,
        yColumnId: yCol,
      };
      if (firstDb?.id) void loadRows(firstDb.id);
    } else if (kind === "view-ref") {
      created = { id, kind: "view-ref", viewId: views[0]?.id ?? "" };
    } else if (kind === "scenario-compare") {
      created = {
        id,
        kind: "scenario-compare",
        assumptionSetId: assumptionSets[0]?.id ?? "",
        compareSetId: null,
      };
    } else if (kind === "script") {
      created = { id, kind: "script", name: "Query", source: "" };
    } else if (kind === "html") {
      created = {
        id,
        kind: "html",
        title: "HTML artifact",
        height: 260,
        html: `<div style="display:grid;gap:10px;">
  <h3 style="margin:0;font-size:0.95rem;">Live artifact</h3>
  <p style="margin:0;color:var(--muted-foreground);font-size:0.85rem;">
    Use CSS tokens like <code>var(--primary)</code> and optional SQL via <code>window.LIFEQUEST_DATA</code>.
  </p>
</div>`,
      };
    } else {
      created = { id, kind } as PageBlock;
    }

    setBlocks((prev) => (kind === "date-range" ? [created, ...prev] : [...prev, created]));
    setDirty(true);
    setNotice(null);
    setAddOpen(false);
    // Open configuration immediately for blocks that need a source or editor.
    if (
      kind === "bound-table" ||
      kind === "metric" ||
      kind === "chart" ||
      kind === "view-ref" ||
      kind === "script" ||
      kind === "html" ||
      kind === "scenario-compare"
    ) {
      setConfigOpen((prev) => ({ ...prev, [id]: true }));
    }
  }

  const onSave = useCallback(async () => {
    if (!slug || !pageId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api().pageUpdate(slug, pageId, { title, blocks });
      if (!res.ok) {
        setError(res.error);
      } else {
        setDirty(false);
        setNotice("Saved");
        await loadPage();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }, [slug, pageId, title, blocks, loadPage]);

  // Ctrl+S / Cmd+S saves immediately when dirty.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!busy) void onSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onSave]);

  async function onPickGlyph(icon: string | null) {
    setGlyphPickerOpen(false);
    if (!slug || !pageId) return;
    const res = await api().pageUpdate(slug, pageId, { icon });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.value.applied) {
      setPage(res.value.page);
    }
  }

  const isPinnedToAreaBoard = useMemo(
    () =>
      Boolean(
        slug &&
          pageId &&
          boardPins.some(
            (p) => p.kind === "page" && p.domainSlug === slug && p.pageId === pageId,
          ),
      ),
    [boardPins, slug, pageId],
  );

  async function onToggleDashboardPin() {
    if (!slug || !pageId) return;
    if (boardLocked) {
      setError(`The ${areaName} Dashboard is locked. Unlock it to change pins.`);
      return;
    }
    setError(null);
    const pinId = `page:${slug}:${pageId}`;
    const nextPins: Pin[] = isPinnedToAreaBoard
      ? boardPins.filter(
          (p) => !(p.kind === "page" && p.domainSlug === slug && p.pageId === pageId),
        )
      : [...boardPins, { id: pinId, kind: "page", domainSlug: slug, pageId }];
    const res = await api().pinsSet(slug, nextPins);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setBoardPins(nextPins);
    setNotice(isPinnedToAreaBoard ? "Unpinned from Dashboard" : `Pinned to ${areaName} Dashboard`);
  }

  async function onDeletePage() {
    if (!slug || !pageId) return;
    setDeleteConfirmOpen(false);
    const res = await api().pageDelete(slug, pageId);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    navigate("/pages");
  }

  async function onInstallFinanceKit() {
    setError(null);
    const res = await api().kitInstallFinance();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    await loadAreaMeta();
    await loadFinanceReports();
  }

  if (!slug || !pageId) {
    return <p className="pages-studio__banner pages-studio__banner--error">Missing page parameters.</p>;
  }
  if (error && !page) {
    return (
      <div className="page-content page-canvas">
        <p className="pages-studio__banner pages-studio__banner--error" role="alert">
          {error}
        </p>
        <Link to="/pages" className="page-head__back">
          ← Back to Pages
        </Link>
      </div>
    );
  }
  if (!page) {
    return (
      <div className="page-content page-canvas">
        <p className="muted">Loading page…</p>
      </div>
    );
  }

  const dateRange = blocks.find((b) => b.kind === "date-range") as
    | Extract<PageBlock, { kind: "date-range" }>
    | undefined;
  const hasDateRange = Boolean(dateRange);
  const hasHtmlArtifact = blocks.some((b) => b.kind === "html");
  const isKitPage = page.id.startsWith("finance-");
  const resolvedGlyph = resolveDatabaseGlyphId(
    title || page.title,
    page.id,
    page.icon ?? (hasHtmlArtifact ? "chip" : undefined),
  );

  // Scope goals/deadlines to the page's own area (or all areas on the base Life area).
  const areaGoals = (snapshot?.goals ?? []).filter((g) => {
    if (g.status !== "open") return false;
    if (slug === BASE_AREA_SLUG) return true;
    return g.domainSlug === slug;
  });

  function isConfiguring(blockId: string): boolean {
    return editMode || Boolean(configOpen[blockId]);
  }

  function toggleConfig(blockId: string) {
    setConfigOpen((prev) => ({ ...prev, [blockId]: !prev[blockId] }));
  }

  function renderBlockChrome(
    block: PageBlock,
    index: number,
    opts?: {
      label?: string;
      configurable?: boolean;
      extraActions?: React.ReactNode;
      quiet?: boolean;
    },
  ) {
    const label = opts?.label ?? BLOCK_LABELS[block.kind] ?? block.kind;
    const configurable = opts?.configurable ?? false;
    const showControls = editMode || Boolean(configOpen[block.id]);
    return (
      <div
        className={
          opts?.quiet && !showControls
            ? "page-block__head page-block__head--quiet"
            : "page-block__head"
        }
      >
        <span className="page-block__kind">{label}</span>
        <div className="page-block__actions">
          {opts?.extraActions}
          {configurable ? (
            <button
              type="button"
              className="page-block__action"
              aria-pressed={Boolean(configOpen[block.id])}
              onClick={() => toggleConfig(block.id)}
            >
              {configOpen[block.id] ? "Done" : "Configure"}
            </button>
          ) : null}
          {showControls ? (
            <>
              <button
                type="button"
                className="page-block__action"
                aria-label={`Move ${label} up`}
                disabled={index === 0}
                onClick={() => moveBlock(index, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="page-block__action"
                aria-label={`Move ${label} down`}
                disabled={index === blocks.length - 1}
                onClick={() => moveBlock(index, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="page-block__remove"
                onClick={() => removeBlock(block.id)}
              >
                Remove
              </button>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="page-content page-canvas" data-edit-mode={editMode ? "true" : "false"}>
      <header className="page-head">
        <nav className="page-head__crumbs" aria-label="Breadcrumb">
          <button
            type="button"
            className="page-head__back"
            onClick={() => navigate("/pages")}
          >
            ← Pages
          </button>
          <span className="page-head__sep" aria-hidden="true">/</span>
          <span className="page-head__area">{areaName}</span>
        </nav>

        <div className="page-head__row">
          <div className="page-head__identity">
            <div className="page-head__glyph-wrap">
              <button
                type="button"
                className="page-head__glyph"
                aria-label={`Change glyph for ${title || page.title}`}
                aria-haspopup="true"
                aria-expanded={glyphPickerOpen}
                onClick={() => setGlyphPickerOpen((v) => !v)}
              >
                <DatabaseGlyph
                  icon={page.icon ?? (hasHtmlArtifact ? "chip" : null)}
                  name={title || page.title}
                  databaseId={page.id}
                  size={20}
                />
              </button>
              {glyphPickerOpen ? (
                <DatabaseGlyphPicker
                  icon={page.icon ?? null}
                  resolved={resolvedGlyph}
                  onPick={(icon) => void onPickGlyph(icon)}
                  onClose={() => setGlyphPickerOpen(false)}
                />
              ) : null}
            </div>

            <div className="page-head__titles">
              <div className="page-head__title-line">
                {editingTitle ? (
                  <input
                    type="text"
                    autoFocus
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setDirty(true);
                    }}
                    onBlur={() => setEditingTitle(false)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setEditingTitle(false);
                      if (e.key === "Escape") {
                        setTitle(page.title);
                        setEditingTitle(false);
                      }
                    }}
                    className="page-canvas__title-input"
                    aria-label="Page title"
                  />
                ) : (
                  <h1
                    className="page-head__title"
                    title="Click to rename page"
                    onClick={() => setEditingTitle(true)}
                  >
                    {title || "Untitled page"}
                  </h1>
                )}
                {hasHtmlArtifact ? (
                  <span className="page-head__badge" data-badge="Artifact">
                    Artifact
                  </span>
                ) : isKitPage ? (
                  <span className="page-head__badge" data-badge="Kit">
                    Kit
                  </span>
                ) : null}
                {dirty ? (
                  <span className="page-head__badge page-head__badge--dirty" data-testid="page-dirty-badge">
                    Unsaved
                  </span>
                ) : null}
              </div>
              <p className="page-head__meta">
                {plural(blocks.length, "block", "blocks")} · Updated {shortDate(page.updatedAt)}
                {notice ? <span className="page-head__notice"> · {notice}</span> : null}
              </p>
            </div>
          </div>

          <div className="page-head__actions">
            <Button
              variant="ghost"
              onClick={() => void onToggleDashboardPin()}
              title={isPinnedToAreaBoard ? `Unpin from ${areaName} Dashboard` : `Pin to ${areaName} Dashboard`}
              data-testid="page-pin-toggle"
            >
              {isPinnedToAreaBoard ? "Pinned" : "Pin to board"}
            </Button>
            <Button
              variant="outline"
              onClick={() => setEditMode((v) => !v)}
              aria-pressed={editMode}
              data-testid="page-edit-toggle"
            >
              {editMode ? "Done editing" : "Edit layout"}
            </Button>
            <Button
              variant="outline"
              onClick={() => setAddOpen(true)}
              data-testid="page-add-block"
            >
              + Add block
            </Button>
            <Button
              variant="primary"
              onClick={() => void onSave()}
              disabled={busy || !dirty}
              data-testid="page-save"
            >
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="ghost"
              destructive
              onClick={() => setDeleteConfirmOpen(true)}
              aria-label="Delete page"
              title="Delete page"
              data-testid="page-delete"
            >
              Delete
            </Button>
          </div>
        </div>
      </header>

      {error ? (
        <p className="pages-studio__banner pages-studio__banner--error" role="alert">
          {error}
        </p>
      ) : null}

      {blocks.length === 0 ? (
        <div className="page-canvas__empty">
          <p className="page-canvas__empty-title">This page is empty.</p>
          <p className="page-canvas__empty-hint">
            Add live tables, charts, markdown notes, or a sandboxed HTML artifact — or ask the
            companion in chat to build this page for you.
          </p>
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            + Add first block
          </Button>
        </div>
      ) : (
        <div className="page-canvas__blocks">
          {blocks.map((block, index) => {
            if (block.kind === "date-range") {
              const b = block as Extract<PageBlock, { kind: "date-range" }>;
              return (
                <section key={b.id} className="page-block page-block--date-bar" data-block-kind="date-range">
                  <div className="page-date-bar">
                    <span className="page-block__kind">Date filter</span>
                    <label className="page-date-bar__field">
                      <span>From</span>
                      <input
                        type="date"
                        className="input-field"
                        value={b.start ?? ""}
                        onChange={(e) => setBlock(b.id, { start: e.target.value || null })}
                      />
                    </label>
                    <label className="page-date-bar__field">
                      <span>To</span>
                      <input
                        type="date"
                        className="input-field"
                        value={b.end ?? ""}
                        onChange={(e) => setBlock(b.id, { end: e.target.value || null })}
                      />
                    </label>
                    {b.start || b.end ? (
                      <Button
                        variant="ghost"
                        onClick={() => setBlock(b.id, { start: null, end: null })}
                      >
                        Clear
                      </Button>
                    ) : null}
                    {editMode ? (
                      <div className="page-date-bar__edit">
                        <button
                          type="button"
                          className="page-block__action"
                          disabled={index === 0}
                          onClick={() => moveBlock(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="page-block__action"
                          disabled={index === blocks.length - 1}
                          onClick={() => moveBlock(index, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="page-block__remove"
                          onClick={() => removeBlock(b.id)}
                        >
                          Remove
                        </button>
                      </div>
                    ) : null}
                  </div>
                </section>
              );
            }

            if (block.kind === "markdown") {
              const b = block as Extract<PageBlock, { kind: "markdown" }>;
              return (
                <section
                  key={b.id}
                  className="page-block page-block--markdown"
                  data-block-kind="markdown"
                >
                  {renderBlockChrome(b, index, { label: "Notes", quiet: true })}
                  <div className="page-block__prose">
                    <LiveMarkdownEditor
                      value={b.markdown}
                      onChange={(next) => setBlock(b.id, { markdown: next })}
                      slug={slug}
                      ariaLabel="Markdown block"
                      placeholder="Write notes, headings, or lists…"
                    />
                  </div>
                </section>
              );
            }

            if (block.kind === "html") {
              const b = block as Extract<PageBlock, { kind: "html" }>;
              const configuring = isConfiguring(b.id);
              return (
                <section
                  key={b.id}
                  className="page-block page-block--html"
                  data-block-kind="html"
                >
                  {renderBlockChrome(b, index, {
                    label: b.title || "HTML artifact",
                    configurable: true,
                    extraActions: b.querySource?.trim() ? (
                      <span className="page-block__pill">Live SQL</span>
                    ) : null,
                  })}
                  {configuring ? (
                    <div className="page-block__config page-block__config--stack">
                      <div className="page-block__config-row">
                        <label className="pages-field">
                          <span className="pages-field__label">Artifact title</span>
                          <input
                            type="text"
                            className="input-field"
                            value={b.title}
                            onChange={(e) => setBlock(b.id, { title: e.target.value })}
                          />
                        </label>
                        <label className="pages-field page-block__height-field">
                          <span className="pages-field__label">Height (px)</span>
                          <input
                            type="number"
                            min={120}
                            max={1600}
                            className="input-field"
                            value={b.height ?? 320}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (Number.isFinite(n)) setBlock(b.id, { height: n });
                            }}
                          />
                        </label>
                      </div>
                      <label className="pages-field">
                        <span className="pages-field__label">
                          Optional read-only SQL query (populates <code>window.LIFEQUEST_DATA</code>)
                        </span>
                        <textarea
                          className="input-field page-block__code"
                          rows={2}
                          placeholder="SELECT * FROM rows WHERE database_id = '...' LIMIT 50"
                          value={b.querySource ?? ""}
                          onChange={(e) => setBlock(b.id, { querySource: e.target.value })}
                        />
                      </label>
                      <label className="pages-field">
                        <span className="pages-field__label">HTML / CSS / JS source</span>
                        <textarea
                          className="input-field page-block__code"
                          rows={7}
                          value={b.html}
                          onChange={(e) => setBlock(b.id, { html: e.target.value })}
                        />
                      </label>
                    </div>
                  ) : null}
                  <HtmlArtifactFrame
                    domainSlug={page.domainSlug}
                    title={b.title || "HTML artifact"}
                    html={b.html}
                    querySource={b.querySource}
                    height={b.height}
                  />
                </section>
              );
            }

            if (block.kind === "bound-table") {
              const b = block as Extract<PageBlock, { kind: "bound-table" }>;
              const dbMeta = dbs.find((d) => d.database.id === b.databaseId)?.database;
              const dateColIds = (dbMeta?.columns ?? [])
                .filter((c) => c.type === "date")
                .map((c) => c.id);
              const rows = filterRowsByDate(
                rowsByDb[b.databaseId] ?? [],
                dateRange?.start ?? null,
                dateRange?.end ?? null,
                dateColIds,
              );
              const configuring = isConfiguring(b.id) || !b.databaseId;
              return (
                <section key={b.id} className="page-block" data-block-kind="bound-table">
                  {renderBlockChrome(b, index, {
                    label: dbMeta ? dbMeta.name : "Bound table",
                    configurable: true,
                    extraActions: dbMeta ? (
                      <>
                        <span className="page-block__pill">
                          {plural(rows.length, "row", "rows")}
                        </span>
                        <Link
                          to={`/data/${slug}/${dbMeta.id}`}
                          className="page-block__link"
                        >
                          Open database →
                        </Link>
                      </>
                    ) : null,
                  })}
                  {configuring ? (
                    <div className="page-block__config">
                      <select
                        className="input-field"
                        aria-label="Select database"
                        value={b.databaseId}
                        onChange={(e) => {
                          setBlock(b.id, { databaseId: e.target.value });
                          void loadRows(e.target.value);
                        }}
                      >
                        <option value="">Select database…</option>
                        {dbs.map((d) => (
                          <option key={d.database.id} value={d.database.id}>
                            {d.database.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  {dbMeta && rows.length > 0 ? (
                    <div className="page-sheet__scroll">
                      <table className="page-block__table">
                        <thead>
                          <tr>
                            {dbMeta.columns.map((c) => (
                              <th
                                key={c.id}
                                className={c.type === "number" ? "is-num" : undefined}
                              >
                                {c.name}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.id}>
                              {dbMeta.columns.map((c) => (
                                <td
                                  key={c.id}
                                  className={c.type === "number" ? "is-num" : undefined}
                                >
                                  {cellText(r.cells?.[c.id]) || "—"}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="page-block__empty">
                      {dbMeta ? "No rows in this view." : "Choose a database to display rows."}
                    </p>
                  )}
                </section>
              );
            }

            if (block.kind === "metric") {
              const b = block as Extract<PageBlock, { kind: "metric" }>;
              const dbMeta = dbs.find((d) => d.database.id === b.databaseId)?.database;
              const colMeta = dbMeta?.columns.find((c) => c.id === b.columnId);
              const dateColIds = (dbMeta?.columns ?? [])
                .filter((c) => c.type === "date")
                .map((c) => c.id);
              const rows = filterRowsByDate(
                rowsByDb[b.databaseId] ?? [],
                dateRange?.start ?? null,
                dateRange?.end ?? null,
                dateColIds,
              );
              const rawVal = dbMeta ? computeMetric(rows, b.columnId, b.agg) : null;
              const converted =
                b.convertToZar && rawVal !== null && usdZarRate !== null
                  ? rawVal * usdZarRate
                  : null;
              const configuring = isConfiguring(b.id) || !b.databaseId || !b.columnId;
              return (
                <section
                  key={b.id}
                  className="page-block page-block--metric"
                  data-block-kind="metric"
                >
                  {renderBlockChrome(b, index, {
                    label:
                      dbMeta && colMeta
                        ? `${dbMeta.name} · ${colMeta.name}`
                        : "Metric",
                    configurable: true,
                    extraActions: (
                      <span className="page-block__pill">{b.agg.toUpperCase()}</span>
                    ),
                  })}
                  {configuring ? (
                    <div className="page-block__config page-block__metric-controls">
                      <select
                        className="input-field"
                        aria-label="Metric database"
                        value={b.databaseId}
                        onChange={(e) => {
                          setBlock(b.id, { databaseId: e.target.value, columnId: "" });
                          void loadRows(e.target.value);
                        }}
                      >
                        <option value="">Database…</option>
                        {dbs.map((d) => (
                          <option key={d.database.id} value={d.database.id}>
                            {d.database.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input-field"
                        aria-label="Metric column"
                        value={b.columnId}
                        onChange={(e) => setBlock(b.id, { columnId: e.target.value })}
                      >
                        <option value="">Column…</option>
                        {dbMeta?.columns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input-field"
                        aria-label="Metric aggregation"
                        value={b.agg}
                        onChange={(e) =>
                          setBlock(b.id, { agg: e.target.value as "sum" | "count" | "last" })
                        }
                      >
                        {METRIC_AGGS.map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                      <label className="page-block__zar">
                        <input
                          type="checkbox"
                          checked={b.convertToZar ?? false}
                          onChange={(e) => setBlock(b.id, { convertToZar: e.target.checked })}
                        />
                        <span>Convert USD→ZAR</span>
                      </label>
                    </div>
                  ) : null}
                  <div className="page-block__kpi">
                    <p className="page-block__metric-value">
                      {rawVal === null
                        ? "—"
                        : converted !== null
                          ? `ZAR ${formatNumber(converted)}`
                          : formatNumber(rawVal)}
                    </p>
                    <p className="page-block__metric-sub">
                      {plural(rows.length, "row", "rows")}
                      {b.convertToZar && converted === null
                        ? " · Set a USD→ZAR rate in Databases → Data settings to convert"
                        : null}
                    </p>
                  </div>
                </section>
              );
            }

            if (block.kind === "chart") {
              const b = block as Extract<PageBlock, { kind: "chart" }>;
              const dbMeta = dbs.find((d) => d.database.id === b.databaseId)?.database;
              const dateColIds = (dbMeta?.columns ?? [])
                .filter((c) => c.type === "date")
                .map((c) => c.id);
              const rows = filterRowsByDate(
                rowsByDb[b.databaseId] ?? [],
                dateRange?.start ?? null,
                dateRange?.end ?? null,
                dateColIds,
              );
              const configuring = isConfiguring(b.id) || !b.databaseId || !b.xColumnId || !b.yColumnId;
              return (
                <section key={b.id} className="page-block" data-block-kind="chart">
                  {renderBlockChrome(b, index, {
                    label: dbMeta ? `${dbMeta.name} (${b.chartType})` : "Chart",
                    configurable: true,
                  })}
                  {configuring ? (
                    <div className="page-block__config page-block__chart-controls">
                      <select
                        className="input-field"
                        aria-label="Chart type"
                        value={b.chartType}
                        onChange={(e) =>
                          setBlock(b.id, { chartType: e.target.value as "bar" | "line" })
                        }
                      >
                        {CHART_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input-field"
                        aria-label="Chart database"
                        value={b.databaseId}
                        onChange={(e) => {
                          setBlock(b.id, {
                            databaseId: e.target.value,
                            xColumnId: "",
                            yColumnId: "",
                          });
                          void loadRows(e.target.value);
                        }}
                      >
                        <option value="">Database…</option>
                        {dbs.map((d) => (
                          <option key={d.database.id} value={d.database.id}>
                            {d.database.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input-field"
                        aria-label="Chart X column"
                        value={b.xColumnId}
                        onChange={(e) => setBlock(b.id, { xColumnId: e.target.value })}
                      >
                        <option value="">X column…</option>
                        {dbMeta?.columns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input-field"
                        aria-label="Chart Y column"
                        value={b.yColumnId}
                        onChange={(e) => setBlock(b.id, { yColumnId: e.target.value })}
                      >
                        <option value="">Y column…</option>
                        {dbMeta?.columns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  {dbMeta && b.xColumnId && b.yColumnId ? (
                    <ChartSvg
                      rows={rows}
                      xCol={b.xColumnId}
                      yCol={b.yColumnId}
                      chartType={b.chartType}
                    />
                  ) : (
                    <p className="page-block__empty">Pick a database and X/Y columns.</p>
                  )}
                </section>
              );
            }

            if (block.kind === "view-ref") {
              const b = block as Extract<PageBlock, { kind: "view-ref" }>;
              const configuring = isConfiguring(b.id) || !b.viewId;
              return (
                <section
                  key={b.id}
                  className="page-block page-block--view"
                  data-block-kind="view-ref"
                >
                  {renderBlockChrome(b, index, {
                    label: "Saved view",
                    configurable: true,
                    quiet: !configuring,
                  })}
                  {configuring ? (
                    <div className="page-block__config">
                      {views.length === 0 ? (
                        <p className="page-block__empty">
                          No saved views in {areaName} yet. Ask the companion to save a view first.
                        </p>
                      ) : (
                        <select
                          className="input-field"
                          aria-label="Select saved view"
                          value={b.viewId}
                          onChange={(e) => setBlock(b.id, { viewId: e.target.value })}
                        >
                          <option value="">Select saved view…</option>
                          {views.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ) : null}
                  {b.viewId ? <ViewCard domainSlug={slug} viewId={b.viewId} /> : null}
                </section>
              );
            }

            if (block.kind === "goal-progress") {
              return (
                <section key={block.id} className="page-block" data-block-kind="goal-progress">
                  {renderBlockChrome(block, index, { label: "Goal progress" })}
                  {areaGoals.length === 0 ? (
                    <p className="page-block__empty">No open goals in {areaName}.</p>
                  ) : (
                    <ul className="page-mini-list">
                      {areaGoals.map((g) => (
                        <li key={g.id} className="page-mini-list__item">
                          <span className="page-mini-list__name">{g.name}</span>
                          {g.target !== null ? (
                            <span className="page-mini-list__meta">
                              {g.current ?? 0} / {g.target} {g.metric}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            }

            if (block.kind === "deadline") {
              const today = localIsoDate();
              const pressured = deadlinePressureGoals(areaGoals, today).sort(
                (a, b) => daysUntilDeadline(a.deadline!, today) - daysUntilDeadline(b.deadline!, today),
              );
              return (
                <section key={block.id} className="page-block" data-block-kind="deadline">
                  {renderBlockChrome(block, index, { label: "Deadlines" })}
                  {pressured.length === 0 ? (
                    <p className="page-block__empty">No upcoming goal deadlines in {areaName}.</p>
                  ) : (
                    <ul className="page-mini-list">
                      {pressured.map((g) => {
                        const days = daysUntilDeadline(g.deadline!, today);
                        return (
                          <li key={g.id} className="page-mini-list__item">
                            <span className="page-mini-list__name">{g.name}</span>
                            <span
                              className={
                                days <= 7
                                  ? "page-mini-list__meta page-mini-list__meta--urgent"
                                  : "page-mini-list__meta"
                              }
                            >
                              {days === 0 ? "Today" : plural(days, "day", "days")}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            }

            if (block.kind === "budget-vs-actual") {
              if (!installedKits || !installedKits.includes("finance")) {
                return (
                  <section key={block.id} className="page-block" data-block-kind="budget-vs-actual">
                    {renderBlockChrome(block, index, { label: "Budget vs actual" })}
                    <p className="page-block__empty">Install the Finance kit to populate this report.</p>
                    <Button onClick={() => void onInstallFinanceKit()}>Install Finance kit</Button>
                  </section>
                );
              }
              const report = budgetReport;
              return (
                <section key={block.id} className="page-block" data-block-kind="budget-vs-actual">
                  {renderBlockChrome(block, index, { label: "Budget vs actual" })}
                  {!report ? (
                    <p className="page-block__empty">Loading budget report…</p>
                  ) : report.empty ? (
                    <p className="page-block__empty">No budgets configured yet.</p>
                  ) : (
                    <>
                      {report.warnings.length > 0 ? (
                        <p className="page-block__note">{report.warnings.join(" · ")}</p>
                      ) : null}
                      <div className="page-sheet__scroll">
                        <table className="page-block__table">
                          <thead>
                            <tr>
                              <th>Category</th>
                              <th>Period</th>
                              <th className="is-num">Planned</th>
                              <th className="is-num">Spent</th>
                              <th className="is-num">Remaining</th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.lines.map((l) => (
                              <tr key={l.budgetRowId}>
                                <td>{l.categoryName}</td>
                                <td>{l.period}</td>
                                <td className="is-num">{formatNumber(l.planned)}</td>
                                <td className="is-num">{formatNumber(l.spent)}</td>
                                <td
                                  className={
                                    l.remaining < 0
                                      ? "is-num is-negative"
                                      : "is-num is-positive"
                                  }
                                >
                                  {formatNumber(l.remaining)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </section>
              );
            }

            if (block.kind === "net-worth") {
              if (!installedKits || !installedKits.includes("finance")) {
                return (
                  <section key={block.id} className="page-block" data-block-kind="net-worth">
                    {renderBlockChrome(block, index, { label: "Net worth" })}
                    <p className="page-block__empty">Install the Finance kit to populate net worth.</p>
                    <Button onClick={() => void onInstallFinanceKit()}>Install Finance kit</Button>
                  </section>
                );
              }
              const report = netWorthReport;
              return (
                <section
                  key={block.id}
                  className="page-block page-block--metric"
                  data-block-kind="net-worth"
                >
                  {renderBlockChrome(block, index, { label: "Net worth" })}
                  {!report ? (
                    <p className="page-block__empty">Loading net worth…</p>
                  ) : report.empty ? (
                    <p className="page-block__empty">No accounts or holdings yet.</p>
                  ) : (
                    <div className="page-block__kpi">
                      <p className="page-block__metric-value">
                        {report.zar !== null ? (
                          `ZAR ${formatNumber(report.zar)}`
                        ) : (
                          <span className="page-block__empty">
                            Set an FX rate to compute total ZAR
                          </span>
                        )}
                      </p>
                      <p className="page-block__metric-sub">
                        ZAR {formatNumber(report.byCurrency.ZAR)} · USD{" "}
                        {formatNumber(report.byCurrency.USD)}
                      </p>
                    </div>
                  )}
                </section>
              );
            }

            if (block.kind === "scenario-compare") {
              const scBlock = block as Extract<PageBlock, { kind: "scenario-compare" }>;
              if (!installedKits || !installedKits.includes("finance")) {
                return (
                  <section key={block.id} className="page-block" data-block-kind="scenario-compare">
                    {renderBlockChrome(block, index, { label: "Scenario compare" })}
                    <p className="page-block__empty">Install the Finance kit to compare scenarios.</p>
                    <Button onClick={() => void onInstallFinanceKit()}>Install Finance kit</Button>
                  </section>
                );
              }
              const report = scenarioReport;
              const configuring = isConfiguring(scBlock.id) || !scBlock.assumptionSetId;
              return (
                <section key={block.id} className="page-block" data-block-kind="scenario-compare">
                  {renderBlockChrome(block, index, {
                    label: "Scenario compare",
                    configurable: true,
                  })}
                  {configuring ? (
                    <div className="page-block__config page-block__config-row">
                      <label className="pages-field">
                        <span className="pages-field__label">Primary scenario</span>
                        <select
                          className="input-field"
                          value={scBlock.assumptionSetId}
                          onChange={(e) =>
                            setBlock(block.id, {
                              assumptionSetId: e.target.value,
                              compareSetId: scBlock.compareSetId ?? null,
                            })
                          }
                        >
                          {assumptionSets.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="pages-field">
                        <span className="pages-field__label">Compare with</span>
                        <select
                          className="input-field"
                          value={scBlock.compareSetId ?? ""}
                          onChange={(e) =>
                            setBlock(block.id, {
                              assumptionSetId: scBlock.assumptionSetId,
                              compareSetId: e.target.value || null,
                            })
                          }
                        >
                          <option value="">Live only</option>
                          {assumptionSets
                            .filter((a) => a.id !== scBlock.assumptionSetId)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>
                  ) : null}
                  {!report ? (
                    <p className="page-block__empty">Select an assumption set to compare.</p>
                  ) : (
                    <div className="page-sheet__scroll">
                      <table className="page-block__table">
                        <thead>
                          <tr>
                            <th>Month</th>
                            <th className="is-num">Live ZAR</th>
                            {report.primary ? <th className="is-num">Primary ZAR</th> : null}
                            {report.secondary ? <th className="is-num">Secondary ZAR</th> : null}
                          </tr>
                        </thead>
                        <tbody>
                          {report.live.months.map((m, i) => (
                            <tr key={m.month}>
                              <td>{m.month}</td>
                              <td className="is-num">
                                {m.zar !== null ? formatNumber(m.zar) : "—"}
                              </td>
                              {report.primary ? (
                                <td className="is-num">
                                  {report.primary.months[i]?.zar != null
                                    ? formatNumber(report.primary.months[i]!.zar!)
                                    : "—"}
                                </td>
                              ) : null}
                              {report.secondary ? (
                                <td className="is-num">
                                  {report.secondary.months[i]?.zar != null
                                    ? formatNumber(report.secondary.months[i]!.zar!)
                                    : "—"}
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              );
            }

            if (block.kind === "script") {
              const b = block as Extract<PageBlock, { kind: "script" }>;
              const run = scriptRuns[b.id];
              const configuring = isConfiguring(b.id) || !b.source.trim();
              return (
                <section key={b.id} className="page-block" data-block-kind="script">
                  {renderBlockChrome(b, index, {
                    label: b.name || "SQL script",
                    configurable: true,
                    extraActions: (
                      <Button
                        variant="outline"
                        onClick={() => void onRunScript(b.id, b.source)}
                        disabled={run?.running === true || !b.source.trim()}
                      >
                        {run?.running ? "Running…" : "Run"}
                      </Button>
                    ),
                  })}
                  {configuring ? (
                    <div className="page-block__config page-block__config--stack">
                      <label className="pages-field">
                        <span className="pages-field__label">Script name</span>
                        <input
                          type="text"
                          className="input-field"
                          value={b.name}
                          aria-label="Script name"
                          onChange={(e) => setBlock(b.id, { name: e.target.value })}
                        />
                      </label>
                      <label className="pages-field">
                        <span className="pages-field__label">Read-only SQL or JSON queries</span>
                        <textarea
                          className="input-field page-block__code"
                          value={b.source}
                          aria-label="Script source"
                          onChange={(e) => setBlock(b.id, { source: e.target.value })}
                          rows={4}
                        />
                      </label>
                      <p className="page-block__note">
                        Run reads this area&apos;s SQLite database without saving; Save writes the
                        page.
                      </p>
                    </div>
                  ) : null}
                  {!b.source.trim() ? (
                    <p className="page-block__empty">No script source yet.</p>
                  ) : null}
                  {run && !run.running && "error" in run ? (
                    <p className="pages-studio__banner pages-studio__banner--error" role="alert">
                      {run.error}
                    </p>
                  ) : null}
                  {run && !run.running && "result" in run ? (
                    <ScriptRunOutput result={run.result} />
                  ) : null}
                </section>
              );
            }

            return null;
          })}
        </div>
      )}

      <DataDialog
        open={addOpen}
        title="Add block"
        hint="Pick a live block or sandboxed HTML artifact to append to this page."
        wide
        onClose={() => setAddOpen(false)}
      >
        <div className="page-picker">
          {BLOCK_CATALOG.map((section) => (
            <div key={section.group} className="page-picker__group">
              <h3 className="page-picker__group-title">{section.group}</h3>
              <div className="page-picker__grid">
                {section.items.map((item) => {
                  const disabled = item.kind === "date-range" && hasDateRange;
                  return (
                    <button
                      key={item.kind}
                      type="button"
                      className="page-picker__item"
                      data-add-kind={item.kind}
                      disabled={disabled}
                      onClick={() => addBlockOfKind(item.kind)}
                    >
                      <span className="page-picker__item-title">{item.label}</span>
                      <span className="page-picker__item-hint">
                        {disabled ? "Already on this page" : item.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </DataDialog>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={`Delete “${title || page.title}”?`}
        message="This deletes the page file and removes any pins pointing to it from your Dashboards. Underlying databases are untouched."
        confirmLabel="Delete page"
        destructive
        onConfirm={() => void onDeletePage()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
