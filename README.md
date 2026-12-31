# LifeQuest

[![docs](https://github.com/karmsheel/life-quest/actions/workflows/docs.yml/badge.svg)](https://github.com/karmsheel/life-quest/actions/workflows/docs.yml)
[![docs-check](https://github.com/karmsheel/life-quest/actions/workflows/docs-check.yml/badge.svg)](https://github.com/karmsheel/life-quest/actions/workflows/docs-check.yml)

**Local-first life-management studio** for the desktop. Open or create a **vault folder** on your machine; Domains, doctrine (Premise → Vision → Purpose → Strategy), Decisions, Life log, and agent roster live as plain files beside each other. The studio does not open without the companion. Capture is not the studio.

The product runtime is **Electron + Vite + React**. There is no cloud account and no Prisma. Domain database rows live in a SQLite file inside the vault folder: that SQLite is the domain book, not the archived Prisma app, and it is not hosted.

**Docs:** [LifeQuest project wiki](https://karmsheel.github.io/life-quest/) — the operator's guide to every feature; the source is in [docs/wiki/](docs/wiki/index.md).

## Documentation

Start with the plan pack. It is the six files an agent reads before it writes anything: what
the product is, how it is built, how it looks, what the rules are, what is being worked on, and
what has shipped. [`AGENTS.md`](AGENTS.md) routes an agent to them; the wiki, `VISION.md` and
`LAWS/` are the deeper sources they point at.

| Doc | Description |
|-----|-------------|
| [PRD.md](PRD.md) | Users, requirements, scope, constraints, success signals |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Stack, folders, data flow, where each contract lives |
| [DESIGN.md](DESIGN.md) | Colors, typography, components, motion, the vibe — and the token contract |
| [RULES.md](RULES.md) | Coding conventions, workflow, and the never-do list |
| [TASKS.md](TASKS.md) | The live queue, and the definition of done |
| [PROGRESS.md](PROGRESS.md) | What shipped, what broke, what is next |
| [AGENTS.md](AGENTS.md) | How an agent works here — read first |
| [Project wiki](docs/wiki/index.md) | The operator's guide: every feature, how to use it, and how the system works |
| [VISION.md](VISION.md) | Acceptance policy for future change |
| [LAWS/](LAWS/) | Observable product invariants |

### Decision records

The specs and plans behind shipped behavior — history, not rules. The rules they produced live
in [`DESIGN.md`](DESIGN.md), [`ARCHITECTURE.md`](ARCHITECTURE.md) and the wiki. Specs written
before 2026-11-27 cite `PRODUCT.md`, which is now [`PRD.md`](PRD.md).

| Doc | Description |
|-----|-------------|
| [Design contract, phase 1](docs/superpowers/specs/2026-09-02-berd-systems-phase-1-design.md) | Historical. Layered tokens and a closed primitive menu. The living contract is DESIGN.md |
| [Studio visuals, phase 2](docs/superpowers/specs/2026-09-03-berd-visuals-phase-2-design.md) | Historical. Canvas and sheet, concentric radii, pill buttons |
| [Cloudroom feature analysis](docs/research/2026-11-27-cloudroom-feature-analysis.md) | Labeled UI, UX, and infrastructure ideas taken from Cloudroom |
| [Three-pane studio](docs/superpowers/specs/2026-09-04-three-pane-studio-design.md) | Rail, main, and chat as separate 12px cards |
| [Glass chrome](docs/superpowers/specs/2026-09-12-glass-chrome-design.md) | Quiet frost on rail and chat; main stays paper |
| [Local vault (Electron) design](docs/superpowers/specs/2026-07-19-local-vault-electron-design.md) | Current product host & vault layout |
| [Local vault plan](docs/superpowers/plans/2026-07-19-local-vault-electron.md) | Implementation plan |
| [Skeleton design](docs/superpowers/specs/2026-07-17-lifequest-skeleton-design.md) | Product IA (Domains / rooms / forge / log) |
| [Hermes chatbar design](docs/superpowers/specs/2026-07-18-hermes-chatbar-connection-design.md) | Hermes connection UX |
| [Domain databases & Finance kit](docs/superpowers/specs/2026-09-23-domain-databases-finance-kit-prs.md) | Domain-owned databases, pages, and the Finance kit |
| [Dashboard page lock](docs/superpowers/specs/2026-10-08-dashboard-page-lock-design.md) | The home pin board's lock, and one call that saves and pins a card |
| [Daily Note](docs/superpowers/specs/2026-10-14-daily-note-design.md) | One journal note per day, and the review pack that reads it |
| [Phone client](docs/superpowers/specs/2026-10-26-phone-client-design.md) | A draft queue that survives the studio being quit, one pinned metric, the live work, and a companion chat through the studio door |
| [Phone client plan](docs/superpowers/plans/2026-10-27-phone-client.md) | The task-by-task build: engine, door, Settings, chat, PWA, and the two rigs |
| [Auto-update](docs/superpowers/specs/2026-10-12-auto-update-design.md) | The glowing build number, and the upgrade it offers |
| [Rust rewrite decision](docs/superpowers/specs/2026-10-15-rust-rewrite-decision.md) | Decision memo: stay TypeScript; where native Rust is defensible |
| [Cold start](docs/superpowers/specs/2026-10-17-cold-start-does-not-wait-on-the-companion-design.md) | What held the splash for 57s, and what the splash is allowed to wait on |
| [Model probe](docs/superpowers/specs/2026-10-20-model-probe-asks-the-host-design.md) | The retired-model warning: asked of the host, answered after the boot |
| [Projects on the Execute wing](docs/superpowers/specs/2026-10-27-projects-execute-wing-design.md) | A built-in project page with real attributes, collated context, and companion tools |
| [Define → Images](docs/superpowers/specs/2026-10-28-define-images-board-design.md) | A vault picture library under Images, and the Notion-shaped vision board on the Vision page |
| [Walrus integration report](docs/research/2026-10-19-walrus-integration-report.md) | What Walrus does and does not buy a vault, and the four integrations worth the work |

## Prerequisites

| Tool | Notes |
|------|--------|
| **Node.js 20+** | Developed on Node 22; 20 LTS minimum target |
| **npm** | Workspaces monorepo |
| **A companion** | Required for the studio. The built-in one needs an OpenAI-compatible endpoint (a local Ollama or LM Studio works); Hermes is the optional external sidekick. Capture is not the studio. |

## Quick start

```bash
# 1. Install workspace dependencies
npm install

# 2. Run the desktop app
npm run dev
# same as: npm run dev:desktop
```

On launch:

1. **Create vault** — pick an empty folder; LifeQuest seeds four Domains (Health, Intellectual, Emotional, Financial) with empty Premise / Vision / Purpose / Strategy Markdown.
2. **Open vault** — pick an existing LifeQuest vault directory (or a recent path).
3. Work offline against files on disk. API keys never enter the vault (OS secure storage via Electron `safeStorage`).

### Build and ship (Windows + macOS)

```bash
npm run package      # Windows dev build: apps/desktop/release/win-unpacked/
npm run release      # Windows shippable build: installer, blockmap, zip, latest.yml
npm run package:mac  # macOS dev build (run on macOS): apps/desktop/release/mac-{arm64,}/LifeQuest.app
npm run release:mac  # macOS shippable build (run on macOS): arm64 + x64 DMG/zip, blockmaps, latest-mac.yml
```

`npm run package` writes `apps/desktop/release/win-unpacked/` — double-click `LifeQuest.exe`. On macOS, `npm run package:mac` writes `LifeQuest.app` under `apps/desktop/release/mac-arm64/` (Apple Silicon) and `apps/desktop/release/mac/` (Intel). No Node or `npm run dev` is required to *use* those builds.

`npm run release` (Windows) and `npm run release:mac` (macOS) write the release assets, all named from `version` in `apps/desktop/package.json`:

| Asset | What it is |
|-------|------------|
| `LifeQuest-<version>-setup.exe` | Windows NSIS installer; assisted, per-user, asks where to install |
| `LifeQuest-<version>-setup.exe.blockmap` | Differential update blockmap for the Windows installer |
| `LifeQuest-<version>-win-x64.zip` | Windows portable build — extract and run `LifeQuest.exe` |
| `latest.yml` | Windows auto-update feed |
| `LifeQuest-<version>-mac-{arm64,x64}.dmg` | macOS disk images for Apple Silicon (`arm64`) and Intel (`x64`) |
| `LifeQuest-<version>-mac-{arm64,x64}.zip` | macOS zip archives (plus `.blockmap` files beside each `.dmg` and `.zip`) |
| `latest-mac.yml` | macOS update feed |

Each script prints sizes and SHA-256 digests, writes `release/release-manifest.json` (Windows) or `release/release-manifest-mac.json` (macOS), and exits non-zero if any asset is missing. macOS builds must run on macOS (`.dmg` creation needs `hdiutil`, and `electronFuses` needs macOS `codesign` to reset the Apple Silicon ad-hoc signature). When a GitHub Release is published, `.github/workflows/release-mac.yml` automatically builds, smoke-tests, and attaches the macOS assets on `macos-latest`. Uploading Windows assets is `gh release create`'s job so nothing half-publishes on its own.

### Who hears about a release

The app asks GitHub Releases **at launch and then once an hour** for the newest release of `karmsheel/life-quest`. If it names something newer than this build, the version number at the top of the rail, under the LifeQuest lockup, glows and an *Update available* caption appears centred under it — including when the release lands while the app is open. Clicking the glowing number opens one dialog: both versions, the release's notes, and the installer, with an offer to download it and run it. There is no in-window pop-up for the news; after the installer is up, the app quits so it can be replaced. When the window is not focused, the OS also gets a notification.

The release repository is public, so the check is one anonymous read and the app holds no token for it. With nothing to read, it reports that it could not check — it never claims to be up to date.

Two things it will not do. It never offers a version that is not strictly newer, so an older or unreadable tag is reported rather than installed. And it only ever downloads an installer from a GitHub host, checked again after redirects; anything else is refused before a byte moves.

**Settings → Developer** carries one switch, *Preview the update badge*, which makes the build number glow and opens the popup as if a release had been published. The preview carries no installer, so nothing can be downloaded from it; Settings → Updates still reports what the feed really said; and a real release outranks the preview. It is the only way to look at the upgrade affordance without cutting a release.

`node apps/desktop/e2e/update-live-feed.mjs` reads the real feed, through the real main process and the real network, and prints what the app would decide — *up to date*, or what it would offer. It is deliberately not in `npm test`, because it needs GitHub to answer; run it before cutting a release, and again after publishing one.

Windows SmartScreen may warn on first launch (unsigned private build). Choose **More info → Run anyway**. Quit LifeQuest before building again — a running `.exe` can lock files under `release/`. Deleting `win-unpacked` removes that build only; vault folders and `%APPDATA%\LifeQuest` stay.

`release/` is gitignored.

### Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` / `npm run dev:desktop` | Electron + Vite desktop app (develop) |
| `npm run package` | Windows portable folder at `apps/desktop/release/win-unpacked/LifeQuest.exe` (dev build) |
| `npm run package:mac` | macOS `.app` bundles under `apps/desktop/release/mac-arm64/` and `mac/` (dev build, macOS only) |
| `npm run release` | Windows installer `.exe`, `.blockmap`, portable `.zip` and `latest.yml` under `apps/desktop/release/` (ship) |
| `npm run release:mac` | macOS arm64 + x64 `.dmg`, `.zip`, `.blockmap`s and `latest-mac.yml` under `apps/desktop/release/` (ship, macOS only) |
| `npm test` | The desktop E2E rigs — each skips unless `npm run dev` is listening on 5173, except the cold-start rig, which serves the built `dist/` itself and skips unless `npm run build` has run |
| `npm run build` | Production Vite build + Electron main bundle (produces no artifact by itself) |
| `npm run typecheck` | Typecheck desktop renderer + main |
| `npm run docs:check` | Check the wiki against the app: version, routes, rail labels, Settings tabs, links and nav (also run by `npm run release` and CI) |
| `npm run docs:serve` | Preview the wiki locally with MkDocs Material (install `requirements-docs.txt` first) |
| `npm run docs:build` | Build the wiki site into `site/` (what GitHub Pages deploys) |

### Acceptance against a real vault

Three scripts under `apps/desktop/e2e/` are deliberately **not** in `npm test`, because they write to the operator's own vault rather than a fixture. Run them in order with `npm run dev` up:

```bash
node apps/desktop/e2e/dashboard-live-summary.mts   # pin a real summary table, via the companion's own tools
node apps/desktop/e2e/dashboard-live-app.mjs       # boot the built app and assert it renders + the lock toggles
node apps/desktop/e2e/dashboard-live-card.electron.mjs   # screenshot that exact card
```

Artifacts land in `apps/desktop/e2e/artifacts/dashboard-live-*.{json,png}`. The app is launched with `LIFEQUEST_E2E` (a throwaway profile and a hidden window), so `%APPDATA%\LifeQuest` is untouched.

### Acceptance of the packaged build

`npm test` proves the app works when Electron loads it off the disk, and `npm run release` proves files were written. Neither proves those files *run* — everything that breaks between them breaks only once the app is packed into `app.asar`. So a release is not a release until this passes against the built `.exe`:

```bash
npm run release
node apps/desktop/e2e/packaged-smoke.mjs
```

It checks the asar really holds the main, the preload and the renderer; then launches `release/win-unpacked/LifeQuest.exe` with a throwaway profile and a vault it creates in `%TEMP%`, and requires the window to reach the title `dist/index.html` declares, the app's own MCP door to bind, and the vault to come back rewritten into that throwaway `recent.json` — which between them can only happen if the preload shipped, React mounted, IPC round-tripped, and the vault opened from inside the asar. It exits non-zero with the app's own transcript when any of that fails, and writes `e2e/artifacts/packaged-smoke.json`. Your vault and `%APPDATA%\LifeQuest` are never opened. It is not part of `npm test`, because it needs that packaged build to exist first.

## Repository layout

```text
apps/desktop/          Electron main + Vite React UI (@lifequest/desktop)
packages/vault-core/   Vault FS library — create/open, domains, docs, decisions, log, agents
docs/wiki/             Operator guide, published at karmsheel.github.io/life-quest
docs/design/screens/   The screenshots DESIGN.md embeds
docs/superpowers/      Design specs and implementation plans (decision history)
LAWS/                  Observable product invariants
archive/web-skeleton/  Frozen Next.js + Prisma multi-user web app (not product runtime)
```

## The companion (required for the studio)

The studio does not open without the companion. Capture is not the studio. There are two, and the chat bar's picker switches between them:

- **Pi — built in.** No install. On a fresh machine the setup screen asks for an OpenAI-compatible endpoint and a model; a local server (Ollama, LM Studio, llama.cpp) needs no key. The endpoint, the model and the key live in app userData; the key is sealed by OS secure storage and never enters the vault.
- **Hermes — external sidekick.** Run a Hermes gateway (default **`http://localhost:8642`**) and pick Hermes in the chat bar. The app attaches to its `lifequest` profile or starts it, and Settings → Hermes manages the profile, the model and the MCP doors.

The chat bar carries a vertical **agent switcher** (one block per agent, with its own mark). Agents can be scoped to domains in Settings → Hermes → Agents by domain: an agent scoped to Health is only offered while the operator is in Health, and an agent set as a domain's default is selected when that domain is entered. Pi is the main and default agent.

Whichever answers, the vault is written through the **Electron main process** and the same MCP door, under the same lock and Decision rules; the renderer never holds a raw key. LifeQuest owns the vault, the MCP door, and the UI. The companion owns the agent loop and the transcripts, in app userData rather than in the vault.

Why: [Pi as a built-in companion](docs/superpowers/specs/2026-10-21-pi-companion-decision.md) and [the harness seam](docs/superpowers/specs/2026-10-21-agent-harness-seam-design.md).

## Vault identity

- Opening a vault **is** identity — no sign-up / sign-in.
- Doctrine is Markdown with frontmatter (`locked: true | false`).
- **Daily Note** is one markdown file per local date at `notes/daily/{YYYY-MM-DD}.md`: the operator's own account of the day, written from the rail entry under Decisions, and read back by any Review whose period covers it. The companion may read it and cannot write it.
- The Dashboard is the home pin board, one per lens, and it carries the same page lock: unlocked, the operator and the companion arrange it in place; locked, it is read-only and the companion's changes wait in Decisions. Type **Lock** / **Unlock** in the board header.
- Structured state is git-friendly JSON / JSONL under the vault’s prescribed layout.
- Active domain and recent vaults live in app `userData`, not inside the vault.
- Home includes **Data** and **Pages**.
- A domain database is `domains/{slug}/data/domain.sqlite` in the vault folder.
- Pages are `domains/{slug}/pages/{id}.json`.
- Conversational capture posts only when the amount and the account are clear, and the receipt names what was logged.

## Archived web skeleton

The earlier multi-user **Next.js + Prisma + SQLite** host lives under [`archive/web-skeleton/`](archive/web-skeleton/). It is a frozen reference tree and is **not** installed or run by root scripts. See that folder’s README if you need history.

## License

LifeQuest is free software under the **GNU Affero General Public License, version 3 or
later** (`AGPL-3.0-or-later`). Copyright (C) 2026 Karmsheel Ramsugit.

You may run it, read it, change it, and share it. If you hand it to someone else — as a
binary, or as a service they reach over a network — you must hand them the source too, under
the same terms. That is the point: a life-management tool that people trust with their
private life should never be turned into a closed product.

See [`LICENSE`](LICENSE) for the full text. It is the license, not a summary.

Two things the license does not cover, and both are deliberate:

- **The name.** [`TRADEMARK.md`](TRADEMARK.md) — the mark is excluded from the grant, so a
  modified build has to ship under its own name.
- **Contributions.** [`CONTRIBUTING.md`](CONTRIBUTING.md) — DCO sign-off, inbound equals
  outbound. No CLA, so the project cannot be relicensed away from the AGPL.
