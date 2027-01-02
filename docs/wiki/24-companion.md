# Companion

The companion is the agent that lives in the chat dock and does the thinking for
the studio. LifeQuest ships two: the built-in **Pi**, which runs inside the app
and needs only an OpenAI-compatible endpoint, and **Hermes**, an optional external
companion that runs as a Hermes profile on a gateway. A vault runs on one of them
at a time, and every chat belongs to the vault and the agent that made it: Pi is
every vault's default, and a vault gains Hermes only when you add a Hermes agent
to that vault. What remains in the studio is what only the studio can own — the
vault, the tools that read and write it, the locks, and the
[Decisions](./23-decisions.md) queue that reviews agent writes. See also
[Wiki home](./index.md).

## Where it lives

- The **chat dock** is the right-hand pane of the three-pane studio; the side
  switch in its bottom bar swaps it to the left. It is present on every page,
  collapses to a launcher mark, and its width is dragged with the divider between
  it and the page. **Full screen chat** in its bottom action bar, immediately
  after the **Notebox**, collapses the main page and gives the dock the workspace
  right of the rail — the rail and its **Chats** list stay — and **Mod+Shift+F**
  does the same from anywhere. The title bar carries no full-screen control; the
  dock's bottom action bar is the door. That bar is a card at the composer box's
  width, inset with a margin on every side and softly rounded, so it never runs
  wider than the field it belongs to.
- A vertical **agent switcher** strip stands in the composer's trailing margin: in
  the empty gutter beside the composer when the dock is wide, and just above the
  composer box when the dock is too narrow to hold it. One block per agent this
  vault has, offered in the area you are looking at.
- The **Chats** list is the middle of the rail, under the wing's pages and above
  the governed shelf. It lists every conversation of the vault and agent you are
  using.
- **Settings → Hermes** is the companion page. It leads with the **MCP doors**,
  then **Connection**, then **Agents in this vault**, then **Agents by area**,
  then the **Built-in endpoint** (Pi) or the Hermes connection facts, and last the
  **Chat behaviour** rows.
- The studio never waits for the companion. It opens on the vault's schedule,
  and an agent that cannot answer is a sentence in the **Chats** list with a
  **Companion settings** link — never a page that holds the app.
- There is no page route for chat. The dock is chrome, like the rail; its state
  (which chats are open, the pending attachments, the cards in context) belongs
  to the session, not to a file in the vault.

## What it is for

The companion runs the turn: it plans, calls tools, remembers, and streams tokens
back. The studio's job is to be the thing those tools act on. So a question typed
into the dock can read the vault, propose a document change, log an expense, or
build a dashboard card, and the transcript of that work lives with the companion
that made it — in the Pi session store, or in the Hermes profile that Hermes
Desktop also reads.

**Pi** exists so the studio works on a fresh machine: no Hermes CLI, no gateway,
no profile — an endpoint and a model name. **Hermes** is for an operator who
already runs Hermes, wants their memory and skills, and wants the same chat from
Hermes Desktop and other channels. The vault is the profile that is loaded, so the
agent is scoped to the vault: a new vault starts on Pi with no chats, and a vault
gains a Hermes agent only when you add one there. A Hermes agent is a Hermes
profile, and a profile carries memory, skills and knowledge — which is why a
fresh profile for the vault is the default, and reusing one that already works on
another vault is a separate, explicit choice.

## How to use it

### First run with the built-in companion

The app opens before Pi is configured, so a fresh machine is never held behind a
companion screen. With a vault open, the **Chats** list says **Choose a model for
the built-in companion.** and offers **Companion settings**; that link is the
setup form.

1. Open **Settings → Hermes → Built-in endpoint**. (The same form is on the
   companion page whenever Pi is the agent in front.)
2. Fill in the form: **Endpoint** (default `https://api.openai.com/v1`), **Model**,
   **Name** (the provider label, default `OpenAI-compatible`) and **API key**.
   A local server (Ollama, LM Studio, llama.cpp) needs no key.
3. Choose **Save and connect**. The button reads **Saving…** while it works.
4. The endpoint and model are stored in `%APPDATA%\LifeQuest\pi-endpoint.json`; the
   key is sealed by the OS and never written into the vault. On a machine with no
   OS keyring (including Linux when Electron falls back to its plaintext backend)
   the form says so and keeps the key for that session only. The key
   belongs to the endpoint it was entered for: changing **Endpoint** clears it, so
   type the new endpoint's key, and a remote endpoint must be `https` — plain
   `http` is accepted only for this machine or a local network address.
5. Pi answers, and the **Chats** list drops its notice. If no vault is open yet
   you are on the welcome page and can create or open one before this step —
   nothing waits for the companion.

### Add a Hermes agent to this vault

Every vault starts on **Pi** and nothing else. A Hermes agent is added to the
vault, not to the app, so the next vault you open does not inherit it.

1. Open **Settings → Hermes → Agents in this vault**. The **Pi** card is always
   there, marked active while the vault runs on Pi. The **Hermes** card says
   **This vault has no Hermes agent** until one is added.
2. Choose **Create a new agent for this vault**. The app creates a Hermes profile
   named after the vault (for example `lifequest-personal-1a2b3c4d`) the first
   time it is used, seeds its SOUL and MCP entry, and binds it to this vault. The
   new profile starts with its own memory: nothing from another vault is in it.
3. Or choose **Use an existing agent…** to bind a profile that already exists.
   Every installed profile is listed with the vaults it already works on, and a
   warning says that memory, skills and knowledge will be shared with them. This
   is the only way two vaults share one agent, and it is never the default.
4. The **Hermes** pill appears in the dock's agent switcher. Choose **Use Hermes**
   to make it the vault's answering agent; **Use Pi** goes back. A switch is
   instant: the studio is not taken away while the target boots, and the target's
   block wears a pending mark until it answers.
5. With Hermes selected, **Connection** shows the probe line and the read-only
   **CLI**, **Profile** and **API** facts, **Recheck** (it reads **Checking…**
   while it works) and **Open profile folder**.
6. There is nowhere in the app to type a Hermes gateway URL or API key. That
   profile's own `.env` holds the key, the app reads it in the main process, and
   the renderer never receives it.
7. **Remove from this vault** unbinds the agent and the vault falls back to Pi.
   The profile and its memory stay on disk, so you can add it back — to this
   vault or, explicitly, to another one.

### If the companion cannot start

- The app still opens. The **Chats** list carries the agent's own sentence (the
  model is unset, the endpoint refused the key, the gateway exited) and a
  **Companion settings** link, so the failure is never a wall between the operator
  and the vault.
- An automatically chosen **Hermes** that cannot start is replaced by **Pi** at
  boot and on vault open, without a screen in between. The rail says **Pi is
  answering.** and repeats the CLI's sentence; the Hermes agent stays bound to
  the vault, so **Use Hermes** in **Settings → Hermes → Agents in this vault** is
  the whole reconnection.
- A Hermes the operator picked deliberately inside the studio is never replaced
  behind their back: that switch keeps its own failure on screen until they
  choose Pi or fix it.
- `Recheck` in **Settings → Hermes → Connection** re-runs the active agent's
  probe. It does not move the app to another agent.

### Choose which agent answers where

1. **Settings → Hermes → Agents by area** lists each agent with **Shown in** and
   **Default in** chips.
2. **Shown in** is the visibility rule: **All areas**, or a set of unlocked areas.
   An agent scoped to other areas is simply absent from the dock's switcher in this
   one, not greyed out.
3. **Default in** is a subset of what it is shown in: entering an area with a
   default selects that agent for the dock.
4. The dock's **agent switcher** offers what is visible now; the active block wears
   the accent ring, and a switch still coming up wears a quiet pending mark.

### Open, start and close chats

1. The dock is open on launch. If it is collapsed, click the launcher mark on the
   edge of the page (its label is **Open Hermes chat** in every build).
2. Choose **New chat** in the Chats list, or the **New chat** button in the dock's
   bottom bar. A live blank chat is reused rather than piling up empty ones; an
   archived blank stays in the archived view and is not reopened.
3. Click a row in **Chats** to load that conversation. A middle-click on the row —
   or **Chat actions** then **Open in new tab** — opens a second tab beside the
   current one.
4. The **tab strip** leads the dock, above the name of the chat in front, and is
   drawn whenever the thread has a tab, even a single one. The chat's name sits
   under the strip as plain neutral-gray text — no box and no pencil — and the
   whole name is the **Rename chat** target: a click opens the rename field in
   place, a click anywhere outside it or **Enter** saves, and **Escape** cancels
   and keeps the old name. The tab menu's **Rename** opens the same field.
   While the field is open, a quiet **Name by job** chip offers a one-click
   title seeded from the page and active area (`Weekly review` on Review →
   Weekly, `Finance capture` in the Finance area on Notebox, `Notebox` under
   Life); it hides once the draft already matches, and clicking it writes the
   same durable title patch. The **Chats** row's **Rename** form offers the same
   chip. New chats are never auto-titled: an unnamed chat keeps showing its
   first question until the operator accepts a name or types one.
   The **+** right after the last tab (**New chat tab**) opens a fresh chat in a tab
   of its own. Drag a tab sideways onto another tab’s position to reorder the strip
   the way a browser reorders its tabs; the dragged tab lifts, swaps places live,
   and its new order is remembered with the strip. Pinned tabs stay in the leading
   band: a pin moves among the pins, and an unpinned tab dropped on the pins lands
   at the head of the unpinned tabs, never above them. Escape cancels a drag in
   flight and leaves the order as it was. Tabs are remembered per vault and agent:
   quit and reopen and every tab returns in the same order, with the chat that was
   in front still in front.
   A remembered chat that was archived or deleted in the meantime loses its tab.
5. **Each tab sizes to its name, then the strip scrolls.** With room, a tab is
   as wide as its chat's name — up to about three or four words, with an ellipsis
   past that — so short names keep short tabs and the slack falls after the plus.
   When the strip fills, the tabs compress, each keeping a floor of about three
   characters of its chat's name — with an ellipsis when the name is longer —
   beside its leading mark and its close **×**. At that floor the strip stops
   squeezing the tabs and scrolls sideways instead: the wheel scrolls it
   sideways, its own thin scrollbar drags it, and opening or switching to a chat
   scrolls that tab into view. Pinned chats lead the strip, their pin in the
   leading slot and their name beside it.
6. **A chat's leading mark says where it came from.** The same mark leads the
   chat's name in its tab and in its row in the **Chats** list. An ordinary
   chat's mark is invisible at rest; it becomes a pulsing dot while the chat
   works and an accent ring while the chat waits on your approval. A chat the app
   started instead wears a small icon for what started it at the start of its
   name: a task handed over with **Send to agent**, a review interview, a
   planning session, or an automation run. The icon takes the same pulse and
   ring, and it is remembered with the chat — per vault and agent, like the tabs
   themselves — so it survives a restart and a rename.
7. **Pinned chats are permanent tabs.** A pinned chat leads the strip as a tab
   whose leading mark is the pin and whose label is the chat's name, with no
   close control. Right-click an ordinary tab for **Pin**, **Rename**, **Archive** and
   **Delete**; a pinned tab's **Tab actions** menu offers **Unpin** alone. Close
   an ordinary tab with its **×**, a middle click, or **Ctrl+W** (**Cmd+W** on
   macOS). **Ctrl+Tab** steps to the next tab and **Ctrl+Shift+Tab** to the
   previous one, wrapping at the ends of the strip and working with the caret in
   the composer. They are Ctrl on every platform too: Cmd+Tab is the macOS app
   switcher.
8. Archiving the chat in front closes its tab and brings its neighbour forward. If
   it was the last open chat, the dock stays on the thread and opens a blank
   **New chat**, so an archive never throws you out of the dock. Archiving a chat
   also marks any task linked to that chat **Done** when no other active
   (unarchived) chat is still linked to it.
9. **Delete** asks first: "Delete "<name>"? Its messages leave Hermes everywhere,
   and this cannot be undone." Deleting an abandoned chat removes its link from
   any tasks without marking them **Done**. Renaming, pinning and archiving are
   durable flags on that companion, so its other surfaces see them too.
10. **Linked tasks & inline task proposals.** When a chat is linked to one or
    more Task Manager cards, its row in the left **Chats** sidebar and its tab
    in the top tab strip show a compact task indicator at the leading left edge
    (in the leading mark slot, or immediately after an additional origin/platform
    or pin icon, with a count when multiple tasks are linked, tinted by task
    state), while unlinked chats stay plain.
    Inside the dock, a quiet **Tasks** strip appears beneath the tab bar
    showing each linked task and its status — clicking a pill opens that card on
    the Task Manager. When an ordinary conversation turns into concrete actionable
    work (excluding review interviews, automations and quick Q&A), the companion
    surfaces a lightweight inline proposal card under its reply (**Link & start**
    / **Create new instead** / **Add & link** / **Dismiss**) without filing into
    the global Decisions inbox or triggering **Needs you**. If you explicitly ask
    the companion to start or record a task, it creates or links the card directly
    in **In-progress** with no confirmation step.
11. **Give the chat the workspace.** Choose **Full screen chat** in the dock's
   bottom action bar, immediately after the **Notebox**. The main page collapses,
   the chat takes the workspace right of the rail, and the rail with its chats
   list stays; the control now reads **Exit full screen chat**. **Mod+Shift+F** is
   the shortcut from anywhere; the title bar carries no second door. The mode is
   session-only — it resets on relaunch, and collapsing the dock leaves it and
   brings the page back. Walking to another page — a page row in the rail, a
   wing tab, or a page shortcut — also leaves it and opens that page, while the
   row of the page already in front leaves the mode on. A sheet (Settings, the
   Decisions inbox) sits over the page rather than replacing it, so it leaves the
   mode alone.
12. **A chat lives in the vault, not only in the agent.** Every turn the chat
   finishes is written to `.lifequest/sessions/<chat id>.jsonl` as it settles, and
   opening a chat reads that file before it asks the agent, so closing Hermes,
   restarting the app or switching agents does not lose a conversation. A prompt
   you line up to run next is written down before it is sent: quit and reopen and
   it is still in the composer's queue.
   Under the chat's name is one quiet line naming the agent in front — **Pi** or
   **Hermes** — and, when it has something to say, what the chat is doing:
   **Working**, **1 queued**, **Needs you**, **Offline**, or **Cannot resume**. A
   chat that is simply ready shows only the agent's name. **Needs you** counts the
   pending Decisions this chat filed; answering one from the turn card or the
   Decisions sheet clears it live, and a chat with more than one shows the count.
   The **Chats** list carries the states that want you: a queued count, **Needs
   you** on a row whose chat has a pending Decision (whether or not that chat is
   the one open), and **Cannot resume** on a row whose saved history the vault
   refuses to read.
   **Cannot resume** stops the chat rather than starting an empty one on top of
   its history: the composer refuses to send and offers two exits. **Resume** moves
   the damaged file aside — it is kept, never deleted — and rebuilds the chat from
   the agent's copy; the turns it recovers are written back into a fresh file. **New
   chat** leaves the damaged file alone and starts a new conversation. If the vault
   only refused to save a turn (a read-only folder, for instance), one line above
   the composer says the chat is not being saved instead.

### Search and the archive

1. The **Chats** header carries **Search chats** and **View options** beside the
   title. Search replaces the header with a field; the cross, a press outside it,
   or Escape (**Close search**) hands the header back.
2. **View options** chooses how archived rows appear: **Hide archived** (the
   default working list), **Show archived** (live chats, then a greyed band tagged
   **Archived**), or **Only archived** (the archive alone).
3. An archived row cannot be opened while it is archived. Its row menu offers
   **Unarchive**, which writes the durable flag back.
4. Pin and archive also appear on the row itself on hover (or keyboard focus):
   archive first, pin rightmost. A pinned row shows a filled pin at rest, and has no
   archive control — unpin first. **Mod+Shift+A** archives the chat in front from
   the keyboard, with the same rule: a pinned chat is left alone.

### Talk to it

1. Type in the field placeholdered **Message Pi…** or **Message Hermes…**.
   **Enter** starts a new line; **Ctrl+Enter** (**Cmd+Enter** on macOS) sends.
   Settings → **Composer** can make plain Enter send instead; Ctrl/Cmd+Enter
   keeps sending in either mode.
2. While a turn runs the send control becomes **Stop this run** and the transcript
   shows a live status line such as **Working… 6s · reading the note**. The field's
   placeholder becomes **Steer the turn that is running…** — or **Queue a message
   for the next turn…** on a chat continued from another surface.
3. To add to a live turn, type and choose **Steer** — the words go into the run that
   is already working. To line a message up behind it, choose **Queue**; queued
   rows appear under the composer labelled **Queued**, each with **Remove queued
   message**. Ctrl/Cmd+Enter steers while a turn is running (plain Enter does too
   once Settings → **Composer** makes it the send key); on a chat continued from
   another surface **Steer** is disabled and the follow-up is queued instead — see
   [Continue a chat that started on another surface](#continue-a-chat-that-started-on-another-surface).
4. Read the turn as a work log. Your message sits on the right as a bubble in the
   accent tint, labelled **You**. The companion's answer is not a bubble: it rests
   on the panel as plain prose, left aligned and full width, labelled **Pi** or
   **Hermes**. Both carry their label above and a footer with the time and a copy
   control (**Copy message**, then **Copied**); a steered message wears a
   `steered` mark. Between the question and the answer sits the turn's process:
   its reasoning (a **Thought** row, or **Thinking preview** when the agent only
   samples it), any commentary or narration, and one row per tool call such as
   "get_database · 4e89…" with its state, its duration and, on click, its
   arguments and result. While the turn runs the process stays open; when it
   settles it folds to one header such as "Worked for 1s · Used 4e89…", and
   clicking the header reopens it.
5. Below the process is the answer, never inside it, and a footer with the
   outcome: **Completed · 1s · 1.4k tokens** (past a million tokens the count
   reads in millions, **1.2M tokens**), or **Stopped**, **Failed** or **Ended
   before finishing** with the reason. Until the answer arrives the turn shows
   only its work log: no empty bubble stands in for the prose. A failed, stopped
   or incomplete turn keeps its process open so the cut-short work stays visible.
   Reloading the chat rebuilds the same rows, fold, footer and token count from
   the companion's own transcript. A turn that filed decisions also offers
   **1 proposal in this turn** under the answer: **Inspect** opens the changes
   the turn proposed, each with its status (**Waiting for you**, **Approved** or
   **Rejected**) and the current text beside the proposed text — a note's
   paragraphs, a database row's cells, a goal's new name. It is a view of the same
   records the [Decisions](./23-decisions.md) sheet answers, and it re-reads them
   each time it opens, so answering a proposal elsewhere does not leave the band
   saying **Waiting for you**.
6. The same work log is drawn for both agents, but only from what the agent can
   honestly report: Pi streams results, real reasoning and its own tool timings as
   they happen; Hermes' session stream delivers results with the turn's final
   snapshot, shows thinking only as a preview, and the row's duration is the app's
   own clock, labelled as such. Nothing is timed, counted or worded on the agent's
   behalf when it did not say so.
7. If the companion asks for approval mid-turn, the transcript shows the request
   with **Allow once** and **Deny**. Nothing else in the app can approve it.
8. The empty chat shows **Ask Pi** or **Ask Hermes** and the active area. Under it,
   **Start with a question** offers your saved questions that fit the screen, each
   with its scope; clicking one sends it as the first turn. With no saved question
   for this screen the dock says **No questions set** and links to
   **Settings → Questions**; when starters are shown, **Edit questions** is the way
   back to the same page.
9. A turn is live while the companion is still sending. If its stream goes quiet
   for 45 seconds — a gateway that wedged, or a connection that was cut without
   saying so — the app closes the turn itself rather than leaving it running: the
   rail's dot clears, the composer unlocks, and the turn's footer reads **Ended
   before finishing**. A stream that closes without a final frame is treated the
   same way rather than passed off as complete. The transcript is re-read from the
   companion at the same moment, so an answer it had already stored is not lost.
   Send again if the reply is not there.
10. A chat keeps its own model. Hermes runs every turn of an existing chat on the
   model that chat's session was created with — a pick only rode the turn, so a
   retired model used to strand old chats while a new chat answered. The model
   pill now writes the chat's model on its Hermes session, and a chat the provider
   no longer serves says so above the composer — **This chat's model (…), which this
   profile no longer offers** — with **Use <model>** moving it onto the model the
   profile uses now. The pill names the chat's own model when you have not picked
   one, so it always names the model the next turn actually runs on.
11. A conversation Hermes had paused — its turn was interrupted, for example
   because the app was quit while it was answering — used to be a dead end that
   answered nothing and told you to start a new chat. It now recovers in place: the
   app acknowledges the lost turn the same way the host's own `/discard` does,
   the message you had sent runs, and the reply appears in the same chat with all of
   its history. The interrupted turn is marked **Ended before finishing** with a
   note saying the chat was recovered and continues; nothing is replayed, so the
   lost turn's side effects are never repeated. If the companion cannot be reached
   to recover it (an older Hermes, no CLI), the chat says it is paused and suggests
   a new chat, as before.

### Continue a chat that started on another surface

The **Chats** list already lists every conversation on the companion's profile,
whichever surface started it — a Telegram or Discord bot, Hermes Desktop, the
Hermes CLI. With Hermes as the companion, those chats open and read here as they
always did, but they belong to the surface that started them, and Hermes will not
let one client write a conversation another surface is still writing: sending in
one used to fail with **Chat stream failed (500)**.

The dock continues that same conversation instead, over the gateway's own
connection:

1. Open the chat from **Chats**. Its name leads with the mark of the surface it
   came from — Telegram's plane or Discord's controller — in the **Chats** row,
   in the dock's tab strip, and in the thread header beside the chat's name,
   whose tooltip names the surface. A surface without a mark of its own (**Hermes
   Desktop**, the **Hermes CLI**, or another surface) shows its name beside the
   generic share mark instead. The composer carries one quiet line above the box:
   "Shared with Telegram — replies land in the same transcript; page and vault
   context cards are not attached." A chat this app started wears no mark and no
   chip.
2. Type and send. The reply is written into that same conversation, so the bot's
   next message on the platform and the next turn here are one transcript.
   Nothing is forked, copied or ended, and there is no new chat to start.
3. The turn itself behaves as it does anywhere: the answer streams in with its
   work log, approval cards can be answered, and **Stop this run** stops it.
   Rename, pin and archive still write that chat's Hermes-side flags, so its other
   surfaces see them too. The profile's own memory, skills and tools still
   answer, so the companion still reads the vault.
4. That connection carries the prompt and not the rest of the composer, so the
   controls that need more are drawn disabled with the reason on hover:
   - the **model** and **thinking** pills — the chat keeps running on the model it
     was started with;
   - the **Attach a file** control — a file dropped or pasted onto a continued
     chat is refused with "A chat started on another surface can't carry an
     attachment yet. Send it in a new chat.";
   - the page pill, which reads **not sent**, and the dashboard-card pills, which
     are not drawn — neither rides a continued turn;
   - **Steer** while a turn runs — a follow-up is queued instead, and the field
     reads **Queue a message for the next turn…**.
5. An older Hermes that cannot offer this does not produce a 500: the turn reads
   **Failed** with "This Hermes build can't continue a chat from another surface.
   Update Hermes, then try again." Update Hermes, then send the message again. If
   the connection drops mid-turn, the turn reads **Ended before finishing** with
   "The connection to the Hermes gateway closed before the turn finished. The
   chat is unchanged; try again." — the conversation is untouched, so send
   again.

If the **Chats** list is empty there is nothing to continue, and nothing here
changes.

### Pictures in the chat

The thread draws pictures in both directions.

- **You send one.** Attach a picture with the plus (**Attach a file**). When the
  Finance kit is installed and the Financial area live, a JPEG or PNG chip above
  the field also carries **Use as receipt**: press it to make that picture the
  next turn's receipt, which a purchase can cite as its source. Once the turn is
  sent, your bubble carries a **mini thumbnail** of each picture above the words,
  so the thread shows what the turn was about rather than only a file name. Click
  a thumbnail for the full picture; **Esc** or a click outside it closes the view.
- **The companion shows one.** Ask it for a diagram or a logo, or to look at a
  picture in your vault. It saves the picture inside the vault and writes it into
  its reply, and the thread draws it inline, no bigger than the column, with the
  caption the companion wrote as its description. Click it for the full size.
- **What it can draw.** A PNG, JPEG, GIF or WebP file that lives inside the
  vault. A picture on the internet is never fetched: the studio does not load a
  URL the agent merely linked, so the companion is told to save a generated
  picture into the vault before showing it. When a picture cannot be read — it
  was moved or deleted, or the companion no longer holds a copy of one you sent —
  the row keeps the picture's name and says **That picture could not be read**
  instead of showing a broken image.
- A sent picture comes back when the chat is reloaded while the companion still
  holds its copy. Hermes keeps sent pictures for a limited time and sweeps older
  ones, after which the row shows the name alone.

### The composer's controls

| Control | What it does |
|---|---|
| Field | **Message Pi…** / **Message Hermes…**. Enter is a newline; Ctrl/Cmd+Enter sends (or queues a live turn). Settings → **Composer** can make plain Enter send instead. Clicking anywhere in the chat dock outside a control or a text selection focuses the field. Grows with the text up to a cap. |
| Send / **Stop this run** | Sends the turn, or stops the live run cooperatively. |
| **Steer** / **Queue** | Appear while a turn is running and the field has text. Pressing the send key at a live turn **queues** the message — it runs as soon as the answer lands — because most messages written against a running turn are the next question, and injecting one throws away the answer being written. **Steer** is the deliberate version: it puts the words into the turn that is running now, as immediately as the transport allows. **Queue** is the same act as the send key, named for the mouse. |
| **Attach a file** | The plus at the bottom left. Attaches any media or file as a general attachment, several per pick; chips wait above the field, each removable with **Remove "<name>"**. With the Finance kit installed and the Financial area live, a JPEG or PNG chip also carries **Use as receipt**: the picture's original is stored for the ledger, the turn cites that stored file, and the picture moves into the receipt chip in the control row. |
| Receipt chip (**Remove receipt**) | The picture the next turn will carry as a receipt, in the control row beside the plus: its thumbnail, file name and size, and **Remove receipt**. One receipt rides one turn; **Use as receipt** on a second picture replaces it, and a refused promotion leaves the waiting receipt where it was. |
| Page pill (**in context** / **off**) | Whether the screen in front of you rides the next turn. Sits on the context line above the field, beside the card pills. On by default everywhere except the five Review cadence pages, where a review interview replaces it with the tray below. Click to take the page out of context or put it back. |
| Review context tray (**N journal days** / **page off**) | A review interview's one context control. Its label is the period's daily-note count and its state word is the page's; press it for the review and scope, the journal days, the cards this chat is about, and **Send this page** / **Stop sending**. It follows the chat, not the page, and is absent from an ordinary chat. |
| Card pills (**in context**) | One pill per dashboard card in context, in the order added, up to three, on the same line as the page pill above the field. The `x` is **Remove "<card name>" from context**. A review interview keeps its cards inside the context tray instead. |
| Model pill / thinking pill | Two borderless chips at the bottom left, beside **Attach a file** and separated by a hairline: the chat's model and how hard it thinks. Choosing a model saves it on the chat's Hermes session, so it governs every later turn; with no pick the pill names the model the chat already runs on. Hermes serves a catalog; Pi's menu follows its endpoint. Absent when the companion offers no catalog. |

The model and thinking pills, **Attach a file**, the page
pill and **Steer** are disabled on a chat continued from another surface, with the
reason in their tooltip: the connection that carries that turn carries the prompt
only. The one-line note above the box says so — see
[Continue a chat that started on another surface](#continue-a-chat-that-started-on-another-surface).

The page context is quoted as the operator's own data, fenced as untrusted, with a
budget of 4,000 characters and table/list caps. The card context is made on the
Dashboard: click a card to put it in the chat's context, click it again to take it
out, up to three — see [Dashboard](./06-dashboard.md).

A review cadence page — **Daily** through **Yearly** — starts out of context:
the interview is about the period, and the rendered page is the report being
written. In a review interview the page and card pills give way to one context
tray: the journal count and the page's state at a glance, the review, days,
cards and page control inside. The page is not sent until **Send this page**;
the tray is absent on a continued chat, where the pack does not ride either. See
[Reviews](./18-reviews.md).

The receipt bytes never come back to the renderer: main stores the original for
the vault, builds a smaller copy for the model, and the turn cites the stored
path. A chip carries **Use as receipt** only while the app's receipt store exists
— the Finance kit installed and the Financial area live. Any other format, a
vault without the kit, and a vault whose Financial area is archived all show no
offer, so the press is never a dead end. What the offer cannot foresee is the
picture's canvas: a picture over 12,000 px a side or 40 MP is refused with **That
picture has more pixels than a receipt can hold.**, and a copy that will not
shrink to 2 MB is refused with **This receipt could not be prepared for the
agent.** A refused promotion leaves the attachment chip and any waiting receipt
exactly as they were — see [Finance kit](./20-finance-kit.md).

### Look up a shortcut without leaving the page

1. Choose **Keyboard shortcuts** in the dock's bottom bar. The panel becomes a
   reference: every movement in five groups — **Wings**, **Pages**, **Panels**,
   **Chat**, **Surfaces** — with the keys it answers to. The button is a toggle: choose it
   again (or choose **Back to chat**) and the dock returns to the thread it left.
2. Each row has a pencil (**Change shortcut for <name>**). Choose it and the row
   waits for keys (**Press keys…**); the next combination with a real key saves.
   A cleared movement reads **Unassigned**.
3. The header's pencil (**Change in Settings**) opens the full **Settings →
   Keyboard** page, and **Back to chat** returns to the thread.
4. The reference also names the dock's browser keys: **Ctrl+W** closes the tab in
   front, **Ctrl+Tab** steps to the next tab and **Ctrl+Shift+Tab** to the
   previous one, and a middle click closes the tab under the pointer. Bindings live
   in the browser's local storage, not in the vault.

### Focus mode and the dock

The Daily Journal's **Focus mode** is a sheet of paper over the whole workspace,
the dock included. Running one of the day's acts from it closes the sheet first and
then opens the chat tab in the dock behind, so the result is never started where
you cannot see it. See [Daily Journal](./16-daily-journal.md).

Focus mode and full-screen chat are different arrangements. Focus mode is a sheet
lying over everything, so it covers the dock, full screen or not; full-screen chat
is a shell mode in which the main page is gone and the dock takes its place, the
dock itself staying live, scrollable and typeable. Closing the sheet gives back
the arrangement you left; leaving full-screen chat gives back the split.

## The screen

| Part | What it does |
|---|---|
| Agent switcher (composer's trailing margin) | A vertical strip of the agents this vault has, offered in this area; the active one is ringed, a switch in flight is marked pending. It stands in the composer's right-hand gutter on a wide dock, and rides just above the composer box on a narrow one. |
| Chats list (rail) | **New chat**, the raised key in a fixed dark gray face with the live theme's accent as its outline; search; **View options**; one list with pinned chats first and archived rows under **Show archived**/ **Only archived**; each row leads with its chat's status mark (invisible at rest, pulsing when live, ringed when waiting) or kickoff icon, then the chat's name and time; hover archive and pin; **Chat actions** menu. |
| Tab strip | One tab per open chat, sized to its chat's name up to a few words; pinned chats lead, their pin where a status mark would sit and their name after it, with no close control. Each tab carries the chat's status mark (invisible at rest, pulsing when live, ringed when waiting), a kickoff icon or the pin at the start of its name, and a close **×** (not on a pinned tab). Drag a tab sideways to reorder the strip like a browser, pinned and unpinned keeping their own bands. When the strip fills, the tabs compress to a floor of about three characters plus an ellipsis and then scroll sideways (the wheel or its thin scrollbar), with **+** immediately after the last tab; the strip itself carries no controls of its own. |
| Bottom-bar toggle | **Full screen chat** / **Exit full screen chat** in the dock's bottom action bar, immediately after the **Notebox**: collapses the main page and gives the chat the workspace right of the rail, or restores the split. |
| Chat name | The active chat's name under the tab strip, plain neutral-gray text with no box and no pencil; the whole name is the rename target, and a click opens the field in place (a click outside or **Enter** saves, **Escape** keeps the old name). While the field is open, a quiet **Name by job** chip offers a one-click title from the current page and area, hidden once the draft matches; the **Chats** row's **Rename** form offers the same chip. Pin and archive live in the tab's right-click menu. |
| Source chip | Beside the chat's name when the conversation started on another surface: the surface's own mark — **Telegram**'s plane, **Discord**'s controller — in the same slot the **Chats** row and the tab strip lead the name with; a surface without a mark shows the shared-conversation icon and the surface's name — **Hermes Desktop**, **Hermes CLI**, or **another surface**. The tooltip names the surface and says this is the same conversation, continued here, not copied. Absent on a chat the app started. |
| Transcript | Your message on the right in an accent-tinted bubble, the companion's answer as plain prose on the panel, both with **You** / **Pi** or **Hermes**, a time and a copy control, the `steered` mark; the tool activity line; approval and error panels. Its column shares the composer's margins, so on a wide dock the conversation and the field read as one column. |
| Composer | One box: attachments above the field, the field, then a control row — add, model, thinking and a waiting receipt at the left; send/stop at the right. The model and thinking chips are borderless with one vertical dividing line between them. Card pills and the page pill share a line above the box. The box keeps a margin on each side that grows with the dock's width, so a wide dock is a centred composer rather than an edge-to-edge field, and the transcript shares it. Past the full-screen column's width the field and the text stop at that measure and centre, so the extra dock width becomes margin rather than a longer line. A chat continued from another surface draws a one-line note above the box in place of the card pills, and the controls that connection cannot carry are disabled with the reason. |
| Dock actions | A card centred on the composer at its own fixed width — a wider field does not stretch it — floating just inside the dock with a margin on every side and softly rounded, in the split dock and in full screen alike, holding **New chat**, **Notebox**, **Full screen chat** / **Exit full screen chat**, **Keyboard shortcuts** (a toggle of the reference surface, pressed while it is in front), **Chat display settings** (the Type mark, a toggle of the **Chat display** page surface), the side switch and **Collapse chat**. A second press of either toggle, or **Back to chat**, returns the dock to the thread; the display page carries text size with **−** / percent / **+** / **Reset**, the line-spacing options and a live preview, editing the same window-local pair as Settings → **Chat display**, and neither surface draws the tab strip or the composer. **Ctrl/Cmd** and the mouse wheel over the dock zoom the chat text too. The version badge is at the top of the rail, under the lockup. |

## Rules and behaviour

- **The studio opens without waiting for a companion.**
  [LAWS/COMPANION.md](../../LAWS/COMPANION.md) says the studio must open without
  waiting, and that a companion which cannot start must be replaced by Pi. The app
  enforces both: the shell mounts on the vault's schedule, the rail carries a
  failed agent's own sentence, and an automatic Hermes that cannot start falls
  back to Pi before the operator sees a page. The other companion law — the
  companion must know what page the operator is looking at — is unchanged.
- **The splash does not wait for it.** Cold start covers the app's own boot with a
  1.5 second floor. The companion's own pane reports the wait, so a slow endpoint or
  gateway never holds a painted app hostage.
- **The companion is the agent loop, not a chat page.** Pi runs inside Electron and
  reaches the vault only through the MCP door; Hermes runs the loop itself and
  calls the same door. Neither writes a transcript into the vault.
- **Every page is in context by default.** The operator can take the page in front
  of them out of context, and a page taken out comes back into context on the next
  page they open — the pill re-arms on every navigation.
- **The companion can read anything in the vault and most writes wait.** Reads
  need no approval, including the Vision board (`get_vision_board`) and Ideal
  State documents (`list_ideal_states`, `get_ideal_state`). Writes to doctrine,
  library notes, reviews, projects, goal
  records, Blueprint templates, pins, ingest mappings, posted ledger edits,
  database merges and whole-database deletions, and dashboard views go through
  [Decisions](./23-decisions.md). An agent edit to doctrine always files a
  pending Decision, whether or not the document is locked; Ideal State has no
  agent write tool at all. Direct writes are adding data (a new database, a
  new row, a batch of rows — after the confirmation in chat, and a database name
  must be new in that area), Daily Schedule tasks, a conversational transaction
  whose amount and account are unambiguous, page script blocks, and the companion
  brief — and each is named in chat afterwards. If an amount or an account is
  missing, the companion asks and does not post. Pages other than script blocks and
  Finance kit installs are not agent-writable surfaces: the shipped tools have no
  page-write or kit-install call.
- **The companion brief is the one card the companion owns.** It is written with
  `set_companion_brief` — a replacement of at most five typed, sourced, expiring
  items (watch, prompt, ahead, commitment, pattern) — read with
  `get_companion_brief` at the start of a session, seeded first on every Dashboard
  board, and dismissed only by the operator (**Done**, **Not useful**, **Wrong**,
  **Later**). The companion cannot dismiss an item or mark it done.
- **Transcripts live with the harness, grouped by vault.** Pi's sessions are in
  `%APPDATA%\LifeQuest\pi-sessions\<vault id>\`; Hermes's are in the bound
  profile's own store. Deleting a chat deletes it there, and a chat's tabs and
  archive state follow that harness and vault, not the app. Switching vaults
  swaps the chat rail, the tab strip and the agent; no chat or agent crosses
  over.
- **A chat from another surface is continued, not copied.** A conversation a
  Telegram or Discord bot, Hermes Desktop or the Hermes CLI started is the same
  Hermes session that surface still writes, so a turn here lands in the transcript
  the platform's bot reads. The dock names the surface, and the narrower composer
  is the whole difference: that connection carries the prompt, the answer, the
  tools, approvals and **Stop**, not a per-turn model or thinking pick, not files,
  not page or dashboard-card context, and not a steer into a live turn. Nothing
  forks, copies or ends the conversation.
- **Secrets stay out of the renderer.** Pi's endpoint key and Hermes's profile key
  are read in the main process. The vault's own secrets live in OS secure storage,
  never in the vault file — see [Security](./29-security.md). Pi's key is also
  bound to its endpoint: changing the endpoint clears it, and a remote endpoint
  must be `https`.
- **Refusals have names.** The pane distinguishes a missing Hermes CLI
  (**Install Hermes Agent**), a Pi that needs an endpoint (**Set up the built-in
  companion**), an unwritable profile, a busy port, a gateway that exited (the CLI's
  own sentence is shown), a Hermes build too old for the Sessions API, and a
  rejected key. Fix the named cause and choose **Recheck**; the companion does not
  silently fall back to anything.
- **The app does not kill a Hermes gateway it did not start.** A gateway it started
  is stopped on quit; an attached one is left running. Pi stops with the app.

## Tips and edge cases

- **Nothing is wrong when the dock stalls before the companion is ready.** The
  companion pane is the boot surface, not an error. **Recheck** is always safe.
- **Switching agents is not a reconnection.** The studio stays up, the target
  boots behind it, and the chat list changes because it belongs to the other
  agent. The dock's tab strip and the chats' kickoff marks are remembered per
  vault and agent.
- **Switching vaults is a profile change, not a relaunch.** The vault's own chats,
  tabs and agent come back and the other vault's do not. A vault that has no
  Hermes agent shows only the Pi pill.
- **The page pill is about the screen, not the chat.** Turning it off lasts until
  you navigate; the next page you open is in context again.
- **A missing agent from the switcher is a scope or a vault, not a bug.** If an
  agent is not shown in this area, **Shown in** in Settings → Hermes → Agents by
  area is where to widen it; if Hermes is not shown at all, this vault has no
  Hermes agent yet — **Agents in this vault** is where to add one.
- **Receipts are for the ledger.** Attach a photo of a purchase only when the
  Finance kit is installed, its Financial area is live, and you want a transaction
  logged.
- **The dock's Notebox surface takes text and pasted links.** It hosts the same
  records as the Notebox page, with its own composer: a pasted absolute URL becomes
  the same link chip as on the page, while pictures and other files are captured on
  the page; see [Notebox](./15-quick-notes.md).
- **A pinned chat leaves the strip only through Unpin.** The pinned tab has no
  close control and the row hides archive and delete while pinned.
- **You can ask the companion to archive a chat.** Tell the companion to archive
  the current chat (for example, "we're done, archive this chat") and it calls
  `archive_chat` to archive the thread, remove it from the working list, close
  its tab, and move any linked tasks to **Done** when no other active chat is
  linked. Pinned chats are refused until you unpin them, and paired external
  agents do not have access to this tool.
- **A tab is as wide as its name, until the strip fills.** With room, a tab
  shows the chat's name — up to a few words — and the slack falls after the **+**;
  more tabs compress the row until every tab keeps about three characters of its
  chat's name and an ellipsis beside its mark and **×**, and then the strip
  scrolls instead of squeezing them into slivers. The tab you open or switch to
  is scrolled into view; scroll the strip with the wheel or its thin scrollbar.
- **The mark at the start of a chat's name is its origin, not its title.** A chat
  started by a task handover, a review interview, a planning session or an
  automation run keeps its icon in its tab and its **Chats** row after a restart
  and a rename; any other chat keeps the plain status mark instead. A pinned
  chat's tab stays the pin-led tab with its name.
- **A chat you open in Hermes Desktop is the same chat, when Hermes is the
  companion.** Renames, pins and archives are Hermes-side; do not expect a
  LifeQuest-only copy. Pi's chats exist only in this app's session store.
- **Do not look for an import step.** A chat a Telegram or Discord bot, Hermes
  Desktop or the Hermes CLI started is already in **Chats**; open it and type.
  The dock continues the same conversation over the gateway's own connection, so
  the bot's next message on the platform and your next turn here are one
  transcript. There is no fork, copy or new-chat step.
- **Only a chat another surface owns is narrowed.** A chat this app started keeps
  the full composer, and a Pi chat is untouched. With an empty **Chats** list
  there is nothing to continue and nothing changes.

## Related

- [Decisions](./23-decisions.md)
- [Agents](./25-agents.md)
- [The Studio](./03-the-studio.md)
- [Settings](./28-settings.md)
- [Security](./29-security.md)
- [Daily Journal](./16-daily-journal.md)
