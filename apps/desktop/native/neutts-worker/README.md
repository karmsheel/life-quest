# `neutts-worker`

Persistent out-of-process sidecar for **NeuTTS Mini 1** local speech
synthesis. The binary links `libneutts` from `neuphonic/neutts/runtime` and
speaks newline-delimited JSON (NDJSON) over stdin/stdout to the Electron main
process (`apps/desktop/electron/voice/neutts-worker-client.ts`).

It exists as a separate process for two reasons:

1. **License boundary.** LifeQuest is AGPL-3.0-or-later; NeuTTS Mini 1 is under
   the NeuTTS Open License v1.1. The runtime is never linked into the app and
   never loaded into the renderer (`LAWS/VOICE.md`).
2. **Zero telemetry.** The build forces `NEUTTS_TELEMETRY_DEFAULT=-1` and every
   model open sets `options.telemetry = 0`. The host also spawns the process
   with `NEUTTS_TELEMETRY=0` and `DO_NOT_TRACK=1`.

## Build

Windows x64 (static CRT, ClangCL — matches the packaged desktop build):

```powershell
cmake -S . -B build -T ClangCL -DCMAKE_BUILD_TYPE=Release `
  -DNEUTTS_TELEMETRY_DEFAULT=-1 `
  -DNEUTTS_RUNTIME_DIR=C:/src/neutts/runtime
cmake --build build --config Release
```

Linux x64 (dev / bench):

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release \
  -DNEUTTS_TELEMETRY_DEFAULT=-1 \
  -DNEUTTS_RUNTIME_DIR=/src/neutts/runtime
cmake --build build --config Release
```

Copy the resulting binary into `apps/desktop/resources/neutts/` as
`neutts-worker.exe` (Windows) or `neutts-worker` (Linux) beside the license
files already there. `electron-builder.yml` ships that directory as
`extraResources` at `resources/neutts/`, and the app resolves the worker from
`process.resourcesPath/neutts/`.

`-DNEUTTS_TELEMETRY_DEFAULT=-1` is forced ON in `CMakeLists.txt`: passing `OFF`
or `0` does not change it, and the translation unit defines the macro to `-1`
and fails the build if it is ever non-negative.

## Protocol

One JSON object per line. Every command carries a number `id`; replies echo it.

| Command | Request fields | Reply |
|---|---|---|
| `init` | `backbone`, `decoder`, `dataDir`, `threads` | `{"id":1,"ok":true,"sampleRate":24000}` |
| `speak` | `text`, `voicePath`, `voiceText`, `voiceLang`, `lang`, `seed` | zero or more `audio` frames, optional `words`, then `done` |
| `cancel` | — | no reply; aborts the active `speak` immediately (stream callback returns `0`) |
| `clone` | `encoder`, `wavPath`, `outMtvPath`, `transcript`, `voiceLang` | `{"id":4,"ok":true,"warnings":[...]}` |
| `ping` | — | `{"id":5,"ok":true}` |
| `quit` | — | `{"id":6,"ok":true}`, closes the model and exits 0 |

Audio frames carry little-endian mono float32 PCM as base64 at 24 kHz:

```json
{"id":2,"type":"audio","pcmBase64":"AAAA...","samples":4800,"sampleRate":24000,"chunkIndex":0}
```

`sentences` is set to `1` on every synthesis (`neutts_stream_options.sentences`),
so long replies stream sentence by sentence well inside NeuTTS's 2,000
character / 30 second limit. The stdin reader runs on a dedicated thread, so a
`cancel` line is seen by the audio callback while the main thread is blocked in
`neutts_synthesize_stream_ex`.

## Runtime API assumed

The worker includes `<neutts.h>` from `libneutts`. The symbols and fields used
are:

- `neutts_model_open(const neutts_open_options*, char* error, size_t error_len)`
  with `backbone_path`, `decoder_path`, `data_dir`, `threads`,
  `telemetry`, `neural_engine` (`NEUTTS_NEURAL_ENGINE_BACKGROUND`)
- `neutts_model_close(neutts_model*)`
- `neutts_synthesize_stream_ex(model, text, voice_path, voice_text, voice_lang,
  lang, callbacks, stream_options, error, error_len)` with
  `stream_options.sentences`, `callbacks.on_audio` (return non-zero to continue,
  `0` to abort), and `callbacks.on_word`
- `neutts_voice_create_ex(encoder, wav_path, out_mtv_path, transcript,
  voice_lang, warnings, error, error_len)`

## Testing without the native build

The E2E suite does not compile this binary. `e2e/fixtures/neutts-worker-twin.mjs`
implements the same NDJSON protocol in Node so the main-process client,
telemetry environment, streaming chunks, cancel path, clone metadata, and
shutdown are exercised deterministically on the bench.
