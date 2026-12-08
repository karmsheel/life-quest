# The three remaining Next items: evidence and the decision each needs

2026-12-07 · status: **open — needs a product decision each** · scope:
[the Cloudroom feature analysis](./2026-11-27-cloudroom-feature-analysis.md), items LQ-UX-02,
LQ-UX-06 and LQ-INF-06.

The first three Next items have shipped to review (LQ-UI-02 turn inspector, LQ-UX-04 quiet
automations, LQ-UI-06 search). The rest cannot move on code alone: each has a concrete
obstacle that a decision clears. This note records the obstacle, checked against the code,
and a recommendation.

## LQ-UX-02 — one job, one chat

**What already ships.** `sessionLabel` (`apps/desktop/electron/companion-client.ts:826`)
shows a set title unless it is a placeholder, otherwise the first-prompt `preview`,
otherwise "New chat". Rename and archive exist in the chat rail and patch the session. A new
chat is created with an empty title (`ChatSessionsProvider.tsx:1704`,
`companionSessionCreate("")`).

**The obstacle.** "Name by the job" (Weekly review, Finance capture) rather than by the first
question. A session title wins over `preview` **permanently**, so titling a new chat from the
page it started on would replace "What did I avoid this week?" with "Weekly review" for the
life of the chat, and the operator would rename constantly.

**Options.**

- **A. Page title at creation.** Cheap; loses the first-question label.
- **B. A "Name by job" suggestion** in the existing rename field, seeded from the page
  ("Weekly review", "Finance capture"), applied only when the operator accepts. Keeps today's
  naming and makes the job one click away. **Recommended.**
- **C. Provisional title** the first prompt replaces. Needs a new "provisional" flag on the
  session record; more state than the feature is worth today.

## LQ-UX-06 — Plan, then act

**The spec.** A chat-level switch where Plan files Decisions for everything and applies
nothing; Act keeps today's rules; the switch is visible in the dock status line.
`LAWS/COMPANION.md`-adjacent rule: do not weaken Decisions inside Act; Plan is stricter,
never looser.

**The obstacle is architectural.** The MCP door registers every tool with
`executeTool(root, lens, name, args, actor, grant)` (`pairing-door.ts:900-930`). Nothing in a
tool call identifies the chat, so a per-chat mode cannot be enforced for a Hermes agent: the
agent runs in its own process and calls the door, and the door sees the grant, never the
session. The built-in Pi path could be gated in-process, but then Plan would be honest on Pi
and a prompt-only suggestion on Hermes — which the rule forbids.

**Options.**

- **A. Per-turn scoped credential.** The app mints a short-lived bearer per turn bound to
  `{sessionId, mode}` and hands it to the companion for that turn; the door resolves it, and
  in Plan mode `executeTool` refuses direct writes and files a Decision instead. Real
  enforcement; touches pairing/secrets, the companion profile and the turn lifecycle.
  **Recommended**, and only if the door's grant model is being touched anyway.
- **B. Session header on tool calls.** The agent sends a session id it was given in the turn;
  the door validates it against live runs. Simpler, but an agent can lie or omit it (fails
  open) unless the header is also the credential — that is not enforcement.
- **C. Plan only on Pi.** Honest but partial; the analysis would need amending to say so.

## LQ-INF-06 — one CLI over the existing doors

**The analysis's premise is wrong.** It says "the tool set is already there; only a client is
missing." The MCP door's 54 tools contain no chat, transcript, prompt-send or
decision-resolve tool: `list_decisions` exists, but there is no `resolve_decision`, no
`list_sessions`, no `read_transcript`, no `send_prompt`.

**The surface that exists.** The **phone door** already has `GET /api/phone/chat` (history),
`POST /api/phone/chat` (send), `POST /api/phone/decisions/<id>/resolve`, and a pairing flow
(`POST /api/phone/pair` with a code from Settings → Phone) that issues a device token
(`phone-door.ts:600-640`). A CLI should pair like a phone, store the token at 0600, and
speak this API. Missing for the five commands:

- **list chats** — the phone chat is one session; `/studio` lists Decisions, goals, projects
  and tasks, not chats. One new endpoint, `GET /api/phone/chats`, covers it.
- **show a transcript** — `GET /api/phone/chat` returns the one chat's messages from the
  gateway; the journal at `.lifequest/sessions/*.jsonl` is the durable copy the CLI should
  read, because it works while the gateway is not running.

**Recommendation.** Build the CLI on the phone API with a phone-style pairing, one new
`chats` endpoint, and a journal-backed transcript read. No new MCP tools, and no CLI reading
the plaintext companion token in `pairing-secrets/`.

## Consequence for the queue

All three can proceed once chosen; none depends on the four branches in review (sweep rigs,
turn inspector, quiet automations, search). Record the choices in `TASKS.md` next to the
items and they can be built one branch each.

## Addendum — the Ideal State rig's wide layout (2026-12-07, corrected 2026-12-08)

Not a queue item, but the last known red rig. What the settled page actually measures at
2000×1040 with the dock open:

- the page's 72rem measure sits at `366…1518`, between the rail (`…256`) and the dock
  (`1628…`), with ~110px of gutter on each side — **no overlap**. An earlier note claimed the
  measure ran 76px under the dock; that reading was taken two frames after a resize, while the
  shell's width transition was still running, and it was wrong.
- The real styling leftover: the strip (`.ideal-state__history`) still carries the separator it
  needs in the stacked (narrow) layout — `margin-top: 8px`, `padding-top`, `border-top` — so in
  the wide split its top edge sits 8px below the document box.
- The rig's model is stale: `bc294c5` made the box the leading column and the strip the
  trailing 22rem one, while the rig asserts the strip "leads" and balances against the dock.

The harness also lacked the ThemeProvider/journal/receipt stubs, so the rig could not boot at
all; those are now in `e2e/ideal-state.tsx`. With the stubs and a settled sample the page is
measurable, and the remaining work is the layout choice plus re-deriving the rig's wide
invariants.

