# Goals

A Goal is a vault-wide outcome you are trying to reach: a name, optional notes,
an optional area, an optional deadline, and one way of measuring success —
either a number (a metric with a target and a current value) or a written
definition of done. Goals are not tied to a year and not tied to a page's
calendar. They are the "what" that tasks, projects, and Life Map events can
point at.

You manage goals on the **Goals** page. The same records appear on the
**Dashboard** (`/home`) as a **Goals** card and, when a date is close, in the
**Deadline pressure** card beside the Life Map events due that week.

## Where it lives

- Plan wing, rail label **Goals**, icon Goal, route `/goals`. Page, not a sheet,
  with the **Goals** eyebrow above its title.
- Plan wing's default page: opening Plan lands here unless the wing remembers
  another Plan page.
- The records live in `.lifequest/goals.json`; they are not markdown files and
  not part of the Life Map's year records.
- The **area lens** in the window title bar chooses which goals the page lists:
  **Life** shows every goal, and an area lens narrows the list to that area.

Return to [Wiki home](./index.md).

## What it is for

Goals keep outcomes separate from activities. A task is something you do; a goal
is something that becomes true. A goal can be measured with a number — pages
written, kilometres run, sessions booked — or defined in words for outcomes that
are not numeric. The page lists open goals, lets you update the current value or
close one, and keeps the history of done goals in its **Done** filter.

Goals connect to the rest of the app in three ways: an event on the [Life
Map](./11-life-map.md) can link to a goal; a task or project can link to a goal;
and the Dashboard surfaces open goals and upcoming deadlines. Unlike doctrine, a
goal has no lock and no body document.

## How to use it

1. Open **Goals** from the Plan rail. The page is read-first: it shows the goal
   list at full measure with **Open · N**, **Done · N**, and **All · N** filters
   (**Open** is the default) and no permanent side form.
2. Click **+ New goal** in the header to open the right-hand inspector: enter a
   **Name** (required), optional **Area** and **Deadline**, choose **Metric**
   (`km, pages, sessions`, **Current**, and **Target**) or **Definition of
   done**, add optional **Notes**, and click **Add**.
3. Click any goal card to edit it in the right-hand inspector. A **Status**
   field appears (**Open** or **Done**), and the actions become **Save**,
   **Cancel**, and **Delete**. Press **Escape** or click `×` to close the
   inspector.
4. For fast updates directly from the list:
   - On a numeric goal, click **+1** to increment its current value without
     opening the editor.
   - On a definition-of-done goal, click its check button to toggle **Open** ↔
     **Done** directly.
5. To delete a goal, click the row, click **Delete**, and confirm **Delete
   goal**. The record leaves the vault and nothing restores it.
6. To start or resume a planning session around the current period, click
   **Plan period** in the header, choose **Weekly**, **Monthly**, **Quarterly**,
   or **Yearly** in the popover, and click **Plan this period**. The plan opens
   as a companion session in the chat pane scoped to the active area lens.

Area lens behaviour: on the **Life** lens the list shows every goal, including
unassigned ones. With an area lens, only that area's goals are listed, and
unassigned goals are hidden. A new goal's **Area** defaults to the active lens,
or **Unassigned** on the Life lens.

Empty states: **No goals yet.** on the Life lens, **No goals in {area}.** with
an area lens, **No open goals.** or **No done goals.** when the filter is empty
but the lens has goals.

## The screen

| Part | What it does |
|---|---|
| **Goals** eyebrow, title, and lead | `Vault-wide outcomes with deadlines, metrics, or definitions of done.` |
| **Plan period** popover | Opens the **Weekly** / **Monthly** / **Quarterly** / **Yearly** cadence selector and **Plan this period** action |
| **+ New goal** | Opens the right-hand inspector in create mode |
| **Open · N** / **Done · N** / **All · N** | Status filter with live counts; **Open** is the default |
| Goal card | Name, area chip, deadline badge (amber within 7 days, red when overdue on an open goal), numeric progress bar with **+1** quick update or DoD check toggle, truncated notes, and linked events count (when > 0) |
| On-demand inspector | Opens on the right only when creating, clicking a row, or opening `/goals?goal=<id>`: **Name**, **Area** + **Deadline**, measure switch, measure fields, **Notes**, **Status** (while editing), and **Add** / **Save** / **Cancel** / **Delete** |
| Error line | The vault's reason when a write is refused |

The page head, the goal list and the composer wear the shared studio chrome: a
full-width sheet, grey eyebrow, 1.5rem title, short lead and 2px panels.

The form's measure switch is a segmented control labelled **Metric** and
**Definition of done**. The numeric fields accept blanks; a metric and a target
must be given together.

**Composer fields.**

| Field | Required | Notes |
|---|---|---|
| **Name** | Yes | The only field the vault will not accept empty |
| **Notes** | No | Free text; the row shows a truncated line |
| **Area** | No | **Unassigned** plus every unlocked area; the base **Life** area is never offered because a Life record reads as unassigned. Defaults to the active lens |
| **Deadline** | No | A date picker; stored as `YYYY-MM-DD` |
| **Metric** | With **Target** | The unit: `km, pages, sessions`, or your own |
| **Current** | No | Defaults to `0` when a metric exists |
| **Target** | With **Metric** | The number the metric is counting toward |
| **Definition of done** | No | The written alternative to a metric |
| **Status** | Only while editing | **Open** or **Done**; new goals are always open |

**Where a goal shows up.**

| Surface | How the goal appears |
|---|---|
| This page | The full record, with the status filter |
| Dashboard **Goals** card | A count of open goals in the lens; each goal names the area it is filed under (or **No area**), with its current value, pace and a progress bar for a metric goal |
| Dashboard **Deadline pressure** card | Open goals due in the next seven days (or already overdue), each with its date and area, in the same soonest-first list as the Life Map events due in that week |
| Life Map event editor | The event's optional **Goal** picker; open goals are listed |
| Task Manager and Projects | Their own optional goal links, in their own pages |

## Rules and behaviour

**The record.** A goal is a JSON record with `id`, `name`, `notes`, `status`
(`open` or `done`), `domainSlug` (or `null` for unassigned; the field name is
legacy and the app calls it the area), `deadline` (or `null`), `metric`,
`target`, `current`, and `definitionOfDone`. New goals are always `open`;
**Status** only appears while editing. The whole store is written atomically to
`.lifequest/goals.json` as `{ "goals": [ … ] }`.

**Validation.** The vault refuses a goal with no name, an area that is not
unlocked, a deadline that is not `YYYY-MM-DD`, a non-numeric target or current
value, or a metric without a target (or the other way round). The reasons appear
in the form's error line rather than as a modal.

**Progress is what you write, not a formula.** The **Current** field is the
progress: the row shows `current/target metric`, and the Dashboard adds a pace
line calculated from the deadline. Nothing counts completed tasks into a goal
automatically; if you want the current value to move, update it. A goal with no
metric or target stays Open until you mark it Done.

**Pace and deadlines.** For a numeric goal with a deadline, the Dashboard
computes the pace from today's date and the deadline in UTC calendar days:
remaining units are `target − current` (never below zero), and the label ends in
one of `N days left · R metric remaining`, `1 day left · R metric remaining`, or
`X days overdue · R metric remaining`. A deadline is a date, not a time; it is
not drawn on the Life Map by itself.

**Definition of done.** A written definition is stored as text and shown on the
row. It has no auto-check: closing the goal is your act, either from the
**Status** field here or from the Dashboard card's checkbox for that goal.

**Deleting.** Deleting asks first, in the app's own dialog: `The goal leaves the
vault, and so does everything it measures.` with the confirm button **Delete
goal**. The goal disappears from `goals.json`; events that linked to it keep
their stored `goalId`, and the event editor shows that goal as `(missing)`.

**The area lens filters goals, not the calendar.** Goals are an area-scoped
list, so the lens filters this page and the Dashboard cards. The Life Map's
event editor is the exception: its **Goal** picker lists every open goal,
whatever the lens. The filter law is
[LAWS/DOMAIN-FILTER.md](../../LAWS/DOMAIN-FILTER.md). Wings do not filter data
([LAWS/WINGS.md](../../LAWS/WINGS.md)); being in Plan does not mean the list
ignores the lens.

**History.** Create, update, and delete append `goal.created`, `goal.updated`,
and `goal.deleted` to the Life log, with the goal's area when it has one. They
appear on the [Log](./26-log.md).

## Goals on the Dashboard

The Dashboard is a pin board per lens. Every board starts with the built-in
cards pinned, and the goal-related ones are:

**The Goals card.** It is headed **Goals** with a count of open goals in the
current lens. Each open goal is a row that names the area it is filed under — an
area's name, or **No area** for an unassigned goal:

- A numeric goal shows an input bound to its **Current** value. Changing it and
  leaving the field, or pressing Enter, writes the new current value; `/ target
  metric` and the pace line sit beside it, under a progress bar.
- A goal with a definition of done shows that text with a checkbox. Checking it
  sets the goal **Done** and the goal leaves the open list. The card does not
  reopen a done goal; do that with **Status** on the Goals page.
- Otherwise the row says **Open**.
- Empty state: `No open goals in this lens.` The card ends with **Open Goals
  →**, which opens this page.

**The Deadline pressure card.** It is a separate card, and it is the board's one
forward reading: what falls due from today through the next seven days. Two
record kinds share the list — an open goal in the lens whose deadline is inside
that window (goals already overdue included, because a missed date is pressure
too), and every Life Map event from today forward. Rows are sorted soonest
first; a goal and an event on the same day list the goal first. Each row reads
the date (`15 Dec`), the goal or event title, and the area it is filed under, or
**No area**. A goal's deadline is a date, not an event: the row appears because
of the deadline, not because anything was added to the Life Map.

When nothing is due the card draws nothing at all — no empty list, no heading.
**Dismiss**'s tooltip is `Dismiss until tomorrow` and dismissing hides the whole
card, goals and events alike, for the rest of the local day. The card is
read-only: it never writes a goal, a map event or the board.

**The board's lock is in its page menu.** Because both goal cards are cards,
they can be moved, resized, removed, and added back from the Dashboard's pin
board. The board's **Lock** is the first item of its three-dot **Dashboard
actions** menu; that lock governs the board's own arrangement and the
companion's edits there, not the goal records themselves. Removing a card does
not delete any goal, and the Goals page itself has no lock — there is no page
lock on a goal record.

## Companion proposals

The companion can read goals with `list_goals`, but its writes do not land
directly. An agent's create, update, or delete of a goal is filed as a pending
Decision with the target kind **Goal**; the pending card's headline is the
proposed goal name. **Approve** runs the goal command against `goals.json`;
**Reject** leaves the file untouched. A proposal naming an area that is locked
is refused where it is filed. This applies to goal records exactly as it does to
doctrine: see [Decisions](./23-decisions.md). Operator edits on this page are
written directly.

## Tips and edge cases

- **A goal has no year.** It is vault-wide and unchanged when the calendar year
  rolls over; only events, weeks, and month text belong to a year.
- **A locked area cannot be a goal's area, and cannot be leaked into a goal.**
  The picker offers only unlocked areas; a goal that named an area which is now
  locked is invisible with that area.
- **A deadline does not create an event.** If you want a date on the Life Map,
  add an event and link it to the goal; the goal's own deadline is not painted
  on the calendar.
- **The list is in insertion order.** New goals append; there is no manual
  reordering or ranking.
- **One measure at a time.** A saved goal carries one measure: choosing
  **Definition of done** sends the numeric fields as null, and choosing
  **Metric** sends the definition as null.
- **Events are counted, not shown.** A row's "N events" is the number of Life
  Map events whose `goalId` points at it. Deleting the goal does not delete
  those events.
- **The pace line is quiet.** It states days and remaining units; it never draws
  a projected finish date or an expected linear track, because the vault does
  not know the start date.
- **Plan this period is not a goal editor.** The cadence switch and **Plan this
  period** open a review/planning session in chat; they do not create a goal.
  See [Reviews](./18-reviews.md).

## Related

- [Wiki home](./index.md)
- [Areas](./05-areas.md)
- [Skills](./38-skills.md)
- [Life Map](./11-life-map.md)
- [Projects](./12-projects.md)
- [Reviews](./18-reviews.md)
- [Decisions](./23-decisions.md)
- [The Log](./26-log.md)
