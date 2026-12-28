# Security

LifeQuest is local-first, so its security model is not "trust the server". There is
no server. The model is one operator, one machine, one vault folder, and a small
set of doors the app opens on purpose: OS secure storage for the companion
credentials, two loopback MCP doors for agents, the loopback phone door, the
GitHub release feed for updates, and the one privileged Electron window. This
page says where secrets live, which boundaries the code enforces, and what the
app refuses to do. Read alongside [Wiki home](./index.md).

## Where it lives

There is no Security tab. The controls are spread across the surfaces that own the
boundary, and the enforcement is in the main process.

| What you control | Where you see it | Enforced in |
|---|---|---|
| The built-in companion's endpoint and key | Settings → Hermes → **Built-in endpoint** | `apps/desktop/electron/harness/pi-settings.ts` |
| The Hermes API key | The chat rail when it is rejected, and the Hermes profile | `apps/desktop/electron/secrets.ts` |
| Which companion runs | Settings → Hermes → **Agents in this vault** | `apps/desktop/electron/harness/registry.ts` |
| MCP doors and their bind errors | Settings → Hermes → **MCP doors** (`Local`, `Invite`) | `apps/desktop/electron/mcp-server.ts`, `pairing-door.ts` |
| The phone door, pairing codes and paired phones | Settings → Phone | `apps/desktop/electron/phone-door.ts`, `phone-machine.ts` |
| Agent pairing and grants | Agents, and the pairing Decision in Decisions | `apps/desktop/electron/pairing-secrets.ts`, `packages/vault-core/src/pairing-grant.ts` |
| Update download and install | The rail's build number, Settings → Updates, the update band | `apps/desktop/electron/updater.ts`, `main.ts` |
| Database restore | Settings → Vault → **Books** | `packages/vault-core/src/books-export.ts` |
| Vault path containment | Any vault read or write | `packages/vault-core/src/paths.ts` |

The product invariant is one line: [LAWS/SECRETS.md](../../LAWS/SECRETS.md) —
API keys MUST NOT be stored in the vault.

## How to act on it

There is nothing to configure to "turn security on": the boundaries are always on.
What you do as the operator:

1. **Treat the vault as yours to protect.** It is plaintext on disk, so the OS
   account and your own backups are the confidentiality boundary.
2. **Point the companion at an endpoint you chose.** Its key is sealed by the OS
   and never enters the vault; with no keyring it lasts the session only.
3. **Read the doors.** Settings → Hermes → **MCP doors** says whether agents can
   reach the vault; Agents is where you approve or reject a pairing.
4. **Install updates and restores deliberately.** Nothing installs unless you
   press **Restart to update**; the download is the app's, the install is yours.
   **Books** still needs **Allow restore** armed.

## Where secrets live

| File | Holds | Protection |
|---|---|---|
| `secrets.json` in the app's `userData` | The Hermes API key per vault, and adapter secrets per vault and binding | Encrypted with Electron `safeStorage`, stored base64; file `0600` in a `0700` directory |
| `pi-endpoint.json` and `pi-endpoint.key` in `userData` | The built-in companion's endpoint URL, model and provider name (no secret), and its API key together with the endpoint it was entered for | Endpoint fields are plain JSON; in `pi-endpoint.key` the key and its bound endpoint are sealed in one `safeStorage` record (`0600` on POSIX), or held in memory for the session when `safeStorage` has no real seal (no OS keyring, including Linux `basic_text`) |
| `pairing-secrets/connected-agent-secrets.json` in `userData` | The companion bearer (256-bit), a SHA-256 hex of each connected agent's bearer (never the raw bearer), invite-code hashes with expiry and used-at stamps | `0600` in `0700`; repaired on read if an older build left looser modes |
| The Hermes profile's `config.yaml` | The companion's `Authorization` header for the `lifequest` MCP entry | Written `0600` by the app when a door binds |
| The Hermes profile's `.env` | The host's `API_SERVER_KEY` | Written `0600` by the app |
| `%LOCALAPPDATA%\@lifequestdesktop-updater\pending` | The downloaded installer, until it is launched or discarded | Verified against the feed's sha512; a failed or mismatched download is discarded |

`pi-sessions/` in `userData` holds the built-in companion's transcripts — see
below. None of these files is in the vault. A vault can be copied, synced, put in
git, or handed to another machine; a copy must never carry a credential, which is
why the pairing secrets, the Pi endpoint and the Pi transcripts live in `userData`
beside `secrets.json` rather than under `domains/<slug>/data/`.

**Where the vault is not.** The vault itself is plaintext by design — files the
operator can read, diff, sync and back up. Its confidentiality is the OS account's.
[VISION.md](../../VISION.md) calls whole-vault encryption welcome; it is not
implemented today, and this page does not pretend it is.

### The renderer never holds the raw key

The preload bridge exposes `secrets:hasHermesKey` (a boolean) and
`secrets:setHermesKey` (a write). There is no channel that returns a stored key to
the renderer. The Pi form is the same shape: the key field lives in the renderer
only long enough to be sent to main once; the form reads back whether a key is
stored, never the key itself. Chat turns, the model probe, the endpoint probe and
the Agents scan all run in the main process, which reads the key, builds the
request, and returns only the result. A renderer compromise therefore does not hand
over a key.

The built-in companion is not a second privilege boundary to cross: Pi runs *in*
the Electron main process and reaches the vault only through the MCP door with the
vault's companion token. It gets no shell, read or write tool of its own, and
`pi-coding-agent` — whose default loadout is exactly those tools pointed at a
working directory — is deliberately not a dependency.

`safeStorage` is used with no plaintext fallback *in the code*. On Linux without a
keyring Electron resolves it to the `basic_text` backend, where the bytes are
plain base64; the app detects that once per process and warns:

```
[secrets] OS keyring is unavailable; Electron safeStorage is using the plaintext
basic_text backend. Secrets in secrets.json are protected by file permissions only.
```

For Pi the same condition is handled without a warning: when encryption is not
available — no OS keyring, or Linux resolving to the `basic_text` backend that
`isEncryptionAvailable()` still calls available — the key is kept in memory for
the session, and the setup form says "This machine has no OS keyring, so the key
is kept for this session only." The sealed record is written `0600` on POSIX; on
Windows the per-user ACL on `%APPDATA%\LifeQuest` is the protection.

The endpoint a Pi key was entered for is sealed inside `pi-endpoint.key` beside
the key, not kept in a separate plaintext file: deleting a file cannot rebind
the key to a new host. Every request that carries the key checks the rule at the
moment of use — chat turns, the model-list probe the chat dock fetches, and
phone transcription — so an edit to `pi-endpoint.json` on disk is refused rather
than sent. A key sealed by an older build is adopted once on first use and then
migrated into the sealed record.

### Pi transcripts, and the vault's chat journal

The built-in companion owns its own sessions. One JSON file per chat lives in
`%APPDATA%\LifeQuest\pi-sessions\<vault id>\<chat id>.json`, written atomically
under a per-chat lock so a turn settling and a rename mid-turn both survive. An
id that is not a plain `[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}` segment — the same
rule the chat IPC holds it to — is refused as a file name rather than sanitised
silently. That store stays with the companion; it never enters the vault.

The studio's own transcripts are a separate thing. `LAWS/COMPANION.md` requires a
chat to outlive the harness that produced it, so each chat also has a journal at
`.lifequest/sessions/<chat id>.jsonl` inside the vault, written as each turn
settles. Its rows carry your text, the companion's answer and reasoning, steering
text and tool rows — so a vault that is copied, synced, or committed to git
carries the chats with it. Hermes transcripts stay with Hermes, in whatever store
its profile uses.

## The vault boundary

Every path that names something inside the vault goes through
`packages/vault-core/src/paths.ts`, which enforces two things.

**Segment grammar.** Every id or name that becomes one path segment — page id,
database id, project id, document id, view id, cadence, period, date, area slug,
media name, image id, attachment name — goes through `assertSafeSegment`. It
refuses both separators, the Windows drive/stream colon, NUL and control
characters, reserved characters, `.` and `..` (including an embedded `..`),
leading spaces, trailing dots or spaces, and anything over 128 characters. A
segment is untrusted content (an agent argument, a JSON field) turned into a
filename.

**Physical containment.** Lexical `..` checks cannot see a symlink, so
`assertPhysicalContainment` resolves the real vault root once per process and
walks every component below it with `lstat`. A component that is a symlink is
refused with `VaultSymlinkError`, whatever it points at — an in-vault link still
lets one area read another's directory. Reads and writes both go through it, and
the synchronous path builders destructive operations use do the same walk so a
recursive delete cannot follow a symlinked `domains/`.

Two deliberate allowances: the **vault root itself may be a symlink**
(`~/vault -> /data/vault`) — what is refused is anything *inside* it being one —
and **a missing component ends the walk**, because it and everything under it does
not exist yet, so a write creates real directories under verified-real parents.

A refused path is an error, never a silent clamp, so a caller cannot mistake a
refusal for a successful write. The operator sees the message where the action was
taken: the welcome screen for an open, the editor's error line for a save.

### Files the vault stores besides documents

| Store | Path | Rules |
|---|---|---|
| The Library (asset store) | `assets/files/<uuid>/<name>`, indexed by `assets/index.json` | The one store every upload, chat attachment, capture and migrated file lands in: 25 MB; a leading-byte sniff with active content (HTML, SVG, script, executables) refused by the bytes **and** by the extension the name keeps; the display name is a label, never a path; containment and symlink checks on write and read |
| Legacy chat attachments | `attachments/files/<uuid>/<name>` | A turn recorded before the consolidation still names this path; new attachments land in the asset store above. 25 MB; active content refused by its declared type and by the extension; containment and symlink checks |
| Images library | `images/files/<uuid>.<ext>`, indexed by `images/library.json` | A pre-consolidation store the migration drains; PNG, JPEG, GIF or WebP sniffed from the bytes; 8 MB; the display name is a label, never a path |
| Vision board | `images/board.json` | Typed blocks; 1,000 blocks, 2 MB document cap |
| Notebox attachments | `.lifequest/signal-chain/files/<uuid>.<ext>` | One image per capture, same sniff-and-bound rules |
| Finance receipts | the finance area's asset (`assets/files/<uuid>/<name>`, cited as `asset:<uuid>`; legacy `data/files/` still reads) | Format sniff, 25 MB original, dimension cap, re-encoded model copy |

The attachment store is deliberately vault-level, not an area's: a voice memo
dropped in a chat belongs to no area, and filing it under one would invent a lens
the operator never chose. It is still inside the vault, behind the same guard.

## The MCP door

The app exposes its vault tools to the companion and to connected agents through
two loopback HTTP doors that speak MCP on `POST /mcp` — described from the
operator's side in [Agents](./25-agents.md). This is what they enforce.

| | Local door | Invite door |
|---|---|---|
| Address | `http://127.0.0.1:8643/mcp` | `http://127.0.0.1:8646/mcp` |
| Binds | `127.0.0.1` only; an off-loopback bind is refused | `127.0.0.1` only |
| To reach tools | Bearer plus a name, which files a pairing Decision | Bearer plus a one-time invite code, then a Decision |
| Other methods/paths | `404` | `404` |

Before authentication the door checks the `Host` header (a `127.0.0.1` or
`localhost` name for its own port; anything else is a DNS-rebinding shape and gets
`403`). A present `Origin` must be that same loopback door; an absent one is
allowed, because CLI clients do not send it. Auth runs before an MCP transport is
constructed: an unauthenticated request is answered from headers, with the body
never read.

- A bearer is at least 22 characters and compared in constant time.
- An unknown bearer is a *pairing attempt*: it files one pending pairing Decision,
  and the caller appears in Agents only once approved. Pending pairings are capped
  (`PENDING_PAIRING_CAP = 20`), so a flood files no roster rows.
- The companion's own bearer is a different, 256-bit credential minted per vault.
  Both companions use it — Hermes via the profile's `Authorization` header, Pi via
  the same door from inside main. Neither pairs.
- A pending, rejected or revoked agent reaches zero tools. An approved agent's
  grant is resolved per call (read or write, areas, schedule) and revocation closes
  it immediately; every tool call is checked against the grant first.
- Every unknown tool is default-denied; a read grant cannot write; an agent never
  controls the recorded actor and cannot approve Decisions or edit its own grant.
- The database tools bound what one call may write: a text cell holds at most 32 KiB
  and a database, column or option name 200 characters, so a table cannot be filled
  with content that then rides in every `list_rows` page and every Decision card. A
  transaction written through the door is stamped `provenance: agent`, so the ledger
  distinguishes the agent's rows from the operator's; capture keeps `chat:<thread>`.
  Both limits are the tool's — the Data page itself is not capped.

The doors also bound their own resources: a 1 MiB streamed body cap (`413`), at
most 32 JSON-RPC batch items, a 10 s body-read timeout, 30 s request timeout, 15 s
headers timeout, 64 connections, 1,000 requests per socket, and per-door rate
windows for failed auth (30 per 10 s) and introductions (40 per 10 s).

Opening a vault binds the doors to it; opening a second rebinds them. If the local
door cannot bind — another process owns port 8643 — the credential is *not* written
into the Hermes profile, and the app clears a stale entry instead of handing the
token to whoever owns the port. Settings → Hermes shows each door's url or error.

## The phone door

The third door is the phone's: `http://127.0.0.1:8647`, loopback only, described
from the operator's side in [Phone client](./38-phone-client.md). It speaks JSON,
never MCP, and it has no route that creates a transaction — money posts only
through the companion's `post_phone_draft`, after a chat turn.

| | Phone door |
|---|---|
| Binds | `127.0.0.1` only |
| To reach anything | A device cookie minted at pairing, plus the operator's own `https://` tunnel in front of it |
| Routes | `/pair`, `/state`, `/studio`, `/chat`, `/drafts`, `/drafts/:id/withdraw`, `/decisions/:id/resolve`, `/unpair` |
| Static | The built phone shell under `/phone/`, contained to its own directory |

- **A device is authorised twice.** The vault's `.lifequest/phone/devices.json`
  lists the paired phones — that is the list Settings shows and what a restored
  vault remembers. The record that authorises a request is
  `userData/phone-devices.json` on this machine, written at pair time and `0600`.
  A cookie must match a vault row *and* a machine record, so a vault file written
  by something else — a synced copy, a backup, another process — cannot add a
  phone whose hash its author chose. The vault row holds only a SHA-256 of the
  secret; the cookie is `HttpOnly; Secure; SameSite=Strict; Path=/`.
- **The cost of that choice:** a vault carried to another machine, or a profile
  rebuilt after an uninstall, means pairing again. **Forget** removes both halves.
- **Pairing** is single-use, 8 characters over 32 symbols, five minutes, and locks
  for five minutes after ten wrong attempts. Four devices per vault.
- **Cross-site requests are refused:** a POST needs `Content-Type: application/json`
  and an `Origin` equal to the stored address (`403` otherwise); reads need the
  cookie, which `SameSite=Strict` keeps off another origin.
- **Approval is bounded to what the phone shows.** A decision's body is sent in
  full up to 4,000 characters; past that the door refuses `approved` with
  `409 decision_too_long` and the phone says to answer it in the studio, so a
  one-tap approval can never write content the operator did not see.
- The door bounds itself like the MCP doors: a 64 KiB streamed body cap, 15 s
  headers timeout, 30 s request timeout, 64 connections, 1,000 requests per
  socket, and 600 API calls per peer per minute (`429`).

## The update trust chain

The one executable this app runs on your behalf is a downloaded installer, so the
chain from "the feed said so" to "the installer started" is short and checked at
every step.

1. **The feed.** One anonymous read of `latest.yml` from
   `https://github.com/karmsheel/life-quest/releases/latest/download/` at launch,
   and again hourly. The file carries the version, the installer's name, size and
   sha512. An unreachable feed, or a `404`, reports that it could not check —
   never "up to date". An unreadable version fails closed.
2. **The version.** Compared by `electron-updater` per semver (`0.10.0` beats
   `0.9.0`); the app adds the rule that a prerelease is never an upgrade over the
   release it precedes. Only a strictly newer version is offered.
3. **The file.** It must be named for the Windows setup (`-setup.exe`), be
   `https`, be on `github.com` (or `githubusercontent.com` under the host policy),
   and be an asset of *this* release:
   `https://github.com/karmsheel/life-quest/releases/download/…`. The file
   checked is the entry `electron-updater` will actually download — it picks among
   the feed's entries rather than simply the first one — so the check and the
   download can never name different files. A feed that names anything else is
   reported as an error and nothing is downloaded — the download itself does not
   start until this check passes, and a feed that names no setup at all is offered
   as its release page with no download.
4. **The bytes.** `electron-updater` verifies the file's sha512 against the feed's
   before it is offered for install. A mismatch discards the file and the app
   never offers to restart into it.
5. **The request.** The renderer cannot name a URL. `update:install` is accepted
   only for the exact name, url and size main last offered, and only once that
   file is downloaded.
6. **The consent.** One button — **Restart to update** — on the band or in the
   dialog. There is no second native dialog: the button's own words are the
   question, and main still refuses any install the session did not offer.
7. **The hand-over.** Main runs the staged installer with `/S --updated
   --force-run` and quits about a second later: silent, pages skipped, and the new
   build reopens itself. If the installer will not start, the app keeps running.

A watch read that cannot answer is silent and restores the previous answer, so a
release the operator can still install is not made stale by a failed check. The
release build prints each asset's SHA-256 and writes
`release/release-manifest.json`, so an upload can be checked against it, and it
refuses to call itself a release without `latest.yml`. The feed's sha512 is an
integrity check against a corrupted download, not proof of authorship: the
installer is unsigned today, and the security sweep lists code-signing as the
missing anchor.

## The window and the renderer

One privileged `BrowserWindow`, and everything that keeps it the app's own
document:

- `contextIsolation: true`, `nodeIntegration: false`, and a curated
  `window.lifequest` bridge — no raw `ipcRenderer`, no `fs`, no `child_process`.
- Navigation guards on every window main creates: `will-navigate` allows only the
  app document (the Vite origin in dev, exactly `dist/index.html` packaged);
  `will-frame-navigate` and `will-redirect` deny anything else; `window.open`/
  `target=_blank` never creates a child window. An https link the operator clicks
  goes to the system browser; an http link is refused.
- Every IPC handler goes through one facade that checks the sender: packaged, only
  the product window loading the app document; in dev, the Vite origin, which keeps
  the e2e rigs on the real bridge.
- Permissions are denied by default; the single exception is sanitized clipboard
  *write*, because the Copy buttons use it. Nothing can read the clipboard, camera,
  microphone, geolocation or notifications.
- The CSP is `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'; media-src 'none';`.
- Markdown escapes text first and generates only fixed elements: raw HTML never
  survives, `javascript:`/`data:`/`vbscript:`/`file:` never become hrefs, and
  external links carry `target="_blank" rel="noopener noreferrer"`.
- DevTools and F12 are development-only; a packaged build has none, because it
  would be the whole preload bridge in a REPL.
- A value the renderer supplies is not trusted to be a literal once main has to
  run a command with it. On Windows `hermes` is a `.cmd` shim, so the CLI is
  spawned through a shell and its argv becomes one `cmd.exe` command line; a chat
  id therefore has to be one plain `[A-Za-z0-9_.-]` token before a turn starts
  (`shared/session-id.ts`), and the one place that recovers a paused turn checks
  it again before spawning. `isSafeProfileName` is the same rule for the profile
  name that rides the same command line.

## Images and remote content

- **Vault media** is the only image a document can show. `![](media/<name>.png)`
  becomes an element with a `data-media` attribute; the renderer fetches those
  bytes over the bridge and paints them from a `blob:` url. A source that is not
  `media/<file>` renders nothing, so a document cannot load a remote image.
- **Remote images are not fetched at all.** The renderer never requests an image
  url from the network; the CSP allows images only from the app, `data:` and `blob:`.
- **Receipts** are attacker-supplied bytes. Before `nativeImage` sees the buffer,
  `apps/desktop/electron/image-headers.ts` sniffs the format from the magic bytes
  (JPEG or PNG only) and reads the declared canvas from the header: over 12,000 px
  on a side or 40,000,000 pixels is refused before decoding, and the original is
  capped at 25 MB. The model's copy is re-encoded down a ladder to at most 2 MB;
  the vault keeps the original, named through `path.basename`, in the asset store
  under the finance area (a vault written before the asset store keeps its
  original in the area's contained `data/files/` directory).

## Egress controls

Stored content can ask the network out in three places: a page script block's
`fetches` (run by the operator from the page's own **Run** button), the finance
FX refresh (whose URL comes from the vault's `registry.json`), and a linked
database adapter's `url` sync (pull, push and delete). All go through
`packages/vault-core/src/egress.ts`, which enforces:

- `https` only, no credentials in the url, no private hostname suffixes;
- the host is resolved and **every** answer must be public — loopback, RFC1918,
  link-local, CGNAT, multicast, unspecified, ULA, IPv4-mapped, 6to4, NAT64 and the
  cloud metadata range are refused;
- redirects are followed manually (at most 3) and re-checked on each hop, so an
  https url cannot bounce to `http://127.0.0.1`;
- a whole-request time budget and a streamed body cap (5 s and 64 KiB for page
  scripts and FX reads; 15 s and 32 MB for an adapter reply, which is then
  refused past 20,000 rows or 256 columns).

A `url` adapter's endpoint is checked with the same guard when it is linked, so a
plain `http:` or private-address URL is refused before it is stored. Adapter
secrets are stored per vault and binding, so a copied vault naming another
vault's Sheet or Notion id cannot use — or unlink — that vault's token.

A connected agent cannot fetch at all: `run_script_block` refuses fetches from an
agent caller, and `apply_script_block`, `create_page` and `update_page` refuse a
script block that carries fetches when the writer is an agent. Only the operator's
own page save may put a fetch URL on a page; it runs from the page's **Run** button.

The read-only script connection (`openDomainSqliteForScript`) enforces SELECT-only
execution inside SQLite itself through `DatabaseSync.setAuthorizer` at prepare time
on a dedicated read-only handle — denying writes, DDL, `ATTACH`/`DETACH`, `PRAGMA`
and `pragma_*` table-valued functions, recursive CTEs, and allocation/file helpers
(`randomblob`, `zeroblob`, `readfile`, `writefile`, `load_extension`, `printf`,
`format`) regardless of identifier quoting or comments. The text pre-check stays
to keep operator error messages readable and to reject invalid scripts before save.
A script block also refuses to run against a locked or archived area.

## What the app refuses to do

- **No hosted copy of the vault, and no account.** Opening a vault is identity. No
  LifeQuest-hosted replica, no multi-user tenancy, no cloud sync of your files.
- **No key in the vault.** Both companion keys live in OS-sealed storage under
  `%APPDATA%\LifeQuest`; a key typed into a form goes to main, not the renderer.
- **No executable content in the vault through the chat.** An attachment of an
  active-content type (HTML, XHTML, SVG, JavaScript, shell scripts, `.bat`,
  `.cmd`, `.ps1`, `.vbs`, `.lnk`, `.reg`, executables, installers, portables) is
  refused, not renamed or stripped — and the check reads the extension the file
  keeps, not only the type the renderer declares, because the OS maps `.js`,
  `.bat` and `.ps1` to `text/plain`. The same rule guards a database `file` cell.
- **No silent restore.** Restoring from `books.json` is Settings → Vault →
  **Books**: arm **Allow restore** for that area and press the destructive
  **Restore books**; the row disarms itself after a restore. The engine validates
  every row before writing and copies the current `domain.sqlite` to
  `domain.sqlite.bak` first; a failed backup aborts. No git hook restores.
- **No silent replacement of the app binary.** The release is downloaded quietly,
  but nothing installs by itself: you press **Restart to update**, and only then
  does the app hand the verified installer over and quit.
- **No killing a gateway it did not start.** The app attaches to a Hermes host it
  did not launch; it shuts down only what it started.
- **No agent write to a locked document or board without a Decision.** Agents
  cannot lock/unlock, approve a Decision, or edit their own grant.
- **No navigation and no remote code in the privileged window.** A page cannot
  leave the app document, open a child window, or register a permission.
- **No installer from a url the renderer chose.** It can only agree to the asset
  main already picked.

## Limits you should know

The same code has limits, and hiding them would be worse than stating them:

- The installer is **unsigned**: SmartScreen may warn on first launch and a
  compromised release pipeline is not detectable by the app.
- The vault is **not encrypted at rest**. Anyone with your OS account can read it.
- There is no **single-instance lock**: two copies can race the profile and ports.
- The companion bearer is minted per vault and stable; there is no rotate/revoke
  control for it yet.
- On a machine with **no OS keyring** (including Linux when `safeStorage` falls
  back to its plaintext `basic_text` backend), a Pi API key lasts for the session
  only — the honest alternative to plaintext, but it must be re-entered after a
  restart.
- The egress check resolves DNS twice, so a rebinding name can still point at an
  address the check did not see. Redirects and address checks stop the ordinary
  forms.
- `vault:open` and `vault:create` accept the absolute path the renderer supplies
  rather than a one-shot capability minted by the folder picker.

## Related

- [The vault](./04-the-vault.md)
- [Areas](./05-areas.md)
- [Decisions](./23-decisions.md)
- [The Companion](./24-companion.md)
- [Agents](./25-agents.md)
- [Updates](./27-updates.md)
- [Settings](./28-settings.md)
- [System architecture](./30-system-architecture.md)
