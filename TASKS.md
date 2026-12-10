# Tasks

Last updated: 2026-12-10 · master `f62a5f16`

The live queue. One **Now** per person or agent; **Next** is ordered but may be worked in
parallel when each has its own worktree; **Blocked** says why and who can unblock it. Close an
item by moving it to **Done this cycle** with its merge commit and artifact — an item that
merges but is not closed here is how a plan's `Status:` line goes stale the day it lands.

Each item names four things: **branch**, **scope** (the files it may touch), **proof** (the
command and artifact that show it works), and the **plan** or spec it follows.

## Now

- Nothing in flight. The ordered queue is under **Next**.

## Next

1. **Prove the silent upgrade on a real Windows machine.** Owed since 0.4.2; this host has no
   Windows and the Linux probe cannot run the `.exe`, so it needs the operator's Windows box.

## Blocked

- **Nothing waits on the composer any more.** The journal landed and LQ-UX-01 closed with it, so
  the analysis items below are independent and each names its own proof. LQ-UX-06 (Plan / Act) is
  the one that should still wait: it changes the composer's shape, not its keys, and it wants the
  gesture settled first — which it now is.
- **LQ-INF-09 is not implementable as written.** Its premise — that the studio does not open
  without the companion — was removed in `v0.4.3`. It needs the rewrite in the analysis before
  anyone builds it.
- **One branch sits unmerged outside this queue.** `docs/lifeos-gap-reaudit` (`84d164f`, the
  2026-12-05 re-audit) is in `.worktrees/` but has never been named here or merged; it needs the
  operator's review, or an explicit decision to drop it, before it closes.
- **The three remaining Next items need a decision each.** LQ-UX-02's "name by job" would
  replace the first-question label forever unless it is a suggestion; LQ-UX-06 cannot enforce a
  per-chat Plan mode through the MCP door while tool calls carry no chat identity; LQ-INF-06 has
  no chat, transcript, prompt-send or decision-resolve tools on the MCP door, while the phone
  door already has chat and decision endpoints. The evidence, options and a recommendation for
  each are in [the queue decisions note](docs/research/2026-12-07-queue-decisions.md).

## Verified open — the Cloudroom analysis

Re-read against master `b0f1123f` on 2026-12-05; the per-item verdicts and the evidence are in
[the feature analysis](docs/research/2026-11-27-cloudroom-feature-analysis.md). 191 commits landed
since it was written and **one** `Now`-tier item moved: the Decision card now renders in its turn.

- **Now, built in this cycle's journal merge:** LQ-INF-01, LQ-INF-02, LQ-INF-05, LQ-UX-10,
  LQ-UI-03, LQ-UI-04 and LQ-UI-05 all shipped together. What the journal deliberately does not
  do yet is named in its **Done** row and stays open: the gateway hole-filler (turns another
  surface wrote), the **needs you** state (it needs a pending count per chat), and the phone
  door writing its turns into the same file — so LQ-UX-08's caveat still stands.
- **Next, still open:** LQ-UI-02 (work inspector), LQ-UI-06 (`Mod+K` palette — the vault has no
  search), LQ-UX-02 (name a chat by its job, archive it), LQ-UX-04 (a due automation that finds
  nothing still opens a chat), LQ-UX-06 (Plan / Act; "Plan" is a wing, not a mode), and LQ-INF-06
  (the door serves the tools; no CLI client).
- **Later, still open:** LQ-UI-08 (link graph), LQ-UI-10 (first-week checklist), LQ-UX-03 (side
  chat), LQ-UX-05 (area skills — the `/skills` name is the career ledger), LQ-UX-07 (import a
  transcript), LQ-UX-09 (a hire's job reports back), LQ-INF-04 (one-level child jobs), LQ-INF-07
  (kits are still compiled modules), LQ-INF-08 (a write scope), LQ-INF-09 (rewrite first).
- **Shipped, keep:** LQ-UI-01, LQ-UI-07, LQ-UI-09, LQ-INF-03, LQ-INF-10, and LQ-UX-08 (the phone
  client; it just cannot hold the transcript it sends).

## Done this cycle

| When | What | Where |
|---|---|---|
| 2026-12-10 | v0.4.6: the page has a zoom in the layouts picker (80–150%, per window, one chord family routed by pointer); the Dashboard's Today & this week card adds a task from its heading, in the rows' own voice; the raised LIFE mark is solid; a quoted note cannot close its own fence; a quiet run keeps its status; a companion key is stamped to its endpoint; a vault's bearer stays out of the root profile; a conflict's kept row pushes with its column map | tag `v0.4.6` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-10 | Security sweep, companion context: a quoted note or screen cannot close the fence it is quoted in — a line of the Daily Journal or the page outline that writes `--- END … ---` used to end the block early and read as an instruction — and a quiet run keeps its status across the next read instead of being persisted as `null`. `LAWS/COMPANION.md` states the rule | merge `0e2bf9ca` · `apps/desktop/e2e/artifacts/automation-engine.json` · cases 8b/8c of `apps/desktop/tests/automation-store-e2e.test.ts` (`npm run test -w @lifequest/desktop -- tests/automation-store-e2e.test.ts`) |
| 2026-12-09 | v0.4.5: Mod+K searches the vault's titles and opens the record; a turn lists the Decisions it filed and answers them in place; the vault keeps every settled turn in a session journal and reads it first; Ideal State reads like the journal over a mini sidebar; the Dashboard's cards stay inside two cells and its task rows name both moves; Review lists its periods in a leading index; routed pages stop at 72rem; a quiet automation run leaves no unread chat; a chat id is one token and a stored key stays with its endpoint | tag `v0.4.5` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-08 | The 2026-11-27 sweep's reds are settled, plus the two more a regression pass found: `chat-questions`, `daily-note`, `automation`, `dashboard-card-context`, `settings-hermes`, `welcome-pane`, `database-period` and `task-board` are all green. Every red was harness drift — theme/journal stubs, the Review cadence page-context rule, a calendar-dependent index check, and a task-board project fixture missing the fields its handover brief reads. `ideal-state` boots with the stubs and its wing read follows the radio group, but its wide-layout assertions stay red as a design call (stale leading-strip model; the page measure runs 76px under the dock at 2000px) | merge `5710519` · eight reports in `apps/desktop/e2e/artifacts/`, evidence under **Broke** in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-08 | LQ-UX-04: a scheduled run that finds nothing answers with a `lifequest-nothing-to-report` fence, archives its chat and records the run as **quiet**; the shelf's last-run line says **Nothing to report**, and the visible prompt is unchanged (the instruction rides the hidden context) | merge `dd51e42` · `apps/desktop/e2e/artifacts/quiet-automation.json`, `quiet-automation.png` |
| 2026-12-08 | LQ-UI-02: a turn that filed Decisions offers one collapsed band under its answer; opening it lists the records that turn filed with the current text beside the proposed text and their status, re-read on every open | merge `44f4737` · `apps/desktop/e2e/artifacts/turn-proposals.json`, `turn-proposals-open.png` |
| 2026-12-08 | LQ-UI-06: `Mod+K` searches the vault by title — notes, doctrine, pages, projects, goals, tasks, reviews, journal days, ideal states and the area databases and their rows — names each result's kind and area, and opens it through the `?note=`/`?date=`/`?doc=`/`?goal=`/`?task=`/`?period=` addresses; the index never blocks a vault open and a build writes nothing | merge `9a91992` · `apps/desktop/e2e/artifacts/command-palette.{json,png}`, `search-index.json`, four deep-link reports |
| 2026-12-08 | The remaining three Next items are costed with evidence and a recommendation each — LQ-UX-02 naming, LQ-UX-06 per-chat Plan enforcement, LQ-INF-06 CLI surface — plus the Ideal State layout addendum | merge `b1b1f96` · [`docs/research/2026-12-07-queue-decisions.md`](docs/research/2026-12-07-queue-decisions.md) |
| 2026-12-07 | The states the app cannot be in are refused, and a dead gateway says so: the connected-agent roster is a transition table, a Decision whose status is outside pending/approved/rejected is unreadable rather than pending, ingest cannot answer a row twice, the MCP door refuses an unknown roster status instead of granting, quit has an eight-second deadline, a stopped gateway publishes its state, an automation run stays in the vault it started in, and a quiet document reload no longer overwrites a draft in progress | merge `45de234` · `apps/desktop/tests/state-guards-e2e.test.ts`, `gateway-silent-e2e.test.ts` |
| 2026-12-07 | The standing shell red is settled by reading the two rigs against the shipped look, not by repainting it: the sheet is transparent over the tray, the scene veil serialises as `color(srgb …)`, the switcher-state lens is a square-top pill with no page-ink frame or flares, the dock bar is seven evenly spaced slots, and the transcript comes from the vault's session journal. `chat-side` and `shell-sidebar` both pass with fresh reports | merge `02fd358` · `apps/desktop/e2e/artifacts/{chat-side,shell-sidebar}.json` + `shell-sidebar-expanded.png`, `chat-side-right-bar.png` |
| 2026-12-07 | The phone, update and studio-chrome evidence is re-run and green: both phone rigs, `update-badge`/`update-poll`/`update-install`, `documents-lock-ui`, `layout-spacing`, `define-wing` and `wing-eyebrow`. The sweep also fixed a real renderer fault (a bridge answering `ok(null)` for a journal read is `missing`, not a crash) and a phone-rig gap (a reopened door is handed the same machine record, so a paired phone stays known) | merge `02fd358` · `apps/desktop/e2e/artifacts/{phone-engine,phone-ui,update-badge,update-poll,update-install,documents-lock-ui,layout-spacing,define-wing,wing-eyebrow}.json` |
| 2026-12-07 | The encrypted context layer is **parked**, not promoted. The four 2026-10-29 research docs (decision memo, Native teardown, vault storage inventory, SQLite encryption spike) land in `docs/research/` as the dated record; the stale branch and worktree are deleted (never pushed). It needs four VISION amendments and a change to every vault writer, while the cheaper retrieval win its own memo depends on — vault search — has not shipped (96 MCP tool definitions; LQ-UI-06 is still Next). **Ships now:** the research. **Does not:** encryption at rest, the context layer, the query door, event-log authority, a CLI. **Reopens when:** search ships and its eval still loses to a query surface by >3× (memo §4.5); a second operator or a vault leaving this machine makes plaintext a third-party exposure; a local model becomes the default companion; phone capture returns to scope; or `node:sqlite` gains a cipher API / SQLite3MC ≥2.6.0 lands | merge `02fd358` · `docs/research/2026-10-29-*.md` |
| 2026-12-07 | The empty `audit/implicit-invariants` worktree is pruned; its branch had no commits ahead. Its untracked audit findings (brief plus eight invariant reports, 592 KB) were copied to `.scratch/audit-implicit-invariants/` before removal, so the audit is not lost — start it from there or delete the copy deliberately | merge `02fd358` · worktree removed · `.scratch/audit-implicit-invariants/` |
| 2026-12-07 | The send key queues at a live turn and **Steer** is the interrupt: a prompt typed while the companion is answering is lined up to run next, because most such messages are the next question and injecting one throws away the answer being written; **Steer**, beside the field, is the deliberate way to change the turn mid-sentence, and **Queue** is the mouse's version of the key. The status line reads **Working · N queued** while both are true, the rail row counts the queue, and the law says a keystroke never steers | merge `76731cb2` · `apps/desktop/e2e/artifacts/composer-steer-queue.json`, `composer-steer-queue.png` |
| 2026-12-07 | The vault keeps a chat the harness could forget: every settled turn is appended to `.lifequest/sessions/<id>.jsonl` and a reload reads it before the agent; a queued prompt gets its receipt before the harness sees it, so a restart keeps it and a retry cannot run it twice; a damaged file refuses instead of painting an empty chat — the dock's status line names the harness and what it is doing, the rail row says **Cannot resume**, the composer stops and offers **Resume** (archive the damaged file, rebuild from the agent) or **New chat**; the Decision card in a turn answers through the same resolve the sheet and the phone use; the law and both wiki pages follow | merge `4c6be2c9` · `apps/desktop/e2e/artifacts/session-journal.json`, `session-journal.png`, `session-journal-refused.png` |
| 2026-12-07 | The Review page's two step arrows are gone: the period heading is flanked only by its calendar key, and the periods this cadence has reviews for are listed newest-first in a collapsible **Reviews** index on the page's leading edge — flush with it on a monitor with gutters (≥104rem of sheet), a column beside the document below that, stacked above it under 58rem — its cap on the checklist's cap line, the open period first and marked, each row carrying its review's state read from the notebook in hand. The rigs' driver-failure list had been masking four deck-rework claims (the card's `is-active`, the tile count, the tab row's edge, the 48rem block, status-then-action), all re-read against the shipped look | `7087b57` · `.scratch/review-index/{review.json,review-window.json}` + `review-index-flush.png`, `review-document.png`, `review-index-collapsed.png` |
| 2026-12-07 | A sync proves itself against a digital twin: the adapter transport's hosts move into `adapter-endpoints.ts`, the E2E seam can point both bases at a loopback twin (`e2e/twins/services.mjs`) that answers the Sheets v4 and Notion v1 routes, and `tests/adapters-twin-e2e.test.ts` drives link → mapping Decision → pull → local edit → push against it with the network refused. The run found the push writing column uuids as Notion property names and blanks as sheet cells; the sync's mapping now travels with the push, so the remote copy keeps its own column names | merge `16bc63a9` · `apps/desktop/e2e/artifacts/adapters-twin.json` |
| 2026-12-06 | A routed page stops at `72rem` and centres, so an ultra-wide monitor buys mat instead of a 2,000px Customizations row; `AppShell` publishes `data-page-measure` from the route and only the **boards** keep the whole sheet — Dashboard pins, Task Manager columns, data tables, the page canvas, documents/journal, the Life Map and a review's page-and-deck | merge `3fea78a` · `apps/desktop/e2e/artifacts/layout-spacing.json`, `layout-spacing-measure-customizations.png`, `layout-spacing-measure-home-wide.png` |
| 2026-12-05 | v0.4.4: the tree is licensed AGPL-3.0-or-later; a review interview starts its page out of context and gathers the period's sources in one tray; the vault refuses active content by the extension a file keeps and a books restore cannot empty a database it omits; Forge is rebuilt around one ember highlight with Nous day re-seated to its luminance; a companion's rewrite of the review rules waits in Decisions; a task card hands its brief to the agent unsent; an agent's database write names its writer and its note re-tag is judged by the areas it enters | tag `v0.4.4` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-05 | Forge is rebuilt around one ember highlight — neutral warm-grey structure, a deeper page → band → card → popover ladder and the ember spent on the primary/icons/selected row instead of every border — and Nous day is re-seated to Forge's luminance band (`#eaedf2` mat, `#edf0f4` quiet fill, `#c9d1d9` hairline) while its white sheet and blue inks stay | merge `0cfdee9` · `apps/desktop/e2e/artifacts/theme-palette.json`, `theme-palette-forge-night.png`, `theme-palette-forge-day.png`, `theme-palette-nous-day.png` |
| 2026-12-05 | The vault refuses active content by the extension a file keeps, not only by the MIME the renderer declares: an attachment or a database `file` cell named `.js`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.hta`, `.lnk`, `.reg`, `.sh`, an installer or an executable is refused at both writers, because Windows maps those to `text/plain` and the stored name is what the OS opens by | merge `94071a4` · `apps/desktop/e2e/artifacts/vault-file-policy.json` |
| 2026-12-05 | A review interview keeps the page out of context: the five Review cadence pages start with the screen unsent, and one context tray names the period's journal days, carries the cards and holds **Send this page**; ordinary chats keep their page and card pills, and the companion law records the cadence-page exception | merge `dedc3ad` · `apps/desktop/e2e/artifacts/review-context.json`, `review-context-tray.png`, `review-context-off.png` |
| 2026-12-04 | v0.4.3: the review deck — one parent card holding the seven area reviews as its own tabs, a `<done>/<total>` ring and a container-query layout that turns the deck into a rail beside the document; Customizations gains a **Components** card and the agent picker a control-sized trigger; the Dashboard's **Today's practices** card ticks the **Daily practices** log by appending one dated row per local day; the studio opens without a companion gate and an unstartable Hermes falls back to Pi; a connected agent's review inventory is cut to its grant; `ws` and `cross-spawn` move past their December advisories | tag `v0.4.3` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-03 | The Customizations page ends with a **Components** panel: a quick card for the agent picker — the mode on its face, the four finer axes behind a toggle — that writes the operator's override (Settings → Appearance keeps the full panel) and never the theme file, and steps aside while a theme draft paints. The dock's picker becomes a control-sized mark (2.4rem disc, 13px chevron) in a gutter that grows with it (39/43/60rem band thresholds), and the ring axis is left to the inline roster: neither the trigger nor a menu row wears a border | merge `08e51cf` · `apps/desktop/e2e/artifacts/agent-picker-modes.json`, `agent-picker-page-card.png`, `agent-picker-default.png`, `agent-picker-menu.png` |
| 2026-12-02 | The app opens without waiting for the companion: the studio boot gate and its setup screen are gone, the chat rail names an agent that cannot answer, and an automatically chosen Hermes that cannot start falls back to Pi at boot and vault open — keeping the Hermes agent bound so **Use Hermes** reconnects it; the law, PRD, vision and companion wiki pages follow | merge `f86ae90` · `apps/desktop/e2e/artifacts/companion-boot.json`, `companion-boot-unconfigured.png`, `companion-boot-fallback.png` |
| 2026-12-02 | v0.4.2: one-click updates on an `electron-updater` feed — download in the background, verified against the feed's sha512, differential through the blockmap, one **Restart to update** band and a silent installer that reopens the app; the shelf's Daily Journal opens as a quick sheet over the current page; Notebox captures become review figures; Nous night is re-seated page-darkest; the dock's column stops at the full-screen reading measure; the area lens stays whole over the dock and balances between the rail and the controls; the rail folds a section you leave | tag `v0.4.2` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-02 | The shelf's **Daily Journal** is quick access, not a navigation: `/notes/focus` is a sheet path, so the row opens today's note in focus mode over the page the operator is on and closing the paper returns there; the page's own focus mode and the sheet write one draft (`useDailyNoteDraft`), and a write on either surface updates the other so the page behind never comes back stale | merge `7795e52` · `apps/desktop/e2e/artifacts/daily-note-focus.json`, `daily-note-quick-access.png`, `daily-note.json` |
| 2026-12-02 | One-click updates: `electron-updater` on a `latest.yml` feed published with each release, background download verified against the feed's sha512 and differential through the blockmap, and one **Restart to update** band in place of the dialog's download/install/confirm/wizard chain; `quitAndInstall(true, true)` upgrades silently and reopens the app. The badge rig now derives its offer from `package.json` | merge `8737fd8` · `apps/desktop/e2e/artifacts/update-install.json`, `update-poll.json`, `update-badge.json`, `security-fort-knox.json`; `apps/desktop/release/latest.yml` from the Linux release build. **Owed:** the silent upgrade on a real Windows machine before the next release |
| 2026-12-01 | v0.4.1: the post-update **What's new** sheet; the area lens as one square-top pill that spells every name; a page walk leaves full-screen chat; the Dashboard's Today & this week as two area-filterable lanes; the review checklist above one-line tabs; the journal as a page inside Documents, the shelf row opening the day in focus mode; a changed-on-disk notice that only reports an outside edit | tag `v0.4.1` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-12-01 | The journal is a page inside **Documents** (a section: the row opens the library, its chevron folds the pages inside it) and the shelf's **Daily Journal** row opens the day in focus mode; the act is back on the box's foot and the focus key wears no frame. Three rigs master was already red on came back green with it | merge `fc81c1a` · `apps/desktop/e2e/artifacts/daily-note.{json,png}`, `daily-note-focus.{json,png}`, `automation.{json,png}` |
| 2026-11-30 | The area lens reads every area name in full, divides neighbouring areas with a hairline, lifts a 1.5× LIFE mark over the page edge, and becomes one filled pill with square top corners, rounded bottom corners and no page-ink connector | merge `a14bc3a` · `apps/desktop/e2e/artifacts/domain-lens.json`, `domain-lens-strip.png` |
| 2026-11-30 | Full-screen chat gives way to a page walk: clicking another page in the rail leaves the mode and opens that page, the row already in front is not a walk, and a sheet leaves the mode alone | merge `5dc9b34` · `apps/desktop/e2e/artifacts/chat-focus.json`, `chat-focus-page-walk.png` |
| 2026-11-30 | The post-update **What's new** sheet: the release as a reading page — drawn contour cover, New/Improved sections with one mark per change, **All releases** / **Got it** — opened once by the real gate and reachable from Settings → Updates; the offer's folded notes now use the same renderer | merge `fec5be6` · `apps/desktop/e2e/artifacts/whats-new.json`, `docs/design/screens/whats-new.png` |
| 2026-11-30 | v0.4.0: the studio sheet reaches Define, Plan, Act, the shelf and Log; the phone becomes a client of the same studio, and the Daily Journal stands its day's act by the heading | tag `v0.4.0` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-11-29 | v0.3.7: the career Skills page and career book, and notes focus mode shed its inner frame for a wider page and squared keys | tag `v0.3.7` · evidence recorded in [`PROGRESS.md`](PROGRESS.md) |
| 2026-11-28 | v0.3.6 shipped: the phone client (draft queue, pinned metric, pairing door, companion tools, Settings → Phone), Spiritual and Career with the area lens as data, the studio chrome on Documents and the wings, the unwritten review sheet, the centred update caption, and the landing page | tag `v0.3.6` (`eb4fdc1`) · `apps/desktop/e2e/artifacts/{phone-engine,phone-ui}.json`, `e2e/artifacts/release-0.3.6-packaged-smoke-linux.json`, `update-live-feed.json` |
| 2026-11-27 | v0.3.5 shipped (review notebook, per-domain metrics, figures, Analytics, the plan pack, Blueprints and Customizations) | tag `v0.3.5` |
| 2026-11-27 | The phone client: an installable PWA served by its own loopback door, a draft queue that survives the studio being quit, one pinned metric with its age, the companion's three draft tools, the Settings → Phone panel, the dock strip, the phone law and its wiki page — built on the 2026-10-26 spec and plan, synced over 632+ commits | merge `0335056` · `apps/desktop/e2e/artifacts/{phone-engine,phone-ui}.json` + `phone-*.png` |
| 2026-11-27 | The review notebook, per-domain metrics, figures and Analytics: tabbed notebook pages with per-domain contracts, metric definitions and dated events, app-written figures and the overall table, the Analytics matrix with logging/editing/new-metric doors, definition edits through Decisions, the whole review/metrics/analytics IPC surface, law/spec/wiki and ten engine rigs + three renderer rigs | merge `e124a34` · `e2e/artifacts/{analytics,review,database-period}.json` |
| 2026-11-27 | The six-file plan pack, the `DESIGN.md` restructure, the `AGENTS.md` repair, the docs gate for both, and the Plan page renamed **Blueprints** (with the wing-eyebrow harness repaired and its rig green) | merge `692bb72` |
| 2026-11-27 | The Plan page's identifiers follow its name: `BlueprintsPage`, `components/blueprints/`, the `.blueprints` class, and route `/blueprints` with the old `/track` address redirecting | merge `840781b` |
| 2026-11-25 | v0.3.4 shipped (Review page, background picture, layouts picker, Notebox dock links, rail dividers, recurring due-today) | tag `v0.3.4` |
| 2026-11-27 | The agent picker as data: three shipped modes, custom recipe, Customizations page | `5c6ee13` (unreleased) |
| 2026-11-26 | One attach control in the composer; a picture's chip offers "Use as receipt" | `9cea303` (unreleased) |
| 2026-11-26 | Dock shortcut reference and chat-display page toggle from the bar | `01bdad0` (unreleased) |

## Definition of done

A feature is done when **all** of these hold, in the branch that changes it:

1. `npm run typecheck` is green.
2. Its E2E rig ran against *this* checkout and left a report artifact; the picture shows the
   shipped screen. A skipped rig is not proof.
3. The user-visible change is in [`docs/wiki/`](docs/wiki/index.md), and `npm run docs:check`
   is green.
4. If it changed product behavior, the relevant law in [`LAWS/`](LAWS/README.md) says so.
5. If it changed the system's shape, [`ARCHITECTURE.md`](ARCHITECTURE.md) says so; if it
   changed the look, [`DESIGN.md`](DESIGN.md) says so.
6. It was handed over in the `READY FOR TESTING` shape ([`AGENTS.md`](AGENTS.md)), and the
   operator said the branch is good before the `--no-ff` merge.

## How to keep this true

- At the start of a task: move it to **Now** (and demote anything that is not actually being
  worked on).
- At handover: leave it in **Now** with the artifact path.
- At merge: move it to **Done this cycle** with the merge commit.
- At release: prune **Done this cycle** to the release line; the release history lives in
  [`PROGRESS.md`](PROGRESS.md) and on the published Releases page.
- If the queue and `git worktree list` disagree, the worktrees are right — fix this file.
