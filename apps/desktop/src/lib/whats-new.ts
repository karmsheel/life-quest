/**
 * "What's new": the release a running build can describe, and the reader that
 * turns a GitHub release body into the same shape when no curated entry exists.
 *
 * The app draws a release note in one place: the "What's new" sheet, which the
 * post-update gate opens by itself and which the version number's popup and
 * Settings → Updates reopen at any time. The offer popup and the post-update
 * panel hand it the same shape, so a release never reads two different ways:
 *
 *  · `curatedRelease` holds the short, human summary the app ships for the
 *    release it is running. It is deliberately not the GitHub body: the body is
 *    the archival record (file names, test counts, install instructions), while
 *    the panel is read on the way back into work.
 *  · `releaseFromNotes` parses the feed's Markdown — headings, bullets, bold
 *    lead-ins, inline code and links — into sections and items. It is the
 *    fallback for a release that has no curated entry yet.
 *  · `parseReleaseNotes` never throws. A release body is remote text; an
 *    unreadable one produces no sections rather than taking the dialog down.
 *
 * The parser's rules are narrow on purpose. GitHub release bodies in this
 * repository are written in a house style: a title line, one or more framing
 * paragraphs, bold-led bullets, then the technical appendices ("Also in this
 * build", "Verifying your download"). The parser keeps the framing sentence and
 * the bullet headlines and drops the appendices, because the technical record
 * belongs on GitHub, not in a panel opened to answer "what changed for me?".
 */

/** The closed icon vocabulary a curated item may name. */
export type WhatsNewIcon =
  | "sparkles"
  | "layout"
  | "layers"
  | "gauge"
  | "notebook"
  | "smartphone"
  | "rows"
  | "refresh"
  | "map"
  | "palette"
  | "calendar"
  | "wand"
  | "wrench"
  | "bug"
  | "shield"
  | "check"
  | "zap";

export type WhatsNewSectionKind = "new" | "improved" | "fixed";

export type WhatsNewItem = {
  /** One line, the way the release headline reads. */
  title: string;
  /** A sentence of context; curated entries carry it, parsed ones do not. */
  detail?: string;
  icon?: WhatsNewIcon;
};

export type WhatsNewSection = {
  kind: WhatsNewSectionKind;
  title: string;
  items: WhatsNewItem[];
};

export type WhatsNewRelease = {
  /** Normalised: no leading `v`. */
  version: string;
  /** ISO timestamp when the feed named one. */
  date?: string | null;
  /** The release's one-line framing, drawn under the title. */
  deck?: string;
  sections: WhatsNewSection[];
  /** Prose for a body with no sections at all — shown as written. */
  prose?: string[];
  releaseUrl?: string;
  /** Where the copy came from; used by the rigs, never drawn. */
  source: "curated" | "notes";
};

/**
 * The app's own short summary of the release it ships in.
 *
 * This is editorial copy, not a second changelog: one headline and at most one
 * sentence per item, in the words the panel uses. The full record stays on the
 * release page. Add the entry for a new release when its notes are published;
 * until then the panel falls back to reading the feed's body.
 */
const CURATED: Record<string, WhatsNewRelease> = {
  "0.5.4": {
    version: "0.5.4",
    date: "2027-01-02T00:00:00Z",
    deck: "The Define wing breaks out into five dedicated pages with a unified Vision workspace, evolution ledger and blame margin; tasks gain explicit priority, derived urgency and mindshare mentions; and the companion can self-archive finished chats.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.5.4",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layers",
            title: "Redesigned Define wing with unified Vision, evolution ledger and blame margin",
            detail:
              "Beliefs, Principles, Purpose, Strategy and Ideal State each open on their own page while Vision brings Vision & Desire prose and the per-area visual board together, and every doctrine page adds an evolution ledger, prose diff and line-level blame margin.",
          },
          {
            icon: "gauge",
            title: "Task priority, derived urgency, soft inheritance and mindshare mentions",
            detail:
              "Task Manager and the Dashboard now surface explicit task priority beside derived urgency, inherit context softly from linked projects and goals, and track mindshare mentions.",
          },
          {
            icon: "wand",
            title: "Companion self-archiving via archive_chat",
            detail:
              "The companion can archive its own finished conversation with archive_chat when asked or when work wraps up, while leaving pinned chats untouched.",
          },
          {
            icon: "smartphone",
            title: "On-device voice models served over the Phone Door",
            detail:
              "Paired phones can fetch allowlisted on-device voice models directly from the desktop studio over /api/phone/voice-models/*.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "layout",
            title: "Floating-rail agent picker and leading-edge linked task indicators",
            detail:
              "The agent picker gains a floating-rail mode that sizes to fit its agents (with a wider side rail that removes the horizontal scrollbar and anchors icons at the bottom), and linked task indicators move to the leading left edge of chat rows and mirror in the tab strip.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Security sweep: locked-area fences, symlink guards and bounded voice decoding",
            detail:
              "Locked and archived areas are fenced out of Life-Chain captures and Overview extension card data, area lifecycle paths refuse symlinked folders, project delegation and workshop prompt data are fenced, and WAV decoding rejects implausible sample rates or lengths before allocating.",
          },
        ],
      },
    ],
  },
  "0.5.3": {
    version: "0.5.3",
    date: "2026-12-31T00:00:00Z",
    deck: "Every project becomes a tabbed HQ with a scoped Kanban, Notebox pipeline, Roadmap Gantt, manager agent and ADE workshop connector; the voice stack runs on-device with TinyASR dictation and NeuTTS Mini 1 read aloud; and a vault-installed Catalog adds official themes and sandboxed dashboard cards.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.5.3",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "rows",
            title: "Project HQ with a scoped Kanban, Notebox pipeline and Roadmap",
            detail:
              "A project page is now a tabbed HQ: the Action room switches between Pipeline (the project's own Notebox captures beside a project-scoped Kanban with one-click → Task promotion), Full Board (Task Manager locked to the project) and a Roadmap Gantt plotting the project window, milestones and dated tasks, while the Knowledge room holds the Context document, custom Markdown note, Checklist, Links & resources and Milestones track sections, Repositories, the Signals archive and tagged Library assets. Projects pin to the navigation rail across every wing.",
          },
          {
            icon: "wand",
            title: "A Manager / Triage agent and ADE workshop connector per project",
            detail:
              "The Agents room assigns a project's manager or triage agent, keeps a living Playbook corpus and ordered triage routing rules, and routes work to a Cloudroom ADE workshop or the built-in companion with a chosen workspace, machine, provider and model; workshop runs list in the room with Sync and Accept & Done, and the tab badge counts the active ones.",
          },
          {
            icon: "sparkles",
            title: "On-device voice: TinyASR dictation and NeuTTS Mini 1 read aloud",
            detail:
              "Settings → Voice installs TinyASR language packs (~32–39 MB, download on demand) and streams dictation from the composer's microphone button into the draft with the active area and page as hints; NeuTTS Mini 1 adds local streaming speech with 20 stock or cloned voices, Read aloud / Stop beside Copy on assistant messages, Auto-speak, and Phone voice-note transcription (Auto, Local only or Companion API). Models, runtimes and voices live in the app profile, never the vault, and the Hugging Face token stays sealed in OS secure storage.",
          },
          {
            icon: "layers",
            title: "Catalog of official themes and sandboxed dashboard cards",
            detail:
              "Customizations gains a Catalog that installs, updates and rolls back official themes and read-only dashboard cards without a new app release. Packages are verified against their SHA-256 checksum before writing into .lifequest/extensions/ inside the vault, cards render in an opaque-origin sandboxed iframe with no network or bridge access, auto-update is off by default with per-card or per-theme opt-in and one-click Rollback, and Install local folder loads a folder for authoring.",
          },
          {
            icon: "smartphone",
            title: "macOS desktop builds alongside Windows",
            detail:
              "Packaged builds now ship for macOS (Apple Silicon arm64 and Intel x64) with .dmg and .zip assets and latest-mac.yml, built and smoke-tested on macOS by a GitHub Actions workflow on every published release.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "layout",
            title: "Layouts picker moves into the chat dock with side-by-side zoom",
            detail:
              "The four arrangements become a single-row Agent · Page, Max · Page, Page · Max and Page · Agent picker in the dock's bottom action bar, with the Max presets widening the chat bar to the maximum readable text width; Page zoom and Chat zoom steppers sit side by side with their own Reset buttons, and the divider stays draggable and the side switch free.",
          },
          {
            icon: "notebook",
            title: "Click-to-focus chatbar and linked-task indicators",
            detail:
              "Clicking anywhere in the chat dock outside a control or text selection focuses the composer, and a chat linked to one or more Task Manager cards shows a compact task indicator, with a count and tinted by task state, beside its timestamp in the Chats sidebar.",
          },
          {
            icon: "palette",
            title: "Bundled themes refresh cleanly on upgrade",
            detail:
              "Seeding records a content hash of every bundled preset it writes, so a newer release refreshes a preset you never edited (Helios and Night Shift retire their floating rings) while your own edits stay put and a removed preset is never re-added; a local theme choice is no longer overwritten by a stale read.",
          },
          {
            icon: "refresh",
            title: "Remote Hermes agents reload MCP before the first turn",
            detail:
              "Remote Hermes agents reload their MCP door synchronously before the first turn, can write reviews for their granted area pages (locked reviews still file a Decision), and their session edits and deletes are fenced with a mutation snapshot.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Connected-agent tasks follow their area",
            detail:
              "A card filed to an area is readable and writable only by connected agents granted that area, with unfiled cards staying board-global; filing a card into an ungranted, locked or archived area, or clearing a filed card's area, is refused, unlocked reviews are written through the granted area only, and the remote Hermes SSH pool is keyed by connection and profile.",
          },
          {
            icon: "wrench",
            title: "Companion prompt and palette stay in step with writes",
            detail:
              "Task-link fields in the companion prompt are collapsed, capped at 200 characters and JSON-quoted, and the command palette's cached index now clears after any write on the shared lane, so pages, notes and cards written by an agent, a phone client or an approved Decision show up at once.",
          },
          {
            icon: "shield",
            title: "Locked-area citations still block asset deletion",
            detail:
              "An asset cited by a record in a locked area keeps refusing deletion, and an unreadable area no longer allows the asset to be removed.",
          },
        ],
      },
    ],
  },
  "0.5.2": {
    version: "0.5.2",
    date: "2026-12-29T00:00:00Z",
    deck: "Task Manager cards and companion chats now link both ways, Library assets gain Unlink & delete, the theme studio adds a titlebar widget region and a rebuilt Observatory preset, and the Decisions inbox updates live with Auto-open in its header.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.5.2",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "rows",
            title: "Task Manager cards and chats link both ways",
            detail:
              "Sending a task to an agent — from the Task Manager card or the Dashboard's Today & this week row — links the chat to the task and moves the card to In-progress. The card then offers Resume chat with a +N count when several chats are linked, the Dashboard shows a quiet In-progress band above its lanes, and the chat shows a Tasks strip under its tab bar. Archiving the last active linked chat completes the task; deleting a chat only removes its link.",
          },
          {
            icon: "sparkles",
            title: "Inline task proposals in chat",
            detail:
              "When an ordinary conversation turns into concrete actionable work, the companion shows a lightweight proposal under its reply — Link & start, Create new instead, Add & link or Dismiss — without filing into the Decisions inbox or triggering Needs you. Explicitly asking the companion to start or record a task writes or links the card in In-progress directly.",
          },
          {
            icon: "palette",
            title: "Titlebar widgets and a rebuilt Observatory theme",
            detail:
              "Theme composition gains a titlebar top-left region for compact telemetry, and the bundled Observatory preset is rebuilt with daylight and deep-night palettes, a side-rail agent picker, focused-ribbon review layout, translucent panels over the orbit sky, a haloed canvas and titlebar telemetry.",
          },
          {
            icon: "layers",
            title: "Unlink & delete an in-use Library asset",
            detail:
              "Deleting an asset that is still cited now offers Unlink & delete, clearing database file cells, vision-board image blocks, capture attachments and unlocked doctrine links in one step and removing the asset; locked doctrine documents still refuse until unlocked.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "zap",
            title: "Decisions inbox updates live",
            detail:
              "New proposals from the companion, MCP tools and other writers light the rail's badge immediately, and the Decisions sheet header exposes the Auto-open switch directly.",
          },
          {
            icon: "smartphone",
            title: "Switch to and chat with remote Hermes agents",
            detail:
              "LifeQuest now switches to a remote Hermes profile discovered over SSH or token-authenticated HTTPS and chats on it, with session list requests capped.",
          },
          {
            icon: "layout",
            title: "Floating sidebar no longer covers the page",
            detail:
              "The right sidebar placement is retired: the sidebar sits Left or Floating on the left with breathing room beside the page, and rounded canvas frames clip their backdrop and content cleanly.",
          },
          {
            icon: "wrench",
            title: "Finance receipts live in the asset store",
            detail:
              "Receipts promoted from chat attachments are filed under the Finance area's asset store and cited as asset:<uuid> references, while older data/files/ receipts continue to read; made-up, missing or escaping references refuse the capture.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked and archived areas stay out of calendars, reviews, decisions and pictures",
            detail:
              "Connected calendars filed to a locked area are hidden and stop syncing (with event parse counts capped), the overall review period pack excludes locked-area records, locked-area decisions and library approvals refuse, and locked-area picture paths are fenced.",
          },
          {
            icon: "shield",
            title: "Script blocks run on a SQLite authorizer",
            detail:
              "Read-only scripts execute on a dedicated SELECT-only SQLite handle that denies writes, DDL, ATTACH, PRAGMA, recursive CTEs and allocation or file helpers regardless of quoting or comments, and credentialed outbound HTTP routes through one gated transport.",
          },
          {
            icon: "bug",
            title: "/notes redirect stays in the Home wing",
            detail:
              "The /notes redirect resolves inside the Home wing so a stale redirect cannot poison another wing's routing.",
          },
        ],
      },
    ],
  },
  "0.5.1": {
    version: "0.5.1",
    date: "2026-12-27T00:00:00Z",
    deck: "The Act and Plan wings are rebuilt — a Time-Axis Desk for the day, Triage Split and Horizon Ledger task boards, a read-first Goals page, and Life Map and Blueprints views that put the year and week first — alongside read-only external calendars, area lens modes with location and icons, and locked-area fences on the phone and palette.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.5.1",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "calendar",
            title: "Read-only external calendars on Life Map and Daily Schedule",
            detail:
              "Connect a Google Calendar (Calendar ID and OAuth access token) or a private ICS URL feed; tokens and feed URLs stay in OS secure storage while metadata lives in .lifequest/calendars.json and cached occurrences in calendar-cache.json. Synced events appear on the Year, Quarter, Timeline and month grids and as fixed read-only anchors on Daily Schedule that local blocks flow around without moving them.",
          },
          {
            icon: "layout",
            title: "Time-Axis Desk for Daily Schedule",
            detail:
              "Daily Schedule becomes a proportional vertical clock with a live current-time hairline, drag-to-move and bottom-edge drag-to-resize blocks, inline time and duration editing, and synced external calendar anchors, beside a grouped Unplaced Pool (Today's Tasks, Day Type Template, Ad-hoc) with Slot HH:MM and custom time picking, a Previous / Today / Next date stepper, and ?date= and ?placeTask= deep links.",
          },
          {
            icon: "notebook",
            title: "Task Manager switches between Triage Split and Horizon Ledger",
            detail:
              "Task Manager offers two views: Triage Split puts In-progress, Today and This week columns beside a tabbed Supply Rail (Backlog, 30d, Done, Recurring) with a due-recurring footer, while Horizon Ledger shows collapsible horizon lists beside a persistent Selected Task inspector, with Area, Project and Origin filters over both.",
          },
          {
            icon: "map",
            title: "Life Map views: Year wall, Quarter spread, Timeline spine",
            detail:
              "The Life Map opens on a Year wall of twelve Monday–Sunday mini-months with a peek inspector, switches to a Quarter focus spread with a 12-month scrubber above the active quarter's months and objectives, or a Timeline spine of twelve 31-day ribbons beside a milestones list; any month still opens as a calm Monday–Sunday calendar sheet.",
          },
          {
            icon: "rows",
            title: "Projects Active Briefs and portfolio ledger",
            detail:
              "Projects surfaces up to three Blocked and Active projects in an Active Briefs strip with next action, linked Act tasks, progress and target countdown, and its Register becomes a portfolio ledger with search, Status / Area / Flat grouping, linked task completion and inline + Log.",
          },
          {
            icon: "layers",
            title: "Blueprints as Weekly rhythm, Day types and This week",
            detail:
              "Blueprints becomes three focused tabs: Weekly rhythm with weekday cards and day-type popovers, Day types as an inline-editable card gallery with drag-reorder checklists, and This week with override priority dots and a Checklist / Time blocks switch over a 06:00–22:00 30-minute grid, while Strategy (How) lives in Doctrine and the Library.",
          },
          {
            icon: "palette",
            title: "Area lens modes, location, marks and area icons",
            detail:
              "The area lens ships six modes — Life mark, Named strip, Initials, Icons, Stack (top-left of the page by default) and Dropdown (top-left of the title bar) — with six page locations, mutually exclusive Area marks (None, Colored dots, Icons, Colored icons) and a per-area icon picker, editable from Customizations → Components and Settings → Appearance; older custom recipes still parse.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "check",
            title: "Goals reads first, edits on demand",
            detail:
              "Goals shows goal cards with area chip, deadline badge (amber within 7 days, red when overdue), progress bar, +1 quick increment or definition-of-done toggle, and linked events count; creating or clicking a goal opens a right-hand inspector, and Plan period moved into the header popover.",
          },
          {
            icon: "wrench",
            title: "Database file cells clear in place",
            detail:
              "A file cell in a database sheet now has a Remove (×) button that clears the cell while keeping the rest of the row, and an asset deletion refusal names the citing row's title, database, area and column.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked areas stay out of the phone and the palette",
            detail:
              "Phone Today, Studio lists, task handover and task completion now hide tasks in a locked or archived area or linked to that area's project or goal, PATCH /notebox fails closed when listSignals errors, and the command palette no longer labels or caches projects, goals and tasks from locked areas.",
          },
          {
            icon: "shield",
            title: "Approving a pending pairing resets its grant",
            detail:
              "Approving a pairing Decision now resets access to read-only, clears the area list and turns Schedule off instead of carrying a pending row's pre-filled grant into an active pairing.",
          },
          {
            icon: "bug",
            title: "A malformed calendar bridge payload no longer crashes pages",
            detail:
              "A calendarList reply of ok(null) from an older or stub bridge is normalised to the empty state with its error surfaced, so ChartPage and DailySchedulePage render instead of failing on first paint, and the SSH ticket gateway channel now carries its request id.",
          },
        ],
      },
    ],
  },
  "0.5.0": {
    version: "0.5.0",
    date: "2026-12-26T00:00:00Z",
    deck: "Library becomes the one surface for every asset, document, journal day and About Me, the Vision board gains a per-area canvas and sealed AI image generation, Doctrine gains Principles with evolution history, Finance routes captures through a Manual captures inbox reconciled one-to-one, and the studio runs faster end to end.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.5.0",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layers",
            title: "Library holds every file, document and journal in one place",
            detail:
              "Library is now one surface with kind tabs — All, Images, PDFs, Documents, Daily Journal, Links and Other — plus search, area and tag filters; Notes, About Me, Doctrine, Projects, Ideal State and Daily Journal open directly from it instead of nested rail rows, and a legacy banner consolidates older folders into the asset store through a Decision.",
          },
          {
            icon: "palette",
            title: "Vision board canvas and AI image generation",
            detail:
              "The Vision board gains a Canvas / Document switch, two-column tiles with Expand and Compact controls, a board per area on an area lens (assets/board.json for Life, domains/<slug>/vision-board.json per area), and a Generate panel that calls the companion's OpenAI-compatible endpoint through the sealed transport, files the picture under the active area and inserts it captioned with the model's revised prompt.",
          },
          {
            icon: "notebook",
            title: "Principles and evolution history in Doctrine",
            detail:
              "Every area's Doctrine gains Principles (principles.md) as a fifth document, each real change appends a revision with an optional Why did this evolve? note, and the Evolution panel lists revisions newest first with actor and line diff; doctrine markdown also renders Library asset images.",
          },
          {
            icon: "map",
            title: "Digital Mentors kit",
            detail:
              "Data settings installs a Digital Mentors kit — Mentors and Mentor resources databases plus a Digital Mentors starter page in Life — for prompts, strategies, tools, books, frameworks and recommendations with attribution and lookback notes.",
          },
          {
            icon: "smartphone",
            title: "Remote Hermes Desktop agents",
            detail:
              "Scan Hermes agents discovers remote Hermes Desktop machines from gateway-connections.json over SSH or token-authenticated HTTPS, shows a machine badge, and attaches a remote SSH agent through an automatic reverse tunnel to the Invite MCP door with a read-only scoped MCP grant per area; plain-HTTP remote entries are skipped.",
          },
          {
            icon: "refresh",
            title: "Manual captures inbox for finance",
            detail:
              "Chat and phone captures post to the Manual captures database as unreconciled rows instead of the ledger; importing a statement into Transactions reconciles captures one-to-one on the date within tolerance, keeping the captured amount untouched, and Reconcile is available from the sheet or the reconcile_captures tool.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "gauge",
            title: "Faster across the vault",
            detail:
              "A derived SQLite cache, indexes, SQL view and analytics pushdown, parallel I/O, topic-scoped live data, lazy main and CSS splitting, splash removal and virtualized lists cut startup and page cost across the app.",
          },
          {
            icon: "layout",
            title: "Wing switcher component and About Me history",
            detail:
              "Customizations → Components adds a Wing switcher card with Labels, Initials and Icons modes and a placement toggle (Compact is replaced by Initials and true icons), and About Me records every edit in an Evolution panel stored in .lifequest/about-history.jsonl.",
          },
          {
            icon: "wand",
            title: "The companion reads Define surfaces",
            detail:
              "The companion can read the Vision board (get_vision_board, scoped to Life or an area), Ideal State documents (list_ideal_states, get_ideal_state), doctrine history (get_doctrine_history) and About Me history (get_about_me_history), while writes to Ideal State remain absent.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked areas stay out of every read",
            detail:
              "The overview lens, phone lists, project and goal writes, asset deletion and area boards all gate on live areas; a locked area's board is neither read nor written, and AI generation refuses a locked or archived area before an API call.",
          },
          {
            icon: "shield",
            title: "Credentials route through the sealed transport",
            detail:
              "All credentialed outbound HTTP goes through secretFetch; remote Hermes scans are read-only and refuse plain-HTTP remote tokens, and the image-gen renderer cannot widen its request beyond prompt, size, model and board scope.",
          },
          {
            icon: "wrench",
            title: "Script SQL and journal replies are fenced",
            detail:
              "Script blocks refuse quoted names for banned SQL functions, journal prose stays out of the list_daily_notes tool reply, the vault write lane runs through LiveDomainHandle with a transactional JsonStore, and E2E uses a typed LifequestApi mock bridge.",
          },
        ],
      },
    ],
  },
  "0.4.13": {
    version: "0.4.13",
    date: "2026-12-24T00:00:00Z",
    deck: "The Daily Journal gains a Calendar & Recents companion and a narrow-window strip, the rail's Library section gathers Documents, Daily Journal and About Me with Skills beside it under Home, Mod+Shift+A archives the chat in front, and stored keys, locked areas, script blocks and the update check are hardened.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.13",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "calendar",
            title: "Calendar & Recents beside the journal",
            detail:
              "The Daily Journal's Earlier notes panel becomes a Calendar & Recents companion: a Monday-first month calendar with presence dots on written days, a recents feed for This week and Earlier this month with one-line excerpts, and Jump by year pills at the foot. Below 56rem it turns into a horizontal strip above the editor (calendar left, recents as day cards beside it, year pills along the bottom) and stacks vertically under 38rem.",
          },
          {
            icon: "layout",
            title: "Library rail section, with Skills beside it under Home",
            detail:
              "The rail's Library row now opens the asset store and folds open Documents, Daily Journal and About Me as one section, the journal's focus sheet carries a Full journal button straight to the full page, and Skills moves from Plan to Home beside the Library.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "zap",
            title: "Archive a chat from the keyboard",
            detail:
              "Mod+Shift+A archives the chat in front — a pinned chat is left alone until you unpin it — and the shortcuts reference gains a Chat group, sixteen movements across five groups.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked and archived areas stay closed everywhere",
            detail:
              "A script block no longer reads a locked or archived area's database and an agent-written script carries queries only, a locked library note refuses deletion with its menu item disabled, views gate reads and deletes on live areas, and database doors in locked areas are refused.",
          },
          {
            icon: "shield",
            title: "Keys stay with the endpoint and vault they were entered for",
            detail:
              "The Pi key is sealed together with the endpoint it was entered for and every request checks that binding at use, a machine with no real OS seal keeps the key in memory for the session, adapter secrets are stored per vault and binding, and the update check vets the entry electron-updater will actually download.",
          },
          {
            icon: "wrench",
            title: "Stores, journals and boards read their own writes intact",
            detail:
              "A scheduled run is recorded quiet only when its whole answer is the nothing-to-report fence, automation, signal-chain and pin-board writes serialise per store, chat journals trim a torn tail before appending, and the practices card no longer clobbers habit edits.",
          },
          {
            icon: "wrench",
            title: "Restore, map and markdown validators tightened",
            detail:
              "A books restore checks the export belongs to this area with unique ids, case-insensitive unique columns and file cells that name a stored asset; map commands validate at the engine and get_week guards its year; markdown image alt text is escaped once; and a manual-decision file whose name the path fence refuses is skipped and logged instead of taking the history down.",
          },
        ],
      },
    ],
  },
  "0.4.12": {
    version: "0.4.12",
    date: "2026-12-21T00:00:00Z",
    deck: "Reviews become a workspace with Split ledger and Focused ribbon layouts, chats wear a live Needs you state and a one-click Name by job chip, the dashboard's Today & this week rows tighten, and locked areas stop leaking into search, reviews, assets, and themes.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.12",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layout",
            title: "Split ledger and Focused ribbon review layouts",
            detail:
              "Multi-area review pages open as a workspace with two layouts under Customizations → Components → Review layout: a Split ledger with a Notebook Ledger rail beside the sheet that collapses into a ribbon when narrow, or a Focused ribbon with a flush Area Ribbon on the sheet's top edge. Overall stays locked until every live area is done.",
          },
          {
            icon: "sparkles",
            title: "Needs you on chats with pending Decisions",
            detail:
              "A chat that filed a Decision still pending now wears Needs you in the dock status line and the Chats rail, with a count when more than one is waiting, and clears live as soon as it is answered.",
          },
          {
            icon: "notebook",
            title: "Name by job one-click chat title",
            detail:
              "While the rename field is open in the dock, the tab menu, or the Chats row, a quiet Name by job chip offers a one-click title seeded from the page and active area (Weekly review, Finance capture) and hides once the draft matches.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "rows",
            title: "Tighter Today & this week task rows",
            detail:
              "Each task row keeps the title as its own full-width detail target (Delete task lives in the detail card), a square-cornered outlined area selector with a colour dot only when the area has a custom colour, and right-aligned Send to and Mark keys.",
          },
          {
            icon: "palette",
            title: "Customizations picker and theme tile polish",
            detail:
              "Area lens and Agent picker mode swaps, icon spacing, theme tiles, and the Area themes layout are fixed, and the studio's Components cards add the new Review layout control.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked and archived areas stay out of reach",
            detail:
              "The command palette, review reads and writes, the asset store, widgets, and theme tools now ignore locked or archived areas, and identical uploads from outside a caller's grant no longer fold into another area's asset.",
          },
          {
            icon: "wrench",
            title: "Connected pages, signal chains, and onboarding notes hardened",
            detail:
              "Connected create_page and update_page tools now dispatch and page edits serialise per page, signal-chain record writes no longer lose fields, and the onboarding interview note finds its own page by a reserved block id instead of matching an operator page by title.",
          },
        ],
      },
    ],
  },
  "0.4.11": {
    version: "0.4.11",
    date: "2026-12-18T00:00:00Z",
    deck: "Customizations becomes a hybrid theme studio with per-area themes, the What's new sheet opens from the update popup and Settings, and profile persistence and lazy route transitions are hardened.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.11",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "palette",
            title: "Hybrid theme studio and per-area themes",
            detail:
              "Customizations separates Mode, Palette, and Theme with live architectural wireframe tiles, inline Feel and Components controls, expandable theme sections, Save theme / Reset actions, and per-area theme overrides.",
          },
          {
            icon: "sparkles",
            title: "Reopen What's new from the version popup",
            detail:
              "The version number's update popup now carries a What's new door to the full Here's what's new sheet in both offer and up-to-date states, and Settings search finds Updates by what's new, changelog, or release notes.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Serialised profile, phone, and secrets writes",
            detail:
              "Concurrent updates to recent.json, phone.json, and secrets.json now serialise behind per-file locks with atomic temp renames so overlapping actions never drop a preference, setting, or API key.",
          },
          {
            icon: "layout",
            title: "AppShell stays mounted across lazy route loads",
            detail:
              "Navigating to a lazy-loaded page no longer unmounts the shell chrome while the route bundle resolves.",
          },
        ],
      },
    ],
  },
  "0.4.10": {
    version: "0.4.10",
    date: "2026-12-17T00:00:00Z",
    deck: "Phone Door v2 opens the studio to native mobile clients with tray persistence, Notebox becomes an inbox and inspector, Automations becomes a prompt studio, and chats isolate per agent.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.10",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "smartphone",
            title: "Phone Door v2 for native mobile clients",
            detail:
              "Native clients pair with Bearer tokens to continue open companion chats over SSE, upload voice notes and files up to 25 MB with background transcription and Range audio playback, triage Notebox, and work Today & this week.",
          },
          {
            icon: "refresh",
            title: "Keep the phone door running in the tray",
            detail:
              "Turn on Keep running in tray under Settings → Phone to hide LifeQuest to the system tray when the window closes so paired phones stay reachable until you quit from the tray menu.",
          },
          {
            icon: "layers",
            title: "Per-agent chat isolation and Hermes setup modal",
            detail:
              "Each added agent keeps its own chat history and tab strip, and adding or creating a Hermes agent opens a confirmation modal to review shared memory and pick area access and defaults.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "layout",
            title: "Notebox is an inbox and inspector",
            detail:
              "A two-pane split pairs quick capture and single-line filters on the left with full prose, attachment preview, triage properties and task actions on the right.",
          },
          {
            icon: "wand",
            title: "Automations is a prompt studio",
            detail:
              "Manual and scheduled jobs list in the left rail while the right pane inspects trigger summaries, highlighted prompts, Run now and last-run status or opens the inline editor.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked and archived areas stay out of the phone door",
            detail:
              "Phone Notebox reads, attachments, uploads and daily practice toggles refuse or hide items whose areas are locked or archived.",
          },
        ],
      },
    ],
  },
  "0.4.9": {
    version: "0.4.9",
    date: "2026-12-16T00:00:00Z",
    deck: "Agents becomes a local Hermes roster with per-agent pictures and a dock switcher, chat tabs reorder by drag, database sheets fill the page, and page-zoom, locked-area and brief-race fixes land.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.9",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layout",
            title: "Agents is a local Hermes roster",
            detail:
              "Home → Agents scans this machine's Hermes Desktop profiles with no gateway URL or key, adds each profile with one press, and gives every agent its own picture, area scope and dock-switcher slot.",
          },
          {
            icon: "rows",
            title: "Chat tabs reorder by dragging",
            detail:
              "Drag a tab sideways across the strip to trade places live, pinned tabs keeping the leading band; Escape cancels, and the new order is remembered per vault and agent.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "notebook",
            title: "Database sheets fill the page",
            detail:
              "A database sheet stretches to the bottom of the page when its rows need the room and scrolls inside its card; with fewer rows it stops at its last row.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Locked areas stay closed on document and library paths",
            detail:
              "Engine reads and writes by slug or note id now refuse doctrine, notes and media in a locked area, scope asset media to live areas, reject tagging a note into a locked area, and hide notes whose every area is locked.",
          },
          {
            icon: "shield",
            title: "The companion brief keeps all three writers",
            detail:
              "The companion's tool, the operator's dismissal and the card's expiry pass serialize behind one lock per vault, so overlapping writes no longer drop each other's work.",
          },
          {
            icon: "wrench",
            title: "Page zoom no longer skews dashboard controls",
            detail:
              "Dashboard cards stay inside their frames under page zoom, and card drag, resize, pin arrangement and shelf controls normalize pointer geometry by the zoom factor.",
          },
          {
            icon: "refresh",
            title: "The restart band appears when the download lands",
            detail:
              "A background check that finishes after a small installer can no longer push a stale not-yet-downloaded frame that removes the Restart to update band from the open page.",
          },
          {
            icon: "bug",
            title: "Only the packaged app claims the taskbar identity",
            detail:
              "A dev run no longer sets the installer's AppUserModelID on Windows, so no stale shortcut hijacks the packaged window's taskbar button away from its icon.",
          },
        ],
      },
    ],
  },
  "0.4.8": {
    version: "0.4.8",
    date: "2026-12-14T00:00:00Z",
    deck: "Pages becomes a card-board catalog and reading-first canvas with sandboxed live HTML artifacts, Data is renamed Databases, and stale approvals and grant leaks are closed.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.8",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layout",
            title: "Pages browses as a card board",
            detail:
              "Home → Pages opens as a full-width catalog of cards with clickable 16×16 pixel glyphs, block-type chips, Artifact and Kit badges, search, area filters, sort, Cards/List views, a Pinned/Recent strip and starter templates.",
          },
          {
            icon: "sparkles",
            title: "Sandboxed HTML artifacts run live",
            detail:
              "Pages can carry self-contained HTML, CSS and JavaScript blocks in a strict sandboxed iframe with no network or vault access, automatic live Forge/Nous theme tokens, optional read-only SQL queries and live previews inside Dashboard pins.",
          },
          {
            icon: "notebook",
            title: "The page canvas reads before it edits",
            detail:
              "A page opens in reading mode with inline Markdown editing, calm tabular sheets, themed charts and live artifacts, while Edit layout and a categorized + Add block picker handle binding and layout.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "layers",
            title: "Data is now Databases",
            detail:
              "The Home wing's Data page is renamed Databases so its name matches the tables it holds (the /data route stays the same).",
          },
          {
            icon: "wand",
            title: "The companion builds pages directly",
            detail:
              "Page creates and updates — including sandboxed HTML artifacts and script blocks — apply directly and name what was written, instead of queueing behind Decisions.",
          },
          {
            icon: "rows",
            title: "Past reviews and shelves ignore page zoom",
            detail:
              "The past-reviews column (now 10.5rem, capped Past reviews) and the Ideal State and Documents shelves keep the rail's size and position across every zoom step, and the Review cadence's eyebrow sits as the sheet's corner mark.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Stale Decisions refuse to overwrite newer edits",
            detail:
              "Approving a doctrine, library note or page Decision whose target changed after the proposal was filed now refuses cleanly and leaves the card pending instead of replacing your edits.",
          },
          {
            icon: "shield",
            title: "Library grants and metric summaries stay inside the area",
            detail:
              "Connected agents' Library tools are wired through the door with sourcePath refused and area visibility enforced on link and delete, and vault-scoped signal metrics narrow to the granted area.",
          },
          {
            icon: "shield",
            title: "Card titles stay data in the companion prompt",
            detail:
              "A saved view's title is collapsed to one line, length-bounded and JSON-quoted before entering the companion prompt, so hostile text cannot write prompt lines.",
          },
          {
            icon: "wrench",
            title: "Docs site links to root planning docs resolve to GitHub",
            detail:
              "Staged wiki links to root planning documents such as DESIGN.md rewrite to their GitHub URLs so strict wiki builds and deploys stay green.",
          },
        ],
      },
    ],
  },
  "0.4.7": {
    version: "0.4.7",
    date: "2026-12-13T00:00:00Z",
    deck: "Every file in the vault lives in one Library, Data browses as a gallery that reads before it edits, and the vault opens faster.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.7",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layers",
            title: "The Library holds every file",
            detail:
              "Pictures, PDFs, documents, video, audio and links are one asset store at Library: each file carries a display name, a caption, the areas it belongs to and your own tags, and the older picture, doctrine, capture and database stores are consolidated into it once when the vault opens.",
          },
          {
            icon: "layout",
            title: "Data browses as a gallery",
            detail:
              "The Data page is a board of cards, each with its own pixel glyph, row and column shape and link badge, and a database opens as a sheet that reads at full width and edits where you click instead of a form of inputs.",
          },
          {
            icon: "notebook",
            title: "A file cell draws its picture",
            detail:
              "A database cell holding a file shows the file — a thumbnail for a picture, its own glyph for a document — rather than the path it was stored at, and opening it goes through the row's guarded read door.",
          },
          {
            icon: "rows",
            title: "Past reviews hang off the rail",
            detail:
              "The Reviews page keeps its earlier periods in a mini sidebar beside the current one, in the same shape Ideal State and Documents use, so moving between a cadence's reviews is one click and the page does not reload underneath you.",
          },
          {
            icon: "calendar",
            title: "The deadline card reads the Life Map",
            detail:
              "The Dashboard's deadline card lists what is actually coming from the Life Map, nearest first, instead of only the deadlines typed into the card.",
          },
          {
            icon: "sparkles",
            title: "Documents wear the studio's own chrome",
            detail:
              "A document opens under a browser-style area tab with the document at 48rem, the rail folds itself away for a wide read, and the chat dock can no longer grow past half the window.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "gauge",
            title: "The vault opens faster",
            detail:
              "Each area's book is pooled and reused, a verified path is remembered rather than re-fenced, a read never starts beside a write, the home board loads its cards in one round trip, routes load on demand and chat deltas are coalesced — so opening a vault and moving between pages costs a fraction of what it did.",
          },
          {
            icon: "wand",
            title: "The agent picker takes a side rail",
            detail:
              "The picker can wear the roster as a rail beside the chat instead of a popover over it, agents carry their own avatars, and the wing replaces the Hermes glyph so a hired agent reads as itself.",
          },
          {
            icon: "palette",
            title: "The window carries the app icon",
            detail:
              "The window sets the product icon itself, so Windows can no longer fall back to Electron's placeholder in the taskbar.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "Two commands cannot collide",
            detail:
              "Map writes and the Finance registry now serialize as whole-store writes, so a second command waits for the first instead of reading a half-written file, and the FX panel refuses a credential instead of storing it where a rate lookup would read it.",
          },
          {
            icon: "shield",
            title: "An approved write names its view",
            detail:
              "A view's name is fenced before it reaches a query, and a write approved through a view is attributed to the caller that approved it.",
          },
          {
            icon: "bug",
            title: "A broken query is not a missing view",
            detail:
              "A query that fails reports its own error instead of claiming the view does not exist, and one unreadable area folder no longer takes the whole vault down with it.",
          },
          {
            icon: "smartphone",
            title: "A greeting is not a route",
            detail:
              "The phone client no longer treats a greeting as a navigation target, and the roster is written one agent at a time so two saves cannot overwrite each other.",
          },
          {
            icon: "wrench",
            title: "The theme result keeps the profile path off the wire",
            detail:
              "Writing a theme no longer hands the agent the profile's absolute path in its result.",
          },
        ],
      },
    ],
  },
  "0.4.6": {
    version: "0.4.6",
    date: "2026-12-10T20:34:46Z",
    deck: "The page has its own zoom, a task can be added from the card that shows it, and a stored key no longer outlives the endpoint it was entered for.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.6",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layout",
            title: "The page zooms",
            detail:
              "The layouts picker carries a second section that grows the page from 80% to 150% in ten-percent steps, per window: Ctrl with plus, minus or zero follows whichever surface your pointer last touched, and a wheel over the page is the page's.",
          },
          {
            icon: "zap",
            title: "Add a task from the card",
            detail:
              "The Today & this week heading carries one key that opens a one-line composer — input, Today or This week, Add, Cancel — and writes the Act board's own task, so three things that just came up are three keystrokes.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "rows",
            title: "A lane row reads in the card's voice",
            detail:
              "A Today row's title stands at the same size as the Recurring rows above it, because the title button no longer inherits the card's 16px, and the rows carry more air between them.",
          },
          {
            icon: "palette",
            title: "The LIFE mark is solid",
            detail:
              "The raised disc wears the titlebar's own ink instead of letting the strip show through its top half and the page through the part that hangs below, so it no longer reads as a see-through button.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "A quoted note cannot close its own fence",
            detail:
              "A journal note or screen outline that contains the quote's closing line ends nothing now: any line opening with dashes is nudged, in both the Daily Journal and page-context builders, so the text after it stays data.",
          },
          {
            icon: "refresh",
            title: "A quiet run keeps its status",
            detail:
              "A scheduled run that found nothing keeps reading Nothing to report after the next read and the next edit, instead of the shelf dropping the line because the stored status was widened away.",
          },
          {
            icon: "shield",
            title: "A companion key stays with its endpoint",
            detail:
              "The stored key now carries a stamp naming the endpoint it was entered for, and both send sites ask about the binding as well as the URL rule, so a hand-edited endpoint file cannot carry the key to a new host on the next turn.",
          },
          {
            icon: "shield",
            title: "A vault's bearer stays out of the root profile",
            detail:
              "Opening a vault no longer copies its token into the Hermes root config unless that file is the vault's own profile, so an agent answering on the default profile cannot reach a vault it was never bound to.",
          },
          {
            icon: "wrench",
            title: "A conflict's kept row names its columns",
            detail:
              "Resolving a sync conflict with keep local pushes the row with the mapping that raised it, so a Google Sheet takes the row's values instead of a row of blanks and Notion no longer writes unknown properties.",
          },
        ],
      },
    ],
  },
  "0.4.5": {
    version: "0.4.5",
    date: "2026-12-09T15:56:40Z",
    deck: "Search jumps to a record by name, a turn shows the changes it proposed, and the vault keeps every chat it wrote.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.5",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "map",
            title: "Find a record by name",
            detail:
              "Mod+K searches the vault's titles — notes, pages, projects, goals, tasks, reviews, journal days, ideal states and the area databases and their rows — names each result's kind and area, and opens it.",
          },
          {
            icon: "rows",
            title: "A turn shows what it proposed",
            detail:
              "When a turn files Decisions, one collapsed band under the answer lists them with the current text beside the proposed text and its status, re-read each time you open it.",
          },
          {
            icon: "notebook",
            title: "A chat survives the harness",
            detail:
              "Every settled turn is written to the vault's session journal and read back before the agent, so a reload, a restart or a retry cannot lose an answer or run a prompt twice.",
          },
          {
            icon: "layout",
            title: "Ideal State reads like the journal",
            detail:
              "The document library hangs off the rail as a mini sidebar, the document's name is the page's first row, and the page is the journal's own 48rem sheet.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "layers",
            title: "A card takes only the space it needs",
            detail:
              "A board card no longer grows to its content's full width: it stops at two cells and wraps or scrolls inside its own frame, so a wide table cannot push the board into one column.",
          },
          {
            icon: "check",
            title: "A task row reads title-first",
            detail:
              "Both moves are named under the title — Send to agent and Mark done — with the delete on the title's line, and the Pending decisions card is retired because the inbox was always the whole vault.",
          },
          {
            icon: "layout",
            title: "A page stops at 72rem",
            detail:
              "Routed pages centre on the reading measure while the boards keep the whole sheet, so an ultra-wide monitor buys mat instead of a 2,000px row.",
          },
          {
            icon: "calendar",
            title: "Review lists its periods",
            detail:
              "The two step arrows are gone; the periods this cadence has reviews for sit in a collapsible index on the page's leading edge, flush with it on a wide sheet.",
          },
          {
            icon: "zap",
            title: "The send key queues, Steer interrupts",
            detail:
              "A prompt typed while the companion answers is lined up to run next, and Steer beside the field is the deliberate way to change the turn mid-sentence.",
          },
          {
            icon: "refresh",
            title: "A quiet run says nothing",
            detail:
              "Scheduled work that finds nothing archives its chat and records the run as quiet, so the shelf reads Nothing to report instead of counting an empty turn.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "shield",
            title: "A chat id is one token",
            detail:
              "The id that reaches the Hermes CLI is validated as a single token, so a crafted chat name cannot carry another command to the shell.",
          },
          {
            icon: "shield",
            title: "A key stays with its endpoint",
            detail:
              "A stored companion key only travels to the endpoint it was entered for, and a re-pointed endpoint does not inherit it.",
          },
          {
            icon: "wrench",
            title: "A column name is refused twice",
            detail:
              "A database refuses a column name it already carries, and an agent can add a choice to a select column through the same gate the option card uses.",
          },
          {
            icon: "check",
            title: "A hire counts its own captures",
            detail:
              "An agent's signals metric counts only its own area, and an approved pins proposal writes the locked board rather than a draft.",
          },
          {
            icon: "bug",
            title: "The states that cannot happen are refused",
            detail:
              "A Decision with an unknown status is unreadable rather than pending, ingest cannot answer a row twice, the MCP door refuses an unknown roster status, and a stopped gateway publishes why.",
          },
        ],
      },
    ],
  },
  "0.4.4": {
    version: "0.4.4",
    date: "2026-12-05T16:46:31.309Z",
    deck: "Review starts with the page out of context, the vault refuses active files by name, and Forge is rebuilt around one ember.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.4",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "notebook",
            title: "A review that starts unsent",
            detail:
              "The five cadence pages open with no page in context, and one tray holds the period's journal days, the cards and Send this page.",
          },
          {
            icon: "shield",
            title: "The vault reads the file's name",
            detail:
              "An attachment or database file cell that keeps a script or installer extension is refused at both writers, whatever type Windows declares.",
          },
          {
            icon: "palette",
            title: "Forge, rebuilt around one ember",
            detail:
              "Neutral warm-grey structure and a deeper surface ladder, with the ember spent on the primary, the icons and the selected row.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "wrench",
            title: "A restore keeps what it omits",
            detail:
              "A books restore can no longer empty a database it does not name, and a domain book opens through the row API's own path gate.",
          },
        ],
      },
      {
        kind: "fixed",
        title: "Fixed",
        items: [
          {
            icon: "check",
            title: "A brief you read before it goes",
            detail:
              "A task card hands the agent the same brief unsent, so you read it before the turn starts.",
          },
          {
            icon: "wrench",
            title: "A write names its writer",
            detail:
              "An agent's database write is attributed, and a synced row updates instead of duplicating itself.",
          },
          {
            icon: "shield",
            title: "Re-tags are judged by area",
            detail:
              "A note re-tag names the areas it enters, so a library note cannot be moved into an area the agent is not assigned.",
          },
        ],
      },
    ],
  },
  "0.4.0": {
    version: "0.4.0",
    date: "2026-11-30T10:18:59Z",
    deck: "The studio sheet reaches the rest of the shell, and the phone becomes a client of the same studio.",
    source: "curated",
    releaseUrl: "https://github.com/karmsheel/life-quest/releases/tag/v0.4.0",
    sections: [
      {
        kind: "new",
        title: "New",
        items: [
          {
            icon: "layout",
            title: "One studio, every page",
            detail:
              "Define, Plan, Act, the shelf and the Log now wear the same header and 2px panels as the rest of the studio.",
          },
          {
            icon: "layers",
            title: "Areas you can start",
            detail:
              "Settings → Areas gains a create button and a name popup, so a new area begins where you think of it.",
          },
          {
            icon: "gauge",
            title: "The Dashboard, opened up",
            detail:
              "Dismiss a recurring row, open a task's details, or jump to its area without leaving the board.",
          },
          {
            icon: "notebook",
            title: "The day's acts, by the heading",
            detail:
              "The Daily Journal stands Analyze note and the day's other acts beside the heading, one step under the page.",
          },
        ],
      },
      {
        kind: "improved",
        title: "Improved",
        items: [
          {
            icon: "smartphone",
            title: "The phone belongs to the studio",
            detail:
              "A client of the same sheet now — same data, same quiet, no second surface to learn.",
          },
          {
            icon: "rows",
            title: "One line of context",
            detail:
              "Context pills stay on one line, with runtime picks moved left, so the composer keeps its shape as the chat grows.",
          },
          {
            icon: "refresh",
            title: "A balanced update line",
            detail:
              "The rail's build number and its Update available caption sit evenly in the header.",
          },
        ],
      },
    ],
  },
};

export const WHATS_NEW_SEEN_KEY = "lifequest-whats-new-seen";
export const LAST_VERSION_KEY = "lifequest-last-version";

/** `v0.4.0` and `0.4.0` are the same version to this module. */
export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

/** Numeric component comparison, prereleases lower than the release they precede. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (text: string): { core: number[]; pre: string[] } | null => {
    const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      text.trim(),
    );
    if (!match) return null;
    return {
      core: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)],
      pre: match[4] ? match[4].split(".") : [],
    };
  };
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return null;
  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index]) {
      return left.core[index] > right.core[index] ? 1 : -1;
    }
  }
  if (!left.pre.length && !right.pre.length) return 0;
  if (!left.pre.length) return 1;
  if (!right.pre.length) return -1;
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index += 1) {
    const one = left.pre[index];
    const two = right.pre[index];
    if (one === undefined) return -1;
    if (two === undefined) return 1;
    const oneNumber = /^\d+$/.test(one);
    const twoNumber = /^\d+$/.test(two);
    if (oneNumber && twoNumber && Number(one) !== Number(two)) {
      return Number(one) > Number(two) ? 1 : -1;
    }
    if (oneNumber !== twoNumber) return oneNumber ? -1 : 1;
    if (one !== two) return one > two ? 1 : -1;
  }
  return 0;
}

/**
 * Whether the panel should open by itself after a launch.
 *
 * Only a launch that follows a *different, older* build is an update. A fresh
 * install has no previous version, a downgrade is not news, and a version the
 * panel has already been dismissed for is not shown again.
 */
export function shouldAutoShowWhatsNew(input: {
  previous: string | null;
  current: string;
  seen: string | null;
}): boolean {
  if (!input.previous) return false;
  const previous = normalizeVersion(input.previous);
  const current = normalizeVersion(input.current);
  if (!previous || previous === current) return false;
  if (input.seen && normalizeVersion(input.seen) === current) return false;
  const order = compareVersions(current, previous);
  return order === 1;
}

/** The curated entry for a version, if the app ships one. */
export function curatedRelease(version: string, releaseUrl?: string): WhatsNewRelease | null {
  const entry = CURATED[normalizeVersion(version)];
  if (!entry) return null;
  return releaseUrl ? { ...entry, releaseUrl } : entry;
}

// —— the feed's Markdown ——————————————————————————————————————————————————————

const NOISE_HEADING =
  /^(verifying your download|also in this build|built from|checksums?|assets?|download|installation|upgrade notes)\b/i;

const NOISE_PARAGRAPH =
  /^(install\s+`?lifequest|built from commit|the wiki that ships with this build|windows smartscreen|sha-?256\b)/i;

const SECTION_TITLES: Record<WhatsNewSectionKind, string> = {
  new: "New",
  improved: "Improved",
  fixed: "Fixed",
};

function sectionKindFor(heading: string): WhatsNewSectionKind | null {
  const text = heading.toLowerCase();
  if (/\b(new|added|additions|features?|highlights?|what'?s new)\b/.test(text)) {
    return "new";
  }
  if (/\b(improved|improvements?|changed|changes|updated|polish|refinements?)\b/.test(text)) {
    return "improved";
  }
  if (/\b(fixed|fixes|bug ?fixes?|repairs?)\b/.test(text)) {
    return "fixed";
  }
  return null;
}

/** Markdown inline marks out, plain words in. */
export function plainText(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function firstSentence(text: string): string {
  const clean = plainText(text);
  const match = /^(.+?[.!?])(?:\s|$)/.exec(clean);
  return (match ? match[1] : clean).trim();
}

function trimTo(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > limit * 0.6 ? space : limit).trimEnd()}…`;
}

/** The icon a parsed headline suggests, so the feed's items are not all the same mark. */
function iconForTitle(title: string): WhatsNewIcon | undefined {
  const rules: [RegExp, WhatsNewIcon][] = [
    [/\b(phone|mobile|pocket)\b/i, "smartphone"],
    [/\b(review|journal|note|notebook)\b/i, "notebook"],
    [/\b(theme|skin|palette|colour|color)\b/i, "palette"],
    [/\b(area|lens|domain|wing)\b/i, "layers"],
    [/\b(update|release|version)\b/i, "refresh"],
    [/\b(map|blueprint|plan)\b/i, "map"],
    [/\b(goal|target|metric)\b/i, "gauge"],
    [/\b(fix|bug)\b/i, "bug"],
  ];
  return rules.find(([pattern]) => pattern.test(title))?.[1];
}

type Block =
  | { type: "heading"; text: string }
  | { type: "bullet"; text: string }
  | { type: "paragraph"; text: string };

/** Split Markdown into the three block kinds this reader understands. */
function blocksOf(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let bullet: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join(" ").trim() });
      paragraph = [];
    }
  };
  const flushBullet = () => {
    if (bullet) {
      blocks.push({ type: "bullet", text: bullet.join(" ").trim() });
      bullet = null;
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushBullet();
      flushParagraph();
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      flushBullet();
      flushParagraph();
      blocks.push({ type: "heading", text: line.replace(/^#{1,4}\s+/, "").trim() });
      continue;
    }
    const bulletMatch = /^[-*+]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      flushBullet();
      flushParagraph();
      bullet = [bulletMatch[1]];
      continue;
    }
    // A wrapped bullet or paragraph continues the block it belongs to.
    if (bullet) bullet.push(line);
    else paragraph.push(line);
  }
  flushBullet();
  flushParagraph();
  return blocks;
}

export type ParsedReleaseNotes = Pick<WhatsNewRelease, "deck" | "sections" | "prose">;

/**
 * Turn a release body into one sections-and-items shape.
 *
 * It is deliberately forgiving: no exception, no throw on odd Markdown, and an
 * empty result rather than a half-written panel.
 */
export function parseReleaseNotes(markdown: string): ParsedReleaseNotes {
  const blocks = blocksOf(markdown ?? "");
  const sections: WhatsNewSection[] = [];
  const framing: string[] = [];
  const loose: string[] = [];
  let current: WhatsNewSection | null = null;
  let skip = false;

  for (const block of blocks) {
    if (block.type === "heading") {
      if (NOISE_HEADING.test(block.text)) {
        skip = true;
        current = null;
        continue;
      }
      skip = false;
      const kind = sectionKindFor(block.text);
      if (kind) {
        current = { kind, title: SECTION_TITLES[kind], items: [] };
        // Merge a repeated heading into the section it names.
        const existing = sections.find((section) => section.kind === kind);
        if (existing) current = existing;
        else sections.push(current);
      } else {
        // An unknown heading is not automatically a section, but a bullet under
        // it still needs a home; keep it as a "new" heading in its own words.
        const title = plainText(block.text);
        if (!title) {
          current = null;
          continue;
        }
        current = { kind: "new", title, items: [] };
        sections.push(current);
      }
      continue;
    }

    if (block.type === "paragraph") {
      if (skip) continue;
      if (NOISE_PARAGRAPH.test(plainText(block.text))) continue;
      // The title line the release notes often open with.
      if (!current && /^(what'?s new in\b|lifequest\s+\d)/i.test(plainText(block.text))) {
        continue;
      }
      if (current) {
        if (!current.items.length) framing.push(block.text);
      } else {
        loose.push(block.text);
      }
      continue;
    }

    if (skip) continue;
    if (!current) {
      current = { kind: "new", title: "Highlights", items: [] };
      sections.push(current);
    }
    const item = itemOf(block.text);
    if (item) current.items.push(item);
  }

  // A body with no headings and no bullets is prose. Its first sentence is the
  // deck; the rest is shown as written, minus install instructions.
  if (!sections.some((section) => section.items.length)) {
    const paragraphs = loose.length ? loose : framing;
    const clean = paragraphs.filter((text) => !NOISE_PARAGRAPH.test(plainText(text)));
    const deck = clean.length ? firstSentence(clean[0]) : undefined;
    const prose = clean
      .map((text, index) =>
        index === 0 ? plainText(text).slice(deck?.length ?? 0).trim() : plainText(text),
      )
      .filter((text) => text.length > 0);
    return {
      ...(deck ? { deck } : {}),
      sections: [],
      ...(prose.length ? { prose } : {}),
    };
  }

  // Keep only sections that actually produced an item.
  const withItems = sections
    .map((section) => ({ ...section, items: section.items.filter((item) => item.title) }))
    .filter((section) => section.items.length > 0);

  const deck = firstSentence(framing[0] ?? loose[0] ?? "");
  return {
    ...(deck ? { deck } : {}),
    sections: withItems,
  };
}

function itemOf(text: string): WhatsNewItem | null {
  const clean = text.trim();
  if (!clean) return null;

  // `- **Headline.** the rest` is the house style: the bold lead is the item.
  const bold =
    /^\*\*(.+?)\*\*[\s.,:;—-]*(.*)$/.exec(clean) ??
    /^__(.+?)__[\s.,:;—-]*(.*)$/.exec(clean);
  if (bold) {
    const title = trimTo(plainText(bold[1]), 180);
    if (!title) return null;
    return { title, icon: iconForTitle(title) };
  }

  const title = trimTo(firstSentence(clean), 180);
  if (!title) return null;
  return { title, icon: iconForTitle(title) };
}

/** The release a feed answer describes, parsed; null when there is nothing to read. */
export function releaseFromNotes(
  version: string,
  notes: string,
  meta: { title?: string | null; publishedAt?: string | null; releaseUrl?: string } = {},
): WhatsNewRelease | null {
  if (!notes || !notes.trim()) return null;
  const parsed = parseReleaseNotes(notes);
  if (!parsed.sections.length && !parsed.prose?.length) return null;
  return {
    version: normalizeVersion(version),
    ...(meta.publishedAt ? { date: meta.publishedAt } : {}),
    ...parsed,
    ...(meta.releaseUrl ? { releaseUrl: meta.releaseUrl } : {}),
    source: "notes",
  };
}

/**
 * The release to draw for a version: the feed's own body when there is one,
 * then the curated copy. An offer must describe the release it names, while the
 * post-update panel reads the curated copy directly.
 */
export function releaseForVersion(
  version: string,
  feed?: { notes?: string; publishedAt?: string | null; releaseUrl?: string; title?: string | null },
): WhatsNewRelease | null {
  return (
    releaseFromNotes(version, feed?.notes ?? "", feed ?? {}) ??
    curatedRelease(version, feed?.releaseUrl)
  );
}

/** Dates the operator reads, without a locale-side trip through a fixed format. */
export function formatReleaseDate(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}
