# System-Wide Speed Optimization (Phases 1–6)

Date: 2026-12-25
Status: Approved for implementation

## Context & Problem

Runtime profiling on a daily-driver vault (7 live areas, 5,000 transactions, 800 decisions,
2,500 log lines, 300 daily notes, 400 signals, 60 chat sessions, 12 metrics) shows 6 structural
bottlenecks:

1. **Unconditional full-vault rescans on micro-operations:** `tool-pipeline.ts` runs `openVault`
   on every MCP tool call (~113 ms/call on Linux; 400–800 ms on Windows NTFS); chat turns,
   `mapApply`, and `goalsApply` re-open the full vault; `dailyNotesInWindow` reads every note in
   history twice; `pendingDecisionsBySession` parses every chat `.jsonl` file on every vault write.
2. **Flat-file scans without a derived local index:** `.lifequest/cache/` is already gitignored
   and provisioned by `vaultPaths(root).cacheDir`, yet empty. Search (`Mod+K`), Decisions,
   Signals, Daily Notes, and `log.jsonl` re-scan files from disk repeatedly.
3. **Unindexed SQLite JSON blobs + N×M analytics queries:** `rows` has no secondary indexes
   (`EXPLAIN QUERY PLAN` shows full database scan + `USE TEMP B-TREE FOR ORDER BY`).
   `getAnalyticsMatrix` executes `(count + 1) × metrics` sequential `runView` runs instead of
   single-pass period bucketing.
4. **Unscoped broadcast storms & cache thrashing:** `noteDataChanged()` carries no topic,
   causing ~20 mounted subscribers to refetch on every write, while `main.ts` wipes the
   800-decision cache on every non-decision write. `DatabasePage` double-reloads on cell edits.
5. **Cold-start critical-path bloat:** `SPLASH_FLOOR_MS = 1500` adds mandatory wait;
   `dist-electron/main.js` eagerly bundles 6.04 MB (3.8+ MB of `zod`, `openai`, `typebox`,
   `electron-updater`, `ajv`, `@modelcontextprotocol/sdk`, `pi-ai`, `qrcode`, `pngjs`, `js-yaml`)
   evaluated before window creation; `VaultProvider` waits on renderer mount + sequential IPC +
   network `syncLinkedDatabases`; `global.css` eagerly imports 904 KB of source CSS.
6. **Renderer DOM & layout thrashing:** `DatabasePage`, `LogPage`, and `SignalChainFeed` render
   unbounded lists without virtualization; `useTileSpans` runs 4 forced synchronous layouts per
   mutation even when no card is being height-resized.

## Non-Negotiable Invariants

- **`SCHEMA_VERSION = 1` unchanged.** Plain Markdown, JSON, JSONL, and per-domain `domain.sqlite`
  files remain the sole source of truth (`PRD.md` P2).
- **`.lifequest/cache/index.sqlite` is strictly disposable & derived.** Deleting or corrupting it
  must transparently rebuild from vault files with zero data loss.
- **No resource increase.** SQLite cache connections cap memory via `PRAGMA cache_size = -4000`
  (~4 MB max); virtualization reduces renderer heap on large lists; zero new runtime npm
  dependencies.
- **Security fences preserved.** `assertPhysicalContainment`, `assertNoSymlinkLeaf`,
  `openLiveDomain` / `area-fence`, connected-agent grants, and `secretFetch` remain enforced on
  all reads and writes.
- **Backward-compatible IPC & E2E seams.** Existing `window.lifequest` methods keep working;
  `__LIFEQUEST_E2E_SEAM__` stays compiled out of packaged builds.

## Architecture by Phase

### Phase 1 — Derived Local SQLite Index Cache (`packages/vault-core/src/vault-cache.ts`)

- One pooled `node:sqlite` `DatabaseSync` per vault root at `.lifequest/cache/index.sqlite`
  (`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA cache_size=-4000;`).
- Export `closeVaultCache(root)` and `closeAllVaultCaches()`, called alongside
  `closeAllDomainSqlites()` on vault switch, close, and app quit.
- Tables:
  - `cache_meta(key TEXT PRIMARY KEY, value TEXT)` — schema version + vault reconciliation state.
  - `decisions_idx(id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at TEXT NOT NULL, mtime_ms REAL NOT NULL, size INTEGER NOT NULL, payload TEXT NOT NULL)` with `INDEX idx_decisions_status_created ON decisions_idx(status, created_at)`.
  - `session_meta(session_id TEXT PRIMARY KEY, mtime_ms REAL NOT NULL, size INTEGER NOT NULL, status TEXT NOT NULL)` and `session_decisions(session_id TEXT NOT NULL, decision_id TEXT NOT NULL, PRIMARY KEY(session_id, decision_id))` with `INDEX idx_sd_decision ON session_decisions(decision_id)`.
  - `search_entries(key TEXT PRIMARY KEY, kind TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, area TEXT, route TEXT NOT NULL, detail TEXT, text TEXT NOT NULL)` + `search_fts` FTS5 virtual table (`unicode61`) for sub-millisecond prefix/token matching.
  - `signals_idx(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, deleted_at TEXT, mtime_ms REAL NOT NULL, size INTEGER NOT NULL, payload TEXT NOT NULL)`.
  - `daily_notes_idx(date TEXT PRIMARY KEY, updated_at TEXT, excerpt TEXT, error TEXT, mtime_ms REAL NOT NULL, size INTEGER NOT NULL)`.
- Reconciliation:
  - On first access per vault (or explicit reconcile), stat directory entries and update only
    added/changed/removed files (`mtime_ms` / `size` diff).
  - On in-process writes (`createDecision`, `amendDecision`, `resolveDecision`,
    `appendJournalRecord`, `createSignal`, `updateSignal`, `deleteSignal`, `writeDailyNote`),
    synchronously upsert/delete the single touched row in `index.sqlite`.
- `readLogTail(rootPath, limit)` in `log.ts`: read `.lifequest/log.jsonl` backwards in 16 KB
  chunks from EOF so `RecentLogCard` reads only the last `limit` lines regardless of log size.
- `dailyNotesInWindow`: filter filenames by `[start, end]` before reading files in parallel
  (never call full `listDailyNotes()`).

### Phase 2 — Eliminate Redundant `openVault()` & Cache `area-fence`

- `apps/desktop/electron/tool-pipeline.ts`: replace unconditional `await loadVault()` before tool
  execution with a lightweight cached vault-manifest verification (`verifyVaultOpen(root)`).
  `ctx.openVault()` stays lazy so only tools that truly need `VaultSnapshot` pay for it.
- `packages/vault-core/src/area-fence.ts`: add a 2 s trust TTL matching `paths.ts`
  (`VERIFIED_COMPONENT_TTL_MS`), immediately invalidated by `invalidateAreaFence(root)` on domain
  mutations and on window focus; parallelize `fenceStamp` `lstat` calls on cold checks.
- `packages/vault-core/src/pages.ts` & `reviews.ts`: parallelize directory reads with
  directory-level containment checks and bounded concurrency (`16`).
- `apps/desktop/electron/vault-service.ts`:
  - `chatSend` / companion turn prep reads only `readOnboardingRecord`, `readOnboardingProposal`,
    and bound review context instead of full `openVault(turnRoot)`.
  - `mapApply` and `goalsApply` maintain/patch the active snapshot or read only what changed
    instead of calling full `openVault(root)`.
  - `updateDoctrineBaselineFile(filePath)` replaces full-vault `captureDoctrineBaseline(root)` on
    single-document saves.

### Phase 3 — SQLite Indexes, Push-Down Aggregation & Single-Pass Analytics

- `packages/vault-core/src/domain-databases.ts`:
  - Create `CREATE INDEX IF NOT EXISTS idx_rows_db_created ON rows(database_id, created_at, id)`
    when opening any domain book.
  - Create expression indexes for `date`, `select`, `relation`, and `number` columns declared in
    `registry.json` (`CREATE INDEX IF NOT EXISTS idx_rows_expr_<hash> ON rows(database_id, json_extract(cells, '$.<colId>'))`)
    and a covering finance transactions index when the finance kit is present.
  - Cache parsed `registry.json` by `(path, mtimeMs, size)` and maintain an in-memory per-book
    mutation version counter (bumped on every row write/delete/restore, combined with SQLite
    `PRAGMA data_version` for external writers).
- `packages/vault-core/src/views.ts`:
  - Push `sum`/`count`/`avg` aggregations directly into SQLite when the block does not require
    per-row JS warning semantics (or when currency conversion can join/map in one pass), falling
    back cleanly to the existing TS fold for complex edge cases while preserving identical results
    and warnings.
  - Only load relation labels for columns actually referenced by the view (`groupBy`, `seriesBy`,
    `columns`), querying `WHERE database_id = ? AND id IN (...)` for distinct referenced IDs.
  - Batch `readAccountCurrenciesMap` into one `WHERE database_id = ? AND id IN (...)` query.
  - Memoize `runViewBlocks` results per `(root, slug, specKey, dataVersion, today)` with a
    bounded LRU cap (128 entries).
- `packages/vault-core/src/analytics.ts`:
  - For derived and events metrics, execute **one** range-bounded SQL query across
    `[windows[0].start, windows[last].end]` and bucket rows into all `count + 1` periods in a
    single pass instead of running `(count + 1)` separate `runView` calls per metric.
  - Evaluate live areas concurrently and preserve exact `valueText: null`, delta, formatting, and
    `problems` semantics.

### Phase 4 — Topic-Scoped Live Invalidation & Targeted IPC

- `apps/desktop/electron/data-revision.ts`:
  - Define `DataChangeTopic` (`"decisions" | "log" | "map" | "goals" | "pins" | "pages" | "views" | "db" | "notes" | "reviews" | "signals" | "metrics" | "settings" | "agents" | "onboarding" | "assets" | "all"`).
  - `noteDataChanged(topics?: readonly DataChangeTopic[], domainSlug?: string | null)` emits
    `{ revision, topics, domainSlug }` on `vault:dataChanged` (coalesced per frame by unioning
    topics). Backward-compatible with listeners ignoring the payload or expecting a number.
- `apps/desktop/electron/main.ts` & `decision-list-cache.ts`:
  - Only invalidate `decision-list-cache` when a mutating channel/tool touches decisions, domains,
    or database schemas/rows that feed decision display labels — never on daily notes, map tasks,
    goals, pins, signals, reviews, or pages.
  - Add lightweight IPC channels: `log:tail(limit)` and `decision:summary()` (pending count +
    pending IDs without labeling/cloning 800 history records).
- Renderer (`LiveDataProvider.tsx`, `HomePage.tsx`, `NavRail.tsx`, `DecisionInboxAutoOpen.tsx`,
  `ChatSessionsProvider.tsx`, `ViewCard.tsx`, `TodayPracticesCard.tsx`):
  - Add `useLiveDataTopics(topics)` hook so components only reload when a relevant topic changed.
  - `HomePage` uses `logTail(20)` for `RecentLogCard` and `decisionSummary()` for pending badges.
  - `NavRail` and `DecisionInboxAutoOpen` subscribe only to `["decisions"]` and call
    `decisionSummary()`.
  - `ChatSessionsProvider` subscribes `sessionPendingDecisions` only to `["decisions"]`.
  - `DatabasePage` patches edited rows optimistically, skips self-triggered double `load()`, and
    defers `dbList(slug)` until the Add Column dialog opens.

### Phase 5 — Cold-Start Unblocking, Code Splitting & Splash Removal

- `apps/desktop/scripts/bundle-electron.mjs` & `dev.mjs`:
  - Enable `splitting: true` on the ESM main build (`chunkNames: "chunks/[name]-[hash]"`), keeping
    `preload.js` single-file CJS and `__LIFEQUEST_E2E_SEAM__` dead-code elimination intact.
- Lazy dynamic `import()` for heavy boot-non-essential main modules:
  - `pi-harness` (`@earendil-works/pi-*`, `openai`, `typebox`, `ajv`)
  - `mcp-server` (`@modelcontextprotocol/sdk`, `zod`)
  - `updater` (`electron-updater`)
  - `phone-pairing` (`qrcode`, `pngjs`)
  - `hermes` YAML/config helpers (`js-yaml`)
- Boot waterfall removal (`main.ts`, `vault-service.ts`, `VaultProvider.tsx`):
  - Pre-open the most recent vault in main concurrently with `createWindow()` so renderer's
    initial `vaultGetSnapshot()` already has the snapshot ready.
  - Run `syncLinkedDatabases`, `startMcp`, `startPhoneForVault`, `seedShowcaseThemes`, and
    `captureDoctrineBaseline` asynchronously after window load rather than blocking `vaultOpen`.
- Splash (`splashHold.ts`, `SplashGate.tsx`):
  - Set `SPLASH_FLOOR_MS = 0` and dismiss immediately when `booting === false` (remove 50 ms
    `setInterval` poll).
- CSS splitting (`global.css` + lazy route pages):
  - Move route-only stylesheets (`analytics.css`, `automations.css`, `customizations.css`,
    `data.css`, `goals.css`, `images.css`, `map.css`, `pages.css`, `personnel.css`,
    `projects.css`, `schedule.css`) out of `global.css` into the lazy page components that render
    them, keeping shared shell/theme/dialog/notebox tokens in `global.css`.

### Phase 6 — Renderer Virtualization & Layout Reflow Cleanup

- `apps/desktop/src/components/ui/useVirtualRows.ts`:
  - Zero-dependency fixed-height row windowing hook returning `{ startIndex, endIndex, topPad, bottomPad, scrollToIndex }`.
- Virtualize large tables & feeds:
  - `DatabasePage.tsx` (virtualize `.db-sheet` tbody rows when `visibleRows.length > 80`, keeping
    `?row=` scroll-into-view and keyboard editing intact).
  - `LifeLogFeed.tsx` and `SignalChainFeed.tsx` (virtualize long lists when exceeding threshold).
- `apps/desktop/src/components/home/useTileSpans.ts`:
  - Skip the `minHeight = "0px"` reflow probe unless `editing` is true (height measurements are
    only consumed by the height-resize handle).
  - Filter `MutationObserver` callbacks to avoid redundant layout passes on non-structural edits.

## Verification Plan

1. **Before/After Benchmark (`.scratch/perf-bench.mts`):** Compare `.scratch/perf-report-before.json`
   vs `.scratch/perf-report-after.json` (median/p95 latency, peak RSS, SQLite `EXPLAIN QUERY PLAN`).
2. **Gates:** `npm run typecheck`, `npm run docs:check`, `npm run build` (verify boot-critical
   `dist-electron/main.js` < 1 MB and initial CSS reduced > 35%).
3. **E2E Rigs via `/root/.local/bin/lifequest-e2e`:** Run `startup-boot`, `view-card`,
   `dashboard-views`, `decisions-list-cache`, `database-write-policy`, `review-live-app`,
   `session-journal`, `vault-notice`, `security-fort-knox`, `vault-scope`, `data-page`,
   `analytics` (where present) with zero skips and captured artifacts.
