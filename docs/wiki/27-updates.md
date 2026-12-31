# Updates

LifeQuest tells you when a newer release exists, fetches it quietly, and then
gives you one button. The build number lives at the top of the rail, under the
**LifeQuest lockup**: quiet text while you are current, a glowing chip when the
feed names something newer — including a release that lands while you are
working. The download starts on its own; when it is on disk and verified, a slim
band at the top of the page reads **LifeQuest 0.5.3 is ready. Restart to
update**, with one accent button. Restarting closes the window for a moment: the
installer replaces the app silently and the new build opens itself. There is no
installer wizard, no second confirmation and nothing to unzip. After the update,
a **Here's what's new** panel opens once to show what changed; it can be opened
again at any time — the version number's popup and **Settings → Updates** both
have a **What's new** door to the same page. See also [Wiki home](./index.md).

## Where it lives

- The version badge (`v0.5.2`) sits directly under the rail's lockup, centred on
  the column. The foot's one row holds the **Log**, the **vault chip** and the
  sidebar's collapse toggle, which keeps the trailing corner immediately right of
  the chip.
- When an update is available, the number gains the accent glow and a small
  **Update available** line appears centred under it while the rail is wide enough for
  the words. The air below the number matches the air between it and the lockup,
  so the badge sits evenly in the stack. The thin rail retires the number with the
  words: expand the sidebar to read it and check.
- Once the installer is on disk, one in-window band appears at the top of the page
  column: **LifeQuest <version> is ready. Restart to update**, with **Restart to
  update** and a dismiss cross. It is a band, not a modal: it does not cover the
  page or take the focus. Dismissing it hides that version for eight hours; a
  newer release, or the same one tomorrow, brings it back. Until the download
  finishes there is no band — the glowing chip is the only news, and a native
  notification covers the case where the window is not focused.
- With the rail collapsed the number is not on screen. Its topband emblem
  reopens the rail so you can see the version and ask for a check.
- The dialog is an in-window modal portalled over the app, not a page and not an
  OS window.
- **Settings → Updates** repeats what the feed said and adds **Check now**,
  **What's new** and, while a release is on offer, **Release page**.
- The **What's new** panel is its own in-window modal, portalled over the app. It
  is a reading surface, not an offer: it installs nothing and has no installer
  action. It is the one place release notes are read — the post-update gate,
  **Settings → Updates → What's new**, and the **What's new** door on the version
  number's popup all open this same sheet for the running build or the release on
  offer.
- **Settings → Developer** has the one switch that fakes the affordance:
  **Preview the update badge**.
- The feed is the `latest.yml` published with each release, read from
  `https://github.com/karmsheel/life-quest/releases/latest/download/`. It carries
  the version, the installer's name, size and sha512 — one document that
  describes the release and the file it ships. The check is one anonymous read:
  the app stores no token for it. The GitHub API is read to add the release's
  prose and its exact page, both for a release on offer and for the release you
  are already running, because `latest.yml` does not carry the body.

## What it is for

A release can be published and then sit unnoticed for weeks, because a
local-first desktop app has no notification channel. The old behaviour read the
feed once at launch and glowed the build number — which you had no reason to
look at, because nothing said there was news. The app now reads the feed on an
hourly clock as well, so the chip glows (with **Update available** centred under it)
while you work, and raises a native notification when the window is not focused.
That closes the gap without turning the studio into something that installs on
its own, and without a pop-up over the page you are reading.

The second rule is trust. The system reads a public feed and then runs a
downloaded executable, so every failure is made to fail closed — a check that
could not answer is reported as "could not check", never as "up to date", and a
download that does not come from this app's GitHub release is refused before a
byte moves.

## How to use it

### After an update

1. Restart into the new build. LifeQuest compares the version this window ran
   last with the one it is running now; when the new build is newer, it opens
   **Here's what's new** once, after the vault opens.
2. Read the panel: the version line says **Updated to v0.5.2**, the date sits
   beside it, and the changes are under **New**, **Improved** or **Fixed**,
   whichever the release has. Each row is one change with its own mark; the full
   technical record stays on GitHub.
3. Choose **Got it** to dismiss it. Choose **All releases** to open the release
   page in your browser instead. Escape, the cross at the top right and a click
   on the dimmed page all dismiss it too.
4. Reopen it any time, as often as you like, from **Settings → Updates →
   What's new** (searchable in Settings for "what's new" or "changelog"), or from
   the version number under the rail's lockup: the popup's **What's new** door
   opens the same sheet. Settings shows the notes for the build you are running,
   or for the release on offer when one is waiting; the version number's door
   shows the same sheet for whichever release the popup is describing.

A fresh install has no earlier version to compare, so the panel does not open on
first run. A version you have already read stays closed; **What's new** in
Settings, and the version number's **What's new** door, are the way back.

### When a release lands while you are working

1. Main reads the feed on its hourly clock. A release it has not seen before
   turns the rail's build number into the glowing chip: the number gains the
   accent glow and, when the rail is wide enough, an **Update available** caption
   appears centred under it — "LifeQuest 0.5.3 is available" lives in the chip's own
   tooltip and dialog. Nothing covers the page and nothing takes the focus.
2. Click the glowing number to open the dialog on the offer already in hand.
3. If the window is not focused, main also raises a native notification —
   **LifeQuest 0.5.3 is available**, "Open LifeQuest to download and install it."
   Clicking it restores and focuses the window.

The glow follows the feed's latest answer. If the feed stops offering a release
(withdrawn, unpublished, downgraded), the glow and its caption clear; a release
that comes back glows again.

### When you ask for a check

1. Click the version number under the rail's lockup in any state. If an offer is
   already known, the dialog opens on it; if not, it opens on **Checking for
   updates** and reads the feed.
2. Read the offer: "You are running **v0.5.2**. Version **0.5.3** is ready to
   install." Choose **What's new** to open the full **Here's what's new** sheet
   for the offered release, over the popup — the same sections, rows and draws as
   the post-update panel. Escape or **Got it** closes the sheet and leaves the
   offer popup underneath. The installer's file name and size sit under the
   offer's body.
3. Nothing to start: the download begins as soon as the offer is known. The
   dialog shows "Version 0.5.3 is downloading in the background…" and a progress
   bar, and stays dismissible — it is reporting, not asking.
4. When the installer is on disk, the dialog's action becomes **Restart to
   update**, and the band appears at the top of the page with the same action.
   Either one is the whole confirmation: the button says what it does, so there
   is no second dialog.
5. The app closes about a second later and the installer runs silently — no
   window, no pages — then the new build opens itself. Nothing holds the files
   the installer has to replace.

**Not now** closes the dialog without touching anything. **Release page** opens
the release's GitHub page in your browser instead — the same offer the dialog
makes when a release carries no Windows installer.

### When there is nothing new

1. When the feed says this build is current, the dialog is titled **LifeQuest
   v0.5.2**, the kicker is **Up to date**, and the body reads "That is the newest
   release — there is nothing to download." **Check again** repeats the read
   (forcing the network); **Close** dismisses.
2. A **What's new** button sits beside **Close** and **Check again**. Press it to
   open the full **Here's what's new** sheet for the build you are running —
   the same sheet the post-update panel and Settings → Updates open, without
   leaving the popup. Escape or **Got it** closes the sheet and returns to the
   popup.
3. If the check could not answer, the kicker reads **Update check failed**, the
   title **Could not check for updates**, and the body names the reason.
   **Try again** retries. The rail stays quiet — it never glows on a failed
   check.

### Check and preview from Settings

- **Settings → Updates** is titled **Updates** with the subtitle "LifeQuest
  v0.5.2 · checked from GitHub Releases". Its status line summarises the last
  answer: "Checking GitHub for a newer release…", "LifeQuest 0.5.3 is
  downloading (you are on v0.5.2).", "LifeQuest 0.5.3 is downloaded — restart to
  update (you are on v0.5.2).", "Up to date — v0.5.2 is the newest release.",
  "No answer from the update feed yet.", or the failure. **Check now** reads the
  feed again (it reads **Checking…** while it works), **What's new** opens the
  full sheet, and **Release page** appears when a release is being offered.
  Searching Settings for "what's new", "changelog" or "release notes" lands on
  this page.
- **Settings → Developer** carries one switch, **Preview the update badge**. Turn
  it on and the rail's build number glows as if a release had been published, and
  the dialog offers `v9.9.9` — a version that does not exist — under the kicker
  **Preview — not a real release**. The preview carries no installer, so nothing
  can be downloaded from it; Settings → Updates keeps reporting what GitHub really
  said; and a real release always outranks the preview. The switch is remembered
  across launches until you turn it off.

## The screen

| Part | What it does |
|---|---|
| **Update available** | Quiet label centred under the build number, under the rail's lockup, shown while an offer (or the preview) is up and the rail has room for the words. |
| Version number | `v0.5.2`. Always a button, with a title of "Check for updates" or "LifeQuest 0.5.3 is available". Glows only when there is something to install. |
| Native notification | Title **LifeQuest 0.5.3 is available**, body "Open LifeQuest to download and install it."; only when the window is unfocused. |
| Dialog kicker | **Upgrade available**, **Preview — not a real release**, **Checking for updates**, **Up to date**, or **Update check failed**. |
| Dialog title | The offered version, this build's version, or "Could not check for updates". |
| **What's new** | The offer popup's and the up-to-date popup's door to the full **Here's what's new** sheet, opened over the popup: the offered release's notes in the offer, the running build's notes once current. |
| **Here's what's new** | The panel's title, over the released version and date. |
| **Updated to v0.5.2** | The panel's kicker: the build now running. Settings and the up-to-date popup open it as **LifeQuest v0.5.2**; while an offer is waiting they open it as **What's new in LifeQuest 0.5.3**. |
| **New / Improved / Fixed** | The release's sections, each row a change with its own mark. |
| **All releases / Got it** | The panel's two doors: the release page, or dismissal. |
| File line | The installer's name and size, when the release carries one. |
| Update band | **LifeQuest 0.5.3 is ready. Restart to update**, with the accent button and a dismiss cross; only while the installer is downloaded and waiting. |
| Progress bar | Live download progress, labelled "Downloading the installer" for a screen reader. |
| Actions | **Not now**, **Release page**, **Restart to update** / **Restarting…**; **Close**, **Check again**, **Try again**. **Not now** takes the focus. |

## Rules and behaviour

- **The launch's check, then the watch.** The app asks once at launch and main
  keeps that answer for the session; Settings → Updates and the rail's build
  number pass `force` because the operator asked by hand. The watch also passes
  `force`, with `background: true`, because its job is to reach the network again
  and notice a release published after the launch.
- **Once an hour, one anonymous GET.** `UPDATE_POLL_MS` is one hour. A tick that
  is still in flight is skipped, so reads cannot queue and two answers cannot land
  out of order. A failed background read is silent and leaves the session's answer
  and offered installer alone: an offer you can still install is not made stale by
  a check that did not happen.
- **One answer reaches the UI.** Main pushes every watch answer over
  `update:decision`; the rail's badge and the dialog both draw the feed's latest
  answer instead of two views that can disagree.
- **Only a strictly newer version is offered.** Versions are compared as numbers
  per component, so `0.10.0` beats `0.9.0`; a prerelease is older than the release
  it precedes; an equal, older or unparseable version produces no offer. An
  unreadable tag fails closed: no glow, no download.
- **What's new opens once per version, and only after a newer one.** The window
  keeps the version it last ran in local storage. On launch, a different, newer
  build opens the panel; a fresh install, a downgrade, and a version already
  read are silent. The panel is shown once for a build; the version number's
  **What's new** door and **Settings → Updates** are always the way back, and
  they open the same full sheet.
- **The panel reads the release, never the installer.** It shows the release's
  notes — the app's short curated copy where one exists, the GitHub release body
  otherwise (the body is fetched for the running release as well as an offer,
  because `latest.yml` does not carry it) — and installs nothing. The offering
  dialog remains the only surface that can download and run an installer.
- **A check that did not answer is not an answer.** A missing release, a draft, an
  HTTP failure or an unreadable payload is reported as "could not check", and the
  rail never glows. A failed manual check is not cached, so the next attempt
  reaches the network.
- **The app runs one installer, and only the one it offered.** The renderer cannot
  name a URL: it can only agree to the installer main itself selected. Before a
  byte moves, main checks that the name is a LifeQuest `-setup.exe`, that the URL
  is on a GitHub host, and — under the product's policy — that it is an asset of
  this repository's release
  (`https://github.com/karmsheel/life-quest/releases/download/…`). A trusted host
  alone is not enough, because `raw.githubusercontent.com` is writable by any
  account. A file the policy refuses is reported as an error, not offered.
- **The download is verified by digest.** `electron-updater` checks the file's
  sha512 against the feed's, and a mismatch discards it: the corrupt file is
  never offered for install, and **Restart to update** never appears for it.
- **Updates are differential when they can be.** The `.blockmap` published beside
  the installer lets the updater fetch only the changed ranges instead of the
  whole ~115 MB file.
- **Two install requests are one.** A second click while an install is under way
  is refused rather than queued: two installers on one machine is not a state to
  recover from.
- **A failed hand-over does not quit the app.** If the installer will not start,
  the error is shown and LifeQuest keeps running — a failed upgrade never leaves
  you with no app.
- **The feed is anonymous.** The repository is public, so the check holds no token
  and stores nothing for it. Nothing about your vault leaves the machine; the only
  request is the public release read.
- **Version is the packaged one.** Both halves read `version` from
  `apps/desktop/package.json`, not `app.getVersion()`, so the number on screen and
  the number the feed is compared against cannot disagree.

### The release build

The update path reads the release feed published alongside each build. Releases
ship for both Windows (x64) and macOS (Apple Silicon `arm64` and Intel `x64`):

| Asset | What it is |
|---|---|
| `LifeQuest-<version>-setup.exe` | Windows NSIS installer; assisted and per-user on a first install, so you choose where it goes. The updater runs the same file with `/S --updated --force-run`, which skips the pages and reopens the app. |
| `LifeQuest-<version>-setup.exe.blockmap` | The changed-ranges map that makes a Windows update a few megabytes instead of the whole installer. |
| `latest.yml` | The Windows update feed: version, file name, sha512 and size. Without it the Windows updater has nothing to read and the release is not an update. |
| `LifeQuest-<version>-win-x64.zip` | Windows portable build — extract and run `LifeQuest.exe`. Not used by the updater. |
| `LifeQuest-<version>-mac-{arm64,x64}.dmg` | macOS disk images for Apple Silicon (`arm64`) and Intel (`x64`), each with a `.dmg.blockmap`. |
| `LifeQuest-<version>-mac-{arm64,x64}.zip` | macOS zip archives for Apple Silicon and Intel, each with a `.zip.blockmap`. |
| `latest-mac.yml` | The macOS update feed. Unsigned macOS builds read it to show the update badge and release notes, and offer **Release page** to download the new `.dmg` (in-place Squirrel.Mac installs require Apple Developer ID signing). |
| `release/release-manifest.json` / `release-manifest-mac.json` | Written by the Windows and macOS builds respectively: the assets, their sizes and SHA-256 hashes. |

`npm run release` (Windows) and `npm run release:mac` (macOS) both run the
wiki's docs check first (a release whose docs describe the previous version is
refused), then write the installers, archives, feeds and manifest, and exit
non-zero rather than reporting success when an asset is missing. Neither uploads
on its own: `gh release create` publishes the release with the Windows assets,
and `.github/workflows/release-mac.yml` builds, smoke-tests and attaches the
macOS assets on `macos-latest`. `npm run package` / `npm run package:mac` are
developer builds (unpacked folders) and are not part of the update path.

## Tips and edge cases

- **The version number is always clickable**, even with no update. Clicking when
  current is a legitimate manual check, and it opens the dialog on the answer
  instead of doing nothing.
- **The glow is a state, not a style.** A quiet build number means no offer, not a
  broken update system. The dialog always reports what actually happened.
- **A collapsed rail hides the number.** Its topband emblem brings the rail back;
  the hourly watch keeps running either way.
- **SmartScreen may warn on first launch** of an unsigned private build. The
  README's instruction is **More info → Run anyway**; the updater itself does not
  change that.
- **A portable zip is not updated by the updater.** Auto-update runs the setup
  `.exe`; if you use the zip, download the new zip yourself. **Release page** is
  the way there.
- **The preview persists.** **Preview the update badge** is stored in the
  renderer's local storage and stays on across launches until you switch it off.
  While it is on, Settings → Updates still reports the real feed.
- **Quit the app before building a release yourself.** A running `LifeQuest.exe`
  can lock files under `release/`; that is a build concern, not an update one.
- **Where the installer lands.** It downloads into `LifeQuest-update` under the OS
  temp folder, is launched from there, and the app quits so the installer can
  replace its files.
- **One click, then silence, and no stored credential.** The **Restart to
  update** button is the whole confirmation; once pressed, the installer runs
  without pages and reopens the app. The download can be differential through the
  published blockmap, and the check is anonymous.

## Related

- [The Studio](./03-the-studio.md)
- [The Companion](./24-companion.md)
- [Settings](./28-settings.md)
- [Security](./29-security.md)
- [Development](./31-development.md)