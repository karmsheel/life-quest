# Architecture

Last verified: 2026-12-31 · LifeQuest 0.5.2

How the studio is put together: the stack, where code lives, how a click becomes a file on
disk, and where each contract is defined. This is the agent-facing map. The operator-facing
deep dives live in [`docs/wiki/30-system-architecture.md`](docs/wiki/30-system-architecture.md)
and [`docs/wiki/31-development.md`](docs/wiki/31-development.md); if this file and the code
disagree, the code is right.

## Shape

One Electron app in a two-workspace npm monorepo. The **main process** owns the vault, the
companion process lifecycle, two loopback MCP doors, and a separate loopback phone door on
`127.0.0.1:8647` that is not MCP. The **renderer** is a React SPA with no
Node access, speaking to main through a single typed preload bridge. **vault-core** is a plain
Node library (it imports `node:fs` and `node:sqlite`, never `electron`) that reads and writes
the vault folder; both the UI and the companion reach it through the same serialized service.

## Stack

| Layer | Choice | Pinned in |
|---|---|---|
| Runtime | Electron `^44.6.0` | `apps/desktop/package.json` |
| UI | React `^19.2.4`, react-router-dom `^7.6.0` (`HashRouter`) | `apps/desktop/src/App.tsx` |
| Renderer build | Vite `^6.3.0`, esbuild `^0.25.0` (main + preload bundles) | `apps/desktop/vite.config.ts`, `scripts/bundle-electron.mjs` |
| Language | TypeScript `^5.8.0`, `strict: true` in all three tsconfigs | `apps/desktop/tsconfig*.json`, `packages/vault-core/tsconfig.json` |
| Packaging | electron-builder `^26.15.7` — Windows x64 (NSIS installer + portable zip) and macOS arm64 + x64 (DMG + zip, built on macOS) | `apps/desktop/electron-builder.yml` |
| Tests | `node:test` wrappers over Electron rigs (`*.electron.mjs`) | `apps/desktop/tests/`, `apps/desktop/e2e/` |
| Vault books | `node:sqlite` **DatabaseSync** (Node built-in), one file per domain | `packages/vault-core/src/domain-databases.ts` |
| Companion | `@earendil-works/pi-agent-core` `1.3.0` (built-in Pi); optional external Hermes gateway | `apps/desktop/package.json`, `electron/harness/` |
| MCP | `@modelcontextprotocol/sdk` `^1.30.0` | `electron/mcp-server.ts`, `electron/pairing-door.ts` |
| Icons | `lucide-react` | `apps/desktop/src/components/shell/nav-items.ts` |
| State | React context providers only — no Redux/Zustand/Jotai | `apps/desktop/src/state/` |

No Prisma, no Next.js, no hosted database at runtime. The Next.js + Prisma tree under
`archive/web-skeleton/` is frozen history and is not installed or run.

## Repo map

| Path | What it owns |
|---|---|
| `apps/desktop/electron/` | Main process: window, IPC handlers, vault service, companion lifecycle, MCP doors, the phone door, updater, secrets |
| `apps/desktop/phone/` | The phone client (Vite PWA). Built to `apps/desktop/dist-phone` and served by the phone door at `/phone/` |
| `apps/desktop/electron/harness/` | The companion seam: Pi and Hermes implementations behind one registry |
| `apps/desktop/src/` | Renderer: `App.tsx` routes, `components/` (22 feature dirs), `pages/`, `state/` (React context providers), `styles/`, `lib/` |
| `apps/desktop/shared/` | Isomorphic contracts: theme file v2, composition, agent picker (imported by both sides) |
| `apps/desktop/e2e/` | Rig drivers, harness pages, fixtures, and the typed `LifequestApi` mock factory (`mock-bridge.ts`, gated by `tsconfig.e2e.json`); `artifacts/` holds reports and pictures (gitignored) |
| `apps/desktop/tests/` | `node:test` wrappers over the rigs (they outnumber the rigs; not every test drives one); `scripts/test.mjs` runs them |
| `packages/vault-core/src/` | Vault filesystem library: create/open, paths, documents, decisions, databases, books |
| `docs/wiki/` | The operator's guide, 38 pages, gated by `npm run docs:check` |
| `docs/superpowers/` | Decision history: design specs (62) and implementation plans (29), one record per feature or decision |
| `registry/` | Official extension catalog (`cards/`, `themes/`, generated `registry.json`), published with GitHub Pages |
| `LAWS/` | Observable product invariants (RFC 2119) |
| `scripts/` | Repo-level gates: `docs-check.mjs`, `build-docs.mjs` |
| `bin/` | `agent-cli` — repo facts and canonical commands for agents |
| `archive/` | Frozen web skeleton, not a runtime |
| `.github/workflows/` | `docs.yml` (publish), `docs-check.yml` (drift gate), `release-mac.yml` (macOS release build + smoke test) |

## Four flows

### 1. A click becomes a file

```
renderer (React 19, no Node)
  → window.lifequest.<feature>.<method>()      // preload bridge, typed by LifequestApi
  → ipcRenderer.invoke / webContents.send      // 205 ipcMain.handle registrations on this revision
  → electron/vault-service.ts                  // ONE serialized queue: every vault write goes through it
  → packages/vault-core                        // paths, atomic writes, locks, decisions
  → vault folder on disk                       // markdown + JSON/JSONL + domains/{slug}/data/domain.sqlite
  → data-revision.ts                           // main tells the renderer what changed
  → providers in src/state/                    // re-render
```

The queue is the point: writes never race. Read paths also go through the service, so a read
sees every write queued before it (`packages/vault-core/src/vault-lane.ts`, wired across
`electron/vault-service.ts`, `electron/map-tools.ts`, and `electron/phone-door.ts`). Whole-file
JSON stores (`secrets`, `recent`, `phone`, `automations`, etc.) share the re-entrant lock and
transactional write primitive in `packages/vault-core/src/file-lock.ts` and
`packages/vault-core/src/json-store.ts`.

### 2. The companion becomes a writer

```
Pi (child process, OpenAI-compatible endpoint)  ─┐
Hermes (external gateway, default :8642)        ─┤
                                                ▼
                            MCP door on 127.0.0.1 (local + invite/pairing)
                            → single declarative pipeline (`electron/tool-pipeline.ts` + `TOOL_REGISTRY` in `electron/map-tools.ts`)
                            → authz gate → schema validation → vault-lane execution → connected projection
                            → locks and Decisions enforced in main, not in the agent
```

Both companions are behind `electron/harness/` (`registry.ts`, `pi-harness.ts`,
`hermes-harness.ts`); the app attaches to a Hermes profile or starts it, and never kills a
gateway it did not start. The two doors bind loopback only; ports are overridable for rigs via
`LIFEQUEST_E2E`. A page can be taken out of the companion's context, but every page is in
context by default ([`LAWS/COMPANION.md`](LAWS/COMPANION.md)).

The split is the harness idea, shared with Cloudroom and Hermes Desktop: the harness owns the
loop, LifeQuest owns the room. The room is the vault, the doors, and the studio. Transcripts
are the exception. `ChatSessionsProvider` reads them from the gateway and keeps no copy. Owning
that journal is the open gap; the labeled list is
[`docs/research/2026-11-27-cloudroom-feature-analysis.md`](docs/research/2026-11-27-cloudroom-feature-analysis.md).

### 3. Boot

```
electron/main.ts
  → single-instance / window chrome / userData
  → vault from recent.json (or the welcome flow)
  → companion in the background: no gate; an automatic Hermes that cannot
    start falls back to the built-in Pi, and the rail names both
  → renderer loads (Vite dev server, or dist/ inside app.asar)
  → splash yields; update check runs at launch and hourly
```

The splash does not wait on the companion's first token (cold start is its own decision), and
`__LIFEQUEST_E2E_SEAM__` is compiled out of packaged builds, so a shipped app cannot be
redirected by environment variables.

### 4. The review vertical

A reviewed period is a **notebook**, not one file: `reviews/<cadence>/<period>/review.json` owns
identity, page order, week-start and the lock, and one markdown page per scope (`overall.md`,
`<area-slug>.md`) owns its prose, status and `rev`. A page write is a compare-and-swap on that
page's `rev`, so two area interviews and the page can write at once without losing each other.
The four common H2s are the Life review's synthesis contract; an area's own sections are declared
in `.lifequest/reviews/pages/<area-slug>.md` and ordered after them. On Start the app writes each
area's **figures** from that area's **metric definitions** (`domains/<slug>/metrics/<id>.json`)
into `<!-- lifequest:metric:<id> -->` blocks, plus one cross-domain table into
`<!-- lifequest:metrics:overall -->`; both refresh while the notebook is unlocked and freeze when
it is locked. Dated metric events live in the area's `metrics` database. `/review/analytics` reads
the period × metric matrix through the `analytics:matrix` door and logs or edits events through
`metrics:logEvent` / `metrics:define` and the ordinary `db:*` row path.

## Where contracts live

| Contract | Source of truth |
|---|---|
| IPC surface (renderer → main) | `apps/desktop/src/vite-env.d.ts` (`LifequestApi`), mirrored by `electron/preload.ts` |
| IPC result envelope | `{ ok: true; value } \| { ok: false; error }` — `Result<T>` in `packages/vault-core/src/types.ts`, repeated in `electron/preload.ts` |
| Channel names | Feature-prefixed (`vault:`, `chat:`, `theme:`, `agents:`…), registered in `electron/main.ts` and feature modules |
| Vault layout | `packages/vault-core/src/paths.ts` + `area-fence.ts` (`openLiveDomain` capability for domain paths); documented in [`docs/wiki/04-the-vault.md`](docs/wiki/04-the-vault.md) |
| Vault schema | `SCHEMA_VERSION = 1` in `packages/vault-core/src/types.ts`; a higher version is refused by `open-vault.ts`, never migrated |
| Theme file (v2) | `apps/desktop/shared/theme-file.ts` + [`DESIGN.md`](DESIGN.md) appendix |
| Vault extensions (v1) | `packages/vault-core/src/extension-types.ts`, `extensions.ts`, `electron/extension-registry.ts`, [`LAWS/EXTENSIONS.md`](LAWS/EXTENSIONS.md) |
| MCP tools | `electron/*-tools.ts` (`map-tools`, `theme-tools`, `vault-agents`…) |
| Routes and rail | `apps/desktop/src/App.tsx`, `components/shell/nav-items.ts`, `wing.ts` |
| Product invariants | [`LAWS/`](LAWS/README.md) |
| Build/release runbook | [`docs/wiki/31-development.md`](docs/wiki/31-development.md) |

Counts drift. The only reliable numbers are the commands that produce them — for example
`grep -rho 'ipcMain.handle' apps/desktop/electron | wc -l`, or
`git ls-tree -r --name-only HEAD -- apps/desktop/e2e | grep -c '\.electron\.mjs$'`.

## Build and artifacts

| Command | What it produces |
|---|---|
| `npm run dev` | Vite server on 5173 (strict port) + esbuild main/preload bundle + Electron relaunch on change |
| `npm run build` | `dist/` (renderer) + `dist-electron/` (main + preload); no installer |
| `npm run package` | `apps/desktop/release/win-unpacked/` — a runnable Windows folder |
| `npm run package:mac` | `apps/desktop/release/mac-arm64/` + `mac/` — runnable macOS `.app` bundles (macOS only) |
| `npm run release` | `LifeQuest-<version>-setup.exe`, `.blockmap`, `LifeQuest-<version>-win-x64.zip`, `latest.yml`, `release-manifest.json` |
| `npm run release:mac` | `LifeQuest-<version>-mac-{arm64,x64}.{dmg,zip}`, `.blockmap`s, `latest-mac.yml`, `release-manifest-mac.json` (macOS only; also run by `.github/workflows/release-mac.yml`) |
| `npm run typecheck` | Renderer + main typecheck, no emit |
| `npm test` | E2E wrappers; each rig skips unless a dev server is listening (cold-start rig builds its own `dist/`) |
| `npm run docs:check` | Wiki vs app drift gate; runs in CI and before `release` |

Packaged content that must hold: the asar contains main, preload and renderer — that is what the
packaged smoke test proves, because it is the only place the three actually meet.

## Where to add a feature

1. **Law first** — if the feature changes observable product behavior, add or amend a file in
   [`LAWS/`](LAWS/README.md). If it changes the model, update [`PRD.md`](PRD.md).
2. **Route + rail** — add the route in `src/App.tsx`; add the row in
   `components/shell/nav-items.ts` under the right wing (`wing.ts`).
3. **Page** — `src/pages/` for a route-level screen, `src/components/<feature>/` for the parts.
4. **State** — a provider in `src/state/` only if it must survive navigation; persist profile
   state to `userData`, never the vault.
5. **IPC** — add the method to `LifequestApi` in `src/vite-env.d.ts`, implement it in
   `electron/preload.ts` and a handler in main; return the `Result` envelope.
6. **Vault** — put file logic in `packages/vault-core` (paths in `paths.ts`, atomic writes via
   `atomic-write.ts`); never write the vault from the renderer.
7. **Companion** — if an agent may use it, add an MCP tool, and route sensitive writes through
   Decisions rather than direct commits.
8. **Wiki + gate** — update the operator page; `npm run docs:check` must stay green.
9. **Rig** — add `e2e/<feature>.electron.mjs` + `tests/<feature>-e2e.test.ts` and produce an
   artifact; no unit test after the fact.

## Invariants that shape the code

- The renderer has no Node access; every privileged action crosses the bridge.
- Vault writes are serialized in one queue; no handler writes around it.
- Locks and Decisions are enforced in main/vault-core, never trusted to an agent.
- The renderer never holds a raw API key; secrets live in OS secure storage, and every
  credentialed outbound transport in main — HTTP (`secretFetch`), WebSocket
  (`buildSecretWebSocketDial`), and SDK providers (`authorizeSecretDial`) — goes through
  `electron/secret-transport.ts`'s single dial gate (enforcing scheme, endpoint binding,
  origin lock, branded `AllowedDialUrl`, and manual redirect blocking before reading a secret).
- Page script-block SQL runs on a dedicated read-only SQLite connection (`openDomainSqliteForScript`)
  armed with `DatabaseSync.setAuthorizer` at prepare time (SELECT/READ/safe functions only).
- A vault schema bump is a decision, not a side effect of a feature.
- E2E overrides live in `electron/e2e-overrides.ts` and `electron/adapter-endpoints.ts` behind
  `__LIFEQUEST_E2E_SEAM__` (never as fields on production inputs) and are compiled out of
  packaged builds.
- One dev server per machine: Vite runs `strictPort`, and the MCP doors are single-instance.

## Source-of-truth hierarchy

Code and tests beat `docs/wiki/`, which beats `docs/superpowers/` specs, which beat this file.
This file beats nothing; it is a map. When you change one of the sources above, update the map
only if the shape changed — not to restate a detail that already has a home.
