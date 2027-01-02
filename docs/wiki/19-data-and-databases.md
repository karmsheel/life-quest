# Data and databases

The Data page holds your structured records. Each area owns one SQLite book in the vault —
`domains/<slug>/data/domain.sqlite` — and every database you create in that area lives in
that one file. You define columns, type rows in a table, import a CSV without trusting it,
and link a Google Sheet, Notion database or operator URL when a database should follow
something outside the vault. The single idea: your data is a file in your vault, and nothing
posts from an import until you accept it.

## Where it lives

**Home** wing → **Databases** (route `/data`). It opens in the centre pane as a board, with the
grey eyebrow **Databases** and the title **Databases**.

- The area lens in the window title bar filters the catalogue: **Life** shows every database in
  every live area, grouped into **Area** sections; an area lens shows that area's databases
  without a section head.
- The page is a board of cards, not a list: each card carries a 16×16 monochrome pixel
  **glyph**, the database name, its `N rows · N cols` shape, the short updated date, and — when
  the database is not local — a **Linked**, **Mirror** or **Kit** badge.
- **New database** in the header creates into the area lens when one is active. On **Life** it
  lands in the vault's base area, **Life**, with no area selector; a section's own
  **+ New in *Area*** pre-selects that area. A legacy vault with no base area keeps the area
  selector it always had.
- Clicking a database opens `/data/:slug/:dbId` — the database page. Opening one is
  remembered, so the **RECENT** strip can offer it again.
- **Data settings** in the header holds **Install Digital Mentors kit** (which adds the
  **Mentors** and **Mentor resources** databases plus a **Digital Mentors** starter page into
  **Life** for tracking prompts, strategies, tools, books, frameworks and recommendations with
  attribution and lookback notes), **Install Finance kit**, the **Capture** default-account
  selector and the **Exchange rate** panel when the **Finance** area is live; the Finance kit
  itself is covered in [Finance kit](./20-finance-kit.md).

Back to [Wiki home](./index.md).

## What it is for

An area database is the durable, queryable layer under the written parts of the vault: the
financial ledger is the shipped example, but any unlocked area can have its own tables. The
Data page is the operator's place to create a table, add a column, type a row, import a
statement, and decide which imported rows become real. The companion can read and write the
same tables through its tools; the rules about what lands are the app's, not the model's.

## How to use it

### Find, filter and pin a database

The toolbar under the header is how you read a catalogue of fifty without scrolling it:

- **Filter *N* databases…** narrows the board by database name and area name as you type, and
  the **PINNED** / **RECENT** strip steps out of the way while a query is active.
- The **area chips** — **All**, then one per area with a count — appear on **Life** when more
  than one area holds databases. Choosing one shows that area's cards without the section
  head; **All** brings the sections back.
- **Sort** reads **Recently updated** (the default), **A–Z**, or **Most rows**.
- **Cards** / **List** swaps the grid for the same cards as compact rows.
- A section's chevron folds that area away; the fold, the view mode and both strips are
  remembered per vault on this computer, not in the vault.
- **PINNED** shows up to four pinned databases; with nothing pinned, **RECENT** shows the last
  four you opened. The pin sits on the card, quiet until you hover or focus it.
- Clicking a card's glyph opens the pixel-glyph picker: choose any of the 28 marks, or
  **Reset to auto** to hand the choice back to the database's name. The choice is stored on the
  database, so it survives a reload and travels with `registry.json`.

### Create a database

1. Open **Databases** and choose **+ New database** in the header. With **Life** selected the dialog
   asks only for a **Name** and creates into the base area; an area lens creates into that area.
   **+ New in *Area*** on a section head pre-selects that area.
2. Type a **Name** and submit. The database is created empty with no columns and appears as a
   card in its area.
3. Open the database. Choose **+ Column** in the header (or **+** at the trailing edge of the
   table header), type a **Column name**, choose a type, and submit:
   - `text`, `number`, `date`, `checkbox`, `file`
   - `select` — also give **Options (comma-separated)**
   - `relation` — also choose an existing database in the same area from **Select database…**
4. Choose **+ New row** in the header or at the bottom of the sheet. Cells read calmly at rest;
   click any cell to edit inline (**Enter** or blur saves, **Escape** cancels). `select` cells
   display as pills and open a dropdown of options; `checkbox` cells toggle in one click; `file`
   cells keep their 64px thumbnail beside the path and expose **Attach** / **Replace** on hover,
   plus a **Remove file** (`×`) button that clears the cell while keeping the rest of the row
   (shrunk by the main process before it reaches the page; a PDF or missing file shows the plain
   path). Use the toolbar above the sheet to search rows or click a column header to sort; hover
   a row to reveal its **×** delete button.

### Import a file

1. In the header, choose **Import CSV / PDF**, then choose the **Target database** — every
   database in the current lens, so with **Life** showing you can import into any area's table.
2. Drop a `.csv` or `.pdf` on **Drop a .csv or .pdf file**, or click it to choose a file. The
   original is copied into the vault under `data/files/` before it is parsed, and columns are
   fingerprinted from their names.
3. If this shape of file has no mapping yet, the panel says "Map each source column to a
   database column." Map each source column — leave a source as **—** to ignore it — then
   choose **Propose mapping**. The mapping becomes a pending [Decision](./23-decisions.md)
   and the page says "Mapping proposed as a Decision. Approve it, then drop the file again
   to stage rows." Approve it in **Decisions**, then drop the same file again.
4. With a mapping in place, the file stages a batch (the page says `Staged <N> rows.`) and
   opens the database's **Ingest** section. The rows are not in the table yet.
5. Review the staged rows. A row already present by its `external_id` is marked **Duplicate**.
   You can edit a staged cell in place before accepting.
6. Choose **Accept** per row or **Accept all** for the batch. Only then do rows post into the
   real table. **Reject** / **Reject all** discard the batch's proposed rows and keep the
   batch out of the way.

A statement description mapped to `payee` is normalised to the merchant or item: a date, a
known account name, a category word or filler such as **spent on** is stripped. The full
description is kept in `notes` — a statement's own wording is never destroyed, and an
existing `notes` cell is left alone. The same cleaning runs on every write, so an accepted
statement row and a row typed by hand are held to one payee rule.

A PDF needs its rows extracted before it can be imported; the Data page's **Import** panel
sends the file without an extraction, so a PDF dropped there returns **Could not extract rows
from PDF**. In this build CSV (a spreadsheet export) is the reliable path from the Data page;
a PDF is accepted by the engine only when the caller supplies the extracted rows.

### Link an outside source

1. Open a database and choose **Link & sync** in the header.
2. Choose **Google Sheet**, **Notion** or **Operator URL**, supply the binding id and token
   (or the URL), choose the source-of-truth mode, and choose **Link**:
   - **Linked canonical** — the remote is the book; the local rows are a replica.
   - **Local canonical (mirror)** — the local book is authoritative; the adapter pushes to
     the remote.
3. A linked database shows a **Linked** or **Mirror** badge in its header and adds a **Sync**
   action beside **Link & sync**; opening **Link & sync** shows `Linked: <kind> · <mode> · last synced: <date or never>` with **Sync now**, **Unlink**, and any **Conflicts** to resolve.
4. If both sides changed the same row, **Conflicts** appears on the database page; resolve
   each with **Keep local**, **Keep remote** or **Skip**.
5. The Data page's **Refresh linked** pulls linked databases in the active area.

### Export and restore the book

1. Open **Settings** → **Vault** → **Books**.
2. **Export books** writes a git-portable JSON snapshot of the area's databases and rows to
   `domains/<slug>/data/books.json`.
3. To restore, switch on **Allow restore** for that area, then choose **Restore books**. The
   app validates the whole file first, backs up the current SQLite to `domain.sqlite.bak`, and
   only then replaces the live book. Restoring disarms the switch again when it completes.

### Collapse duplicates or delete a database

The Data page has no merge or delete control of its own — that path is the companion's, and it
waits in [Decisions](./23-decisions.md) like every other change to data that already exists.

1. Ask the companion for it in chat: "merge the three Supplement log databases into the newest
   one" or "delete the empty Projects database".
2. The companion reads the databases in that area first, then files **one** pending Decision
   naming the target database and, for a merge, every source. Filing writes nothing; the reply
   says a decision is waiting, not that the change is done.
3. Open **Decisions**, read the card, and **Approve** it. Rejecting leaves every database
   exactly as it was.

A merge does all of this in one approved step:

- Columns are matched **by name**, trimmed and case-insensitive. A source column the target
  does not have is added to it with its type and options; the target's own columns stay.
- A `select` column's options become the union of both sides; a `relation` column must point
  at the same database on both sides.
- Rows from every source are inserted into the target and keep their own dates, so a
  time-ordered table keeps its order.
- Exact duplicate rows are skipped — a row already in the target, or an earlier row of the
  same merge, is not inserted twice. Ask the companion to keep the duplicates when you want
  every row.
- Each source database is removed from the area once its rows are in the target. One
  Life-log line names the merge; one names each deleted database.

Deleting a database removes the database and every row in it. Neither a merge nor a delete can
be undone from the app, so approve only after reading the card's row counts.

The companion refuses to file the Decision, and names the reason, when:

- the database is linked to an outside source — **Unlink** it first, or the deleted local
  replica would come back on the next sync;
- the database belongs to the Finance kit;
- another database in the area has a `relation` column pointing at it — remove that column
  first;
- a saved dashboard view reads it — delete or repoint the card on the Dashboard first.

Two databases with the same name are what invited the duplicates in the first place, so the
companion will not create a second database whose name (trimmed, case-insensitive) already
exists in the area. It reuses the one that exists, or asks for a different name. The **New
database** dialog on this page is your own control and still allows a duplicate name.

## The screen

Data page (`/data`)

| Part | What it does |
|---|---|
| Header | Eyebrow **Data**, title **Databases**, lead "*N* books across *M* areas" on **Life** (or "*N* books in *Area*" on an area lens), and the four header actions. |
| **Refresh linked** | Syncs linked databases in the active area. |
| **Data settings** | Opens the settings dialog: **Install Finance kit** (when the **Finance** area is live and the kit is not installed), **Capture** — **Default capture account**, **Ask each time** or one of the transactional accounts — and the **Exchange rate** panel. |
| **Import CSV / PDF** | Opens the import dialog: **Target database** select, **Drop a .csv or .pdf file** drop zone, and the mapping form when a mapping is needed. |
| **+ New database** | Opens the create dialog: **Name** field (placeholder **New database name**), **Area** select (a legacy vault with no base area, or a section's **+ New in *Area***), and **New database**. |
| Toolbar | **Filter *N* databases…** search, the **area chips** on **Life**, **Sort** (**Recently updated** / **A–Z** / **Most rows**), and the **Cards** / **List** view toggle. |
| **PINNED** / **RECENT** | Up to four cards for the databases you pinned, or the last four you opened. Hidden while searching. |
| Area sections | One collapsible section per area with a count pill and **+ New in *Area***; the card grid draws three to four columns of cards, each with its pixel glyph, name, `N rows · N cols` and short date. Empty: **No databases yet.** |

Database page (`/data/:slug/:dbId`)

Reading comes first, editing second: the page opens on the sheet, not on forms.

| Part | What it does |
|---|---|
| Breadcrumb | **← Databases** back to the catalogue, then **/ *Area***. |
| Glyph | The database's 38×38 pixel mark. Click it to change it; the choice is stored on the database. |
| Header | The database name, a **Linked** / **Mirror** / **Kit** badge when it is not local (a local database wears none), and `N rows · N columns`. |
| Actions | **Sync** (linked databases only), **Link & sync**, **+ Column**, **+ New row**. |
| **Link & sync** | A dialog. Linked: `Linked: <kind> · <mode> · last synced: <date or never>` with **Sync now**, **Unlink**, and any **Conflicts** to resolve. Not linked: the adapter form. |
| **+ Column** | A dialog: **Name**, **Type** (seven types), options for `select` or the target database for `relation`, then **Add column**. The same dialog opens from **+** at the trailing edge of the sheet's header. |
| Toolbar | Row search (`Search N rows…`), the active period chip with **Clear** when a link filtered the rows, the active sort chip (click to clear), and the row count. |
| Sheet | Sticky header of monochrome type markers — `Aa` text, `#` number, `◷` date, `▾` select, `☑` checkbox, `⊞` file, `↗` relation — with the column name; click one to sort ascending, again for descending, again to clear. A quiet `#` index on the left, the cells, then a **×** delete key on the right that appears on hover. The sheet stretches down to the bottom of the page when its rows need the room and scrolls inside the card; with fewer rows it stops at its last row. |
| Foot | **+ New row** and the keyboard hint (*click a cell to edit · Enter saves · Esc cancels*). |
| Empty states | No columns: **No columns yet** with **+ Add first column**. No rows: **No rows yet** with **+ New row**. A search with no match: **No rows match “…”** with **Clear search**. |
| Ingest | Only drawn when a batch is staged. One block per batch with a fingerprint prefix and source kind; proposed rows editable, **Duplicate** column, **Accept** / **Reject**, **Accept all** / **Reject all**. |

## Rules and behaviour

The book lives in the vault. The law is that area databases live in the vault folder and the
product must never require a hosted database; adding data — a new database, a new row, a batch
of new rows — is the operator's agreement in chat and applies at once, while changing or
deleting data that already exists — including merging duplicate databases or deleting a whole
one — waits in Decisions, and adding a column to an existing
database is a schema change that waits too; a new or changed ingest mapping goes through
Decisions; batch rows post only after the operator accepts;
conversational capture refuses without an amount and an account; JSON restore needs an
explicit confirmed action. It is restated in [LAWS/DATABASES.md](../../LAWS/DATABASES.md).

| What | Where |
|---|---|
| Live rows (all databases in the area) | `domains/<slug>/data/domain.sqlite` |
| Database list, columns, source-of-truth mode, adapter binding, installed kits | `domains/<slug>/data/registry.json` |
| Git-portable JSON export | `domains/<slug>/data/books.json` |
| Original imported files | `domains/<slug>/data/files/<fileId>/<name>` |
| Ingest mappings, one JSON per mapping | `domains/<slug>/data/mappings/<mappingId>.json` |
| Adapter sync state | `domains/<slug>/data/sync-index.json`, `sync-queue.json`, `conflicts.json` |
| Views | `domains/<slug>/views/<viewId>.json` |
| Metric definitions | `domains/<slug>/metrics/<id>.json` |
| Metric events (manual metrics) | the area's `metrics` database in `domains/<slug>/data/domain.sqlite` |
| Disposable analytics cache | `.lifequest/cache/` |

The SQLite file (plus its `-wal` / `-shm` companions) and the cache are appended to the
vault's `.gitignore` when the vault is a git repository. JSON is the git-portable form; the
SQLite file is the live book. The area slug keeps its historical spelling: the Finance area is
**Finance** at `domains/financial/`.

### Locked areas

A locked area is absent from everything that reads the vault: its databases are not listed,
its folders are not offered, and the companion cannot see or name it. Unlock the area first —
[Areas](./05-areas.md), or the first-run interview in [Getting started](./02-getting-started.md).
The base area **Life** is always unlocked and owns records that name no narrower area.

### Adding data from chat is direct; changing it waits

This is the 0.2.1 split, and it is the one rule that matters most on this page:

- Writes that apply immediately after the chat confirmation. `create_database` (with its
  columns, validated first, and refused when the area already has a database with that name),
  a new row through `upsert_row` without an `id`, and a batch
  of new rows through `insert_rows` (at most 200, no row ids) are written at once. The
  operator's agreement in the chat is the confirmation; there is no Decision card afterwards,
  so each write is logged instead: `database.created`, `database.row.created` or
  `database.rows.created`. The reply may claim a database or row exists only when the result
  said `applied: true` / `posted: true`.
- Writes that still wait in Decisions. `upsert_row` with an `id` (an update),
  `delete_row`, `add_column`, `add_column_option` (appending a choice to an existing
  select column, e.g. adding *meditation* to a Daily practices `kind`), `delete_database`
  and `merge_databases` file one pending Decision
  and write nothing until you approve it. A rejected proposal must not be silently retried.
  The companion says a decision is waiting, never that the database is merged or deleted.
- A `create_database` schema is validated before anything is written, and `insert_rows`
  validates every row and applies the batch in one transaction — a bad row is named in the
  error and nothing lands.
- Paired agents follow the same split inside their granted areas.

The old `autoApproveInserts` allowlist is retired. Vaults that still carry the key open
normally and the value is ignored rather than deleted; nothing reads it for a decision.
Settings → Hermes describes the behaviour instead, in a **Database writes** row whose text
says a new database, row or batch is written when you agree to it in chat and that changing
or deleting existing data still waits in Decisions.

### Decisions are one global shelf

The Decisions inbox and the rail's badge are **not** filtered by the area lens: a pending
Decision filed in any area is visible and counted, whichever lens you are standing in.
Nothing in the studio reads them per area: the inbox is the only door.
Approve, reject and the inbox's edit path are covered on [Decisions](./23-decisions.md).

### Columns and validation

The seven column types are `text`, `number`, `date`, `select`, `checkbox`, `relation`, `file`.
A `select` needs at least one option; a `relation` must name an existing database in the same
area. `number` cells reject values that are not finite numbers with `Column <name> expects a
number`. Unknown column ids in a row write are refused. A `file` cell stores a file up to
25 MB and refuses active content (HTML, SVG, scripts, executables).

### Ingest is staged, always

A batch starts `awaiting-mapping` with no mapping, or `staged` when a mapping matched its
fingerprint. Its rows start `proposed`. A batch is `accepted` or `rejected` only when no
proposed rows remain. Accepting posts the rows through the ordinary row writer, so a posted
row is the same kind of row as one typed by hand, with `external_id` filled when the file
carried one. The mapping is a Decision even when you propose it yourself from this page.

The fingerprint is a SHA-256 of the column names, trimmed, lower-cased and whitespace-
collapsed. Rename a source column and it is a new mapping, which is another Decision.

### Sync and conflicts

**Linked canonical** means the remote is the truth; local edits are written up and remote
changes pulled down. **Local canonical (mirror)** means the local book is the truth and the
adapter pushes to it. If a pull finds both sides changed, the row is recorded as a conflict
rather than silently overwritten, and the database page asks per conflict. With no network,
linked writes queue in `sync-queue.json` instead of failing the studio.

Linked-source links are operator-only. An agent cannot link or unlink an adapter and cannot
read the secret; adapters are a bridge to a remote book, not an agent capability.

### Views, SQL and the companion's reads

Views are cards, not a table screen. A saved view is a live query spec stored as JSON and
drawn as a Dashboard card or a page block. The available presentations are `table`, `bar`,
`line`, `metric` and `list` — there is no kanban or calendar view. You can change a card's
drawing with the presentation buttons on the card itself; creating or rewriting a view is done
by the companion. On an unlocked Dashboard board its change lands at once; on a locked board
it files one pending Decision. See [Pages](./21-pages.md) for view blocks inside a page.

The studio has no SQL console, and no Data screen accepts a query. The engine's own reads are
parameterized, and the only operator-facing SQL is a **script block** on a page: a read-only
`SELECT` (or a `{sql, params}` list) against the area's SQLite. An agent never gets a raw SQL
socket; it works through the database tools.

The companion's read tools need no approval: `list_databases`, `get_database`, `list_rows`,
`get_row`, `list_decisions`, dashboard reads and view previews. Its write tools follow the
split above. Views saved to an unlocked Dashboard board are applied directly; on a locked
board they wait in Decisions. Conversational capture is the other direct write, and only when
the amount and account are clear — see [Finance kit](./20-finance-kit.md).

### Metrics: definitions and dated events

A metric is the operator's named measurement for an area, and it is one object
with one query path:

- **Where a definition lives.** One JSON per metric at
  `domains/<slug>/metrics/<id>.json` — the same per-object pattern as saved
  views, so a definition is git-portable and two concurrent edits cannot drop
  each other. It carries the label, the unit, the source, the aggregation, an
  optional target and display formatting.
- **A `derived` metric** carries one view spec: a database in the area, filters,
  a measure and its column, and a date column the period window acts on. It is
  validated when it is defined, so a bad spec is refused before a figure or a
  report can use it. A metric spec must answer exactly one value: no composed
  blocks, no grouping, no series, no row listing.
- **An `events` metric** has an `eventKey` instead of a spec. Logging an event
  writes one dated row into the area's **Metrics** database (columns `date`,
  `metric`, `value`, `note`; the `metric` cell is the eventKey), with today and
  `1` as the defaults. "Training sessions" is the count of those rows and
  "Training minutes" the sum of their values, so two definitions can share one
  event key with no roll-up rules.
- **A `signals` metric** counts **Notebox** captures instead of reading rows.
  The chain stays the one copy of a capture — nothing is copied into a database
  — and the definition carries the filter: the scope (**vault**, every area, or
  **area**, the definition's own), and optional kinds (`text`, `image`, `file`,
  `link`), signal types and triage statuses. It folds with **count** only. See
  [Notebox](./15-quick-notes.md#tracking-the-notebox).
- **Reading a value.** A derived or events definition compiles to an ordinary
  view spec whose window is the review period (and the previous period of the
  same cadence), and the view engine runs it — the same path a dashboard card
  takes. A signals definition counts the chain over that same window. A window
  with no rows answers "no data", never a fabricated zero — except a signals
  count, whose 0 is measured because the chain holds every capture.

The `metrics` database is created with the first events metric definition (or the
first logged event, whichever comes first), only in a live area, and it is
reused with its columns intact afterwards. Creating a definition and logging an
event apply immediately; editing or deleting an existing definition is proposed
in Decisions and applies only when you approve it, with a stale check that
refuses the change if the definition moved in between. The companion's tools are
`define_metric` (which takes `source: "signals"` too), `log_metric`,
`list_metrics` and `get_metrics_summary`.

### JSON restore is deliberate

`books.json` is not watched or auto-imported. A restore validates schema version, that the file
is an export of this area, unique database ids, case-insensitive unique column names, column
types, timestamps and every cell — including that a `file` cell names a stored asset for this
area — before it touches anything, then backs the SQLite file up and replaces it. The registry
merge keeps databases that are not in the export.

## Tips and edge cases

- A database has no rename or delete control in the studio. The catalogue and the column set are
  managed through the app and the companion; a whole database is merged or deleted only through
  a Decision the companion files — see **Collapse duplicates or delete a database** above. The
  SQLite file is not meant to be edited with an external SQLite browser while the app is open.
- Column deletion is not offered; new columns append to the right. If you need a different
  column set, create a new database and move rows through the companion.
- A dropped PDF is not extracted by this page. If the import says **Could not extract rows
  from PDF**, export the statement as a CSV and drop that instead.
- Accepting rows is per batch. An accepted batch leaves the **Ingest** section; only
  non-accepted batches are listed. The source file stays under `data/files/` as provenance.
- **Accept** posts the rows it can. If one row cannot be written — a dd/mm/yyyy date from a
  statement export, a value the column refuses — the rest still land and the panel says how many
  were accepted and why the others were not; the refused rows stay proposed so you can fix the
  cell and accept again. Imported rows carry a `provenance` stamp (`csv:<file id>`) when the table
  has that column, so an import is distinguishable from something you typed.
- Duplicate flags are advice, not a block: accepting a row marked **Duplicate** posts it, and
  the table will then hold both.
- The import target list only offers databases in the selected area. Change the lens before
  importing into another area's table.
- With **Life** showing every area, there is no single area for **Refresh linked** to sync;
  open the database and use its **Refresh**.
- Restoring `books.json` overwrites the live SQLite rows with the exported ones. It is not a
  merge of rows; anything typed after the export and absent from it is gone from the live
  book, which is why the **Allow restore** switch and the `.bak` backup exist.
- `domain.sqlite` is not a file to commit. JSON (`registry.json`, `books.json`, `mappings/`,
  `views/`) is what a git-backed vault should carry.
- A vault written before areas had locks keeps every area it ever had: an absent `unlockedAt`
  means unlocked.

## Related

- [Finance kit](./20-finance-kit.md) — the shipped ledgers, receipts and FX that ride on this
  machinery
- [Pages](./21-pages.md) — page canvases, view blocks and script blocks that read a database
- [Decisions](./23-decisions.md) — the global inbox, and where an update, delete, column or
  mapping change waits
- [Areas](./05-areas.md) — Life, locked areas and the lens that filters this page
- [The Vault](./04-the-vault.md) — the folder layout these files sit in
- [The Companion](./24-companion.md) — how the agent reaches the tables
