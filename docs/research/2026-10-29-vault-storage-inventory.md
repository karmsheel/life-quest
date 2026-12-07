# Vault storage inventory — what encryption must wrap

**Date:** 2026-10-29 · **Scope:** the vault on disk and the code that touches it (`packages/vault-core`, `apps/desktop/electron`, `apps/desktop/src`) · **Base:** `d1de9b8` · **Method:** read-only audit of layout builders, writers, the SQLite layer, the MCP surface, both doors, and non-app paths. No vault fixture is committed, so sizes are inferred from caps/specs, not measured.

## Executive summary

- The vault is a **plaintext folder of prescribed files plus one SQLite file per domain**, written from one main process through `vault-core` (`packages/vault-core/src/paths.ts:220-413`); no cipher, KDF, or key path exists (`docs/research/2026-10-19-walrus-integration-report.md:149-151`).
- **Every product write originates in the main process** — renderer IPC or the two loopback MCP doors (`apps/desktop/electron/vault-service.ts:269-277`, `apps/desktop/electron/map-tools.ts:148-159`).
- **76 MCP tools** are exposed (`packages/vault-core/src/index.ts:340-353`); none takes raw SQL, but `run_script_block` runs a read-only SELECT (`packages/vault-core/src/script-block.ts:203-278`).
- **One schema**: a `rows` table keyed `(database_id, id)` with JSON cells (`packages/vault-core/src/domain-databases.ts:126-133`) plus two ingest tables; no FTS5 or indexes; JSON1 `json_extract` is the filter vocabulary (`views.ts:1148-1174`).
- **Secrets sit outside the vault**: `safeStorage` `secrets.json`, a `0600` pairing-secrets file, and the bearer in `~/.hermes/profiles/lifequest/config.yaml` (`secrets.ts:79-149`, `companion-profile.ts:595-660`).
- **The contract is the hard part**: encryption must be skippable with no passphrase (`VISION.md:22-23`) while a plaintext JSON export and git remote keep working (`VISION.md:17-21`) and capture may write while the app is quit (`VISION.md:82`).

## 1. The complete vault layout on disk

Paths come from `vaultPaths()` (`packages/vault-core/src/paths.ts:220-413`), with segment validation (`:55-72`) and symlink containment (`:142-218`); all plaintext today.

| Path pattern | Written by | Size / notes |
|---|---|---|
| `lifequest.json` — vault id, name, schemaVersion | `createVault` only (`create-vault.ts:36-43`) | ~150 B, fixed |
| `domains/<slug>/domain.json` | `createVault` seeds 4 (`create-vault.ts:61-73`); `domain:update` | <1 KB × domains |
| `domains/<slug>/{premise,what,why,how}.md` — doctrine + `locked` frontmatter; `media/<uuid>.<ext>` images | `createVault` (`:75-85`); `update_document`/Decision (`decisions.ts:1428-1429`); operator images (`domain-documents.ts:260-290`) | few KB × 16; images ≤8 MB (`:28`) |
| `.lifequest/{settings,agents,connected-agents}.json` — Hermes URL, hires, paired-agent roster; pin boards, review skills, cache | `createVault` (`:50-58`); Settings/Personnel; pairing door (`paths.ts:250-253`); `pins.ts:377,422` | small |
| `.lifequest/log.jsonl` — one event/line with actor | `appendLog` → `fs.appendFile` (`log.ts:32-56`) | **unbounded**, no rotation (`…security-sweep.md:124`) |
| `.lifequest/{decisions,manual-decisions}/<id>.json` — incl. proposed body Markdown | `decisions.ts:368-372`; `manual-decisions.ts:169-172` | one file/proposal, never pruned |
| `.lifequest/{signal-chain/<id>.json,map.json,about.md,goals.json,automations.json}` | `signal-chain.ts:117`; `map/persist.ts:185-186`; `goals.ts:324-329`; `automations.ts:127` | map is the largest JSON |
| `documents/<id>.md`, `projects/<id>.md`, `reviews/<cadence>/<period>.md`, `planning/<cadence>/<period>.md` — library, projects, reviews, planning stubs | `library-documents.ts:129`; `projects.ts:360`; `reviews.ts:344-701`; `planning-stubs.ts` | grows with use |
| `notes/daily/<YYYY-MM-DD>.md`, `notes/ideal-state/<id>.md` — operator journal, Ideal State | operator only (`daily-notes.ts:104-137`; companion reads only — `daily-note-tools.ts:17,44`); `ideal-state.ts:127-133` | ~1 file/day; prose |
| `domains/<slug>/data/domain.sqlite` (+`-wal`,`-shm`) — `rows`, `ingest_batches`, `ingest_rows` | all row/ingest writes (`domain-databases.ts:120-135`, `ingest.ts:265-270`) | **volume centre**; gitignored (`domain-databases.ts:150-182`) |
| `domains/<slug>/data/registry.json` — database metadata, columns | `createDatabase`/`addColumn` under a mutex (`domain-databases.ts:190-249`); kit install | small |
| `domains/<slug>/data/books.json` — plaintext JSON export of every DB's rows | `exportDomainBooks` (`books-export.ts:27-60`); `db:exportBooks` (`main.ts:645`) | git-portable by design (`VISION.md:17`) |
| `domains/<slug>/data/files/<fileId>/<name>`; `data/{mappings/<id>.json,sync-*.json,conflicts.json,capture-threads.json}` — attachments, ingest mappings, adapter sync, capture map | `saveDatabaseFile` (`domain-databases.ts:908-958`); `ingest.ts`; `adapters.ts`; `capture.ts:247-271` | ≤25 MB/file (`:41`); rest small |
| `domains/<slug>/pages/<id>.json`, `domains/<slug>/views/<id>.json` — pages incl. **script** blocks; view specs | `pages.ts:304,372`; `script-block.ts:325-389`; `views.ts:2097-2135` | grows with use; script ≤16 KB |

`openVault` reads all of it eagerly on open (`open-vault.ts:44-171`).

## 2. The database layer, exactly

**Openers/flags.** `node:sqlite`'s `DatabaseSync` only: read-write in `domain-databases.ts:120-135` and `ingest.ts:265-270`; `{ readOnly: true }` in `views.ts:1568` (also `:1222`, `:1269`) and `script-block.ts:241`; `books-export.ts:303` for restore. Read-write opens run `PRAGMA journal_mode=WAL;` and `CREATE TABLE IF NOT EXISTS rows (…)` on every open (`domain-databases.ts:125-133`) — so a read creates the file and table (`…security-sweep.md:123`).

```sql
-- domain-databases.ts:126-133
CREATE TABLE IF NOT EXISTS rows (database_id TEXT NOT NULL, id TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, cells TEXT NOT NULL,
  PRIMARY KEY (database_id, id));
-- ingest.ts:169-196: ingest_batches(id, database_id, mapping_id, file_id, file_rel_path,
--   source_kind, fingerprint, status, created_at); ingest_rows(id, batch_id, cells,
--   source_cells, external_id, provenance, duplicate, status, created_at, updated_at)
```

**SQL building and binding.** Two parameterised builders, never value concatenation: `listRows` (`domain-databases.ts:606-618`; `LIMIT ? OFFSET ?` pushed into SQL for stable paging) and `buildReadSql` for views (`views.ts:1138-1185`; column ids ride as `$.<colId>` bind params, values through `toSqlBindable` — `sql-bind.ts:21-41`). Script blocks pass operator SQL through a keyword allowlist (`script-block.ts:35-97`) and bind at `:256`. Caps: `list_rows` 100/500 (`database-tools.ts:774`); `insert_rows` 200 (`:38`); 50 columns per create (`:46`); views 12/50 rows and 8 blocks (`views.ts:77-87`); script 200 rows/5 queries/16 KB (`script-block.ts:22-32`); ingest 20 000 rows/25 MB (`ingest.ts:49-53`).

**Agent-facing DB surfaces.** `DATABASE_TOOL_DEFS` (`database-tools.ts:62-266`): reads `list_databases`, `get_database`, `list_rows`, `get_row`, `list_decisions`; writes `upsert_row` (no id = create, applies now; with id = update, files a Decision), `insert_rows` (applies now), `delete_row` (Decision), `create_database` (applies now), `add_column` (Decision). `VIEW_TOOL_DEFS` (`views-tools.ts:78-293`): reads `get_dashboard`, `get_view`, `list_views`, `preview_view`; writes `save_view`, `arrange_dashboard` through the page lock. **Neither exposes raw SQL**; the only raw-SQL surface is the read-only, domain-scoped `run_script_block`.

## 3. The agent surface

**76 tools** from one constant, `ALL_TOOL_DEFS` (`index.ts:340-353`), advertised identically by both doors and the planner (`map-tools.ts:82-85`, `pairing-door.ts:891-935`).

| Family | Read/write |
|---|---|
| Map/tasks/day types (27: `get_state`, `get_week`, `get_doctrine`, `create_year`…`reset_week`, `create_task`…`delete_task`) | writes apply immediately, no Decision (destructive: `AGENT-07`, sweep `:114`) |
| Goals (3), Documents (4), Projects (5), Daily notes (2), Pages (2), Signals (3) | reads direct; mutations file Decisions; daily notes/pages read-only; signal create applies immediately |
| Reviews (8: `get_review`…`write_review_skill`) | `unlock_review` user-only (`AGENT-14`); `write_review` companion-only |
| Capture (3: `capture_transaction`, `undo_capture`, `correct_capture`) | apply immediately; must name what was logged (`LAWS/DATABASES.md:16-17`) |
| Script (2: `apply_script_block`, `run_script_block`) | apply writes a page block immediately (`VISION.md:64`); run is read-only SELECT |
| Databases (10), Views (6) | §2; views gated by the board lock |

**Scoping** lives in `pairing-grant.ts`: a grant is `{access: read|write, domainSlugs[], schedule}` (`:37-43`); `toolAllowed` default-denies unclassified and companion-only tools, requires Write for writes and `financial` for capture (`:237-278`); every write's named domains are checked per call before the body (`:216-224`, enforced `map-tools.ts:177-195`); `effectiveGrant` drops archived domains (`:285-302`). The **companion is not scoped** — it acts as the operator (`map-tools.ts:65`, `pairing-door.ts:93`).

**Two doors**, both `127.0.0.1`, both MCP on `POST /mcp`, auth before the MCP server exists (`pairing-door.ts:1-13,46-50`). **Local `8643`** takes the companion bearer (full vault) or a new bearer + `X-LifeQuest-Name`, filing one pending pairing Decision (`:1-13`; spec `2026-10-03-mcp-agent-pairing-design.md:14,40-63`). **Invite `8646`** also needs a single-use 24 h invite code, forwarded through a tunnel the operator owns (`:4-9`; spec `:14`). Plain HTTP with Host/Origin checks, a 1 MiB cap and rate limits (`:67-88`); one vault per door, rebinding on switch (`mcp-server.ts:123-149`).

## 4. Non-app access paths — can an app-held key work?

| Path | Reads/writes the vault outside Electron main? | Evidence |
|---|---|---|
| MCP doors (companion + paired agents) | **No** — listeners and tools run in-process | `pairing-door.ts:14-22` |
| Hermes companion process | **Not by path** — only through the door; its profile carries a URL + bearer; transcripts stay with Hermes | `companion-profile.ts:595-660`; `VISION.md:25` |
| Operator's git | **Yes** — the vault is meant to be committed; SQLite/cache gitignored | `domain-databases.ts:150-182` |
| External editors | **Yes** — doctrine/map/goals re-stat'd on focus with a reload prompt | `vault-service.ts:352-378` |
| JSON export / restore | **No** — main IPC; restore explicit, confirmed, `.bak` first | `main.ts:645-646`; `books-export.ts:270-330` |
| FX refresh | **No** — main fetches hourly, writes `registry.json` in the vault | `main.ts:1428-1450` |
| Sheet / Notion / URL adapters | **No** — HTTP only in main's transport; sync on open | `adapter-transport.ts:1-50` |
| Auto-update | **No** — `updater.ts` has no vault reference | `apps/desktop/electron/updater.ts` |
| Repo `e2e/` scripts | **Yes** — Node scripts import `vault-core` and write the operator's real vault | `apps/desktop/e2e/dashboard-live-summary.mts:1-30` |
| Phone client / capture while quit | **Not implemented** — no client, no CLI, no standalone capture; a phone client is a stated non-goal | spec `2026-10-03-…:228`; `package.json` |

**Verdict:** an app-held key is viable for every *product* path (one writer process), but not without a decision on operator git/backup, external editors, `e2e/` scripts, and `VISION.md:82`'s app-quit capture — no code exists for the last, and a key that lives only while the app runs cannot serve it.

## 5. Secrets and trust boundaries today

| Secret / boundary | Where it lives | Evidence |
|---|---|---|
| Hermes API key, adapter secrets | `userData/secrets.json`; `safeStorage.encryptString` → base64; `0600` in `0700`; no plaintext fallback in code | `secrets.ts:79-149` |
| Companion bearer; invite codes | `userData/pairing-secrets/<vaultId>.json` — 32 random bytes base64url, `0600`/`0700`; codes hashed, single-use, 24 h | `pairing-secrets.ts:22-28,266-280,76-95` |
| Same bearer, second copy | `~/.hermes/profiles/lifequest/config.yaml` → `mcp_servers.lifequest.headers.Authorization` | `companion-profile.ts:595-660` |
| Vault id, recent vaults, active lens | `userData/recent.json` — explicitly not in the vault | `recent-vaults.ts:12-44`; `README.md:152` |
| What must never sync from the vault | *Nothing today* — `LAWS/SECRETS.md:1` holds by construction | sweep `:162-173` |

Asymmetry: the bearer is outside the vault but opens it; a `safeStorage`-held vault key would sit beside it, so reading userData as the operator already yields both.

## 6. What encryption must cover, and what breaks if encrypted naively

**Constraints that box the design (quoted):**

- `VISION.md:22-23` — "Whole-vault encryption is welcome, on by default for new vaults, and skippable. Creating a vault does not require a passphrase."
- `VISION.md:28` — "The vault layout is LifeQuest's contract, including domain data and pages when those exist."
- `VISION.md:17-19` — "A JSON export of those tables is welcome as the git-portable form of the books. Restore from that JSON may rebuild the SQLite file as an explicit Settings action with confirmation."
- `VISION.md:82` — "Capture may write into the vault while the studio is quit."
- Also `VISION.md:24`, `:30-31`; `LAWS/SECRETS.md:1`; `LAWS/DATABASES.md:7,19`; `LAWS/NOTES.md:11`; `LAWS/COMPANION.md:5-9`; `LAWS/REVIEWS.md:5-8`; `LAWS/IDENTITY.md:1`.

| Family | Breaks if encrypted naively |
|---|---|
| `domain.sqlite` + WAL sidecars (must cover) | `node:sqlite` needs a real path (`domain-databases.ts:124`, `views.ts:1568`, `script-block.ts:241`); no SQLCipher; mishandled sidecars corrupt it |
| `.lifequest/log.jsonl` | appended line-by-line (`log.ts:52`); AEAD needs chunk framing or whole-file rewrite per event |
| Doctrine/library/project/review Markdown, daily notes, Decisions | external editors + git; `detectExternalDoctrineChanges` compares **mtime** (`vault-service.ts:352-378`); Decision bodies carry proposed document content (`decisions.ts:372`) |
| `books.json` (**decision needed**) | its purpose is a plaintext, git-portable export (`VISION.md:17`); encrypting defeats it, leaving it clear leaks the ledger |
| `pages/<id>.json` (script blocks) | parsed and executed by main (`script-block.ts:325-389`); decrypt before parse; scripts may `fetch` (`egress.ts`) |
| Attachments (`data/files/`, `media/`) | bytes go to the renderer as blobs and to Hermes re-encoded (receipt spec `2026-10-07-…:21-26,34-38`); decrypt in main, never on disk |
| `map.json`, `goals.json`, `pins.json`, `views/*.json`, `registry.json`, `domain.json` | parsed directly on read; `isDomainLive` hits `domain.json` on every database-tool call (`domain-databases.ts:137-148`); `registry.json` also written by hourly FX (`main.ts:1428-1450`) |

Two structural facts: SQLite is **gitignored** while everything else is committed (`domain-databases.ts:150-182`), so "encrypt the folder" splits the vault into a plaintext-git half and a ciphertext-book half; and **ciphertext cannot be merged** (`2026-07-19-…:335` already warns that `log.jsonl` and Decision files conflict on merge). `lifequest.json` probably stays clear: it identifies a vault before any key exists.

## 7. Rough size / volume

- **Domains and databases:** 4 seeded (`types.ts:156-161`); Overview is virtual (`VISION.md:56`); the finance kit ships **7** databases (`types.ts:842-850`), plus operator-created ones sharing one `rows` table.
- **Rows and files:** unbounded by schema; the spec's example is "50 of 12,000 rows" for a ledger (`docs/superpowers/specs/2026-09-28-vault-database-mcp-tools.md:980`); restore tolerates 1 M (`books-export.ts:79`); one log line per write, never rotated (`…security-sweep.md:124`); one daily note/day; one review per cadence-period (`types.ts:51-57`); attachments ≤25 MB (`domain-databases.ts:41`), images ≤8 MB (`domain-documents.ts:28`).
- **Unconfirmed:** average file sizes, rows per real vault, total vault size — nothing in the repo states them and no fixture exists to measure.

---

## The five hardest constraints for encryption

1. **No passphrase at creation, but a key that survives the machine.** `VISION.md:23` forbids requiring a passphrase; `VISION.md:20` wants a git backup restorable elsewhere. A `safeStorage`-only key dies with the Windows profile (`docs/research/2026-10-19-walrus-integration-report.md:150`).
2. **`domain.sqlite` cannot be encrypted as a file with today's stack.** `node:sqlite` opens a path (`domain-databases.ts:124`), WAL sidecars exist, and read-only readers open the same file concurrently (`views.ts:1568`, `script-block.ts:241`); the envelope must be a decrypted working copy or a different engine.
3. **The plaintext JSON export must stay plaintext.** `VISION.md:17-19` makes `books.json` the git-portable form of the books; encrypting the vault but leaving it clear leaks the ledger, encrypting it breaks its stated purpose.
4. **Git and external editors are first-class today.** Doctrine mtimes drive the reload prompt (`vault-service.ts:352-378`), the vault is a folder the operator syncs and edits elsewhere (`main.ts:1389-1396`), and merge conflicts are documented (`2026-07-19-…:335`).
5. **App-quit capture has no home for a key.** `VISION.md:82` promises capture while the studio is quit, but the only writers are inside main (`vault-service.ts:269-277`): either that promise stays unimplemented, or the key must reach a non-app process.

## What the code already gives us for free

- **One writer, one queue.** Every mutation funnels through `vault-service.ts`'s `enqueue` (`:269-277`), every tool through `executeTool` (`map-tools.ts:148-159`); a key can live in one place.
- **One path vocabulary.** `vaultPaths()` is the only way a vault path is built (`paths.ts:220-413`), with segment validation and symlink containment (`:142-218`): the envelope can sit at that seam.
- **A pure, testable core.** `packages/vault-core` has no Electron imports; every writer takes `root` and returns `Result`, so encryption is testable without booting the app.
- **`atomicWriteFile` everywhere.** Temp-file + rename is used by every writer above — the shape a per-file encrypt-then-rename envelope needs.
- **Caps on everything.** Row/query/byte caps bound the working set (`views.ts:77-87`, `script-block.ts:22-32`, `ingest.ts:49-53`, `pairing-door.ts:76`), so decrypt-to-memory has known ceilings.
- **A truthful agent surface.** The grant gate default-denies and never takes an actor from the model (`pairing-grant.ts:237-278`).
