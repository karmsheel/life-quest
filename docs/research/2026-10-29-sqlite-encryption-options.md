# SQLite encryption options for LifeQuest

**2026-10-29 · research note · tags: (E) verified by experiment here, (D) from docs/registry, (I) inferred.**

## Executive summary

1. **`node:sqlite` cannot be encrypted.** Electron 44.6.0 bundles Node 24.21.0 / SQLite 3.53.4 with no codec; `PRAGMA key` is silently ignored, the header stays `SQLite format 3`, the secret is greppable (E). There is no key API in the 44.x line.
2. **`better-sqlite3-multiple-ciphers` 13.0.3 fits today**: MIT, N-API prebuilds including `win32-x64`, loads in Electron 44 **without `electron-rebuild`** (E), offers page-level ChaCha20-Poly1305 or SQLCipher-4 compatibility.
3. **Cipher:** use the default sqleet **ChaCha20-Poly1305**, not SQLCipher-compat AES-256-CBC: authenticated, no legacy knobs, 32 reserved bytes/page, PBKDF2-SHA256 64,007 iterations (D); KDF measured ~50 ms vs ~222 ms (E).
4. **Keys:** random 32-byte per-vault DEK wrapped by `safeStorage` for a zero-friction default, plus recovery-key/passphrase-wrapped copy. On Windows, DPAPI protects against other users but **not other processes running as the same user** (D).
5. **The real leak is not page ciphertext:** bundled SQLite3MC 2.4.0 writes plaintext temp/sort files. A 300k-row `ORDER BY` produced an unlinked 2.4 MB temp file with 32,007 plaintext row fragments (E). `PRAGMA temp_store=MEMORY` is mandatory until SQLite3MC ≥ 2.6.0 ships in the npm package.
6. **Recommendation:** per-DB `better-sqlite3-multiple-ciphers` + ChaCha20-Poly1305, DEK-per-vault with HKDF-derived per-DB raw keys, `safeStorage` KEK + recovery key, `temp_store=MEMORY`, XChaCha20-Poly1305 envelope for non-DB files. Do not sell this as protection against MCP agents, XSS, or same-user malware.

## Constraints

- Electron 44.6.0 = Node 24.21.0, Chromium 152, ABI `modules=149`, `napi=10`, SQLite 3.53.4 (E; [releases.json](https://releases.electronjs.org/releases.json)). Installed is 44.10.0/Node 24.22.1; the lead's parallel spike agrees.
- Vault: per-domain SQLite DBs opened on demand via `DatabaseSync` (`packages/vault-core/src/domain-databases.ts`), plus Markdown/JSON/pages/attachments at 0644/0755 (VAULT-10).
- Packaging: esbuild bundles all but `electron`; electron-builder ships only `dist/**`+`dist-electron/**`, `asar: true`, `npmRebuild: false`. A native module needs an external, `node_modules` in `files`, `asarUnpack: **/*.node`, Windows-only prebuild pruning.
- Product: encryption default-on, skippable, **no passphrase at creation**, "copy the folder and the books come with it" (VISION.md). DPAPI-only keys break that portability promise.

## 1. Options

| Option | Status 2026-10-29 | Electron 44 | Verdict |
|---|---|---|---|
| **better-sqlite3-multiple-ciphers 13.0.3** (2026-08-07, MIT) | Bundles SQLite3MC **2.4.0** (E; 2.6.0 released 2026-10-12, [changelog](https://github.com/utelle/SQLite3MultipleCiphers/blob/master/CHANGELOG.md)). Single-maintainer fork + single-maintainer codec: supply-chain caveat. | N-API prebuilds (`win32-x64.node` etc.), loaded and encrypted under 44.6.0 with no rebuild (E) | **Pick this** |
| `@journeyapps/sqlcipher` 6.0.0 (2026-04-29, BSD-3) | SQLCipher 4 wrapper; Electron prebuilds not verified → rebuild via `@electron/rebuild` 4.2.1 (2026-10-06) | Classic ABI rebuild | Fallback for SQLCipher interop only |
| `@signalapp/sqlcipher` 4.1.0 (2026-08-20) | Signal's fork, **AGPL-3.0-only** ([npm](https://www.npmjs.com/package/@signalapp/sqlcipher), [repo](https://github.com/signalapp/Signal-Desktop)) | `node-gyp-build`, packaging work | **No** (AGPL, vendor-specific) |
| `node:sqlite` | No encryption API, no SEE/SQLite3MC codec; compile options only FTS5/TEMP_STORE=1 (E). `PRAGMA key` OK-but-no-op (E); `loadExtension` exists but SQLite3MC is a patched SQLite/VFS, not a supported loadable codec (D/I) | Built in | **Cannot use** |
| libSQL / Turso | `libsql` 0.5.29 Node binding (2026-03-25). Turso Database (new engine) has **experimental** page encryption (`--experimental-encryption`, AEGIS-256/AES-GCM, key in URI, first 100 header bytes plaintext — [docs](https://docs.turso.tech/tursodb/encryption)); not exposed through the libsql embedded path I could verify | Would replace the engine | **No** |
| Whole-file envelope / FUSE / EFS / BitLocker / FileVault / VeraCrypt | Plaintext while mounted; WAL, journal, `-shm`, VACUUM temp DB and sorter temp files live outside the envelope; crash leaves plaintext; cloud/backup captures half-written containers; no diffs/merge | WinFsp driver + signing | **No as primary**; BitLocker stays defense in depth |

Scope note: SQLCipher covers SQLite files only. Pages (`.md`), `books.json`, exports and attachments need their own envelope if "all data encrypted at rest" is literal.

## 2. Cipher choice

| | sqleet ChaCha20-Poly1305 (SQLite3MC default) | SQLCipher-4 compat (AES-256-CBC+HMAC-SHA512) |
|---|---|---|
| Auth / reserved per page | Poly1305 / 32 B | HMAC-SHA512 / 48 B |
| KDF | PBKDF2-SHA256, 64,007 iters (D) | PBKDF2-SHA512, 256,000 iters (D) |
| Measured KDF | ~45–61 ms (E) | ~222 ms (E) |
| DB size, 20k rows | +0.5% (E) | +2.0% (E) |
| Interop | SQLiteStudio/DB Browser with SQLite3MC, not SQLCipher | SQLCipher tools |
| Verdict | **Default** | Only for cross-tool recovery |

ChaCha20-Poly1305 is authenticated, needs no AES-NI, and avoids SQLCipher's legacy-mode foot-guns. SQLCipher-4 compat exists for interop and is slower here. SQLite3MC 2.6.0 adds AEGIS and ChaCha20 hardware acceleration; 2.4.0 does not (D). SQLCipher itself is AES-256-CBC + HMAC-SHA512 with random per-page IVs and 256k PBKDF2 iterations ([design](https://www.zetetic.net/sqlcipher/design/), [API](https://www.zetetic.net/sqlcipher/sqlcipher-api/)).

## 3. What page encryption hides — and does not

| Property | Hidden? | Notes |
|---|---|---|
| Content, schema, indexes, WAL, journal | Yes | Header and WAL are ciphertext; wrong key/cipher order → `SQLITE_NOTADB` (E) |
| Header/file type | Yes by default | `plaintext_header_size` can deliberately leak 16–32 bytes — never set it (D) |
| File size, page count, growth rate | **No** | Fixed page size + random file reveals approximate volume/change rate (I) |
| Access patterns, mtime, WAL churn, temp-file creation | **No** | Folder observation reveals opens/write bursts/compaction (I) |
| Post-unlock plaintext | **No** | Decrypted pages in memory/page cache; any process with the key reads all (I) |
| Temp/sort/VACUUM temp files | **No on SQLite3MC 2.4.0** | Captured 2.4 MB plaintext temp file (E); `temp_store=MEMORY` prevents it (E). 2.6.0 encrypts temps with random keys (D) |
| Key in memory, crash dumps | **No** | SQLCipher wipes/locks memory (D); Windows WER dumps/paging may capture pages |
| Backups/exports | **No** | `VACUUM INTO` stays encrypted (E); `books.json`/CSV/Markdown export is plaintext unless enveloped |

At-rest crypto is a theft/offline control, not an authorization boundary. VISION's "accessible only via the app or its MCP servers" is an IPC/token property; after unlock, an MCP tool call or XSS with bridge access reads decrypted data.

## 4. Key management

```
random 32-byte vault DEK (CSPRNG, main process only)
 ├─ A: safeStorage(DEK)                                  → userData/secrets.json (0600/0700)
 ├─ B: XChaCha20-Poly1305(DEK) ← Argon2id(passphrase) or 256-bit recovery key
 └─ HKDF-SHA256(DEK, "lq:sqlite:"+vaultId+":"+relDbPath) → 32-byte per-DB raw key
    HKDF(DEK, "lq:file:"+vaultId+":"+relPath)            → per-file key
    HKDF(DEK, "lq:mcp:"+purpose)                         → door/agent token wrapping
```

- **Rekey:** rewrap A/B and `PRAGMA rekey` DBs (works, E). **Raw keys:** `PRAGMA hexkey` is SQLite3MC's no-KDF path (D); `db.key(Buffer)` interoperates (E), so no passphrase reaches the codec and no password-derived key is reused.
- **Binding:** SQLCipher has no AD, so derive each DB key from vault id + relative path; a DB moved between vaults/paths will not open. Own-envelope files use AD = `vaultId || relPath || formatVersion`.
- **Nonces:** codec handles page nonces. File envelopes use **XChaCha20-Poly1305**, fresh random 24-byte nonce per write, store `nonce || ciphertext || tag`. Avoid 96-bit AES-GCM random nonces under one long-lived key (birthday bound ~2^32), never reuse across rekeys.
- **Passphrase KDF:** Argon2id m=64 MiB, t=3, p=1, 16-byte salt; `@node-rs/argon2` 2.2.2 ships `win32-x64-msvc` NAPI binaries (D). Node's `crypto.scryptSync` (N=2^17, r=8, p=1) is the no-native fallback.

**safeStorage semantics** ([docs](https://www.electronjs.org/docs/latest/api/safe-storage)):

| Platform | Backend | Other OS users | Other processes as same user |
|---|---|---|---|
| Windows | DPAPI | Cannot decrypt | **Can decrypt** ("not protected from other apps running in the same userspace") |
| macOS | Keychain item, app-scoped | No | Constrained by Keychain ACL, not a malware boundary |
| Linux | kwallet/gnome-libsecret, else `basic_text` (hardcoded password) | `basic_text` = no protection | **Yes**, plaintext-equivalent (D; observed `basic_text` in headless Electron 44.6.0, E) |

The synchronous `safeStorage` API used in `apps/desktop/electron/secrets.ts` is deprecated for removal in Electron 46; the async API adds `shouldReEncrypt` for OS-key rotation (D). Migrate before upgrading.

**The passphrase/recovery paradox:** "on by default, skippable, no passphrase at creation" plus "copy the folder and the books come with it" cannot all hold with a DPAPI-only key: it is not portable to another account/machine and a profile reset loses the vault. Resolution: OS-wrapped DEK **plus a one-time recovery key** (shown once, storable), optional passphrase as a second copy; if the operator skips both, say plainly the vault is bound to this Windows account. Hosted/escrowed recovery is out of scope for local-first.

## 5. Performance and operations

| 20k rows, median of 3 | Plain | ChaCha20 | SQLCipher-4 |
|---|---|---|---|
| Insert + index (ms) | 70 | 76 (+8%) | 65 |
| 500 indexed reads (ms) | 4 | 4 | 4 |
| VACUUM (ms) | 20 | 26 (+30%) | 33 (+65%) |
| File size (B) | 839,680 | 843,776 (+0.5%) | 856,064 (+2.0%) |

SQLCipher cites "5–15% overhead", dominated by open/KDF and cache misses ([performance](https://www.zetetic.net/sqlcipher/performance/)); our small-DB numbers agree. The lead's Electron 44.10.0 spike saw ~1.42× writes / 1.18× reads depending on workload — plausible once each op pays decrypt + HMAC. **Open-per-query is the main cost:** `domain-databases.ts` opens per call, so every open now pays the KDF (~50 ms ChaCha, ~222 ms SQLCipher) and must set `cipher`/`hexkey`/`temp_store=MEMORY` before any statement (D). Cache one connection per DB file or accept latency.

- **WAL** works and is encrypted (E); `-shm` is shared-memory state, but syncing a live directory with `-wal`/`-shm` is unsafe regardless ([SQLite WAL](https://www.sqlite.org/wal.html)). **Backups:** `VACUUM INTO` yields an encrypted copy needing the same key (E); `sqlcipher_export` is absent (D), so cross-cipher migration is ATTACH + `INSERT ... SELECT` into a keyed target. Raw copy is safe only when closed/checkpointed.
- **Git/sync:** ciphertext is a binary blob — no diff, no merge, every checkpoint rewrites it, old ciphertext and old keys persist in history. The JSON export is the git-portable form but **plaintext**; encrypt or explicitly classify it. Cloud-syncing live SQLite is a known corruption path.
- **Crash/packaging:** encrypted WAL replay works (E), but 2.4.0 plaintext temps can outlive a crash. NAPI prebuilds mean no `electron-rebuild`, but `files` must include the module, `asarUnpack: **/*.node` is required, and the 34 MB all-platform prebuild set should be pruned to `win32-x64`; `npmRebuild: false` is correct.

## 6. Threat model: what encryption at rest actually stops

| Attacker | Helps? | Honest assessment |
|---|---|---|
| Another local OS user | **Yes** | File perms + encrypted DB; DPAPI/Keychain blocks decryption. Largest real win. |
| Stolen laptop, off, no full-disk encryption | **Yes** | SQLCipher protects DBs; plaintext pages/JSON/attachments/temp still leak unless enveloped. |
| Stolen laptop, off, BitLocker/FileVault on | Yes, defense in depth | Adds little over FDE for this disk; covers copies/backups/synced vaults. |
| Backup/sync provider, cloud drive, git remote | **Only if everything is encrypted** | DB blobs opaque; `books.json`, Markdown, receipts, exports are not. Provider still sees size/timing/history. |
| Malware running as the same user | **No** | Reads `safeStorage` blobs, calls app IPC/tools, reads decrypted pages in memory, hooks SQLite. |
| Rogue/deceived MCP agent with valid access | **No** | MCP runs with app authority; crypto is transparent after open. Needs tool-level authorization/Decisions. |
| App-level XSS in the renderer | **No** | XSS can use the preload bridge (sweep UI-01); encryption does not gate IPC. |
| Physical DMA / cold boot / memory dump | **No** | Key and plaintext pages are in RAM while open; out of scope without OS hardening. |
| Evil maid editing ciphertext | Partial | AEAD detects tampering (`NOTADB`/corruption) but not rollback to an older encrypted DB/backup. |
| Future quantum attacker | Out of scope | 256-bit symmetric (ChaCha20/AES-256) is post-quantum adequate under Grover; passphrase strength is the weak link. |
| Lost/reinstalled OS profile | **Risk created** | DPAPI-only KEK makes the vault unrecoverable; recovery key/passphrase is mandatory for portability. |

## 7. Prior art

| Product | What they do | Lesson |
|---|---|---|
| **Signal Desktop** | Own SQLCipher fork (`@signalapp/sqlcipher`, AGPL) over Electron; long-lived message DB ([npm](https://www.npmjs.com/package/@signalapp/sqlcipher), [repo](https://github.com/signalapp/Signal-Desktop)) | Proves SQLCipher-in-Electron at scale, but you own the native build; AGPL is a constraint. Current key-wrapping not re-verified (I). |
| **Actual Budget** | Local SQLite on device/server; sync is a separate E2E layer; local-file encryption not in the docs ([sync](https://actualbudget.org/docs/getting-started/sync/)) | Local-first apps often encrypt the sync channel, not the local file. |
| **Obsidian** | No vault at-rest encryption; Obsidian Sync is E2E ([help](https://help.obsidian.md/Obsidian+Sync/End-to-end+encryption)) | Plugin/temp decrypts are the usual weak point; users accept OS-account confidentiality. |
| **Bitwarden / Standard Notes** | Client-side item encryption; local cache key wrapped by OS keystore; E2EE sync ([Bitwarden](https://bitwarden.com/help/bitwarden-security-white-paper/), [Standard Notes](https://standardnotes.com/help/security)) | Key material and local cache are the attack surface, not the cipher. |
| **Logseq / plain-Markdown tools** | Plaintext Markdown by design | Same position as LifeQuest today: OS account + disk encryption (I). |

Common failures: key beside the DB in plaintext config; key via CLI/env (`ps`, shell history, logs); decrypt-to-temp for search/export/backup; treating page encryption as agent sandboxing; forgetting `-wal`, `-shm`, temp files, JSON exports, crash dumps.

## 8. Recommendation

1. Use **`better-sqlite3-multiple-ciphers@13.0.3`** (externalized in esbuild, in `files`, `asarUnpack`ed, Windows prebuilds pruned, exact-pinned; npm provenance exists for 13.0.3, D). Keep `node:sqlite` nowhere near encrypted files.
2. Per-vault **32-byte DEK**, wrapped by async `safeStorage` in the existing 0600 `secrets.json`; add a one-time **recovery key** and optional Argon2id passphrase copy.
3. Per-DB key = `HKDF-SHA256(DEK, "lq:sqlite:"+vaultId+":"+relPath)`; open with `PRAGMA cipher='chacha20'`, `PRAGMA hexkey='<64 hex>'`, `PRAGMA temp_store=MEMORY`, `journal_mode=WAL` on every connection.
4. Encrypt non-DB content (pages, JSON exports, attachments) with **XChaCha20-Poly1305**, random 24-byte nonce, AD = vault id + rel path; make the git-portable export explicitly encrypted-or-excluded and document it.
5. Keep the skippable plaintext mode, but state in the UI: "encrypted to this Windows account; add a recovery key to move it".

**Would not do:** keep `node:sqlite` and wrap the file (decrypt-to-temp/FUSE); rely on BitLocker/EFS alone; use SQLCipher-4 compat without a concrete interop need; ship `@signalapp/sqlcipher` (AGPL); pass keys on the command line/into the renderer; advertise at-rest encryption as protection against agents, XSS, or same-user malware.

**Top five ways this goes wrong:** (1) forget `temp_store=MEMORY` and leak plaintext on the first big sort/VACUUM (demonstrated); (2) DPAPI-only key with no recovery path — OS reinstall/new machine/copied vault unreadable; (3) key in config/log/error/CLI/renderer/crash dump — crypto becomes decorative; (4) encrypt DBs but leave `books.json`, Markdown, attachments, git history and cloud backups plaintext while claiming "all data encrypted"; (5) open-per-query KDF latency tempts unsafe key caching — cache connections, not keys.

## Evidence and open questions

Ran: `node:sqlite` and `better-sqlite3-multiple-ciphers@13.0.3` under Electron **44.6.0** (cached official Linux build) and Node 22.22.0; 20k/300k-row timing, header/WAL/temp inspection, wrong-key and `VACUUM INTO` checks, `PRAGMA rekey`, `db.key`/`hexkey` equivalence. Read only: lead's Electron 44.10.0 spike (consistent), npm registry metadata (13.0.3, SQLite3MC 2.4.0, `@journeyapps/sqlcipher` 6.0.0, `@signalapp/sqlcipher` 4.1.0, libsql 0.5.29, `@node-rs/argon2` 2.2.2), Electron safeStorage docs, SQLCipher design/API/performance docs, SQLite3MC docs/changelog, Turso encryption docs. Not run: Windows packaging (`asarUnpack`/NSIS), real DPAPI/Keychain, a passphrase-recovery flow.

## What would change my recommendation

- `node:sqlite` gains a key/codec API (or Electron bundles SQLite3MC) — the native module and packaging cost disappear.
- `better-sqlite3-multiple-ciphers` updates to SQLite3MC ≥ 2.6.0, or gets an audit/second maintainer; conversely, maintainer/provenance degradation pushes toward a vendored build.
- A permissively licensed SQLCipher with Electron-44 NAPI prebuilds appears (`@journeyapps` prebuilds would qualify).
- Cross-machine vault portability **without** a passphrase or recovery key becomes a hard requirement — that forces an escrowed-key design or a different product decision (plaintext + OS account, as today).
- Windows Hello/TPM-backed KEK (CNG `NCryptProtectSecret`) becomes a requirement — worth a separate spike; DPAPI is not the ceiling.
- Anyone expects "encrypted against same-user malware/agents" — no local SQLite encryption delivers that; the answer is OS sandboxing/process isolation, not crypto.
