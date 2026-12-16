The Dashboard MUST be a pin board per lens: the Overview board, and one board for each live domain.

An unlocked Dashboard MUST be editable in place by the operator and by the companion.

A locked Dashboard MUST NOT be edited in place by an agent.

Agents MUST NOT lock or unlock a Dashboard.

An agent change to a locked Dashboard MUST appear as a pending Decision.

Approving a Decision that puts a card on a locked Dashboard MUST NOT unlock the Dashboard.

An unlocked Dashboard MUST be reorderable by dragging a card to the position it is dropped in.

Every card on an unlocked Dashboard MUST be reorderable from the keyboard.

The Dashboard's pin board MUST be a control the operator can open and close.

Every pinned card on a Dashboard MUST be addable to the companion chat as context.

The companion chat MUST hold at most three cards in context at once.

A card in context MUST be named in the companion chat before the turn is sent.

A card in the companion chat's context MUST be marked as such on the Dashboard.

Pressing a card already in the companion chat's context MUST take that card out of the context, and MUST leave every other card in it.

A card MUST NOT carry a chat control of its own; the card itself is the control.

Pressing empty board space MUST take every card out of the companion chat's context.

A card's own controls other than its context toggle MUST NOT change the companion chat's context.

Taking a card into or out of the companion chat's context MUST NOT edit the Dashboard, and MUST be possible on a locked Dashboard.

Deleting what a Dashboard card draws MUST be confirmed by the operator first.

Taking a card off a Dashboard MUST NOT delete what the card draws.

The companion brief MUST be written only by the companion.

Only the operator MUST be able to dismiss a brief item, and the companion MUST NOT be able to dismiss, complete or hide one.

A brief item MUST stop being active when it expires, and its lapse MUST be recorded as an `expired-unseen` dismissal for the companion.

A brief write, an operator dismissal and the reader's `expired-unseen` record MUST each survive an overlapping one: the brief is one file, and its writers are serialised against each other.

The companion brief card MUST be offered first on every Dashboard, and a brief the operator removes MUST stay removed until they pin it again.

A locked Dashboard MUST NOT stop the companion writing the companion brief: the lock governs the cards, and the brief is a record a card draws.

The Today's practices card MUST draw one row per ACTIVE habit and MUST draw no row for a paused one.

A tick on the Today's practices card MUST append exactly one dated row to the Daily practices database for the operator's local day, carrying the habit's name, and an untick MUST remove only that day's row.

A tick on the Today's practices card MUST be idempotent: a second tick on the same local day MUST NOT produce a second dated row.

A locked Dashboard MUST draw the Today's practices card with no tick, because a tick is a write.

The Today's practices card MUST NOT be a saved view: a view is a read-only projection and carries no row identity for a tick to write back to.

The deadline card MUST list open goal deadlines and Life Map events from today forward, soonest first, each with the area it belongs to.

The deadline card MUST exclude an event dated before today, and MUST draw nothing at all when nothing is due.

The deadline card MUST NOT write to the vault.
