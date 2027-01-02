# Library

The Library is the vault's single surface for all primary source material:
every file you keep (pictures, PDFs, uploaded documents, video, voice
recordings, web links), every authored vault document (**Notes**, **About Me**,
**Doctrine**, **Projects**, and **Ideal State**), and every **Daily Journal**
entry. Instead of nesting separate pages in the left rail, everything lives
under **Library** behind kind tabs, document sub-type tags, search, area, and
tag filters. Clicking any document or journal card opens its editor directly.

## Where it lives

- **Home** wing → **Library**, rail label **Library**, icon Image, route
  `/library`. It is a single flat row on the left rail — **Documents**, **Daily
  Journal**, and **About Me** are no longer nested sub-pages under it. Library
  stays highlighted in the rail while you edit a document, journal entry, or
  **About Me** opened from it.
- `/images` is the page's old address. It redirects to `/library`, so a saved
  rail pin or a stored link still lands here.
- **Define** wing → **Vision** (`/vision`) carries the **Vision board** below its
  doctrine cards. That is where pictures are composed into a vision document.
  The board is scoped to the **area lens**: **Life** edits `assets/board.json`
  and an area lens edits `domains/<slug>/vision-board.json`.
- Asset files live at the vault root: `assets/files/<uuid>/<name>`,
  `assets/index.json` and `assets/board.json` (with each area's own board under
  `domains/<slug>/vision-board.json`). Authored notes live in `documents/`,
  Ideal State in `notes/ideal-state/`, projects in `projects/`, doctrine in
  `domains/<slug>/`, daily notes in `notes/daily/`, and About Me in
  `.lifequest/about.md` (with its evolution history in
  `.lifequest/about-history.jsonl`).

Back to [Wiki home](./index.md).

## What it is for

A file is often the point: a photograph of the flat, the signed contract, the
recording of the call, the link you keep meaning to read. Before the Library
those files went four different ways — a picture library, a doctrine's `media/`
folder, a capture's own attachments, a database's `data/files/` — and nothing
could list them together. The Library is that list. It keeps the bytes as files,
classifies them by their bytes rather than their names, and lets you caption,
tag, file and delete them in one place.

## How to use it

### Add files

1. Open **Library**. Choose **Upload files** in the Library header, or drop files
   anywhere on the page. The picker accepts any file, several at once; the drop
   overlay says **Drop files to add them to the library** while a drag is over
   the page.
2. The vault sniffs each file's leading bytes and stores it. Pictures (PNG,
   JPEG, GIF, WebP), PDFs, video (MP4, MOV, WebM) and audio (MP3, WAV, OGG, M4A)
   are recognised by their own signature; a document (`.md`, `.txt`, `.csv`,
   `.json`, `.docx`, `.xlsx`, `.pptx`) is classified by its extension; anything
   else is **Other**. A file larger than 25 MB is refused, and so is active
   content — an HTML page, an SVG, a script, an executable — by both its bytes
   and the extension it keeps.
3. A successful upload reports it: `"<name>" added to the library.` for one,
   `N files added to the library.` for several. While it runs the button reads
   **Uploading…**.
4. Adding the same file twice does not duplicate the bytes: the store recognises
   the content hash and folds the new areas and tags into the asset it already
   has.

### Add a link

Choose **Add link**, type the address (an `http` or `https` URL) and, if you
like, a name, then **Save link**. A link stores no bytes; its card shows the URL
and opens it in your browser.

### Caption, tag and file

1. Each card has a caption field (placeholder **Add a caption**), the file's
   name and size, an **Area** picker and a **Tags** field.
2. A caption or a tag saves about a second after you stop typing, and when the
   field loses focus, so you do not have to press anything. Tags are lowercased,
   trimmed, and comma-separated.
3. The **Area** picker files the asset under a live area, or leaves it at
   **Vault** — the default, meaning it belongs to the whole vault rather than one
   area. Picking an area adds it; the asset keeps the areas it already had.

### Filter the grid

- The kind tabs — **All**, **Images**, **PDFs**, **Documents**, **Daily
  Journal**, **Links**, **Other** — each carry a count.
  - **All** lists every asset, authored document, **About Me**, and **Daily
    Journal** entry in the vault.
  - **Documents** brings together authored vault documents (**Notes**, **About
    Me**, **Doctrine**, **Projects**, **Ideal State**) and uploaded document
    files, with a sub-type chip strip to filter by special document tag.
  - **Daily Journal** lists every written day with its weekday and excerpt;
    clicking a card opens that day in `/documents/daily-journal`.
  - **Other** holds video, audio and anything the store could not classify, so
    no file is ever hidden.
- A search input filters by title, file name, caption, excerpt, area, or tag.
- **Area** narrows to one area, **Vault** to vault-wide items (unassigned
  assets, **About Me**, **Ideal State**, **Daily Journal**), **All** to
  everything.
- **Tag** narrows to one of the labels already in the library (asset tags and
  built-in document tags).

### Consolidate older vault files

When a vault still holds files in pre-store folders (`images/`,
`domains/<slug>/data/files/`, `domains/<slug>/media/`,
`.lifequest/signal-chain/files/`, or `attachments/`), **Library** surfaces an
amber banner showing the exact file count, total bytes, and source folders, with
a **Consolidate into Library** button. Pressing it files the consolidation
proposal in [Decisions](./23-decisions.md) so approving moves those files into
`assets/` and rewrites references cleanly.

### Remove an asset

Choose **Remove**. It asks first: **Remove this asset?** — `"<name>" will be
removed from the vault. A record that still cites it will refuse the removal.` —
with the confirm labelled **Remove asset**. When a record still cites the asset
(a database row — named by its title — with its area and column, a vision-board
block, a capture, or a doctrine document), the refusal names that record and
offers an **Asset is still in use** confirmation with **Unlink & delete** to
clear every citing reference and remove the asset in one step (keeping the
database row's other cells). Locked doctrine documents are never edited in
place — unlock them first. You can also clear a database `file` cell manually
with its **Remove** (`×`) button on the database page first.

### Write the vision board

1. Open **Vision** from the Define wing. Below the doctrine cards is the **Vision
   board** panel: *Write the vision as blocks. Pictures come from the Library —
   add one with Picture, or drop one straight into the document.*
2. Use the **Add** toolbar at the foot of the document: **Text**, **Heading**,
   **Bullets** or **Picture**.
3. Type in a text block: **Enter** splits the block at the caret and starts the
   next one; **Backspace** at the start of an empty block removes it. In a
   **Bullets** block, **Enter** adds the next line. Each block has **Move block
   up**, **Move block down** and **Remove block** controls.
4. Choose **Picture** to open **Add a picture**, the library picker, and choose a
   picture; **Close** dismisses it. With no pictures yet it says **Upload a
   picture from the library first.**
5. Or drop or paste a picture straight into the document: it is added to the
   library and inserted as an image block in one step. Each picture block has its
   own caption field.
6. The document autosaves about a second after the last change; Ctrl/Cmd+S saves
   now. The status beside the heading reads **Saved**, **Saving…** or **Not
   saved**, and a refusal names the vault's reason.
7. With no blocks the document says **The document is empty. Start with a text
   block, or add a picture.**
8. The header carries a **Canvas** / **Document** switch. **Canvas** draws the
   blocks as a multi-column mood board of tiles; **Document** draws the same
   blocks as one linear column. In **Canvas** mode each non-heading tile has an
   **Expand tile** / **Compact tile** control that toggles its span between one
   and two columns; headings always span the full row, and a wide tile clamps to
   one column in a narrow container.
9. To generate a picture instead of uploading one, choose **Generate** in the
   **Add** toolbar beside **Picture**. The inline panel takes a prompt, a
   **Size** (Square 1024×1024, Landscape 1536×1024, Portrait 1024×1536) and an
   optional **Model** (default `gpt-image-1`). **Generate & add** sends the
   request through the companion's configured OpenAI-compatible endpoint using
   its OS-stored API key (via the sealed transport — the key never enters the
   vault), sniffs the returned bytes as a real picture, saves it in the Library
   under the active live area with the tags `vision` and `ai-generated`, and
   inserts it as a picture block captioned with the model's revised prompt.
   **Close** dismisses the panel; a refusal stays inline so the prompt is not
   lost. With no key configured the panel says **Configure an API key in
   Companion settings to generate vision images.**, and a locked or archived
   area refuses before any API call. The renderer names only the prompt, size,
   model and board scope — the main process drops any other field from the
   request, so the endpoint and key always stay the operator's configured ones.
10. Switch the **area lens** to edit another board. **Life** edits the vault-level
    `assets/board.json`; an area lens edits that area's own
    `domains/<slug>/vision-board.json` and titles the panel **<Area> Vision
    board**. A pending draft is flushed to the board it belongs to before the next
    one loads. A picture dropped or pasted while an area lens is active is filed
    under that area in the Library (a generated picture is filed under the
    active live area too).

### Open the document from the library

The Library header carries one cross-link: **Open the Vision page**, so the
library and the document it feeds are one click apart in either direction.

## The screen

**Library** (`/library`)

| Part | What it does |
|---|---|
| Header | Eyebrow **Library**, title **Library**, the store's purpose, and **Open the Vision page**. |
| Library bar | Count, **Upload files**, **Add link**. |
| Add link form | URL, an optional name, **Save link**, **Cancel**. |
| Kind tabs | **All**, **Images**, **PDFs**, **Documents**, **Links**, **Other**, each with its count. |
| Filters | **Area** (All / Vault / live areas) and **Tag**. |
| Grid | One card per asset: a picture preview or a kind badge with the name and size, a link's URL, the caption field, name and size, the area picker and the tags field, and **Remove**. |
| Empty / loading | **Nothing here yet.** with the upload hint, **Nothing matches these filters.**, or **Loading the library…** |
| Missing file | **Missing from the vault** on a picture card whose bytes have gone. |
| Banners | Upload, link and removal notices, or the vault's refusal. |
| Drop overlay | **Drop files to add them to the library**. |

**Vision board** (on `/vision`)

| Part | What it does |
|---|---|
| Heading | **Vision board** (or **<Area> Vision board** on an area lens), with **Saved** / **Saving…** / **Not saved**, and the **Canvas** / **Document** switch. |
| Blocks | Text, heading, bullets and picture blocks, each with move-up, move-down and remove controls; in **Canvas** mode non-heading tiles also carry **Expand tile** / **Compact tile**. |
| Picture block | The picture, its caption field, and **This picture is no longer in the library.** when it is gone. |
| **Add** toolbar | **Text**, **Heading**, **Bullets**, **Picture**, **Generate**. |
| **Add a picture** | The picture picker, with **Close**. |
| **Generate a vision image** | The inline generation panel: a prompt, **Size** (Square / Landscape / Portrait), a **Model** (default `gpt-image-1`), an inline refusal, **Generate & add** (reads **Generating…** while busy), and **Close**. |

### Bring an older vault's files across

A vault written before the Library keeps its files in five older places — the
picture library, a database's `data/files/`, a doctrine's `media/`, a capture's
own attachments, and the chat's `attachments/`. **Consolidate the library**
(`library:consolidateDryRun` / `library:consolidate`) moves them in, once:

1. The **preview** is a dry run: it writes nothing at all — no journal, no index
   row, no byte moved — and reports, per store, the file count and the bytes, the
   duplicate sets a hash finds, the paths it cannot parse, and the references
   that already point at a missing file.
2. Filing **Consolidate N file(s) into the Library** puts that preview in
   Decisions. Nothing moves until you approve it; approving runs the migration.
3. It drains one store at a time and appends each finished file to
   `.lifequest/migrations/assets-v1.json`. A run that stops halfway (a closed
   laptop, a crash) resumes where it stopped: nothing already moved is copied or
   indexed twice.
4. Every reference is rewritten: a vision-board block's picture id, a database
   `file` cell, a doctrine document's `media/<name>`, a capture's attachment, and
   the chat picture paths in the vault's session journals.
5. It refuses before writing, naming the item, on a symlink that leaves the
   vault, a legacy JSON file that does not parse, or a hash that collides with an
   asset whose file has gone. A file that is simply missing is reported as a
   warning, not a refusal, so one deleted picture cannot block the vault.
6. After it runs, every rewritten reference is re-read and its bytes proved on
   disk; the report carries the counts. A second run moves nothing.

## The Dashboard card

**Library** (`library-store`) is a built-in Dashboard card: the store by kind —
**Images**, **PDFs**, **Documents**, **Links**, **Other** with their counts — and
the five newest files by name with the areas they belong to. It is text only (no
thumbnails on the board) and its link opens `/library`. Add it from **Add pin**;
it is offered rather than seeded, so an update never rearranges a board you
arranged.

## Rules and behaviour

Files are the assets; JSON is the index and the document.

| Path | What it is |
|---|---|
| `assets/files/<uuid>/<name>` | The original bytes, kept exactly as uploaded, under the asset's own directory |
| `assets/index.json` | The index: id, name, kind, mime, bytes, sha256, caption, areas, tags, source, createdAt |
| `assets/board.json` | The Life lens's vision document: ordered typed blocks, its layout (`canvas` or `document`) and its update time (a vault that still has `images/board.json` is read from there until the migration) |
| `domains/<slug>/vision-board.json` | An area lens's own vision document: the same block list, defaulting to layout `canvas`; each block carries an optional tile `span` of `1` or `2` |

The index is a cache beside the source of truth: an index row whose file has
gone is still listed and drawn as missing rather than silently dropped, so you
can see what happened.

Format and size are decided by the bytes. A picture, a PDF, a video or a
recording is recognised by its own signature; the file name and the declared
type never decide, and active content is refused by the bytes as well as by the
extension. The name is reduced to one label and never used as a path; the file
keeps its operator-facing name inside the asset's own directory. The ceiling is
25 MB (`ASSET_MAX_BYTES`), the same as a database attachment.

Every read and write is guarded. Reads and writes go through the vault's
physical-containment check, and reads also refuse a symlinked leaf. The page never
receives a filesystem path: bytes come back over the bridge and are drawn from
`blob:` URLs, which keeps the CSP's `file:` door shut.

Store edits are serialized. Save, caption, tag and delete are read-modify-write
over one JSON file, so a concurrent upload and caption edit cannot drop each
other; the engine holds one chain per store. The vision board's whole-document
save takes its own chain, so an autosave that started earlier cannot land after
a later edit.

A locked or archived area is invisible to the store. An asset filed only under
one is not listed, not returned by id, and its bytes are not served; an asset
that also sits in a live area is shown with only its live areas. An identical
upload from an area the caller does not see becomes a new asset in the caller's
own area instead of folding into that record.

A deletion is reference-checked. By default, the store refuses while a database
`file` cell (`asset:<id>`), a vision-board block (on the Life board or any live
area's board), a signal-chain capture, or a doctrine document still cites the
asset, and the refusal names which one — for a database cell, the row's title,
the database, the area and the column. In the Library UI, you can either clear
the reference manually first or choose **Unlink & delete** to clear every
citing reference (database `file` cells, vision-board image blocks, capture
attachments, and unlocked doctrine markdown links) and delete the asset in one
step. Locked doctrine documents are never modified in place and still refuse
until unlocked.

The board is a document, not rich text. Its block kinds are `text`, `heading`,
`bullets` and `image`; an image block names an asset id, and a block whose
picture has gone is kept and drawn as missing rather than silently removed.
Validation on write bounds it: at most 1,000 blocks, unique safe ids, known
kinds, 20,000 characters of text, 500 for a heading, 200 bullet lines of 2,000
characters, 2,000 for a caption, optional `span` `1` or `2`, layout `canvas` or
`document`, and 2 MB serialized for the whole document. An area board is read
and written only through the live-area capability gate: a locked, archived or
invalid area answers not found and writes nothing.

The Library is the destination for every new attachment in the app:

- A database `file` cell stores `asset:<id>`; a cell written before the store
  still holds its `domains/<slug>/data/files/...` path and still reads.
- A chat or composer attachment lands here and rides the turn as `asset:<id>`.
- A capture's picture or file lands here from the Notebox.
- A picture pasted into a doctrine document lands here and the markdown cites
  `asset:<id>`.
- An agent imports a file with `create_asset` rather than saving loose files.

The companion's tools are `list_assets`, `get_asset`, `create_asset`,
`update_asset`, `link_area` and `delete_asset`. Five of them write at once, as
they do for you; `delete_asset` files a Decision, and the approval runs the same
reference check.

## Tips and edge cases

- The store belongs to the vault, not an area. Switching the area lens changes
  nothing here; the **Area** filter is how you narrow it.
- A deletion is permanent — the bytes are removed from `assets/files/` — but a
  vision board that cited the picture still holds its block and its place, so the
  sentence around it survives. Replace it from the picker.
- A card that has lost its file draws **Missing from the vault**. You can still
  caption or remove the row; the bytes are already gone.
- Captions and tags save on their own. There is no Save button on the Library,
  and typing a caption and immediately closing the app is the one way to lose the
  last edit.
- Uploading the same file twice keeps one asset: the content hash is matched and
  the new areas and tags are merged into the existing row.
- The vision board is autosaved but has no draft state outside the vault.
  Ctrl/Cmd+S is the same write, and a refusal stays on screen until it is
  retried.
- Pasting a picture into a text block adds it to the library and inserts it; it
  does not embed the bytes in the block. Every picture on the board is a library
  asset, which is why removing it from the Library marks the block missing.
- A picture library from an older vault still reads: its pictures are listed
  from `images/library.json` until the migration moves them into `assets/`, and
  the board reads `images/board.json` until then too.
- **Generate** files its picture in the same Library: a generated image is a
  normal asset (sniffed PNG, JPEG, GIF or WebP) tagged `vision` and
  `ai-generated`, with the model's revised prompt as its caption, filed under
  the active live area. The API key is stored by the OS outside the vault and
  bound to the Companion endpoint; a `url` returned by the API is fetched
  without the key, and HTML/SVG/corrupt bytes are refused before anything is
  saved. A locked or archived area fails closed without spending a call.

## Related

- [Doctrine](./07-doctrine.md) — the Vision page the board sits under
- [The vault](./04-the-vault.md) — where `assets/` sits in the folder layout
- [Pages](./21-pages.md) — the other block canvas, built from live queries
- [Notebox](./15-quick-notes.md) — picture captures, kept with the capture
- [Finance kit](./20-finance-kit.md) — receipt images, attached to ledger rows
- [Security](./29-security.md) — the containment and sniffing behind every read
