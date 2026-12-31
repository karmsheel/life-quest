# Design: Local Voice Stack (TinyASR + NeuTTS Mini 1)

**Date:** 2026-12-31
**Status:** Phase 1 in progress (TinyASR local STT); Phase 2 specified (NeuTTS Mini 1 local TTS)
**Product:** LifeQuest — local-first life-management studio
**Answers:** *How does LifeQuest run fast, local, CPU-only speech-to-text and text-to-speech on Windows desktop without bloating the installer, loosening the renderer sandbox, leaking vault content, or breaking license boundaries?*

---

## 0. Summary

Two local CPU-first speech models replace cloud voice APIs inside the desktop studio:

1. **Phase 1 — TinyASR (STT):** Telegram's Apache-2.0 quantized INT4 Zipformer engine (`dkaraush/tinyasr`, weights on `TelegramMessenger/TinyASR`). Ships the prebuilt 881 KB `tinyasr-relaxed.wasm` (with `tinyasr.wasm` fallback) inside `extraResources`, executed in a dedicated Node `worker_threads` worker in Electron main. Delivers ~65× realtime transcription on CPU with built-in Silero VAD, punctuation/capitalization, end-of-turn detection, and vault context biasing. Immediately powers both **Phone Door voice-note transcription** (replacing the OpenAI API default when installed) and **desktop live dictation** in the chat composer.
2. **Phase 2 — NeuTTS Mini 1 (TTS):** Neuphonic's ~37M-parameter `ggml` TTS engine (`neuphonic/neutts`, weights on gated `neuphonic/neutts-mini-1`). Runs as a persistent, out-of-process C++ sidecar binary (`neutts-worker.exe`, built with `-DNEUTTS_TELEMETRY_DEFAULT=-1` and static `MultiThreaded` CRT) communicating over framed stdio. Streams 24 kHz mono float32 PCM chunks (~47 ms TTFA on mobile CPUs, faster on desktop x86-64 AVX2) into Web Audio `AudioContext` for chat read-aloud, hands-free conversation mode, and optional local 5–8 s voice cloning.

---

## 1. Constraints & Invariants

These rules are codified in `LAWS/VOICE.md` and govern both phases:

- **Vault stays pure:** Model weights, WASM/native binaries, voice settings, cloned `.mtv` files, and Hugging Face tokens live in app `userData` or OS secure storage — never inside the vault folder.
- **No cold-start gate:** Both engines lazy-load on first voice use and unload after an idle timeout (default 5 minutes). Boot never waits on a speech model (`PRD.md` P11).
- **Zero telemetry:** TinyASR has no telemetry. NeuTTS Mini 1 MUST be built with `-DNEUTTS_TELEMETRY_DEFAULT=-1` and spawned with `NEUTTS_TELEMETRY=0`, `DO_NOT_TRACK=1`, and `neutts_options.telemetry = 0`.
- **Strict sandbox & CSP:** `apps/desktop/index.html` keeps `script-src 'self'; worker-src 'none'; media-src 'none';`. All model execution runs in Electron main (`worker_threads` or child process), never in the renderer.
- **Audio-only mic permission:** Electron main grants `media` permission ONLY when `details.mediaTypes` requests audio alone (never camera/video) and ONLY for the primary studio `webContents` (never child windows or sandboxed page iframes).
- **Raw audio preserved:** Local transcription for Phone Door Notebox captures appends transcript text to the signal body without replacing or deleting the stored raw audio asset (`LAWS/PHONE.md`).
- **License boundary:** TinyASR is Apache 2.0 (+ MIT Silero VAD), compatible with LifeQuest's `AGPL-3.0-or-later`. NeuTTS Mini 1 uses `NeuTTS Open License v1.1` (commercial use threshold $1M annual revenue), which is not AGPL-compatible for static linking; it MUST run strictly out-of-process over stdio and distribute its `LICENSE`, `THIRD_PARTY_NOTICES.md`, and `VOICES.md` attributions.
- **Secret discipline (`LAWS/SECRETS.md`):** Users enter their own read-only Hugging Face token once in Settings → Voice for gated `neuphonic/neutts-mini-1` downloads. The token is stored in OS secure storage (`electron/secrets.ts`), endpoint-bound to `https://huggingface.co`, sent exclusively through `secretFetch`, and never returned to the renderer or written to the vault. *(A future release may optionally add a self-hosted verified mirror under NeuTTS Open License v1.1 while keeping the user-token path working.)*

---

## 2. On-Disk Layout (`userData`)

```text
%APPDATA%/LifeQuest/
  voice-settings.json                 # machine-local voice preferences (never vault)
  voice-models/
    tinyasr/
      silero_vad.onnx                 # 1.9 MiB gzipped download, required
      tinypar.tpar                    # 0.7 MiB gzipped download, optional paragraphing
      en-ru-uk.tzf                    # 33.4 MiB gzipped (default English pack)
      en-es-it-pt.tzf                 # optional additional language packs
      ...
      manifest.json                   # installed pack metadata + verified sha256
    neutts-mini-1/                    # Phase 2
      neutts-backbone-q8_0.gguf
      neutts-decoder-q8_0.gguf
      neutts-voice-encoder-q8_0.gguf  # optional (voice cloning)
      SHA256SUMS
      custom-voices/
        <id>.mtv
        <id>.json                     # label, transcript, language, createdAt
```

Static runtime files shipped with the app (in `apps/desktop/resources/` → `extraResources` in `electron-builder.yml`):

```text
resources/
  tinyasr/
    tinyasr-relaxed.wasm              # 881 KB, SIMD128 + Relaxed SIMD
    tinyasr.wasm                      # 886 KB, baseline SIMD128 fallback
    LICENSE                           # Apache 2.0
  neutts/                             # Phase 2
    neutts-worker.exe                 # persistent stdio worker, static CRT, telemetry=-1
    neutts-data/
    voices/*.mtv + voices.json
    LICENSE + THIRD_PARTY_NOTICES.md + VOICES.md
```

---

## 3. Phase 1 — TinyASR (Local STT)

### 3.1 Main-Process Runtime (`apps/desktop/electron/voice/`)

- **`voice-settings.ts`** — Persistent `userData/voice-settings.json` store (using the same transactional `json-store` lock discipline):
  - `sttEngine`: `"local"` | `"api"` (default `"local"` when a TinyASR model is installed, otherwise falls back cleanly with an honest status message)
  - `sttPackId`: string (default `"en-ru-uk"`)
  - `sttLanguage`: string (default `"en"`)
  - `phoneTranscriptionMode`: `"auto"` (local if installed, else API) | `"local"` | `"api"`
  - `idleUnloadMs`: number (default `300_000`)
  - Phase 2 reserved fields: `ttsEnabled`, `ttsVoiceId`, `ttsLanguage`, `ttsAutoSpeak`.
- **`tinyasr-catalog.ts`** — Curated catalog of official `TelegramMessenger/TinyASR` language packs (filename, display label, language codes, download size, download URL under the configured base — default `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/`, overridable in E2E via `__LIFEQUEST_E2E_SEAM__`).
- **`voice-model-manager.ts`** — Downloads `.gz` model assets with streaming progress events (`voice:downloadProgress`), decompresses with `node:zlib.gunzipSync`/stream into `.part` temp files, verifies SHA-256 (when known or recorded on download), and atomically renames into `userData/voice-models/tinyasr/`. Supports install, cancel, delete, and local-disk status inspection.
- **`wav-decode.ts`** — Pure TypeScript PCM WAV decoder (16/24/32-bit integer and 32-bit float, mono/multi-channel downmix, linear resampling to 16 kHz mono Float32Array). Zero external dependencies; handles Phone Door `.wav` uploads and E2E fixtures directly in main.
- **`tinyasr-wasm.ts` + `tinyasr-worker.ts`** — Runs `tinyasr-relaxed.wasm` (falling back to `tinyasr.wasm` if relaxed SIMD fails instantiation) in a Node `worker_threads` worker (or direct module in E2E/Node tests). Wraps the exported C ABI:
  - `tinyasr_load` (+ optional `tinyasr_set_para`)
  - `tinyasr_file_new` / `tinyasr_file_set_context` / `tinyasr_file_push` / `tinyasr_file_next` / `tinyasr_file_finish` / `tinyasr_file_free` (whole-file pass, beam=1 or 4)
  - `tinyasr_session_new` / `tinyasr_session_set_context` / `tinyasr_session_push` / `tinyasr_session_finish` / `tinyasr_session_free` (live streaming pass with partial updates, committed sentences, and VAD end-of-turn events).
- **`voice-service.ts`** — Coordinator owned by Electron main:
  - Manages the worker lifecycle (lazy start, single active live dictation session, serialized file transcriptions, 5-minute idle unload, clean `shutdown()` on app quit).
  - Bridges `transcribeAudioLocal(input)` for `phone-transcription.ts` (decodes WAV in main; for compressed audio like `.m4a`/`.webm`, requests an offscreen/renderer `OfflineAudioContext.decodeAudioData` decode when a window is open, or falls back cleanly with an actionable error).
  - Exposes `getState()`, `updateSettings()`, `downloadPack()`, `removePack()`, `startDictation()`, `pushDictationPcm()`, `stopDictation()`, `transcribeWavBytes()`.

### 3.2 Phone Door Integration (`apps/desktop/electron/phone-transcription.ts`)

`transcribeAudio` checks `voice-settings.phoneTranscriptionMode`:
- `"auto"` (default): uses local TinyASR when the configured pack + Silero VAD are installed; otherwise falls back to `transcribeAudioViaApi`.
- `"local"`: uses TinyASR exclusively (fails cleanly if no pack is installed, naming Settings → Voice).
- `"api"`: uses the existing OpenAI-compatible `/audio/transcriptions` endpoint.

Existing E2E overrides (`getPhoneTranscriptionE2eOverride()`) remain untouched so existing `phone-engine` tests stay green, while a new `voice` E2E override allows pointing model downloads at a loopback digital twin.

### 3.3 IPC Contract (`src/vite-env.d.ts`, `electron/preload.ts`, `electron/main.ts`)

Namespace `window.lifequest.voice`:
- `state(): Promise<VoiceStateView>`
- `updateSettings(patch: VoiceSettingsPatch): Promise<Result<VoiceStateView>>`
- `downloadPack(packId: string): Promise<Result<VoiceStateView>>`
- `removePack(packId: string): Promise<Result<VoiceStateView>>`
- `dictationStart(opts?: { language?: string; context?: VoiceContextBias }): Promise<Result<{ sessionId: string }>>`
- `dictationChunk(sessionId: string, pcm16k: Float32Array): Promise<Result<void>>`
- `dictationStop(sessionId: string): Promise<Result<{ text: string }>>`
- `transcribeTestWav(bytes: Uint8Array, filename?: string): Promise<Result<{ text: string; durationMs: number; rtf: number }>>`
- `onEvent(cb: (event: VoiceEvent) => void): () => void` (download progress, partial transcript, committed text, end-of-turn, state changes)

### 3.4 Desktop UI (Phase 1)

- **Settings → Voice (`apps/desktop/src/components/settings/SettingsVoice.tsx`):**
  - Added to `SETTINGS_SECTIONS` in `src/lib/settings-views.ts` (between `Phone` and `Agent`), wired in `SettingsContent.tsx`, documented in `docs/wiki/28-settings.md`.
  - **Speech to text (TinyASR)** section: status indicator, language pack list with Install / Remove buttons and download progress bar, active language selector, Phone voice-note transcription mode (`Auto (Local first)` / `Local only` / `Companion API`), and a live microphone test / WAV test control.
  - **Text to speech (NeuTTS Mini 1)** section (Phase 2 preview / scaffolding): clearly labeled as Phase 2 with the Hugging Face token & voice selection slots ready when Phase 2 lands.
- **Chat Composer Dictation (`apps/desktop/src/components/hermes/ChatPanel.tsx` + `src/lib/voice-capture.ts`):**
  - Quiet microphone toggle button in the composer action cluster (`data-testid="chat-dictate-btn"`).
  - Captures microphone audio via `navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })`, downsamples to 16 kHz mono Float32 via Web Audio `AudioContext`, and streams chunks over `voice.dictationChunk`.
  - Passes active vault area name + active project/goal titles as `context` into `tinyasr_session_set_context` for better domain-term accuracy.
  - Streams live partial text into the composer draft (clearly separated from committed text) and finalizes on stop; clicking the mic when no TinyASR model is installed opens a clear inline prompt linking to Settings → Voice.

---

## 4. Phase 2 — NeuTTS Mini 1 (Local TTS)

### 4.1 Native Out-of-Process Sidecar (`native/neutts-worker/`)

- Small C++17 binary linking `libneutts` (`neuphonic/neutts/runtime`) built via CMake:
  - Windows x64: `cmake -S . -B build -T ClangCL -DCMAKE_BUILD_TYPE=Release -DNEUTTS_TELEMETRY_DEFAULT=-1`
  - Linux x64 (dev/bench): `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DNEUTTS_TELEMETRY_DEFAULT=-1`
  - Static CRT (`MultiThreaded`) on Windows so zero redistributables are required.
- Framed stdio protocol:
  - `stdin`: newline-delimited JSON (`init`, `speak`, `cancel`, `clone`, `ping`, `quit`).
  - `stdout`: JSON control frames (`ready`, `words`, `done`, `error`) + binary-framed 24 kHz mono float32 PCM audio chunks.
- Always spawned with `NEUTTS_TELEMETRY=0`, `DO_NOT_TRACK=1`, `neutts_options.telemetry = 0`.
- Runs strictly out-of-process to maintain a clean license boundary with `AGPL-3.0-or-later` and comply with `electronFuses.runAsNode: false`.

### 4.2 Gated Hugging Face Download

- In Settings → Voice → Text to speech, the operator accepts NeuTTS Mini 1's terms on `https://huggingface.co/neuphonic/neutts-mini-1` and pastes a read-only Hugging Face token once.
- Stored in OS secure storage (`electron/secrets.ts`) under a dedicated slot bound to `https://huggingface.co`. Never written to the vault, never returned to the renderer.
- `voice-model-manager.ts` fetches `SHA256SUMS`, `neutts-backbone-q8_0.gguf`, and `neutts-decoder-q8_0.gguf` (~80 MB total; optional `neutts-voice-encoder-q8_0.gguf` 50 MB for cloning) via `secretFetch`, verifying every file's SHA-256 against `SHA256SUMS`.

### 4.3 Streaming Playback & Chat Integration

- `electron/voice/speech-text.ts`: strips markdown syntax, replaces/skips fenced code blocks, collapses URLs, and chunks text into sentence batches under NeuTTS's 30 s / 2,000-char limit (`neutts_stream_options.sentences = 1`).
- `src/lib/voice-playback.ts`: Web Audio `AudioContext({ sampleRate: 24000 })` gapless chunk scheduler using `AudioBufferSourceNode` (compatible with `media-src 'none'`).
- Chat turns gain a quiet **Read aloud / Stop** action; optional **Voice Conversation mode** connects TinyASR end-of-turn → Companion stream → sentence-streamed NeuTTS playback with instant barge-in cancel.
- Settings → Voice gains voice picker (20 stock `.mtv` voices), Hugging Face token management, and optional local 5–8 s voice cloning (`neutts_voice_create_ex` with quality warnings surfaced verbatim).

---

## 5. Testing & Proof Strategy

Following `AGENTS.md` and `RULES.md`:

- **No live network in E2E:** A loopback model-download twin (`e2e/twins/voice-models.mjs`) serves compressed test artifacts; `e2e-overrides.ts` routes TinyASR model downloads to the twin behind `__LIFEQUEST_E2E_SEAM__`.
- **Phase 1 E2E rigs:**
  1. `e2e/voice-engine.electron.mjs` + `tests/voice-engine-e2e.test.ts` — Instantiates the real `tinyasr-relaxed.wasm` runtime, downloads pack + VAD from the loopback twin, verifies SHA-256 and atomic install, decodes a WAV fixture, exercises both `tinyasr_file_*` and `tinyasr_session_*` paths, verifies Phone Door local transcription (raw audio preserved + transcript appended), and verifies idle unload + clean shutdown.
  2. `e2e/voice-ui.electron.mjs` + `tests/voice-ui-e2e.test.ts` — Renders Settings → Voice (install/select/remove states) and the ChatPanel dictation control (idle, listening with live partial transcript, committed text, missing-model prompt), saving proof screenshots under `e2e/artifacts/`.
- **Phase 2 E2E rigs (when implemented):** Loopback Hugging Face twin verifying `secretFetch` token binding + SHA-256 check, persistent `neutts-worker` streaming PCM + cancel latency proof, and read-aloud UI screenshot.
