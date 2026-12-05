# Cloudroom × LifeQuest — feature analysis

Last verified: 2026-11-27.

This is the labeled list of what LifeQuest should take from Cloudroom, split into UI, UX, and infrastructure. It is a research note, not a requirement. [DESIGN.md](../../DESIGN.md) names the six products the studio learns from. [VISION.md](../../VISION.md) still decides what a change is allowed to become.

## Evidence

Read on 2026-11-27.

- Cloudroom source: [davidondrej/cloudroom](https://github.com/davidondrej/cloudroom), Apache 2.0. `gui/` is the desktop (built on BB), `core/` is the Rust service that runs a cloud agent, `skills/` is what every agent ships with. Layout and contracts: `gui/docs/system-overview.md`, `gui/apps/`, `gui/packages/`. Session rules: `core/docs/session-lifecycle.md`, `core/docs/harnesses.md`, `core/src/session/`.
- Cloudroom product behavior: the public docs for [local threads](https://www.cloudroom.dev/docs/local-threads), [cloud threads](https://www.cloudroom.dev/docs/cloud-threads), [harnesses](https://www.cloudroom.dev/docs/harnesses), and [automations](https://www.cloudroom.dev/docs/automations). The installed Windows app updates from that repo's releases.
- LifeQuest: [ARCHITECTURE.md](../../ARCHITECTURE.md), [LAWS/COMPANION.md](../../LAWS/COMPANION.md), `apps/desktop/src/lib/turn-timeline.ts`, `apps/desktop/src/components/hermes/turn/TurnProcess.tsx`, `apps/desktop/src/state/ChatSessionsProvider.tsx`, [docs/wiki/17-automations.md](../wiki/17-automations.md).

## The two products

Cloudroom is a room for coding agents. A **project** is usually a git repo. A **thread** is one conversation with one harness. An **environment** is the folder that thread may touch, on a **host** daemon. The desktop server stores projects and threads in SQLite. In the cloud, Core records every accepted prompt to disk before the harness runs, sleeps an idle session, and can replay the journal after a crash. The harness (Claude Code, Codex, Pi, Hermes, and others) keeps its own loop, tools, and login. Cloudroom does not reimplement the agent.

LifeQuest is a room for one life. The **vault folder** is the database. The studio is three panes: rail, page, chat. Pi is the built-in harness; Hermes is an optional external one. Both reach the vault through the same MCP door, and vault writes are already serialized. Doctrine, goals, decisions, the life log, and automations are files in the vault.

The useful difference is the chat. LifeQuest already draws a turn as the unit of conversation, folds finished work, folds reasoning, and queues a follow-up while a turn is in flight (`turn-timeline.ts`, `TurnProcess.tsx`, `ChatSessionsProvider.tsx`). The transcript itself is not LifeQuest's. `loadMessages` says the gateway is the store of record and LifeQuest keeps no copy. Close Hermes, or lose its session files, and the studio has nothing to replay. Cloudroom's whole engine exists so that cannot happen.

Do not close that gap by becoming Cloudroom. No cloud sandbox, no teleport, no credits, no git branch per chat, no Rust rewrite, no agent that writes the vault without the Decision rules.

## How to read a label

| Field | Meaning |
|---|---|
| ID | Stable name. `LQ-UI`, `LQ-UX`, or `LQ-INF`, then a number. |
| Status | `shipped` (keep), `deepen` (the bones exist), `missing`. |
| Order | `Now`, `Next`, or `Later`. Opinion, not a schedule. |
| Law | Named when the idea touches a law or VISION. Do not implement those by slipping past the law. |

## UI

The studio should keep reading as paper on a desk. These change what the dock and the page show. They do not change the mat, the sheet, or the type.

### LQ-UI-01 — Turn timeline

- **Status:** shipped. **Order:** keep.
- **Cloudroom:** a thread is an append-only event stream (messages, tool calls, file changes), rendered as the conversation (`gui/docs/system-overview.md`).
- **LifeQuest:** `buildTurnTimeline` reduces a live stream and a reloaded transcript to the same turns. `TurnProcess` folds a finished turn to one quiet header and refuses to fold a stopped or failed turn.
- **Do this:** leave it. New chat UI goes through this reducer. Do not add a second transcript component.

### LQ-UI-02 — Work inspector

- **Status:** missing. **Order:** Next.
- **Cloudroom:** the side panel beside a local thread shows the git diff, a file preview, a terminal, and a browser, so you check the agent's work without leaving the thread ([local threads](https://www.cloudroom.dev/docs/local-threads)).
- **LifeQuest:** the dock can sit beside the page, and a Decision card can show a proposed body. There is no pane whose only job is "what this turn is about to change in the vault."
- **Do this:** a third column is the wrong shape. Add an inspector sheet, or a band inside the dock, that lists the files and database rows this turn has proposed, with the current text beside the proposed text. Open it from the turn header.
- **Leave:** the terminal, the embedded browser, and a raw git diff. The vault is not a repo worktree, and the page already is the thing being discussed.

### LQ-UI-03 — Thread status in the chat list

- **Status:** deepen. **Order:** Now.
- **Cloudroom:** every thread has a lifecycle (running, sleeping, failed, closed) and child threads nest under the parent. The list is the product, not a recents menu.
- **LifeQuest:** the dock has a chat list, tabs, and a running dot tied to `sending`. A failed resume and a queued follow-up do not read as different states.
- **Do this:** four states on the row, in the existing type: working, queued, needs you (a pending Decision from this chat), cannot resume. Nest nothing until LQ-INF-04 exists.

### LQ-UI-04 — Dock status line

- **Status:** deepen. **Order:** Now.
- **Cloudroom:** the thread header tells you the harness, the machine, and whether the turn is alive. Operational truth is chrome, not a toast.
- **LifeQuest:** PRD asks for plain connection failures. The dock header names the chat. The companion gate is a separate screen.
- **Do this:** one line under the chat name: harness (Pi or Hermes), and one of working / queued / waiting / offline / cannot resume. Use the muted style already on the chat name. No new color.

### LQ-UI-05 — Decision in the turn

- **Status:** missing. **Order:** Now.
- **Cloudroom:** an approval card sits in the thread, on the action that raised it (computer use is the current example). You answer where the work happened.
- **LifeQuest:** Decisions are a sheet over the studio (`/decisions`). The chat names some writes. The card that asks for approval is not in the turn that filed it.
- **Do this:** when a turn files a Decision, render that card under the turn, with Approve and Reject. The sheet stays the inbox for everything still open. One record, two doors.
- **Leave:** approving from the model, and any path that writes doctrine before the operator answers.

### LQ-UI-06 — Command palette

- **Status:** missing. **Order:** Next.
- **Cloudroom and Obsidian:** both assume you can jump to a thing by name without remembering which pane holds it. LifeQuest's own November 2026 benchmark already called this the highest-leverage gap (`docs/research/2026-11-05-lifeos-competitive-benchmark.md`).
- **LifeQuest:** Settings has search. Pages can filter titles. Nothing searches the vault.
- **Do this:** `Mod+K` opens a palette over titles of notes, doctrine, goals, projects, tasks, reviews, daily notes, and database rows. A result shows its kind and area and opens the record. The index lives in the app profile or `.lifequest/cache/`, never blocks vault open, and a search writes nothing.
- **Leave:** a graph view, backlinks, and Obsidian's plugin list. Those are LQ-UI-08 and LQ-INF-07, and they are later.

### LQ-UI-07 — Pages stay blocks, the shell stays paper

- **Status:** shipped. **Order:** keep.
- **Notion:** a page is blocks, and a database sits beside the prose.
- **LifeQuest:** Pages and domain databases already do that job, inside the sheet, with the area lens as the filter.
- **Do this:** keep new page blocks inside the existing page model. Do not restyle the shell into Notion's sidebar, cover images, or multiplayer comments.

### LQ-UI-08 — Link graph as a view

- **Status:** missing. **Order:** Later.
- **Obsidian:** the graph is a view over wiki links.
- **LifeQuest:** library notes already resolve `[[wiki]]` links. The product explicitly refused a graph when that shipped.
- **Do this:** only if LQ-UI-06 is in and still feels blind. A single page that draws links among doctrine, notes, goals, and projects. Not a home screen, and not a second navigation model.

### LQ-UI-09 — Folded reasoning

- **Status:** shipped. **Order:** keep.
- **DeepSeek:** thinking is a disclosure. The answer is the page.
- **LifeQuest:** a reasoning block renders as `<details>` (`TurnProcess.tsx`). A harness with no reasoning renders no row. Finished work folds; the answer does not.
- **Do this:** keep the answer outside the fold. Do not add a second "chain of thought" column.

### LQ-UI-10 — First-week checklist

- **Status:** missing. **Order:** Later.
- **Cloudroom:** a short checklist on the home of the app (start a thread, connect a harness, enable a skill) that completes and gets out of the way.
- **LifeQuest:** the interview card already opens areas. After that, Home is the pin board.
- **Do this:** one Home card for a new vault: interview, first goal, first day on the schedule, first note. It leaves when those exist, and it never returns for an old vault.
- **Leave:** a gamified streak, points, or a quest. VISION already refuses that on the daily surface.

## UX

These change what a session means. The screen can look the same on day one.

### LQ-UX-01 — Queue the next turn, do not steer mid-thought

- **Status:** shipped, and the Cloudroom default is the wrong one to copy. **Order:** keep, then deepen with LQ-INF-02.
- **Cloudroom:** on a local thread, a follow-up steers the running turn. A separate queue mode exists for cloud relay.
- **LifeQuest:** while `sending` is set, a new message is stored on the chat and runs after this turn. The composer is not a second voice inside the same thought.
- **Do this:** keep queue-for-next as the only behavior. A life companion that rewrites its answer halfway through a doctrine proposal is worse than one that finishes. Show the queued lines (LQ-UI-03), and let the operator delete one before it runs. That delete already exists as `removeQueued`; it needs to be obvious.
- **Leave:** mid-turn steering.

### LQ-UX-02 — One job, one chat

- **Status:** deepen. **Order:** Next.
- **Cloudroom:** a thread is one job, with its own history. You run many, and you archive them.
- **LifeQuest:** chats already exist as sessions, and an automation already opens its own session. The dock still reads as one companion you talk to forever.
- **Do this:** name chats by the job (Weekly review, Finance capture, Doctrine edit) and archive a finished one. The default new chat is a job, not "Chat 4". Automations already create the right object; the hand-made path should match.
- **Leave:** a project tree, a manager thread, and Cloudroom's environment picker. The vault is the project. The area lens is the scope.

### LQ-UX-03 — Side chat

- **Status:** missing. **Order:** Later.
- **Cloudroom:** a side chat asks about one message without writing into the job thread.
- **LifeQuest:** every message is in the session transcript.
- **Do this:** only after the journal exists (LQ-INF-01). A side chat is a child transcript pinned to one turn, stored next to it, and invisible to the job's next prompt unless the operator pastes it in.
- **Leave:** a second companion.

### LQ-UX-04 — Loops that stay quiet

- **Status:** deepen. **Order:** Next.
- **Cloudroom:** an automation starts a thread on a schedule. The useful ones report only when something changed. Cloud loops keep running with the laptop shut; that part is out of scope here.
- **LifeQuest:** `.lifequest/automations.json` stores a prompt, a page, and a trigger. A scheduled run always creates a chat session and streams an answer, even when the week was empty ([17-automations.md](../wiki/17-automations.md)).
- **Do this:** a run may finish with "nothing to report" and leave no unread chat. The operator can open the run log and see that it ran. The prompt and the page-in-context stay as they are.
- **Leave:** cron-in-the-cloud, a credit cap, and a loop that writes the vault while the studio is unattended beyond what automations already do. Kit install and document writes still go through Decisions.

### LQ-UX-05 — Skills that follow the area

- **Status:** missing. **Order:** Later.
- **Cloudroom:** `skills/` is a set of instruction folders the agent loads when the task matches. The room does not put the whole manual in every prompt.
- **LifeQuest:** the companion sees the current page. Area doctrine is in the vault. There is no skill pack that attaches because the lens is Finance or Health.
- **Do this:** a vault folder, `skills/<area-or-global>/SKILL.md`, loaded into the turn only when the lens or the page matches. The operator can read and edit the file. The companion cannot install a skill that is not already a file in the vault.
- **Leave:** downloading skills from the internet, and Cloudroom's own skill set. Those skills operate a coding room.

### LQ-UX-06 — Plan, then act

- **Status:** missing as a mode. **Order:** Next.
- **Cloudroom:** a thread can start in plan mode. Full access is a separate choice, and it is remembered.
- **LifeQuest:** Decisions already stop document writes. There is no mode where the companion only proposes, for a whole chat, including the writes it is otherwise allowed to apply (schedule edits, unambiguous money capture, script blocks).
- **Do this:** a chat-level switch, Plan / Act. Plan files Decisions for everything and applies nothing. Act keeps today's rules. The switch is visible in the dock status line.
- **Law:** do not weaken Decisions inside Act. Plan is stricter, never looser.

### LQ-UX-07 — Import a harness transcript once

- **Status:** missing. **Order:** Later.
- **Cloudroom:** Settings can copy Claude Code, Codex, Pi, and Hermes history in as threads, and leaves the originals where they were.
- **LifeQuest:** opening a chat reads Hermes or Pi live. There is no import, because there is no journal to import into.
- **Do this:** after LQ-INF-01, one command: copy this harness's existing sessions into the vault journal, once, and keep reading the originals. Do not move or delete the harness's files.

### LQ-UX-08 — The phone appends; it does not become the studio

- **Status:** missing. **Order:** Later.
- **Cloudroom:** a phone can keep talking to a cloud thread while the laptop is off. Teleport moves the same history between machines.
- **LifeQuest:** VISION allows the phone to queue a draft transaction and show a pinned metric. It does not carry the Finance kit, edit doctrine, talk to Hermes, or open Blueprints.
- **Do this:** if a phone client ever talks, it appends to a vault journal thread and shows the reply. It does not open the studio, and it does not get a hosted copy of the vault.
- **Law:** VISION, "no LifeQuest-hosted copy of the vault." A phone sync is a folder sync the operator owns, or it does not ship.

### LQ-UX-09 — Hand a job to a hired agent

- **Status:** deepen. **Order:** Later.
- **Cloudroom:** an agent starts a child thread on any harness, and the parent is told when the child finishes. You can also message a thread by id.
- **LifeQuest:** Personnel can hire an agent as an advisor or an area owner. A handoff is a new chat you start yourself. Nothing wakes the first chat when the second is done.
- **Do this:** with LQ-INF-04, "Ask <hire>" on a chat files a child job, shows it under the row, and posts one line back when it finishes. The child uses the same vault door and the same Decision rules.

### LQ-UX-10 — Say when the chat cannot resume

- **Status:** missing. **Order:** Now. Pairs with LQ-INF-05.
- **Cloudroom:** a failed resume has a recorded cause (`startup_timeout`, `empty_session`, `missing_history`, `resume_failed`). The client does not start a fresh conversation over a lost one.
- **LifeQuest:** a transport failure settles the turn and may re-read the transcript. If the gateway has no session, the studio has no distinct "this chat is gone" state. The risk is a new empty transcript that looks like the old chat.
- **Do this:** if the journal (or, until it exists, the gateway) cannot return the history, the dock says so in the status line and refuses to send until the operator chooses Resume or New chat.

## Infrastructure

The host owns the room. The harness owns the loop. LifeQuest already says that in ARCHITECTURE. The code does not yet own the room's memory of the conversation.

### LQ-INF-01 — A session journal in the vault

- **Status:** missing. **Order:** Now. This is the one to do first.
- **Cloudroom:** Core fsyncs each accepted record before listeners are told, keeps a per-session sequence, and rebuilds state by replay (`core/docs/session-lifecycle.md`). The harness's native history is a cache of that journal, not the only copy.
- **LifeQuest:** `ChatSessionsProvider` reads the transcript from the gateway on every open and keeps no copy. Pi and Hermes can each lose a session without the vault noticing.
- **Do this:** append turns, tool rows, and the ids of Decisions and vault writes to `.lifequest/sessions/<id>.jsonl` as the turn settles. The file is the copy LifeQuest can reload. The gateway remains the live stream. A reload prefers the journal and uses the gateway to fill a hole, never the other way around.
- **Leave:** putting the journal in a hosted database, and recording chain-of-thought the harness did not already show the operator. The life log stays a separate file. Three records, on purpose: the life log (who changed the vault), Decisions (what is waiting), the session journal (what the chat did).

### LQ-INF-02 — Accept a prompt before you run it

- **Status:** missing. **Order:** Now, in the same change as the journal.
- **Cloudroom:** a prompt gets an id, is fsynced, and is acknowledged. The same id returns the same receipt. Different text for the same id is rejected. A crash does not run the prompt twice, and it does not forget a prompt that was accepted and not started.
- **LifeQuest:** the queue lives in renderer state (`queuedMessages`). A reload can drop it. A retry has no id.
- **Do this:** write the queued prompt into the session journal with an id before the harness sees it. Retrying that id does nothing new. The UI delete removes it only if it has not started.

### LQ-INF-03 — More harnesses only behind the registry

- **Status:** shipped for two, and that is enough. **Order:** Later, and only when a real harness is named.
- **Cloudroom:** `electron/harness` is the same idea as Cloudroom's harness adapters. Pi and Hermes sit behind one registry (`apps/desktop/electron/harness/`). Adding Claude Code or Codex would be a new adapter, a login in OS secure storage, and nothing else.
- **Do this:** do not start a third until the journal exists, or the third will own yet another transcript. Do not reimplement any agent's loop.
- **Law:** the renderer still never holds the raw key (`LAWS/SECRETS.md`).

### LQ-INF-04 — Child jobs that report back

- **Status:** missing. **Order:** Later.
- **Cloudroom:** a child session runs on its own, and the parent is notified when the turn ends, including when the app is closed. Detach makes it top-level. A crash cuts the notice rather than inventing one.
- **LifeQuest:** one companion turn at a time per chat. No child id, no completion notice.
- **Do this:** a child is another session file plus one appended line on the parent when it settles. Same vault, same door, same Decision rules. Cap depth at one. No grandchild jobs.
- **Leave:** Cloudroom's sandbox-per-child and its 75-second spawn relay. Both exist because the child is on another machine.

### LQ-INF-05 — Recovery preflight

- **Status:** missing. **Order:** Now, as part of the journal.
- **Cloudroom:** `GET /v1/sessions/{id}/recovery` is read-only and answers ready, empty, missing, or unavailable. Resume is an explicit call with a new request id. It never replays a completed prompt.
- **LifeQuest:** boot opens the last vault and the last chats. A missing transcript is easy to paint as an empty chat.
- **Do this:** before the composer enables, read the journal header. Ready means send. Missing means LQ-UX-10. Never auto-create a replacement session with the old id.

### LQ-INF-06 — One CLI, the same doors as the app

- **Status:** partial. **Order:** Later.
- **Cloudroom:** `room-cli` is a first-class client of the same server the app uses. Agents and humans call the same commands. The GUI is not a secret second API.
- **LifeQuest:** the preload bridge and the MCP door already share `vault-service`. `bin/agent-cli` answers repo questions for agents who are editing LifeQuest. It does not drive a vault.
- **Do this:** a small `lifequest` CLI over the existing MCP door: list chats, show a transcript from the journal, send a prompt, list pending Decisions, approve one by id. No new protocol.
- **Leave:** renaming it room-cli, and exposing the door off loopback.

### LQ-INF-07 — Plugins that add kits, not runtimes

- **Status:** partial. **Order:** Later.
- **Cloudroom:** a plugin SDK can add a provider, a CLI command, and UI. That power fits a host for arbitrary coding agents. It is too much for a life vault.
- **LifeQuest:** kits (Finance first), theme files, and the extensions page are the plugin system you actually want. They are data, parsed by main, and refused by name when they break the rules.
- **Do this:** the next extension kind is a kit folder (schema, a starter page, a skill file) installed by a Decision. A kit cannot open a port, ship code, or write outside its area.
- **Leave:** a marketplace, arbitrary npm, and a plugin that registers its own harness.

### LQ-INF-08 — A write scope, not a worktree

- **Status:** missing as an explicit object. **Order:** Later. Do not copy the mechanism.
- **Cloudroom:** a local worktree gives each agent its own git branch so two agents can edit one repo. Core also keeps one sandbox per cloud thread.
- **LifeQuest:** two chats already share one vault. The serialized queue stops torn writes. It does not stop two chats from editing the same doctrine file.
- **Do this:** a chat records the area lens it may write. A second chat that wants the same locked document sees the holder and waits, or files a Decision instead of writing. Isolation is a lock in the vault, which you already have for documents.
- **Leave:** a git worktree per chat, a container per chat, and a copy of the vault per agent. Those fight "one folder is the life."

### LQ-INF-09 — Sleep the process, keep the session

- **Status:** missing. **Order:** Later. Law-sensitive.
- **Cloudroom:** after 30 minutes idle, Core stops the harness process, marks the session sleeping, and the next prompt resumes the same native conversation. A reboot does not relaunch every session.
- **LifeQuest:** the studio does not open without the companion (`LAWS/COMPANION.md`). The companion process stays up because the gate requires it.
- **Do this:** only as a reading of that law, not a weakening. "The companion is present" can mean "a resumable session is attached," while the process is allowed to sleep after idle and wake on the next send. The studio still does not open with no harness configured and no journal.
- **Do not:** let the studio open with zero companion, and do not kill a Hermes gateway the app did not start.

### LQ-INF-10 — Keep the three records apart

- **Status:** shipped, and Cloudroom shows why to keep it that way. **Order:** keep.
- **Cloudroom:** one journal is both the chat UI and the audit trail. That is right for a coding room. It is wrong for a life vault, where "who changed my doctrine" and "what the chat said" are different questions.
- **LifeQuest:** the life log, Decision files, and (soon) the session journal answer those separately. vault-core already refuses to mix them.
- **Do this:** LQ-INF-01 writes the session journal only. It links to a Decision id or a life-log line. It does not copy the vault write into the chat file, and the life log does not gain chat text.

## Do not copy

| Cloudroom piece | Why it stays there |
|---|---|
| Cloud sandbox, teleport, credits | VISION forbids a hosted copy of the vault. The phone idea in LQ-UX-08 is folder sync or nothing. |
| Git branch and worktree per thread | The vault is the source of truth, not a branch. See LQ-INF-08. |
| Rust core, and the server/daemon/app split as a deploy | The November 2026 rewrite note already says stay on TypeScript. Steal the journal and the receipt, not the runtime. |
| Agents that run without approval | Cloudroom states that its agents run without approval prompts. LifeQuest must not. Decisions stay. |
| Computer use of the desktop | Wrong product. The companion acts on the vault, through the door. |
| Telemetry of use | LifeQuest records no telemetry of vault content. Do not add Cloudroom's event ping. |
| Ten harnesses on day one | Two, behind the registry, until the journal exists. |
| Glass, a dot-grid, a gray workbench | The studio is paper on a mat. Those looks are already on the do-not-do list in DESIGN.md. |

## Order

1. **Now.** LQ-INF-01 and LQ-INF-02, with LQ-INF-05, LQ-UX-10, LQ-UI-03, LQ-UI-04, and LQ-UI-05. One change: the vault remembers the chat, the queue survives a reload, a lost chat is labeled, and a Decision is answered in the turn.
2. **Next.** LQ-UI-02, LQ-UX-06, LQ-UX-04, LQ-UI-06. Inspect the proposed write, add a Plan switch, let a quiet week stay quiet, and jump to a record by name.
3. **Later.** Area skills, child jobs, the CLI, kit plugins, side chat, a phone that only appends, the link graph, a third harness, and idle sleep. Each one depends on the journal. None of them depend on a cloud.

## What this does not decide

It does not pick a phone sync, a third harness, or a plugin marketplace. It does not change a law. A `Now` item still needs a spec before code, because the journal's path and the Decision card's approve path are product behavior.
