# Dashboard

The Dashboard is the home pin board: a page of live cards for one lens. There is
one board for **Life** and one for each unlocked area. It is the surface you
land on and the surface you arrange: the companion brief, goals, deadline
pressure, the week, today's practices, pending Decisions, recent activity, saved
database views and your own pages, all as cards you can move, resize, lock and
hand to the companion.

The board is a control the operator can open and close, not a fixed layout. A
new board starts with the built-in cards, and everything on it is meant to be
arranged by hand.

Return to [Wiki home](./index.md).

## Where it lives

- Rail: **Home → Dashboard**, route `/home`.
- The main pane. It is a page, not a sheet.
- The board follows the **area lens** in the window title bar: the **Life**
  board has its own pins, and each unlocked area has its own. The lens is a
  quiet **LIFE** label while zero or one area is unlocked and becomes the
  segmented control, with a round **LIFE** button in the centre, once a second
  area opens. The board's title stays **Life**; **LIFE** is only the lens control.

## What it is for

A life has more moving parts than a list can hold. The Dashboard is where the
parts that matter *now* stay visible without opening each feature: what the
companion is telling you (the brief), what you are reaching for (goals,
deadline), what is queued (today and this week), what you are practising (habits),
what needs your judgement (pending Decisions), what just happened (recent
activity), and whatever live view or page you built for this area.

It is a pin board, not a metrics terminal. Cards are the things you chose to
watch; the board does not grade you.

## How to use it

### Read the board

1. Open **Dashboard** on the Home wing.
2. Choose the area lens in the window title bar: the round **LIFE** button, or
   an unlocked area. The page's eyebrow is **Dashboard**, and the title under it
   is the area's name — **Life** on the base lens — with a **Locked** or
   **Unlocked** badge beside it.
3. Read the cards. Built-in cards update themselves when the vault changes, when
   a Decision is approved, and when the local day turns over. Every card the app
   ships wears a small blocks marker beside its heading (the **Built-in card**
   marker); a card you created from a page or a saved view wears none.

### Read the companion brief

The **Companion brief** card is the companion's reading of your day: the durable
things a daily note would otherwise lose — a decision, a watch, a commitment, a
pattern — written as a short typed list rather than a paragraph. It is seeded
first on every board, including boards written before the card existed, so it is
the thing you read before the rest. The companion writes it, not you: there is
no editor on the card.

Every item has a **kind**, the line you read, and the **why** beneath it in
muted text:

| Kind | What it is |
|---|---|
| **Watch** | Something to keep an eye on: body, money, a risk |
| **Prompt** | A question to think about, not a task to do |
| **Ahead** | A deadline, renewal or follow-up falling due |
| **Commitment** | You said you would do X and have not |
| **Pattern** | The same thing said, done or avoided N times |

- Items are in **priority order**, most important first, and a brief carries at
  most five.
- An item that passes its expiry is drawn **faded with the word expired** for
  one day, then leaves. The companion sees it in its dismissal log as
  `expired-unseen`, so it learns what nobody acted on.
- **Dismiss** opens the four answers — **Done**, **Not useful**, **Wrong** or
  **Later** — and settles one item, removing it from the card and leaving every
  other item in place. Only you dismiss items; the companion cannot clear its
  own mistakes or mark one done.
- If the companion has not refreshed the brief in more than 48 hours, a quiet
  **Not refreshed since <date>** line says so.
- An empty brief still shows the card and says **Nothing on the brief today**,
  so silence is visible rather than hidden.

The brief is one record for the whole studio, not one per lens. An item can name
an area, in which case it shows only on that area's board; vault-wide items show
everywhere. It is never task-work and it is not your own writing — if you want
to keep something the companion says, put it in a page or a note.

### Work the recurring block

The **Today & this week** card leads with a **Recurring** block and draws its two
task columns side by side beneath it. The card is two design cells wide, so
**Today** and **This week** sit on one line instead of stacking; the Recurring
block still runs across the card's whole width. Its rows are the things that come
round and are owed now — the ones already **Overdue** and the ones **Due today**.
A task due on a later day, even later this same week, waits for its own day and
is not drawn before it.

1. Read the rows top to bottom. They are in urgency order — the oldest
   **Overdue** row first, then **Due today** — and each row is the recurring
   task's title and one state label: **Overdue** or **Due today**. The heading's
   count is the number of rows.
2. Tick a row to finish that occurrence. The app records the completion, moves
   the task's next due date on, and the row leaves the card with the count
   following it. A tick that fails prints its error on the card instead of moving
   the row, and ticks wait while a write is in flight.
3. A row whose task has a page opens that page when you choose its title — a
   recurring task can point at the page it is about, for example a review or a
   checklist.
4. The five reviews come with the app. A review whose window has opened and whose
   overall review is not marked done shows here as its own row — **Daily
   review**, **Weekly review**, **Monthly review**, **Quarterly review**,
   **Yearly review** — linking to the review's page. It has no tick: the review
   file is the record, and the row clears once the overall review is marked done
   there. See [Reviews](./18-reviews.md).
5. Open a row's three-dot **Recurring actions** menu and choose **Dismiss until next** when
   you are not going to do that occurrence. The row leaves the card and the count follows
   it. A dismissed task is NOT recorded as done and gets no **Last done** entry: its next
   due date simply moves on. A dismissed review stays open in its notebook and its row comes
   back with the next review period; only that window is skipped.
6. The **Manage recurring →** link at the far end of the **Recurring** heading
   line opens the Task Manager's **Recurring tasks** section, where a recurring
   task is added, edited, paused and deleted. That list keeps the full schedule — every record with its next
   due date — so a task waiting for a later day is still there to see and edit;
   only this card waits for the day. See [Task Manager](./14-task-manager.md).

With nothing due the block says **Nothing recurring due.** and still offers the
manage link in its heading line. A paused recurring task is not due, so the card does not draw it
while it stays in the manager's list.

### Tick today's practices

The **Today's practices** card lists your active habits for today, one row each
with a tick. A habit is a definition in the **Habits** database — its name, a
frequency, a target and unit, an **active** flag, and a **last_done** date. A
tick does not edit the definition: it writes a dated row into the **Daily
practices** log, so a week of mornings stays countable afterwards.

1. Read the rows. They are in attention order: **daily** habits first, then
   **weekly**, then any other cadence, alphabetical inside each group. A habit
   with its **active** flag off is paused and is not drawn, though it keeps the
   history in the log.
2. Tick a row to record that practice for today. The app writes one row in
   **Daily practices** with today's date, the habit's name and a kind the
   database already offers, and refreshes the habit's **last_done** beside it.
   The box stays checked and the row stays on the card: a habit is a standing
   intention, not a card that leaves when it is done.
3. Tick the same row again to undo it. Unticking removes only today's row — a
   row you logged on an earlier day is left alone. Ticking twice on the same day
   still leaves one row: the card ignores a second press while the first write is
   in flight, and it writes nothing when the log already says today is done.
4. A row dated tomorrow (written ahead, or by another copy of the app) does not
   tick today's box. A row counts on its own date and not before.
5. With no tick to press — a locked board — the card draws the habit names and
   their cadence with no checkbox at all.

The card finds its two databases by their columns, not by a stored id: a
database with a `habit` text column and a `frequency` select is the definitions
table, and one with a `practice` text column and a `date` date column is the log.
An area without them, or an area whose habits are all paused, draws one quiet
line instead of an empty card. The tick is your own hand, like editing a cell in
the data table, so it files no Decision.

### Add a task that just came up

The card is also where a task comes in, so something that lands mid-morning does
not need a trip to Act.

1. Press **Add task** at the far end of the card's heading line, in line with
   **Today & this week**. A one-line composer opens under the heading with the
   caret already in it.
2. Type the task and choose where it lands: **Today** (the default) or **This
   week**. **Enter** or **Add** writes it.
3. The new card appears at the foot of that lane — a board card exactly like one
   dragged there, with the same detail card, area selector, **Send to** and
   **Mark** keys. Nothing else about it is different, because it is the
   board's own `createTask`.
4. The composer stays open and empties itself for the next thing that came up.
   **Cancel**, **Escape**, or a press anywhere else closes it. A refused write
   prints its reason on the card and keeps the words you typed.

On an area's board the new task is filed under that area, the same rule the lanes
follow; on the **Life** board it is unassigned until you file it.

### Work the task rows

The card's **Today** and **This week** columns sit side by side and list the Act
board's own cards. The board's area is the card's filter: on an area's board the
lanes show that area's tasks plus tasks with no area, and on the **Life** board
they show every task. An unassigned task therefore stays visible while it is
unassigned, and leaves the card for its area's board as soon as it is filed.
The Recurring block is not filtered — a recurring task is a schedule, not a card,
and carries no area of its own.

1. Press the row's **Mark** key (with the tick icon at the far right of the row's meta
   line) to move that task to **Done** on the board. A failed write prints its reason on
   the card and leaves the row in place.
2. Drag a row by its title from **Today** into **This week**, or back again. The drag
   ghost names the column the row will land in and a line marks where it will sit; the
   drop writes the same move the Act board's drag does. A dropped row's details do not
   open, and the press is not a chat-context press.
3. Choose a task's title to open a small detail card over the dashboard. It is the same
   editor the Act board uses, so its fields cannot disagree: **Notes**, **Column**,
   **Goal**, **Project**, **Area**, **Date** and **Week item** (Year / Monday / Item).
   Press outside it or **Escape** to close; a notes edit is saved as the card closes.
4. The detail card's foot carries **Delete task**. Like the Act card's menu, deleting is
   immediate: the task leaves the map and its row leaves the card. A failed delete prints
   its reason on the card and keeps the detail card open.
5. Each row also carries a compact **Area** selector at its right edge. Choose a live area
   to file the task under it, or the dash to clear it. The same choice is available in the
   detail card's **Area** field and on the Act card's metadata chip.

### Hand a task to the agent

Each row ends in a small bot key. It is the Act board's hand-over with a different delivery:
nothing is sent for you.

1. Press the bot key on a row. A chat titled `Task · <title>` opens in the dock and the
   card's row stays exactly where it was — the task is the agent's work, not a claim that
   it is finished.
2. The brief is already in the composer, and it is the same brief the board's **Send to
   agent** sends: the task's id, title, notes, column and area, then the project's paragraph
   — status and priority, summary, where it stands, next action, target date — when the row
   is filed under a project.
3. Add a line of your own, or press Enter to send the words already there. Nothing is spent
   on a turn until you do, and the card moves only when the agent calls `move_task` on
   genuine completion.

The row's key wears the words **Send to** followed by a bot icon, and names the task to a
screen reader. It sits beside **Mark** (with its tick icon) at the far right of the row's
meta line, with the square-cornered, outlined area selector to their left (and a coloured
dot before the selector only when that area carries a custom colour). Deleting a task lives
in the detail card opened by clicking the title. A pressed key is disabled while its chat
is being created; a refusal prints on the card and starts no chat.

### Add a card

1. Choose the area whose board you want to change; **Life** is the board that
   aggregates.
2. Open the three-dot **Dashboard actions** menu at the page's top-right corner
   and choose **Pin board**. (The item is absent on a locked board and when
   every available card is already pinned.)
3. The **Add pin** row opens. Press a built-in card name, a page title, or a
   saved view title to pin it. Built-in cards appear under their internal names
   — `goal-progress`, `deadline`, `today-week`, `recent-log`,
   `companion-brief`, `today-practices` — because they are app furniture, not
   records.
4. The card appears on the board. Choose **Hide pin board** in the same menu to
   close the row.

### Move a card

1. On an unlocked board, hold a card and drag it. It lifts, the board makes
   room, and dropping it commits the new order.
2. With the keyboard: focus a card (an unlocked card is a tab stop), press
   **Enter** to lift it, move with the arrow keys, press **Enter** to drop it,
   or **Escape** to cancel. A status line announces each move.
3. The order is saved to the board file. A write that fails puts the board back
   the way the vault says it is.

### Resize a card

0. You do not have to: a card is drawn at the width its content needs, and never
   wider than two cells of the board. A table that would need more scrolls inside
   the card's own frame instead of taking the row, so a new card lands small and
   the board keeps its other half. A width you set yourself is not held to that
   ceiling.
1. Open the card's **Card actions** menu (the three-dot control) and choose
   **Edit card**.
2. Drag the card's right border to set its width, or its bottom border to set
   its height. Drag the width all the way to the row edge to make the card fill
   the row.
3. The keyboard path: focus a border (it is a separator) and use the arrow keys.
4. Press anywhere outside the card, or **Escape**, to leave Edit mode. One drop
   is one write; a drag that ends where it started writes nothing.

### Take a card off the board

1. Open the card's **Card actions** menu.
2. Choose **Archive**. The pin is removed; what the card draws — the page, the
   saved view, the underlying record — is untouched, and the card is offered
   again in **Add pin**.
3. **Delete** is only offered where there is something behind the card (a page
   or a saved view). It asks for confirmation, because it deletes that page or
   view from the vault and from every board that shows it. A built-in card has
   no **Delete**.

### Hand a card to the companion

1. Click anywhere on a card — its body, a heading, a table cell, a chart — and
   it goes into the companion chat's context. The chat dock opens, the card
   gains a ring, and the caret lands in the composer.
2. Click a card already in context and **that card only** comes back out. Click
   another card to add it; the chat holds up to **three** cards at once.
3. Each held card keeps its ring and gets its own pill above the composer,
   carrying the card's name and the words **in context**, in the order you
   picked it. In a review interview the cards live inside the context tray
   instead — the tray's **Cards** row names each one and its `×` takes it out.
   Click a fourth card and nothing is added: a status line says **Three cards are
   already in the chat context — take one out first.**
4. Click empty board space — the board's background, its header text, the gap
   between cards — and every card leaves the context at once. Pressing another
   surface (the chat dock, the rail, another page) leaves the context alone.
5. A card's own controls do their own job: its 3-dot menu, a link, a width or
   height handle, an input, and so on never add or remove the card. The same is
   true on a locked board: asking about a card is not editing the board.
6. With the keyboard, each card carries one hidden context toggle. There is no
   visible icon: focus it and press **Enter** or **Space**. Its accessible name
   says what the press will do — **Add "<card name>" to the chat context**, or
   **Take "<card name>" out of the chat context** when the card is held.

### Lock the board

1. Open the three-dot **Dashboard actions** menu at the page's top-right corner.
   The lock is its **first item**, a switch that reports the state rather than
   naming an action: it reads **Lock**, flips across when the board is locked,
   and says **Saving…** while the write runs. Its accessible name is **Lock this
   dashboard** or **Unlock this dashboard**, and the **Locked**/**Unlocked**
   badge beside the title stays in step with it.
2. While locked: no **Pin board** item, no card menu, no Edit mode, no tab stop
   on the card itself. The hint under the title explains that the companion's
   changes now wait in Decisions. Cards still go into and out of the chat's
   context — by clicking them, by clicking empty board space, and from the
   hidden keyboard toggle.
3. Choose the lock item again to unlock the board and make it editable in place.

The lock is one item in the page's one menu, and every lockable page's menu
leads with its own lock. The Dashboard's **Pin board** action follows it in the
same menu.

## The screen

| Part | What it does |
|---|---|
| **Dashboard** eyebrow + lens title | Names the board; the badge says **Locked** or **Unlocked** |
| Lock hint | One sentence on what the current lock state means |
| **Dashboard actions** menu (three-dot) | The page's one control: the **Lock** switch first, then **Pin board** / **Hide pin board** |
| **Add pin** row | Built-in cards, page titles and saved views not yet on this board |
| Cards | The pinned content: the companion brief, goals, deadline, today & this week, pending decisions, recent activity, the Library, views, pages |
| Card context | Click a card to add or remove it as companion chat context, up to three; empty board space clears them all |
| **Card actions** menu | The card's three-dot control: **Edit card**, **Archive**, **Delete** (where applicable). It has no frame or fill, and stays invisible until the card is hovered or the control is focused; an open menu keeps it on screen |
| **Built-in card** marker | A small blocks icon in the card's heading row, on the cards the app ships; a view or page you created yourself has none |
| Card borders in Edit mode | Width (right) and height (bottom) handles |
| **Finance** install card | Shown on the Life board and the Finance board while the Finance area is unlocked and the kit is not installed: **Install the kit into the Finance area. It adds the ledger databases and starter pages.** with **Install Finance kit** |

### The built-in cards

| Card | Shows |
|---|---|
| Companion brief (`companion-brief`) | The companion's typed items — watch, prompt, ahead, commitment, pattern — in priority order with the reason beneath; items expire and you dismiss them. Seeded first on the board; an empty brief says so |
| Goals (`goal-progress`) | A count of open goals in the lens. Each goal names the area it is filed under (or **No area**) and, for a metric goal, its current value, pace and a progress bar — a reading, not a score |
| Deadline (`deadline`) | A **Deadline pressure** card listing what falls due from today through the next seven days, soonest first: an open goal in the lens whose deadline is inside that window (already-overdue goals included) and every Life Map event from today forward. Each row reads the date (`15 Dec`), the goal or event title, and the area it is filed under (**No area** when it has none). **Dismiss** hides the card until tomorrow, and a week with nothing due draws no card at all |
| Today & this week (`today-week`) | The card's **Recurring** block leads across the card's whole width: the recurring tasks that are overdue or due today, each with a tick, and the built-in review rows, which link to the review's page and carry no tick. The heading line reads **Recurring [4]**, the count in square brackets, with **Manage recurring →** right-aligned at its far end. A task due on a later day, even later this same week, waits for its own day. Whenever any task is **In-progress**, a quiet **In-progress** band sits directly beneath Recurring so active work stays visible from Home. Beneath that sit two labelled lanes side by side, **Today** and **This week**, each with its task count. A task row reads in two lines: its title takes the row's whole width and opens the task's details (which carry **Linked chats** and **Delete task**), and under it sit a square-cornered, outlined **Area** selector (with a colour dot only when the chosen area has a custom colour) and two right-aligned keys — **Send to** with a bot icon (or **Chat** / **Chat · N** to resume when already linked to an active chat) and **Mark** with a tick that finishes it. The row can be dragged across lanes. The card's foot carries **Manage Kanban →**, right-aligned, opening the Task Manager board. The card's heading line carries **Add task** at its far end, which opens a one-line composer under the heading and files the words into **Today** (the default) or **This week**. |
| Today's practices (`today-practices`) | The active habits from the **Habits** database, one row each with a tick, in attention order (daily, weekly, then alphabetical). A tick appends a dated row to the **Daily practices** log with today's date and the habit's name, and an untick removes only that row; a locked board draws the names with no tick. A missing database, or no active habit, is one quiet line |
| Recent activity (`recent-log`) | The five newest Life log entries in the lens, one line each: the summary, then the event type and its time |
| Library (`library-store`) | The asset store by kind — **Images**, **PDFs**, **Documents**, **Links**, **Other** with their counts — and the five newest files by name with the areas they belong to. Text only, no thumbnails; **Open the Library →** opens `/library`. Offered from **Add pin**, never seeded, so an update cannot rearrange a board you arranged |

A saved **view** card draws its blocks — a number, a table, a trend — from an
area database and re-runs when the vault changes. A **page** card shows a page's
title, the area it belongs to, a live compact preview if the page contains a
sandboxed HTML artifact, and an **Open page →** link. The built-in cards
wear a small blocks marker in their heading row, so you can tell the app's own
furniture from a card you created; a view or page card has no marker and its
menu offers **Delete**.

**Two cards are gone.** The old **Active agents** and **Doctrine** cards were
removed from the app: they could not be arranged, resized, archived or handed to
the companion, and the Doctrine card duplicated the Dream, Vision and Documents
pages. A board file written by an older build simply stops drawing them on read;
there is no migration write.

## Rules and behaviour

- The Dashboard is a pin board **per lens**: the **Life** board and one board
  for each unlocked area. A locked area has no board in the app, because a
  locked area is invisible to every read.
- An **unlocked** board is editable in place by the operator and by the
  companion. A **locked** board must not be edited in place by an agent, and a
  change to it becomes a pending Decision; the walkthrough is
  [Decisions](./23-decisions.md).
- Agents cannot lock or unlock a board. Approving a Decision that puts a card on
  a locked board does not unlock it. The lock item is operator-only.
- An unlocked board is reorderable by dragging a card to the position it is
  dropped in, and every card is reorderable from the keyboard.
- Every pinned card can be added to companion chat as context, up to three at a
  time; a card in context is named in the chat before the turn is sent and
  ringed on the board. Clicking a card toggles it, clicking empty board space
  takes every card out, and a card's own controls never change the context.
- Selecting or removing context is not a board edit: it writes nothing and works
  on a locked board too.
- Removing a card from the board does not delete what the card draws. Deleting
  what a card draws is confirmed first.
- The board file is `.lifequest/overview-pins.json` for the Life board and
  `domains/<slug>/pins.json` for an area. It stores the pins, their order and
  sizes, and the board's lock state; the board's Decision headline names it,
  e.g. **Life dashboard pins**.
- **Today's practices** is a built-in card, not a saved view, and cannot be made
  one: a view is a read-only projection whose rows carry no identity, so its
  spec could describe a habit's name but never the dated row a tick has to write
  or delete. The pin carries no payload — the card resolves its two databases
  from the board's own area on every read, so no table id is stored anywhere.
- A tick on **Today's practices** is a log write, not a definition edit: it
  appends one row to the **Daily practices** database dated the local day, with
  the habit's name and a `kind` the select already offers, and refreshes
  `last_done` on the habit as a convenience. An untick deletes exactly the row
  the card read for today. Both are idempotent: a second tick on the same local
  day yields one row, and an untick removes only today's.
- A locked board draws **Today's practices** with no checkbox: the lock governs
  the cards, and a tick is a write. The card is read-only there, like a view
  card with `editable` false.
- The **Recurring** block on **Today & this week** is the card's one schedule:
  its rows are read from the recurring records and the review index every time
  the card draws, so a row is due because its due date is today or earlier — a
  record dated later, even later this same week, is not drawn until its own day —
  not because anything was created for it. Drawing the card writes nothing and
  opens no file.
- A tick on a **Recurring** row completes that occurrence and writes no board
  change: the record's next due date moves on, so the row leaves the card while
  the task itself stays off the board. The tick is the row's only control; the
  title, when the task has a page, is a link.
- A **review** is a built-in recurring item, not a record in the manager: its
  row is derived from the review index, it links to the cadence's page, it
  carries no tick, and it clears when the overall review is marked done. There
  is nothing to add, pause or delete in the manager for it.
- **Manage recurring →** is the block's only link out: it sits at the far end of
  the **Recurring [n]** heading line and opens the Task Manager's **Recurring
  tasks** section, which is where a recurring task is edited. The card does not
  edit one in place.
- Every card's **Card actions** control is quiet at rest: no border, no fill,
  and no glyph until the card is hovered. It is still a real button and a tab
  stop — focusing it, or opening its menu, reveals it — so the keyboard path
  does not depend on a hover.
- The **companion brief** is one record for the studio, at
  `.lifequest/companion-brief.json`. It is rewritten wholesale each time — a
  write replaces the active set rather than appending to it — while the
  dismissal log (last 200, kept 90 days) survives so the companion keeps its
  feedback. The card is seeded first on every board; if you remove it, it stays
  removed (the board remembers that it has been offered the card), and **Pin
  board** offers it again by name.
- Only the companion writes the brief, and only you dismiss its items. An item
  lapses at its expiry; the next reader records it as `expired-unseen`. A locked
  board does not stop the companion writing the brief: the lock governs the
  cards, and the brief is a record a card draws. Locking keeps the companion
  from moving, adding, resizing or removing cards.
- The brief's items store an area as `domainSlug` beside their text; the field
  name is legacy, the wording the app uses is area.

These are the Dashboard laws; [`LAWS/DASHBOARD.md`](../../LAWS/DASHBOARD.md) is
the contract. The **Recurring** block's own laws — a standing record rather than
a board card, due rows derived from the date and the local day, review rows from
the review index — are in [`LAWS/RECURRING.md`](../../LAWS/RECURRING.md).

## Tips and edge cases

- A card's numbers are a function of the vault and the clock: a running
  companion turn marks the cards it is working on (a quiet live state), and a
  view card that redraws with different content pulses once rather than
  animating every vault write.
- The context is live dock state, not a saved setting: it survives turns while
  you hold it, and nothing about it is written to the vault.
- If a card's saved view or page is deleted from the vault, the card leaves
  every board that showed it on the next read. You do not have to unpin it by
  hand. A built-in card the app no longer ships — the removed **Active agents**
  and **Doctrine** cards — leaves the board the same way.
- The board keeps your place when cards reflow: a write that changes a card's
  height does not scroll you away from what you were reading.
- A tick on **Today & this week** finishes the task: it writes the same move to
  Done that the Task Manager board's drag makes, and the task leaves the card
  with the group's count following it.
- The **Today & this week** task lanes follow the board's area lens: an area
  board shows that area's tasks and unassigned ones; the **Life** board shows
  every task. The Recurring block is not filtered.
- **Today's practices** arrives on new boards by default. A board written before
  the card existed keeps its pins until you add it from **Pin board** — the
  Habits database stays where it was, and any Habits view card already pinned is
  unchanged.
- The practices card reads the habits from the area board it stands on: the
  **Life** board aggregates every unlocked area and picks up the Habits database
  wherever it lives, while an area board only sees its own databases.
- A task row on **Today & this week** can be dragged between the card's two
  lanes. The drop writes the same `move_task` the board's drag does — the
  task's column, and its place in that column — and the card redraws from the
  store. The Dashboard's own whole-card arrange gesture does not arm while a
  task row is pressed.
- A row's bot key opens a chat with the task's brief preloaded and unsent — the
  same brief the Task Manager board's **Send to agent** sends, including the
  project's paragraph — links the chat to that task, and moves the task into the
  **In-progress** band. Once linked, the button turns into **Chat** (or **Chat · N**)
  so clicking it resumes the active conversation in the dock instead of spawning
  a duplicate.
- The delete beside a row's bot key takes the task off the board, the same
  `delete_task` the Task Manager's card menu writes and the detail card's
  **Delete task** runs. It is immediate — a task is a working card, not a
  record — and the row leaves the card with the group's count following it.
- The row's controls sit on a second line under the title, not beside it: a
  title that shares its line with the area picker wraps at roughly half the
  lane and turns a one-line task into three.
- A task's detail card — opened from its title — carries **Delete task** at its
  foot. Like the Act card menu, deleting is immediate and writes `delete_task`.
- A tick on a **Recurring** row is a completion, not a task move: it records the
  occurrence and moves the task's next due date on, and the row leaves the card
  with no Done card written anywhere. A tick on an overdue row schedules the next
  occurrence after today, so one tick catches you up instead of leaving a queue
  of past dates.
- A **Recurring** row that names a review — **Weekly review** and the other four
  cadences — has no tick. The review's own page is where it is finished, and
  marking the overall review done there clears the row.
- A paused recurring task is still a record — it is in the Task Manager's list
  with its next due date — but it is not due, so the card does not draw it.
- A locked board is read-only *here*; the operator can still unlock it from the
  same menu. Locking is not encryption and not a permission system — it is a
  statement that this board is finished for now.
- The blocks marker on a built-in card is information, not chrome: a locked
  board keeps it while the card menu goes away, so you can still tell the app's
  own cards from the ones you created.
- Decisions have one door: the inbox. Every tab reads the whole vault and the
  rail badge counts every pending Decision, whichever lens you stand in — no card
  on a board scopes filings by area, and the board no longer offers one.
- The lens is the filter, not the wing. Switching to another wing and back
  returns you to the same board.
- The Finance install card only appears while the Finance area is unlocked;
  locking Finance takes the offer away with it.
- On a board with no unlocked areas besides Life, the Built-in cards and Life's
  own pages and views are the whole board; unlocking Health, Mind, Finance,
  Business, Relationships, Spiritual or Career gives each its own board and its own pins.

## Related

- [Areas](./05-areas.md)
- [Goals](./10-goals.md)
- [Task Manager](./14-task-manager.md)
- [Reviews](./18-reviews.md)
- [Data and databases](./19-data-and-databases.md)
- [Pages](./21-pages.md)
- [Decisions](./23-decisions.md)
- [Companion](./24-companion.md)
