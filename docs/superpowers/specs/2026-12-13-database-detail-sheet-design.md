# Database Detail Page — Reading-First Sheet Redesign

Date: 2026-12-13
Status: Approved for implementation

## Problem

Opening a database (`/data/:slug/:dbId`, [DatabasePage.tsx](../../../apps/desktop/src/pages/DatabasePage.tsx)) currently degrades the experience established by the redesigned `/data` catalog:
- Two permanent admin forms (`Adapter` and `Columns`) sit above the table, pushing Row 1 halfway down the screen.
- Every cell renders as a permanently live `<input>` box that fires `dbUpsertRow` + full `load()` on every keystroke.
- `select` columns ignore `col.options` and render plain text inputs; `number` columns are not right-aligned or tabular; `file` cells show raw browser `Choose file` chrome in every row.
- Every row ends with a loud destructive `Delete` button.
- There is no row search, no column sorting, no sticky table header, no pixel glyph continuity with `/data`, and clean tables print a stray `"No ingest rows."` line at the bottom.

## Design Goals

1. **Reading-first, click-to-edit sheet** replacing Google Sheets with the minimum UI needed for a 1M-user UX.
2. **Zero permanent admin clutter:** Move `Link & sync` (Adapter + Conflicts) and `+ Column` into `DataDialog` modals triggered from the header (reusing [DataDialog.tsx](../../../apps/desktop/src/components/data/DataDialog.tsx)).
3. **Visual continuity with `/data`:** Breadcrumb (`← Databases / <Area>`), clickable 38×38 pixel glyph (`DatabaseGlyph` + `DatabaseGlyphPicker`), status badge (`Linked` / `Mirror` / `Kit`), and semantic tokens only (zero raw hex per [DESIGN.md](../../../DESIGN.md)).
4. **Preserve all existing contracts & deep links:** `?from=&to=&columnId=` period filtering (`data-testid="db-period-filter"` / `db-period-filter-clear`), `?row=` scroll-into-view (`data-row-id`), `useDatabaseFileThumbs` lazy file thumbnails (`.data-cell-file`, `.data-cell-file__thumb`, `.data-cell-file__path`), and ingest batch review.

## Reference Mockup

Rendered design reference: `/root/.gemini/antigravity-cli/brain/bf8ab139-4970-4026-91e6-f569c1d21f2f/scratch/database-detail-redesign-mockup.png`

## Detailed Specification

### 1. Header & Dialogs

- **Breadcrumb:** `← Databases` (button navigating to `/data`) `/` `<Area name>` (plain text, no raw slug).
- **Title block:**
  - Clickable `38px × 38px` pixel glyph tile (`DatabaseGlyph` + `DatabaseGlyphPicker`, persisted via `api().dbSetIcon(slug, dbId, icon)`).
  - `h1` (`meta.name`) + optional status pill (`Linked`, `Mirror`, or `Kit` for `finance:*` — omit `Local`).
  - Subtitle: `<N> rows · <M> columns` (plus `· Synced <short date>` when `meta.adapter?.lastSyncedAt` exists).
- **Right action bar:**
  - `Sync` (`ghost` button, shown only when `meta.adapter` is linked) — triggers `dbSync` and refreshes conflicts.
  - `Link & sync` (`outline` button, with a subtle amber indicator dot when `conflicts.length > 0`) — opens a `DataDialog` containing the existing Adapter link/unlink form and Conflicts resolution list.
  - `+ Column` (`outline` button) — opens a `DataDialog` containing the existing Add Column form (name, type, comma-separated options for `select`, relation target database for `relation`).
  - `+ New row` (`primary` button) — appends a row via `dbUpsertRow(slug, dbId, { cells: {} })` and focuses the first editable cell of the newly added row (or scrolls it into view).

### 2. Pending Ingest Banner (Conditional)

- When `ingestBatches.length === 0`, render **nothing** (remove the `"No ingest rows."` empty paragraph).
- When staged batches exist, render a compact collapsible/visible review panel directly above the table (keeping Accept, Reject, Accept all, Reject all, Duplicate marker, and inline cell editing).

### 3. Slim Table Toolbar

Directly above the sheet container:
- **Left:**
  - Search input (`Search <N> rows…`) — filters rows client-side across all cell values (case-insensitive string match).
  - Active period filter chip (`data-testid="db-period-filter"` with `Showing <from> → <to>` and `data-testid="db-period-filter-clear"` clear button) when `periodFilter && filterColumn` is active.
  - Active sort chip (e.g. `Sort: Updated ↓ ×`) when a column sort is active.
- **Right:**
  - Quiet row counter (`Showing <visible> of <total> rows` when filtered, or `<total> rows`).

### 4. Reading-First Table (`.db-sheet`)

Single bordered card container (`--card`, `1px solid var(--border)`, `border-radius: var(--radius-sm)`, horizontal scroll wrapper `.data-studio__table-scroll` with sticky `thead`):

- **Column headers (`thead`):**
  - Leftmost `#` index column (`width: 44px`, right-aligned `--font-mono`).
  - One `<th>` per column with:
    - Subtle monochrome type marker (`Aa` text, `#` number, `◷` date, `▾` select, `☑` checkbox, `↗` relation, `⊞` file) in `--font-mono`.
    - Column name.
    - Clickable button to cycle sort (`none → asc → desc → none`), showing `↑` / `↓` in `--primary` when active.
    - Right-aligned header text for `number` columns; centered for `checkbox`.
  - Trailing `+` header button (`width: 42px`, `aria-label="Add column"`) that opens the `+ Column` dialog.
- **Row anatomy (`tbody tr`, `data-row-id={row.id}`):**
  - Leftmost quiet row number (`1, 2, 3…`, `--font-mono`, `--muted-foreground`).
  - **Cells (calm display at rest, click-to-edit on demand):**
    - **`text` / `relation`:** Displays formatted text (or muted `—` / empty space when unset) with single-line ellipsis (`title` shows full text). Clicking enters inline edit mode with a single `--primary` inset focus ring (`.db-cell--editing`). Commits to `dbUpsertRow` on **Enter** or **blur** (only if changed — never on every keystroke!). Pressing **Escape** cancels and restores the original value.
    - **`number`:** Right-aligned, `--font-mono`, `font-variant-numeric: tabular-nums`. Click enters inline `<input type="number">` editing; validates finite number on commit.
    - **`date`:** `--font-mono`, `--muted-foreground`. Click enters inline `<input type="date">` editing; commits on change/blur.
    - **`select`:** Displays a clean pill chip (neutral `--muted-surface` / `--border` pill, or subtle semantic tone for common state words like Active/Done/Review/Blocked using existing `--green`/`--amber`/`--blue` state tokens only). Clicking opens an inline `<select>` populated from `col.options ?? []` (plus an empty `—` option to clear); commits immediately on change.
    - **`checkbox`:** Clean centered interactive checkbox (1-click toggle, no separate edit mode needed).
    - **`file`:** Keeps `.data-cell-file`, `.data-cell-file__thumb` (lazy-loaded via `useDatabaseFileThumbs`), and `.data-cell-file__path` for full compatibility with `data-file-cell-e2e.test.ts`. Replace the ugly raw browser `<input type="file">` with a visually hidden file input triggered by a quiet `Attach` / `Replace` button (visible when empty or on row hover/focus).
  - **Trailing row action (`width: 42px`):** Subtle `×` icon button (`aria-label="Delete row"`, title `"Delete row"`) that fades in on row hover/focus (always visible on touch devices via `@media (hover: none)`).
- **Empty states:**
  - 0 columns: Clean centered empty state inside `.db-sheet` with `+ Add first column` button.
  - 0 rows (or 0 matching search): Clean centered empty state (`No rows yet` + `+ New row`, or `No rows match "<query>"` + `Clear search`).
- **Sheet footer strip (`.db-sheet__foot`):**
  - Left: `+ New row` inline button.
  - Right: quiet keyboard hint (`Click any cell to edit · Enter saves · Esc cancels`).

### 5. Docs & E2E Verification

- Update [docs/wiki/19-data-and-databases.md](../../wiki/19-data-and-databases.md) to reflect the reading-first table, click-to-edit behavior, search/sort toolbar, and header dialogs (`Link & sync`, `+ Column`, `+ New row`). Verify `npm run docs:check` passes.
- Verify existing E2E suites still pass with zero regressions:
  - `tests/data-file-cell-e2e.test.ts`
  - `tests/database-period-e2e.test.ts`
  - `tests/databases-grid-e2e.test.ts`
- Add a new E2E test (`apps/desktop/tests/database-detail-e2e.test.ts` + rig `apps/desktop/e2e/database-detail.electron.mjs`) run via `/root/.local/bin/lifequest-e2e` proving:
  - Header continuity (glyph, badge, breadcrumb, `rows · cols`), no permanent Adapter/Columns forms above the table.
  - Row search, column sorting (`↑`/`↓`), select pill + dropdown editing, click-to-edit text/number commit on Enter & cancel on Escape (verifying no write on intermediate keystrokes), hover delete, `+ New row`, `+ Column` dialog, and `Link & sync` dialog.
  - Captures a real Electron `capturePage` screenshot under `.scratch/database-detail.png` (with a 2-frame RAF flush before `capturePage()`).
