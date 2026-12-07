# Native (withnative/native) teardown: the event log, the query door, and what "40×" measured

Research date 2026-10-29. Sources: the HN thread, benchmark post, marketing site, public GitHub snapshot. Claims marked **[inferred]** follow from cited material rather than being stated by it; 404s are called out.

**Executive summary**

1. Native is a Rust engine + MCP server for a shared context workspace: one append-only event log is authority, SQLite is the projection, Markdown a generated read-only mirror ([README](https://github.com/withnative/native/blob/main/README.md), [ARCHITECTURE](https://github.com/withnative/native/blob/main/ARCHITECTURE.md)).
2. Agents get SQL (`query_sql`), a 27-tool "focused" profile out of 90 registered tools, and a guide corpus; the token win is narrow typed reads, not embeddings ([inventory](https://github.com/withnative/native/blob/main/docs/tool-surface.generated.md)).
3. The 40× headline is 120 trials (40 questions × 3 runs) over one private 11k-record workspace, one model, one harness; the authors call the dataset unrepresentative ([post](https://www.withnative.ai/research-and-posts/markdown-context-benchmark)).
4. There is **no slash-command surface** in any public artifact; the "@-reference" analogue is a lexical mention scanner with byte spans ([src/mentions.rs](https://github.com/withnative/native/blob/main/src/mentions.rs)).
5. Native does **not** encrypt the vault at rest; its setup guide delegates confidentiality to OS permissions ([SELF_HOSTING](https://github.com/withnative/native/blob/main/SELF_HOSTING.md)).

## 1. What the open snapshot is

A curated read-only snapshot of a privately developed product, AGPL-3.0-only, contributions by invitation ([RELEASE_NOTES](https://github.com/withnative/native/blob/main/RELEASE_NOTES.md)). On 2026-10-29: 115 stars, 2 forks, 16 commits (2026-09-04 → 10-28), 1 contributor, no releases, Rust ≈ 48.8 MB ([API](https://api.github.com/repos/withnative/native), [languages](https://api.github.com/repos/withnative/native/languages)).

In: SQLite node, MCP-over-stdio server, tools, event log + projectors, query layer, export, Markdown renderer, tests, experimental federation. Held: hosted control plane, accounts, Workbench UI, desktop app, backups ([README](https://github.com/withnative/native/blob/main/README.md#what-you-can-run-today)). Per-capability maturity labels (`Current/Partial/Experimental/Directional/Held`) run throughout `docs/` — a practice worth stealing. Dependencies: `sqlx` 0.8 (SQLite), `rusqlite` 0.32 + bundled `libsqlite3-sys` 0.30, optional `turso` 0.8 and `sqlx-postgres`, `rmcp` 0.8.5 (Rust MCP SDK), `chacha20poly1305` ([Cargo.toml](https://github.com/withnative/native/blob/main/Cargo.toml)). **No SQLCipher**; the npm adapter is an auth shim, not a SQLite client ([package.json](https://github.com/withnative/native-plugin/blob/main/packages/mcp-stdio/package.json)).

## 2. Storage model: one log, projections, a typed record

Write path: MCP operation → authorization → governed domain operation → *append event + project, one transaction*. Projection tables are never independent truth; replay folds ordered events through the same projectors and conformance compares rebuilt vs live ([ARCHITECTURE](https://github.com/withnative/native/blob/main/ARCHITECTURE.md)). The log is append-only by trigger; columns include `seq, id, record_id, type, payload(JSON), actor, run_key, parent_key, intent, causal_status, created_at, act`; 50 canonical event types ([src/events.rs](https://github.com/withnative/native/blob/main/src/events.rs)). `causal_status ∈ {complete, import_incomplete, legacy_unknown}` records how far the log trusts its own causality.

The record is one `records` row (abridged):

```sql
CREATE TABLE records (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, kind TEXT, name TEXT, body TEXT,
  home_id TEXT REFERENCES records(id), lifecycle TEXT, owner_id TEXT,
  claimed_by_account TEXT, claimed_run_key TEXT, claimed_at TEXT, policy_anchor_id TEXT,
  persistence TEXT NOT NULL DEFAULT 'enduring',
  maturity TEXT, summary TEXT, last_activity_at TEXT,
  created_at TEXT, updated_at TEXT, deleted_at TEXT, archived INTEGER,
  is_current INTEGER, successor_count INTEGER)
```

`type` is a **closed spine of 11** (`Document, Program, WorkItem, Outcome, Entity, Collection, Resolution, Conversation, Message, Annotation, Configuration`); `kind` is the open extension point; `lifecycle` is a raw carrier interpreted by a separate relation; `home_id` is a one-home containment tree ([record-types](https://github.com/withnative/native/blob/main/src/mcp/guides/record-types.md)). Facets live in `facet_values / facet_observations / facet_times`, surfaced as flat `facet.<key>` YAML in the Markdown projection. Links are `(source_id, target_id, relationship, note)`; above them sits a heavier relationship model — event streams, support/contest assertions, reducer-computed `effective_relationships` ([DDL](https://github.com/withnative/native/blob/main/src/mcp/guides/sql-schema.md)). Messages are `Message` records with audience/speaker/expectation semantics. "Projects" are not a spine type — **[inferred]** they decompose into `Collection`/`WorkItem`/`Outcome` kinds.

"Vault" is ambiguous and it matters: product language means your context database, while [`docs/markdown-vault.md`](https://github.com/withnative/native/blob/main/docs/markdown-vault.md) defines *the* Markdown vault as a generated read-only folder view (184 MB in ~11k files for a workspace on a ~2.5 GB local copy) with no writes flowing back. "Everything is a file or SQLite row" is a projection statement.

## 3. The agent context layer

The default MCP surface is the **executor** catalogue (`call_executor` with `{"executor":"records_read","operation":"query_record"}`), not 90 flat tools ([tool-surface](https://github.com/withnative/native/blob/main/docs/tool-surface.md), [read_operations.rs](https://github.com/withnative/native/blob/main/src/mcp/executor_prototype/read_operations.rs)). Legacy complete registers **90 tools / 225 KB of descriptors**; focused is **27 / 71 KB** — Native measures the context cost of its own schemas ([inventory](https://github.com/withnative/native/blob/main/docs/tool-surface.generated.md)).

| Job | Verbs | Notes |
|---|---|---|
| Orient cheaply | `bootstrap` (orientation + run key), `scan` (census), `describe_schema`, `read_guide` | ~1–2 KB descriptors |
| Retrieve narrowly | `search` (FTS5), `query_record` (filter → traverse links/children/parents → count/aggregate, `as_of`), `query_sql` (one read-only `SELECT`/`WITH`), `get_structure` | `query_sql`: 16 relations local, 12 elsewhere |
| Budget per call | `get_record`, `start_work` (record + ancestors + linked resolutions + readiness + bounded comments), `get_dashboard` | one call per task |
| Coordinate | `set_intent`, `get_event_context`, `close_run`, `get_history`, `whats_changed`; same `run_key` everywhere | replayable, per-run provenance |
| Learn before writing | `preview_record_shape`, `resolve_facets`, `suggest_facet_values` | fail-closed schema |

Token wins come from five mechanisms the post separates: SQL filters return rows/columns so intermediate notes never enter context; the typed schema makes those filters expressible; schema cards and guides replace trial-and-error; fewer loop cycles (~7× of the cached-input win); a small focused surface. Search is lexical FTS only ([tool-surface](https://github.com/withnative/native/blob/main/docs/tool-surface.md)).

## 4. The benchmark: what it measured and what it proves

Four projections of the same log — SQLite MCP, Native-to-Markdown (typed frontmatter + JSON index), Markdown + wikilinks, plain Markdown. 40 team-authored questions × 3 runs = **120 trials per setup**, OpenCode harness, DeepSeek v4.1 Flash (high effort), 1M input-token cap per question; ~77,000 events over two months → **~11,000 records, ~120 MB Markdown**, two humans plus agents ([post](https://www.withnative.ai/research-and-posts/markdown-context-benchmark)).

| Measure | SQLite MCP | Native→Markdown | Markdown + wikilinks |
|---|---:|---:|---:|
| Tokens per fully correct answer | 172k (43.5× fewer) | 653k (11.5×) | 7.5M |
| Median peak context | 30k | 47k | 89k |

Also claimed: ~6× faster median answers, median 5 steps vs 30.5, and 97% fewer failed trials at a fixed 1M budget (Native vs wikilinks) ([site](https://www.withnative.ai/)). The 10–30× cost reduction is **modelled, not billed**: the post exposes cache-discount and output-premium sliders (defaults 90% and 4×) and says total tokens ≠ cost.

Stated limitations: private, "authentic but not representative" dataset; questions generated by the team that built the system; one workspace, one model, one harness; the prose projections were built by that team and the post concedes their missing `kind`/`lifecycle` means "this comparison does not isolate SQL"; plain Markdown was flattered by exact title substitution. **[inferred]** No independent replication, confidence interval, or small-vault comparison. It does not prove 40× for another vault, write-heavy work, latency, security, or multiplayer sync. The question set, rubric and run configs are **not** in the repo — `benchmarks/` returns 404 and only engine micro-benchmarks exist; the post says reproduction material is "preparing to open-source".

## 5. Slash commands and mentions

No slash-command surface found on the site, in the benchmark post, in `docs/`, in the HN thread, or in the plugin repos ([plugins](https://github.com/withnative/plugins), [native-plugin](https://github.com/withnative/native-plugin) ship skills, not commands). The desktop composer that would host one is *held*, so its behaviour is **[unverified]**.

What exists is a mention layer: `src/mentions.rs` is a DB-free scanner for `[[hex]]`, `[[name]]`, bare 7-hex prose refs and `n8v.to` URLs, emitting UTF-8 byte spans and a lookup key; resolution/visibility live in `mcp::record_ref`. Message edits store the effective mention set as `MessageRevisionMention { mention_id, target_record_id, span_start, span_end, authored_label, ... }`, so a span cannot point into text it was not written against ([src/events.rs](https://github.com/withnative/native/blob/main/src/events.rs)). Copy that for `@`-references: stored id + span + authored label.

## 6. Sync, local-first, "cloud of your choice"

Hosted workspace is canonical; teammates share it with per-record visibility grants ([README](https://github.com/withnative/native/blob/main/README.md)), while a laptop holds a **read-only standby replica** refreshed every minute by applying hosted "acts" in place, with a 5-minute recovery-point objective and no offline writes to canonical state in Milestone 1 ([local-standby](https://github.com/withnative/native/blob/main/docs/local-standby.md)). "Local-first collaboration" here means local reads + hosted authority, not peer CRDT sync. Cross-server sharing is experimental federation: encrypted JOSE-HPKE envelopes, receipts, a store-and-forward relay, explicitly "not an operated directory or trust service" ([federation-transport](https://github.com/withnative/native/blob/main/docs/federation-transport-v1.md)).

The benchmark's "self-host it in a cloud of your choice" is **ahead of the code**: full self-hosting (apps, sign-in, teams) is "Not yet" on the README roadmap, with a paid managed cloud planned ([README](https://github.com/withnative/native/blob/main/README.md#roadmap)).

## 7. CLI

Yes — both ops and agent surface. `native` ships `init`, `import` (Markdown → records), `enrich`, `connect`, `mcp --local [<db>]`, `node serve|connect --socket`, `login` (OAuth PKCE), `setup`, `service install|uninstall|status`, `status`, plus `search | get | sql | call` with machine exit codes (0 ok, 2 unreachable/bad args, 3 held, 4 refused, 5 uncertain) ([src/bin/native.rs](https://github.com/withnative/native/blob/main/src/bin/native.rs)). The MCP door is `mcp-stdio` / `native mcp` ([src/native_cli.rs](https://github.com/withnative/native/blob/main/src/native_cli.rs)).

## 8. Encryption at rest

Not addressed. The only crypto is federation transport (HPKE/JWE), a hosted "deployment keyring" wrapping hosted secrets, and `zeroize` on key material ([deployment_keyring.rs](https://github.com/withnative/native/blob/main/crates/artifact-runtime/src/deployment_keyring.rs)). Local custody is the OS: file access "gives access outside the MCP policy layer; use the operating system's file permissions" ([SELF_HOSTING](https://github.com/withnative/native/blob/main/SELF_HOSTING.md)). No SQLCipher and no passphrase in the local route. For an encrypted-context-layer branch this is the biggest gap: "whoever holds the file owns it" is the opposite of LifeQuest's threat model.

## 9. Native mechanism → what it buys → fit for LifeQuest

| Native mechanism | What it buys | Fit |
|---|---|---|
| Append-only event log + rebuildable projections | Audit, replay, `as_of`, undoing agent work | **High** — LifeQuest already keeps `log.jsonl`; promoting the log to authority is the keystone change |
| Closed spine + open `kind` + typed facets | SQL-filterable semantics without schema churn | **High**, though domains may want a weaker spine + domain facets |
| `query_sql` over audited logical relations | Biggest token win; joins instead of file reads | **Medium-high** behind the loopback MCP door; needs read-only authorizer, timeouts, caps |
| 27-tool focused surface, descriptor bytes measured | Less context spent on tool schemas | **High and cheap** — measure LifeQuest's descriptors today |
| Orientation verbs + guides-as-MCP-tools | Agents stop guessing | **High** |
| Bounded working context (`start_work`, `get_structure`, `whats_changed`) | One call per task instead of a crawl | **High** |
| `run_key` + `set_intent` + `get_event_context` | Per-agent provenance, replayable sessions | **Medium-high** |
| Markdown projection with typed frontmatter + JSON index | Human/Obsidian fallback at ~11.5× (vs 43.5×) | **High** — cheapest partial win; Markdown as generated view, not authority |
| Mentions with stored spans | Reliable `@`-references | **High** |
| Shape preview before write; `export_snapshot` | Fewer malformed writes; verified backup | **Medium / High** |
| Hosted-canonical replica, per-record ACLs, federation, ~150-table schema | Team/multiplayer features | **Low** — single operator |

**Steal:** log-as-authority + projections, SQL as the agent door, small-surface discipline, mentions-with-spans, `run_key` provenance, guides-as-context. **Do not port:** AGPL code, the Rust rewrite (LifeQuest is TypeScript/Electron), hosted-canonical sync, per-record policy machinery, or the 40× number as a promise.

## Open questions / unverified

- **Slash commands**: no public implementation; desktop composer is held. Do not cite Native as prior art for a slash surface.
- **Benchmark fairness**: question set, rubric, prompts, run configs unpublished; the number includes failed-attempt spend and one workspace. No independent replication.
- **Which MCP surface was benchmarked**: the post says "local SQLite … with some convenience tools", never pinning focused-27 vs legacy-90. **[inferred]** a smaller benchmark-specific surface.
- **Broken doc link**: `docs/local-standby.md` cites `v2-continuity-n2-n3.md`, which returns **404** in this snapshot ([check](https://raw.githubusercontent.com/withnative/native/main/docs/v2-continuity-n2-n3.md)) — evidence of a lossy curated selection.
- **Encryption**: no storage-crypto dependency exists, but a private upstream may differ.
- **"Cloud of your choice"**: roadmap, not shipped self-hosting. **Maturity**: 16 snapshot commits are not development history.

## Sources

- HN: https://news.ycombinator.com/item?id=50258875 (10 points, 1 flagged/dead comment, 2026-10-29)
- Benchmark: https://www.withnative.ai/research-and-posts/markdown-context-benchmark · site: https://www.withnative.ai/
- Repo: https://github.com/withnative/native — README, ARCHITECTURE, SELF_HOSTING, RELEASE_NOTES, docs/, src/
- Plugins: https://github.com/withnative/plugins · https://github.com/withnative/native-plugin
