# Task Manager

**Task Manager** is the task board: six columns from finished work on the left to the
unscheduled backlog on the right, a card per task, and a card editor for everything a task
points at. It is where work is chosen and moved; [Daily Schedule](./13-daily-schedule.md) is
where the day's tasks are actually put on a clock. The page was called Act before 0.2.8; its
route and links are unchanged.

Below the board sits **Recurring tasks**: the standing list of things that come round on a
cadence — a weekly clean, a bill, a birthday. A task is board work; a recurring task is a
schedule, and it is the schedule the Dashboard reads when it says what is due.

## Where it lives

- Wing: **Act** (the wing id is still `execute`).
- Rail: third row of the Act wing, icon **Zap**, label **Task Manager**.
- Header: the grey **Task Manager** page eyebrow above the page title, which is the active
  area's name, or **Life** on the whole-vault view, and the line *Six horizons. Drag a task to move it, or open its menu to edit it.*
- Route: `/act`. A task link from elsewhere arrives as `/act?task=<task-id>`, and the
  Dashboard's **Manage recurring →** arrives as `/act?manage=recurring`, which opens the page
  on its **Recurring tasks** section.
- Surface: a full sheet offering two switchable views — **Triage Split** (default: three active columns **In-progress**, **Today**, and **This week** beside a tabbed **Supply Rail** holding **Backlog**, **30d**, **Done**, and **Recurring**, with a **Sort** toggle on **Backlog** / **30d** for Manual, Priority, Due, and Mindshare, plus a read-only **Due recurring today** footer) and **Horizon Ledger** (collapsible vertical horizon lists beside a persistent **Selected Task** inspector) — plus Area, Project, Priority, and Origin filters, **Recurring tasks**, **Run an agent**, and **Recent activity** below.

This page is part of the [Wiki home](./index.md).

## What it is for

A task is small enough to move and concrete enough to finish. The board gives every task one
place, and the columns are horizons rather than folders: **Today** is what you are doing,
**This week** is what must land soon, **Next 30 days** is the rolling horizon, and
**Backlog** is everything not yet scheduled. A card can also name the goal, project, date,
week item or capture it belongs to, so the board stays a view of the whole plan without
becoming a filing system.

Two facts are drawn on the cards themselves: a card the companion created wears a bot glyph
and says **Added by agent**, and every card ends in **Send to agent**, which hands that one
card to a fresh companion chat under a confirmation.

## How to use it

1. Open **Act**, then **Task Manager**. The title is the current area's name, or **Life** on
   the whole-vault view.
2. Add a task with the field at the top of the board (placeholder **Add a task…**) and
   choose **Add task**. New tasks from that field go to **Backlog**, and the board scrolls
   to show the new card.
3. Or add a task in a specific column: choose **Add a task** at the bottom of that column,
   type in the field (placeholder **Add to Today…**, **Add to Backlog…**, and so on), and
   choose **Add**. The composer closes on a press outside it or on Escape; **Cancel** also
   closes it, and **Add** keeps it open for the next card in that column.
4. Move a card by dragging it. The drag ghost shows its title and the column it will land
   in; drop it above a card to insert before that card, or on an empty column (which shows
   **Drop here**).
5. Move a card with the keyboard: open the card's three-dot actions menu, choose **Edit
   details**, and change its **Column** select. The board's own hint says the same: "Drag a
   card to move it between columns. Open a card's menu and choose Edit details to change its
   column with the keyboard."
6. Open a card by choosing its title. The editor lets you change:
   - **Notes** — saved when the field loses focus.
   - **Column** — the same six columns the board draws.
   - **Priority** — **Low**, **Normal** (default, silent on the card), or **High** (also available from the card's three-dot menu for one-click changes).
   - **Goal**, **Project**, **Area**, **Due date**, and **Week item** (Year, Monday, Item) — what the card
     points at. **Area** offers the live life areas; **No area** clears the link. **Due date** drives derived urgency cues (**Overdue**, **Due today**, **Due in Nd**) on open cards.
   - **Mentions** — read-only list of journal, chat, Notebox, and review references recorded by the companion, when present.
7. Use the card's three-dot actions menu for **Edit details** / **Hide details** and
   **Delete**. Deleting is immediate; there is no confirmation dialog on the card menu.
8. A task is completed by moving it to **Done** — by drag, by the editor's **Column**
   select, or by a task tool from the companion. There is no done checkbox on a card.
9. Send one card to an agent: choose **Send to agent** on the card. A confirmation asks
   first — it says a new session starts, the card's context is handed over, and the task
   stays on the board until the agent moves it. Cancel starts nothing; **Send to agent**
   creates a chat named "Task · <title>", opens the dock on it, and sends the kickoff as its
   first message. A failed send prints an error on the board and writes nothing.
10. **Run an agent** below the board dispatches an active agent against the current area's
    doctrine. Choose the **Agent**, optionally fill in **Task (optional)**, and choose
    **Run** `<agent name>`. The reply appears under the section; while it runs the button
    reads **Running…**.
11. **Recent activity** shows the last five life-log entries for the current lens, then
    **View full log →**.

With no tasks at all, the board still draws its six columns, each showing **No tasks**, and
the board count reads `0`.

## Recurring tasks

A recurring task is a **standing record**, not a card: a title, a cadence (how it comes
round), the next due date, and optionally the page it opens and a note. Nothing about it sits
in the six columns, and finishing an occurrence does not create a **Done** card — the record
itself moves on to its next date. What it carries when it falls due is a row on the
Dashboard's **Today & this week** card; see [Dashboard](./06-dashboard.md).

### Add a recurring task

1. Scroll past the board to **Recurring tasks** and choose **Add recurring task**. The
   inline form opens.
2. Give it a **Title** and a **Repeats** cadence: **Daily**, **Weekly**, **Monthly** or
   **Yearly**. The cadence's own field appears with it — **Weekday** (Monday to Sunday) for
   Weekly, a **day of the month** for Monthly, a **month** and a **day** for Yearly. Daily
   asks for no field.
3. Check **First due**, the first occurrence's date. It is filled in from the cadence — the
   first matching date from today — and you can set your own. When you are editing an
   existing task the same field is labelled **Next due**.
4. Optionally fill **Page it opens (optional)** with the route the row should open, for
   example `/review/weekly`, and **Notes (optional)**.
5. Choose **Save recurring task**. The new row appears in the list; **Cancel** closes the
   form and writes nothing. A refused save prints its reason beside the form.

### Pause, resume, edit and delete

- **Pause** stops a recurring task falling due. It stays in the list with a **Paused** badge
  and its next due date, and it no longer shows on the Dashboard. **Resume** puts it back on
  its cadence at the same next due date.
- **Edit** reopens the form on that task. Changing **Repeats** re-anchors the next due date
  to the new rule unless you set the date yourself in the same save.
- **Delete** asks first in the app's own confirmation — **Delete recurring task?**, naming
  the task, with **Delete** to confirm. Only the confirmation deletes it; cancel leaves it
  untouched.

### Read the list

Each row shows the title, its cadence line — **Every day**, **Every Monday**, **Every month
on the 12th**, **Every year on 5 Nov** — **Next due <date>**, a **Paused** badge when paused
and **Overdue** or **Due today** when it is due, **Last done <date>** once an occurrence has
been completed, and the **Notes** when it has any. The section's count is every record in the
list, paused or not. With none yet it says **No recurring tasks yet.**

The five reviews are **not** in this list: they are built-in recurring items, and a review
appears as a row on the Dashboard when its window opens. You do not add, pause or delete them
here; the review's own page is where it is completed. See [Reviews](./18-reviews.md).

### Finish an occurrence

Ticking a row on the Dashboard's **Recurring** block completes that occurrence: the app
records the due date and the local day you ticked it (the list then shows **Last done**), and
advances the next due date to the next occurrence. A task that was overdue jumps to the first
occurrence **after today**, so one tick catches you up instead of scheduling a chain of past
dates. The row leaves the Dashboard card, and in the manager the same task carries its new
**Next due**.

The recurring laws are short and enforced by the engine: recurrence is a standing record and
not a board card, a due row is derived, a completion records the occurrence and advances the
date, a paused item does not surface, a review row comes from the review index and cannot be
ticked on the card, and a page link is an internal route. They are restated in
[`LAWS/RECURRING.md`](../../LAWS/RECURRING.md).

## The screen

| Part | What it does |
|---|---|
| **Task Manager** eyebrow, title and lead | The grey eyebrow, the 1.5rem title — the active area's name or **Life** — and the lead "Six horizons, from finished work out to the backlog. Add a task on the board, or hand a card to an agent." |
| **Tasks** heading | The board's name and a count of every task on it. |
| Board quick add | **Add a task…** and **Add task**; new cards land in **Backlog**. |
| Column add | **Add a task** at the foot of each column, opening a composer for that column. |
| Task card | Title, a drag grip, an explicit **High** or **Low** priority mark when set, the **Added by agent** glyph when the companion created it, a three-dot actions menu, and metadata chips for the due date (or softly surfaced Goal/Project deadline within 7 days), recent mindshare (`2×`+ in 30 days), linked goal, project (marking a high-priority project softly when the task itself is normal), area, and week item. |
| Card editor | **Notes**, **Column**, **Priority**, **Goal**, **Project**, **Area**, **Due date**, **Week item** (Year / Monday / Item), and **Mentions** (when recorded). |
| Card menu | **Edit details** / **Hide details**, quick **Priority** selector (**Low** / **Normal** / **High**), and **Delete**. |
| **Send to agent** | A raised key under the card's reading content; disabled while a send is in flight. |
| **Recurring tasks** | The standing list below the board: a count, **Add recurring task**, and one row per recurring task; **No recurring tasks yet.** when there are none. |
| Recurring task row | Title, the cadence line (**Every day** / **Every Monday** / **Every month on the 12th** / **Every year on 5 Nov**), **Next due <date>**, a **Paused** / **Overdue** / **Due today** badge, **Last done <date>** once an occurrence is done, and **Edit** / **Pause** (**Resume**) / **Delete**. |
| Recurring task editor | **Title**, **Repeats** (Daily / Weekly / Monthly / Yearly) with the cadence's **Weekday**, **day of the month**, or **month** and **day**, **First due** (**Next due** when editing), **Page it opens (optional)**, **Notes (optional)**, **Save recurring task** and **Cancel**. |
| **Run an agent** panel | A 2px panel with the **Manage agents** link, **Agent** select, **Task (optional)** prompt, **Run** `<agent name>` / **Running…**, and a reply block per run marked done or failed. |
| **Recent activity** panel | A 2px panel with the last five life-log entries for the current lens, then **View full log →**. |

Card metadata is drawn as chips: a goal chip shows the goal's name, a project chip the
project's title, an area chip the live area's name, a date chip a short date such as
"Oct 22", and a week chip the linked week item's own text. A chip whose target has
disappeared is marked **Missing goal**, **Missing project**, the slug with
**(missing)** for an area, or **Week item**, with a warning tooltip — the task still
holds the id.
A card's title renders at the column heading's own size, so the board reads as one surface
rather than a page of blocks. The board, its columns and its cards all wear 2px corners,
matching the panels around them.

## Rules and behaviour

### The board's columns are the task's status

The six columns are the task's only status field: `done`, `in-progress`, `today`,
`this-week`, `next-30-days`, `backlog`. The board draws them in that order: **Done**,
**In-progress**, **Today**, **This week**, **Next 30 days**, **Backlog**. The order of cards
inside a column is persisted as their order in the task list, not as a separate sort field,
so a drop above a card is a real write and a no-op drop is not a write at all.

### What a task carries, and who added it

A task is `{ id, title, notes, column, links }`, plus optional `origin`, `priority`
(`low` | `normal` | `high`, matching projects; omitted reads as `normal`), and `mentions`
(chronological `{ date, source, note? }` entries recorded when the task recurs in your
Daily Journal, chat, Notebox, or reviews, deduplicated per `(date, source)` and capped at
the latest 20). The links are optional and single-valued: `goalId`, `projectId`, `date`
(the card's **Due date**), a `weekItem` of year + Monday + item id, and `signalId` (the
Notebox capture a task was made from). A task's optional `domainSlug` is the **area** chip
on the card: a card with no area belongs to the board itself, so the board is vault-global,
and the lens names the page title and filters the recent-activity strip, not the columns.

Three signals stay cleanly separated on every card:

- **Priority (operator-owned):** `normal` paints nothing so the board stays quiet; `high`
  adds a subtle leading accent line and 3-bar glyph; `low` softens the card title. When a
  `normal` task is linked to a `high`-priority project, the card softly surfaces that
  project weight without overwriting the task's own priority.
- **Urgency (calendar-derived):** computed from `links.date` on open tasks (**Overdue**,
  **Due today**, **Due in Nd** for 1–3 days; later dates stay a quiet short date; **Done**
  cards show no urgency). When a task has no due date of its own, an approaching linked
  open Goal `deadline` or Project `targetDate` within 7 days surfaces as a muted dashed chip.
- **Mindshare (agent-logged):** counts `mentions` in the rolling last 30 days. Quiet at
  0–1 mentions; at `2×` or more shows a neutral count chip whose tooltip lists the exact
  dates and sources, and never silently alters your manual priority. Active columns
  (**In-progress**, **Today**, **This week**) keep manual drag order, while **Backlog** and
  **30d** offer a **Sort** toggle (**Manual**, **Priority**, **Due**, **Mindshare**).

`origin` is written once, when the task is created, from the actor that created it. A card
the companion made reads `agent` and keeps the **Added by agent** glyph after it is renamed
or dragged; a card the operator made reads `operator`. Map files written before provenance
existed, and hand-edited ones, read as operator. This is the wings law: wing tabs switch the
rail and never filter page data — [`LAWS/WINGS.md`](../../LAWS/WINGS.md).

### Who writes what

- Your board actions go through the same map command bus as Blueprints and Daily
  Schedule: create, update, move and delete apply immediately and write the map store.
- Tasks live in `.lifequest/map.json` in the map store's `tasks` list — there is no
  per-task file.
- The companion's task tools — **create_task**, **update_task**, **record_task_mention**,
  **move_task**, **delete_task** — also apply immediately rather than waiting in
  [Decisions](./23-decisions.md). A companion that marks a task done by moving it to
  **Done**, records a journal/chat mention on an existing task, or adds a card is visible
  on the board on the next vault refresh. A card the companion creates this way wears the
  **Added by agent** glyph.
- That is different from Blueprints' day-template tools (day types, the default week and
  weekly items), which are Decision-gated and wait for approval.

### Send to agent

Sending starts work outside the board, so the card's **Send to agent** key asks first in the
app's own confirmation. The question names the three facts: a new session starts, this
card's context is handed to the agent, and the task stays on the board until the agent moves
it to **Done**. Only **Send to agent** in the question does anything.

A confirmed send creates a chat titled `Task · <title>`, links that chat to the task
(`links.chatIds`), moves the card to **In-progress**, opens the dock on that chat, and
sends a kickoff as its first message carrying the task's id, title, notes, column, area, and
its goal, project and week-item names. When the card is filed under a project, the brief also
carries that project's own paragraph: its status and priority, its summary, where it stands,
its next action and its target date — the work is a step in the project, and the agent is told
what the step is for. The agent is told to call `move_task` with `done` only on
genuine completion, and otherwise to leave the card and say what blocked it. A failed send
prints on the board and writes no map command; the card does not move by itself.

Once a task has one or more active linked chats (from **Send to agent**, from accepting an
inline task proposal in chat, or from telling the companion to start/record a task), the card
shows a **Resume chat** pill (with a `+N` count when more than one active chat is linked)
that jumps straight back to the latest linked conversation in the dock. Expanding the card
lists all linked chats in its detail editor. Archiving the last active chat linked to a task
moves the task to **Done**; deleting an abandoned chat removes its link without marking the
task **Done**.

The Dashboard's **Today & this week** card hands a task over through the same brief, links
the chat, moves the task to **In-progress**, and surfaces active **In-progress** tasks in a
quiet band above **Today** and **This week** so linked work stays one click away from Home —
see [Dashboard](./06-dashboard.md#hand-a-task-to-the-agent).

### Run an agent

The **Run an agent** section is the older, prompt-driven dispatch: it sends a task prompt to
the chosen agent together with the active area's doctrine. **Run** is disabled until the
current scope has a non-empty Strategy (How) document; the hint under the button reads: "Add
a Strategy (How) in Blueprints to enable dispatch." With no active agents, the section offers
**Manage agents** and a link to **Go to Agents →**.

### Where tasks appear outside this page

- **Daily Schedule** shows every unplaced task in the **Today** column in its **Leftover**
  list, prefixed **Task ·** and the task's title, and placing one creates a live block.
  Completing it there sets the task to **Done**. See [Daily Schedule](./13-daily-schedule.md).
- A task made from a Notebox capture is created in **Backlog** with its `signalId` set;
  the capture then reads **Open task** and links back to `/act?task=<id>`. See
  [Notebox](./15-quick-notes.md).
- Projects collate the tasks that point at them on the project page. See
  [Projects](./12-projects.md).
- The [Life Map](./11-life-map.md) does not draw task cards in this release. Dates on a task
  are its own `links.date`; the calendar's events are separate records.
- The Dashboard's **Today & this week** card lists only the recurring tasks that are
  overdue or due today, each with a tick that completes that occurrence. A task due on
  a later day, even later this same week, is not drawn until its own day. See
  [Dashboard](./06-dashboard.md).

### Recurring tasks are a schedule, not cards

A recurring task is its own record, beside the tasks in the map store. It never enters the
six columns as a card, it is never completed by a move, and finishing an occurrence writes
no **Done** card — the record's next due date is what moves. A due row is computed each read
from that date and the local day, so opening the app creates nothing and there is no file or
card per occurrence.

The list is vault-wide: like the board, the recurring list has no area field, so the lens
names the page and filters recent activity but never narrows it.

The five reviews are built-in recurring items, not records in this list: their rows are
derived from the review index and appear on the Dashboard when a window opens. They cannot
be added, paused or deleted here.

The companion's recurring-task tools — **create_recurring_task**,
**update_recurring_task**, **delete_recurring_task** and **complete_recurring_task** — apply
immediately like the task tools rather than waiting in [Decisions](./23-decisions.md). They
are the companion's only way to change a recurring task; nothing else an agent does edits
one.

## Tips and edge cases

- The quick add at the top always creates in **Backlog**. If you want the card in **Today**,
  add it from that column's own **Add a task** instead of dragging it afterwards.
- The column composer is a popup: a press anywhere outside it, or Escape, closes it. **Add**
  deliberately keeps it open so several cards can be entered into one column in a row.
- A task with no goal, project, date, week item or signal shows no metadata chips at all;
  the card is its title and notes.
- **Notes** save on blur, not on every keystroke. Click out of the box before closing the
  card if you want the write to land immediately — closing the card does not discard what
  you typed, because the blur happens first.
- The **Added by agent** glyph is provenance, not a live status: it does not clear when you
  rename, recategorise or move the card, and it never appears on cards that existed before
  0.2.3.
- The week-item picker only offers weeks that exist in the current map years. A stored link
  whose year or week has gone is kept and shown as missing rather than silently cleared.
- Opening `/act?task=<id>` for a task that no longer exists opens the board; there is no
  error alert for a stale link. `/act?manage=recurring` needs no task: it simply puts the
  **Recurring tasks** section in view.
- A recurring task is not a task: it is never on the board, it is not counted in **Tasks**,
  and completing an occurrence writes no **Done** card.
- Ticking an overdue recurring row does not walk through the dates you missed: the next due
  date becomes the first occurrence after today.
- **Paused** still counts in the section's count and keeps its next due date; it is only kept
  off the Dashboard's due rows.
- Changing **Repeats** re-anchors **Next due** to the new rule unless you set the date in the
  same save.
- A **Page it opens** value must be an internal route starting `/`; an external address is
  refused with the reason beside the form.
- Deleting a recurring task removes the record and its completion history only — not the page
  it links to, not a task, and not a review.
- The five reviews never appear in the list. The Dashboard's row for a review is already
  built in when its window opens, so there is nothing to add here for one.
- **Send to agent** is disabled while any send is in flight, so two cards cannot start two
  chats from one press.
- **Run an agent** is disabled until the current scope has a non-empty Strategy (How)
  document. The reply shown in the run block is the agent's words; what it *wrote* is in the
  vault and the log.
- The task board was renamed **Task Manager** in 0.2.8, but the route still matches `/act`
  and a task link still arrives as `/act?task=<task-id>`.

## Related

- [Daily Schedule](./13-daily-schedule.md) — the day's clock, fed by the **Today** column.
- [Notebox](./15-quick-notes.md) — captures that become backlog tasks.
- [Projects](./12-projects.md) — the project a task can point at.
- [Goals](./10-goals.md) — the goal a task can point at.
- [Dashboard](./06-dashboard.md) — where a due recurring task shows.
- [Reviews](./18-reviews.md) — the cadences that appear as built-in recurring rows.
- [Agents](./25-agents.md) — hiring the agents **Run an agent** dispatches.
