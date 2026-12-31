# Projects

A **Project** is a piece of work you are carrying: a fixed set of attributes plus one
markdown file that holds its context document. The Projects page is the register of every
project; each project's own page is where the work around it is gathered — its tasks, the
signals those tasks came from, the Decisions filed against it and its life-log lines.

Projects are built into the app. You do not create a database first; every vault already
has the schema, and a new project becomes a file the moment you create it.

## Where it lives

- Wing: **Act** (wing id `execute`, the fourth wing tab, between Plan and Review).
- Rail: first row of the Act wing, icon **FolderKanban**, label **Projects**.
- Header: the grey **Projects** page eyebrow above the **Projects** title.
- Routes: the register is `/projects`; one project is `/projects/:id`.
- Surface: both are full pages in the centre pane. Both the register and each project's
  own HQ wear the shared studio sheet — grey eyebrow, 1.5rem title, and 2px panels. The
  register keeps page measure while an individual project HQ uses board measure so its
  scoped Kanban board, Notebox pipeline, and Roadmap Gantt can read across. The chat dock
  stays beside them.

This page is part of the [Wiki home](./index.md).

## What it is for

Most work that matters is bigger than one task and longer than one day. A Project keeps
that unit in one place: status and dates tell you where it stands, progress lets you log
what moved, the context document holds the background, and the page collates the tasks and
Decisions that already point at it. A project can also record what kind of thing it is
(**Type**), who or where the idea came from (**Source** and **Source link**), and, when the
companion has written them, its repository addresses. The companion reads projects
directly, so it can answer "where are my projects?" and propose changes without guessing.

## How to use it

1. Open **Act** in the wing tabs, then choose **Projects** in the rail. The register
   lists every project visible in the current area lens, newest-updated first.
2. Choose **New project**. A modal opens over the register with the focus already in
   **Title**; every attribute is optional except the title.
3. Fill in as much as you know: **Title**, **Summary**, **Type**, **Source**,
   **Source link**, **Goal**, **Area**, **Status**, **Priority**, **Start date**,
   **Target date**, **Next action**, **State note**, and the **Context** document (a small
   markdown editor). **Type** offers suggestions in a datalist — Mobile App, Desktop/web,
   YouTube, Physical product, Service — but stays free text. The modal hint reads: "Every
   attribute is optional except the title. A project can start before it is filed under a
   goal."
4. Choose **Create project**. The modal closes and the file is written to the vault. While
   the write is in flight the button reads **Creating…** and the modal cannot be dismissed
   with Escape.
5. Choose a row to open the project's HQ (`/projects/:id`). The command header shows the
   **Project** eyebrow, the title, the status chip, a **Pin** button (pinning adds the
   project to **Pinned projects** in the navigation rail across every wing), the project's
   **Type**, a **From {source}** line, the **Source link**, the progress bar with linked
   task completion, and an inline-editable **Next action / Where it stands** strip. From
   the header bar:
   - **+ Add section** — add custom **Markdown note**, **Checklist** (with one-click
     promote to Kanban task), **Links & resources**, or **Milestones track** sections,
     placed in either **Knowledge** or **Action** and persisted in the project file.
   - **+ Log progress** — opens the inline progress logger (percent 0–100 + note) that
     appends to the project's timeline and updates the percent in the same write.
   - **Details** — opens the collapsible metadata drawer (**Title**, **Summary**, **Type**,
     **Source**, **Source link**, **Status**, **Priority**, **Goal**, **Area**, **Start
     date**, **Target date**) with **Save details**.
6. Below the header, three workspace rooms separate action from context:
   - **Action** — switch between **Pipeline** (raw **Project Notebox** captures tagged to
     this project on the left with inline capture and one-click **→ Task** promotion beside
     the live project-scoped Kanban board), **Full Board** (the full-width **Task Manager**
     Kanban locked to this project, with Triage Split, Horizon Ledger, drag-and-drop,
     auto-linked task creation, and **Send to agent**), and **Roadmap** (an interactive
     Gantt timeline plotting the project window, milestones, and dated tasks).
   - **Knowledge** — the project's **Context** markdown document (`LiveMarkdownEditor`),
     your user-added sections, editable **Repositories** (`repoUrls`), the project's
     **Signals & Notebox** archive, and tagged **Library assets** (when present).
   - **Agents** — the project's delegation control room: assigned **Manager / Triage
     agent**, **ADE Workshop Connector** (Cloudroom first, or the built-in Companion),
     workspace target, default machine / provider / model, the living **Playbook**
     corpus, ordered **Triage Routing Rules**, and **Workshop Runs** with **Sync** and
     **Accept & Done**. A badge on the tab counts active runs.
   - **History** — the newest-first **Progress timeline**, **Decisions** filed against this
     project (with a pending badge on the tab), and **Activity** life-log lines.
7. You can create and manage project tasks directly inside the project's **Action** board
   (every task created there automatically links to the project and its area), or link an
   existing task from the [Task Manager](./14-task-manager.md). On any Action card press
   **Delegate** to open the workshop modal: it shows the routing decision, lets you pick
   the connector, workspace, machine, provider and model, add an instruction for this run,
   and optionally tick **Save this routing choice as a Playbook rule** so the corpus learns.

With no projects yet, the register shows: "No projects yet. Use New project above — it
becomes a markdown file in the vault the moment you create it."

## The screen

| Part | What it does |
|---|---|
| **Projects** eyebrow, title and lead | The grey eyebrow, the 1.5rem **Projects** title, and the lead describing Active Briefs and the Portfolio Ledger. At the head's right edge: the count ("N projects") and **New project**. |
| **Active Briefs** strip | Up to three **Blocked** and **Active** projects surfaced above the register as focus cards, each showing its next action or blocker, top linked Act tasks (jumping straight to `/act?task=<id>`), progress bar and target countdown. |
| Status filter, search & grouping | Status segmented control (**All**, **Open**, **Active**, **Paused**, **Blocked**, **Done**, **Closed**), text search input, and **Status / Area / Flat** grouping control. |
| Scope line | "Life — every area" or `Scoped to <area>` — the lens, not a second filter. |
| **Register** portfolio ledger | Grouped rows showing title, status, priority, state note/summary, goal, area, linked task completion (`done / total`), target countdown chip, progress bar, and an inline **+ Log** control that logs progress without leaving the register. |
| Status chip / priority | Readable labels: **Open**, **Active**, **Paused**, **Blocked**, **Done**, **Closed**; **Low priority**, **Normal priority**, **High priority**. |
| Project command header | Back link **← Projects**, eyebrow **Project**, title, status chip, **Pin** toggle (pins the project to the rail), **+ Add section**, **+ Log progress**, **Details** drawer toggle, summary, meta line, and progress bar with task completion (`done/total`). |
| Standing & Next action strip | Compact two-column callout showing **Next action** and **Where it stands**, with inline **Edit** and **Save standing**. |
| **Action** room | **Pipeline** (Project Notebox intake with quick capture + one-click **→ Task** beside the project-scoped Kanban board), **Full Board** (scoped **TaskBoard** with Triage Split / Horizon Ledger and Send to agent), and **Roadmap** (interactive Gantt chart of project dates, milestones, and dated tasks). |
| **Knowledge** room | **Context** live markdown editor, user-added reorderable sections (**Markdown note**, **Checklist**, **Links & resources**, **Milestones track**), editable **Repositories**, **Signals & Notebox**, and tagged **Library assets**. |
| **Agents** room | **Manager Agent & ADE Workshop** config (Cloudroom connector status, manager/triage select, default connector, Cloudroom workspace, machine, provider, model), **Workshop Runs** (task, connector, external thread id, model, status chip, **Sync**, **Accept & Done**, worker report), and **Triage Playbook & Routing Rules** (ordered IF-match rules with connector/provider/model/machine/instruction, plus the **Playbook Corpus** live markdown editor). |
| **History** room | **Progress timeline**, **Decisions** (with pending count badge on the tab), and **Activity** life-log lines. |
| **Details** drawer | Collapsible metadata panel for title, summary, type, source, source link, status, priority, goal, area, start date, and target date, with **Save details**. |

The collated sections gather everything linked to the project:

- **Tasks** — live project-scoped Kanban board showing board tasks whose `links.projectId`
  is this project; creating a task there auto-links `projectId` and the project's area.
- **Signals & Notebox** — Notebox captures tagged directly to `signal.projectId` as well
  as captures reached through this project's tasks (`links.signalId`), with one-click
  promotion to a board task.
- **Decisions** — Decisions whose target is this project, newest first, each linking to the
  Decisions sheet. Empty text: "No Decisions have been filed for this project."
- **Activity** — life-log entries whose payload names this project. Empty text: "No
  life-log lines for this project yet."

The project page does not collate Daily Journal entries or standalone library documents.

## Rules and behaviour

### One markdown file per project

A project is a vault file at `projects/<id>.md`. The id is the filename and is not written
into the frontmatter. The frontmatter carries the fixed schema (title, summary,
projectType, source, sourceUrl, repoUrls, stateNote, goalId, domain, status, priority,
startDate, targetDate, progress, nextAction, pinned, sections, delegation, updates,
createdAt, updatedAt); the markdown body is the context document. The `repoUrls` list is a
YAML block sequence, one `- https://…` line per repository; `sections`, `delegation` and
`updates` are stored as one-line JSON arrays. Older project files without the newer fields
read with safe defaults (`pinned: false`, `sections: []`, an empty `delegation`), so
opening an old vault migrates nothing.

### Delegating work to an ADE workshop (the Playbook)

A project can also drive delegated work through an ADE workshop:

- **Assigned manager / triage agent** — any active connected agent (Hermes over MCP) or
  hired agent can be named the project's manager; it is shown in the command header and
  passed to the worker prompt. Left on **Auto triage (Playbook rules)**, routing is fully
  deterministic.
- **Triage routing rules** — an ordered list of `IF matches <keywords> → connector ·
  provider · model · machine — instruction` rules. Keywords are comma-separated and
  matched case-insensitively against the task's title and notes, first match wins; when
  nothing matches, the project's default connector / machine / provider / model is used.
- **Playbook corpus** — free markdown (`playbookMarkdown`) recording how you want agents
  to run this project. It is embedded in every delegated worker prompt, so the corpus
  grows as you instruct and override the manager.
- **Delegate** — on any project Kanban card in the **Action** room. The modal shows the
  triage decision, the connector, workspace, machine, provider and model (pre-filled from
  the rule or defaults and editable), an optional instruction for this run, and a **Save
  this routing choice as a Playbook rule** checkbox that prepends the chosen route as a new
  rule.
- **Cloudroom ADE connector (Connector #1)** — drives the installed `room-cli` binary (no
  shell interpolation; the multiline brief is written to a temporary prompt file):
  `thread spawn --project <id> --machine <local|cloud> [--provider …] [--model …]
  --prompt-file … --json`. The spawned thread id (e.g. `thr_…`) is recorded on the project
  as a run and the card moves to **In-progress** with a live badge.
- **Reports come back** — **Sync** reads the thread's status (`thread show --json`) and
  output (`thread output`) and stores the report on the run; the run chip flips to
  **Report ready**. **Accept & Done** marks the run **Done**, logs a summary entry to the
  project's progress timeline (with optional percent), and moves the task to **Done**.
- **Built-in Companion connector** — choosing Companion in the modal sends the task to the
  task-linked Companion chat through the existing **Send to agent** path instead of
  spawning a Cloudroom thread.
- **Pluggable seam** — connectors implement a four-method contract in the Electron main
  process (`electron/workshops/registry.ts`), so other ADEs can be registered without
  touching the project page. Runs are kept on the project file (newest first, capped at 50)
  and nothing secret is stored: the connector uses the machine's own `room-cli` session.

### Operator writes are direct; agent writes wait for approval

- Your create, edit, status change, progress log and context save write the file
  immediately. No Decision is filed.
- The companion's **create_project**, **update_project** and **close_project** tools file a
  pending Decision; the file changes only when you approve it in
  [Decisions](./23-decisions.md). A project Decision carries the new attributes, and the
  Decisions card and editor label the field keys **Type**, **Source**, **Source link**, and
  **Repositories**.
- The companion's reads are direct: **list_projects** (compact records, filterable by
  status, goal, area or project type) and **get_project** (the full record plus the
  collated tasks, signals, Decisions and recent project log lines). A project is not a
  document, so `get_document` is the wrong read for it.

### Values the app enforces

- A title is required and must be a single line. Free-text single-line fields are trimmed.
- **Type**, **Source**, and **Source link** are optional. Type and Source are free text,
  one line each; a blank field is stored as nothing rather than an empty string.
- **Source link** must be an absolute `http`/`https` URL — a relative path, another scheme,
  or prose is refused by name, and an empty value clears it.
- Status is one of `open`, `active`, `paused`, `blocked`, `done`, `closed`.
- Priority is `low`, `normal`, `high`, or none.
- Progress is a whole number from 0 to 100. Logging progress with a percent sets the bar;
  the timeline and the bar never disagree.
- Dates must be real `YYYY-MM-DD` days, not strings that merely parse as a date.
- A repository URL must be an absolute `http`/`https` URL. Each entry is checked the
  same way the source link is, and a **create_project** or **update_project** call with a
  bad entry is refused by name (`repoUrls[1] must be an absolute http or https URL`);
  nothing is filed or written. Sending `null` or `[]` replaces the whole list with none.
  The operator UI shows repositories in **Knowledge → Repositories** and lets you add or
  remove repository URLs directly.
- A goal or area is checked for liveness only when you set it. If the goal or area is
  later deleted or archived, the project keeps the id and the page shows it as "(missing)"
  or "(archived)" rather than clearing it.
- There is no delete action for a project. To retire one, set **Status** to **Closed**; the
  file stays in `projects/`.
- A project page has no page menu and no lock: there is no lock switch or three-dot
  `PageMenu` on this surface in 0.2.8, and the page's verbs are its section buttons.

### Filtering

The project list is area-scoped: the area lens is the data filter, so **Life** shows every
project and an area lens shows that area's projects. An unassigned project appears only on
**Life**, because an area lens shows exactly its own area. This is the filter law — the
switcher is the data filter for area-scoped lists. See
[`LAWS/DOMAIN-FILTER.md`](../../LAWS/DOMAIN-FILTER.md) and [Areas](./05-areas.md). Wing
tabs only switch the rail and never filter page data
([`LAWS/WINGS.md`](../../LAWS/WINGS.md)).

## Tips and edge cases

- The **New project** modal opens on the lens's area until you choose another **Area** in
  the form; choosing one stops it following the lens.
- If the list cannot be read, the error appears above the filter. A project id in the address
  that the vault cannot read shows the vault's error, with the **← Projects** link still
  available.
- "No goal" and "Unassigned" are real states, not errors. Only a stored id whose goal or
  area has disappeared is marked missing.
- A goal's status is shown in the goal picker: a finished goal reads `"<name> (done)"`.
- The project page's tasks link to `/act?task=<task-id>`; closing the expanded card does not
  clear the query, so a reload lands on the same card.
- The project's context body is what the companion receives from **get_project**; keep the
  background you want an agent to reason from there rather than in a summary field.
- Repository URLs can be added or removed directly under **Knowledge → Repositories**, or
  proposed by the companion via **create_project** / **update_project**.

## Related

- [Task Manager](./14-task-manager.md) — the task board whose cards can point at a project.
- [Notebox](./15-quick-notes.md) — the captures that reach a project through its tasks.
- [Goals](./10-goals.md) — the goal a project can be filed under.
- [Areas](./05-areas.md) — the area lens that filters the register.
- [Decisions](./23-decisions.md) — where the companion's project proposals wait.
