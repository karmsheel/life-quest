# Progress

Last updated: 2027-01-02 · master `52a6e8d9`

What shipped, what broke, and what is next. This is the in-clone record: the detailed release
notes are assembled in `.scratch/` (gitignored) into GitHub Releases, and the published
Releases page is generated from that feed — so neither survives in a fresh clone. This file
does. It is short on purpose: one section per release, plus the current state at the top.

## State

| | |
|---|---|
| Current release | **0.5.4**, tagged 2027-01-02 |
| Released since | 0.5.3 (12-31), 0.5.2 (12-29), 0.5.1 (12-27), 0.5.0 (12-26), 0.4.13 (12-24), 0.4.12 (12-21), 0.4.11 (12-18), 0.4.10 (12-17), 0.4.9 (12-16), 0.4.8 (12-14), 0.4.7 (12-13), 0.4.6 (12-10), 0.4.5 (12-09), 0.4.4 (12-05), 0.4.3 (12-04), 0.4.2 (12-02), 0.4.1 (12-01), 0.4.0 (11-30), 0.3.7 (11-29), 0.3.6 (11-28) |
| Master | `52a6e8d9` (the 0.5.4 release commit); the next queue is [`TASKS.md`](TASKS.md) |
| Next | work [`TASKS.md`](TASKS.md)'s feature queue |
| Open gates | `npm run typecheck` and `npm run docs:check` green at `v0.5.4`; Windows packaged smoke (`apps/desktop/e2e/artifacts/packaged-smoke.json`, 13/13 PASS), macOS build & packaged smoke (`release-mac` run `53287776006`, green on `macos-latest`), and live `latest.yml` feed (`0.5.4`) all verified |

## Release history

### 0.5.4 — 2027-01-02

**The Define wing breaks out into five dedicated pages with a unified Vision workspace.** **Beliefs**, **Principles**, **Purpose**, **Strategy** and **Ideal State** each open on their own page while **Vision** unifies Vision & Desire prose with the per-area visual board. Every doctrine page adds an inline **Evolution** ledger, prose diff and line-level blame margin.

**Task priority, derived urgency, soft inheritance and mindshare mentions.** Task Manager and the Dashboard surface explicit task priority beside derived urgency from deadlines and schedules, inherit context softly from linked projects and goals, and track mindshare mentions.

**Companion self-archiving and Phone Door voice models.** The built-in companion gains `archive_chat` to archive its own finished conversations (leaving pinned chats untouched), and the Phone Door serves allowlisted on-device voice models over `/api/phone/voice-models/*`.

**Floating-rail agent picker and leading-edge linked task indicators.** The agent picker adds a floating-rail mode that sizes to fit its agents (with a wider side rail that drops the horizontal scrollbar and anchors icons at the bottom), and linked task indicators move to the leading left edge of chat rows and mirror in the tab strip.

Fixed: locked and archived areas are fenced out of Life-Chain captures and Overview extension card data, and Life-Chain capture titles and bodies are bounded; area lifecycle paths refuse symlinked folders; project delegation and workshop prompt data are fenced; and WAV decoding refuses headers with implausible sample rates or lengths before allocating.

### 0.5.3 — 2026-12-31

**Each project page is a tabbed HQ.** Opening a project lands on a workspace of rooms. **Action** switches between **Pipeline** — the project's own **Project Notebox** captures beside a project-scoped Kanban with inline capture and one-click **→ Task** promotion — **Full Board** (the Task Manager Kanban locked to the project, with Triage Split, Horizon Ledger, drag-and-drop and **Send to agent**) and **Roadmap**, an interactive Gantt plotting the project window, milestones and dated tasks. **Knowledge** holds the **Context** document, custom sections added with **+ Add section** (**Markdown note**, **Checklist** with promote-to-task, **Links & resources**, **Milestones track**), editable **Repositories** (`repoUrls`), the project's **Signals & Notebox** archive and its tagged **Library** assets. **History** lists the progress timeline and filed **Decisions** newest first. A project can be pinned to the navigation rail across every wing, and records **Type**, **Source** and **Source link** beside its existing attributes.

**A Manager / Triage agent, a living Playbook and an ADE workshop connector live on the project.** The **Agents** room assigns the project's manager or triage agent, keeps its **Playbook** corpus and ordered **Triage Routing Rules** (in `packages/vault-core/src/project-triage.ts`), and routes delegation to a **Cloudroom ADE workshop** (the first choice) or the built-in companion, with a workspace target and default machine / provider / model. **Workshop runs** list in the room with **Sync** and **Accept & Done**, the connector lives in `apps/desktop/electron/workshops/`, and the Agents tab badge counts the active runs.

**On-device voice: TinyASR dictation and NeuTTS Mini 1 read aloud.** **Settings → Voice** (the fifteenth tab) installs TinyASR language packs on demand (~32–39 MB, plus a ~1.9 MB Silero VAD) and the composer's microphone button streams dictation into the draft with the active area and page as context hints; the WebAssembly runtime lazy-loads in a worker on first dictation and unloads after five idle minutes. **NeuTTS Mini 1** streams local speech through a native out-of-process worker with telemetry compiled off: the ~80 MB Q8 models are SHA-256 verified before install, 20 stock voices or a cloned voice from a 5–8 second WAV are selectable, **Auto-speak companion replies** and **Read aloud / Stop** beside **Copy** play replies sentence by sentence, and phone voice-note transcription chooses **Auto**, **Local only** or **Companion API** while always keeping the raw audio. Models, runtimes and voices live in the app profile, never the vault ([`LAWS/VOICE.md`](LAWS/VOICE.md)); the gated model's Hugging Face token is sealed in OS secure storage bound to `huggingface.co` and sent only through the sealed transport.

**The Catalog installs official themes and sandboxed dashboard cards into the vault.** **Customizations → Catalog** browses, installs, updates and rolls back official themes and read-only dashboard cards without a new app release. A package is verified against its declared SHA-256 before anything is written, installed items live under `.lifequest/extensions/` with the last five versions under `.lifequest/extension-history/`, and cards render in an opaque-origin sandboxed iframe (`default-src 'none'`, no network, no bridge) that receives only the read-only data slices its manifest declares, filtered by the active area lens. Update checks fetch one shared static `registry.json` and never send the installed id list; auto-update is off by default with per-card or per-theme opt-in; an official card may override a built-in card and falls back the moment it is disabled ([`LAWS/EXTENSIONS.md`](LAWS/EXTENSIONS.md)).

**macOS desktop builds ship alongside Windows.** Every published release now also builds for macOS — Apple Silicon `arm64` and Intel `x64` `.dmg` and `.zip` assets, their `.blockmap`s and `latest-mac.yml` — on `macos-latest` through `.github/workflows/release-mac.yml`, which runs `npm run typecheck`, `npm run docs:check`, `npm run release:mac` and the macOS packaged smoke test and attaches all nine assets to the GitHub Release.

**The chat dock owns the layouts picker, click-to-focus and linked-task marks.** The four arrangements become a single-row **Agent · Page**, **Max · Page**, **Page · Max** and **Page · Agent** picker in the dock's bottom action bar — the two **Max** presets widening the chat bar to the maximum readable text width — with side-by-side **Page zoom** and **Chat zoom** steppers each carrying its own **Reset**, while the divider stays draggable and the side switch free. Clicking anywhere in the dock outside a control or a text selection focuses the composer, and a chat linked to tasks shows a compact task indicator (counted, tinted by task state) beside its timestamp in the **Chats** rail. Bundled showcase themes refresh on upgrade only when their content hash still matches what LifeQuest seeded — **Helios** and **Night Shift** retire their floating rings, an edited preset keeps your edits, a removed one is never re-added, and a local theme choice is no longer overwritten by a stale read.

**Remote Hermes agents reload their MCP door before the first turn**, can write reviews for their granted unlocked area pages (locked reviews still file a Decision), and have session edits and deletes fenced with a mutation snapshot.

Fixed: a task filed to an area (`links.domainSlug`) is readable and writable only by connected agents granted that area — unfiled cards stay board-global, and filing, clearing or moving a card outside the grant is refused (`FORBIDDEN`); task-link fields in the companion prompt are collapsed, capped at 200 characters and JSON-quoted, and task titles are capped at 200 characters in `create_task`/`update_task`; the command palette's cached search index clears after any write on the shared lane so agent, phone and Decision writes appear at once; the remote Hermes SSH connection pool is keyed by connection and profile; and locked-area citations keep blocking asset deletion.

### 0.5.2 — 2026-12-29

**Task Manager cards and companion chats are linked both ways.** Sending a task to an agent — from a Task Manager card or the Dashboard's **Today & this week** row — links the chat to the task (`links.chatIds`) and moves the card to **In-progress**. The card then carries **Resume chat** (with a `+N` count when several active chats are linked) to reopen the latest conversation, its detail editor lists every linked chat, the Dashboard draws a quiet **In-progress** band above its Today and This week lanes, and the chat shows a **Tasks** strip under its tab bar. Archiving the last active link marks the task **Done**; deleting a chat only removes its link. When an ordinary conversation turns into concrete work, the companion offers an inline proposal under its reply — **Link & start**, **Create new instead**, **Add & link** or **Dismiss** — without filing into the Decisions inbox or raising **Needs you**, and an explicit request to start or record a task writes or links the card in **In-progress** directly.

**The theme studio gains titlebar widgets and a rebuilt Observatory.** Theme composition adds a `titlebar.left` region for compact telemetry (time, decisions, week meter) beside the existing five, and the bundled **Observatory** preset is overhauled with daylight and deep-night palettes, a side-rail agent picker, a focused-ribbon review layout, translucent panels over an orbit sky, a haloed canvas and titlebar telemetry. The right sidebar placement is retired: the sidebar sits **Left** or **Floating** on the left with breathing room beside the page, and rounded canvas frames clip their backdrop and content cleanly.

**Library assets can be unlinked and deleted in one step.** Deleting an asset that a record still cites now offers an **Asset is still in use** confirmation with **Unlink & delete**, clearing database `file` cells, vision-board image blocks, capture attachments and unlocked doctrine markdown links in one press and removing the asset; locked doctrine documents still refuse until unlocked. Finance receipts promoted from chat attachments now file into the Finance area's asset store and are cited as `asset:<uuid>`, while legacy `data/files/` receipts still read and a missing, made-up or escaping reference refuses the capture.

**The Decisions inbox updates live, and remote Hermes agents are first-class.** Proposals from the companion, MCP tools and other writers light the rail badge immediately, and the Decisions sheet header exposes the **Auto-open** switch directly. LifeQuest switches to a remote Hermes profile discovered over SSH or token-authenticated HTTPS and chats on it, with session list requests capped.

Fixed: connected calendars filed to a locked or archived area are hidden, stop syncing and drop their cached events, and calendar feed parses cap at 20,000 events; the overall review period pack excludes locked-area log lines, goals, map events, projects and tasks; locked-area decisions, picture paths and library approvals are fenced; read-only script blocks run on a dedicated SELECT-only SQLite handle whose authorizer refuses writes, DDL, `ATTACH`/`DETACH`, `PRAGMA` and `pragma_*` functions, recursive CTEs and allocation or file helpers regardless of quoting or comments; credentialed outbound HTTP routes through one gated transport and E2E overrides are compiled out of production bundles; the `/notes` redirect stays inside the Home wing.

### 0.5.1 — 2026-12-27

**The Act wing is rebuilt around the live day.** Daily Schedule becomes the **Time-Axis Desk**: a proportional vertical clock with a live current-time hairline, drag-to-move and bottom-edge drag-to-resize blocks, inline time and duration editing, and synced external calendar anchors, beside a grouped **Unplaced Pool** (**Today's Tasks**, **Day Type Template**, **Ad-hoc**) with one-click **Slot HH:MM** and custom time picking, a **Previous / Today / Next** date stepper, and `?date=`/`?placeTask=` deep links. Task Manager switches between **Triage Split** (In-progress, Today and This week columns beside a tabbed **Supply Rail** of Backlog, 30d, Done and Recurring with a due-recurring footer) and **Horizon Ledger** (collapsible horizon lists beside a persistent **Selected Task** inspector), with Area, Project and Origin filters. Projects gains an **Active Briefs** strip of up to three Blocked and Active projects with next action, linked tasks, progress and target countdown, and its Register becomes a portfolio ledger with search, Status / Area / Flat grouping and inline **+ Log**.

**The Plan wing is rebuilt read-first.** Life Map opens on a **Year** wall of twelve Monday–Sunday mini-months with a peek inspector, switches to a **Quarter** focus spread with a 12-month scrubber above the active quarter's months and objectives, or a **Timeline** spine of twelve 31-day ribbons beside a milestones list, and keeps a calm borderless Monday–Sunday month sheet. Blueprints becomes three focused tabs — **Weekly rhythm** with weekday cards and day-type popovers, **Day types** as an inline-editable card gallery with drag-reorder checklists, and **This week** with override priority dots and a **Checklist** / **Time blocks** switch over a 06:00–22:00 grid — while Strategy (How) lives in Doctrine and the Library. Goals shows cards first with area chip, deadline badge, progress bar and **+1** or definition-of-done quick updates, opening its right-hand inspector only on create, row click or deep link.

**Connected external calendars are read-only projections.** A calendar connects as a **Google Calendar** (Calendar ID and OAuth access token) or a private **ICS URL** feed; tokens and feed URLs stay in OS secure storage while metadata lives in `.lifequest/calendars.json` and cached occurrences in `.lifequest/calendar-cache.json`. Synced events appear on the Life Map views and as fixed read-only anchors on Daily Schedule that local blocks flow around without moving them. [`LAWS/CALENDARS.md`](LAWS/CALENDARS.md) records the contract.

**The area lens becomes six modes with placement and marks.** **Life mark**, **Named strip**, **Initials**, **Icons**, **Stack** (anchored top-left of the page by default) and **Dropdown** (top-left of the title bar), with six page locations, mutually exclusive **Area marks** (None, Colored dots, Icons, Colored icons) and a per-area icon picker, editable from Customizations → Components and Settings → Appearance; legacy custom recipes and `showDots` still parse.

Fixed: locked or archived areas are fenced out of phone Today and Studio lists, task handover and task completion and out of the command palette's labels and cache; approving a pending pairing Decision resets access to read-only with no areas and Schedule off; a database `file` cell clears with its **Remove** (`×`) button while keeping the row and an asset deletion refusal names the citing row, database, area and column; a malformed calendar bridge `ok(null)` payload renders the empty state instead of crashing pages; the SSH ticket gateway channel sends its request id.

### 0.5.0 — 2026-12-26

**Library** becomes the one surface for the vault's primary material: a single page behind kind tabs — **All**, **Images**, **PDFs**, **Documents**, **Daily Journal**, **Links**, **Other** — with search, area and tag filters that brings assets together with authored Notes, Doctrine, Projects, Ideal State, **About Me** and every written **Daily Journal** day. **Documents**, **Daily Journal** and **About Me** are no longer nested rail rows; clicking any card opens its editor directly and **Library** stays lit while you edit. A vault still holding files in older folders shows an amber **Consolidate into Library** banner naming the count, bytes and folders, which files the move as a Decision. **About Me** records every edit as a snapshot in `.lifequest/about-history.jsonl` and reads it back in an **Evolution** panel.

**Doctrine** gains a fifth document per area, **Principles** (`principles.md`), beside **Beliefs & Premise**, **Vision & Desire**, **Purpose** and **Strategy (How)**; the Dream page shows four cards per area. Every real doctrine change — a save or an approved Decision — appends a revision with its optional **Why did this evolve?** note, actor and line diff, browsable newest-first in the editor's collapsible **Evolution** panel and by the companion through `get_doctrine_history`. Doctrine markdown renders images from the unified Library.

The **Vision board** becomes a per-area canvas: the area lens selects the board (`assets/board.json` on **Life**, `domains/<slug>/vision-board.json` per area), the header switches between **Canvas** and **Document**, and canvas tiles toggle their span with **Expand tile** / **Compact tile**. **Generate** composes a picture from a prompt, size and optional model through the companion's OpenAI-compatible endpoint and its OS-sealed key, sniffs the response as PNG, JPEG, GIF or WebP, files it under the active live area tagged `vision` and `ai-generated`, and inserts it captioned with the model's revised prompt. The companion can read the board (`get_vision_board`), **Ideal State** documents (`list_ideal_states`, `get_ideal_state`) and **About Me** history (`get_about_me_history`), while writes to Ideal State remain absent.

**Data** gains the **Digital Mentors kit**: two new databases — **Mentors** and **Mentor resources** — and a **Digital Mentors** starter page in **Life** for prompts, strategies, tools, books, frameworks and recommendations with attribution and lookback notes.

**Finance** routes every chat and phone capture into **Manual captures** (`finance:manual-captures`) as an unreconciled row with its source (`chat`, `phone`, `manual`) instead of writing **Transactions**. Importing a statement reconciles captures one-to-one against statement rows on the same date or a day either side within tolerance, preserving the captured amount and recording the matched row, with **Reconcile** in the sheet and `reconcile_captures` on the tool surface.

**Agents** discovers remote **Hermes Desktop** machines from `gateway-connections.json` — SSH or token-authenticated HTTPS — shows a machine badge on discovered cards, and attaches a remote SSH agent through the automatic reverse tunnel to the Invite MCP door (`127.0.0.1:8646`) with a read-only scoped MCP grant per area; a plain-HTTP remote entry is skipped rather than sending its token in clear text. **Customizations → Components** gains a **Wing switcher** quick card with **Labels**, **Initials** and **Icons** modes and placement beside **Area lens**, **Agent picker** and **Review layout** (Compact is replaced by Initials).

The studio also gets faster end to end: a derived SQLite cache and indexes, view and analytics SQL pushdown, parallel vault I/O, topic-scoped live data, lazy main and CSS splitting, splash removal and virtualized lists.

Fixed: locked areas are gated out of the overview lens, phone lists, project and goal writes and area boards, and vision image generation refuses a locked or archived area before any API call; all credentialed outbound HTTP routes through the sealed `secretFetch` transport, remote Hermes scans are read-only and refuse plain-HTTP remote tokens, the image-gen bridge refuses extra fields, and E2E types its mock bridge; script blocks refuse quoted names for banned SQL functions, journal prose stays out of `list_daily_notes` replies, the vault's write lane runs through `LiveDomainHandle` with a transactional `JsonStore`, and one live-area fence and shared keyed write lock replace per-call copies.

### 0.4.13 — 2026-12-24

The **Daily Journal** gains a **Calendar & Recents** companion beside the editor in place of the
Earlier notes panel: a Monday-first month calendar with presence dots on every day that has a note
and inert future days, a compact recents feed showing **This week** and **Earlier this month** (or
the browsed month's entries) with single-line prose previews, and **Jump by year** pills at the
foot. On a page narrower than 56rem the companion becomes a horizontal strip above the editor —
calendar on the left, recents as horizontally scrolling day cards beside it, year pills along the
bottom — and under 38rem the three stack vertically inside that strip. The focus sheet's top band
gains a **Full journal** button that jumps straight to the full page.

The rail's **Library** row is now a section rather than one page: it still opens the asset store,
and its chevron folds open **Documents**, **Daily Journal**, and **About Me** beneath it. **Skills**
moves from the Plan wing to Home, beside the Library.

**Mod+Shift+A** archives the chat in front — a pinned chat is left alone until it is unpinned — and
the keyboard shortcuts reference gains a new **Chat** group, sixteen movements across five groups.

Fixed: a script block no longer reads a locked or archived area's database, agent-written scripts
carry read-only queries only, and a locked library note refuses deletion with its menu item
disabled; views gate reads and deletes on live areas and database doors in locked areas are
refused; the Pi key is sealed with the endpoint it was entered for and checked at every use, a
machine with no real OS seal keeps the Pi key in memory for the session, and adapter secrets are
stored per vault and binding; the update check vets the entry `electron-updater` will actually
download; the practices card no longer clobbers habit edits; a scheduled run records quiet only
when its whole answer is the nothing-to-report fence; automation, signal-chain and pin-board writes
serialise per store; a chat journal trims a torn tail before appending; a books restore validates
the area, unique ids, case-insensitive column names and `file` cells naming a stored asset; map
commands validate at the engine and `get_week` guards its year; markdown image alt text is escaped
once; and a manual-decision file whose name the path fence refuses is skipped and logged once
instead of breaking the history list.

### 0.4.12 — 2026-12-21

**Reviews** open in a redesigned workspace with two layouts selectable from **Customizations →
Components → Review layout** (and **Settings → Appearance**). **Split ledger** (default) pairs a
full-width workspace bar — period heading, segmented pip progress meter, **Rules** and
**Analytics** — with a centred square document sheet and a full-height **Notebook Ledger** rail
listing every live area as one-line rows, **Synthesis — Overall life review** beneath them, and
**Jump to next unreviewed** at the foot; on narrow sheets the ledger collapses into a horizontal
ribbon above the sheet. **Focused ribbon** gives the page a single centred column with a flush
**Area Ribbon** seated on the square sheet's top edge and a right-anchored **Overall** lock tab.
Overall stays gated until every live area is done, and the **Past reviews** column now shows each
period's real completion state.

Chats now wear a live **Needs you** state: the dock's status line and the **Chats** rail mark any
chat that filed a Decision still pending, with a count when more than one is waiting, and clear it
the moment the Decision is answered. Opening the rename field in the dock, the tab menu or the
**Chats** row offers a quiet **Name by job** chip seeded from the page and active area
(`Weekly review`, `Finance capture`), hidden once the draft matches.

**Today & this week** task rows are tightened: the title stays the full-width detail target
(**Delete task** moves into the detail card), the area selector is square-cornered and outlined
with a colour dot only when the area carries a custom colour, and **Send to** (with a bot icon) and
**Mark** (with a tick) sit right-aligned at the end of the meta line. Customizations fixes the Area
lens and Agent picker mode swaps, icon spacing, theme tiles, and the **Area themes** layout.

Fixed: locked and archived areas are kept out of the command palette index, every review read and
write, the asset store (listing, reads, shared-asset areas, and cross-grant de-duplication), theme
tools and widgets; connected `create_page` / `update_page` tools are dispatched again, page edits
serialise under a per-page lock, `page.created` / `page.updated` logs carry the filing actor, and
signal-chain record writes serialise so no field is lost; theme files validate optional colours and
cap their size; approved review proposals are attributed to the filing actor; and the onboarding
interview note finds its own page by a reserved block id instead of replacing an operator page that
shared its title.

### 0.4.11 — 2026-12-18

**Customizations** is rebuilt as a hybrid theme studio with unified **Mode / Palette / Theme**
nomenclature and **per-area themes**. The studio card pairs **Mode** (`System` / `Light` /
`Dark`) with visual architectural wireframe tiles for **Default** and every saved theme, an
inline **Palette** and **Feel** strip, side-by-side **Area lens** and **Agent picker**
component cards, expandable **Customize parts of this theme** rows (Layout & chrome, Feel &
motion, Atmosphere & wallpaper, Theme widgets), live **Modified** tracking with **Save theme**
and **Reset**, and an **Area themes** card for assigning a theme per live area.

The version number's update popup now opens the full **Here's what's new** sheet directly from
its **What's new** button in both offer and up-to-date states (removing the duplicate compact
fold-out), and Settings search matches **Updates** on `what's new`, `changelog`, and `release
notes`.

Fixed: concurrent writes to `secrets.json`, `phone.json`, and `recent.json` are serialised
behind per-file promise chains with atomic temp-file renames so overlapping saves never drop
keys, phone settings, or vault preferences; and `AppShell` stays mounted across lazy route
suspense transitions instead of flickering the shell chrome.

### 0.4.10 — 2026-12-17

Phone Door v2 opens the studio to native mobile clients alongside the bundled PWA. Native
clients pair with `Authorization: Bearer` tokens (dual-checked against both the vault roster
and this machine's local record) to list and continue open companion chats via the shared
session journal with SSE streaming and run polling, capture and triage Notebox items with
voice/file uploads up to 25 MB, background API transcription that preserves raw audio, and
HTTP `Range` attachment streaming, and work the Today & this week board (due recurring items,
Today/This week tasks, completion, handover to companion, and daily practices). **Settings →
Phone** adds **Keep running in tray**: closing the window hides LifeQuest to the system tray
so `127.0.0.1:8647` stays reachable until you quit from the tray menu or `Ctrl+Q`, and
relaunching focuses the hidden window via a single-instance lock.

**Notebox** is rebuilt as a two-pane Inbox + Inspector split (quick capture, single-line
filters and scannable list on the left; full prose, attachment preview, triage properties and
task actions on the right), and **Automations** is rebuilt as a two-pane Prompt Studio (Manual
and Scheduled jobs in the left rail; toggle, Run now, trigger/context summary, highlighted
prompt viewer and inline editor on the right). Added agents now keep isolated chat histories
and tab strips per agent, and adding or creating a Hermes agent opens a confirmation modal for
shared-memory warnings, area access scope and default areas.

Fixed: locked and archived areas are enforced on Phone Door v2 Notebox reads, attachment
streams, uploads and daily practice toggles so non-live areas stay hidden and refused.

### 0.4.9 — 2026-12-16

Agents is rebuilt around the Hermes Desktop profiles on this machine. **Home → Agents**
(`/personnel`) opens with **Scan Hermes agents**, which reads local Hermes profiles directly —
no gateway URL, API key or network call — lists every profile it finds with the picture Hermes
Desktop already has, and binds one to the vault with **Add**. Added agents carry a scope for
where they are shown and where they are the default, and appear in the dock's **agent
switcher**; an agent's face resolves from a LifeQuest-picked picture first, then the Hermes
Desktop profile picture, then the shipped mark, and can be pulled, chosen (PNG/JPEG/WebP/GIF
up to 5 MB, downscaled to 256px) or reset on its card. Pictures stay in the machine's app
storage while area scopes travel in the vault.

Chat tabs drag to reorder. Dragging a tab sideways across the strip swaps places live as the
pointer crosses tab midpoints, pinned tabs keep the leading band and only move among
themselves, Escape cancels, and the new order is remembered per vault and agent. A database
sheet now stretches to the bottom of the page when its rows need the room and scrolls inside
its card, stopping at its last row when it has fewer.

Fixed: locked areas are enforced on document and library paths — engine reads and writes by
slug or note id refuse doctrine, notes and media in a non-live area, asset media reads are
scoped to live areas, tagging a note into a locked area is rejected, and notes whose every
area tag is locked are hidden; the companion brief's three writers (companion tool, operator
dismissal, reader expiry pass) serialize behind one lock per vault so overlapping writes no
longer drop each other's work; dashboard cards stay inside their frames under page zoom and
card drag/resize/pin-arrangement/shelf controls normalize pointer geometry by the page zoom
factor; a background update check can no longer push a stale not-downloaded frame that removes
the **Restart to update** band after a small installer already landed; and only the packaged
Windows build sets the product AppUserModelID, so a dev checkout cannot register a stale
shortcut that hijacks the packaged taskbar icon.

### 0.4.8 — 2026-12-14

Pages is rebuilt as a card-board catalog and reading-first canvas with sandboxed live HTML
artifacts. **Home → Pages** (`/pages`) opens as a full-width card grid with clickable 16×16
monochrome pixel glyphs, block-type chips, **Artifact** and **Kit** badges, search, area chips,
sort, Cards/List views, a **PINNED** / **RECENT** strip, collapsible **Area** sections under
**Life**, and starter templates (**Blank canvas**, **Notes + goals**, **HTML artifact**). Opening
a page at `/pages/:slug/:pageId` starts in reading mode — inline Markdown via
`LiveMarkdownEditor`, calm sheets, themed charts and live artifacts — with **Edit layout** and a
categorized **+ Add block** picker (**Content & Artifacts**, **Live Data**, **Life & Finance**).
An **HTML artifact** block (`kind: "html"`) runs inside `<iframe sandbox="allow-scripts"
srcdoc="...">` under `default-src 'none'` with automatic live Forge/Nous theme tokens, optional
read-only SQL `querySource` injected into `window.LIFEQUEST_DATA`, and live compact previews
inside Dashboard pin cards. Companion `create_page` and `update_page` calls apply directly and
report what was written; **Home → Data** is renamed **Databases** (route `/data` unchanged).

The past-reviews column (now `10.5rem`, capped **Past reviews**) and the Ideal State and
Documents shelves ignore page zoom so they keep the rail's size and position across every zoom
step, and the Review cadence's eyebrow sits as the sheet's corner mark (`Review / Weekly`).

Fixed: approving a doctrine, library note or page Decision whose target changed after the
proposal was filed now returns a retryable refusal and leaves the card pending instead of
overwriting newer edits; connected agents' Library tools now dispatch over the MCP door with
`sourcePath` refused on `create_asset` and grant visibility enforced on `link_area` and
`delete_asset`; `get_metrics_summary` through a connected agent's door confines `signalScope:
"vault"` metrics to the granted area; saved view titles are collapsed to one line, length-bounded
and JSON-quoted before entering the companion prompt; and staged wiki links to root planning docs
rewrite to GitHub so `mkdocs build --strict` deploys stay green.

### 0.4.7 — 2026-12-13

The Library is the vault's one asset store. Every file the vault keeps — a picture, a PDF, a
document, a video, a recording, a link — is an **asset** with a display name, a caption, the
areas it belongs to and the operator's own tags, stored at `assets/files/<uuid>/<name>` beside
`assets/index.json` and `assets/board.json`. The page is **Home → Library** (`/library`, with
`/images` redirected), it is not filtered by the area lens, and the four stores that came before
it — the picture library, a doctrine's `media/`, a capture's own attachments, a database's
`data/files/` — are consolidated into it once on open, resumably, with the Dashboard pin that
reports what moved.

Data browses as a gallery and a database reads before it edits. The Data page is a board of
cards, each with a 16×16 monochrome pixel glyph, the `N rows · N cols` shape, a short updated
date and a **Linked**, **Mirror** or **Kit** badge, created into the area lens and grouped by
area under **Life**. A database opens at `/data/:slug/:dbId` as a sheet that reads at full width
and edits where you click, its add-column key pinned to the sheet's trailing edge and its status
badge in the top-right corner; a file cell draws the file — a thumbnail for a picture, its own
glyph for a document — rather than the path it was stored at, and opening it goes through the
row's guarded read door.

The rest of the shell caught up. Reviews hangs its earlier periods off the rail as a mini
sidebar; the Dashboard's deadline card lists what the Life Map has coming, nearest first; a
document opens under a browser-style area tab at 48rem with the ideal-state mini sidebar, the
rail folding itself away for a wide read and the chat dock capped at half the window; and the
agent picker can wear the roster as a side rail, with a hire's own avatar and the wing in place
of the Hermes glyph. The window sets the product icon itself, so Windows can no longer fall back
to Electron's placeholder in the taskbar.

The vault got faster because its I/O changed shape: each area's book is pooled and reused, a
verified path is cached instead of re-fenced, a fair read/write lock means a read cannot start
beside a write, the home board's cards load in one round trip, routes load on demand, drafts are
split and chat deltas are coalesced.

Fixed: map writes and Finance's registry serialize as whole-store writes, and the FX panel
refuses a credential instead of storing it; a view name is fenced before it reaches a query and
a write approved through a view is attributed to the caller that approved it; a query that fails
reports its own error instead of claiming the view is missing; `write_theme` no longer hands the
agent the profile's path; one unreadable area folder no longer costs the vault; and the phone
client no longer treats a greeting as a route, with the roster written one agent at a time.

### 0.4.6 — 2026-12-10

The page has a zoom of its own: the layouts picker carries a second section that grows the page
from 80% to 150% in ten-percent steps, stored per window, with the one chord family —
`Ctrl +/-/0` — routed by pointer to the page or the chat dock and a wheel over the page going to
the page. The control is the picker's second section rather than a page's three-dot menu because
that popover is a portal on every route, so it is not moved by the zoom it drives, and its
stepper keeps the popover open while the page moves under it.

The Dashboard's Today & this week card adds the task that just came up: one key at the heading's
far end opens a one-line composer under the heading — input, **Today** (the default) or **This
week**, **Add**, **Cancel** — that writes the Act board's own task with that column and stays open
and empty after a write. A lane row's title went back to the card's own voice: the title button
inherited the card's 16px through `font: inherit`, which is why a Today row stood a step larger
than the Recurring rows above it, and the rows now carry more air vertically. The raised LIFE mark
is solid: it wears the titlebar's ink instead of showing the strip through its top half and the
page through the part that hangs below the band.

Fixed: a journal note or screen outline that contains the quote's closing line cannot end the
quote early — any line opening with dashes is nudged in both the Daily Journal and page-context
builders, so the text after it stays data; a quiet scheduled run keeps reading **Nothing to
report** after the next read and the next edit, because `coerceRecord` no longer widens the status
away; a stored companion key carries a stamp naming the endpoint it was entered for and both send
sites ask `storedKeyRefusal`, so an endpoint file edited by anything else cannot carry the key to
a new host; opening a vault no longer copies its bearer into the Hermes root config unless that
file is the vault's own profile; and resolving a sync conflict with **keep local** pushes the row
with the mapping that raised it, so a Google Sheet takes its values instead of a row of blanks and
Notion no longer writes unknown properties.

### 0.4.5 — 2026-12-09

Search arrives: **Mod+K** reads one title index over the vault — notes, doctrine, pages, projects,
goals, tasks, reviews, journal days, ideal states and the area databases and their rows — names
each result's kind and area, and opens it at its own address, and the index never blocks a vault
open and writes nothing. A turn that filed Decisions offers one collapsed band under its answer
listing the records it filed with the current text beside the proposed text, and a Decision is
answered in the turn that filed it.

The vault keeps a chat the harness could forget: every settled turn is appended to the session
journal and read back before the agent, a queued prompt gets its receipt first, and a damaged file
refuses with **Resume** or **New chat** instead of painting an empty transcript. The send key
queues a live turn; **Steer** is the interrupt.

Ideal State reads like the journal — a library that hangs off the rail as a mini sidebar, folds
under its heading when narrow, and gives the column back with a rail tab on a wide sheet; the
document's name is the page's first row over the journal's 48rem sheet. The Dashboard takes only
the space it needs: a card stops at two cells and wraps or scrolls inside its own frame, task rows
read title-first with **Send to agent** and **Mark done** named under the title, cards take the
design ladder's radius, and the Pending decisions card is retired. Review replaces its step arrows
with a collapsible period index on the page's leading edge. Routed pages stop at 72rem while the
boards keep the sheet, buttons share one rounded-rectangle shape, and the up-to-date dialog folds
the running build's notes open in place. A scheduled run that finds nothing archives its chat and
records itself as quiet.

State and security: the id that reaches the Hermes CLI is one token, a stored key travels only to
the endpoint it was entered for, a database refuses a duplicate column name and an agent can add a
choice to a select column, a Decision with an unknown status is unreadable rather than pending,
ingest cannot answer a row twice, the MCP door refuses an unknown roster status, and a stopped
gateway publishes why. About Me is a page inside Documents, under the Daily Journal.

### 0.4.4 — 2026-12-05

A review interview stops shipping the screen. The five Review cadence pages start with the page
unsent — starting a weekly, monthly or quarterly review no longer sends the live screen to the
companion by accident — and one context tray names the period's journal days, carries the cards
and holds **Send this page**. Ordinary chats keep their page and card pills, and the companion
law records the cadence-page exception.

The vault's file policy moves from the declared type to the name. Windows maps `.js`, `.bat`,
`.cmd`, `.ps1`, `.vbs`, `.hta`, `.lnk`, `.reg`, `.sh`, installers and executables to
`text/plain`, so an attachment or a database `file` cell that keeps one of those extensions is
refused at both writers. Beside it, a books restore can no longer empty a database it omits and
a domain book opens through the row API's path gate rather than around it.

Forge is rebuilt around one ember highlight — neutral warm-grey structure, a deeper page → band →
card → popover ladder, the ember on the primary, the icons and the selected row instead of every
border — and Nous day comes down to Forge's luminance band (`#eaedf2` mat, `#edf0f4` quiet fill,
`#c9d1d9` hairline) while its white sheet and blue inks stay.

Fixed: a companion's rewrite of the standing review rules waits in **Decisions** instead of
applying itself; a task card hands the same brief to the agent unsent; an agent's database write
names its writer and a synced row updates rather than duplicating; a note re-tag names the areas
it enters and is judged by them, so a library note cannot be re-tagged into an area the agent is
not assigned; an agent's undo reaches its own capture and a stale delete is refused; a stored
companion key stays with the endpoint it was entered for.

The tree is licensed **AGPL-3.0-or-later**, and the landing page moved to its own repository, so
the wiki describes the studio and nothing else.

### 0.4.3 — 2026-12-04

Reviews becomes one deck. The checklist and the tab row were the same eight reviews in two
lists, and a single card holds them now: the overall life review's head carries a
`<done>/<total>` ring, a seven-part bar that shows the shape at a glance, the sentence that says
when it completes and a **Locked** chip until every area is done, and the seven area reviews are
cards inside it — each card its own tab, so pressing it opens that page and pressing **Start
review** begins the interview. Wide or narrow is a container query on the page, not a window
measurement: past ~72rem the deck is a 21rem rail beside a document that keeps its reading
measure, below it the cards stack above the document in three columns, and the grid drops to two
and then one before a card goes under 12rem, in a 0.5rem gutter so a short last row leaves no
seam. **Customizations** ends with a **Components** panel whose first card is the agent picker —
the mode on its face, the resolved axes as chips, the four finer axes behind a toggle — and a
pick lands in the operator's override, never the kept theme file; the picker's trigger becomes a
control-sized mark (2.4rem disc, 13px chevron) in a gutter that grows with it (39/43/60rem band
thresholds), and neither the trigger nor a roster row wears a ring. The Dashboard's **Today's
practices** card is a working card: a tick appends one dated row to the **Daily practices** log
— one per local day, a second press in flight ignored, `last_done` refreshed beside the log as a
convenience rather than the evidence — and an untick deletes exactly the row the card read for
today, while a locked board draws the names with no tick. The studio opens without its companion
gate: the setup screen and its boot pickers are gone, an agent that cannot answer is a sentence
in the chat rail with a **Companion settings** link, and an automatically chosen Hermes that
cannot start is replaced by Pi at boot and at vault open — the failed CLI's sentence riding Pi's
ready status — while the vault keeps its `hermesProfile`, so **Use Hermes** is the whole
reconnection. A connected agent's review inventory is cut to its grant: the compatibility
record's `pages`, the period pack's `reviewPages`, and the index's `pageCount`/`doneCount` no
longer name a page the grant cannot read. `ws` moves to 8.23.1 and `cross-spawn` to 7.1.2 past
their December advisories. The wiki and every version example describe 0.4.3, with 0.4.4 as the
next-release example.

### 0.4.2 — 2026-12-02

Updates become one click and silent: the studio reads the `latest.yml` feed through `electron-
updater`, starts the download on its own, verifies it against the feed's sha512 and can take it
differentially through the published blockmap; when the file is on disk a slim band reads
**LifeQuest <version> is ready. Restart to update**, and one press runs the installer without
pages and reopens the new build. The offer dialog's download/install/confirm chain collapses into
that one action. The shelf's **Daily Journal** stops navigating: `/notes/focus` is a sheet path,
so the row opens today's note in focus mode over the page the operator is reading and closing the
paper returns there, with both surfaces writing one draft. An area review can count **Notebox**
captures through a new `signals` source (vault or area scope, optional kind/type/status filters),
and Analytics installs the six standard definitions additively and idempotently. **Nous night** is
re-seated on the page-darkest ladder, so the page is the darkest surface and the cards lift off
it. Around the studio: the dock's chat column stops at the full-screen reading measure; the area
lens stays whole over the dock and balances between the rail and the trailing controls with equal
gaps; the rail's **New chat** key keeps the raised shape and black lift in a fixed dark gray face
outlined by the live theme's accent; leaving a section folds it; Documents' boxes are square. The
wiki and every version example describe 0.4.2, with 0.4.3 as the next-release example.

### 0.4.1 — 2026-12-01

A release now opens as a reading sheet: **Here's what's new** draws the release on a contour
cover with **New**, **Improved** and **Fixed** sections, one mark per change, and its two doors
— **All releases** and **Got it** — opens once after an update and again from **Settings →
Updates**, and the offer's folded notes wear the same shape. Around the studio: the area lens
becomes one filled pill with square top corners that spells every name in full and raises the
LIFE mark over the page edge; a page walk leaves full-screen chat; the layouts picker opens on
hover and the dock's action bar spaces its seven slots evenly. The Dashboard's **Today & this
week** card splits into two lanes filterable by area, folds remind into the **Recurring**
heading and points its footer at the Kanban. Reviews open on a compact centred checklist above
one-line tabs, with status-aware actions. The Daily Journal is a page inside **Documents** and
the shelf's row opens the day in focus mode — the act back on the box's foot, the focus key
wearing no frame, the page cut square and labelled at its corner. A changed-on-disk notice
floats over the page and only reports an edit that came from outside. The wiki and every
version example describe 0.4.1, with 0.4.2 as the next-release example.

### 0.4.0 — 2026-11-30

The studio sheet reaches the rest of the shell: Define and Plan — Doctrine, Dream, Vision,
Ideal State, Blueprints, Goals, Life Map and Skills — and Act, the shelf and Log now carry
the same header and 2px panels. The phone is a client of that studio rather than a separate
surface, and the Daily Journal stands the day's acts by the heading. Settings → Areas gains
a create button with a name popup; the Dashboard can dismiss recurring rows and open task
details and areas; the composer keeps context pills on one line with runtime picks moved
left, and the rail's update badge has balanced spacing. The wiki and every version example
describe 0.4.0, with 0.4.1 as the next-release example.

### 0.3.7 — 2026-11-29

Career keeps its own book: the **Skills** page under **Plan** shows a Ledger and a Tree over
path, skill, source and routine, and the current path's profile sets each required skill
against its bar and computes the gap from what is still below it. Setup creates the career
book at `domains/career/data/domain.sqlite`; an agent install files a Decision rather than
writing rows directly. Notes focus mode drops the inner frame — a wider page, squared keys,
and acts that wear the page's radius — and the daily-note rig now models the receipt probe
the dock's chat makes. The wiki and every version example describe 0.3.7.

### 0.3.6 — 2026-11-28

The studio leaves the desktop without taking the vault with it: a **phone client** — an
installable web app the studio serves from a loopback door (`127.0.0.1:8647`) over the
operator's own tunnel — queues a draft transaction while the studio is quit and shows one
pinned metric with the time it was read. The phone holds the draft itself; the companion in
chat is still the only thing that posts it, and the door has no route that writes money. The
desktop side is **Settings → Phone** (the fifteenth tab): the access switch, the address, a
single-use pairing code with its QR, the paired-phone list and the pin. The vault gains two
locked areas, **Spiritual** and **Career**, and the area lens becomes data with five shipped
modes and a four-axis custom recipe. The studio's chrome crosses the rail: **Documents** is a
file tree with one live editor, and Define, Plan, the named Act pages and the shelf pages take
the studio header and 2px panels. A review that has not been started shows its four headings
and their prompts under **Not started**. The rail's **Update available** caption moves under
the build number, centred, and the header grows to fit it. The repository gains the product's
own landing page at `apps/landing` — one page, no framework, no build step.

### 0.3.5 — 2026-11-27

A review becomes a notebook: one period is stored as a page per scope — the overall review and
each area — with the period as a tab row, each area tailoring its own page contract, and the
old single-file `## <Area>` review migrated once and kept as evidence. Metrics become the
vault's data: each area defines what it measures, dated events are logged into an events
database, and every area's review is seeded with its period's figures (including cash in, out
and net). The **Review** wing gains **Analytics**, a cross-area matrix whose cells pin the
period they measured and whose definition edits arrive as Decisions. Plan is renamed
**Blueprints** (`/blueprints`, with `/track` redirecting); Extensions becomes
**Customizations**; the chat's agent picker becomes data (three shipped modes, a custom
recipe, a Customizations page); the composer keeps one attach control; the dock bar opens the
shortcut reference and the chat display page, and `Ctrl+Tab` walks its tabs.

### 0.3.4 — 2026-11-25

The studio starts wearing the operator's own room: a picture behind the whole shell with
fit/position/dim/blur and per-panel shade, authorable by a theme file and by the companion; a
layouts picker (Studio, Page · Agent, Agent · Page, Full agent) derived from the dock's state;
the rail's chrome settles (three 1px dividers that follow day/night, build number under the
lockup, collapse square beside the vault chip); a chat another surface owns continues in the
dock as the same transcript, with that platform's mark. Also: Notebox refinements, Review pages
open header-first, and the Dashboard's Recurring block draws only what is overdue or due today.

### 0.3.3 — 2026-11-22

The capture chain becomes the vault's Inbox: the page is the **Notebox**, one box that takes
any file and a pasted link, rows worked in place (area, project, status, priority, origin) and
turned into board work without leaving the list; the companion gains `update_signal`. Behind
the pages, the studio stops waiting: answering a Decision leaves the sheet on the write itself,
and History draws fifty at a time.

### 0.3.2 — 2026-11-20

Memory for things that come round: recurring tasks as standing records (never cards), a
Dashboard **Recurring** block, a Task Manager section, and four companion tools; the five
review cadences as built-in unticked rows. The chat draws pictures in both directions through
one guarded read door. Dock tabs behave like a browser band.

### 0.3.1 — 2026-11-19

The Extensions workshop is finished: theme saves are undoable ten deep, themes import between
profiles, the whole file is authored visually on a live draft, and five bundled examples ship
(removing one keeps it removed). The supplied LifeQuest lockup moves into the rail's header;
Review becomes the period itself.

### 0.3.0 — 2026-11-16

The studio's look becomes data the app holds to a contract: a theme file sets six material
axes, moves the rail and the dock, names a sky and a frame, and places a closed vocabulary of
widgets; the companion authors those files through its own tools and the Extensions workshop
lists, previews, edits and creates them. The shell is rebuilt around the conversation
(full-screen chat, name chip, composer measure).

## Broke

**0.5.3.** No user-facing defect is recorded. `npm run release` built at `2026-12-31T20:59Z`
over green `typecheck` and `docs:check`; all four Windows assets uploaded with the manifest's
SHA-256 (installer `866b0b03…`, blockmap `dc8d6f81…`, zip `b738b6d6…`, feed `906860c3…`), each
matching the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.5.3` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.5.3-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.5.3) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.5.3-packaged-smoke-linux.png`) shows the rail's `v0.5.3` over the Dashboard, with the Life dashboard cards, wing tabs and companion dock. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.5.3 -> 0.5.3`, state `current`, with the 5,675-character release body and page decorated from the GitHub API, and `latest.yml` served `version: 0.5.3` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.5.3.json`: it read `0.5.2` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` green (11 tests, including the curated
`0.5.3` entry).

The `docs-check` (run 53037790553) and `docs` (run 53037790561) workflows for master `e7077c44`
and the `release: published` `docs` run on tag `v0.5.3` (run 53037856083) all concluded `success`.
The `release-mac` workflow on tag `v0.5.3` (run 53037856133) concluded `success` — `typecheck`,
`docs:check`, `npm run release:mac` and the macOS packaged smoke on `macos-latest` — and attached
its nine assets, so the published release carries thirteen: the four Windows files plus
`LifeQuest-0.5.3-mac-{arm64,x64}.{dmg,zip}` with their `.blockmap`s and `latest-mac.yml`.

**0.5.2.** No user-facing defect is recorded. `npm run release` built at `2026-12-29T09:43Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `1d7fd60b…`, blockmap `47087002…`, zip `6119c32b…`, feed `c94fa2d0…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.5.2` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.5.2-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.5.2, 16.1 MB) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.5.2-packaged-smoke-linux.png`) shows the rail's `v0.5.2` over the Dashboard, with the Life dashboard cards, wing tabs and companion dock. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.5.2 -> 0.5.2`, state `current`, with the 4,083-character release body and page decorated from the GitHub API, and `latest.yml` served `version: 0.5.2` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.5.2.json`: it read `0.5.1` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` green (11 tests, including the curated
`0.5.2` entry).

The `docs-check` and `docs` workflows for master `39196b19` (runs 52493968203 and 52493968139) and
the `release: published` `docs` run on tag `v0.5.2` (run 52494051660) all concluded `success`.

**0.5.1.** No user-facing defect is recorded. `npm run release` built at `2026-12-27T08:19Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `cbd548da…`, blockmap `b751bf4f…`, zip `f4e4b136…`, feed `414e896d…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.5.1` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.5.1-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.5.1, 16.8 MB) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.5.1-packaged-smoke-linux.png`) shows the rail's `v0.5.1` over the Dashboard, with the Life dashboard cards and four wing tabs. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.5.1 -> 0.5.1`, state `current`, with the release body and page decorated from the GitHub API, and `latest.yml` served `version: 0.5.1` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.5.1.json`: it read `0.5.0` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` green (11 tests, including the curated
`0.5.1` entry).

The `docs-check` and `docs` workflows for master `39b5986b` (runs 52080688887 and 52080688901) and
the `release: published` `docs` run on tag `v0.5.1` (run 52080741432) all concluded `success`.

**0.5.0.** No user-facing defect is recorded. `npm run release` built at `2026-12-26T09:23Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `4b80c00d…`, blockmap `ed5e4188…`, zip `2f5598e4…`, feed `c30098bc…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.5.0` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.5.0-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.5.0) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.5.0-packaged-smoke-linux.png`) shows the rail's `v0.5.0` over the Dashboard, with Library as a flat row and four wing tabs. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.5.0 -> 0.5.0`, state `current`, with the 5,557-character release body and page decorated from the GitHub API, and `latest.yml` served `version: 0.5.0` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.5.0.json`: it read `0.4.13` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` green (11 tests, including the curated
`0.5.0` entry).

The `docs-check` workflow for master `d7443fd6` (run 51927934335), the `docs` workflow for the
master push (run 51927934309), and the `release: published` `docs` run on tag `v0.5.0`
(run 51927967220) all concluded `success`.

**0.4.13.** No user-facing defect is recorded. `npm run release` built at `2026-12-24T12:57Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `d11707f6…`, blockmap `faec740c…`, zip `62505353…`, feed `e4fd0d13…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.13` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.13-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.13) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.13-packaged-smoke-linux.png`) shows the rail's `v0.4.13` over the Dashboard, with Library as a section and Skills under Home. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.13 -> 0.4.13`, state `current`, with the release body and page decorated from the GitHub API, and `latest.yml` served `version: 0.4.13` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.13.json`: it read `0.4.12` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` green (11 tests, including the curated
`0.4.13` entry).

The `docs` and `docs-check` workflows for master `0b693fd5`, and the `release: published` `docs`
run on tag `v0.4.13`, concluded `success`.

**0.4.12.** No user-facing defect is recorded. `npm run release` built at `2026-12-21T13:31Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `7073ac9b…`, blockmap `38e5044a…`, zip `2e26cd50…`, feed `c4d07698…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.12` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.12-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.12) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.12-packaged-smoke-linux.png`) shows the rail's `v0.4.12` over the Dashboard. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.12 -> 0.4.12`, state `current`, and `latest.yml` served `version: 0.4.12` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.12.json`: it read `0.4.11` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` green (11 tests, including the curated
`0.4.12` entry).

The `docs` and `docs-check` workflows for master `7ed0df19`, and the `release: published` `docs`
run on tag `v0.4.12`, concluded `success`.

**0.4.11.** No user-facing defect is recorded. `npm run release` built at `2026-12-18T17:18Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `37348419…`, blockmap `e8114d20…`, zip `c4e65dc1…`, feed `eea8f13c…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.11` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.11-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.11) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.11-packaged-smoke-linux.png`) shows the rail's `v0.4.11` over the Dashboard. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.11 -> 0.4.11`, state `current`, and `latest.yml` served `version: 0.4.11` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.11.json`: it read `0.4.10` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --test apps/desktop/tests/whats-new.test.ts` (Node 24) green (11 tests, including
the curated `0.4.11` entry).

The `docs` and `docs-check` workflows for master `2ac20d48` concluded `success`.

**0.4.10.** No user-facing defect is recorded. `npm run release` built at `2026-12-17T07:04Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `f67ebe8c…`, blockmap `5f3f2ffa…`, zip `e52412f2…`, feed `c8d1d3c7…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.10` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.10-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.10) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html#/home`, `title=LifeQuest — Packaged Smoke`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.10-packaged-smoke-linux.png`) shows the rail's `v0.4.10` over the Dashboard. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.10 -> 0.4.10`, state `current`, and `latest.yml` served `version: 0.4.10` from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.10.json`: it read `0.4.9` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --experimental-strip-types --test tests/whats-new.test.ts` green (11 tests, including
the curated `0.4.10` entry), and `/root/.local/bin/lifequest-e2e` green for `tests/phone-engine-e2e.test.ts`
and `tests/phone-ui-e2e.test.ts` (including **Keep running in tray** in Settings → Phone).

The docs workflows for `v0.4.10` and master `9dd60250` concluded `success`.

**0.4.9.** No user-facing defect is recorded. `npm run release` built at `2026-12-16T08:16Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `6cd49178…`, blockmap `1d46ad23…`, zip `67200e3a…`, feed `254bd710…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.9` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.9-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.9) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.9-packaged-smoke-linux.png`) shows the rail's `v0.4.9` over the Dashboard. Port 8643 was free, so the bench did not need to be stopped. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.9 -> 0.4.9`, state `current`, with the release body and page decorated from the GitHub API, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.9.json`: it read `0.4.8` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --experimental-strip-types --test tests/whats-new.test.ts` green (11 tests), including
the curated-entry check that requires the running version to ship its own **New/Improved/Fixed**
copy — `whats-new.ts` carries a curated `0.4.9` entry.

The docs workflows for `v0.4.9` and master `82815cf7` both concluded `success`: `docs` ran on the
release and on the master push, `docs-check` passed, and the Pages deploy finished green.

**0.4.8.** No user-facing defect is recorded. `npm run release` built at `2026-12-14T15:56Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `74503071…`, blockmap `c6b3bd66…`, zip `2db23862…`, feed `dd6095be…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.8` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.8-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.8) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.8-packaged-smoke-linux.png`) shows the rail's `v0.4.8` and renamed `Databases` entry over the Dashboard. Port 8643 was free, so the bench did not need to be stopped. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.8 -> 0.4.8`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.8.json`: it read `0.4.7` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --experimental-strip-types --test tests/whats-new.test.ts` green (11 tests), including
the curated-entry check that requires the running version to ship its own **New/Improved/Fixed**
copy — `whats-new.ts` carries a curated `0.4.8` entry.

**0.4.7.** No user-facing defect is recorded. `npm run release` built at `2026-12-13T20:30Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `6e995633…`, blockmap `0db9009c…`, zip `0ed7cf23…`, feed `8ac41f25…`), each matching
the digest and the byte count GitHub reports for the published asset, and
`releases/latest/download/latest.yml` served `version: 0.4.7` after publishing. The gates behaved
as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.7-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.7) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen (`release-0.4.7-packaged-smoke-linux.png`) shows the rail's `v0.4.7` over the Dashboard, with the new Library card in the board. The bench was idle, so nothing had to be stopped for the door. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.7 -> 0.4.7`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.7.json`: it read `0.4.6` as the newest release and failed closed, the expected state before `gh release create`. Both runs used Vite alone on 5173 from this checkout, stopped afterwards. |

Tests: `node --experimental-strip-types --test tests/whats-new.test.ts` green (11 tests), including
the curated-entry check that requires the running version to ship its own **New/Improved/Fixed**
copy — `whats-new.ts` carries a curated `0.4.7` entry.

**0.4.6.** No user-facing defect is recorded. `npm run release` built at `2026-12-10T20:58Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `b7c7baf9…`, blockmap `9d285f8e…`, zip `176f3674…`, feed `e4901ec0…`), each matching
the digest GitHub reports for the published asset, and `releases/latest/download/latest.yml`
served `version: 0.4.6` after publishing. The gates behaved as follows, recorded here because the
reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.6-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.6, `c5a74bd9…`) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig, with the bench stopped first (`lifequest-dev --stop`, restored afterwards) so the packaged app could bind `:8643` itself. The renderer came from `file://…/app.asar/dist/index.html`, the `:8643` door bound, a vault opened over the bridge and rewrote the throwaway profile's recent entry, and the captured screen shows the rail's `v0.4.6` over the Dashboard. Two of the rig's own assertions were tightened first: it required the page URL to end with `index.html` and the title to be exactly `LifeQuest`, and the shipped app routes to `#/home` and names the vault in the titlebar once a vault is open, so both are matched by prefix now. The 0.4.5 pass had caught the pre-vault moment; that was the rig's race, not a product change. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.6 -> 0.4.6`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.6.json`: it read `0.4.5` as the newest release and failed closed, the expected state before `gh release create`. Run with Vite alone on 5173 from this checkout; the bench was put back afterwards. |

Tests: `node --experimental-strip-types --test tests/whats-new.test.ts` green (11 tests), including
the curated-entry check that requires the running version to ship its own **New/Improved/Fixed**
copy — `whats-new.ts` carries a curated `0.4.6` entry.

**0.4.5.** No user-facing defect is recorded. `npm run release` built at `2026-12-09T16:02Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `5bc98e47…`, blockmap `cc62360c…`, zip `220e85e0…`, feed `0eed1af0…`), each matching
the digest GitHub reports for the published asset, and `releases/latest/download/latest.yml`
served `version: 0.4.5` after publishing. The gates behaved as follows, recorded here because the
reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.5-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.5) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge, and the captured screen shows the rail's `v0.4.5` after the splash lifted. The first run failed its recent-entry check because the bench app was holding `:8643`: the rig's door check was reading the bench's door, and the packaged app could not bind its own. With the bench stopped (`lifequest-dev --stop`, restored afterwards) the canonical run passed all 16. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.5 -> 0.4.5`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.5.json`: it read `0.4.4` as the newest release and failed closed, the expected state before `gh release create`. |

Tests: `node --experimental-strip-types --test tests/whats-new.test.ts` green (11 tests), including
the curated-entry check that requires the running version to ship its own **New/Improved/Fixed**
copy — `whats-new.ts` carries a curated `0.4.5` entry.

**2026-12-07 — the standing rig reds are settled.** The queue of 2026-11-27 had eight rigs red or
unreported; every one of them now passes with a fresh report from this checkout. The two
long-standing shell reds were **rig drift, not a shipped regression**: the sheet paints through
the tray and is deliberately transparent, the scene veil makes Chromium serialise fills as
`color(srgb …)` while tokens read `rgb(…)`, the switcher-state lens is a square-top control pill,
the dock bar is seven evenly spaced slots, and the transcript is now read from the vault's
session journal — the rigs had encoded the pre-`3dfbc56`/`d081e47` shell. They were rewritten to
the shipped look (`124c030`). Two product-side fixes came out of the sweep: a bridge that answers
`ok(null)` for a journal read is now treated as `missing` (the renderer used to throw
`value.status` on it), and a reopened phone door is handed the same machine record as the first,
so a paired phone is not read as unknown (`d8411be`, `8a77f78`). The phone, update, studio-chrome
and header rigs were re-run and are green; their reports are in `apps/desktop/e2e/artifacts/`.
One sweep run of `layout-spacing` failed a page load with `ERR_FAILED` while the host was at a
load average above 20; it passed alone immediately after (133 s), so that is host contention,
not the rig or the look.
The "update-badge offers a fixed 0.4.0" note recorded under 0.4.1–0.4.4 is **stale**: the rig has
derived its offer from `package.json` since `5fbda10` (v0.4.2) and passes on this build. The
2026-11-27 sweep's other reds (`chat-questions`, `daily-note`, `automation`,
`dashboard-card-context`, `settings-hermes`, `welcome-pane`) were re-run later the same day; the
note below records them.

**2026-12-07 — the six remaining 11-27 sweep reds are settled.** `chat-questions`, `daily-note`,
`automation`, `dashboard-card-context`, `settings-hermes` and `welcome-pane` all pass with a
fresh report from this checkout. Every one was **rig drift**, not a shipped regression, and no
product code changed:

- three harnesses (`chat-questions`, `settings-hermes`, `welcome-pane`) predate
  `ThemeProvider`'s theme-folder read and change subscription, so their proxy stub answered
  `ok(null)` where the provider iterates the list and calls the unsubscribe — the page threw
  before the feature under test painted. They now answer the same empty folder, no kept file,
  and a real teardown every other harness does.
- two harnesses (`daily-note`, `automation`) did not model the session journal the dock reads
  before the gateway and writes as each turn settles; they now answer "nothing yet" and accept
  the write.
- `chat-questions` also encoded the pre-`dedc3ad` rule that a Review cadence page rides the
  turn. `LAWS/COMPANION.md` says the opposite: the five cadence pages start out of context and
  the page is sent only when the operator presses **Send this page**. The rig now asserts the
  lens still follows and the page is deliberately left out.
- `dashboard-card-context`'s 11-27 timeout did not reproduce against this checkout; its report
  is green unchanged.

The same regression pass found two more page rigs red on master for a different reason:
`ideal-state` cannot boot (`ThemeProvider`/session-journal stubs were missing from its harness;
with them it runs and still fails its pre-existing wide-layout assertions, and its wing read now
follows the radio group's `aria-checked` like the wing-eyebrow rig) and `task-board`'s
project fixture lacked the `summary`/`stateNote`/`nextAction` its handover brief reads, so the
send threw before the dock request. `database-period` and `task-board` are fixed here;
`ideal-state`'s layout assertions are a separate job, recorded but not claimed green.

`daily-note`'s landing index also asserted a readable day row on every calendar. On a Monday
the current week holds only today, and the earlier weeks start folded, so the landing panel
legitimately draws no day row; the check now allows that and proves the file glyph on the saved
day's row instead.

**0.4.4.** No user-facing defect is recorded. `npm run release` built at `2026-12-05T16:46Z`
over green `typecheck` and `docs:check`; all four assets uploaded with the manifest's SHA-256
(installer `3ed2e214…`, blockmap `2a9944ab…`, zip `e59de34d…`, feed `fd817c04…`), each matching
the digest GitHub reports for the published asset, and `releases/latest/download/latest.yml`
served `version: 0.4.4` after publishing. The gates behaved as follows, recorded here because the
reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.4-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.4) loaded in a packaged Linux layout with the local Electron binary renamed `LifeQuest`, on the `.scratch/release-packaged-smoke-linux.mjs` rig. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge, and the captured screen shows the rail's `v0.4.4` after the splash lifted. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.4 -> 0.4.4`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.4.json`: it read `0.4.3` as the newest release and failed closed, the expected state before `gh release create`. |

Known red, unchanged by this release: the update-badge rigs offer a fixed `0.4.0` while
requiring the offer to be newer than the running build, so their own fixture guard cannot pass
on any build at or past `0.4.0`. The silent upgrade still has not been exercised on a real
Windows machine; that is owed before the next release.

**0.4.3.** No user-facing defect is recorded. `npm run release` built over green `typecheck` and
`docs:check`; all four assets uploaded with the manifest's SHA-256 (installer `357d915c…`,
blockmap `a98f812a…`, zip `05898b28…`, feed `f3d3748d…`), each matching the digest GitHub
reports for the published asset. The gates behaved as follows, recorded here because the
reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.3-packaged-smoke-linux.json` | `pass: true`, 16 checks | The shipped Windows build's own `app.asar` (version 0.4.3) loaded in a packaged Linux layout: the local Electron binary renamed `LifeQuest` — the stock `electron` name makes `app.isPackaged` false, and a false there sends the window to the dev server instead of the asar's own `dist/index.html` — with the shipped asar in its `resources/`. The renderer came from `file://…/app.asar/dist/index.html`, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge, and the captured screen shows the rail's `v0.4.3` after the splash lifted. The rig is `.scratch/release-packaged-smoke-linux.mjs` (gitignored): the tracked `packaged-smoke.mjs` runs the `.exe`, and this host has no wine binfmt, so Wine cannot start it at all; the 0.4.1/0.4.2 note that Wine paints no window still stands. The first probe run was discarded — it kept the stock binary name and so rendered the bench's dev server, which is exactly the failure this reading names. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.3 -> 0.4.3`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.3.json`: it read `0.4.2` as the newest release and failed closed, the expected state before `gh release create`. |

Known red, unchanged by this release: the update-badge rigs offer a fixed `0.4.0` while
requiring the offer to be newer than the running build, so their own fixture guard cannot pass
on any build at or past `0.4.0`. The silent upgrade still has not been exercised on a real
Windows machine; that is owed before the next release.

**0.4.2.** No user-facing defect is recorded. `npm run release` built over green `typecheck`
and `docs:check`; all four assets uploaded with the manifest's SHA-256 (installer
`d99b7034…`, blockmap `f7a96a6c…`, zip `8d3e3865…`, feed `edb55563…`), verified against the
release's asset digests on GitHub. The gates behaved as follows, recorded here because the
reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.2-packaged-smoke-linux.json` | `pass: true`, 17 checks | The shipped Windows build's own `app.asar` and packaged `package.json` (version 0.4.2) loaded in a packaged Linux layout: the renderer came from inside the asar, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge, and the captured screen shows the rail's `v0.4.2`. The native `.exe` rig (`packaged-smoke.mjs`) cannot run here for the same reason as 0.4.1: Wine 9.0 starts the browser process but never paints a window (no Xwayland `:0`; the only display is the bench's Xvfb `:99`). The first probe run also failed its `recent.json` check while the bench app held `:8643` — the probe read a door the bench owned before its own vault opened; the recorded run is the re-run with the bench stopped. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | After publishing, the real feed answered `0.4.2 -> 0.4.2`, state `current`, and `latest.yml` served from `releases/latest/download/`. The pre-publish report is `update-live-feed-pre-0.4.2.json`: it read `0.4.1`'s release, which has no `latest.yml` (that asset first ships here), and failed closed with a 404 — the expected pre-publish state. The rig itself needed fixing first: `electron-updater` resolves its channel from `process.platform` and asked for `latest-linux.yml` on this host, a file no release publishes; it now reads the Windows channel the app will read. |

Known red, unchanged by this release: the update-badge rigs offer a fixed `0.4.0` while
requiring the offer to be newer than the running build, so their own fixture guard cannot pass
on any build at or past `0.4.0`. The silent upgrade still has not been exercised on a real
Windows machine; that is owed before the next release.

**0.4.1.** No user-facing defect is recorded. `npm run release` built over green `typecheck`
and `docs:check`; both assets uploaded with the manifest's SHA-256 (installer `5b6b680e…`, zip
`57b89b9f…`), verified against the release's asset digests on GitHub. The gates behaved as
follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `release-0.4.1-packaged-smoke-linux.json` | `pass: true`, 17 checks | The shipped Windows build's own `app.asar` and packaged `package.json` (version 0.4.1) loaded in a packaged Linux layout: the renderer came from inside the asar, `title=LifeQuest`, the `:8643` door bound, a vault opened over the bridge, and the captured screen shows the rail's `v0.4.1`. The native `.exe` rig (`packaged-smoke.mjs`) could not run: Wine 9.0 starts the browser process here but never paints a window (no Xwayland `:0`; the only display is the bench's Xvfb `:99`), so its page-target and door checks went red while its asar checks stayed green. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | The real feed answered both times: `0.4.1 -> 0.4.0` before the release existed (the pre-publish report is `update-live-feed-pre-0.4.1.json`), and `0.4.1 -> 0.4.1` after. The green run took a second attempt because GitHub's `releases/latest` kept answering `0.4.0` for about two minutes after `gh release create` while the public API already listed `v0.4.1`. |

Known red, unchanged by this release: the update-badge rigs offer a fixed `0.4.0` while
requiring the offer to be newer than the running build, so their own fixture guard cannot pass
on any build at or past `0.4.0`. It was not a gate for this release and belongs to the queue in
[`TASKS.md`](TASKS.md).

**0.4.0.** No user-facing defect is recorded. `npm run release` built over green
`typecheck` and `docs:check`; both assets uploaded with the manifest's SHA-256 (installer
`e36c3e7d…`, zip `ce5e2b44…`), verified against the release's asset digests on GitHub. The
gates behaved as follows, recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `packaged-smoke.json` → `release-0.4.0-packaged-smoke.json` | `pass: true`, 13 checks | With `DISPLAY=:0` the shipped `.exe` runs under Wine: page target, `title=LifeQuest`, the `:8643` door and a vault opened over the bridge. The report is from the built artifact, not the dev tree. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | The real feed answered both times: `0.4.0 -> 0.3.7` before the release existed, `0.4.0 -> 0.4.0` after. The pre-publish report is `update-live-feed-pre-0.4.0.json`. |

The live-feed rig needs a renderer on `:5173` and a main bundle with the E2E seam; the
release build intentionally compiles that seam out, so the rig ran against a dev bundle
and a renderer-only Vite launched for it, with a throwaway profile. Neither the operator's
vault nor the packaged assets were touched. The Vite process was stopped afterwards.

**0.3.7.** No user-facing defect is recorded. The release was built on this Linux box with
`npm run release` over green `typecheck` and `docs:check`; both assets uploaded with the
manifest's SHA-256 (installer `f879301d…`, zip `0e9ce76a…`). The gates behaved as follows,
recorded here because the reports are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `packaged-smoke.json` → `release-0.3.7-packaged-smoke.json` | `pass: true`, 13 checks (tracked rig, re-run after the release) | With `DISPLAY=:0` (the host's Xwayland) the shipped `.exe` runs under Wine: page target, `title=LifeQuest`, the `:8643` door and a vault opened over the bridge. The rig's literal `recent.json` path assertion failed under Wine (`Z:\home\...` instead of `/home/...`) although the entry held the right id and name; the raw report is `release-0.3.7-packaged-smoke-raw.json`. The assertion now matches the vault's identity instead, so the green report is reproducible from the tracked rig. Without a display the same `.exe` cannot create a window — hence `DISPLAY=:0` is required here. |
| `update-live-feed.json` | `pass: false` before publishing, `pass: true` after | Real feed answered in both runs; before publishing the newest release was 0.3.6 against a 0.3.7 build (`0.3.7 -> 0.3.6`), which the rig treats as a red. After `gh release create` it reads `0.3.7 -> 0.3.7`. The pre-publish report is `update-live-feed-pre-0.3.7.json`. |

The editor's npm 12 wrote a machine-local `allowScripts` block into the root manifest while
installing dependencies; it was reverted in `d867bd16` before the tag. The release also
needed `npm ci --allow-remote=all` here (the lock pins one remote tarball) and the Electron
binary installed via its own install script.

**0.3.6.** No user-facing defect is recorded for this window, but the release was cut over a
red `master` and the gate it failed was `npm run typecheck`: the phone's `tsconfig.json` never
allowed the engine's explicit `.ts` imports, and the sync merge that gave `phone.ts` a
`calendar-date.ts` import turned the check red. It is fixed in the release's own `5763ce9`
(`allowImportingTsExtensions`, which the desktop's other two tsconfigs already had), and the
tag is `eb4fdc1`; the release evidence at tag time is recorded here because the reports are
gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `update-live-feed.json` | `pass: true` after publishing | Red before `gh release create` (feed newest 0.3.5, build 0.3.6), green once v0.3.6 was the newest release: `0.3.6 -> 0.3.6` |
| `packaged-smoke.json` | `pass: false` | The native `.exe` cannot run on this box (no binfmt; `release/win-unpacked/LifeQuest.exe` fails as a shell script and the process exits 2); its door check passed only because the bench app's own door answered on `:8643` |
| `release-0.3.6-packaged-smoke-linux.json` | `pass: true`, 17 checks | Loads the shipped `app.asar` in a packaged layout, reaches `title=LifeQuest`, paints a rail reading `v0.3.6`, and opens a vault over its own bridge; it only passes with the bench stopped, for the same `:8643` reason. Screenshot beside it: `release-0.3.6-packaged-smoke-linux.png` |

**The 11-27 bench sweep is red and predates the phone merge.** Twenty-one reports were written
between 21:07Z and 22:28Z on 11-27 — after the studio-chrome and landing merges, before the
phone and sync merges — so they judge master-before-phone, not `eb4fdc1`: `shell-sidebar`
(23 failures, the same rail-topband and chat-panel surface disagreement recorded at 0.3.4 and
0.3.5), `chat-questions` (5, the settings panel rendered no sections), `daily-note` (2, a
`reviewNotebookGet` bridge call the harness does not model), `automation` and
`dashboard-card-context` (1 each, a driver timeout and an unrerendered column),
`settings-hermes` and `welcome-pane` (1 each, harness never ready). Fifteen other reports in the
sweep are green.

**Rigs for this window's own features.** `phone-engine.json` (35 scenarios) and `phone-ui.json`
(16) passed at 2026-11-27T22:30Z, minutes before the `0335056` merge, with
`phone-settings.png`, `phone-chat-strip.png`, `phone-draft.png` and `phone-home.png`; they live
in `.scratch/phone-client-artifacts/`, not `apps/desktop/e2e/artifacts/`, so
[`TASKS.md`](TASKS.md)'s evidence cell names a path a fresh run would not find. The landing
page's own E2E passed 47 of 47 at 20:31Z. The studio-chrome and update-caption changes have no
report newer than their code (`documents-lock-ui`, `layout-spacing`, `update-badge`,
`update-poll` all predate them), so their evidence is the shipped pages and the rigs that
exercised the shell.

**0.3.5.** Nothing user-facing has been recorded for 0.3.5. The rig evidence at tag time was mixed, and it
is recorded here because the reports themselves are gitignored:

| Report | State at tag | Reading |
|---|---|---|
| `shell-sidebar.json` | `pass: false`, 23 failures (rail topband mat, chat panel surface, dark-ladder repeats) | Ran 11-27, after the rig's last change — it judges this revision, and it is the same disagreement as at 0.3.4: the dock and rail surface rules (`--scene-panel-*` veils, `.chat-panel`'s own fill) were not touched in this window |
| `chat-side.json` | `pass: false`, 5 dock-surface failures | Same five dock-surface expectations as at 0.3.4, same untouched rules; either the rigs or the shipped look is wrong, and neither changed here — a standing red to settle, not a regression from this window |
| `update-live-feed.json` | `pass: true` after publishing | Was red before `gh release create` (feed newest 0.3.4, build 0.3.5), green once v0.3.5 was the newest release: `0.3.5 -> 0.3.5` |
| `packaged-smoke.json` | `pass: false` | The native `.exe` cannot run on this box (no binfmt; wine 9.0 cannot render); release proof is `release-0.3.5-packaged-smoke-linux.json` instead |
| `release-0.3.5-packaged-smoke-linux.json` | `pass: true`, 17 checks | Loads the shipped `app.asar` from `release/win-unpacked` in a packaged layout; it only passes with the bench stopped, because the probe's door check (`:8643`) would otherwise be satisfied by the bench app's own door |

Lesson that is now a rule: a skipped or stale rig is evidence of nothing
([`RULES.md`](RULES.md)), and a red report must name the change that supersedes it.

**Landed with 0.3.5, rig only:** two harnesses under `apps/desktop/e2e/` were missing the
ThemeProvider stubs (`themesList`, `themeGetState`, `onThemesChanged`), so the shell unmounted
before any page rendered, and `wing-eyebrow.electron.mjs` still read the wing tabs as
`aria-selected` when the segmented control had moved to `aria-checked`. Both fixed
(`30bb24c`, `1b512ca`, `ff0866a`), and the `wing-eyebrow` rig passes against `master` (186
checks). The `projects` rig got the same harness fix but its driver died in the GPU process on
this host before writing a report — rerun it before leaning on it.

## Next

1. Take the feature queue from [`TASKS.md`](TASKS.md).

The silent upgrade was proved on the operator's real Windows box on 2026-12-21
(`.scratch/upgrade-proof/silent-upgrade-proof.json`), closing the gate 0.4.2 shipped without.

## Open limitations

- The phone client queues draft transactions, shows one pinned metric with its read time,
  reads pending decisions, open goals, projects and tasks, and can answer a decision or send a
  chat through the studio door. Money still posts only when the companion confirms. With the
  studio quit, drafts and chats stay on the phone until the door returns. It has no receipt
  photos, notifications, or account/store distribution, and needs an HTTPS tunnel the operator
  configures. Its shipped asar boots and opens a vault on this box's Linux probe, but the native
  Windows `.exe` still cannot be run here.
- **Encrypted context layer — parked (2026-12-07).** The four 2026-10-29 research docs (decision
  memo, Native teardown, vault storage inventory, SQLite encryption spike) are landed in
  `docs/research/` as the dated record; the programme is not started. It needs four VISION
  amendments (the vault layout as the contract, the plaintext `books.json` export, the private
  git remote as backup, capture while the studio is quit), a change to every vault writer, and a
  native-module packaging proof on the Windows build machine — and its own memo says the
  encrypted context database must be born *after* the retrieval win it measures. That win is
  cheaper and still missing: the vault has no search, and the MCP surface is 96 tool
  definitions. Revisit after `Mod+K` search (LQ-UI-06) ships and its eval is measured against
  today's tool-only path; the reopen triggers are in `TASKS.md`'s Done row.
- The Rust rewrite was declined; native Rust stays an option for specific hot paths only.
- The archived Next.js + Prisma tree is frozen history, not a runtime.

## How to update

- **At merge:** move the item in [`TASKS.md`](TASKS.md); add nothing here until it ships.
- **At release:** add a `### <version> — <date>` section with the headline (what the operator
  can now do) and, if any, a **Broke** note naming the report, what failed, and whether it
  predates the change it accuses. Keep the older sections; do not delete a red record.
- **At audit:** if `git tag` and this file disagree, the tags are right — fix this file.
