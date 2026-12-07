# Decision memo — an encrypted context layer for LifeQuest

> **Status: parked 2026-12-07** — the programme is not started. The verdict below is the
> 2026-10-29 recommendation, not the current decision. It needs four VISION amendments and a
> change to every vault writer, while the cheaper retrieval win its own memo depends on
> (vault search) has not shipped. See `PROGRESS.md` → Open limitations for the park line and
> the triggers that would reopen it.

**Date:** 2026-10-29
**Branch:** `docs/encrypted-context-layer`
**Question:** is it worth making "all vault data is your context, in your control, and private" a pillar — built on SQLite, encrypted at rest, reachable only through the app and its MCP door — and should there be a CLI?
**Evidence base:** three companion teardowns in this folder — [Native teardown](2026-10-29-native-context-layer-teardown.md), [vault storage inventory](2026-10-29-vault-storage-inventory.md), [SQLite encryption options](2026-10-29-sqlite-encryption-options.md) — plus an executed spike on this machine (Electron 44.10.0 / Node 24.22.1 / SQLite 3.53.4), the repository's own [security sweep](../security/2026-10-28-fort-knox-security-sweep.md), [VISION.md](../../VISION.md), and the prior [Walrus report](2026-10-19-walrus-integration-report.md) and [Rust decision memo](../superpowers/specs/2026-10-15-rust-rewrite-decision.md).

---

## 0. Verdict

**Worth it — both ideas, but not as stated.** Three corrections change the design, not the destination.

| # | Claim | Verdict |
|---|---|---|
| 1 | "All vault data is agent-readable context" — one queryable layer | **Yes. Highest-value infrastructure in this memo.** The current app has 76 MCP tools and zero search: an agent's only path to the vault is list-then-read across ~17 file families and dozens of path patterns. That is exactly the cost Native's benchmark measures. |
| 2 | "Build it on SQLite, like Native" | **Yes, but the lesson is the query surface, the typed graph, and the event log — not the storage engine.** LifeQuest already uses SQLite (`node:sqlite`); what it lacks is a schema agents can ask questions of: FTS5, typed links, temporal reads, and a read-only query door. |
| 3 | "Encrypt the database so it is protected from external eyes" | **Yes to encryption, no to "the database" as the unit.** Encrypting only `domain.sqlite` while `notes/daily/*.md`, Decisions, media and the ledger export stay plaintext is security theatre — the most intimate material is in the files. The unit must be **the whole vault**, and the threat model must be stated honestly. |
| 4 | "Only accessible via the app or the MCP servers" | **Right intent, wrong mechanism name.** That is an *authority* property, not an encryption property. It holds today because every write funnels through the Electron main process; encryption does not create it. Git, external editors and the unimplemented "capture while the studio is quit" are the three things that break it — decide them explicitly. |
| 5 | "Should we build a CLI?" | **No — not for agent access.** MCP is the better agent interface (grants, audit, no key custody). A CLI that opens the vault directly would be a second key holder and a second writer. Defer; if it ever exists, make it a stdio MCP client plus `backup | restore | rekey | doctor`, never CRUD. |

**The one-line reframe.** The context layer is the product differentiator; encryption is the trust foundation underneath it. Build the foundation first *because* the context database must be born encrypted, then the layer on top — and stop claiming "private" until the model-egress path is also controlled (see §5).

**What I would cut now:** the CLI; "encrypt only the database"; plaintext `books.json` living inside the vault; the Rust SQLCipher component the earlier memo held in reserve (no longer needed — §6.4); and any promise of a 40× token win (our numbers must be our own — §4.5).

**What I would do first, in order:** (1) decide the four VISION contradictions in §9; (2) build the vault-key hierarchy and the `openSqlite` cipher seam with an E2E proof, sealing one file family end-to-end; (3) switch storage to SQLCipher + per-file AEAD; (4) build the encrypted context index and the query door; (5) measure token efficiency against today's tool-only path before widening the agent surface. Sign the installer in parallel — it is today's largest real-world threat, and it is not solved by any amount of encryption (§5.2).

---

## 1. What the article actually claims, and what it supports

The HN post ([item 50258875](https://news.ycombinator.com/item?id=50258875)) is a research preview from Richard Ng of **Native** ([withnative/native](https://github.com/withnative/native), AGPL-3.0-only). The thread has 10 points and no discussion, so the useful evidence is the [benchmark post](https://www.withnative.ai/research-and-posts/markdown-context-benchmark) and the repo.

**Measured.** 40 team-written questions × 3 runs = **120 trials per setup**, over one private two-month workspace: ~77,000 events → ~11,000 records, ~120 MB of Markdown, two humans plus agents. Harness OpenCode, model DeepSeek v4.1 Flash (high effort), 1 M input-token cap. Tokens per fully correct answer: **172k (SQLite MCP) vs 653k (typed Markdown + JSON index) vs 7.5 M (Markdown + wikilinks)**. Median 5 steps vs 30.5; ~6× faster.

**Not measured / not proven.** One workspace, one model, one harness, questions written by the vendor; the dataset is private and the authors call it "authentic but not representative"; the prose arms were built by the same team and lack `kind`/`lifecycle`, so — the post concedes — the comparison "does not isolate SQL". The question set, rubric and run configs are not in the repo. The 20× cost figure is **modelled**, not billed. There is no independent replication.

**What that means here.** The defensible claim is not "SQLite beats Markdown 40×". It is: *a typed, indexed, queryable context layer with a stable schema and a small orientation surface beats making an agent crawl a file tree.* Their own strongest result — typed Markdown at 11.5× — shows that structure and an index do most of the work, and the author notes agents in the no-SQL arm wrote Python to do SQL-like queries. Native's own caveat is worth more than its headline: the win comes from filters returning rows and columns (intermediate text never enters context), a schema that makes those filters expressible, and fewer loop cycles — an inference from the teardown's analysis, not a claim the post makes.

LifeQuest's situation is *worse than the Markdown arm* in one respect: the agent has neither a filesystem nor SQL — it has 76 tools, no full-text search, and no cross-domain query. There is no `search` verb anywhere in `vault-core`. So the opportunity is larger than Native's benchmark implies, and the fair baseline to measure against is today's tool-only path, not Markdown.

---

## 2. What Native built, and what transfers

Native is a Rust engine + MCP server + event log; the public snapshot is a curated read-only selection, not development history (16 commits). Detail is in the [teardown](2026-10-29-native-context-layer-teardown.md); here is the transferable design.

| Mechanism | What it buys | Fit for LifeQuest |
|---|---|---|
| **Append-only event log is authority; `records`/`links`/`facets`/search are rebuildable projections**, written in one transaction; replay + conformance proves rebuilt = live | Audit, undo, "what changed", deterministic rebuild, agent provenance | **High.** LifeQuest already has an append-only `log.jsonl` with `actor` — but it is an audit trail, not authority. Promoting it is the keystone change. |
| **Closed record spine (11 types) + open `kind` + typed facets** | SQL-filterable semantics without schema churn | **High**, but simpler: LifeQuest's natural spine is smaller (doc, note, decision, project, task, goal, review, page, signal, row, attachment). |
| **Typed links**: `supersedes`, `depends_on`, `part_of`, `relates_to` | A life is a graph: vision→goal→project→task; decisions supersede; notes reference domains | **High** and currently absent — JSON files are flat, links are prose. |
| **`search` (FTS5), `query_sql` (one read-only SELECT over ~16 logical relations), `as_of` temporal reads, `start_work` bounded pack, `whats_changed`, guides-as-tools, `bootstrap`** | The actual token win; one call per task instead of a crawl | **High**, behind the loopback door, with the guardrails in §4.4. |
| **Tool-surface discipline**: measured 90 tools / 225 KB of descriptors (legacy) vs 27 / 71 KB (focused); executor catalogue | Less context spent on schemas; agents stop guessing | **High and cheap.** LifeQuest advertises 76 tools and does not measure their schema cost. |
| **Mentions stored as id + byte span + authored label** in message revisions | Reliable `@`-references that cannot drift into edited text | **High** — this is the real mechanism behind "slash/mentions", not a slash-command API (§4.6). |
| **Markdown vault as a generated read-only projection** (184 MB / ~11k files over a ~2.5 GB copy) | Human/Obsidian/portability at 11.5× | **High as a destination**, and it resolves the encryption problem: one authoritative encrypted store, plaintext only on explicit export. |
| Per-record visibility grants, hosted-canonical sync, federation, Postgres/Turso adapters | Multi-user, multi-device, shared context | **Low.** Single operator, single machine; do not port. |

**Two cautions.** Native is **AGPL-3.0-only**: read it for architecture, do not copy code into a private product, or the licence travels with it. And Native **does not encrypt at rest at all** — its self-hosting guide delegates confidentiality to OS file permissions ([teardown §8](2026-10-29-native-context-layer-teardown.md)). That is the gap where LifeQuest can be materially better than the project it is borrowing from, and it is worth being explicit about that in the product story: *same context architecture, with the privacy layer Native does not have.*

---

## 3. What LifeQuest has today (the honest gap)

From the [inventory](2026-10-29-vault-storage-inventory.md), verified against the tree:

- **~17 prescribed file families (dozens of path patterns)** under one root: doctrine Markdown (`domains/<slug>/{premise,what,why,how}.md`), daily notes (`notes/daily/<date>.md`), library/projects/reviews/planning Markdown, Decisions and signals as one JSON file each, Life Map as one large JSON, pages and views as JSON, `.lifequest/log.jsonl`, plus per-domain `data/domain.sqlite`, `registry.json`, `books.json`, `files/`, `mappings/`, `sync-*.json`, `conflicts.json`.
- **One SQLite schema, no indexes beyond the primary key, no FTS:** `rows(database_id, id, created_at, updated_at, cells JSON)`, opened per operation, `PRAGMA journal_mode=WAL` and `CREATE TABLE IF NOT EXISTS` on every open (`packages/vault-core/src/domain-databases.ts:120-135`). Filtering is JSON1 `json_extract` (`views.ts:1148-1174`).
- **76 MCP tools** from one constant (`packages/vault-core/src/index.ts:340-353`), advertised identically by both loopback doors. **No tool takes raw SQL.** The only SQL surface is `run_script_block`, a keyword-allowlisted read-only SELECT (`script-block.ts:241`).
- **The life log is not an event source.** `appendLog` appends `{id, domainSlug, type, summary, payload, createdAt, actor}` to JSONL (`log.ts:32-56`); files remain authoritative, so the log cannot rebuild state or support `as_of`.
- **Every product write goes through one process.** Renderer IPC and both MCP doors land in Electron main; `vaultPaths()` is the only path builder, with segment validation and symlink containment (`paths.ts:220-413`). This is the single most valuable structural fact for encryption.
- **No retrieval layer at all.** Agents list and read; there is no `search`, no cross-domain join, no "what changed since", no graph traversal.

So the product already is a "vault of context" — but it is *stored* as context and not *queryable* as context. That is the gap, and it is a bigger gap than "database vs Markdown".

---

## 4. The context layer to build

### 4.1 One authoritative store, many projections

Target model, Native's shape adapted to one operator:

```text
writes ──► governed tool/domain operation
              ├── append canonical event (seq, actor, entity, before/after hash, intent)
              └── project into `vault.db` in the same transaction
                        ├── entries   (the record spine)
                        ├── links     (typed graph)
                        ├── facets    (typed metadata: amount, currency, date, metric…)
                        ├── FTS5      (title/body/summary, with contentless index)
                        └── attachments (content-addressed, encrypted blobs)
reads  ──► query layer (read-only views, FTS, as_of) ──► MCP tools ──► agent
                                                    └─► renderer / exports
exports ─► Markdown + JSON projections (explicit, operator-initiated)
```

The event log and `vault.db` live in the vault, encrypted (§6). Markdown becomes an export, not a second source of truth — which is what "I'm not attached to Markdown" unlocks, and what makes the encryption unit defensible.

### 4.2 Schema sketch (deliberately small)

```sql
CREATE TABLE events (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  actor TEXT NOT NULL,            -- 'operator' | 'agent:<id>' — never model-controlled
  kind TEXT NOT NULL,             -- entry.create | entry.update | link.create | decision.file …
  entity_id TEXT, payload TEXT NOT NULL,   -- JSON; before/after hashes
  intent TEXT, run_id TEXT, parent_seq INTEGER
);
CREATE TABLE entries (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,      -- doc | note | decision | project | task | goal
  domain TEXT, title TEXT, summary TEXT, body TEXT,
  lifecycle TEXT NOT NULL DEFAULT 'active',     -- active | archived | deleted
  maturity TEXT, valid_from TEXT, valid_to TEXT, -- temporal reads without replay
  created_at TEXT, updated_at TEXT, deleted_at TEXT,
  source_path TEXT, content_hash TEXT, seq INTEGER
);
CREATE TABLE links (
  src TEXT NOT NULL, dst TEXT NOT NULL, rel TEXT NOT NULL,   -- supersedes|depends_on|part_of|mentions|evidence_for
  note TEXT, created_at TEXT, PRIMARY KEY (src, dst, rel)
);
CREATE VIRTUAL TABLE entries_fts USING fts5(title, summary, body, content='entries', content_rowid='rowid');
```

Facets: a `facets(entry_id, key, value_type, value_text, value_num, value_time)` table keeps money/metrics queryable without a column per kit. Rows from `domain.sqlite` become entries of `kind='row'` with `domain` + `database_id` faceted, so an agent can join spending to projects in one query.

### 4.3 The event log becomes authority — incrementally

`log.jsonl` is the seed; do not rewrite history. Phase the change: (a) new writes append canonical events with entity + before/after hashes in the same transaction as the projection; (b) import existing log lines as `legacy` events with `causal_status='legacy_unknown'` (Native's own pattern); (c) add the one invariant that matters: **projection must be rebuildable from events**, proven by an E2E that wipes `vault.db`, replays, and diffs. Everything else — undo, `whats_changed`, agent audit, provenance — falls out of that invariant.

### 4.4 The agent door (the actual token win)

Replace the flat 76-tool crawl with a **focused surface + executor + guides**, and measure the descriptor bytes of both:

- **Orient (cheap):** `bootstrap` (vault shape, domains, counts, recent activity, run id), `scan` (census by kind/domain/lifecycle), `describe_schema`, `read_guide`.
- **Retrieve:** `search` (FTS5, filters, limit), `query_context` (one read-only SELECT or WITH over a documented set of **views**, not tables), `get_entry` (with body preview + explicit re-read), `related` (link traversal), `history`/`as_of`.
- **Bounded packs:** `start_work` (entry + ancestors + decisions that govern it + dependency readiness + recent changes, one call), `period_pack` (exists as `get_period_pack` — keep and redact per §5.3).
- **Write:** existing governed tools, unchanged in authority model; every write appends an event and returns the resulting hash so the agent can verify.

Guardrails for `query_context` (this is the risky one): `PRAGMA query_only=ON`, single statement, `SELECT`/`WITH` only, no `ATTACH`/`PRAGMA`/`VACUUM`, authorizer or keyword allowlist as `script-block.ts` already does, view allowlist (never base tables), row cap (~500) and wall-clock cap (~2 s), per-call audit event naming the SQL and rows returned. On SQLite builds that expose `setAuthorizer` (Node's `node:sqlite` in Node 24) this is stronger; with the encrypted binding it has to be allowlist + `query_only` (a real, bounded regression — see §6.6).

**Why this is worth the work:** our baseline is worse than Markdown. If the eval in §4.5 shows a 5–10× reduction on our own vault, that is more meaningful than Native's vendor-run 40×.

### 4.5 Measure it ourselves (non-negotiable)

Before widening the surface, build the benchmark as an E2E rig, not a spreadsheet:

- 30–40 questions the operator actually asks (e.g. "what did I decide about the health protocol, and what superseded it?", "how much did I spend on X across domains last quarter, and which project was it for?"), 3 runs each, fixed model/harness.
- Two arms: **today's tool-only path** vs **new context surface**. Report tokens per fully correct answer, steps, wall time, and failed trials.
- Artifact: `apps/desktop/e2e/artifacts/context-eval.json` plus the harness command, repeatable on any branch, and a screenshot of the shipped screen that shows the answer. Per `AGENTS.md`, a skipped rig is evidence of nothing.
- Kill criterion: if the new surface does not beat today's path by ≥3× tokens per correct answer on our own questions, do not expand it — ship `search` + `bootstrap` only and stop.

### 4.6 Slash commands and `@`-mentions

Native has **no slash-command surface** in any public artifact (its composer is held); do not cite it as prior art. What it does have is the right primitive for mentions: a DB-free scanner that resolves `[[ref]]`/hex/URL forms and stores **`{target_id, span_start, span_end, authored_label}`** on the revision, so a reference cannot silently point into text it was not written against.

LifeQuest should do the same, and the same rule applies to slash:

- **One registration source.** A `/` palette and the MCP door both read `ALL_TOOL_DEFS`; a slash command is a UI alias (typed args, grant-checked, audited), not a second API. This is cheap and prevents drift — the same reason `ALL_TOOL_DEFS` exists today.
- **Mentions create links.** An `@`/`[[…]]` reference stores the entry id and span in the page/note/chat message, and projects a `mentions` or `relates_to` link into the graph. That is how a chat turn becomes navigable context instead of text.
- **Do not build a slash DSL.** If a command needs arguments, the tool schema already describes them; the palette should surface the schema, not invent a second grammar.

---

## 5. Privacy: what encryption at rest actually buys

### 5.1 The threat table

| Adversary | Plaintext vault today | OS-key-wrapped encrypted vault | + passphrase-wrapped recovery key |
|---|---|---|---|
| Someone else's OS account on the same machine | **Reads everything** | Blocked (key is under the operator's DPAPI/keyring) | Blocked |
| Stolen laptop / disk, OS not logged in | **Reads everything** | Blocked — ciphertext + DPAPI | Blocked |
| Cloud backup, OneDrive/Dropbox, private GitHub remote | **Reads everything** | Protected (ciphertext only) | Protected |
| Forensic recovery of deleted vault copies / temp files | Reads what it finds | Protected if temp is never plaintext | Protected |
| Backup restored on another machine | Works (that's the point) | **Fails** unless a passphrase-wrapped key exists | Works — this is the point |
| Malware running as the operator | Reads everything | **Defeated** (same user can call DPAPI / read process memory) | Mostly defeated (prompt is the only barrier) |
| Compromised renderer / XSS / malicious page script | Reads everything through the bridge | **Defeated** (app holds the key) | Defeated |
| Rogue or prompt-injected agent with a write grant | Reads what its grant allows | **Defeated** (the door is authorized) | Defeated |
| The model provider / Hermes transcript | **Sees whatever the companion sends** | **Unchanged** — this is the real hole | Unchanged |
| Legal compulsion with the machine present | Everything | Ciphertext, but DPAPI is reachable | Passphrase is the only real barrier |
| Cold boot / DMA | — | Out of scope | Out of scope |

**Read that table twice.** Encryption at rest is genuinely worth building — it converts "my life is plaintext in a folder, one accidental `git push` from permanent" into "my vault is safe to back up, sync and carry". What it does **not** do is make the app the only entity that can see your data: the app *is* the trust boundary, so anything that compromises the app sees plaintext, and the largest real leak is not the disk at all — it is the context the companion ships to a model provider on every turn.

### 5.2 The biggest privacy problems today are not the plaintext

Ranked by realistic harm, from the [security sweep](../security/2026-10-28-fort-knox-security-sweep.md):

1. **The installer is unsigned** (SUPP-01, still open). A compromised release feed is remote code execution with full vault access — no cipher helps. Fix: Authenticode + verify the signer before launching an update.
2. **Context sent to the model provider.** The companion is unscoped and acts as the operator; daily notes are redacted only for *scoped* agents (AGENT-02). There is no view of what left the machine. This is the privacy pillar's actual front line.
3. **Plaintext exports and git.** `books.json` is by design a plaintext ledger copy in the vault (`VISION.md:17-19`), and the vault is meant to be committed. One careless remote makes the ledger public; a stolen laptop makes it readable.
4. **Plaintext at rest** (VAULT-10) — real, but the least urgent of the four for a single-user Windows machine, and the one this memo is about.

**Recommendation: treat the privacy pillar as three layers, and say so in the product.**

- **Disk:** whole-vault encryption (§6).
- **App:** the existing hardening (navigation/sender guards, curated bridge, grants, path containment) — already largely done; encryption does not substitute for it.
- **Model:** a **context egress policy** that is only possible once the context layer exists: every entry/domain carries a `cloud: full | summary | never` policy (Health defaults to `summary`, Finance amounts redact by default, daily notes `never` unless the operator opts in), the context packer honours it, and every companion turn writes a `context_export` event listing entry ids + hashes + byte counts. Settings gets a **"What left this machine"** ledger. This is the feature that makes "private" verifiable rather than asserted — and it is a cleaner differentiator than encryption, because Native has neither.

### 5.3 "Only via the app or MCP" — what it really requires

Today this holds by construction: one writer process, both doors in-process, no CLI, no phone client (the "capture while the studio is quit" line in `VISION.md:82` has **no implementation** — the inventory found no standalone capture entry). Encryption strengthens the *offline* half of the claim and does nothing for the online half; the door's authority model does that.

Three exceptions must be decided, not drifted into:

| Exception | Today | If encryption ships |
|---|---|---|
| Operator git / backup | vault intended to be committed; SQLite gitignored so `books.json` is the committed ledger | Ciphertext is unmergeable and undiffable. Replace with **encrypted snapshots** (`VACUUM INTO` produces an encrypted backup — verified) + explicit unsealed export. Git stops being the live backup. |
| External editors (Obsidian/VS Code) and mtime reload | first-class (`vault-service.ts:352-378`) | Dead unless files stay plaintext or are decrypted to a working copy — which re-opens the hole. Decide: drop the workflow, or keep it and accept the leak. |
| App-quit capture (phone) | promised in VISION, unimplemented | A key that only exists while the app runs cannot serve it. Either delete the promise or design a capture daemon with its own narrowly-scoped key — a real security decision, not a scheduling one. |

---

## 6. Encryption design (recommended)

### 6.1 The unit is the vault, not the database

The ~17 file families include the most personal material: daily journals, Decisions with proposed doctrine bodies, receipts and medical attachments (≤25 MB each), the life map. A design that encrypts `domain.sqlite` and leaves `notes/daily/2026-10-28.md` readable has protected the ledger and published the diary. **Whole-vault or nothing.**

### 6.2 Two candidates, one recommendation

**Option A — Seal the folder (keep the layout).** Per-file AEAD for every non-SQLite file; SQLCipher for every SQLite file; paths and metadata stay as they are, or file names move into an encrypted manifest (stronger). Migration is mechanical but touches every writer.

**Option B — One encrypted book, projections out (Native's endgame).** One `vault.db` (SQLCipher) + content-addressed encrypted attachment blobs; Markdown/JSON are generated exports. One key, one file to back up, no filename or directory leak (today the tree leaks journal cadence and domain names), no merge conflicts, no plaintext export unless the operator asks.

**Recommendation: build A's crypto seam now, design toward B, and enter B through the context layer.** A is the only path that ships in weeks without destabilising the product; B is the right destination because it solves encryption, context and backup with one architecture — and the user is explicitly not attached to Markdown. The staging:

| Phase | Work | Value even if the next phase never ships |
|---|---|---|
| **P1 — Key + seam** | Vault key hierarchy, `openSqlite` cipher seam, SQLCipher for `domain.sqlite`, per-file AEAD, atomic writes, migration for an existing vault, E2E (encrypt → restart → read; wrong key; flipped byte; backup → restore elsewhere) | The privacy pillar is real for the densest data and for backups |
| **P2 — Seal files** | Wrap the remaining families behind the same seal seam, family by family; encrypted manifest for names; retire the live plaintext `books.json` in favour of explicit export | Journals, Decisions, receipts no longer leak |
| **P3 — Context DB** | Encrypted `vault.db` (entries/links/facets/FTS/events), focused tool surface, `query_context`, eval harness | Agent context layer, with the database born encrypted |
| **P4 — Converge** | Structured families become DB-authoritative; Markdown becomes export; git backup becomes encrypted snapshots | One book, one key, one backup; B reached |

Kill criteria: if P1's E2E reveals that per-file AEAD on the hot read path (vault open, `domain.json` on every tool call) cannot stay under, say, 150 ms on a realistic vault, stop and re-scope to DB+backups only, and say so honestly in the UI. A half-encrypted vault labelled "encrypted" is worse than a plaintext one labelled "protected by your OS account".

### 6.3 Key hierarchy

```text
recovery key (shown once)      OS store (safeStorage → DPAPI / Keychain / libsecret)
      │                                   │
 passphrase ──Argon2id──► KEK ──wrap──► vault master key (DEK, 256-bit, random)
                                                    │
              HKDF-SHA-256(DEK, info) ──────────────┤
                 info="lq:sqlite:"+vaultId+":"+relDbPath  → per-DB raw key (32B)
                 info="lq:file:"+vaultId+":"+relPath      → per-file AEAD key (32B)
                 info="lq:wrap:"+purpose                  → wrapping keys
```

- **No passphrase at vault creation** (VISION), so the default is an OS-wrapped DEK held in app `userData` alongside the existing secrets store (`secrets.ts` already does `safeStorage` + `0600`/`0700` with a documented Linux `basic_text` warning). The DEK **must not live inside the vault**, or a copied vault is decryptable.
- **Show a recovery key at creation, once**, as a passphrase-wrapped copy: `argon2id(passphrase, salt, m=64 MiB, t=3, p=1) → KEK → wrap(DEK)`, printable code, "I stored it" acknowledgement, never silently regenerated (`@node-rs/argon2` ships N-API win32-x64 binaries; `crypto.scryptSync` is the no-native fallback). This is the only way a backup is restorable on another machine — the unresolved tension the Walrus report flagged, and the difference between "encrypted" and "encrypted and recoverable". If the operator skips it, the UI must say plainly *"this vault is bound to this Windows account"* — not call it portable.
- **Derive per-DB and per-file keys with the path in the HKDF `info`.** Page ciphers have no associated data, so key derivation is how binding is achieved: a DB or file moved to another vault or path must fail to open rather than decrypt. Per-file AEAD also gets `AAD = vault id ‖ relative path ‖ format version`.
- Unlock = OS store first; passphrase fallback for a restore/move. Optional "require passphrase at launch" for stronger-than-OS security, which is the honest lever for the "other users of my machine" threat.
- Rotation: `PRAGMA rekey` works (verified); re-derive/rewrap per-DB keys and re-encrypt files under a new DEK version; key id + version recorded in the plaintext header so a rotation is resumable.
- **Never** put key material on a command line, in the environment, in logs, in Decisions, or in the vault. Note `apps/desktop/electron/secrets.ts` uses the **sync** `safeStorage` API, which Electron 44 deprecates and Electron 46 removes — migrate to the async API (with its `shouldReEncrypt` OS-key-rotation signal) as part of this work, not after.

### 6.4 What the spike proved on this machine (executed, not read)

| Test | Result |
|---|---|
| Electron 44.10.0 runtime | Node **24.22.1**, SQLite **3.53.4**, NODE_MODULE_VERSION 149; FTS5 ✅ and JSON1 ✅ available |
| `node:sqlite` with `PRAGMA key='x'` | **Silently accepted and does nothing** — unknown pragmas are ignored, and the file starts `SQLite format 3\0`. A naive implementation would believe it encrypted the database. This is the single most dangerous fact in this memo. |
| `better-sqlite3-multiple-ciphers` **13.0.3** on Node 22 and on Electron 44 | **Loads without `electron-rebuild`** (N-API prebuilds for win32-x64/arm64, linux, darwin). Earlier memo's Rust SQLCipher component is unnecessary. |
| Encrypted file | Header is ciphertext; `-wal` contains no plaintext while open; stock `node:sqlite` refuses it (`file is not a database`); wrong key → `SQLITE_NOTADB` |
| Perf (20k rows, WAL, one transaction) | writes **1.42×**, reads **1.18×**, size **+0.6%** — acceptable for a personal vault. The companion's smaller insert workload measured ~1.08×; overhead is workload-dependent, dominated by connection-open KDF and page-cache misses |
| `VACUUM INTO` from an encrypted DB | Produces an **encrypted backup** readable with the same key — the backup story is solved for free |
| Migration of an existing plaintext DB | `ATTACH … KEY`, `CREATE TABLE enc.…`, `INSERT INTO enc.… SELECT … FROM main.…`, `DETACH` works. (`sqlcipher_export()` is **not** available in sqlite3mc.) |
| **Temp/sort files** | SQLite3MC **2.4.0** (which the npm package bundles) writes **plaintext** temp files for large sorts: the companion spike captured a 2.4 MB temp file with 32,007 plaintext row fragments during a 300k-row `ORDER BY`. `PRAGMA temp_store=MEMORY` on every connection prevents it; upgrading to SQLite3MC ≥ 2.6.0 (released 2026-10-12, not yet in the npm package) adds encrypted temp files |
| Raw key path | `PRAGMA hexkey='<64 hex>'` is the documented no-KDF path; `db.key(Buffer)` interoperates; no passphrase ever reaches the cipher |
| Footgun | cipher **must** be set before the key on every connection; wrong order or wrong cipher is indistinguishable from a wrong key (`SQLITE_NOTADB`) |

Cipher: pin **ChaCha20-Poly1305** (`PRAGMA cipher='chacha20'`, the sqlite3mc default — AEAD, 32 reserved bytes/page, ~50 ms KDF, `+0.5%` size) and pass a **raw 256-bit key** via `hexkey` so no passphrase KDF runs on open; the KDF belongs on the passphrase-wrapped copy only. Do **not** use SQLCipher-4 compatibility mode (AES-256-CBC + HMAC, 48 reserved bytes, ~222 ms KDF, `+2%` size) unless there is a concrete need to open the file in SQLCipher tooling. Never set `cipher_plaintext_header_size`; pin the cipher in code and in a header/version field so a future change can never silently make a vault unreadable. For the loose files, derive a per-file key (§6.3) and use **AES-256-GCM from `node:crypto`** with a fresh 96-bit random nonce per write (safe because the key is per file, not long-lived-across-files); if the extra dependency is acceptable, **XChaCha20-Poly1305** with a 192-bit nonce is the lower-risk choice and is what the companion note recommends. Either way: `AAD = vault id ‖ relative path ‖ format version`, and no hand-rolled construction.

**Supply chain caveat.** The encrypted binding is MIT, 13.0.3, but it is a **single-maintainer fork** of `better-sqlite3` (34 MB unpacked incl. prebuilds), tracking a security-sensitive C dependency and bundling **SQLite3MC 2.4.0**. Pin the exact version, keep npm integrity/provenance, track upstream `better-sqlite3` and SQLite3MC releases, and treat "maintainer disappears, or the fork lags a SQLite CVE, or temp-file encryption only arrives with a 2.6.0 bump" as a real, owned risk — the fallback is building `sqlite3mc` from source behind the same `openSqlite` seam, which the seam makes survivable.

### 6.5 Implementation constraints inside this codebase

- **One seam.** Every SQLite open is `node:sqlite` today (`domain-databases.ts:120-135`, `ingest.ts:265-270`, `views.ts:1568/1222/1269`, `script-block.ts:241`, `books-export.ts:303`). Replace them with a single `openSqlite(path, mode)` that owns cipher + key + pragmas. The inventory's recommendation to hold one connection per open domain is worth taking at the same time.
- **Native module packaging is the hidden cost — four separate things must change, and only a packaged build proves them.** Today `apps/desktop/scripts/bundle-electron.mjs` bundles main with `external: ["electron"]` (so a `.node` dependency must be added to `external`), and `electron-builder.yml` sets `files: [dist/**/*, dist-electron/**/*]` — an explicit allowlist that **does not include `node_modules`**, so a runtime native dependency would be silently absent from `app.asar`. The change set is: add the binding to `apps/desktop` `dependencies`; mark it external in the esbuild main bundle; add it to electron-builder `files` and `asarUnpack` (`**/*.node`); keep `npmRebuild: false` (fine for N-API prebuilds); then re-run `npm run release` and `apps/desktop/e2e/packaged-smoke.mjs` on the Windows build machine — a dev checkout cannot prove packaging (§sweep item 2).
- **Atomic writes are already everywhere** (`atomic-write.ts`), which is exactly the shape a per-file `encrypt → temp → rename` envelope needs. Keep the temp file ciphertext-only.
- **Hot path:** `domain.json` and registry reads happen on nearly every tool call; decrypt-per-call must be cached in memory per open vault, or the phase P1 latency gate fails.
- **No plaintext leaks by construction:** `PRAGMA temp_store=MEMORY` on **every** connection (SQLite3MC 2.4.0 writes plaintext sort temp files — captured, not theoretical), no plaintext `-journal`/sorter files, no decrypted attachment on disk (stream decrypt to the renderer as a blob; the receipt path already goes through main), backups written outside the vault root (`VACUUM INTO` yields an encrypted file), and no plaintext export inside the vault by default.
- **Test the cryptography, not the UI.** The E2E must prove: restart → read; wrong key refused; one flipped byte refused; backup → restore on a "different machine" (different userData) with the recovery passphrase; migration from a plaintext fixture; and that no known plaintext string appears in any file the vault writes (grep the fixture for a canary).

### 6.6 What "top-notch" still will not give you

Be precise in the product language. With an OS-wrapped key, **any process running as the operator can decrypt**; a compromised renderer or a rogue MCP client sees plaintext through the app; the model provider sees every token the companion sends. Encryption at rest is a *data-at-rest and backup* control, not a *use* control. Claims like "only you can read it" are false the moment the app is running; claims like "safe to back up, safe on a stolen laptop, unreadable to another Windows account" are true and testable. Say the second.

Also note the regression to accept: with the encrypted binding, Node's `setAuthorizer` is unavailable, so the read-only SQL door relies on `query_only` + allowlist + caps rather than SQLite's authorizer. That is weaker and should be documented in the context-layer spec.

**What the cipher does not hide**, even when implemented well: file size, page count, growth rate and write bursts; access patterns and mtimes; the plaintext after unlock (in process memory, page cache and possibly a Windows crash dump); every export, screen, notification and model prompt; and an **evil-maid rollback** to an older, validly-encrypted database — page authentication detects tampering, not replacement. Each of those needs its own control (bounded exports with a warning, `temp_store=MEMORY`, crash-dump hygiene, a backup-freshness check), or an honest non-claim.

---

## 7. CLI: verdict and reasoning

**Necessary? No. Important? Only later, and only as an ops tool.**

Native ships one (`native init/import/connect/mcp/status/service` plus `search|get|sql|call`), and that is instructive: Native's CLI exists because its local node *is* the product and it has **no encryption at rest and no app authority boundary**. LifeQuest is the inverse: the app is the authority, the MCP door is the agent interface, and the key lives in the app.

What a vault-opening CLI would cost us:

- **A second key holder.** Either it reads the OS-wrapped DEK (so the DEK's protection is now two apps' worth of attack surface) or it prompts for the passphrase (fine for ops, terrible for scripts). Either way it widens the boundary encryption exists to create.
- **A second writer.** The inventory's hardest constraints include merge conflicts and single-writer assumptions; two processes on one vault is how you corrupt JSONL and SQLite.
- **Authority bypass.** MCP tools are grant-checked, actor-stamped, audited, and Decision-gated. A CLI that writes directly re-implements all of that or silently skips it.
- **It solves a problem we do not have.** Agents that can use a CLI can almost always use MCP; the ones that cannot are the ones you would not want holding a vault key.

What is genuinely useful, later:

- **`lifequest mcp-stdio`** — a thin stdio↔HTTP proxy that talks to the app's loopback door with the companion bearer. No vault access, no key. This gives CLI-only harnesses the same tools and grants as the companion.
- **Ops subcommands** for situations the app cannot serve: `vault backup` (encrypted `VACUUM INTO` + sealed files), `vault restore`, `vault rekey`, `vault doctor` (integrity, key version, orphaned temp files), `vault export --json|--md`. These either need the app or a passphrase — both honest.
- Distribution: ship it as a separate opt-in binary/script, not a default package dependency, so the attack surface is opt-in.

Verdict: **no CLI in the encryption or context-layer phases.** Revisit after P4. The debugging path encryption takes away (`sqlite3 vault.db`) is better replaced by `vault export` and the MCP `query_context` tool than by a third privileged process.

---

## 8. Does this fit the product?

The idea sharpens the existing thesis rather than bending it: local-first, no hosted copy, vault-is-identity, private by default. But it collides with four lines of `VISION.md`, and those collisions are decisions, not details:

| VISION line | Collision | Options |
|---|---|---|
| "The vault layout is LifeQuest's contract" (28) | Encrypted blobs are not a layout a human can read | Keep the layout as the *export* contract; the encrypted store becomes an implementation detail. Needs an explicit VISION amendment. |
| "A JSON export … is the git-portable form of the books" (17-19) | A live plaintext `books.json` inside an encrypted vault leaks the ledger | Move export to explicit, operator-initiated, outside the vault by default. Amendment. |
| "A private Git remote … is a welcome backup" (20) | Ciphertext cannot be diffed or merged; git stops being the live backup | Encrypted snapshots as the backup mechanism; git becomes archival. Amendment. |
| "Capture may write into the vault while the studio is quit" (82) | No key when the app is quit; no implementation exists today | Delete the promise, or design a capture daemon with its own scoped key. Amendment either way. |

Also implicit: external editors (Obsidian/VS Code) and the mtime-reload workflow die. That is a real loss and should be stated to the operator as such, not discovered later.

---

## 9. Decisions needed before code

1. **Encryption unit:** whole vault, default on for new vaults, skippable (VISION already allows) — confirm. Recommend: yes; default on; existing vaults get a one-way migration with confirmation and a plaintext backup retained until the operator confirms.
2. **Recovery:** offer a passphrase-wrapped recovery key at creation (recommended), or OS-store only and accept that backups are not restorable elsewhere? Recommend: recovery key, mandatory acknowledgement.
3. **Markdown's status:** sealed files that stay the vault (Option A), or the destination of "one encrypted DB + exports" (Option B)? Recommend: A now, B as direction; state in VISION that Markdown is a projection.
4. **Backup/git:** encrypted snapshots as the backup, explicit unsealed export for portability? Recommend yes.
5. **Context egress policy:** per-domain `full|summary|never` for the model, plus a "what left this machine" ledger? Recommend yes — it is the privacy pillar's actual front line.
6. **App-quit capture:** drop or fund? Recommend drop the VISION line until a scoped daemon design exists.
7. **Agent surface:** accept a focused ~20-tool surface plus `query_context` (a real change to how the companion works), measured by the eval before rollout? Recommend yes.
8. **Installer signing:** buy the certificate and wire Authenticode verification now; it is independent of this memo and more urgent than encryption. Recommend yes.

---

## 10. What I would do in the next two weeks

**Week 1 — prove the foundation, not the feature.**
1. Branch `feat/vault-key-seam`: add `packages/vault-core/src/crypto/` (key hierarchy, AEAD envelope, atomic sealed write) and `openSqlite` over `better-sqlite3-multiple-ciphers`; no product behaviour change behind a feature flag.
2. E2E rig `e2e/vault-encryption.electron.mjs`: create a vault, write a canary through every family, restart, read back; assert no plaintext canary on disk; assert wrong key and flipped byte fail closed; produce `artifacts/vault-encryption.json`.
3. Migration E2E from a plaintext fixture vault (ATTACH copy) + `VACUUM INTO` backup restored under a second userData with the recovery passphrase.

**Week 2 — the context index, born encrypted.**
4. `vault.db` schema (events/entries/links/facets/FTS) + projector that indexes current files and `domain.sqlite` rows without changing authority; rebuild-from-events invariant with a wipe-and-replay test.
5. `bootstrap` + `search` + `query_context` behind the loopback door, read-only, capped, audited; measure descriptor bytes before/after trimming the 76-tool surface.
6. Stand up the eval rig (§4.5) against today's path and the new one; publish the artifact. **This is the decision point for the rest of the programme** — not the demo.

Everything above can be developed against a fixture vault; nothing touches the operator's real vault until the phase is called ready under the `AGENTS.md` handover protocol, and any branch that migrates storage must be tested on a copy.

---

## 11. What would change my mind

- **The eval says the index doesn't help.** If `search` + `bootstrap` on top of today's tools gets within ~3× of the full query surface, stop at search and skip P3/P4 — the Native comparison would then be a vendor artefact, not a property of our product.
- **A local model becomes the default companion.** Then the egress risk collapses and the encryption story becomes the dominant privacy feature — invert the priorities.
- **The operator accepts plaintext.** Then encryption becomes opt-in, and the honest alternative is OS-account boundaries + encrypted off-site snapshots only (a credible, much cheaper position).
- **Phone capture comes back into scope.** A key that must be available while the app is quit changes the whole key hierarchy; solve that before P2, not after.
- **`node:sqlite` gains a key/VFS API.** Revisit the binding choice; today it has neither (Node 24 `node:sqlite` offers `setAuthorizer`, `limits`, `defensive` — useful, but no cipher).

---

## 12. Open questions

- No committed vault fixture exists, so real volumes (rows, file counts, total size) are unknown; the per-file AEAD latency gate needs a synthetic five-year vault to be meaningful.
- Whether `better-sqlite3-multiple-ciphers` ships clean Electron 44 prebuilds for **Windows x64 specifically** (this machine is Linux x64; packaging must be proven on the Windows build machine). The package lists `win32-x64.node`; that is evidence, not proof.
- Licence check for the binding and sqlite3mc before shipping (better-sqlite3 is MIT; sqlite3mc's terms and SQLCipher's BSD terms need a read).
- Whether Hermes/model providers can live with redacted/`summary` context without destroying companion quality — a product test, not an engineering one.
- Exact cost of retiring external-editor support: how many operator workflows depend on editing doctrine in another app?

---

## Sources

- HN submission: <https://news.ycombinator.com/item?id=50258875> (10 points, no discussion) · benchmark: <https://www.withnative.ai/research-and-posts/markdown-context-benchmark> · site: <https://www.withnative.ai/>
- Native repo: <https://github.com/withnative/native> (README, ARCHITECTURE.md, SELF_HOSTING.md, docs/, src/) · licence AGPL-3.0-only
- Companion research in this folder: [Native teardown](2026-10-29-native-context-layer-teardown.md) · [vault storage inventory](2026-10-29-vault-storage-inventory.md) · [SQLite encryption options](2026-10-29-sqlite-encryption-options.md)
- Repository: [VISION.md](../../VISION.md) · [security sweep](../security/2026-10-28-fort-knox-security-sweep.md) · [Walrus report](2026-10-19-walrus-integration-report.md) · [Rust decision memo](../superpowers/specs/2026-10-15-rust-rewrite-decision.md)
- Electron 44 stack: <https://www.electronjs.org/blog/electron-44-0> · Node SQLite API: <https://nodejs.org/api/sqlite.html>
- Encrypted binding: <https://github.com/m4heshd/better-sqlite3-multiple-ciphers> (13.0.3, 2026-08-07, MIT) · SQLite3MultipleCiphers: <https://utelle.github.io/SQLite3MultipleCiphers/> · changelog (2.4.0 vs 2.6.0 temp-file encryption, AEGIS): <https://github.com/utelle/SQLite3MultipleCiphers/blob/master/CHANGELOG.md>
- Electron `safeStorage` semantics and the sync-API deprecation: <https://www.electronjs.org/docs/latest/api/safe-storage> · SQLCipher design and performance: <https://www.zetetic.net/sqlcipher/design/>, <https://www.zetetic.net/sqlcipher/performance/>
- Spike commands and outputs are reproducible: `better-sqlite3-multiple-ciphers@13.0.3` installed in `/tmp/sqlcspike`, run under system Node 22.22.0 and `ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron` (44.10.0).
