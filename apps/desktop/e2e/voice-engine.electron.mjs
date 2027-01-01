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
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/neutts-catalog.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/speech-text.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/neutts-model-manager.ts"))};`,
        `export * from ${JSON.stringify(path.join(desktopRoot, "electron/voice/neutts-worker-client.ts"))};`,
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

function startNeuTtsTwin({ expectedToken, tamperBackbone = false }) {
  const revision = "0d00c58515ae2063ef41a9781a64005a0bab6ed0";
  const prefix = `/neuphonic/neutts-mini-1/resolve/${revision}/`;
  const makeModel = (label, size) => {
    const buf = Buffer.alloc(size);
    Buffer.from(label, "utf8").copy(buf, 0);
    for (let i = label.length; i < size; i += 1) buf[i] = (i * 31 + label.length) & 0xff;
    return buf;
  };
  const originals = new Map([
    ["neutts-backbone-q8_0.gguf", makeModel("NEUTTS-BACKBONE-RIG", 8192)],
    ["neutts-decoder-q8_0.gguf", makeModel("NEUTTS-DECODER-RIG", 4096)],
    ["neutts-voice-encoder-q8_0.gguf", makeModel("NEUTTS-ENCODER-RIG", 6144)],
  ]);
  const sumsText = [...originals.entries()]
    .map(
      ([file, bytes]) =>
        `${crypto.createHash("sha256").update(bytes).digest("hex")}  ${file}`,
    )
    .join("\n") + "\n";
  const served = new Map(originals);
  served.set("SHA256SUMS", Buffer.from(sumsText, "utf8"));
  if (tamperBackbone) {
    const tampered = Buffer.from(originals.get("neutts-backbone-q8_0.gguf"));
    tampered[64] ^= 0xff;
    served.set("neutts-backbone-q8_0.gguf", tampered);
  }
  const hits = [];
  const authHeaders = [];

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "").split("?")[0];
      if (urlPath.startsWith("/voices/") && urlPath.endsWith(".mtv")) {
        hits.push(urlPath);
        const body = Buffer.from(`FAKE-MTV:${urlPath.slice("/voices/".length)}`);
        res.statusCode = 200;
        res.setHeader("content-length", String(body.byteLength));
        res.end(body);
        return;
      }
      if (!urlPath.startsWith(prefix)) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      hits.push(urlPath);
      const auth = req.headers.authorization ?? null;
      authHeaders.push(auth);
      if (expectedToken && auth !== `Bearer ${expectedToken}`) {
        res.statusCode = 401;
        res.end("unauthorized");
        return;
      }
      const file = urlPath.slice(prefix.length);
      const body = served.get(file);
      if (!body) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-length", String(body.byteLength));
      res.end(body);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}${prefix.slice(0, -1)}`,
        voicesBaseUrl: `http://127.0.0.1:${addr.port}/voices`,
        hits,
        authHeaders,
        expected: originals,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function waitFor(predicate, timeoutMs = 5000, intervalMs = 20) {
  const started = Date.now();
  for (;;) {
    if (predicate()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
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

    // 2. WAV decoder decodes 48 kHz stereo -> 16 kHz mono Float32 PCM and refuses non-WAV,
    // an implausible declared sample rate, and an over-long recording.
    const wav48 = makePcmWav({ sampleRate: 48000, channels: 2, durationSec: 0.5 });
    const decoded = mod.decodeWavToPcm16k(wav48);
    let nonWavRejected = false;
    try {
      mod.decodeWavToPcm16k(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    } catch {
      nonWavRejected = true;
    }
    let absurdRateRejected = false;
    try {
      // 800 frames claiming 1 Hz: used to decode into a 51 MB Float32Array.
      mod.decodeWavToPcm16k(makePcmWav({ sampleRate: 1, channels: 1, durationSec: 800 }));
    } catch {
      absurdRateRejected = true;
    }
    let overlongRejected = false;
    try {
      mod.decodeWavToPcm16k(makePcmWav({ sampleRate: 8000, channels: 1, durationSec: 601 }));
    } catch {
      overlongRejected = true;
    }
    record(
      "wav decoder resamples stereo 48k to 16k mono and refuses corrupt input",
      decoded.sourceSampleRate === 48000 &&
        decoded.sourceChannels === 2 &&
        Math.abs(decoded.pcm16k.length - 8000) <= 2 &&
        nonWavRejected &&
        absurdRateRejected &&
        overlongRejected,
      `samples=${decoded.pcm16k.length}, rejected=${nonWavRejected}, absurdRate=${absurdRateRejected}, overlong=${overlongRejected}`,
    );

    // 3. Loopback twin downloads, gunzips, SHA-256 hashes, and installs atomically into userData.
    mod.setVoiceE2eOverride({ modelBaseUrl: twin.baseUrl, wasmDir: WASM_DIR });
    const progressEvents = [];
    const voiceEvents = [];
    let storedHfToken = null;
    const secretStore = {
      hasHfToken: async () => Boolean(storedHfToken),
      setHfToken: async (token) => {
        const trimmed = String(token ?? "").trim();
        if (!trimmed) return { ok: false, error: "Hugging Face token must not be empty" };
        storedHfToken = trimmed;
        return { ok: true, value: true };
      },
      clearHfToken: async () => {
        storedHfToken = null;
        return { ok: true, value: true };
      },
      getHfToken: async () => storedHfToken,
    };
    service = new mod.VoiceService({
      userDataDir,
      wasmDir: WASM_DIR,
      workerScriptPath: WORKER_BUNDLE,
      secrets: secretStore,
      onEvent: (ev) => {
        voiceEvents.push(ev);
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

    // 7. Phase 2: speech-text strips markdown/code/URLs and chunks long prose.
    const markdownInput = [
      "## Weekly plan",
      "",
      "Read **this** [guide](https://example.com/guide) and ignore https://bare.example/noise.",
      "![diagram](chart.png) Use `tinyasr` with _care_ and a snake_case_name.",
      "",
      "```ts",
      "const secret = 'never spoken';",
      "```",
      "",
      "> Quote without markers.",
    ].join("\n");
    const shortChunks = mod.prepareSpeechChunks(markdownInput, 60);
    const joinedShort = shortChunks.join(" ");
    const longSentence = "Sentence number one explains the local voice stack clearly and calmly. ";
    const longProse = Array.from({ length: 90 }, (_, i) =>
      longSentence.replace("one", String(i)),
    ).join("");
    const longChunks = mod.prepareSpeechChunks(longProse, 1500);
    record(
      "speech text strips markdown, code blocks, and URLs and chunks long prose under 1500 chars",
      joinedShort.includes("Read this guide") &&
        joinedShort.includes("tinyasr") &&
        joinedShort.includes("care") &&
        !joinedShort.includes("never spoken") &&
        !joinedShort.includes("http") &&
        !joinedShort.includes("#") &&
        !joinedShort.includes("**") &&
        !joinedShort.includes("diagram") &&
        !joinedShort.includes("chart.png") &&
        shortChunks.every((chunk) => chunk.length > 0 && chunk.length <= 60) &&
        longChunks.length > 1 &&
        longChunks.every((chunk) => chunk.length > 0 && chunk.length <= 1500) &&
        longChunks.join(" ").includes("Sentence number 0") &&
        longChunks.join(" ").includes("Sentence number 89"),
      `short=${JSON.stringify(shortChunks)}, longChunks=${longChunks.length}, maxLong=${Math.max(...longChunks.map((c) => c.length))}`,
    );

    // 8. Phase 2: loopback Hugging Face twin — bearer token binding, SHA-256,
    //    tamper rejection, and verified install into userData (never the vault).
    const hfToken = "hf_engine_rig_token_0123456789";
    const saveTokenRes = await service.ttsSetHfToken(hfToken);
    const tokenState = await service.getState();
    const tokenOnlyInMain = !JSON.stringify(tokenState).includes(hfToken);
    const clearTokenRes = await service.ttsClearHfToken();
    const afterClear = await service.getState();
    const setTokenAgain = await service.ttsSetHfToken(hfToken);

    const tamperedTwin = await startNeuTtsTwin({
      expectedToken: hfToken,
      tamperBackbone: true,
    });
    const goodTwin = await startNeuTtsTwin({ expectedToken: hfToken });
    const neuttsDir = path.join(userDataDir, "voice-models", "neutts-mini-1");
    const backboneDest = path.join(neuttsDir, "neutts-backbone-q8_0.gguf");
    const vaultCheckDir = path.join(userDataDir, "vault-neutts-check");
    fs.mkdirSync(vaultCheckDir, { recursive: true });

    mod.setVoiceE2eOverride({
      modelBaseUrl: twin.baseUrl,
      wasmDir: WASM_DIR,
      ttsModelBaseUrl: tamperedTwin.baseUrl,
    });
    const tamperedRes = await service.ttsDownloadModels();
    const tamperedLeftFile = fs.existsSync(backboneDest);

    mod.setVoiceE2eOverride({
      modelBaseUrl: twin.baseUrl,
      wasmDir: WASM_DIR,
      ttsModelBaseUrl: goodTwin.baseUrl,
    });
    const installRes = await service.ttsDownloadModels({ includeCloning: true });
    const installedState = await service.getState();
    const bbSha = crypto
      .createHash("sha256")
      .update(fs.readFileSync(backboneDest))
      .digest("hex");
    const expectedBbSha = crypto
      .createHash("sha256")
      .update(goodTwin.expected.get("neutts-backbone-q8_0.gguf"))
      .digest("hex");
    const decoderSha = crypto
      .createHash("sha256")
      .update(fs.readFileSync(path.join(neuttsDir, "neutts-decoder-q8_0.gguf")))
      .digest("hex");
    const expectedDecoderSha = crypto
      .createHash("sha256")
      .update(goodTwin.expected.get("neutts-decoder-q8_0.gguf"))
      .digest("hex");
    const encoderExists = fs.existsSync(path.join(neuttsDir, "neutts-voice-encoder-q8_0.gguf"));
    const allBearer = goodTwin.authHeaders.length > 0 &&
      goodTwin.authHeaders.every((value) => value === `Bearer ${hfToken}`);
    const installedVoices = installedState.tts.stockVoices.filter((v) => v.installed).length;
    record(
      "loopback hugging face twin enforces bearer token, verifies sha256, rejects tampering, and installs neutts models",
      saveTokenRes.ok === true &&
        tokenState.tts.hasHfToken === true &&
        tokenOnlyInMain &&
        clearTokenRes.ok === true &&
        afterClear.tts.hasHfToken === false &&
        setTokenAgain.ok === true &&
        tamperedRes.ok === false &&
        /SHA-256 mismatch/i.test(tamperedRes.error) &&
        !tamperedLeftFile &&
        installRes.ok === true &&
        installedState.tts.modelsInstalled === true &&
        installedState.tts.cloningInstalled === true &&
        bbSha === expectedBbSha &&
        decoderSha === expectedDecoderSha &&
        encoderExists &&
        allBearer &&
        goodTwin.hits.some((h) => h.endsWith("/SHA256SUMS")) &&
        goodTwin.hits.some((h) => h === "/voices/arthur.mtv") &&
        goodTwin.hits.some((h) => h === "/voices/nora.mtv") &&
        installedVoices === 20 &&
        neuttsDir.startsWith(path.join(userDataDir, "voice-models")) &&
        !fs.existsSync(path.join(vaultCheckDir, "voice-models")) &&
        !fs.existsSync(path.join(vaultCheckDir, "secrets.json")),
      `tampered=${tamperedRes.ok ? "unexpected ok" : tamperedRes.error}, installed=${installedState.tts.modelsInstalled}, voices=${installedVoices}, auth=${allBearer}, hits=${goodTwin.hits.length}`,
    );

    // 9. Phase 2: out-of-process worker twin — env telemetry off, streaming,
    //    cancel on ttsStop(), clone metadata, clean shutdown.
    const workerFixture = path.join(here, "fixtures", "neutts-worker-twin.mjs");
    const workerStateFile = path.join(userDataDir, "neutts-worker-twin.json");
    fs.rmSync(workerStateFile, { force: true });
    mod.setVoiceE2eOverride({
      modelBaseUrl: twin.baseUrl,
      wasmDir: WASM_DIR,
      ttsModelBaseUrl: goodTwin.baseUrl,
      ttsWorkerCommand: {
        exe: process.env.LIFEQUEST_NODE_BIN ?? "node",
        args: [workerFixture, "--state-file", workerStateFile],
      },
    });

    const fullSpeak = await service.ttsSpeak({
      text: "Local **speech** works. This is the second sentence.",
      voiceId: "arthur",
      language: "en",
      turnId: "turn-rig-full",
    });
    const fullRequestId = fullSpeak.ok ? fullSpeak.value.requestId : null;
    const fullDone = fullRequestId
      ? await waitFor(
          () =>
            voiceEvents.some(
              (ev) =>
                ev.type === "tts-state" &&
                ev.requestId === fullRequestId &&
                ev.status === "done",
            ),
          5000,
        )
      : false;
    const fullAudio = fullRequestId
      ? voiceEvents.filter(
          (ev) => ev.type === "tts-audio" && ev.requestId === fullRequestId,
        )
      : [];
    const firstAudioBytes = fullAudio[0]
      ? Buffer.from(fullAudio[0].pcmBase64, "base64").byteLength
      : 0;

    const cancelEventsStart = voiceEvents.length;
    const cancelSpeak = await service.ttsSpeak({
      text: "This reply will be interrupted by barge-in mid stream.",
      voiceId: "arthur",
      language: "en",
      turnId: "turn-rig-cancel",
    });
    const cancelRequestId = cancelSpeak.ok ? cancelSpeak.value.requestId : null;
    const gotFirstCancelAudio = cancelRequestId
      ? await waitFor(
          () =>
            voiceEvents
              .slice(cancelEventsStart)
              .some((ev) => ev.type === "tts-audio" && ev.requestId === cancelRequestId),
          3000,
        )
      : false;
    const stopStarted = Date.now();
    const stopRes = await service.ttsStop();
    const stoppedFast = await waitFor(
      () =>
        cancelRequestId !== null &&
        voiceEvents.some(
          (ev) =>
            ev.type === "tts-state" &&
            ev.requestId === cancelRequestId &&
            ev.status === "cancelled",
        ),
      1200,
    );
    const cancelLatencyMs = Date.now() - stopStarted;
    await new Promise((resolve) => setTimeout(resolve, 160));
    const cancelStateIndex = voiceEvents.findIndex(
      (ev) =>
        ev.type === "tts-state" &&
        ev.requestId === cancelRequestId &&
        ev.status === "cancelled",
    );
    const audioAfterCancel =
      cancelStateIndex >= 0
        ? voiceEvents
            .slice(cancelStateIndex + 1)
            .filter((ev) => ev.type === "tts-audio" && ev.requestId === cancelRequestId)
            .length
        : -1;

    const cloneRes = await service.ttsCloneVoice({
      name: "Rig Clone",
      transcript: "Hello from the rig twin.",
      language: "en",
      wavBytes: makePcmWav({ sampleRate: 24000, channels: 1, durationSec: 0.5 }),
    });
    const cloneState = await service.getState();
    const cloneMetaPath =
      cloneRes.ok
        ? path.join(
            userDataDir,
            "voice-models",
            "neutts-mini-1",
            "custom-voices",
            `${cloneRes.value.voice.id}.json`,
          )
        : null;
    const cloneMtvPath =
      cloneRes.ok
        ? path.join(
            userDataDir,
            "voice-models",
            "neutts-mini-1",
            "custom-voices",
            `${cloneRes.value.voice.id}.mtv`,
          )
        : null;

    const stateBeforeShutdown = await service.getState();
    await service.shutdown();
    const shutdownFinished = await waitFor(() => {
      try {
        const parsed = JSON.parse(fs.readFileSync(workerStateFile, "utf8"));
        return parsed.quit === true;
      } catch {
        return false;
      }
    }, 2000);
    await new Promise((resolve) => setTimeout(resolve, 80));
    let workerState = null;
    try {
      workerState = JSON.parse(fs.readFileSync(workerStateFile, "utf8"));
    } catch {
      workerState = null;
    }
    record(
      "out-of-process worker twin streams 24 kHz PCM with telemetry off, cancels, clones a voice, and shuts down",
      fullSpeak.ok === true &&
        fullDone === true &&
        fullAudio.length >= 4 &&
        fullAudio.every((ev) => ev.sampleRate === 24000) &&
        fullAudio.map((ev) => ev.chunkIndex).join(",") === "0,1,2,3" &&
        firstAudioBytes === 1200 * 4 &&
        cancelSpeak.ok === true &&
        gotFirstCancelAudio === true &&
        stopRes.ok === true &&
        stoppedFast === true &&
        cancelLatencyMs < 1000 &&
        audioAfterCancel === 0 &&
        cloneRes.ok === true &&
        cloneRes.value.voice.label === "Rig Clone" &&
        cloneRes.value.warnings.includes("Reference clip is short; quality may vary.") &&
        cloneMetaPath !== null &&
        cloneMtvPath !== null &&
        fs.existsSync(cloneMetaPath) &&
        fs.existsSync(cloneMtvPath) &&
        cloneState.tts.customVoices.some((v) => v.id === cloneRes.value.voice.id) &&
        stateBeforeShutdown.tts.workerLoaded === true &&
        shutdownFinished === true &&
        workerState?.env?.NEUTTS_TELEMETRY === "0" &&
        workerState?.env?.DO_NOT_TRACK === "1" &&
        workerState?.quit === true &&
        workerState?.exited === true &&
        workerState?.cancelled >= 1 &&
        workerState?.events?.some((ev) => ev.type === "clone"),
      `full=${fullSpeak.ok}, audio=${fullAudio.length}, done=${fullDone}, cancel=${gotFirstCancelAudio}/${stoppedFast}/${cancelLatencyMs}ms/after=${audioAfterCancel}, clone=${cloneRes.ok}, env=${workerState?.env?.NEUTTS_TELEMETRY}/${workerState?.env?.DO_NOT_TRACK}, quit=${workerState?.quit}`,
    );

    await tamperedTwin.close().catch(() => undefined);
    await goodTwin.close().catch(() => undefined);

    // 10. Phone Notebox transcription appends transcript while preserving raw audio attachment.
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
