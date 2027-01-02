# Pages

A page is an area-owned canvas: a title, an optional pixel glyph, and an ordered list
of blocks that shows live pieces of the vault — rendered markdown, a bound database
table, a metric, a themed chart, a saved view, goal progress, finance reports, a
read-only SQL script, or a live sandboxed **HTML artifact** — arranged by you or built
directly by the companion. Pages live in the vault as JSON, one file per page under
the area that owns it, and any page can be pinned to a Dashboard (HTML artifacts
render live inside their Dashboard pin card).

## Where it lives

**Home** wing → **Pages** (route `/pages`). It opens in the centre pane as a full-width
card board.

- The **area lens** in the window title bar filters the board: **Life** shows pages
  from every unlocked area grouped into collapsible **Area** sections; an area lens
  shows that area's pages without a section head. Locked and archived areas never
  appear in the lens or the board.
- Each card wears a 16×16 monochrome pixel **glyph** (clickable to change and stored on
  the page), block-type chips, a quiet pin and delete button on hover, an **Artifact**
  or **Kit** badge when applicable, block count, and short updated date.
- Clicking a page opens `/pages/:slug/:pageId` — the reading-first page canvas.
- A page can be pinned directly from the canvas header (**Pin to board**) or from a
  Dashboard's **Pin board** menu.

Back to [Wiki home](./index.md).

## What it is for

The Dashboard is the overview pin board across an area; [Databases](./19-data-and-databases.md)
holds the structured tables; [Documents](./22-documents.md) holds long-form prose. A
page is the live working surface that combines them — "what my money did this month",
"my health numbers", or a custom interactive HTML calculator or report built by the
companion. Every block is live: tables, metrics, charts, saved views, finance reports,
and SQL-backed HTML artifacts re-read automatically when vault data changes.

## How to use it

### Browse, filter, pin, and create a page

1. Open **Pages**. Use the toolbar to search by title or area (**Filter *N* pages…**),
   filter with **Area chips** on **Life**, sort by **Recently updated**, **A–Z**, or
   **Most blocks**, and switch between **Cards** and **List** views.
2. **PINNED** shows up to four pinned pages at the top; with nothing pinned, **RECENT**
   shows the last four pages you opened. View mode, pins, recent pages, and collapsed
   area sections are stored per vault on this machine.
3. Choose **+ New page** in the header (or **+ New in *Area*** on any area section
   head), enter a **Title**, pick a starter (**Blank canvas**, **Notes + goals**, or
   **HTML artifact**), and choose **Create page**.
4. Hover any card to pin it, click its glyph tile to customize its pixel icon, or click
   **×** to delete it after confirmation.

### Read and edit the canvas

1. Open a page at `/pages/:slug/:pageId`. The header shows the **← Pages / *Area***
   breadcrumb, clickable pixel glyph, click-to-rename title, block count and updated
   date, and the action bar (**Pin to board**, **Edit layout**, **+ Add block**,
   **Save**, **Delete**).
2. By default the canvas opens in **reading mode** — prose renders via
   `LiveMarkdownEditor` (click any paragraph to edit inline), tables render in calm
   sheets with tabular numbers, charts use your active theme tokens, and HTML artifacts
   render live.
3. Choose **Edit layout** (or **Configure** on any single block) to bind databases,
   pick columns or saved views, edit HTML/SQL sources, move blocks up or down (**↑** /
   **↓**), or **Remove** a block.
4. Choose **+ Add block** to open the categorized block picker:
   - **Content & Artifacts:** **HTML artifact**, **Markdown**, **Date range** (at most
     one per page; renders as a compact top date filter bar).
   - **Live Data:** **Bound table**, **Metric**, **Chart**, **Saved view** (with a real
     picker over the area's saved views), **SQL script**.
   - **Life & Finance:** **Goal progress**, **Deadline**, **Budget vs actual**,
     **Net worth**, **Scenario compare**.
5. Choose **Save** (or press **Ctrl+S** / **Cmd+S**) to write the title and blocks to
   `domains/<slug>/pages/<pageId>.json`. An **Unsaved** pill appears whenever local
   edits have not been written yet.

### Sandboxed HTML artifacts & Dashboard embeds

An **HTML artifact** block (`kind: "html"`) renders self-contained HTML, CSS, and
JavaScript inside a strict `<iframe sandbox="allow-scripts" srcdoc="...">` frame:

- **Zero vault or network access:** `allow-same-origin` is never granted and a strict
  CSP (`default-src 'none'`) blocks all outbound requests.
- **Automatic theme inheritance:** LifeQuest injects your live Forge/Nous semantic CSS
  variables (`--background`, `--card`, `--foreground`, `--muted-foreground`,
  `--primary`, `--border`, `--font-sans`, `--font-mono`, and state tokens) into the
  frame and updates them live when you switch skin or day/night mode.
- **Optional live SQL:** Supply a read-only SQL `SELECT` (or JSON `{ queries: [...] }`,
  no fetches) in `querySource`; the host executes it against `domain.sqlite` and
  injects the result into `window.LIFEQUEST_DATA`, re-running automatically whenever
  the vault updates.
- **Dashboard embedding:** Pinning a page that contains an HTML artifact to a Dashboard
  renders a live compact preview of the artifact directly inside the Dashboard card
  above **Open page →**.

### Pin or delete a page

- Choose **Pin to board** in the canvas header to pin or unpin the page on its area's
  Dashboard (respecting the board's lock), or add/remove it from any Dashboard's
  **Pin board** menu — see [Dashboard](./06-dashboard.md).
- Delete a page from its card (**×**) on `/pages`, from **Delete** in the canvas
  header, or from a Dashboard pin card. Every path asks for confirmation first, removes
  the JSON file, and strips matching pins from the area and Life boards without
  touching any underlying databases.

## The screen

Pages catalog (`/pages`)

| Part | What it does |
|---|---|
| Header | Eyebrow **Pages**, title **Pages**, count subtitle, and **+ New page** button. |
| Toolbar | Title/area search, **Area chips** (on **Life**), **Sort**, and **Cards** / **List** toggle. |
| **PINNED** / **RECENT** strip | Quick-access row of up to four pinned or recently opened pages. |
| Area sections & card grid | Collapsible per-area card grids with pixel glyphs, block chips, pin/delete controls, and **+ New in *Area***. |

Page canvas (`/pages/:slug/:pageId`)

| Part | What it does |
|---|---|
| Header | **← Pages / *Area*** breadcrumb, glyph picker, click-to-rename title, badges, and **Pin to board** / **Edit layout** / **+ Add block** / **Save** / **Delete**. |
| Block canvas | Reading-first stack of live blocks (rendered markdown, styled tables, KPI metrics, themed charts, saved views, finance reports, SQL scripts, sandboxed HTML artifacts). |
| **Add block** dialog | Categorized block picker for all thirteen block kinds. |

## Rules and behaviour

A page is JSON in its area at `domains/<slug>/pages/<pageId>.json` with `id`,
`domainSlug`, `title`, optional `icon`, `blocks`, `createdAt`, and `updatedAt`. A page
belongs to an unlocked area; locked areas are invisible to every read and archived
areas are not listed.

Block kinds. The stored schema supports thirteen kinds: **Markdown**, **Bound table**,
**Metric**, **Date range**, **Chart**, **Goal progress**, **Deadline**,
**Budget vs actual**, **Net worth**, **Scenario compare**, **Script**, **Saved view**,
and **HTML artifact** (`html`).

- A page may hold at most one **Date range** block (`YYYY-MM-DD`, start ≤ end).
- A **Bound table**, **Metric**, or **Chart** validates its `databaseId` and column ids
  against the area's database registry.
- A **Saved view** (`view-ref`) requires a non-empty `viewId`.
- An **HTML artifact** (`html`) requires a non-empty `title`, an `html` string capped
  at 256 KB, an optional `height` between 120 and 1600 px, and an optional read-only
  SQL `querySource` (same validator as scripts; fetches are refused).
- **Script** blocks require a non-empty `name` and a source string capped at 16 KB
  that parses as a read-only `SELECT` or JSON. An agent-written script may carry
  queries only; https fetches are refused on `apply_script_block`, `create_page` and
  `update_page`. A script block does not read a locked or archived area's database.

What the companion can do with pages.

| Path | Behaviour |
|---|---|
| `list_pages`, `get_page` | Reads. No approval. Returns pages including blocks. |
| `create_page` | Creates a new page in a live area, optionally populated with blocks (including live theme-aware `html` artifacts). Applies immediately without a Decision; the companion names the created page in chat. |
| `update_page` | Replaces or appends blocks (or updates title/icon) on an existing page. Applies immediately without a Decision; the companion names what changed in chat. |
| `apply_script_block` | Appends or replaces one **Script** block directly. Agent-written blocks carry queries only; https fetches are refused. |
| `run_script_block` | Runs read-only SQL queries without saving; https fetches are refused for agents. |

Live updates. Tables, metrics, charts, finance blocks, saved views, and SQL-backed HTML
artifacts re-read whenever the vault's data revision moves. When the page has no
unsaved local edits, page JSON itself also refreshes live if the companion updates the
page in chat.

## Tips and edge cases

- A page with no blocks saves and opens as an empty canvas.
- **Save** validates every block before writing. If a block is incomplete (e.g. a
  bound table with no database chosen), the save refuses with the engine's message and
  nothing is written.
- Removing a block or deleting a page never deletes the databases or rows it reads.
- Script queries are capped at 5 statements and 200 rows per query; HTML artifact
  `querySource` runs through the same read-only SQLite validator with fetches disabled.
- Locked areas stay hidden until unlocked in **Settings → Areas**.

## Related

- [Dashboard](./06-dashboard.md) — pin pages and live HTML artifacts onto a board
- [Data and databases](./19-data-and-databases.md) — the tables and views the blocks read
- [Finance kit](./20-finance-kit.md) — the starter pages and finance report blocks
- [Documents](./22-documents.md) — long-form markdown notes and wiki links
- [Companion](./24-companion.md) — how the companion reads and builds pages and artifacts
- [The Vault](./04-the-vault.md) — where page JSON sits in the folder layout
