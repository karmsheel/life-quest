# Blueprints

Blueprints is the page that defines how a year's weeks are shaped. It holds
three focused planning tabs: **Weekly rhythm** (which day type each weekday
inherits, plus weekly-only items), **Day types** (named templates with a colour
and a checklist), and **This week** (a chosen week of the selected year,
inherited from the default or customized with its own checklist and optional
time blocks). It is the Plan wing's template editor, and its Weekly rhythm is
what the Daily Schedule copies into today.

Blueprints plans the week; it does not record the day. The live day belongs to
[Daily Schedule](./13-daily-schedule.md). The year's events and months belong to
the [Life Map](./11-life-map.md). Both pages share one selected year and one map
file. Strategy (How) documents live in [Doctrine](./07-doctrine.md) and the
Library rather than on this page.

## Where it lives

- Plan wing, rail label **Blueprints**, icon Target, route `/blueprints`.
- Older links to `/track` and `/track/<area>/<kind>` redirect here, so a stored page
  link keeps working.
- The **area lens** in the window title bar filters only the **Events this
  week** strip on **This week**; the page's own templates are vault-global.
- Page, not a sheet. It is the only place day types, the default week, and real
  weeks are edited.
- A **Year** stepper (`< YYYY >`) sits in the page header, next to the heading
  **Blueprints**. Clicking the year opens a jump menu. It shares its selection
  with the [Life Map](./11-life-map.md): picking a year on one page opens the
  other on the same year.

Return to [Wiki home](./index.md).

## What it is for

A weekday is not one thing. Monday may be a deep-work day with a long checklist,
Saturday a recovery day with almost nothing on it. Blueprints lets you name
those day types once, decide which type each weekday normally inherits, and then
adjust a particular week without changing the default. The plan is deliberately
separate from the execution: editing a template never rewires a day you have
already lived, and the Life Map's archive keeps the plan a year actually ran on.

## How to use it

1. Open **Blueprints** from the Plan rail. The page opens on **Weekly rhythm**
   for the selected year and, if that year is archived, shows **Read-only
   archive** and disables the editing controls.
2. Use the `< YYYY >` year stepper (or click the year label to jump) to change
   years. Archived years carry an `archive` badge. Creating or deleting a year
   is done on the **Life Map**, not here.
3. On **Weekly rhythm**, click any weekday's day-type pill to open the popover
   and choose a day type (or **None (open day)**). Each column previews that
   type's checklist items. Add recurring untimed items in the **Weekly-only
   items** panel below — click text to edit, drag the grip handle to reorder,
   or click `×` on hover to remove.
4. Switch to **Day types** to create or edit templates. In the **New day type**
   row, enter a name, optionally click the colour dot to pick one of the eight
   colours, and press Enter or click **Create**.
5. On any day type card, click its colour dot to open the 8-colour popover,
   click its title to rename inline, edit/drag/remove checklist items inline,
   and type in **Add item…** + Enter to append.
6. To delete a day type, click the trash icon on its card. If no week uses it,
   it goes immediately. If the default week or a live detached week still uses
   it, the card reveals an inline replacement picker and **Replace & delete**.
7. Switch to **This week** to plan one specific week. Use `< YYYY-MM-DD –
   YYYY-MM-DD >` (or click the date range to jump) to pick a week. Editing any
   day type or checklist item detaches the week: the badge switches from
   **Following default** to **Customized**, and each item gets a clickable
   priority dot (`○` optional → `◐` semi-optional → `●` required).
8. Toggle **Checklist** / **Time blocks** on **This week** to place items onto
   the 06:00–22:00 30-minute grid: click an item chip then click a slot, or
   click an empty slot directly to choose from the quick-pick popover. Click an
   occupied block to clear it without deleting the item.
9. To undo all overrides for one week, click **Reset** while the week is
   customized. The week returns to **Following default**.

Empty states: **No day types yet.** under Day types, **Open day** on an
unassigned weekday, and **No weekly items yet.** under Weekly-only items.

## The screen

| Part | What it is |
|---|---|
| Heading and **Year** stepper | The page name, the line *Your normal week, reusable day templates, and overrides for a specific week.*, and the `< YYYY >` year stepper |
| **Read-only archive** banner | Shown for an archived year; every edit control is disabled and all three tabs read that year's frozen snapshot |
| Inline error banner | Shown with `role="alert"` whenever a vault command is refused |
| Tab bar | Three tabs: **Weekly rhythm** (default), **Day types** (with count badge), and **This week** |
| **Weekly rhythm** | Seven colour-accented weekday cards with day-type popover pickers and template previews, plus the **Weekly-only items** card |
| **Day types** | Responsive card gallery of day templates (colour dot popover, inline title, drag-reorder checklist, delete/replace) plus a **New day type** creator |
| **This week** | Week stepper, **Following default**/**Customized** badge, **Reset**, **Checklist** / **Time blocks** switch, **Events this week** strip, and either the seven day columns + weekly items or the 06:00–22:00 time-block grid |

The page head and panels wear the shared studio chrome: grey eyebrow, 1.5rem
title, one-line lead, semantic tokens, and quiet panels.

Loading shows **Loading map…**; a map that cannot be read shows the vault's
error instead of the panels.

## Rules and behaviour

**Where it is stored.** All of this lives in `.lifequest/map.json`, beside the
tasks, live days, and years. The file carries the template data and the year
records together:

| Field | Holds |
|---|---|
| `dayTypes` | Every day type: id, name, colour, checklist items |
| `defaultWeek` | The seven weekday assignments and the weekly-only items |
| `years[].detachedWeeks` | Every week that has been detached, keyed by its Monday date |
| `years[].snapshot` | An archived year's frozen day types, default week, and materialised weeks |

`dayTypes` and `defaultWeek` are vault-wide, not year-scoped; each year record
holds its own `detachedWeeks`. There is no save button: every control applies
its change immediately as a map command and the page refreshes from the vault.

**Inheriting versus detached.** A week you have never edited is inherited: it is
drawn from the default week plus each day type's checklist, and its priority
tags are fixed. Editing any part of a week copies the inherited week into that
year's `detachedWeeks` first; from then on it is a full week of its own. **Reset
to default** deletes that copy, so the week inherits again. The badge reads
**Inheriting** or **Detached** and says which state you are in.

| Week state | What it shows | What you can do |
|---|---|---|
| **Inheriting** | The default week's types and each type's checklist, with no priority tags | Change a type or an item; the first edit detaches it |
| **Detached** | The week's own copy of types, items, tags, and grid | Edit freely, or **Reset to default** |
| Archived year | The year's frozen snapshot of both | Read only; no controls |

**What the vault refuses.** The page surfaces these errors inline rather than
silently changing a week:

- Writing to an archived year fails with `Archive is read-only`.
- A grid start must be a 30-minute slot from 06:00 to 21:30, and a block must
  end by 22:00.
- A day type that is still in use cannot be deleted; the replacement is required
  first.
- An unknown day type id, weekday, or week Monday is rejected rather than
  stored.
- The archive banner is not a lock and cannot be turned off; only the Life Map
  can delete an archive.

**Priority tags.** A detached week can tag each item **required**,
**semi-optional**, or **optional**. New items entered in a real week start
**optional**. Inherited weeks do not show the tags because inheritance fixes
them as optional until you detach.

**Day type deletion.** A type that the default week or any live detached week
still uses cannot be deleted without a replacement. The replacement is written
into both the default week and every live detached week before the type is
removed. Archived years are frozen and do not block deletion. If there is no
other type to replace it with, the card says `Reassign the default week and live
detached weeks first.`

**The hourly grid.** The grid covers **06:00–22:00** in 30-minute slots. An item
may be placed once per weekday; placing it again moves it. Blocks must start on
a slot and end by 22:00, and clearing a block does not delete the item it came
from. An inherited week shows an empty grid; placing the first block detaches
the week.

**Archived years.** An archived year is read-only everywhere: day types, default
week, day columns, priority tags, and the grid all come from the year's
snapshot, frozen the first time the vault is opened in a later calendar year.
Nothing on this page can change an archive.

**The area lens.** Blueprints' templates are vault-global. The lens filters
only the Strategy (How) list and the **Events this week** list; it never hides a
day type or a weekday. That matches the filter law: the area switcher filters
area-scoped lists, not a page's own furniture. See
[LAWS/DOMAIN-FILTER.md](../../LAWS/DOMAIN-FILTER.md) and
[LAWS/WINGS.md](../../LAWS/WINGS.md).

**How this feeds the Daily Schedule.** When you open [Daily
Schedule](./13-daily-schedule.md) for the first time on a date, the vault copies
the weekday's **Default week** day type into that day's leftover list, with one
row per checklist item, and records the type on the live day. Changing the type
in Daily Schedule re-copies template items only; the clock, ad-hoc rows, and
task blocks stay. **Weekly-only items are never copied.** The **Real week** is a
plan, not the source of the live day: editing a real week does not rewrite a day
you have already opened.

**The law.** Two laws apply here. The wings are a navigation grouping and must
not filter a page's data (the templates are not area data), and the area
switcher is the filter for area-scoped lists. Read
[LAWS/WINGS.md](../../LAWS/WINGS.md) and
[LAWS/DOMAIN-FILTER.md](../../LAWS/DOMAIN-FILTER.md).

**Agents.** An agent's change to a day type or the default week is filed as a
pending Decision with the kind chip **Day template** and does not touch the map
file until you **Approve**. An agent's edit to a real week or the live week
applies directly as a map write, like other week data. Reads need no approval.

## Tips and edge cases

- **A year must exist before it shows here.** Blueprints cannot create one.
  Add the current year and up to two future years on the Life Map; the vault
  also ensures the current calendar year exists when it opens.
- **Renaming a day type does not move history.** The stored week references the
  type by id, so renaming is safe; changing its checklist only affects weeks
  that inherit it, not weeks already detached.
- **Deleting a used type can silently reshape weeks.** The replacement flow
  rewrites every live detached week that referenced the old type, so check the
  replacement before confirming.
- **The weekly-only items do not reach the day.** They are a weekly checklist,
  not a source of daily rows; the Daily Schedule deliberately copies only the
  day type's checklist.
- **The page and the Life Map agree on the year.** Pick 2027 here, open the Life
  Map, and it is on 2027; the choice is session state, not a vault setting.
- **There is no copy-week control.** Weeks cannot be duplicated; repeat a plan
  by editing each week, or change the default week so untouched weeks inherit
  it.
- **The hourly grid is a plan sketch, not a schedule.** It never writes to the
  Daily Schedule or the Task Manager board; the live day is built separately.
- **Checklist edits reach inherited weeks, not detached ones.** A detached week
  keeps the copy it took, so changing the type later does not rewrite it.
- **Every week detaches on its own.** Editing one week does not detach the
  others, and each week carries its own items, tags, and grid.
- **Week items are text, not tasks.** A checklist row here is a plan line with a
  priority, not a Task Manager task; a task can link to a week item from the
  Task Manager board (the Act wing's page), but the row itself is not a task.
- **Archive read-only is not a lock.** There is no unlock: archived years are
  historical and only **Delete archive** on the Life Map removes one.

## Related

- [Wiki home](./index.md)
- [Doctrine](./07-doctrine.md)
- [Areas](./05-areas.md)
- [Goals](./10-goals.md)
- [Life Map](./11-life-map.md)
- [Daily Schedule](./13-daily-schedule.md)
- [Decisions](./23-decisions.md)
