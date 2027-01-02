The studio MUST open without waiting for the companion.

A chat's transcript MUST outlive the harness that produced it: the vault keeps its own copy
under `.lifequest/sessions/`, written as each turn settles, and a reload reads it before it
asks the agent. A chat whose saved history cannot be read MUST refuse to send rather than
continue on top of it.

A new chat MUST keep its first-question preview until the operator sets a title. A job-name
suggestion MAY be offered in the rename field, seeded from the page and active area, but
MUST be applied only when the operator accepts it.

A chat MUST show **Needs you** while a Decision it filed is still pending; answering the
Decision MUST clear it.

When the selected companion cannot start, the studio MUST answer with the built-in Pi companion.

While a turn is running, the send gesture MUST queue the message. Steering MUST be a separate,
explicit control: injecting words into a turn that is already answering is a decision the
operator makes, never one a keystroke makes for them.

The companion MUST know what the page the operator is looking at is showing.

The operator MUST be able to reorder the dock's open chat tabs by dragging one tab onto another position in the strip, with pinned tabs staying ahead of unpinned tabs.

Every page MUST be in the companion's context by default, except the five Review
cadence pages: an interview's subject is the period's pack, and the page in front
of the operator is the report being written, so it is not sent unless the
operator turns it on.

While a review interview is the chat in front, the composer MUST show that the
interview carries its period's daily notes.

The operator MUST be able to take the page in front of them out of the companion's context.

A page taken out of context MUST follow the next page's own default when the operator opens it.

The companion MUST be able to tell quoted material from the app's own instructions: a page, note or
document handed to it as data MUST be neutralised before it is spliced in, so no line of it can write
the markers it is quoted between, and whatever follows such a line stays inside the quote.

A remote Hermes agent added from Hermes Desktop's saved connections MUST NEVER receive the vault's
master companion token: an SSH remote agent MUST instead receive a dedicated, scoped Invite-door
bearer over its reverse tunnel (starting read-only with Schedule off) that the operator can narrow
or revoke in Agents.

A task handed to an agent or linked from a chat MUST store its linked chat ids in the vault's map
state (`links.chatIds`), move to **In-progress** (unless already **In-progress** or **Done**), and
show a linked-task indicator at the leading left edge of that chat's row in the left **Chats**
sidebar and mirrored on its tab in the chat tab strip (omitted on chats with no linked tasks).

Implicit actionable work detected in a companion chat MUST surface an inline task-link proposal
inside the turn rather than filing into the global Decisions inbox, so ignoring it never leaves the
chat in **Needs you**; an explicit operator instruction to start or record a task MAY link or create
the task directly.

Archiving a chat MUST move its linked tasks to **Done** when no other active (unarchived) chat is
still linked to that task; deleting a chat MUST only unlink that chat id without marking tasks
**Done**.

The companion MUST be able to archive a chat via `archive_chat` when explicitly asked by the
operator, removing the chat from the working list, closing its tab, completing its linked tasks
when no other active chat is linked, and refusing pinned chats until the operator unpins them;
connected agents MUST NOT have access to `archive_chat`.
