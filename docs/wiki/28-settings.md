# Settings

Settings is one sheet over the app, not a page in the rail. It holds fifteen tabs
in a fixed order: from the theme you wear, the keys you move with, the chat's own
text size and the way the chat message box sends, through the areas and the vault,
to the companion, the phone client that talks to the studio, local voice
recognition, the prompt the agent
is given, the review windows, the Decisions inbox, updates, and the Developer
bench. The note about you is not a setting any more — it is a page inside
**Documents** (see [About Me](./22-documents.md#about-me)).
A search field above the tab list narrows the list in place, so a setting you can
name is two keystrokes away. [The wiki home](./index.md) has the page index.

## Where it lives

- Press the gear at the trailing end of the window title bar. It is a plain link
  to the settings sheet (*Open settings*), with no popup and no expanded state;
  one press opens the whole sheet over the page you were on. The quick theme
  menu lives under the day/night control beside it.
- The sheet is the route `/settings`, and the tab is the query string:
  `/settings?tab=<view>`. The legacy path `/domains` redirects to
  `/settings?tab=domains`, which is the **Areas** tab.
- Settings is a **sheet**, not a page: the app keeps rendering the page you were
  on behind it, blurred and out of reach, and closing it returns you there. See
  [The studio](./03-the-studio.md) for how sheets differ from pages.
- The chat pane's error banner also links here with **Open Settings** when the
  companion needs configuring.

## What it is for

Some settings belong to a vault (its week start, saved questions, Decisions
inbox, agent scopes); some belong to this installation (the recent-vault list,
the companion, the theme, the keyboard, the chat display); and some are read-only
views of what the companion is being told. The sheet keeps those scopes apart,
one tab each, and applies every change immediately — there is no Save button for
the sheet itself, though a tab with a draft (the Review windows) saves with its
own button.

## How to use it

1. Press the gear in the window title bar.
2. Choose a tab in the left column (or the segmented control on a narrow window).
   The address bar becomes `/settings?tab=<id>`, so a tab can be linked or
   revisited. To find one, type in **Search settings** above the tab list: the list
   narrows in place, and if the tab you are on no longer matches, the sheet jumps
   to the first match so the panel and the list cannot disagree.
4. Press **Escape** to clear a search and keep the sheet open; press it again to
   close the sheet. **Clear search** (the small cross in the field) clears it too.
5. Close with the cross at the top right (**Close settings**), a click on the
   dimmed background, or **Escape**; focus returns to the control that opened it.

## The screen

The sheet is a large frame over the app with a narrow left column and a wide
panel. Its only floating chrome is the search pill (*Search settings*), a short
field sitting on the panel's top border, half in and half out, with the section
column starting at the panel's top edge and no title band above it; the close
cross (**Close settings**) floats over the panel's top-right padding. The left
column carries the kicker **App** and the title **Settings**, then the fifteen
tabs with their icons, and the panel shows the selected tab, titled by its own
heading and subtitle, in a card of rows: name and description on the leading
edge, control on the trailing edge, a hairline ruling one row off the next.

The search matches tab labels, the words each tab declares for what it holds, and
the names of installed themes. Words are ANDed, so `vault path` is narrower than
either; a tab that matched on a word other than its label shows that word beside
its name. With no match it says *No settings match “…”.* Search does not reach
the values inside a vault.

## Appearance

**Appearance** — *Color mode and themes*.

- **Theme**: a segmented control for **System**, **Light** and **Dark**. The
  description is explicit: *Pick a theme; star the ones you want in the quick
  settings menu. System shows themes with both day and night palettes; Light and
  Dark show only matching skins.*
- The theme grid (**Themes**) shows the skins this mode can wear as tiles. Click a
  tile to wear it; click its star to put it in (or take it out of) the quick
  settings menu. The star summary reads *N of M themes are starred · the quick
  settings menu shows only these*, or explains that none of your starred themes
  fits this colour mode, or that none are starred.

The shipped themes are **Forge** (the startup default), **Nous**, and
**Graphite**. Each ships a day and a night palette; Nous Classic, Midnight, Ember,
Cyberpunk and Mono are retired (their stored names fold onto Forge, Nous or
Graphite on read, and stars survive the rename). Forge is cooling steel and ash
around one ember highlight: neutral warm greys under a near-black page at night,
warm paper by day, with the ember spent on the primary, icons and the selected
row rather than on every border. Nous keeps GitHub's chrome and bright-blue
accent; its night palette is seated on the page-darkest ladder, so the page takes
GitHub's darkest ink, the cards step up, and the rail sits between them. Its day
neutrals are re-seated to Forge's depth, so the two light themes read level
instead of Nous looking washed out beside Forge. A theme with only one palette —
an installed theme, since every shipped one has both — is wearable in the palette
it has; when the switch asks for the palette it does not have, the window hands
itself to the fallback theme, **Nous**, in the requested mode. The day/night
control in the title bar switches the palette; hovering or focusing it opens the
starred-theme quick menu, which is the same list this page curates. A theme
colours the app's surfaces and its own borders, but the sidebar's three section
dividers are app chrome: they stay 1px of neutral gray — a lighter gray in day and
a darker one at night — in every theme, so changing theme never changes how the
sidebar's groups are separated. They are drawn as hairline borders, so a display
scale of 125% or 150% keeps each one a single device pixel instead of letting a
fill spread over two.

Under the grid, **Install a theme** takes a Forge theme JSON file — *the shape this
app and Hermes Desktop share* — with **Choose file…**. An installed theme arrives
starred, so it is in the quick menu immediately; installed themes are listed under
**Installed** with **Remove**. A file that is not JSON, or not a valid theme, is
refused with the reason naming the field that failed.

**Composition** sits between Background and Layout: small widgets a theme places on the page or the rail — a count, a bar or a quick action, in the page's top band, its foot, the rail's top and foot, or a page orbit layer. The vocabulary is closed and data-only: `badge`, `meter`, `quickAction`, `avatar`, `list`, `clock`, `calendar` and `brief`. A `badge`, `meter` or `brief` reads one of the counts the app already holds (`domains.count`, `agents.count`, `decisions.count`, `goals.count`, `reviews.count`, `weekly.files`); an `avatar` shows your vault's initials, a `list` shows the first few area or goal names the vault holds (`domains.names`, `goals.titles`), a `clock` shows the operator's time (24h or 12h), and a `calendar` draws this week with today marked. A `quickAction` is a link to one of the app's own routes (`home`, `goals`, `projects`, `data`, `notes`, `automations`), never a URL. Everything names a tone, never a colour; nothing in a composition is markup, CSS, an image or a new data source. Three layouts ship: **stack** (a wrapped row in reading order), **grid** (the theme names 2 or 3 columns) and **polar** — a ring, top first and clockwise, that only the page orbit region may use. A ring action is a plain tabbable link: Tab walks the ring in drawn order, the orbit is announced as “Quick actions”, and there is no drag, animation or keyboard trap (so reduced motion has nothing to stop). This section appears only when the worn theme carries a composition: **Hide widgets** stops them without touching the file (marked as yours), and **Reset to theme** hands them back. A composition rides the same preview/Keep/Revert gate as the theme file it arrived in. A theme with no composition — every theme before R4 — shows nothing here.

**Scene** sits between Material and Background: the decoration behind the shell. Its **Sky** row lists the six bundled procedural skies — `Plain`, `Starfield`, `Orbit`, `Aurora`, `Horizon` and `Mesh` — and **Intensity** sets how lively the chosen one runs (`Calm` / `Default` / `Lively`); a theme picks both, your pick here outranks it, is marked as yours, and **Reset to theme** hands it back. The six presets are drawn by the app from a closed vocabulary, so a drawn sky ships no image and no stylesheet: it sits behind a palette scrim so text keeps its contrast, and `prefers-reduced-motion` stops it dead. The same section names the page's decorative edge (`None` / `Hairline` / `Double` / `Halo`) and how the page's cards are drawn (`Theme` / `Outline` / `Raised`).

**Background** sits between Scene and Composition: a picture of your own behind the shell, and how much of the backdrop the two panels let through. **Choose picture…** opens a file picker for a PNG, JPEG, GIF or WebP, and the app copies it into the app profile's `backgrounds/` folder — never the vault, and never a path to the original, so the app keeps its own copy. While a picture is set it replaces the drawn sky across the shell: **Fit** is `Cover`, `Contain` or `Tile`; **Position** is `Center`, `Top` or `Bottom`; **Dim** is `None`, `Soft` or `Strong`; **Blur** is `None`, `Soft` or `Deep`. **Replace…** swaps the file and **Remove** takes the picture away. Below them, **Sidebar** and **Chat bar** shade the panels: `Solid` paints the panel fully, as before, `Heavy`, `Medium` and `Light` shade it step by step, and `Clear` lets the whole background show through. The shading applies to whatever backdrop is set — the picture or the drawn sky — and the window strip stays chrome. `Clear` shows the picture at full strength; if a bright picture makes a panel's text hard to read, raise **Dim** or pick a shade above `Clear`. Your picks here outrank the theme's and are marked as yours; **Reset to theme** hands the whole background back — the picture and both shades — or, when the theme names none, its drawn sky. A picture that has gone from the profile falls back to the drawn sky. A theme can name a picture too, and so can the companion — its `store_background_picture` tool copies a picture out of the vault into this profile's `backgrounds/`, and `write_theme` names it — but a theme only ever names a file already stored here, and your pick here still outranks it.

**Layout** sits under the skin grid: where the wing switcher (`Rail top`, `Titlebar left`, `Floating left`, `Hidden`) and the area lens (`Titlebar centre`, `Sidebar rail`, `Below titlebar`, `Bottom centre`, `Floating bottom right`, `Hidden`) live, what the wing switcher looks like (`Labels` / `Initials` / `Icons`), and a frame choice `Pill` / `Bare` for the area lens — bare drops the dock's pill, and its border and shadow with it, so the rows are the whole control — how wide the sidebar is (`Narrow` / `Default` / `Wide`), how it sits on the left (`Left` / `Floating` — a rounded card on the left with breathing room beside the page so nothing is covered), where the chat dock sits (`Left` / `Right`) and how tall the window strip is (`Compact` / `Default` / `Tall`; on Windows and Linux `Compact` cannot go below the caption strip the system draws). A theme file proposes all of it; your pick here wins, is marked as yours, and **Reset to theme** hands it back. `Hidden` is real — the preview bar, the Settings entry and the window controls are never hidden by a theme, so there is always a way out. Full-screen chat (`Ctrl+Shift+F`, or the dock's bottom-bar control, or the layouts picker's **Full agent** card) works in every placement: with the rail floating it starts at the card's trailing edge, and leaving it puts the rail and the dock back on the exact boxes they had.

**Area lens** sits under Layout: the lens's shape is a component a theme can set, and this row is your own pick of that shape. Six major modes ship: **Life mark** (the default — a round **LIFE** button in the centre with area names on either side; in the title bar the row spells every area name in full, divides neighbouring names with a hairline, and lets the **LIFE** circle stand a little larger than the row and hang over the page's top edge), **Named strip** (**LIFE** first in one row of chips), **Initials** (centred **LIFE** circle with each area as its initial letter), **Icons** (compact icons for **LIFE** and each area), **Stack** (vertical column anchored at the top-left of the page by default with **LIFE** on top), and **Dropdown** (one rectangular block at the top-left of the title bar showing the active area; click to open a dropdown menu). Under **Area lens** you can also set **Location** (**Top left**, **Top center**, **Top right**, **Bottom left**, **Bottom center**, **Bottom right**), choose mutually exclusive **Area marks** (**None**, **Colored dots**, **Icons**, or **Colored icons** — dots and icons are never combined), and customize **Area icons** (default icons are pre-assigned per area and can be swapped to any icon from the catalog). It writes `chrome.domainPicker` as data, never code. Your pick here outranks the theme's, is marked as yours, and survives the file being kept, swapped or removed; **Reset to theme** hands it back. Where the lens sits, and whether its dock is a pill or bare, stay in Layout. The [Customizations](./37-customizations.md) page describes the modes, options and the studio's **Components** section in full.

**Agent picker** sits beside Layout: the chat dock's who-answers control is a component a theme can shape, and this row is your own pick of its shape. **One mark** (the default) is the answering agent's mark and a chevron, its roster in a menu; **Named chip** is the same trigger with the agent named; **Quiet stack** puts both marks on a row under the composer, one hairline each, one click to switch; **Side rail** moves the marks to a slim vertical strip on the chat dock's outer edge, leaving the composer clean; **Custom** is your own combination of four closed axes — **Roster** (`Menu` / `Inline` / `Rail`), **Labels** (`None` / `Agent` / `All`), **Ring** (`Accent` / `Hairline`) and **Size** (`Compact` / `Default` / `Large`). It writes the same `chrome.agentPicker` a theme file can — a mode name, plus the axes for a custom recipe — and it is data, never code: the app reacts only to modes and values it already knows how to draw, so a theme can never ship a component. Your pick here outranks the theme's, is marked as yours, and survives the file being kept, swapped or removed; **Reset to theme** hands it back. The [Customizations](./37-customizations.md) page describes the modes, the axes and the studio's **Components** section in full, and its own **Components** panel carries a quick card for the same override — the mode on the card's face, the four axes behind it — for the operator working on themes rather than in Settings. This section stays the full panel: every mode and every axis in one view.

**Material** sits directly under the theme grid: six segmented controls — Radius, Elevation, Type scale, Density, Motion and Backdrop — that pick the named steps the shell was built against. Density is a real spacing ladder: page margins, the rail's rows and the dock's transcript all move with it, because the shell reads one set of spacing tokens and no panel sets its own padding. A theme file proposes its own steps, but your pick here always wins, is marked as yours, and survives swapping, keeping or removing the theme. **Reset to theme** hands the axes back to whatever theme is worn.

**Theme files** are a narrower, more structural thing than a skin. A theme file
lives in the app profile's `themes/` folder — never in the vault — and can move
the wing switcher and the area lens between placements, choose whether the
area lens's dock wears its pill frame or a bare one, and set the radius family,
density and motion. The companion can write one for you, or you can drop
a `.json` in that folder. A new or changed file is worn for ten seconds as a
**preview** with **Keep** and **Revert**; if you do nothing it hands the window
back by itself. A fresh profile also starts with three bundled **preset** themes
beside **Default** — *Paper Trail* (daylight editorial), *Control Room*
(dense instrument panel with inline compact agents) and *Observatory*
(floating rail, translucent orbit sky, haloed canvas, side-rail agents, focused
review ribbon and titlebar telemetry) —
copied into the folder on first run so you can see the whole ladder without
asking an agent for anything. Each carries a **Preset** chip on the
**Customizations** page; they are normal files from then on, and if you Remove
one, it stays removed. The **Customizations** page (route `/customizations`;
its former `/extensions` address redirects there) is the primary studio for
switching full themes, adjusting palettes and components, saving modified looks
as reusable themes, assigning per-area themes, or co-designing with your
companion, while Settings → Appearance remains the full granular reference
panel. The **Theme files** list on this page shows every file the app
could read, with **Try** (enter the preview again), **Keep** (wear it from now
on), **Kept** on the file you kept, and **Remove** (two presses: Remove →
Remove?). **Open folder** opens the profile's `themes/` folder and **Export
current theme** saves the palette, material and chrome you are wearing as one
JSON file you can share. A file whose placement is not one of the declared
values, or whose palette fails WCAG AA contrast, is refused with the field — or
the failing colour pair — named. Every save made from the **Customizations** page can
be stepped back through that file's **History** there, and a file can be brought
in from disk with **Import from file**. The division between the two surfaces is
deliberate: **Appearance is your own override layer** — a pick made here outranks
the theme, is marked as yours, and survives the file being kept, swapped or
removed — while the **Customizations studio authors the file** itself (its chrome,
material, scene, palette, composition, the area lens's shape and the agent picker's mode). The two stack;
they are not unified.

Theme, skin, starred list and installed themes are stored in the window's local
storage, not in the vault: they are this installation's look, and they do not
travel with the folder. The name of the kept theme file is stored in the app
profile instead (`theme-state.json`), because the companion's theme tools run
outside the window and must see the same answer.

## Keyboard

**Keyboard shortcuts** — *Keys for moving around the studio*. The page lists
sixteen movements in five groups; the dock's **Keyboard shortcuts** reference
shows the same table and is the other editor.

- **Wings** — **Go to Home** (`Mod+1`), **Go to Define** (`Mod+2`), **Go to
  Plan** (`Mod+3`), **Go to Execute** (`Mod+4`), **Go to Review** (`Mod+5`),
  **Next wing** (`Mod+PageDown`), **Previous wing** (`Mod+PageUp`).
- **Pages** — **Next page** (`Mod+Shift+PageDown`), **Previous page**
  (`Mod+Shift+PageUp`), **Back** (`Alt+←`), **Forward** (`Alt+→`).
- **Panels** — **Toggle sidebar** (`Mod+B`), **Toggle chat** (`Mod+J`),
  **Toggle full-screen chat** (`Mod+Shift+F`).
- **Chat** — **Archive chat** (`Mod+Shift+A`), archiving the chat in front (a
  pinned chat is left alone — unpin it first).
- **Surfaces** — **Open settings** (`Mod+,`).

**Change** puts a row into *Press keys…*, and the next combination with a real key
saves at once. Escape cancels; Backspace or Delete clears the movement to
**Unassigned**; a changed row shows its default and a **Reset**; the footer counts
your changes and offers **Restore all defaults**, disabled until something
changes. Refusals print in the alert banner and leave the row recording: a
combination the app or system owns, a key another movement already answers to (the
refusal names it), and a key that cannot be bound at all. The keyboard icon in the
dock's bottom bar opens the same table as a dock surface, with a pencil on each row
that records in place; **Back to chat**, or a second press of that dock-bar button,
returns to the thread (a collapsed dock is reopened from its floating mark first).

`Mod` is Ctrl on Windows and Cmd on a Mac. Only your changes are written, to
`localStorage` under `lifequest-keyboard-shortcuts`; setting a movement back to
its default removes its entry. The bindings are per installation, not inside the
vault, so they do not travel with a copied vault folder.

## Chat display

**Chat display** — *Text size and line spacing in the chat dock*. This tab sets how
the agent's prose is drawn in the right-hand dock. It is window storage, not vault
storage: a big monitor and a small laptop want different reading sizes for the same
vault.

- **Text size** — **−** / value / **+** walks the dock's type between **80%** and
  **200%** in 10-percent steps; the number in the middle is the size the dock wears
  now. **Reset** puts the size back to **100%** and the line spacing back to 1.5.
- **Line spacing** — **Tight** (1.3), **Normal** (1.5, the shipped default),
  **Relaxed** (1.75) and **Double** (2.0); the active one is pressed.
- **Zoom range** — a read-only row naming the 80%–200% range and repeating that the
  size above is the one in use.
- **Preview** — the dock's own reading measures, redrawn at the chosen size and
  spacing, so the setting is judged on the text it changes rather than on a sample.

The same two values are reachable from the dock itself. **Ctrl/Cmd and the mouse
wheel** over the dock step the size, and **Ctrl+=**, **Ctrl+-** and **Ctrl+0**
step it (or reset it) from anywhere, including while this sheet is open, so the
preview moves with the keys. The combinations are reserved in the keyboard table,
so no movement can be bound over them.

The dock's bottom bar carries a **Chat display settings** button (the Type mark)
that opens a **Chat display** page inside the dock with the same two controls —
text size with **−** / percent / **+** / **Reset**, the line-spacing options and a
live preview — without taking the operator off the page they are working on. It
edits this tab's window-local pair, so a change made there is what this sheet
shows the next time it opens, and one made here is what the dock page wears. A
second press of the button, or **Back to chat**, returns the dock to the thread.
This tab remains the full page and is still reachable from the Settings sheet. See
[Companion](./24-companion.md) for the dock's own controls.

## Composer

**Composer** — *How the message box sends*. One row, **Send with**, holds a
segmented control with two choices:

- **Ctrl/Cmd+Enter** — the default. Enter breaks the line; Ctrl/Cmd+Enter sends
  the message.
- **Enter** — Enter sends the message and Shift+Enter breaks the line.
  Ctrl/Cmd+Enter still sends, so the older habit keeps working.

A choice takes effect at once; there is no Save button. While a turn is already
running, the same send key steers that turn instead of starting a second one. The
setting is window storage — `localStorage` under `lifequest-composer-send-key` —
so it survives a restart on this machine and does not travel with the vault
folder.

The choice reaches the chat message box only. Notebox and the signal/chain
capture keep logging with plain Enter and breaking the line with Shift+Enter
whatever is chosen here; see [Notebox](./15-quick-notes.md) and
[Companion](./24-companion.md).

## Areas

**Areas** — *Activate an area to filter the app. Life shows everything.* This is
where the seeded locked areas are revealed, where areas are created, activated,
renamed, archived and deleted, and where the archive can be restored. The full
procedure, the exact confirmation titles and the lock rules are on
[Areas](./05-areas.md).

## Vault

**Vault** — *Identity and location on disk*.

- A read-only block shows the open vault's **Name**, **Id** and **Path**.
- **Vault folder** — *Point LifeQuest at another vault folder on this computer — a
  second vault, or the one you meant to pick. The new vault's files load in place;
  nothing is moved or deleted.* The button is **Change folder…** (shown as
  **Opening…** while it works).
- **Week starts on** — **Monday** or **Sunday**. It is disabled once weekly review
  or planning files exist, with the reason *Cannot change while weekly review or
  planning files exist.* The choice is a vault setting
  ([LAWS/REVIEWS.md](../../LAWS/REVIEWS.md)).

Below that, **Books** — *Export a git-portable JSON of area tables. Restore
replaces the live SQLite book from books.json.* Each live area gets a row with
**Export books** (writes `data/books.json`, reporting *Exported books for
<area>.*), a **Allow restore** toggle that arms the destructive control, and
**Restore books**, disabled until the toggle is on. A restore disarms itself when
it completes; it is explicit and confirmed, never an automatic Git hook
([LAWS/DATABASES.md](../../LAWS/DATABASES.md)).

Recent vaults are not listed here; they are on the welcome screen and in the
rail's **Switch vault** dialog. See [The vault](./04-the-vault.md).

## Hermes

**Hermes** — *The companion and the agents this vault runs on*. This tab holds
the companion itself and the vault's own agent choice:

- **MCP doors** first, because the two loopback addresses are what you come to the
  page to copy: **Local** (`http://127.0.0.1:8643/mcp` by default) and **Invite**
  (`http://127.0.0.1:8646/mcp`), each with its own bind error. With no vault open
  it says *MCP doors are closed — open a vault to expose the Life Map store.*
- **Connection**: the status line (`Ready · <api url> · started by LifeQuest` or
  `attached`), or the problem — CLI missing, port busy, gateway exited with the
  CLI's own words, Hermes too old, key rejected, disconnected — with any model
  warning under it. When Hermes is ready, one-line facts name the **CLI**,
  **Profile** and **API**. **Recheck** re-runs the connection; **Open profile
  folder** opens the profile (Hermes only). The profile is part of the vault's
  agent binding, so a vault's Hermes agent is chosen in **Agents in this vault**.
- **Agents in this vault**: the vault's own agents. The **Pi** card is always
  there and says it is built in and available in every vault; **Use Pi** makes it
  the answering agent. The **Hermes** card says *This vault has no Hermes agent*
  until one is added, and offers **Create a new agent for this vault** (a fresh
  Hermes profile, seeded on first use, with its own memory) or **Use an existing
  agent…** (an installed profile, with a warning naming the other vaults it works
  on, because memory, skills and knowledge are shared). A bound Hermes agent shows
  its profile name and offers **Use Hermes**, **Change agent** and **Remove from
  this vault** (the vault falls back to Pi; the profile stays on disk). Switching
  is fast and does not take the studio away.
- **Agents by area**: each agent's custom profile picture (**Choose picture** /
  **Change picture** and **Reset**, stored in the app profile) plus its **Shown in**
  and **Default in** chips. No areas selected means every area; a narrowed agent is
  absent from the dock's switcher outside its areas, not greyed; the default for an
  area is selected when you enter it. The scopes live in the vault's `settings.json`
  under `agentScopes`.
- **Built-in endpoint** (Pi only): **Endpoint**, **Model**, **Name** and **API
  key**, then **Save and connect**. A local server needs no key; the key is sealed
  by the OS, never written into the vault, and kept for the session only on a
  machine with no keyring. The key belongs to the endpoint it was entered for, so
  changing **Endpoint** clears it, and a remote endpoint must be `https`.
- **Chat behaviour**: **File implied changes** — *When a chat proposes a doctrine,
  library, goal, or day-template change, file one pending Decision. The vault
  changes only when you approve it.* On by default. **Database writes** is a
  read-only row explaining the split: *A new database, a new row, or a batch of new
  rows is written as soon as you agree to it in the chat. Changing or deleting data
  that already exists still waits for your approval in Decisions.* The old
  **Apply assistant inserts immediately** allowlist is retired.

There is no base-URL field, no API-key field, no **Test connection** button and no
model picker for Hermes: its endpoint is the profile's own gateway, its model the
profile's pinned one, its credential the profile's `.env`, never the vault
([LAWS/SECRETS.md](../../LAWS/SECRETS.md)). See [Companion](./24-companion.md) and
[Agents](./25-agents.md).

## Phone

**Phone** — *A draft queue, the live work, and a companion chat on your phone*. This tab turns the
phone client on and pairs a phone; [Phone client](./38-phone-client.md) is the
operator guide for the other end of it. The phone can read pending decisions, open goals, projects, and tasks, answer a pending decision, and message the companion through this door. It still cannot post money or open the ledger.

- **Phone access** — off by default. Turning it on binds the loopback door on
  `127.0.0.1:8647`; the row underneath shows the door's address, or the error that
  stopped it binding (a taken port, for instance). Off means nothing listens.
- **Phone address** — the `https://` origin your phone reaches this door on. The
  app refuses a plain `http://` address and anything with a path, because a phone
  app over http cannot install to the Home Screen or cache its shell. Expose the
  door with `tailscale serve --bg http://127.0.0.1:8647` (never `tailscale funnel`,
  which publishes it to the internet).
- **Pair a phone** — mints a one-time 8-character code with a QR and a five-minute
  countdown. Scan the QR with the phone's camera app, or type the code on the phone.
  **Cancel** discards it.
- **Pinned metric** — **Net worth**, **Spent this month**, **Received this month**,
  or none. The phone shows that one number and its age; it cannot open the ledger.
- **Paired phones** — each phone's name, when it paired, when it was last seen, and
  **Forget**, which revokes it immediately.

A draft queued on the phone is *not* a transaction: it appears above the dock's
message box, and the companion posts it only after you confirm it in chat. Phone
access and the address belong to this machine; the phones and the metric pin
belong to the vault, so another vault starts unpaired.

## Voice

**Voice** — *On-device speech recognition (TinyASR) and local streaming speech
synthesis (NeuTTS Mini 1)*. Models, runtimes, cloned voices and preferences live
in the app profile (`userData/voice-models/` and `userData/voice-settings.json`),
never in the vault ([LAWS/VOICE.md](../../LAWS/VOICE.md)).

- **Speech to text (TinyASR)** — status banner, dictation language, phone
  voice-note mode, language packs and WAV test. Apache-2.0 packs (~32–39 MB)
  download on demand from Telegram's public Hugging Face repository (~1.9 MB
  Silero VAD once); the WebAssembly runtime lazy-loads in a background worker
  thread on first dictation and unloads after 5 minutes idle so studio startup
  is unaffected.
- **Dictation language** — picks the active language inside the installed pack;
  the chat composer's microphone button streams live speech into the draft with
  the active area and page passed as context hints.
- **Phone voice-note transcription** — chooses between **Auto** (local TinyASR
  first for WAV recordings, falling back to the companion API), **Local only**,
  or **Companion API**. Raw audio is always preserved alongside its transcript
  ([LAWS/PHONE.md](../../LAWS/PHONE.md)).
- **Test local transcription** — transcribes a local `.wav` file directly from
  Settings and reports speed and duration.
- **Text to speech · NeuTTS Mini 1** — a status banner shows **Not installed**,
  **Ready · NeuTTS Mini 1**, or **Worker binary missing**. The native
  out-of-process `neutts-worker` is built with telemetry compiled off and spawned
  with `NEUTTS_TELEMETRY=0` / `DO_NOT_TRACK=1`; it lazy-loads on first read and
  unloads after 5 minutes idle.
- **Hugging Face token** — NeuTTS Mini 1 is a gated model: accept its terms at
  `huggingface.co/neuphonic/neutts-mini-1` and paste a read-only token. It is
  stored encrypted in OS secure storage (`secrets.json`, never the vault), bound
  to `https://huggingface.co`, only sent through the sealed `secretFetch`
  transport, never shown back in the window, and **Clear token** removes it.
- **Models** — **Download NeuTTS Mini 1 (~80 MB)** fetches the Q8 backbone,
  decoder and `SHA256SUMS`, verifies every SHA-256 digest before installing into
  `userData/voice-models/neutts-mini-1/`, and refuses tampered files. The
  optional **Voice cloning encoder (+50 MB)** adds the encoder; **Remove models**
  deletes the installed weights and stock voice encodings.
- **Voices and speech** — pick one of the 20 stock voices or a cloned voice,
  choose the spoken language (`en`, `en-GB`, `fr`, `de`, `es`, `pt`, `it`, `ko`,
  `zh`, `ja`), flip **Auto-speak companion replies**, and press **Test voice** /
  **Stop**. Playback runs in Web Audio at 24 kHz (gapless streaming, compatible
  with `media-src 'none'`), and **Stop** or starting dictation cuts it off
  immediately so the microphone never records the speaker.
- **Clone a voice** — once the cloning encoder is installed, enter a voice name,
  the exact transcript and a clean 5–8 second WAV, then **Create voice**. NeuTTS
  quality warnings are shown verbatim, and cloned voices are listed with
  **Delete**. Encodings and metadata live under
  `userData/voice-models/neutts-mini-1/custom-voices/`.
- **Read aloud in chat** — assistant messages carry a quiet **Read aloud / Stop**
  control beside Copy in the message actions; the reply is stripped of markdown,
  code blocks and URLs and streamed sentence by sentence. See
  [Companion](./24-companion.md).

## Agent

**Agent** — *The system prompts and skills your companion is given*. This tab is a
read-only answer to "what is my companion being told?", in the order the model
receives it:

- **Re-read** (shown as **Reading…**) fetches it again.
- **System prompt**: the profile's `SOUL.md` with its file path, badged
  **LifeQuest seed** when the app wrote it or **Edited by you** when your own words
  are left alone.
- **Per-turn instructions**: the text appended to every chat turn, with the current
  **Area lens** (Life when no area is chosen), the **Dashboard board** and whether
  it is locked, and whether implied-change filing is on or off.
- **Skills**: the library the companion may read, counted, split into **LifeQuest**
  and **Hermes library**. Each row shows its name, category, use count (*used N×*
  or *not used yet*), **pinned** or **yours** marks where they apply, and its path.
- The profile path is repeated at the foot. The values change with the page and
  lens you are on, so re-read after a switch if you are checking what the companion
  would be told.

## Review

**Review** — *When each review opens*. The Review wing's five cadences do not
become available at the first instant of their period; each has a window, and
this tab is where you change it. There is a row for **Daily review**, **Weekly
review**, **Monthly review**, **Quarterly review** and **Yearly review**, each
with two controls:

- **Days before the period ends** — a whole number from 0 to 60. `0` means the
  period's own last day; `1` the second-last day; `6` a week before the end.
- **Opens at** — the local wall-clock time, `HH:MM`.

Under each row, a one-line preview states the result, for example *Opens each day
at 18:00.*, *Opens on the week's last day at 08:00.* or *Opens 1 day before the
period ends, at 00:00.* The shipped defaults are: daily `0` at `18:00`; weekly
`0` at `08:00`; monthly `1` at `00:00`; quarterly `2` at `00:00`; yearly `6`
(25 December) at `00:00`. For the weekly cadence the "last day" follows the
vault's **Week starts on** setting in the Vault tab.

**Save review windows** writes the whole set to the vault, and **Restore
defaults** puts the shipped values back in the fields (press Save to apply). An
invalid day count or a malformed time is refused in the error banner and nothing
is written. Until the window opens, the Review page shows the previous period
and **Next ›** stops there; the vault engine refuses a companion's write before
the window too, naming the opening time. The values live in the vault's
`settings.json` under `reviewAvailability`, so they follow the vault folder. See
[Reviews](./18-reviews.md).

## Questions

The tab is labelled **Questions**; its panel is **Chat questions** — *Saved
prompts offered when you start a new chat*.

1. Write the question in **Question or prompt** (up to 600 characters).
2. Choose where it appears in **Show it in**: **Everywhere**, a wing, an unlocked
   area, or a page.
3. Press **Add question**. It now appears in the chat dock's empty thread under
   **Start with a question**, and clicking it sends it as the first turn.

**Saved questions** shows the count and each question with its scope label (for
example *Review wing*, *Health area*, *Dashboard page*), plus **Edit** and
**Delete**. Editing reopens the question and its scope with **Save** and
**Cancel**; an archived area stays selectable for a question already pointed at
it. The list is stored in the vault's settings file, so it follows the vault
between machines. With none it says *No saved questions yet. Add one above to see
it in the chat composer.* The empty prompt is refused with *Write the question and
choose where it should appear.*

## Decisions

**Decisions** — *How the inbox interrupts you*. Two switches, both on by default:

- **Open for a new decision** — *The inbox opens over the page the moment the
  companion files a proposal, so it can be approved without leaving what you were
  doing. Decisions already waiting when the app starts do not open it: they were
  not filed while you were working.*
- **Close after the last decision** — *Answering the last pending proposal closes
  the inbox and hands the page back exactly where you left it, so approving the
  queue does not leave a sheet covering the work you went back to.*

Both are written to the vault's settings file, so the preference follows the
folder rather than one window. See [Decisions](./23-decisions.md).

## Updates

**Updates** — *LifeQuest v0.4.4 · checked from GitHub Releases*. It reports what
the release feed last said: *Checking GitHub for a newer release…* while a check
runs; *LifeQuest X is downloading (you are on vY).* / *downloaded — restart to
update* when a newer release exists, plus **Release page** and **What's new**
buttons; *Up to date — vY is the newest release.*; or the error when the feed
could not be read. **What's new** opens the full **Here's what's new** sheet for
the running build (or the release on offer) at any time — the way back after the
post-update panel is dismissed. The app never claims to be up to date when it
could not check.

**Check now** (shown as **Checking…**) re-reads the feed by hand instead of
replaying the session's answer. The app asks at launch and then once an hour while
it is open. The check is anonymous and stores nothing. The version badge at the
top of the rail is the other manual check. See [Updates](./27-updates.md).

## Developer

**Developer** — *The bench: switches and the studio's own identity*. It holds one
switch, **Preview the update badge**: *Makes the build number under the rail's
lockup glow, and opens the upgrade popup from it, as if a newer LifeQuest had been
published. Nothing is downloaded: the preview carries no installer, so the
popup offers the release page instead.* The switch persists (it is stored locally)
and is off to begin with. The note under it says which state you are seeing: the
preview alone (a non-existent **v9.9.9**), a preview shadowed by a real release the
feed is offering, or the feed's own answer. **Updates** always reports the real
feed, and a real release outranks the preview.

Below the switch, the page holds the **Logo** bench: the four LifeQuest lockups —
**Modern**, **Athletic**, **Classic** and **Minimal** (the shipped default) — as a
radio group of live previews. A press changes the mark the rail and the splash
screen wear immediately, and the pick is stored locally so it survives a restart
and is known to the splash before React loads. The three inks of the lockup (the
LIFE word, the Q emblem, the UEST word) are theme colours (`--life-color`,
`--icon-color`, `--uest-color`): they follow the active theme and the day/night
palette, and a theme file may override them (`colors.logoLife`, `colors.logoIcon`,
`colors.logoUest`).

## Rules and behaviour

- The tab order is fixed (15): **Appearance**, **Keyboard**, **Chat display**,
  **Composer**, **Areas**, **Vault**, **Hermes**, **Phone**, **Voice**, **Agent**,
  **Review**, **Questions**, **Decisions**, **Updates**, **Developer**. An
  unknown or missing `tab` value falls back to Appearance.
- The tab lives in the URL, so a tab is linkable. A tab change rewrites the query
  string in place (`replace`) rather than adding history, so the back button
  leaves the sheet instead of walking back through tabs. The sheet is not a page:
  the route keeps the page behind it mounted, and closing goes back one history
  entry rather than to a fixed route. It locks the page's scroll while open,
  portals itself to the window, keeps focus inside, and hands focus back when it
  closes.
- **Escape** unwinds one step: a settings search is cleared first, only an empty
  sheet closes. A confirmation dialog raised over the sheet takes Escape first.
- Settings that belong to the vault are written to `.lifequest/settings.json`
  (`weekStartDay`, `chatQuestions`, `decisionInbox`, `agentScopes`,
  `reviewAvailability`). **About me** is not here: it is a page in Documents,
  stored at `.lifequest/about.md`. Theme, starred
  list, keyboard bindings, the chat display (under `lifequest-chat-display`) and
  the composer send key (`lifequest-composer-send-key`) are window storage.
- The agent each vault uses is app user data: `vaultAgents` in
  `%APPDATA%\LifeQuest\recent.json` records the vault's Pi/Hermes choice and, for
  Hermes, the profile bound to it. Pi's endpoint, sealed key and transcripts are
  app user data too (`pi-endpoint.json`, `pi-endpoint.key`,
  `pi-sessions\<vault id>\`). None of them is written into the vault.
- API keys never enter the vault ([LAWS/SECRETS.md](../../LAWS/SECRETS.md)). The
  companion's own credential belongs to its profile; secrets the app stores for
  itself live in OS secure storage.
- Week start cannot be changed while weekly review or planning files exist
  ([LAWS/REVIEWS.md](../../LAWS/REVIEWS.md)); restore books is an explicit,
  confirmed action and never a Git hook ([LAWS/DATABASES.md](../../LAWS/DATABASES.md)).

## Tips and edge cases

- The gear is a link, not a menu: it opens the sheet directly. The quick theme
  menu lives under the day/night control in the same strip. An uncurated install
  has every theme starred, so the quick menu opens on the full set until you clear
  a star; if the menu is empty, it explains why and links to **Appearance**.
- `Ctrl+R` reloads the whole app, not the sheet, and returns to the same tab
  because the tab is in the URL. A cold start that opens `/settings` directly has no
  page behind it; closing the sheet falls back to the Dashboard.
- Installing a theme only adds it to this window's list. Uninstalling the one you
  are wearing leaves the app on Forge, the startup default.
- The Settings → Keyboard row for the Act wing is still labelled **Go to Execute**
  while the wing tab reads **Act**; the description names Projects, Daily Schedule
  and Act. The wing id, routes and stored scopes are `execute`, so the label
  follows the id.
- The **Database writes** row contains no control; the retired insert allowlist is
  ignored, not deleted, so an older settings file still opens unrewritten.
- A question scoped to an archived area still renders that area while you edit it,
  so opening Edit and saving does not quietly move the question elsewhere.

## Related

- [The studio](./03-the-studio.md)
- [The vault](./04-the-vault.md)
- [Areas](./05-areas.md)
- [Companion](./24-companion.md)
- [Phone client](./38-phone-client.md)
- [Decisions](./23-decisions.md)
- [Updates](./27-updates.md)
- [Security](./29-security.md)