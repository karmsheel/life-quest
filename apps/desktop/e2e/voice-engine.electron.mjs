/**
 * E2E engine rig for LifeQuest's Phase 1 local voice stack (TinyASR).
 *
 * Drives the real `TinyAsrWasmEngine`, bundled `tinyasr-worker.js`,
 * `VoiceModelManager`, `VoiceService`, `wav-decode.ts`, and `phone-transcription.ts`
 * inside Electron main against a loopback HTTP model twin — zero live network.
 *
 * Writes `apps/desktop/e2e/artifacts/voice-engine.json`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "electron";
import { build } from "esbuild";

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(here, "..");
const repoRoot = path.resolve(desktopRoot, "..", "..");
const artifactsDir = path.join(here, "artifacts");
const userDataDir = path.join(artifactsDir, "userdata", "voice-engine");
fs.rmSync(userDataDir, { recursive: true, force: true });
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath("userData", userDataDir);

const BUNDLE = path.join(artifactsDir, ".voice-engine.bundle.mjs");
const WORKER_BUNDLE = path.join(artifactsDir, ".voice-engine.worker.mjs");
const REPORT = path.join(artifactsDir, "voice-engine.json");
const WASM_DIR = path.join(desktopRoot, "resources", "tinyasr");

function makePcmWav({ sampleRate = 16000, channels = 1, durationSec = 0.5, freqHz = 440 }) {
  const numFrames = Math.round(sampleRate * durationSec);
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, 4, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, 4, "ascii");
  buf.write("fmt ", 12, 4, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, 4, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numFrames; i += 1) {
    const sample = Math.round(
      Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 16000,
    );
    for (let ch = 0; ch < channels; ch += 1) {
      buf.writeInt16LE(sample, 44 + (i * channels + ch) * 2);
    }
  }
  return new Uint8Array(buf);
}

async function loadModules() {
  await build({
    stdin: {
      contents: [
        `export * from ${JSON.stringify(path.join(repoRoot, "packages/vault-core/src/index.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/tinyasr-catalog.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/tinyasr-wasm.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/voice-model-manager.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/voice-service.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/voice-settings.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/wav-decode.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/phone-transcription.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/e2e-overrides.ts"))};`,
      ].join("\n"),
      resolveDir: repoRoot,
      sourcefile: "voice-engine.entry.ts",
      loader: "ts",
    },
    outfile: BUNDLE,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["electron"],
    define: { __LIFEQUEST_E2E_SEAM__: "true" },
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    logLevel: "silent",
  });

  await build({
    entryPoints: [path.join(desktopRoot, "electron/voice/tinyasr-worker.ts")],
    outfile: WORKER_BUNDLE,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["electron"],
    define: { __LIFEQUEST_E2E_SEAM__: "true" },
    logLevel: "silent",
  });

  return import(pathToFileURL(BUNDLE).href);
}

function startModelTwin() {
  const vadRaw = Buffer.from("FAKE-SILERO-VAD-ONNX-PAYLOAD-FOR-DOWNLOAD-TWIN");
  const paraRaw = Buffer.from("FAKE-TINYPAR-PAYLOAD-FOR-DOWNLOAD-TWIN");
  const packRaw = Buffer.from("FAKE-TINYASR-TZF-PAYLOAD-FOR-DOWNLOAD-TWIN-" + "x".repeat(4096));

  const files = new Map([
    ["/models/silero_vad.onnx.gz", gzipSync(vadRaw)],
    ["/models/tinypar.tpar.gz", gzipSync(paraRaw)],
    ["/models/en-ru-uk.tzf.gz", gzipSync(packRaw)],
  ]);
  const hits = [];

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "").split("?")[0];
      hits.push(urlPath);
      const body = files.get(urlPath);
      if (!body) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", "application/gzip");
      res.setHeader("content-length", String(body.byteLength));
      res.end(body);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/models`,
        hits,
        expectedSha256: {
          vad: crypto.createHash("sha256").update(vadRaw).digest("hex"),
          pack: crypto.createHash("sha256").update(packRaw).digest("hex"),
        },
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

const scenarios = [];
const failures = [];

function record(name, pass, detail = null) {
  scenarios.push({ name, pass: Boolean(pass), detail });
  if (!pass) failures.push(`${name}: ${detail ?? "failed"}`);
}

app.whenReady().then(async () => {
  let twin = null;
  let service = null;
  try {
    const mod = await loadModules();
    twin = await startModelTwin();

    // 1. Real TinyASR WASM instantiates and reports API version >= 10.
    const wasmEngine = mod.TinyAsrWasmEngine.instantiateFromDir(WASM_DIR);
    const version = wasmEngine.getVersion();
    const variant = wasmEngine.getVariant();
    wasmEngine.dispose();
    record(
      "real tinyasr wasm instantiates and reports version",
      version >= 10 && (variant === "relaxed" || variant === "baseline"),
      `version=${version}, variant=${variant}`,
    );

    // 2. WAV decoder decodes 48 kHz stereo -> 16 kHz mono Float32 PCM and refuses non-WAV.
    const wav48 = makePcmWav({ sampleRate: 48000, channels: 2, durationSec: 0.5 });
    const decoded = mod.decodeWavToPcm16k(wav48);
    let nonWavRejected = false;
    try {
      mod.decodeWavToPcm16k(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    } catch {
      nonWavRejected = true;
    }
    record(
      "wav decoder resamples stereo 48k to 16k mono and refuses corrupt input",
      decoded.sourceSampleRate === 48000 &&
        decoded.sourceChannels === 2 &&
        Math.abs(decoded.pcm16k.length - 8000) <= 2 &&
        nonWavRejected,
      `samples=${decoded.pcm16k.length}, rejected=${nonWavRejected}`,
    );

    // 3. Loopback twin downloads, gunzips, SHA-256 hashes, and installs atomically into userData.
    mod.setVoiceE2eOverride({ modelBaseUrl: twin.baseUrl, wasmDir: WASM_DIR });
    const progressEvents = [];
    service = new mod.VoiceService({
      userDataDir,
      wasmDir: WASM_DIR,
      workerScriptPath: WORKER_BUNDLE,
      onEvent: (ev) => {
        if (ev.type === "download") progressEvents.push(ev.progress);
      },
    });

    const beforeState = await service.getState();
    const downloadRes = await service.downloadPack("en-ru-uk");
    const manifestPath = path.join(userDataDir, "voice-models", "tinyasr", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const packEntry = downloadRes.ok
      ? downloadRes.value.packs.find((p) => p.id === "en-ru-uk")
      : null;

    record(
      "model manager downloads from twin, gunzips, and records verified sha256",
      beforeState.runtimeAvailable === true &&
        downloadRes.ok === true &&
        packEntry?.installed === true &&
        manifest.files["silero_vad.onnx"]?.sha256 === twin.expectedSha256.vad &&
        manifest.files["en-ru-uk.tzf"]?.sha256 === twin.expectedSha256.pack &&
        progressEvents.some((p) => p.phase === "done"),
      `hits=${twin.hits.join(",")}, installed=${packEntry?.installed}, events=${progressEvents.length}`,
    );

    // 4. Real worker thread runs TinyASR WASM and cleanly refuses invalid/corrupt model weights without crashing.
    const corruptAttempt = await service.transcribeWavBytes(
      makePcmWav({ sampleRate: 16000, channels: 1, durationSec: 0.25 }),
    );
    const afterCorruptState = await service.getState();
    record(
      "worker thread refuses invalid model bytes cleanly without crashing",
      corruptAttempt.ok === false &&
        typeof corruptAttempt.error === "string" &&
        corruptAttempt.error.length > 0 &&
        afterCorruptState.runtimeAvailable === true,
      `error=${corruptAttempt.ok ? "unexpected ok" : corruptAttempt.error}`,
    );

    // 5. Settings persist in userData/voice-settings.json (never in vault).
    const updated = await service.updateSettings({
      sttLanguage: "ru",
      phoneTranscriptionMode: "local",
    });
    const freshService = new mod.VoiceService({
      userDataDir,
      wasmDir: WASM_DIR,
      workerScriptPath: WORKER_BUNDLE,
    });
    const reloaded = await freshService.getState();
    await freshService.shutdown();
    record(
      "voice settings persist in userData across restarts",
      updated.ok === true &&
        reloaded.settings.sttLanguage === "ru" &&
        reloaded.settings.phoneTranscriptionMode === "local",
      `lang=${reloaded.settings.sttLanguage}, phoneMode=${reloaded.settings.phoneTranscriptionMode}`,
    );

    // 6. Removing a pack cleans disk + manifest cleanly.
    const removed = await service.removePack("en-ru-uk");
    const removedPack = removed.ok
      ? removed.value.packs.find((p) => p.id === "en-ru-uk")
      : null;
    const tzfStillExists = fs.existsSync(
      path.join(userDataDir, "voice-models", "tinyasr", "en-ru-uk.tzf"),
    );
    record(
      "removePack deletes model bytes and marks pack uninstalled",
      removed.ok === true && removedPack?.installed === false && !tzfStillExists,
      `installed=${removedPack?.installed}, exists=${tzfStillExists}`,
    );

    // 7. Phone Notebox transcription appends transcript while preserving raw audio attachment.
    const vaultRoot = path.join(userDataDir, "vault-voice-check");
    fs.mkdirSync(vaultRoot, { recursive: true });
    const createdVault = await mod.createVault(vaultRoot, "Voice Rig Vault");
    if (!createdVault.ok) throw new Error(createdVault.error);

    const wavBytes = makePcmWav({ sampleRate: 16000, channels: 1, durationSec: 0.4 });
    const createdSignal = await mod.createSignal(vaultRoot, {
      body: "Morning walk note",
      type: "thought",
      domainSlug: null,
      projectId: null,
      capturedFrom: "Phone (Rig)",
      attachment: {
        kind: "file",
        bytes: wavBytes,
        name: "walk.wav",
        mime: "audio/wav",
      },
    });
    if (!createdSignal.ok) throw new Error(createdSignal.error);

    await mod.schedulePhoneAudioTranscription({
      root: vaultRoot,
      signalId: createdSignal.value.id,
      existingBody: createdSignal.value.body,
      bytes: wavBytes,
      filename: "walk.wav",
      mime: "audio/wav",
      transcribe: async () => ({
        ok: true,
        value: { text: "Buy cedar planks for the deck." },
      }),
      updateSignalBody: (signalId, nextBody) =>
        mod.updateSignal(vaultRoot, signalId, { body: nextBody }),
    });

    const listed = await mod.listSignals(vaultRoot);
    const updatedSignal = listed.ok
      ? listed.value.records.find((r) => r.id === createdSignal.value.id)
      : null;
    const voiceFilesInVault = fs.existsSync(path.join(vaultRoot, "voice-models"));
    record(
      "phone audio transcription preserves raw audio and keeps voice models out of vault",
      updatedSignal !== null &&
        updatedSignal.body.includes("Morning walk note") &&
        updatedSignal.body.includes("Buy cedar planks for the deck.") &&
        updatedSignal.attachment?.kind === "file" &&
        !voiceFilesInVault,
      `body=${JSON.stringify(updatedSignal?.body)}, hasAttachment=${Boolean(updatedSignal?.attachment)}`,
    );

    await service.shutdown();
    mod.resetAllE2eOverrides();
  } catch (error) {
    failures.push(error instanceof Error ? error.stack || error.message : String(error));
  } finally {
    if (service) await service.shutdown().catch(() => undefined);
    if (twin) await twin.close().catch(() => undefined);
  }

  const report = {
    pass: failures.length === 0,
    failures,
    scenarios,
  };
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  app.exit(report.pass ? 0 : 1);
});
