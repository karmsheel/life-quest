# Agents

Agents is where you see who works on your vault. It holds three different things
that all answer to the word "agent": the Hermes agents you have added from this
machine, the external MCP agents you have connected over the pairing doors, and
the companion that answers in the dock. It also holds the grant switches — which
areas a connected agent may reach, whether it may write, and whether it may touch
the Schedule — so the roster is not a list of names but the place authority is
given and taken away. See also [Wiki home](./index.md).

## Where it lives

- Rail: the Home wing, label **Agents**, people icon. The route is `/personnel`.
- It is a page, not a sheet. The area lens filters the roster of agents added to
  this vault.
- The two **MCP doors** that connected agents arrive through are reported at the
  top of **Settings → Hermes**, under the **MCP doors** heading.
- Pairing approvals happen in [Decisions](./23-decisions.md), not here.
- The agents that can answer in the dock are chosen there too: the dock's **agent
  switcher**, and **Settings → Hermes → Agents by area**.
- Every agent's picture can be changed in two places: on its card here, and in
  **Settings → Hermes → Agents by area**.

## What it is for

LifeQuest separates two questions that a single "agent" feature usually merges:
*who is doing the work* and *what may they touch*. The companion — **Pi** or
**Hermes** — is the one that answers a chat, and each chat belongs to it. An agent
added to the vault is a Hermes Desktop profile bound to a set of areas, so a vault
can hold several of them: a writer, a planner, a reviewer, each offered in the
areas it is scoped to and each wearing its own face. A connected agent is a
different roster with a real grant, because an MCP caller from another machine
reaches the vault through a socket and must be named before it is trusted.

Only the connected-agent roster carries real permissions. The companion keeps the
whole vault; an added agent is a binding to a profile plus an area scope, not a
grant on the MCP surface.

## How to use it

### Choose and scope the agent that answers

1. In the dock, the vertical **agent switcher** offers the agents your current
   area allows. Choose one and the dock switches immediately; the studio is not
   taken away while the target boots.
2. **Settings → Hermes → Agents by area** lets you customize each agent's profile
   picture (**Choose picture** / **Reset**) and decides where each agent appears.
   **Shown in** is the visibility rule — **All areas**, or a set of unlocked areas.
   An agent scoped to other areas is absent from this area's switcher, not greyed
   out.
3. **Default in** is a subset of what the agent is shown in: entering that area
   selects the agent for the dock.
4. The scopes are stored in the vault's `settings.json` under `agentScopes`, so the
   rule follows the vault folder. With no scopes at all, every agent is offered
   everywhere.

### Add Hermes agents to this vault

1. Choose **Scan Hermes agents**. The scan reads the local Hermes Desktop
   profiles on this machine directly, and also reaches Hermes Desktop's saved
   remote machines (`gateway-connections.json`) for **SSH** and token-authenticated
   **Remote URL** connections — attaching only to a gateway that is already
   running there; a scan never starts a remote gateway and opens no tunnel. A
   token-authenticated **Remote URL** must be `https://` unless the host is this
   machine or its local network (a plain `http://` remote entry is skipped rather
   than sending its token in clear text). A scan in flight reads **Scanning…**.
2. Every local and reachable remote profile appears in the discover grid with
   its name, its agent id, its machine badge (for remote agents, such as
   `Homelab · SSH` or `VPS · Remote`), and with the picture Hermes Desktop
   already has for local profiles. Unreachable remote machines are listed
   quietly without blocking local profiles.
3. Press **Add to LifeQuest** on a card (or **Create new Hermes agent**) to open
   the confirmation modal. There you can review any shared-memory warning, choose
   which areas the agent can access (**All areas** or specific unlocked areas),
   and optionally set it as the default agent for one or more areas before
   confirming.
4. For a remote **SSH** agent, LifeQuest piggybacks on Hermes Desktop's SSH
   gateway-attach protocol (`hermes gateway attach` + `hermes gateway tickets`),
   opens an automatic SSH reverse tunnel back to LifeQuest's Invite MCP door
   (`127.0.0.1:8646`) once you add the agent (or it is the one answering), and
   registers a dedicated **read-only scoped MCP grant**
   for the areas you picked (editable or revocable under **External MCP agents**
   — the vault's master companion token is never written to a remote machine).
   For a direct **Remote URL** agent, chat runs over the saved URL and token;
   pair it over the Invite door through a tunnel if you also want it to call
   vault MCP tools.
5. Add as many as you need. Each one is a separate agent, with its own picture,
   its own area scope, its own isolated chat history and tab strip, and its own
   place in the dock's switcher.
6. The roster lives with the vault, so opening the same vault on another machine
   offers the same agents there.

Confirming the modal binds that profile to the vault and writes any chosen area
access and default-area rules into `settings.json`. Adding an agent does not
copy its memory, skills or knowledge into the vault — those stay in the Hermes
profile.

Pi and Hermes are not added agents. They are the companion agents the studio
itself offers; you do not scan for them. **Pi** is built in and every vault has
it, **Hermes** is the external sidekick, and the choice is made per vault in
**Settings → Hermes → Agents in this vault**: a fresh Hermes agent for the vault,
or an existing profile reused with a warning that its memory is shared. The dock's
agent switcher shows only the agents that vault has.

### Give an agent a picture

An agent's face has three layers, and the first one that exists is the one you see:

1. A picture you picked in LifeQuest. It wins over everything.
2. The picture Hermes Desktop already has for that profile. It is read from this
   machine on every launch, and it is never copied into the vault.
3. The shipped mark — Hermes' artwork for the companion, and the agent's initial
   letter for each named profile, so two profiles are distinguishable before
   either has a face.

- **Pull from Hermes Desktop** copies the profile's current picture into
  LifeQuest, so it stays put even if the profile later changes its own.
- **Choose picture** stores one of your own — PNG, JPEG, WebP or GIF, at most 5 MB.
  Either way the picture is downscaled to 256px on its long edge before it is
  stored, so a roster of ten agents never fills the app's storage.
- **Reset** drops your copy and returns the agent to the Hermes Desktop picture,
  or to its shipped mark when the profile has none.
- Pictures are profile state, not vault state: they live in the app's own storage
  for this machine, and a copied vault carries no pictures. An agent's areas,
  though, are the vault's — those travel with `settings.json`.

### Invite an agent over MCP

1. Choose **Invite an agent**. A one-time code appears: "Send this code to the
   agent. It is shown once and expires <time>."
2. Give the code to the agent's operator. It is 128 bits, single-use, and expires
   24 hours after it was minted; unused codes are listed under **Unused invites**
   and can be removed with **Drop**.
3. In that agent's MCP client, add a server that points at the door the agent can
   reach. **Settings → Hermes** under **MCP doors** reports the two loopback URLs:
   - **Local** — `http://127.0.0.1:8643/mcp`, for a client on this machine.
   - **Invite** — `http://127.0.0.1:8646/mcp`, the door you forward through a
     tunnel you already trust (Tailscale, WireGuard, SSH).
4. Configure the client with its own bearer token of at least 22 characters, an
   `Authorization: Bearer <token>` header, and an `X-LifeQuest-Name: <name>`
   header. An agent arriving through the invite door also sends
   `X-LifeQuest-Invite: <code>`.
5. The first accepted contact files one pairing Decision titled **Connect
   <name>**. A card appears on this page immediately, reading **Waiting for
   approval**, with the name, fingerprint and door, and no grant controls.
6. Approve it in [Decisions](./23-decisions.md). The row becomes active,
   read-only, with no areas and Schedule off.
7. Grant what the agent may reach on the row: tick areas under **Areas**, turn
   on **Write**, turn on **Schedule**. The change applies immediately.
8. **Revoke** ends the agent's access. The row keeps its fingerprint so the same
   bearer reconnects as the same agent instead of introducing itself again.

An active row shows `<fingerprint> · <door> door`. The fingerprint is the first
12 characters of the SHA-256 of the agent's bearer; the raw bearer and the raw
invite code are never stored in the vault, the Log, or an error message.

### Work with the roster

- **Refresh** re-reads the roster of agents added to this vault, or the
  connected-agent register.
- **Companion** is a fixed card. It reads **Hermes**, "Full access · this vault",
  and has no area editor, no **Write** switch, no **Schedule** switch and no
  revoke: there is nothing to grant the companion that it does not already have.
  The card names Hermes even when the built-in **Pi** is the companion answering;
  the active companion is set in **Settings → Hermes → Companion**.
- The area lens filters the roster, so the Agents page under an area's lens shows
  the agents scoped to that area. The connected-agent register is not
  lens-filtered — a grant is a grant.

## The screen

| Part | What it does |
|---|---|
| Header | Wing eyebrow **Agents**, title **Agents**, and the one-line description of the three kinds of agent. |
| Companion | One fixed card: **Hermes**, "Full access · this vault", no controls. |
| Agents | A card grid of the agents added to this vault: picture (press it to change), name and id, a status badge (**Answering** while it is the one that answers), **Shown in** and **Default in** chips, and **Remove**. The agent answering now wears the accent ring. |
| Discover | **Scan Hermes agents**, then one compact card per Hermes Desktop profile found on this machine, each with its picture and **Add** / **Added**. |
| Connected agents | **Refresh**, then one row per MCP caller: pending rows read **Waiting for approval** with no grants; active rows carry **Areas**, **Write**, **Schedule** and **Revoke**. **Unused invites** sit above them with **Drop**. |
| Invite | **Invite an agent** and the one-time code, with **Drop**. |
| Error banner | A red message with the reason; when the page cannot reach what it needs it adds an **Open Settings →** link and a banner with **Go to Settings**. |

## Rules and behaviour

- **A pending agent has no tools at all.** Until its Decision is approved, its
  `tools/call` answers `PAIRING_PENDING` and its `tools/list` is empty. A rejected
  agent gets `PAIRING_REJECTED`, a revoked one `PAIRING_REVOKED`. Approval is what
  makes the row active; it does not itself grant anything.
- **A grant starts empty.** A new agent is read-only, has no areas, and has
  Schedule off. **Areas** accepts unlocked areas only, and a locked or archived
  area drops out of the effective grant while it stays that way.
- **Reads need an area.** A read is allowed only while at least one assigned area
  is live. A record outside the assignment answers `NOT_FOUND`, so an agent cannot
  tell "you may not see this" from "this does not exist".
- **Writes need Write, and the areas they name must be assigned.** With **Write**
  off, every write tool answers `FORBIDDEN`. A write is judged on the areas it
  names, not only the areas the record already sits in: re-tagging a library note
  onto an area outside the grant, or stripping its tags to none, answers
  `FORBIDDEN` and files no Decision. The Library follows the same rule: an asset
  tagged only with another area is invisible, so `update_asset`, `link_area` and
  `delete_asset` answer `FORBIDDEN` for it.
- **A connected agent imports bytes or a link, never a local path.** `create_asset`
  accepts `bytesBase64` or `url`, and refuses `sourcePath` with `FORBIDDEN`: a
  path argument would read any file on the operator's machine and copy it into
  the vault. The companion keeps the path door for a file the operator hands it.
- **Adding data applies at once**, for a connected agent exactly as for the
  companion: `create_database` and `insert_rows` write after the chat confirmation,
  and `upsert_row` without an id creates a row. Updating (`upsert_row` with an id),
  deleting, adding a column and adding a select option still file a Decision.
- **The capture thread additionally needs Financial assigned**, because
  `capture_transaction`, `undo_capture` and `correct_capture` name no area of their
  own and write the finance ledger. An agent's thread is its own: its undo and
  correction reach the capture that agent last made, never the operator's last
  capture in their own chat.
- **Some tools stay with the companion.** `create_year`, `delete_year`,
  `set_month_day`, `set_month_objectives`, `set_month_notes`, `set_about_me`,
  `get_companion_brief`, `set_companion_brief` and `propose_onboarding_unlock`
  configure the vault or speak for the studio rather than an area, so a connected
  agent that calls one is refused.
- **An unclassified tool is refused.** Anything not on the lists below is
  `FORBIDDEN` by name; a tool added in a later build does not become writable by
  falling through. `unlock_review` is not offered to connected agents at all;
  `write_review` is available with **Write** on for the agent's assigned area
  pages only (never `overall` or daily reviews).
- **Pairing secrets stay outside the vault.** The register is
  `.lifequest/connected-agents.json` and carries no secrets. The companion token,
  the agents' bearer hashes and the invite-code hashes live in the app's own
  userData (`pairing-secrets/connected-agent-secrets.json`), so a copied vault
  never carries an agent's credential. The roster of added agents is
  `.lifequest/agents.json`.
- **The door is loopback only.** Neither door binds a public or private-network
  address and neither terminates TLS; the invite door is meant to be forwarded
  through a tunnel you trust. A request whose `Host` is not `127.0.0.1` or
  `localhost` is refused before authentication.

### What an approved agent can call

Reads, inside its assigned areas: `get_doctrine`, `list_documents`,
`get_document`, `list_databases`, `get_database`, `list_rows`, `get_row`,
`list_decisions`, `list_goals`, `get_state`, `get_review`, `list_reviews`,
`get_period_pack`, `run_script_block`, `preview_view`, `list_views`,
`get_dashboard`, `list_projects`, `get_project`, `list_pages`, `get_page`,
`list_signals`, `get_signal`, `list_assets`, `get_asset`.

With **Schedule** on, additionally: `get_week`.

With **Schedule** and **Write** on, the live week and the task board:
`set_week_day_type`, `set_week_day_items`, `set_week_weekly_items`,
`place_grid_block`, `clear_grid_block`, `reset_week`, `create_task`,
`update_task`, `record_task_mention`, `move_task`, `delete_task`,
`link_task_chat`.

A task filed to an area (its area chip, `links.domainSlug`) follows that area:
a Schedule agent reads and writes only cards inside its assigned areas, plus
cards with no area, which belong to the board itself. A card filed to an area
outside the grant — or to one locked or archived after pairing — is left out of
`get_state`, `get_project` and `get_period_pack`, and `create_task`,
`update_task`, `record_task_mention`, `move_task`, `delete_task` and
`link_task_chat` refuse it (`FORBIDDEN`). Filing a card into an ungranted area,
or clearing a filed card's area, is refused the same way. A task's mindshare
mentions come through with their date and source only; the optional mention note
stays with the companion.

With **Schedule** and **Write** on, the day templates — these file a Decision
rather than landing on their own: `create_day_type`, `update_day_type`,
`delete_day_type`, `set_default_weekday_type`, `set_default_weekly_items`.

With **Write** on, the writes that file a Decision: `update_document`,
`create_library_document`, `create_goal`, `update_goal`, `delete_goal`,
`create_project`, `update_project`, `close_project`, `upsert_row` (with an id),
`delete_row`, `add_column`, `add_column_option`, `save_view`, `arrange_dashboard`,
`delete_asset`.

With **Write** on, the writes that apply immediately: `create_database`,
`insert_rows`, `upsert_row` (without an id), `create_event`, `update_event`,
`delete_event`, `apply_script_block`, `create_page`, `update_page`, `create_signal`, `write_review` (unlocked assigned area pages; locked reviews file a Decision), `mark_review_done`,
`create_asset`, `update_asset`, `link_area`, and —
with Financial assigned — `capture_transaction`, `undo_capture`,
`correct_capture`.

The companion is not limited by these lists. It keeps its full surface and its
rules: reads are free, and its document and ledger writes go through Decisions
except for adding data, Schedule tasks, an unambiguous conversational transaction,
page script blocks and the companion brief. Those rules are stated in
[Companion](./24-companion.md).

## Tips and edge cases

- **Adding an agent is not a connection.** The roster names the Hermes Desktop
  profiles this vault runs on; it gives no external process access to the vault.
  Access is the **Connected agents** register and its grant switches, and it is
  approved in Decisions.
- **An added agent is not a grant either.** Its card says where it is offered in
  the dock; it does not decide what it may read or write. Areas on an added agent
  are visibility, areas on a connected agent are authority.
- **The scan is local and needs no credential.** It reads this machine's Hermes
  install directly, so there is no gateway URL to set and no API key to enter, and
  a profile that exists is found whether or not Hermes is running.
- **A profile added twice is one agent.** The card reads **Added** and the
  control is inert; remove the agent from its card to bind it again.
- **A pairing Decision belongs to no area**, so it appears in the global queue,
  carries no area badge, and cannot be filtered away — it is the one card that must
  be answered.
- **The invite code cannot be read back.** It is shown once at the mint; if you
  lose it, **Drop** the unused invite and mint another.
- **The pending cap is 20.** A 21st introduction is refused with "Too many agents
  are waiting for approval" instead of filling the inbox.
- **Revoking does not free the bearer.** The fingerprint stays, so a revoked agent
  that reconnects is the same revoked row, not a new pending one.
- **Locked areas are invisible, not refused.** A grant that names an area that is
  later locked stops covering it until it is unlocked again; the slug stays on the
  row.
- **A picture is not the vault's.** Pictures live in the app's own storage on this
  machine, so a vault opened elsewhere shows each profile's Hermes Desktop picture
  instead. Areas and scopes do travel with the vault.

## Related

- [Companion](./24-companion.md)
- [Decisions](./23-decisions.md)
- [The Vault](./04-the-vault.md)
- [Settings](./28-settings.md)
- [Security](./29-security.md)
