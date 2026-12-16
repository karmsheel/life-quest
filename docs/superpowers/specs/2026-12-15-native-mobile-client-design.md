# Native Mobile Client & Phone Door v2 — Design Spec

**Date:** 2026-12-15
**Status:** Approved — laws amended; ready for Phase 1 (Phone Door v2) implementation
**Product:** LifeQuest — local-first life-management studio
**Supersedes:** [Phone client design (2026-10-26)](./2026-10-26-phone-client-design.md) for the primary mobile client. The bundled Vite PWA (`apps/desktop/phone`) remains shipped inside the desktop app as a zero-install fallback over the same door.
**Depends on:** [Session journal](./2026-12-05-session-journal-design.md), [Continue a chat from another surface](./2026-11-23-continue-a-chat-from-another-surface-design.md), [Phone laws](../../../LAWS/PHONE.md)
**Answers:** Why move to a native React Native / Expo client, what belongs on mobile (and what stays off it), how the studio door (`127.0.0.1:8647`) evolves for native clients, and how repository & licensing boundaries work.

---

## 1. Purpose

The v1 phone client proved the local-first door pattern (`127.0.0.1:8647` behind the operator's HTTPS tunnel, dual vault + machine pairing, offline outbox). As daily mobile usage grows beyond queueing occasional expenses, the PWA container hits three structural limits:

1. **Offline durability on iOS:** WebKit/Safari can evict IndexedDB storage under inactivity or storage pressure (`docs/wiki/38-phone-client.md`), risking loss of unsynced voice dumps or queued work.
2. **Long voice capture:** Mobile browsers interrupt `MediaRecorder` and Web Speech when the screen locks, a call arrives, or the user switches apps.
3. **Device security & OS ergonomics:** Hardware-backed credential storage (iOS Keychain / Android Keystore), biometric app lock, OS Share Sheet capture into Notebox, and native background audio require a native runtime.

The mobile client remains **a pocket capture and action surface — never a copy of the desktop studio**. The vault stays on the desktop; the phone holds only cached snapshots, active chat windows, and durable offline queues.

### Product scope

**In scope for mobile:**
1. **Open chats continuation:** List open studio chats, read full session-journal history, stream replies without a 30-second blocking timeout, and write phone turns into `.lifequest/sessions/<id>.jsonl`.
2. **Long-form voice capture → Notebox:** Lock-screen-safe offline audio recording saved to local device storage, queued and uploaded to Notebox as a real audio asset (`.m4a` / `.ogg`, up to 25 MB), preserving raw audio alongside transcription (desktop-first initially, on-device STT added later).
3. **Notebox access & processing:** Capture text, voice, links, photos, and shared files; triage fields (area, project, priority, status); promote a capture directly into a Task; or hand a capture to the companion to process into actions or knowledge (with locked-document and library writes landing in Decisions).
4. **Today & this week dashboard card (Home):** View due/overdue recurring items, Today, and This week tasks; quick-add tasks to Today or This week; **Mark done**; and **Send to agent** (starts a companion chat loaded with the task and project brief).
5. **Preserved & adjacent mobile wins:** Pending Decisions inbox (preserving the 4,000-character full-body read gate), Today's practices one-tap tick-off, OS Share Sheet → Notebox, compact Transaction Draft Queue + one pinned Finance metric (companion still posts money from chat).

**Explicitly out of scope (stays desktop-only):**
- Full Doctrine, Ideal State, or Library Markdown editors
- Blueprints and full Daily Schedule authoring
- Finance ledger browsing, account editing, or direct transaction posting
- Custom SQLite Data table editors and external sync conflict resolution
- Theme / Customizations workshop
- Multi-tab Review notebook authoring (reading figures or voice check-ins via chat is fine)
- Any LifeQuest-hosted vault replica

---

## 2. Locked Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Native stack | **React Native / Expo** (TypeScript) for Android and iOS |
| 2 | Repo boundary | **Independent repository & project folder** (`karmsheel/lifequest-mobile-app`), communicating strictly over the versioned `/api/phone/*` HTTP contract |
| 3 | Fallback client | Keep the existing Vite PWA (`apps/desktop/phone`) bundled in `life-quest` as a zero-install fallback; `apiVersion: 1` routes remain backward-compatible |
| 4 | Voice transcription | **Both, desktop API-only first:** always record & store raw audio in Notebox; Phase 1 transcribes on desktop via an OpenAI-compatible `/audio/transcriptions` endpoint using the operator's configured provider key; local Whisper and on-device STT are additive later |
| 5 | Vault authority | Desktop `vault-service.ts` remains the single serialized writer; all new and existing phone-door mutations route through `vault-service.ts` |
| 6 | Auth | Dual-mode on `phone-door.ts`: existing `HttpOnly` cookie + strict `Origin` check for PWA; `Authorization: Bearer` stored in iOS Keychain / Android Keystore for native clients, verified against **both** `.lifequest/phone/devices.json` and `userData/phone-devices.json` |
| 7 | Offline durability | Native `expo-sqlite` + app-sandbox filesystem for audio/file outbox; UUID v4 `clientId` idempotency on every write |
| 8 | Money & Decisions | Unchanged: phone never posts transactions; phone never approves a Decision longer than `PHONE_DECISION_BODY_MAX` (4,000 chars) |

### Repository & licensing architecture

`life-quest` is licensed **AGPL-3.0-or-later**. Separating the Expo mobile app into its own repo (`karmsheel/lifequest-mobile-app`) solves four concrete problems:

- **Apple App Store compatibility:** AGPLv3 conflicts with Apple App Store distribution terms if third-party AGPL contributions are merged without a CLA. A separate mobile repo talking strictly over the open HTTP door boundary avoids linking AGPL source into the iOS binary.
- **Open-core & paid mobile features:** Desktop LifeQuest, `vault-core`, the `/api/phone/*` protocol, and the fallback PWA remain 100% open source (AGPL). The native mobile app can live in a private or separately licensed repo, enabling sustainable paid features (e.g. one-time/Pro native app, managed zero-config E2E-encrypted relay so users skip manual Tailscale setup, cloud multilingual transcription, OS widgets/push) without compromising desktop local-first trust.
- **Toolchain isolation:** Keeps Metro, Gradle, CocoaPods, Xcode/EAS, and mobile CI completely out of the Windows Electron monorepo (`npm ci`, `npm run typecheck`, `npm run release`).
- **Development hygiene:** Desktop and mobile Cloudroom threads, worktrees, branches, and release trains stay separate.

---

## 3. Security & Auth Model

### 3.1 Dual-mode authentication on `phone-door.ts`

1. **Pairing (`POST /api/phone/pair`):**
   - Accepts `{ code, deviceName, clientType?: "pwa" | "native" }`.
   - Enforces the same 8-char single-use 5-minute pairing code and 10-attempt lockout (`phone-pairing.ts`).
   - Writes SHA-256 token hash to both `.lifequest/phone/devices.json` and `userData/phone-devices.json` (`phone-machine.ts`).
   - When `clientType === "pwa"` (default): sets `Set-Cookie: lq_phone=...; HttpOnly; Secure; SameSite=Strict` and never puts the token in the JSON body.
   - When `clientType === "native"`: returns `{ deviceId, deviceName, vaultName, token }` once over HTTPS (no cookie set). Native client writes `token` immediately into `expo-secure-store` (iOS Keychain / Android Keystore).
2. **Request verification (`authenticate`):**
   - Accepts **either** `Authorization: Bearer <deviceId>.<secret>` **or** the `lq_phone` cookie.
   - Browser CSRF rule: `Origin === publicOrigin` remains mandatory for cookie-authenticated `POST`/`PATCH`/`DELETE` requests and for PWA pairing. Requests authenticated solely by `Authorization: Bearer` do not rely on ambient browser cookies and do not require a browser `Origin` header.
   - Both modes enforce constant-time hash comparison against **both** the vault device record and `phone-machine.ts`. Revoking a phone in Settings → Phone or moving the vault to another machine immediately returns `401`.
   - `touchPhoneDevice` is throttled (e.g. at most once per 5 minutes per device in memory) instead of rewriting `.lifequest/phone/devices.json` on every single request.
3. **On-device protection (native):**
   - Optional biometric / device-passcode lock (`expo-local-authentication`) before revealing cached chats, tasks, or Notebox items.
   - Unpairing clears Keychain credentials, SQLite caches, and local audio files.

### 3.2 Desktop reachability note

On Windows, closing the LifeQuest window currently quits Electron, stopping `:8647` and the companion (`apps/desktop/electron/main.ts`). Native offline queues guarantee zero lost captures while closed, and a future desktop **"Minimize to tray / keep studio running"** setting is recommended as an independent multiplier — not a prerequisite for Phase 1.

---

## 4. Phone Door v2 Contract (`127.0.0.1:8647`)

All new routes sit under `/api/phone/`, return `{ ok }` / structured JSON errors, validate inputs with `vault-core` guards, and serialize **all** vault mutations through `electron/vault-service.ts` (closing the existing direct-write gap in `phone-door.ts`).

### 4.1 Multi-chat continuation & session journal

Replaces the single hardcoded `"LifeQuest · Phone"` trap in `apps/desktop/electron/phone-chat.ts`:

- `GET /api/phone/chats`
  - Lists open (non-archived) studio sessions via `companionSessionsList`, returning `{ id, title, updatedAt, harness, pendingDecisionCount, lastPreview }`.
- `GET /api/phone/chats/:sessionId`
  - Reads settled turns from `.lifequest/sessions/<id>.jsonl` (`session-journal.ts`) first, falling back to `companionSessionMessages` if no journal exists yet. Returns `{ sessionId, title, status, turns, pendingDecisions }`.
- `POST /api/phone/chats`
  - Creates a new session (`{ title? }`) and initializes its journal header.
- `POST /api/phone/chats/:sessionId/messages`
  - Input: `{ clientId, text }`. Idempotent by `clientId` (writes a journal queue receipt before invoking `companionChatStreamWithPack`).
  - **Streaming & timeout fix:** Removes the 30-second blocking failure mode (`REQUEST_TIMEOUT_MS = 30_000` in `phone-door.ts`). Supports `Accept: text/event-stream` (SSE emitting `delta`, `tool`, `decision`, `done`, `error` events with heartbeat pings and extended stream timeout) plus a polling fallback `GET /api/phone/chats/:sessionId/runs/:clientId` for unstable cellular handoffs.
  - On settle, appends the `JournalTurn` (including `decisionIds`) to `.lifequest/sessions/<id>.jsonl` so desktop and mobile always see identical transcripts.
  - Legacy `GET /api/phone/chat` and `POST /api/phone/chat` remain mapped to the default phone session for `v1` PWA compatibility.

### 4.2 Voice capture & Notebox

Reuses `packages/vault-core/src/signal-chain.ts`, `assets.ts`, and `file-policy.ts` (which already support `.m4a`, `.mp3`, `.wav`, `.ogg`, images, and PDFs up to `SIGNAL_FILE_MAX_BYTES = 25 MB`):

- `GET /api/phone/notebox?status=&domain=&project=&limit=`
  - Returns Notebox `SignalRecord` summaries (id, body, type, status, priority, domainSlug, projectId, createdAt, attachment metadata including audio duration/mime and transcription status) plus available unlocked areas and open projects for triage pickers.
- `POST /api/phone/notebox`
  - Idempotent by `clientId`. Creates a text or link Notebox capture routed through `vault-service.ts`.
- `POST /api/phone/notebox/upload`
  - Dedicated streaming upload route with a `25 MB` ceiling (independent of the `64 KB` JSON `MAX_BODY_BYTES`).
  - Validates extension and magic bytes via `file-policy.ts` and `assets.ts` before storing under the Library/signal asset store.
  - Accepts `clientId`, optional `body` (e.g. on-device draft transcript or caption), `domainSlug`, `filename`, `mime`, and `transcribe: boolean`.
  - **Transcription flow (desktop API-only first):** Saves the Notebox signal immediately with the raw audio attached (`transcriptionStatus: "pending"` when requested). A background desktop worker calls the operator's configured OpenAI-compatible `/audio/transcriptions` endpoint and appends/fills the signal text (`transcriptionStatus: "done"` or `"failed"`) while **never deleting or replacing the raw audio asset**. If the phone later supplies an on-device transcript, it is stored immediately and can optionally be refined by desktop.
- `PATCH /api/phone/notebox/:id`
  - Updates triage fields (`domainSlug`, `projectId`, `priority`, `status`, `body`) through `vault-service.ts`.
- `POST /api/phone/notebox/:id/promote`
  - Mode `"task"`: creates an Act board task (`today` | `this-week` | `backlog`) linked to the signal's area/project (mirroring `taskFromSignal` in `apps/desktop/src/lib/signal-chain.ts`) and updates signal status to `"acting"`.
  - Mode `"companion"`: starts a companion chat pre-loaded with the Notebox item and optional operator instruction (`action` | `knowledge` | `information`); any companion write to a locked document or Library note routes through Decisions.

### 4.3 Today & this week board

Mirrors `apps/desktop/src/pages/home-pins/TodayWeekCard.tsx` and `TodayPracticesCard.tsx`:

- `GET /api/phone/today`
  - Returns `{ readAt, recurringDue, todayTasks, thisWeekTasks, practices, areas, projects }`.
- `POST /api/phone/tasks`
  - Idempotent by `clientId`. Adds a task to `today` or `this-week` (optional `domainSlug`, `projectId`) through `vault-service.ts`.
- `POST /api/phone/tasks/:id/complete`
  - Moves the task to `done` (`mapApply moveTask`) or completes a due recurring item through `vault-service.ts`.
- `POST /api/phone/tasks/:id/handover`
  - Builds the exact task + project brief used by `TodayWeekCard` (`summary`, `stateNote`, `nextAction`), creates a named companion chat session, and optionally starts the first turn (or returns the pre-filled brief for the operator to edit/send in the mobile Chat tab).
- `POST /api/phone/practices/:id/toggle`
  - Ticks/unticks a daily practice for the local day via `vault-service.ts`.

### 4.4 Preserved v1 endpoints

- `GET /api/phone/state`, `GET /api/phone/studio`, `POST /api/phone/drafts`, `POST /api/phone/drafts/:clientId/withdraw`, and `POST /api/phone/decisions/:id/resolve` remain intact and backward-compatible.

---

## 5. Mobile App Information Architecture (Expo)

Four bottom tabs + one persistent voice/quick-capture action:

1. **Today (Home):**
   - Header: vault name, studio reachability badge, cache timestamp (`readAt`), pending Decisions badge.
   - **Today & this week** card: overdue/today recurring rows, Today lane, This week lane, inline `+ Add` (Today / This week), per-row **Mark done** and **Send to agent**.
   - Compact **Today's practices** strip and optional pinned Finance metric chip.
2. **Notebox:**
   - Primary **Record voice** button (works with screen locked, shows timer/waveform, saves immediately to local file queue when offline).
   - Quick text/link/photo capture bar + OS Share Sheet target.
   - Triage feed with status/area filters; tap any item to assign Area, Project, Priority, Status, **Make task**, or **Process with companion**; inline audio playback + transcript view.
3. **Chats:**
   - Open studio chats list (sorted by recent activity, showing pending Decisions badge).
   - Conversation view with live streaming, queued offline messages, and inline Decision approve/reject cards (enforcing the 4,000-char read-before-approve gate).
4. **Studio (More):**
   - Pending Decisions inbox, open Goals & Projects overview, Transaction Draft Queue (with Withdraw), Connection/Pairing settings, Biometric lock toggle, Unpair.

### Offline storage & sync engine (Expo)

- **`expo-sqlite` tables:** `cache_snapshots` (`today`, `notebox`, `studio`, `chats`, `state`, each with `readAt`), `chat_messages_cache`, `mutation_outbox` (`clientId`, `kind`, `payloadJson`, `status`, `retryCount`, `lastError`, `createdAt`).
- **Audio & file queue:** Raw recordings written directly to `FileSystem.documentDirectory/outbox-media/<clientId>.m4a` before queuing a `notebox_upload` row in SQLite. Never held only in RAM.
- **Sync loop:** Runs on app foreground, network state restoration (`@react-native-community/netinfo`), pull-to-refresh, and active interval while foregrounded. Drains `mutation_outbox` FIFO; deletes local audio file only after the studio confirms `201/200` (or `409 already_exists`).

---

## 6. Phased Implementation & Verification Plan

### Phase 1 — Studio door v2 (in `life-quest`)
- Update `packages/vault-core/src/phone.ts`, `phone-studio.ts`, `phone-queue.ts` with v2 wire types and helpers.
- Upgrade `apps/desktop/electron/phone-door.ts`, `phone-service.ts`, `phone-chat.ts` (Bearer auth, `vault-service.ts` queue serialization, multi-chat + session journal + SSE, Notebox + 25 MB upload + desktop transcription hook, Today & this week routes).
- Update `docs/wiki/38-phone-client.md` and `VISION.md` (lines 79–83) alongside the shipped code.
- **Proof:** `npm run typecheck`, `npm run docs:check`, and `/root/.local/bin/lifequest-e2e <worktree> tests/phone-engine-e2e.test.ts tests/phone-ui-e2e.test.ts` covering:
  - Native Bearer auth + dual vault/machine revocation + PWA cookie CSRF preservation
  - Multi-chat listing, SSE streaming, and `.lifequest/sessions/<id>.jsonl` persistence
  - Notebox text create, 25 MB audio upload (and active-content refusal), triage PATCH, promote-to-task, and companion processing (locked doc → Decision)
  - Today & this week read, task create, complete, and agent handover
  - Existing v1 PWA regression scenarios green with `.json` + `.png` artifacts.

### Phase 2 — Native Expo app (in independent `karmsheel/lifequest-mobile-app` repo)
- Initialize Expo (TypeScript) project with `expo-secure-store`, `expo-sqlite`, `expo-av` / `expo-audio`, `expo-local-authentication`, and share intent support.
- Build pairing (QR + manual code + HTTPS host), SQLite offline engine, and the four screens against a live `life-quest` phone door.
- Ship Android APK first for daily dogfooding, then iOS via TestFlight.

### Deferred / follow-up
1. **Desktop tray keep-alive:** "Minimize to tray (keep phone door alive)" is a separate desktop task — useful multiplier, not a Phase 1 blocker.
2. **Local Whisper & on-device STT:** Additive after Phase 1 API-only desktop transcription is proven.
