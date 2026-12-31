# Development

LifeQuest is a two-workspace npm monorepo: the Electron + Vite + React studio in
`apps/desktop`, and the vault file engine in `packages/vault-core`. This page is the
maintainer's path — how to run it, how the dev loop reloads main-process changes,
what `npm test` actually runs, how the wiki is checked, and how a build becomes a
desktop release (Windows and macOS). If you only want to *use* the app, read
[Getting started](./02-getting-started.md) instead. Start from
[Wiki home](./index.md).

## Where it lives

Everything is driven from the repository root. The app's scripts live in
`apps/desktop/package.json`; the docs and repo tooling live in `scripts/` and
`bin/`.

| Path | What it is |
|---|---|
| `package.json` (root) | Workspace scripts plus `docs:check`, `docs:build`, `docs:serve` |
| `apps/desktop/scripts/dev.mjs` | The dev loop: bundle, Vite, Electron, watch, relaunch |
| `apps/desktop/scripts/bundle-electron.mjs` | Production esbuild bundle of main + preload |
| `apps/desktop/scripts/test.mjs` | Runs the E2E test wrappers |
| `apps/desktop/scripts/package.mjs` / `release.mjs` | electron-builder invocations; release runs the docs gate first |
| `apps/desktop/electron/harness/` | The `AgentHarness` seam (Pi and Hermes) the main bundle carries |
| `apps/desktop/e2e/` | Rig drivers and the harness pages they load |
| `apps/desktop/tests/` | `node:test` wrappers, one per rig |
| `apps/desktop/e2e/artifacts/` | Reports and screenshots; gitignored |
| `scripts/docs-check.mjs` | The wiki gate CI and `npm run release` use |
| `scripts/build-docs.mjs` | Stages the wiki for MkDocs and generates the Releases page |
| `bin/agent-cli` | The read-only lookup CLI for sessions (see below) |
| `.github/workflows/docs-check.yml`, `docs.yml`, `release-mac.yml` | The docs gate, the Pages deploy, and the macOS release build + smoke test |

## Prerequisites

| Tool | Notes |
|---|---|
| Node.js 20+ | Developed on Node 22; the E2E runner uses `--experimental-strip-types` |
| npm | Workspaces monorepo; install once at the root |
| Pi endpoint | Optional. The built-in companion needs an OpenAI-compatible endpoint and a model at runtime, not at build time |
| Hermes | Optional external sidecar. Needed only if you run the studio on the Hermes harness |
| Python 3.12 + `requirements-docs.txt` | Only to build or serve the MkDocs site locally |
| Windows x64 (or Wine on Linux) | Builds `npm run package` / `npm run release` (Windows x64) |
| macOS (local Mac or GitHub Actions `macos-latest`) | Required for `npm run package:mac` / `npm run release:mac` (`.dmg` needs `hdiutil` and Apple Silicon `electronFuses` needs `codesign`) |

Install with `npm install` at the repo root. In a worktree of your own, run
`npm ci` **in that worktree**: symlinking the primary checkout's `node_modules`
makes the workspace links resolve `@lifequest/vault-core` to the other tree, and
you silently develop against the wrong engine.

## The dev loop

```bash
npm run dev            # same as npm run dev:desktop
```

That runs `node apps/desktop/scripts/dev.mjs`, which:

1. **Bundles Electron with esbuild** — `electron/main.ts` to
   `dist-electron/main.js` (ESM, loaded natively by Electron main) and
   `electron/preload.ts` to `dist-electron/preload.js` (CommonJS, because an ESM
   `.js` preload is silently skipped and would leave `window.lifequest` undefined).
   The dev bundle keeps sourcemaps and defines `__LIFEQUEST_E2E_SEAM__` true.
2. **Starts Vite** on `127.0.0.1:5173`. `vite.config.ts` sets `strictPort: true`,
   so a second checkout cannot silently take the port — it exits. Set
   `LIFEQUEST_DEV_PORT` to run on another port.
3. **Waits for the port**, then launches Electron with `VITE_DEV_SERVER_URL` set,
   so the window loads the dev server rather than `dist/index.html`.
4. **Watches the main process's own sources.** `apps/desktop/electron/**` and
   `packages/*/src/**` are watched with a 120 ms debounce. A change rebundles first
   and only then replaces the running app; if esbuild throws, the running app is
   left alone and the error is printed. A change that lands mid-rebundle is queued.
   The renderer is **not** watched here — Vite already hot-replaces `src/**`, and
   relaunching the app on every component edit would be worse than doing nothing.
5. **Ends when you close the app.** An Electron exit the script did not cause is
   "the developer closed the window", and that shuts the dev session down. It
   strips `ELECTRON_RUN_AS_NODE` from the child environment, because an Electron
   host that exports it would make every `electron` command run as plain Node.

`npm run dev` rebundles main and preload and relaunches the app, so that restart is
the whole restart after a main-process or preload change. Nothing else does it.

If Electron dies before a window opens with exit code `0x80000003`, `dev.mjs`
prints the diagnosis rather than exiting silently: this machine's Windows refused
Chromium's sandbox version. Updating `electron` is the fix.

## Typecheck and build

```bash
npm run typecheck      # tsc -p tsconfig.json --noEmit && tsc -p tsconfig.node.json --noEmit
npm run build          # vite build && node scripts/bundle-electron.mjs
```

`typecheck` checks the renderer and the Electron main/preload separately (two
tsconfigs), and both must pass.

`build` produces the two artifacts a packaged app needs, and nothing else:

- `apps/desktop/dist/` — the production renderer, `base: "./"` so a `file://` load
  works.
- `apps/desktop/dist-electron/` — the production main and preload, including the
  harness seam and the Pi dependencies. This bundle defines
  `__LIFEQUEST_E2E_SEAM__` false, so the E2E seam is dead code and cannot be
  reached from a packaged app by setting an environment variable; it also ships no
  sourcemaps, because a `.map` in `app.asar` would hand out the main-process source.

`npm run build` on its own produces no installer and no release; it is a build.

## Tests

```bash
npm test               # from the repo root → apps/desktop/scripts/test.mjs
```

That runs `node --experimental-strip-types --test "tests/**/*.test.ts"` in
`apps/desktop` with `ELECTRON_RUN_AS_NODE` stripped. This checkout carries 173 test
files: 123 wrappers over Electron rig drivers, and engine-level tests that need no
window at all.

The testing discipline in this repository is E2E, and the layout enforces it:

| Piece | What it is |
|---|---|
| `e2e/<name>.electron.mjs` | A rig **driver** — launches a real Electron process, loads real pages, drives real IPC |
| `e2e/<name>.html`, `e2e/<name>.tsx` | Harness pages the driver loads from the dev server |
| `tests/<name>-e2e.test.ts` | A thin `node:test` wrapper that runs the driver and reads its report |
| `e2e/artifacts/` | `<name>.json` report plus `<name>.png` screenshot from `capturePage`; gitignored |

The suite spans the whole product: `pi-companion` and `onboarding` (the built-in
companion and the first-run interview against a fake endpoint), `life-areas`,
`companion-brief-ui`, `images-board`, `attachments`, `chat-images`,
`archive-fence`, `chat-tabs-restore`, `keyboard-shortcuts`, `theme-quick-menu`,
`layouts`, the dashboard, decisions, projects, review, settings and shell rigs, and
engine-level tests such as `database-write-policy` and `life-areas-engine`.

Two rules matter when you run them:

- **Most rigs need the dev server on 5173.** The wrapper probes the port and calls
  `t.skip` when nothing is listening (`run \`npm run dev\` to include this e2e`). A
  skipped rig is evidence of nothing.
- **The cold-start rig is the exception.** `startup-boot.electron.mjs` serves the
  built `dist/` itself and skips unless `dist/index.html` and
  `dist-electron/main.js` exist, with the message `run \`npm run build\` to include
  this e2e`. Run `npm run build` first if you want it.
- **A real-process rig needs the built app and the wrapper.**
  `chat-image-ipc.electron.mjs` boots the product's own main (`bootForE2e`) against
  this checkout's built `dist/`, so it needs `npm run build` and the
  `lifequest-e2e` wrapper — the wrapper's dev run is what puts the e2e seam into
  `dist-electron/main.js`, and the rig refuses a seam-less bundle rather than boot
  against the operator's profile.

To run one rig, from `apps/desktop` with the dev server up:

```bash
node --experimental-strip-types --test tests/pi-companion-e2e.test.ts
node --experimental-strip-types --test tests/startup-boot-e2e.test.ts   # after npm run build
```

Some scripts under `apps/desktop/e2e/` are deliberately **not** in `npm test`, because
they touch the operator's own vault or the real network. The live ones you need:

```bash
node apps/desktop/e2e/dashboard-live-summary.mts       # pin a real summary card through the companion's tools
node apps/desktop/e2e/dashboard-live-app.mjs           # boot the built app, assert it renders, toggle the lock
node apps/desktop/e2e/dashboard-live-card.electron.mjs # screenshot that card
node apps/desktop/e2e/update-live-feed.mjs             # read the real GitHub feed, print the app's decision
```

`update-live-feed.mjs` runs the real updater logic against the real network. Run it
before cutting a release and again after publishing one.

### Digital twins

A service the app integrates with has a twin under `e2e/twins/`: a loopback server
that answers the same routes, so a sync is proven offline instead of against the
operator's real account.

```bash
node --experimental-strip-types --test tests/adapters-twin-e2e.test.ts
```

`e2e/twins/services.mjs` mirrors Google Sheets v4 (read and write a values grid) and
Notion v1 (query a database, update or archive a page), records every request it
receives, and holds the remote's state so a test can read back what the app wrote.
The transport's hosts live in `apps/desktop/electron/adapter-endpoints.ts`; the E2E
seam moves them with

```bash
LIFEQUEST_E2E='{"adapters":{"googleSheet":"http://127.0.0.1:PORT","notion":"http://127.0.0.1:PORT"}}'
```

and a shipped build keeps the real hosts, because that branch is dead code there.
`tests/adapters-twin-e2e.test.ts` drives the whole round trip — pull, mapping
Decision, apply, a local edit, push — and asserts the remote's stored cells, the
request log, and that nothing in the process dialled another host. Its report is
`e2e/artifacts/adapters-twin.json`.

## The repo CLI

`bin/agent-cli` is a zero-dependency Node-builtin CLI for the lookups sessions keep
repeating. Prefer it over re-reading files or guessing:

```bash
./bin/agent-cli                 # status: cwd, checkout, branch, dirty, bench, deps, e2e
./bin/agent-cli --help          # the command set
./bin/agent-cli git log --json  # the same data a script can parse
```

It has fourteen commands — `status`, `git`, `bench`, `e2e`, `check`, `flow`,
`docs`, `find`, `where`, `map`, `db`, `logs`, `env`, `layout` — and is read-only by
default; the only mutating actions (`bench move|stop|shot`, `e2e run`,
`check typecheck`) are explicit and take `--dry-run` where they spawn. Its evidence
refreshes weekly: `scripts/refresh-agent-cli.sh` re-mines the session corpus, re-runs
the benchmark and the CLI's E2E, writing to `.scratch/agent-cli/`;
`scripts/agent-cli-refresh.timer` runs it on Mondays, `--check` reports its state,
and the last summary is `/var/log/agent-cli-refresh/latest.md`.

## Mounting the agent door as a filesystem

The door advertises every vault tool — 100 schemas on this revision — and an agent
that fronts them all pays for all of them before it reads a page. `bin/mcpfs-mount`
mounts the running door through [`openai/mcpfs`](https://github.com/openai/mcpfs),
so each tool is an executable script an agent discovers on demand:

```bash
bin/mcpfs-mount --build        # once: clone + cargo build into .scratch/mcpfs-src
bin/mcpfs-mount                # mount the local door (8643) on /tmp/lifequest-mcp
bin/mcpfs-mount --status       # door, token source, binary, mount state
bin/mcpfs-mount --umount
```

```bash
ls /tmp/lifequest-mcp/tools                     # every tool, one name per line
/tmp/lifequest-mcp/tools/get_state --help       # one schema, only when used
/tmp/lifequest-mcp/tools/list_projects '{}' | jq .   # no-arg calls still take `{}`
```

It reads the companion bearer from the profile's `pairing-secrets/` (set
`LIFEQUEST_USER_DATA` on WSL, where the app runs on the Windows side) and never
prints it. Two things to know before relying on it:

- **Linux only, and the tool scripts need `mcpfs` on `PATH`.** mcpfs is a FUSE view
  with no Windows backend, and each mounted tool shells out to the `mcpfs` helper
  beside the daemon — the mount says so when the directory is missing from `PATH`.
- **Not a safety boundary.** The mount is read-only; the tools it runs are not. A
  call still writes through the same locks and Decisions as the companion.

The proof is `tests/mcpfs-mount-e2e.test.ts`: the real main process opens a
throwaway vault, the helper mounts that door, and the rig asserts the mounted
names equal the door's `tools/list` and that one real call returns the same value
through the mount as over HTTP. Report and transcript:
`.scratch/mcpfs/verify.{json,md}`.

## The wiki is part of the product

The operator-facing wiki is `docs/wiki/` and is published at
<https://karmsheel.github.io/life-quest/>. Any change a user can see updates its
wiki page in the same branch — a rail label, a route, a Settings tab, the release
version — or `npm run docs:check` fails.

```bash
npm run docs:check   # node scripts/docs-check.mjs
npm run docs:build   # stage + mkdocs build --strict
npm run docs:serve   # stage + mkdocs serve
```

`docs-check.mjs` checks, against the code:

- the index's **Version covered** line against `apps/desktop/package.json`;
- every route in `App.tsx`, every rail label in `nav-items.ts`, every wing label,
  and every Settings tab label appears somewhere in the wiki;
- every internal link resolves (including `../../LAWS/` and `VISION.md`);
- every page is in the MkDocs nav and every nav target exists;
- every page ends with `## Related` and links back to `./index.md`;
- the index links every page.

The site is built from a staged copy: `scripts/build-docs.mjs` copies
`docs/wiki/*.md`, `LAWS/` and `VISION.md` into `.docs-build/` and rewrites the
repo-relative links there, so the source pages keep links that work on GitHub. It
also generates the **Releases** page from the public releases feed at build time.
`.docs-build/` and `site/` are gitignored.

Two workflows enforce it: `docs-check.yml` runs the check on every PR, on `master`,
weekly, and opens (or updates) a drift issue when the weekly run fails;
`docs.yml` runs the same check, builds with MkDocs Material and deploys to GitHub
Pages on a push to `master`, on `release: published`, and on demand.

## Packaging and release

Releases ship both **Windows x64** and **macOS (`arm64` + `x64`)** through
electron-builder, configured by `apps/desktop/electron-builder.yml`. Both read
`version` from `apps/desktop/package.json`.

```bash
npm run package      # Windows dev build: apps/desktop/release/win-unpacked/LifeQuest.exe
npm run release      # Windows shippable build: installer, blockmap, zip, latest.yml, manifest
npm run package:mac  # macOS dev build (macOS only): apps/desktop/release/mac-{arm64,}/LifeQuest.app
npm run release:mac  # macOS shippable build (macOS only): arm64 + x64 DMG/zip, blockmaps, latest-mac.yml
```

**`package` / `package:mac`** run `npm run build` and then electron-builder with
`--dir`, which pins the output to the unpacked folder/bundle and builds no
installers. It is the fast way to run the app without Node, npm or Vite.

**`release` / `release:mac`** run the docs check first — a release whose wiki
describes the previous version is refused before electron-builder starts — then
`npm run build` and electron-builder with `--publish never`, so a build can never
half-publish.

| Platform | Uploadable assets |
|---|---|
| Windows x64 | `LifeQuest-<version>-setup.exe`, `.blockmap`, `LifeQuest-<version>-win-x64.zip`, `latest.yml` |
| macOS arm64 + x64 | `LifeQuest-<version>-mac-{arm64,x64}.dmg`, `LifeQuest-<version>-mac-{arm64,x64}.zip`, `.blockmap`s, `latest-mac.yml` |

Each script prints sizes and SHA-256 hashes, writes
`apps/desktop/release/release-manifest.json` (Windows) or
`release-manifest-mac.json` (macOS), and exits non-zero if any asset is missing.
Uploading is not part of the build script: `gh release create` publishes the
release with the Windows assets, and `.github/workflows/release-mac.yml` runs on
`macos-latest` on `release: published` (or `workflow_dispatch`) to build,
smoke-test, and attach the macOS assets with `gh release upload --clobber`.

macOS releases are never cross-built on Linux: creating a `.dmg` requires
macOS's `hdiutil`, and flipping `electronFuses` invalidates Electron's pre-built
ad-hoc Mach-O signature, so `@electron/fuses` must run macOS `codesign`
(`resetAdHocDarwinSignature: true`) or Apple Silicon kills the app on launch.

The packaging config is part of the security posture: `asar: true`, only `dist/`,
`dist-electron/`, `dist-phone/` and the desktop `package.json` are packed (no
`node_modules`), `extraMetadata.main` points at `dist-electron/main.js`,
`forceCodeSigning: false` with identity discovery disabled by default, and the
Electron fuses block turns off `runAsNode`, `NODE_OPTIONS` and inspector flags,
turns on cookie encryption, requires asar integrity plus `onlyLoadAppFromAsar`,
and resets the ad-hoc Darwin signature after flipping fuses. Uninstalling does
not delete app data, so the recent-vault list survives.

### The packaged smoke test

`npm test` proves the app works when Electron loads it from disk, and
`npm run release` / `npm run release:mac` prove files were written. Neither
proves the packed app runs. A release is not a release until this passes against
both built apps:

```bash
# Windows
npm run release
node apps/desktop/e2e/packaged-smoke.mjs

# macOS (run locally on a Mac, or automatically in .github/workflows/release-mac.yml)
npm run release:mac
node apps/desktop/e2e/packaged-smoke.mjs --mac
```

It checks that the asar really holds main, preload and renderer (and on macOS
that `codesign --verify --deep --strict` passes), then launches
`release/win-unpacked/LifeQuest.exe` or `release/mac-arm64/LifeQuest.app` with a
throwaway profile and a vault it creates in the temp directory. It requires the
window to reach the title `dist/index.html` declares, the app's own MCP door to
bind, and the vault to come back in that throwaway `recent.json`. It writes
`e2e/artifacts/packaged-smoke.json`, exits non-zero with the app's transcript on
failure, and never opens your vault or user data folder. It is not in `npm test`
because it needs a packaged build first, and it isolates itself with
`--user-data-dir` rather than the E2E seam (which is compiled out of a packaged
build).

## The test bench on this machine

`AGENTS.md` describes the bench this project runs on. It is headless: the app lives
on a virtual X display (Xvfb `:99`, x11vnc on loopback, noVNC in a browser), and
exactly one app sits on it at a time.

| Command | What it does |
|---|---|
| `/root/.local/bin/lifequest-dev [checkout]` | Starts `npm run dev` for a checkout on the bench, replacing what was there |
| `lifequest-dev --status` | Says which checkout is being served |
| `lifequest-dev --stop` | Stops it |
| `/root/.local/bin/lifequest-shot [out.png]` | Captures the display, for an artifact |
| `/root/.local/bin/lifequest-e2e <worktree> [tests/…]` | Locked E2E run: puts that checkout on 5173 under a throwaway profile, runs the tests, restores the bench even on failure |

Bench discipline:

- **One dev server.** Never start a second `npm run dev` or bind 5173 by hand:
  Vite uses `strictPort`, and a second app would also fight the profile and the MCP
  doors.
- **E2E against your checkout, through `lifequest-e2e`.** A bare `npm test` loads
  whatever is on 5173, which may be another branch's code, or skips every rig when
  nothing is up.
- **A skipped rig is evidence of nothing.** Count only a run whose report artifact
  exists and whose picture shows the shipped screen.
- **Restore the bench** to `lifequest-dev /root/projects/life-quest` when you are
  done unless you were asked to leave a branch on it.

## Working rules

- Use `./bin/agent-cli` first for repo facts and commands, rather than re-reading
  files or guessing.
- A user-visible change updates its wiki page in the same branch. The docs check is
  the gate, and the release refuses to build over a stale wiki.
- Never write unit tests after writing code. Prefer E2E as the sole testing
  mechanism, and have the rig produce a verifiable, repeatable artifact.
- If you must test a system in isolation, write down all the ways it can fail first,
  then write the code.
- If a change only takes effect after a restart — a rebuilt main process, a changed
  preload or IPC channel, a dev server serving stale bundles — do the restart
  yourself and verify against the restarted process. Alerting the operator is not
  doing it.
- Restart only what the change needs, and ask before stopping a process that is the
  operator's rather than one you started.

The canonical, fuller version of these rules — code conventions, the never-do list and
the gates — lives in `RULES.md` at the repo root. If this page and that file disagree,
`RULES.md` wins.

## Tips and gotchas

- **A running `LifeQuest.exe` locks files under `release/`.** Quit it before
  building again. Deleting `win-unpacked` removes that build only; vault folders and
  `%APPDATA%\LifeQuest` stay.
- **The docs check fails before a release, not after.** If `npm run release` exits
  before bundling, fix the pages its `[docs:check]` list names.
- **`release/`, `dist/`, `dist-electron/`, `e2e/artifacts/`, `.docs-build/` and
  `site/` are gitignored.** Reports, screenshots and the staged site are not
  repository content.
- **Environment overrides exist for rigs, not for the product.** `LIFEQUEST_E2E` can
  redirect `userData`, hide the window, move both MCP ports, point the updater at a
  rig-owned feed and trust policy, and override the installer launcher. It is gated
  by `__LIFEQUEST_E2E_SEAM__ && !app.isPackaged` and compiled out of the shipped
  bundle; a packaged app cannot be redirected this way.
- **First launch of an unsigned build** may raise a Windows SmartScreen warning;
  `More info → Run anyway` gets past it.
- **The main process is a bundle, not a watched file.** If a main-process change
  seems not to apply, check the `[dev]` lines: a failed rebundle leaves the old app
  running on purpose.

## Related

- [Overview](./01-overview.md)
- [The vault](./04-the-vault.md)
- [The Companion](./24-companion.md)
- [Updates](./27-updates.md)
- [System architecture](./30-system-architecture.md)
- [Troubleshooting](./32-troubleshooting.md)