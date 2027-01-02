# Getting started

LifeQuest is a desktop studio that opens a **vault**: a folder on your computer
that holds your life data as plain files. This page takes you from the download
to a working first vault. Since 0.2.8 the studio opens with a companion built in:
**Pi** runs inside the app, so a machine with no Hermes install still reaches
every surface. **Hermes** remains available as an optional external companion.
Read [the wiki home](./index.md) first if you want the shape of the product before
the install.

## Where it lives

- The **welcome screen** is its own route outside the studio shell: `#/welcome`.
  It has no rail, no lens tab and no chat dock — only the app's title bar above
  the card. The card holds **Create vault**, **Open vault** and **Recent vaults**.
- The app never holds the studio behind a companion. If no agent can answer, the
  **Chats** list in the studio says what is wrong and links to **Settings →
  Hermes**, where the companion is configured.
- The **studio** opens after a vault loads. Its settings are the **Settings**
  sheet, opened by the gear at the trailing end of the window title bar (a plain
  link to `/settings`). See [Settings](./28-settings.md).
- The **onboarding interview** lives in the chat dock of a new vault, above the
  composer. See [The studio](./03-the-studio.md).

## What it is for

This page gets one vault open with a companion answering, names the two things
that delay that — no usable companion configuration, and a folder that is not a
vault — and then walks the first five minutes of a 0.4.4 vault. Neither one
holds the app: the studio opens and the rail names what is missing. The feature
pages teach the surfaces themselves.

## Before you start

| Requirement | What it means |
|---|---|
| **Windows or macOS** | Packaged desktop builds ship for Windows (x64) and macOS (Apple Silicon `arm64` and Intel `x64`). Source builds also run on Linux |
| **A folder** | A vault is a folder you choose; an empty one is ideal |
| **Node.js 20+ and npm** | Only to run or build from source. The packaged app needs neither |
| **An OpenAI-compatible endpoint** | For Pi. A hosted API needs an endpoint, a model name and usually an API key; a local server (Ollama, LM Studio, llama.cpp) needs no key |
| **Hermes (optional)** | The external companion. If it is already installed and working, LifeQuest keeps using it until you switch to Pi |

There is no account and no server to sign in to. API keys are never written into
the vault.

## Run it from source

1. Install the workspace dependencies once:

   ```bash
   npm install
   ```

2. Start the desktop app:

   ```bash
   npm run dev
   ```

   This bundles the Electron main process and preload, starts Vite on port
   `5173`, and launches the app against it. Re-running it rebundles and
   relaunches, which is how a main-process or preload change takes effect.

3. Quit with the window's close control, **Ctrl+Q**, or `Ctrl+C` in the
   terminal.

Development builds keep DevTools; packaged builds do not. Use **Ctrl+R** to
reload the window, **F11** for fullscreen, and **Ctrl+Shift+I** or **F12** for
DevTools in a development build only.

## Run the packaged app

To run without Node or a terminal, build the unpacked folder:

```bash
npm run package      # Windows: apps/desktop/release/win-unpacked/LifeQuest.exe
npm run package:mac  # macOS (run on macOS): apps/desktop/release/mac-arm64/LifeQuest.app
```

To make the files a release uploads:

```bash
npm run release      # Windows x64
npm run release:mac  # macOS arm64 + x64 (must run on macOS)
```

| Asset | What it is |
|---|---|
| `LifeQuest-<version>-setup.exe` | Windows NSIS installer. Per-user, assisted, and asks where to install; creates desktop and Start menu shortcuts |
| `LifeQuest-<version>-win-x64.zip` | Windows portable build: extract and run `LifeQuest.exe` |
| `LifeQuest-<version>-mac-{arm64,x64}.dmg` | macOS disk images for Apple Silicon (`arm64`) and Intel (`x64`) |
| `LifeQuest-<version>-mac-{arm64,x64}.zip` | macOS zip archives (plus `.blockmap` files and `latest-mac.yml`) |

The version comes from `apps/desktop/package.json`. Each build prints sizes and
SHA-256 hashes, and writes `release/release-manifest.json` (Windows) or
`release/release-manifest-mac.json` (macOS).

On a private unsigned build:

- **Windows:** SmartScreen may warn on first launch; choose **More info → Run
  anyway**. Quit LifeQuest before building again: a running `.exe` can lock
  files under `release/`.
- **macOS:** the `.app` is ad-hoc signed rather than notarised with an Apple
  Developer ID, so Gatekeeper may block first launch. Right-click
  `LifeQuest.app` → **Open** (or approve in **System Settings → Privacy &
  Security**).

Uninstalling or deleting the app does not touch your vault, and it deletes
neither your recent-vault list nor your companion's app data. The studio is
replaceable; the folder is yours.

## First launch

1. A splash screen draws the active LifeQuest lockup over a brief loading bar. It
   covers the app's own boot — the renderer bundle and the first vault read —
   with a floor of 1.5 seconds. It deliberately does not wait for the companion.
2. The app opens whatever the companion is doing. With no vault open you land on
   the welcome screen:
   the heading **LifeQuest**, the line *Your local vault is your identity. Create
   a new vault or open an existing one to continue.*, then **Create vault** and
   **Open vault**, then **Recent vaults**.
3. On later launches LifeQuest reopens the most recent vault automatically and
   goes straight to the Dashboard. The welcome screen appears when there is no
   recent vault, or when the last one can no longer be opened.

## The companion

**Pi** is built into the app and is the companion every vault starts on. It runs
inside the Electron main process, reaches the vault only through the app's MCP
door, and needs no CLI on `PATH`, no gateway port and no profile directory. It
needs an OpenAI-compatible **Endpoint**, a **Model**, a provider **Name** and
(optionally) an **API key**. A local server needs no key. The key is sealed by the
OS and never enters the vault; on a machine with no OS keyring the form says the
key is kept for this session only. Configure it in **Settings → Hermes →
Built-in endpoint**; until then the **Chats** list says the model is missing and
links there. The studio is usable in the meantime.

**Hermes** stays a first-class option, added per vault in **Settings → Hermes →
Agents in this vault** — see [Companion](./24-companion.md). A machine without
Hermes is never asked to install it before the app opens: a stored or bound
Hermes that cannot start is replaced by **Pi** at boot and on vault open, and the
Hermes agent stays bound so **Use Hermes** is the whole reconnection.

What the **Chats** list can say about the agent in front, and what to do:

| Status | Meaning and next step |
|---|---|
| *Starting the built-in companion…* | It is coming up; the studio stays open |
| **Choose a model for the built-in companion** | Pi needs an endpoint and a model. Set them in **Settings → Hermes → Built-in endpoint** |
| **Add the API key for this endpoint** | Pi's endpoint is not loopback and has no key |
| **The endpoint rejected the key** | Pi's key was refused. Update the key and save |
| **The agent needs the Hermes CLI on your PATH** | The agent in front is Hermes and its CLI is gone. Install it, or **Use Pi**; an automatic boot would already have fallen back to Pi |
| **Companion port is busy** | Something else holds the Hermes gateway port. Free it, then **Recheck** |
| **Hermes gateway exited** | Hermes refused to start; the list shows the CLI's own message |
| **Hermes is too old** | The build lacks the Sessions API. Update Hermes, then **Recheck** |
| **Companion rejected the API key** | The profile's key was refused. Fix the profile `.env`, then **Recheck** |
| **Companion disconnected** | The endpoint or gateway did not answer. Check the URL/server, then **Recheck** |

When an automatic Hermes falls back, the list leads with **Pi is answering.** and
repeats the CLI's sentence. The companion choice is per vault: a new vault starts
on **Pi** with no chats, and it gains Hermes only when you add a Hermes agent to
that vault. See [Companion](./24-companion.md) for the chat dock and
[Troubleshooting](./32-troubleshooting.md) for deeper failures.

## How to use it

### Create your first vault

1. On the welcome screen, choose **Create vault**.
2. A folder picker opens. Choose a folder for this vault — ideally an empty one,
   or a new folder you make for the purpose. The vault is exactly that folder;
   there is no separate database directory.
3. LifeQuest writes the vault and opens it on the Dashboard. A new vault is named
   `Personal`; you are not asked for a name at creation.

A new vault is seeded with:

- the base area **Life**, always unlocked and never a chip of its own;
- seven further areas on disk but locked — **Health**, **Mind**, **Finance**,
  **Business**, **Relationships**, **Spiritual**, **Career** — each with its five
  empty doctrine documents;
- vault settings with Monday as the week start and both decision-inbox switches
  on;
- one Life log line recording the creation of the base area. A locked area
  writes no log line, because the Log is operator-visible.

If the folder already contains a vault (a `lifequest.json` marker), creation is
refused with *Vault already exists at …* instead of overwriting anything.

### Let the interview open your areas

A new vault's chat dock shows a quiet **Welcome to LifeQuest** card with the
ten-minute offer and one button, **Begin the interview**.

1. Press **Begin the interview**. It sends your own turn through the composer's
   send path, so the transcript holds your bubble and the companion answers it
   like any other turn. A first message typed before pressing Begin starts the
   record silently instead.
2. Answer the companion's questions. It asks four to six open questions with
   follow-ups, never a form, and reflects back what it heard before opening
   anything.
3. When it has heard enough it calls one tool that opens one to three areas,
   writes their doctrine drafts, at most one table, and one note of the
   conversation in the Life area.
4. The card becomes a receipt: *After analyzing our conversation, I've opened up
   the Health and Business areas for you.* Press **Continue** to acknowledge it.
   Nothing is left to decide — the areas, doctrine, table and note are already on
   disk.

While the record is open and no receipt is waiting, the card shrinks to one quiet
line with **Continue the interview**. It is never a modal. A vault with no
onboarding file — or a corrupt one — reads as completed, so an existing vault is
never shown a first-run card.

### Unlock an area yourself

1. Open **Settings** (the gear in the title bar) and choose **Areas**.
2. Under **Unlock another area**, find the area by name and press **Unlock**. It
   is a plain reveal with no confirmation: unlocking creates nothing, moves
   nothing, and does not change the lens.
3. The area joins **Your areas** and the title bar's lens. Once a second area is
   open, the quiet **LIFE** label becomes a segmented control — a round **LIFE**
   button in the centre, and the unlocked areas on either side.

The full flow, archive and delete are on [Areas](./05-areas.md).

### Open an existing vault

1. Choose **Open vault** and pick the folder that contains `lifequest.json`.
2. The vault loads and the app goes to the Dashboard.

The faster path is **Recent vaults** on the welcome screen: each row shows the
vault's name and its path, and a click opens it. With no history the list says
*No recent vaults yet.* The list is kept outside the vault, so it survives
switching vaults, and the app reopens the top entry on the next launch. The
title bar's vault chip at the foot of the rail raises a **Switch vault** dialog
for the same job while the studio is open.

If the folder is not a vault, or its `lifequest.json` is unreadable or from
another schema version, the picker returns and the welcome screen shows the error
under the buttons. Nothing is modified.

### The first five minutes

1. **Read the Dashboard.** The companion's brief is seeded as the first card on
   every board, with its kind, its reason and a **Dismiss** for each item. The
   card itself is the handle into the chat's context: click a card to put it in
   the conversation. See [Dashboard](./06-dashboard.md).
2. **Finish or continue the interview.** The **Welcome to LifeQuest** card sits
   above the composer. If you skipped it, **Settings → Areas** reveals the same
   seven areas by name.
3. **Write one doctrine page.** Choose the **Define** wing, open **Dream**, and
   pick the **Beliefs & Premise** card for an open area. Type in the editor and
   press **Save**. The other documents are on **Dream**, **Vision** and
   **Blueprints**; see [Doctrine](./07-doctrine.md).
4. **Put one thing on the board.** Choose the **Act** wing and open **Task
   Manager** (`/act`), then add a card under **Today** — or capture a thought,
   picture or link on **Notebox** (`/chain`).
5. **Say hello.** In the chat dock, type in the composer (*Message Pi…* when Pi
   answers) and press **Ctrl+Enter** to send. Enter breaks the line; the modified
   key sends, and the **Steer** and **Queue** controls work while a turn runs.
   If you would rather that plain Enter send, switch it in Settings → **Composer**
   (Ctrl/Cmd+Enter keeps sending either way). The companion can read the page you
   are on and answer from the vault.

## Where the vault and companion data go

You choose the vault folder whenever you create or open a vault: LifeQuest has no
default vault location and never picks one for you. The folder is self-describing
because of `lifequest.json` at its root, so you can move it anywhere the app can
read.

Two kinds of data are easy to confuse:

- **The vault** is your data. It holds no API keys and no companion transcripts.
  The exact layout is on [The vault](./04-the-vault.md).
- **App user data** is the app's own state, in Electron's per-user data folder —
  `%APPDATA%\LifeQuest` on Windows, `~/Library/Application Support/LifeQuest` on
  macOS. It holds the recent-vault list, the last area
  lens and the agent binding per vault, the OS-encrypted secret store, and Pi's
  own files: `pi-endpoint.json` (endpoint, model, provider name),
  `pi-endpoint.key` (sealed by the OS), and `pi-sessions\<vault id>\` (Pi's chat
  transcripts, grouped by vault). Removing this folder resets the app's memory of
  your vaults and their agents; it does not delete a vault.

**Hermes data** stays with Hermes: its profile folder owns the gateway
configuration, the model and the profile's `.env` (where its key lives). The
app's Settings → Hermes shows the profile path and offers **Open profile folder**.
Nothing from Hermes is copied into the vault.

## Quit and back up

- Quit with the window's close control, the title bar's own close control when
  the app falls back to its own window controls, or **Ctrl+Q**.
- There is no document to save at quit: edits are saved by the editor you used
  (**Save**, or **Ctrl+S** in the Daily Journal and other Live editor surfaces).
- To back up, quit the app and copy the vault folder anywhere. To put it in
  version control, make the vault folder a Git repository of its own — see
  [The vault](./04-the-vault.md) for what Git handles well and what it does not.
- Deleting the app, or its user data, does not delete a vault. Deleting the vault
  folder does.

## Rules and behaviour

- Opening a vault is identity. No account, sign-in or hosted database is required
  ([LAWS/IDENTITY.md](../../LAWS/IDENTITY.md)).
- The studio opens without waiting for a companion
  ([LAWS/COMPANION.md](../../LAWS/COMPANION.md)). Pi is built in; Hermes is
  installed separately, an unavailable Hermes is replaced by Pi at boot and on
  vault open, and a gateway LifeQuest did not start is not stopped by it.
- API keys never enter the vault ([LAWS/SECRETS.md](../../LAWS/SECRETS.md)).
  Pi's key is sealed by the OS; Hermes' credential belongs to its profile.
- A new vault seeds **Life** plus seven locked areas. A locked area is invisible
  to every read, list and write until it is unlocked; the interview opens at most
  three, and **Settings → Areas** can open any of them.
- The app works offline against the files on disk. Features that need the
  companion say so; nothing silently writes your data to a server.
- Starting the app with no vault open shows the welcome screen. A cold start with
  a recent vault goes directly to that vault.

## Tips and edge cases

- Choose an empty folder for a new vault, not your Documents folder. The folders
  the vault owns (`domains/`, `documents/`, `notes/` and the rest) live at its top
  level.
- **Create vault** and **Open vault** both open a folder picker. If you cancel the
  picker, nothing happens and you stay on the welcome screen.
- A moved vault leaves a stale recent entry. Open it once from its new path; the
  new path becomes the entry the app reopens.
- The recent list keeps at most 20 vaults, most recent first.
- On a machine with no OS keyring, a Pi API key is kept for the session only;
  the setup form says so. A local endpoint that needs no key is unaffected.
- Switching vaults changes the chats you see and the agent that answers: a vault
  owns its chats and its agents, and none of them cross over. Switch with the
  rail-foot vault chip's **Switch vault** dialog; a vault's agents are managed in
  Settings → Hermes → **Agents in this vault**.
- If `npm run dev` exits at once, another process may already hold port `5173`;
  Vite runs with `strictPort` and refuses to move.
- Windows SmartScreen on a private build is expected. The app is unsigned here;
  **More info → Run anyway** is the intended path.

## Related

- [Overview](./01-overview.md)
- [The studio](./03-the-studio.md)
- [The vault](./04-the-vault.md)
- [Areas](./05-areas.md)
- [Companion](./24-companion.md)
- [Settings](./28-settings.md)
- [Troubleshooting](./32-troubleshooting.md)