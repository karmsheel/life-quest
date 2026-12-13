# Databases Main Page — Area Card Grid & Pixel Glyphs

Date: 2026-12-13
Status: Approved for implementation

## Problem

The current `/data` page ([DataPage.tsx](../../../apps/desktop/src/pages/DataPage.tsx)) renders all databases as a single-column vertical list inside a large panel while a permanent right rail (`New database`, `Import`, `Capture`, `Exchange rate`) consumes ~30% of the viewport width.

With 50+ databases:
- ~75% of each horizontal row is empty space.
- Every row repeats the same Area badge (`Business >`) instead of grouping by Area.
- Only ~12 databases fit on screen at once, with no search, no Area filter, and no quick access to frequent databases.
- Low-frequency utilities (`Capture`, `Exchange rate`, `Import`, `New database`) permanently crowd out the primary browsing surface.

## Design Goals

1. Make `/data` a fast, scannable catalog for 50+ databases across multiple Areas.
2. Reclaim the full sheet width (`page-measure.ts` already marks `/data` as a `board`).
3. Group databases by Area in collapsible sections with a responsive 3–4 column card grid.
4. Give every database a low-pixel monochrome SVG mark (`16×16` `shape-rendering="crispEdges"`, `currentColor`) that auto-matches by name and can be overridden.
5. Surface row counts alongside column counts (`42 rows · 18 cols`) and add a compact Pinned / Recent strip for daily drivers.
6. Stay strictly within [DESIGN.md](../../../DESIGN.md): semantic tokens only (no raw hex in feature CSS), Forge/Nous day & night compatibility, shared `Button` primitive, and clean keyboard/focus behavior.

## Reference Mockup

Rendered design reference: `/root/.gemini/antigravity-cli/brain/bf8ab139-4970-4026-91e6-f569c1d21f2f/scratch/databases-redesign-mockup.png`

## Detailed Specification

### 1. Header & Actions (Replaces Permanent Right Rail)

Remove the permanent `.data-studio__rail` column from `DataPage.tsx`. Keep all existing functionality accessible from the page header:

- **Left:** `WingEyebrow` (`Data`), `h1` (`Databases`), and concise subtitle (`<N> books across <M> areas` on `LIFE`, or `<N> books in <Area>` on a domain lens).
- **Right action bar:**
  - `Refresh linked` (`ghost` button) — triggers `api().dbSync(domainSlug ?? "")`.
  - `Data settings` (`outline` button) — opens a lightweight modal/drawer containing:
    - `Install Finance kit` section (when `showFinanceInstall` is true)
    - `Capture` default account selector (when Finance kit is installed)
    - `FxRatePanel` (Exchange rate configuration)
  - `Import CSV / PDF` (`outline` button) — opens a lightweight modal/drawer containing the existing target database selector, drag-and-drop / file picker dropzone, and column mapping form (`onIngestFile` / `onProposeMapping`).
  - `+ New database` (`primary` button) — opens a lightweight modal/drawer containing the existing `Name` input, `Area` selector (when `showDomainSelect` is true or when creating into a chosen area), and submit button.

All three overlays must be accessible (`role="dialog"`, `aria-modal="true"`, Escape and backdrop click to close, clean focus management). Keep existing `data-rail__fx`, `data-rail__capture-account`, and `ingest-drop-zone` semantics/labels intact inside their dialogs so operators and tests can reliably locate them.

### 2. Filter, Sort & View Toolbar

Directly below the header, separated by a single `1px solid var(--border)` bottom hairline:

- **Search input:** `Filter <N> databases…` — filters live by database name and area name (case-insensitive).
- **Area filter chips (shown on `LIFE` lens when >1 area has databases):**
  - `All <count>` (default active)
  - One pill per Area with databases: `<AreaName> <count>`
  - Clicking an Area pill filters the grid to that Area.
- **Sort selector:** `Recently updated` (default, descending `updatedAt`), `A–Z` (ascending `name`), `Most rows` (descending `rowCount`).
- **View mode toggle:** `Cards` (default) / `List` (compact rows), persisted in `localStorage`.

### 3. Pinned & Recently Opened Strip

Above the Area sections (hidden when empty or while actively searching):

- **Pinned:** Each card exposes a quiet pin button (visible on card hover/focus, always visible when pinned). Pinned keys (`${domainSlug}:${database.id}`) persist in `localStorage`.
- **Recent:** Clicking a database card records `${domainSlug}:${database.id}` into a bounded MRU list (max 4) in `localStorage`.
- Display up to 4 cards in a single row titled `PINNED` (if any are pinned) or `RECENT` (if none are pinned but recent entries exist). If pinned count < 4, show only pinned items (don't mix silently) — or show `PINNED` and `RECENT` cleanly without duplicating entries. Keep it simple: if pinned entries exist, show the `PINNED` strip; otherwise, if recent entries exist, show the `RECENT` strip (max 4 cards).

### 4. Area Sections & Card Grid

- **When on `LIFE` lens and Area filter is `All`:**
  - Group databases by Area (ordered by `liveDomains` order, skipping empty areas unless searching yields zero matches).
  - Each section has a header row: collapse chevron button, uppercase eyebrow `<AREA NAME>`, count pill, and a quiet `+ New in <Area>` button on the right (opens the New database modal pre-targeted to that Area).
  - Collapse state per Area persists in `localStorage`.
- **When on a specific Area lens or a specific Area filter chip:**
  - Render the card grid directly without a redundant Area section header.
- **Responsive grid:** `display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.75rem;`
- **Card anatomy:**
  - Container: `--card` background, `1px solid var(--border)`, `border-radius: var(--radius-sm)`, `padding: 0.875rem 0.9375rem`. Hover shifts border to a stronger neutral hairline (`--border` / `--muted-foreground` mix) and subtly lifts the glyph tile with `--accent-tint` / `--primary`.
  - **Top row:**
    - Left: `34px × 34px` glyph tile (`--muted-surface`, `1px solid var(--border)`, `border-radius: var(--radius-control)`) rendering a `20px × 20px` monochrome pixel SVG. Clicking the glyph tile opens an inline glyph-picker popover (stopping card navigation).
    - Right: optional source/kit pill (`Linked`, `Mirror`, or `Kit` for `finance:*` kit databases — omit `Local`) + quiet pin toggle button.
  - **Middle:** Database name (`0.9375rem`, weight `600`, `--foreground`, clamped to 2 lines).
  - **Footer:**
    - Left: `<rowCount> rows · <colCount> cols` (singular/plural aware: `1 row`, `1 col`).
    - Right: short formatted date (`Nov 04`) in `--font-mono`, `--muted-foreground`.

### 5. Low-Pixel Monochrome SVG Glyph Catalog

Create `apps/desktop/src/components/data/DatabaseGlyph.tsx`:

- **Format:** Handcrafted `16×16` integer-grid `<svg viewBox="0 0 16 16" shapeRendering="crispEdges" fill="currentColor">` icons using crisp `<rect>` primitives. Monochrome `currentColor` ensures automatic theme/skin compliance.
- **Catalog (~24–28 icons):** `table` (default fallback), `folder`, `loop`, `device`, `people`, `wrench`, `flask`, `broadcast`, `calendar`, `library`, `bolt`, `funnel`, `coin`, `pin`, `gem`, `chip`, `bank`, `receipt`, `chart`, `trend`, `heart`, `book`, `checklist`, `box`, `tag`, `globe`, `clock`, `flame`.
- **Auto-matcher:** `resolveDatabaseGlyphId(name: string, dbId: string, explicitIcon?: string | null): DatabaseGlyphId`
  - If `explicitIcon` is a valid catalog ID, return it.
  - Otherwise match keywords in `name` / `dbId` (e.g. `project` → `folder`, `loop|feedback|code` → `loop`, `device|equipment|hardware` → `device`, `crew|member|team|people|contact` → `people`, `tool|software` → `wrench`, `experiment|lab|test` → `flask`, `channel|broadcast|social|media` → `broadcast`, `daily|outcome|day|habit|log` → `calendar`, `library|content|note|doc|article` → `library`, `power|energy|electric|outage` → `bolt`, `funnel|audience|lead|pipeline` → `funnel`, `fund|grant|money|budget|cash` → `coin`, `spot|place|location|travel` → `pin`, `asset|monetiz|value|jewel` → `gem`, `token|ai|model|api|compute` → `chip`, `account|bank` → `bank`, `transaction|receipt|ledger|expense|invoice` → `receipt`, `holding|invest|stock|portfolio|trend` → `trend`, `metric|stat|analytics` → `chart`, `health|sleep|workout|fitness` → `heart`).
  - Fallback to `table`.
- **Picker popover:** Clicking the glyph tile opens a compact grid popover of all catalog glyphs plus a "Reset to auto" option. Selecting a glyph saves it via IPC (`dbSetIcon`) and updates immediately.

### 6. Vault-Core & IPC Changes

1. **`packages/vault-core/src/types.ts`:**
   - Add `icon?: string | null;` to `DatabaseMeta`.
   - Add `rowCount?: number;` to `DatabaseListEntry`.
2. **`packages/vault-core/src/domain-databases.ts`:**
   - In `listDatabases()`: compute `rowCount` per database in each domain (read counts efficiently from the domain's storage/SQLite book — check how `listDatabaseRows` reads rows in `domain-databases.ts` and avoid loading full row JSON payloads if a `COUNT(*)` query is available).
   - Add `setDatabaseIcon(root: string, slug: string, dbId: string, icon: string | null): Promise<Result<DatabaseMeta>>` that updates `db.icon` in the domain registry and persists it.
   - Export `setDatabaseIcon` from `packages/vault-core/src/index.ts`.
3. **Electron IPC (`apps/desktop/electron/vault-service.ts`, `main.ts`, `preload.ts`, `apps/desktop/src/vite-env.d.ts`):**
   - Expose `db:setIcon` / `api().dbSetIcon(slug, dbId, icon)`.

### 7. Wiki, Existing Tests & E2E Verification

- Update [docs/wiki/19-data-and-databases.md](../../wiki/19-data-and-databases.md) to reflect the Area card grid, filter bar, pixel glyphs, and header dialogs (`New database`, `Import`, `Data settings`). Run `npm run docs:check`.
- Check and update any existing E2E tests that interact with `/data` (especially `apps/desktop/tests/finance-fx-e2e.test.ts` where `FxRatePanel` now opens via `Data settings`).
- Add an E2E test (`apps/desktop/tests/databases-grid-e2e.test.ts` + rig) run via `/root/.local/bin/lifequest-e2e` that:
  - Seeds multiple databases across at least 2 areas with rows.
  - Verifies Area grouping, card grid layout, pixel SVGs, and `rows · cols` metadata.
  - Verifies search filtering, Area chip filtering, Pinning, and overriding a database glyph (and persistence across reload).
  - Verifies opening `New database`, `Import CSV / PDF`, and `Data settings` dialogs.
  - Captures a real screenshot artifact under `.scratch/` proving the shipped UI.
