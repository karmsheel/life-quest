# The session journal — a chat the vault remembers · Design Spec

**Date:** 2026-12-05
**Status:** Draft — for review
**Product:** LifeQuest — local-first life-management studio
**Depends on:** [Continue a chat from another surface](./2026-11-23-continue-a-chat-from-another-surface-design.md), [Phone client](./2026-10-26-phone-client-design.md)
**Analysis behind it:** [Cloudroom × LifeQuest feature analysis](../../research/2026-11-27-cloudroom-feature-analysis.md) — LQ-INF-01, LQ-INF-02, LQ-INF-05, LQ-UX-10, LQ-UI-03, LQ-UI-04, LQ-UI-05.
**Proposes a law:** one sentence in `LAWS/COMPANION.md` (see §8).

The vault becomes the second copy of every chat. Today the harness's session is the only
copy: `ChatSessionsProvider.loadMessages` reads it through `GET /api/sessions/{id}/messages`
and says so in its own comment — *the gateway is the store of record, LifeQuest keeps no
copy*. Close Hermes, lose its session file, or open the same chat on the phone, and the
studio has nothing to show. Cloudroom's whole session engine exists so that cannot happen
there; this is the part of it a life vault should have.

The rule this spec installs: **a chat is written to `.lifequest/sessions/<id>.jsonl` as its
turns settle, and a reload prefers that file.** The gateway stays the live stream. It stops
being the only record.

---

## 1. Purpose

Four operator-visible outcomes, and nothing else:

1. **A chat survives its harness.** Kill the gateway, reboot, switch from Hermes to Pi and
   back: the chat reopens with the turns it had.
2. **A queued prompt survives a reload.** A prompt the operator accepted is written before
   the harness sees it, so a restart cannot lose it and a retry cannot run it twice.
3. **A chat that is genuinely gone says so.** No empty transcript painted over a lost one.
4. **A Decision is answerable in the turn that filed it**, and the journal records which
   Decision a turn filed so the two records stay linkable.

Explicitly not: a hosted copy, a second database, chain-of-thought the harness never showed,
or a replacement for the life log and the Decision files.

## 2. The fault, precisely

| Today | Consequence |
|---|---|
| `loadMessages` → `companionSessionMessages(id)` → gateway | A chat the gateway forgot reads as an empty chat |
| `queuedMessages` lives in renderer state | A reload drops the queue silently |
| A transport error sets `run.error` and re-reads | An empty re-read looks like a chat that never had messages |
| `electron/phone-chat.ts` holds one `sessionId` and reads it the same way | The phone has the same hole, on a device the studio is not on |
| The Decision card in a turn is a read-only disclosure | The one surface where the work happened cannot answer it |

Three records already exist and must stay apart: the **life log** (who changed the vault),
**Decision files** (what is waiting), and now the **session journal** (what the chat did).
`vault-core` refuses to mix them today; this spec adds the third without touching the first
two.

## 3. The record shape

One file per chat, `.lifequest/sessions/<sessionId>.jsonl`, UTF-8, one JSON object per line,
`\n`-terminated. The id becomes a file name and goes through `assertSafeSegment`.

```jsonc
// line 1, written once, on the first append for this chat
{ "v": 1, "kind": "header", "sessionId": "…", "harness": "hermes" | "pi",
  "title": "Weekly review" | null, "createdAt": 1764978000000 }

// one per settled turn, in the order they settled
{ "v": 1, "kind": "turn", "turnId": "…", "outcome": "done" | "stopped" | "failed",
  "startedAt": 1764978000000, "settledAt": 1764978043210,
  "user": { "text": "…", "images": [{ "ref": "…", "name": "…" }] },
  "answer": { "text": "…", "reasoning": "…" } | null,
  "tools": [{ "name": "lifequest_create_task", "target": "…", "isError": false }],
  "steers": [{ "text": "…", "at": 1764978020000 }],
  "decisionIds": ["…"], "usage": { … } | null }

// one per accepted prompt id (LQ-INF-02), appended when the operator accepts it
{ "v": 1, "kind": "queue", "id": "…", "text": "…", "at": 1764978000000,
  "state": "accepted" | "started" | "done" | "deleted" }
```

Rules that make it a journal and not a dump:

- **No base64.** A picture is `{ ref, name }` — the id the attachment store already knows.
  `reasoning` is kept only because the harness already showed it to the operator.
- **A tool row is evidence, not prose**: `name`, `target`, `isError`. The result text stays
  in the gateway's copy; the journal is what it needs to redraw the turn.
- **Append-only.** Nothing is edited in place. A queue receipt changes state by appending a
  new line with the same `id`; the reader takes the last line for that id.
- **The header is not a turn.** A journal with a header and no turns is a chat that existed
  and said nothing — a distinct state from a chat that never existed.
- **One line, one write, fsynced.** `appendFile` on an open handle, then `fsync`. A record is
  ≤ 64 KiB; a bigger one is refused by name (`JOURNAL_RECORD_TOO_LARGE`) rather than split.
- **A torn tail is normal, a torn middle is not.** A final line with no trailing `\n`, or one
  that fails `JSON.parse`, is dropped and counted (`droppedTail: 1`) — that is a crash
  mid-write. A bad line *before* a good one is `JOURNAL_CORRUPT`, and the reader refuses the
  file instead of guessing which half of a turn is real. The writer trims that fragment
  (truncates to the last `\n`) before its next append, so the torn line never becomes the bad
  middle line that would refuse the chat.

## 4. Who writes it

Main owns the file, the renderer never holds a path.

- `packages/vault-core/src/session-journal.ts` — the engine: `sessionJournalPaths`,
  `appendJournalRecord`, `readJournal`, `journalHeader`, `journalStatus`. No Electron, no
  gateway, testable with a temp vault.
- One writer per file, serialized by a per-path promise chain in the engine, so two appends
  from two surfaces (studio and phone) cannot interleave mid-line.
- `apps/desktop/electron/session-journal.ts` — resolves the open vault, calls the engine,
  maps errors to `Result`.
- The **renderer appends on settle**, from the turn it already holds:
  `api().sessionJournalAppend(sessionId, record)`. The turn record is built by a pure
  function in `lib/turn-timeline.ts` (`turnJournalRecord(turn)`), so the same reducer that
  draws the turn writes it. One shape, one source.
- The **phone's door** appends through the same engine when it posts a prompt, so the phone's
  chat lands in the same file.

Why the renderer and not main: main relays stream frames but does not accumulate a turn; the
renderer already reduces frames into `TurnRecord` and already knows the outcome, the usage,
and the Decision fence ids. Writing the reducer's own output is what keeps the drawing and
the record from drifting.

## 5. Who reads it

`loadMessages` gains a first read and keeps the second as a hole-filler:

1. `api().sessionJournalRead(id)` → `{ header, turns, queue, status }`.
2. **`status: "ready"`** — build the timeline from the journal (`turnsFromJournal`).
   **Shipped that way, and the hole-filler is owed:** the first release draws the journal and
   nothing else, because the live stream already carries new turns. Reading the gateway to
   recover turns another surface wrote is a follow-up, and it belongs behind an explicit
   action rather than on every open — a chat continued on Telegram would otherwise fight the
   journal on each visit.
3. **`status: "empty"`** — a header with no turns. Draw the chat with no turns and let the
   gateway fill it if it answers.
4. **`status: "missing"`** — no file. Read the gateway as today; if it answers, append its
   transcript as a **baseline turn set** so the chat has a journal from then on. A chat that
   only ever existed on Telegram is adopted on first open, not left outside.
5. **`status: "unavailable"`** — the file exists and cannot be read (corrupt, permissions).
   The dock refuses to send and says which. Never silently falls back to the gateway: a
   corrupt journal that silently becomes an empty chat is the bug this spec exists to stop.

`journalStatus` is the recovery preflight (LQ-INF-05): read-only, answers
`ready | empty | missing | unavailable`, and is what the composer asks before it enables.

## 6. What the operator sees (LQ-UX-10, LQ-UI-03, LQ-UI-04, LQ-UI-05)

- **The status line under the chat name** — harness (`Pi` / `Hermes`) and one of
  **working**, **queued**, **needs you**, **offline**, **cannot resume**. Muted, the type the
  chat name already uses, no new colour. "offline" is the agent's own status sentence from
  `lib/companion-status-copy.ts`, not a second wording.
- **The chats rail row** carries the same four states as a dot plus one word for the two that
  need the operator (`queued`, `needs you`).
- **cannot resume** — the composer refuses, and offers exactly two exits: **Resume** (retry
  the gateway read, keep the journal) or **New chat** (a new id; the old file is left on
  disk, never deleted, never reused).
- **The Decision card in the turn** gains **Approve** and **Reject**. They call the same
  approve path the Decisions sheet calls (`decisions:approve` / `decisions:reject` by id), so
  the sheet, the phone, and the turn are three doors onto one record. A stale card (the
  Decision is no longer pending) renders disabled with its verdict, not an error.

## 7. Laws this touches

- `LAWS/COMPANION.md` — the studio must open without waiting for the companion, and a failed
  companion falls back to Pi. The journal makes "opening without a companion" not the same as
  "opening an empty chat", which is the reason this is safe.
- `LAWS/PHONE.md` — a phone draft must survive the studio being quit. The journal extends
  that promise from drafts to the chat itself.
- `LAWS/SECRETS.md` — untouched. No token, no key, no bearer is ever written to a journal.
- **Adds:** *A chat's transcript MUST outlive the harness that produced it.*

## 8. Failure modes and what the operator reads

| Condition | Behaviour |
|---|---|
| Vault read-only | The turn still streams; the append fails and the dock says **"This chat isn't being saved — the vault is read-only."** One line, the same for every append. |
| Journal corrupt (bad line before a good one) | `cannot resume`: "This chat's saved history is damaged." Resume offers the gateway copy; the damaged file is copied to `.lifequest/sessions/<id>.jsonl.damaged-<ts>`, never overwritten. |
| Journal missing, gateway answers | Adopt: write the gateway's transcript as the baseline, then continue. Silent, because nothing was lost. |
| Journal missing, gateway refuses | `missing` → the chat is a new chat. If the operator opened it from a tab that promised history, that is `cannot resume`. |
| Record too large | The append is refused; the turn keeps its text in the gateway. The dock does not claim a save it did not make. |
| Two surfaces append at once | Serialized per file; both lines are whole. |
| Pi and Hermes both own one id | Impossible by construction: a Pi session id and a Hermes session id are different strings, and the header records the harness. A mismatch between the header's harness and the open agent is `cannot resume` with the reason, not a silent switch. |

## 9. What this does not decide

- **No transcript import from the harness CLI** (LQ-UX-07). Adopting a chat *on first open* is
  not importing a profile's history; that is a later, explicit command.
- **No child jobs** (LQ-INF-04). A child is another journal file plus a line on the parent;
  that shape is compatible with this one and is not written here.
- **No rotation.** Tool rows are the bulk and are already stripped to name/target/isError. If
  a session grows past a few MB the fix is a compaction pass that rewrites the file with one
  line per turn — a later item, and it must keep the header.
- **No encryption at rest.** The vault folder is plaintext by `VISION`. The journal does not
  change that, and must not be read as a reason to.

## 10. Proof

- **Engine** — `apps/desktop/tests/session-journal-e2e.test.ts` (node:test, temp vault): round
  trip; torn tail tolerated and counted; corrupt middle refused; `..` and a slash in an id
  refused; record over 64 KiB refused by name; two concurrent appends produce two whole
  lines; a queue id replayed returns the same receipt and different text for the same id is
  refused; state change appends and the reader takes the last line.
- **Dock** — extend `e2e/dashboard-chatbar.tsx` with a claims set that (a) opens a chat whose
  gateway read fails but whose journal has two turns and shows both, (b) shows the
  **cannot resume** line and a refused composer, (c) approves a Decision from the card.
  Artifact `e2e/artifacts/session-journal.{json,png}`.
- `npm run typecheck`, `npm run docs:check`, and the wiki page for the dock get the new
  states in the same branch.
