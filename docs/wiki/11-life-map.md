# Life Map

The Life Map is the year canvas: one page that lets you view a year as a
**Year** wall (twelve real Monday–Sunday mini-months with a peek inspector), a
**Quarter** focus spread (a 12-month scrubber above the active quarter's three
months, events, and objectives), or a **Timeline** spine (twelve 31-day
horizontal ribbons beside a chronological milestones list), and opens any month
as a calm borderless Monday–Sunday calendar sheet. It is the place a single date
lives — a deadline, a trip, a launch, a birthday — with notes, an optional area,
and an optional link to a Goal. Months also carry their own day notes and a Main
Objectives / Notes pair.

The Life Map draws events, not tasks and not goal records. Tasks are on the [Task Manager](./14-task-manager.md), [Daily Schedule](./13-daily-schedule.md), and the Dashboard's **Today & this week** card. A goal's deadline pressure and this week's events are the Dashboard's **Deadline pressure** card; an event linked to a goal is how a goal's date appears on the calendar. Weeks as a rhythm belong to [Blueprints](./08-blueprints.md).

## Where it lives

- Plan wing, rail label **Life Map**, icon Map, route `/chart`.
- Header: the grey **Life Map** page eyebrow above the **Life Map** title, with
  the **Year | Quarter | Timeline** view switch, the `< YYYY >` year stepper,
  **+ Event**, and the `···` overflow menu on the same row.
- Page, not a sheet. The year views and the month sheet are states of the same
  page; **← Back to Life Map** returns from a month.
- The selected year is session state shared with Blueprints; it is not written into the vault.
- Map data lives in `.lifequest/map.json`: the years, their events, their month text, and the detached weeks that Blueprints edits.

Return to [Wiki home](./index.md).

## What it is for

Life Map answers "when". The year dashboard gives you the macro scope — the shape of the year, the quarters, which days already carry something. The month page gives you the near view: a calendar with a text field for every day, the month's events listed under the grid, and two free-text fields for objectives and notes. It is a calendar, not a task board: it records what happens and what a day means, and leaves doing to the Act wing.

The calendar is vault-global. With one unlocked area the lens band is a quiet **LIFE** label; once a second area unlocks it becomes the segmented control with **LIFE** in the centre, and an area lens narrows what the **Events** panel and the event marks show. A new vault starts on **Life**, which is the whole-vault view.

## How to use it

1. Open **Life Map** from the Plan rail. It opens on the **Year** wall; switch
   anytime between **Year**, **Quarter**, and **Timeline** in the header.
2. Use `< YYYY >` (or click the year label to jump) to switch years. Live years
   come first oldest-to-newest, then archived years newest-to-oldest. Life Map
   and Blueprints share the same year selection for the session.
3. Open the `···` overflow menu in the header to **Add {YYYY}** (up to three
   live years: current year plus two future years), **Delete year** (a live
   future year with content asks first in a confirmation dialog), or **Delete
   archive** (on an archived year). The current calendar year cannot be deleted.
4. Click any day in **Year** or **Timeline** to inspect that date in the
   right-hand panel, or click **+ Event** in the header to focus quick-add. Type
   a title and press **Enter** to create immediately (optionally expand Area,
   Goal, or Notes chips first).
5. In the inspector or milestones list, events render read-first; click an event
   to open its compact inline editor (**Title**, **Date**, **Area**, **Goal**,
   **Notes**, **Save**, **Cancel**, **Delete**).
6. In **Quarter** view, scrub across all 12 months at the top or step quarters
   with `< Q1..Q4 >`, inspect events directly beneath each month's calendar, add
   events inline, and edit each month's **Main objective** directly on the card
   (commits on blur).
7. Click any month name (or **Open sheet →**) to open the borderless **Month
   sheet**. Click directly inside any day cell to write day notes (saves on
   blur), hover a day to quick-add an event with `+`, click any event pill to
   edit or delete it in a popover, and write **Main Objectives** and **Notes**
   at the bottom. Use `<` / `>` beside the month heading to step between months
   or **← Back to Life Map** to return.
8. To open the active area's vision from the map, use the **Vision & Desire**
   strip at the top; **Edit** opens that document on the
   [Vision](./07-doctrine.md) page.

With no events, the inspector says **No events this year.** on **Life** or
**No events in {area}.** with an area lens.

## The screen

The page wears the shared studio chrome: a full-width board sheet, grey
eyebrow, 1.5rem title, short lead, and semantic-token cards.

**Year view (default).** A 4×3 grid of real Monday–Sunday mini-months with
coloured event dots and today/selected highlights, paired with a read-first
**Peek Inspector** showing the selected day's events, a one-line quick-add bar,
and an upcoming agenda list.

**Quarter view.** A 12-month horizontal scrubber above three side-by-side month
cards for the active quarter, each showing a Monday–Sunday calendar, its
readable events list with inline quick-add, and an inline-editable **Main
objective**.

**Timeline view.** Twelve 31-day horizontal ribbons grouped Q1–Q4 (showing
annual density, weekends, today, and event marks) beside a chronological
read-first **Milestones** list with quick-add and inline editing.

**Month sheet.** **← Back to Life Map**, `{Month} {year}` with previous/next
month arrows, a borderless Monday–Sunday calendar grid with inline event pills
and frameless day notes, and a two-column **Main Objectives** / **Notes** footer.

**Event fields.**

| Field | What it is |
|---|---|
| **Title** | The event's name |
| **Date** | A single date inside the selected year |
| **Notes** | Free text |
| **Area** | **Unassigned** plus every unlocked area; the base **Life** area is not offered; an area lens preselects it |
| **Goal** | **None** plus open goals; an event may point at one |

Add and edit controls are hidden or disabled on an archived year.

**Event marks.** A day with events shows one small mark per event, coloured from the event's area colour. Unassigned events, events whose area is missing or archived, and areas with no colour use the theme's default mark. There is no event colour picker; the colour belongs to the area.

**The views.**

| | Year / Quarter / Timeline | Month sheet |
|---|---|---|
| Scope | One year (12-month wall, active quarter, or 365-day ribbons) | One month, Monday–Sunday |
| Navigation in | The **Life Map** rail row + header view switch | Click any month name or **Open sheet →** |
| Navigation out | `< YYYY >` stepper and `···` overflow menu | **← Back to Life Map** or `<` / `>` month arrows |
| Events | Dots/marks + read-first inspector/milestones + inline quick-add | Inline event pills + hover `+` quick-add + edit popover |
| Free text | Main objective inline in Quarter view | Frameless day notes per day, **Main Objectives**, **Notes** |
| Editable? | Live year only | Live year only |

**The year record.** Each year in `map.json` carries its `year`, its `status` (`live` or `archive`), an `events` array, twelve `months` records (each with `objectives`, `notes`, and a `days` map keyed by day number), and `detachedWeeks` keyed by Monday date. An archived year also carries the frozen `snapshot` that [Blueprints](./08-blueprints.md) reads for its templates.

**Connected external calendars (read-only).** Choose **Calendars** in the Life Map header to connect a **Google Calendar** (Calendar ID + OAuth access token) or any private **ICS URL** feed (Apple iCloud, Google secret ICS address, Fastmail, etc.). Tokens and private ICS feed URLs stay in OS secure storage — never in the vault — while non-secret connection metadata lives in `.lifequest/calendars.json` and cached occurrences live in `.lifequest/calendar-cache.json`. Synced events appear on the year, quarter, timeline, and month grids, in the **Synced Calendar Events** list in the peeking panel, and as fixed read-only anchors on [Daily Schedule](./13-daily-schedule.md). A calendar filed to an area is hidden — its row, its sync and its events, anchors included — while that area is locked or archived, and returns when the area is live again. See [`LAWS/CALENDARS.md`](../../LAWS/CALENDARS.md).

## Rules and behaviour

**What the year holds.** Each year has a status (`live` or `archive`). The vault ensures the current calendar year exists when it opens and archives any live year that has ended, freezing a snapshot of that year's day types, default week, and materialised weeks. Archives are unlimited and read-only.

**Years.** At most three live years can exist: the current year plus two future ones. The current calendar year cannot be deleted; a future live year with content asks before deleting; an archive can be deleted from the Life Map. Adding is only offered on the Life Map dashboard, not on Blueprints.

**Events are single-date.** An event has one date, no time of day, no recurrence, and no end date. Several events may share a day and are all listed and marked. Events belong to their year: the date picker is bounded to January 1 through December 31 of the selected year.

**Goal links.** An event's **Goal** is optional. The picker lists open goals and labels a done goal `(done)`; an event whose goal was deleted keeps its stored id and the picker shows that id as `(missing)`. Deleting a goal does not delete its events. The goal's own deadline is a goal field; the map does not paint it — the Dashboard's **Deadline pressure** card is where goal deadlines surface, and an event is how a date is drawn on the calendar. See [Goals](./10-goals.md).

**No tasks on the map.** This release draws no task cards here. Tasks live on the Task Manager board, the Daily Schedule's clock and leftover list, the Projects page, and the Dashboard's **Today & this week** card. A task can carry a date link, but the Life Map does not render task rows.

**No period goals.** Older builds painted named, coloured date ranges onto the year. That model is gone: the map's dated objects are the single-date events described above, and goals are vault-wide records with optional deadlines.

**Archived years are read-only.** In an archived year the month grid, day text, objectives, notes, and events are all view-only. The banner **Read-only archive** says so, and only **Delete archive** changes anything about the year. Opening a year's archive does not alter its snapshot.

**The area lens.** The lens filters the event marks and the **Events** panel; the year grid, quarter layout, month text, objectives, and notes stay unfiltered. **Life** shows every event, unassigned ones included; an area lens shows only that area's events, and unassigned events disappear from it. A new event's **Area** defaults to the active lens, or **Unassigned** on **Life**. This is the filter law for area-scoped lists — the switcher is the data filter: [LAWS/DOMAIN-FILTER.md](../../LAWS/DOMAIN-FILTER.md). The wings themselves never filter data: [LAWS/WINGS.md](../../LAWS/WINGS.md).

**Navigation.** There is no zoom control: the page scrolls vertically, the month calendar and quarter grids fit the content width, and the browser's own scrolling moves you through it. There is no calendar-specific keyboard navigation; the arrow keys belong to the wing switcher and the area lens. Mouse paths are the month-name button, the day cell, the **Back to dashboard** button, and the year's delete and add buttons. There is no drag-to-paint range on the year grid.

**What the vault refuses.** Every edit is a map command validated against the store:

- Writing to an archived year fails with `Archive is read-only`.
- An event needs a non-empty title, a valid ISO date inside its own year, an unlocked area, and an existing goal if one is named.
- A year can only be created in the current year's range, and only while fewer than three live years exist.
- The current calendar year cannot be deleted; a missing year or event is a not-found error rather than a silent write.
- A malformed map file is reported and left alone rather than overwritten with empty state.

**Where it fits the rest of the plan.** The Life Map is the calendar; [Blueprints](./08-blueprints.md) is the weekly template; [Daily Schedule](./13-daily-schedule.md) is today's live copy; [Goals](./10-goals.md) is the outcome list. They share the vault and the area lens, but they write to different records: events to the year, templates to the map store, goals to `goals.json`.

**Companion.** The map tools let a companion read the map, create and edit years and events, and write month text. Event writes apply directly; goal records (including their deadlines) go through Decisions, as described on [Goals](./10-goals.md). Reads need no approval.

## Tips and edge cases

- **A month view is not a separate page.** **Back to dashboard** or changing the year clears the month selection; coming back to the Life Map without either reopens the month you were reading.
- **The year dashboard is the only place to add or delete years.** Blueprints' year selector only reads.
- **Clicking a day opens the event form, not a day editor.** Day text is edited with the small field in the month grid, which appears only on the month page.
- **No event times.** Two events on the same day are both drawn; the map cannot order them by time because it does not store one.
- **Archives keep what the year actually had.** The archived snapshot includes the day types, default week, and weeks that existed when the year was rolled over, which is why Blueprints shows a frozen plan for it.
- **A goal deadline is not an event.** Creating a goal with a deadline adds nothing to the calendar; add an event and link it if you want it drawn.
- **The Events panel is sorted, not draggable.** The list is ordered by date, then title; there is no manual event order.
- **Works with an empty vault.** An empty map still opens on the current year with no events; the dashboard and month pages render their empty states.
- **The map is per vault, not per area.** There is one global calendar; the lens filters events and marks, never the years or the days.
- **Nothing here writes to Blueprints.** Month text, objectives, notes, and events are separate records from day types, the default week, and real weeks.

## Related

- [Wiki home](./index.md)
- [Blueprints](./08-blueprints.md)
- [Goals](./10-goals.md)
- [Daily Schedule](./13-daily-schedule.md)
- [Task Manager](./14-task-manager.md)
- [Projects](./12-projects.md)
