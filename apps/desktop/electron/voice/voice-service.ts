/**
 * Electron main-process coordinator for LifeQuest's local voice stack.
 *
 * Phase 1 owns TinyASR local STT:
 *  - Lazy-loads the WASM engine inside a dedicated Node `worker_threads` worker
 *    (falling back to direct in-process WASM only when running unbundled `.ts`
 *    under plain Node tests).
 *  - Releases the worker after an idle window so RAM stays low when voice is
 *    unused.
 *  - Powers both desktop live dictation (composer) and Phone Door local audio
 *    transcription without touching the vault or sending any telemetry.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Result } from "@lifequest/vault-core";
import { getVoiceE2eOverride } from "../e2e-overrides.ts";
import {
  TINYASR_DEFAULT_BASE_URL,
  findTinyAsrPack,
} from "./tinyasr-catalog.ts";
import {
  TinyAsrWasmEngine,
  type TinyAsrContextBias,
  type TinyAsrSessionUpdate,
} from "./tinyasr-wasm.ts";
import {
  NEUTTS_ENCODER_FILE,
  NEUTTS_HF_ORIGIN,
  NEUTTS_LANGUAGES,
  NEUTTS_MODEL_BASE_URL,
  NEUTTS_SAMPLE_RATE,
  findNeuTtsStockVoice,
} from "./neutts-catalog.ts";
import {
  NeuTtsModelManager,
  type NeuTtsCustomVoiceView,
  type NeuTtsStockVoiceView,
} from "./neutts-model-manager.ts";
import {
  NeuTtsWorkerClient,
  isNeuTtsWorkerAvailable,
} from "./neutts-worker-client.ts";
import { prepareSpeechChunks } from "./speech-text.ts";
import {
  VoiceModelManager,
  type InstalledPackPaths,
  type TinyAsrPackView,
  type VoiceDownloadProgress,
} from "./voice-model-manager.ts";
import {
  createVoiceSettingsStore,
  type VoiceSettings,
  type VoiceSettingsPatch,
} from "./voice-settings.ts";
import { decodeWavToPcm16k, isWavBytes } from "./wav-decode.ts";

declare const __LIFEQUEST_E2E_SEAM__: boolean | undefined;

export type VoiceEvent =
  | { type: "state"; state: VoiceStateView }
  | { type: "download"; progress: VoiceDownloadProgress }
  | {
      type: "dictation";
      sessionId: string;
      committedText: string;
      partialText: string;
      eou?: { at: number; p: number };
    }
  | {
      type: "tts-audio";
      requestId: string;
      pcmBase64: string;
      sampleRate: number;
      chunkIndex: number;
    }
  | {
      type: "tts-state";
      requestId: string | null;
      status: "idle" | "speaking" | "done" | "cancelled" | "error";
      error?: string;
    };

export type NeuTtsTtsStatusView = {
  workerAvailable: boolean;
  workerLoaded: boolean;
  modelsInstalled: boolean;
  cloningInstalled: boolean;
  hasHfToken: boolean;
  downloading: boolean;
  speakingId: string | null;
  stockVoices: readonly NeuTtsStockVoiceView[];
  customVoices: readonly NeuTtsCustomVoiceView[];
  languages: readonly { code: string; label: string }[];
  modelsDir: string;
};

export type VoiceStateView = {
  settings: VoiceSettings;
  packs: TinyAsrPackView[];
  runtimeAvailable: boolean;
  runtimeLoaded: boolean;
  runtimeVariant: "relaxed" | "baseline" | null;
  activeDictationId: string | null;
  downloadingPackId: string | null;
  modelsDir: string;
  tts: NeuTtsTtsStatusView;
};

export type VoiceSecretStore = {
  hasHfToken: () => Promise<boolean>;
  setHfToken: (token: string) => Promise<Result<true>>;
  clearHfToken: () => Promise<Result<true>>;
  getHfToken: () => Promise<string | null>;
};

export type VoiceServiceOptions = {
  userDataDir: string;
  wasmDir?: string;
  workerScriptPath?: string;
  secrets?: VoiceSecretStore;
  onEvent?: (event: VoiceEvent) => void;
};

type PendingWorkerCall = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
};

function e2eOverride() {
  return typeof __LIFEQUEST_E2E_SEAM__ !== "boolean" || __LIFEQUEST_E2E_SEAM__
    ? getVoiceE2eOverride()
    : null;
}

/**
 * Resolve the shipped `resources/tinyasr` directory across packaged apps,
 * `dist-electron/` dev bundles, and direct source imports.
 */
export function resolveDefaultTinyAsrWasmDir(): string {
  const override = e2eOverride();
  if (override?.wasmDir) return override.wasmDir;

  const candidates: string[] = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, "tinyasr"));
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  // From `dist-electron/` or `dist-electron/chunks/` or `electron/voice/`
  candidates.push(
    path.resolve(here, "../resources/tinyasr"),
    path.resolve(here, "../../resources/tinyasr"),
    path.resolve(here, "../../../resources/tinyasr"),
    path.resolve(process.cwd(), "resources/tinyasr"),
    path.resolve(process.cwd(), "apps/desktop/resources/tinyasr"),
  );

  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, "tinyasr-relaxed.wasm")) ||
      fs.existsSync(path.join(dir, "tinyasr.wasm"))
    ) {
      return dir;
    }
  }
  return candidates[0]!;
}

/**
 * Resolve the bundled `dist-electron/tinyasr-worker.js` path when running
 * inside a bundled Electron process.
 */
function resolveDefaultWorkerScript(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "tinyasr-worker.js"),
    path.resolve(here, "../tinyasr-worker.js"),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) return file;
  }
  return null;
}

export class VoiceService {
  private readonly settingsStore;
  private readonly models: VoiceModelManager;
  private readonly ttsModels: NeuTtsModelManager;
  private readonly ttsWorker: NeuTtsWorkerClient;
  private readonly wasmDir: string;
  private readonly workerScriptPath: string | null;
  private readonly secrets: VoiceSecretStore | null;
  private readonly onEvent?: (event: VoiceEvent) => void;

  private worker: Worker | null = null;
  private workerReady: Promise<void> | null = null;
  private directEngine: TinyAsrWasmEngine | null = null;
  private runtimeVariant: "relaxed" | "baseline" | null = null;
  private loadedPacks = new Set<string>();
  private nextCallId = 1;
  private pending = new Map<number, PendingWorkerCall>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private activeDictation: { id: string; packId: string; language: string } | null = null;
  private downloadingPackId: string | null = null;
  private fileQueue: Promise<unknown> = Promise.resolve();
  private ttsDownloading = false;
  private activeSpeak: {
    requestId: string;
    turnId: string | null;
    cancelled: boolean;
  } | null = null;
  private nextTtsChunkIndex = 0;

  constructor(options: VoiceServiceOptions) {
    this.settingsStore = createVoiceSettingsStore(options.userDataDir);
    this.models = new VoiceModelManager(options.userDataDir);
    this.ttsModels = new NeuTtsModelManager(options.userDataDir);
    this.ttsWorker = new NeuTtsWorkerClient();
    this.secrets = options.secrets ?? null;
    this.wasmDir = options.wasmDir ?? resolveDefaultTinyAsrWasmDir();
    this.workerScriptPath =
      options.workerScriptPath ?? resolveDefaultWorkerScript();
    this.onEvent = options.onEvent;
    void this.settingsStore
      .read()
      .then((settings) => this.ttsWorker.setIdleTimeout(settings.idleUnloadMs))
      .catch(() => undefined);
  }

  private resolveTtsModelBase(): {
    baseUrl: string;
    endpointBase: string;
    boundEndpoint: string;
    stockVoiceBaseUrl: string;
  } {
    const override = e2eOverride();
    if (override?.ttsModelBaseUrl) {
      const baseUrl = override.ttsModelBaseUrl.replace(/\/+$/, "");
      let origin: string;
      try {
        origin = new URL(baseUrl).origin;
      } catch {
        origin = NEUTTS_HF_ORIGIN;
      }
      return {
        baseUrl,
        endpointBase: origin,
        boundEndpoint: origin,
        stockVoiceBaseUrl: `${origin}/voices`,
      };
    }
    return {
      baseUrl: NEUTTS_MODEL_BASE_URL,
      endpointBase: NEUTTS_HF_ORIGIN,
      boundEndpoint: NEUTTS_HF_ORIGIN,
      stockVoiceBaseUrl: "https://raw.githubusercontent.com/neuphonic/neutts/main/neutts/voices",
    };
  }

  private async resolveHfToken(): Promise<string | null> {
    const override = e2eOverride();
    if (override && "ttsHfToken" in override) {
      return override.ttsHfToken ?? null;
    }
    if (!this.secrets) return null;
    try {
      return await this.secrets.getHfToken();
    } catch {
      return null;
    }
  }

  private async resolveHasHfToken(): Promise<boolean> {
    const override = e2eOverride();
    if (override && "ttsHfToken" in override) {
      const token = override.ttsHfToken;
      return typeof token === "string" && token.trim().length > 0;
    }
    if (!this.secrets) return false;
    try {
      return await this.secrets.hasHfToken();
    } catch {
      return false;
    }
  }

  private async initConfig(): Promise<{
    backbone: string;
    decoder: string;
    dataDir: string;
    threads: number;
    encoder?: string;
  }> {
    const dir = this.ttsModels.getModelsDir();
    const encoderPath = path.join(dir, NEUTTS_ENCODER_FILE);
    return {
      backbone: path.join(dir, "neutts-backbone-q8_0.gguf"),
      decoder: path.join(dir, "neutts-decoder-q8_0.gguf"),
      dataDir: dir,
      threads: 0,
      ...(await this.ttsModels.hasCloningEncoder() ? { encoder: encoderPath } : {}),
    };
  }

  private emit(event: VoiceEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      // Renderer broadcasts are best-effort.
    }
  }

  private hasWasmRuntime(): boolean {
    return (
      fs.existsSync(path.join(this.wasmDir, "tinyasr-relaxed.wasm")) ||
      fs.existsSync(path.join(this.wasmDir, "tinyasr.wasm"))
    );
  }

  private touchIdleTimer(idleUnloadMs: number): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.activeDictation) return;
    this.idleTimer = setTimeout(() => {
      void this.unloadRuntime();
    }, idleUnloadMs);
    if (typeof this.idleTimer.unref === "function") {
      this.idleTimer.unref();
    }
  }

  private async ensureRuntime(): Promise<void> {
    if (this.worker && this.workerReady) {
      await this.workerReady;
      return;
    }
    if (this.directEngine) return;

    if (!this.hasWasmRuntime()) {
      throw new Error(
        `TinyASR runtime is missing from ${this.wasmDir}. Reinstall LifeQuest or check resources/tinyasr.`,
      );
    }

    if (this.workerScriptPath) {
      const worker = new Worker(this.workerScriptPath, {
        workerData: { wasmDir: this.wasmDir },
      });
      this.worker = worker;
      this.workerReady = new Promise<void>((resolve, reject) => {
        const onMessage = (msg: {
          type?: string;
          variant?: "relaxed" | "baseline";
          id?: number;
          ok?: boolean;
          value?: unknown;
          error?: string;
        }) => {
          if (msg.type === "ready") {
            this.runtimeVariant = msg.variant ?? "baseline";
            resolve();
            return;
          }
          if (typeof msg.id === "number") {
            const slot = this.pending.get(msg.id);
            if (!slot) return;
            this.pending.delete(msg.id);
            if (msg.ok) slot.resolve(msg.value);
            else slot.reject(new Error(msg.error || "TinyASR worker failed."));
          }
        };
        worker.on("message", onMessage);
        worker.once("error", (err) => {
          this.rejectAllPending(err instanceof Error ? err : new Error(String(err)));
          this.worker = null;
          this.workerReady = null;
          this.loadedPacks.clear();
          reject(err);
        });
        worker.once("exit", (code) => {
          if (code !== 0) {
            this.rejectAllPending(new Error(`TinyASR worker exited (${code}).`));
          }
          this.worker = null;
          this.workerReady = null;
          this.loadedPacks.clear();
          this.runtimeVariant = null;
        });
      });
      await this.workerReady;
      return;
    }

    // Direct in-process fallback for unbundled Node test execution.
    this.directEngine = TinyAsrWasmEngine.instantiateFromDir(this.wasmDir);
    this.runtimeVariant = this.directEngine.getVariant();
  }

  private rejectAllPending(err: Error): void {
    for (const slot of this.pending.values()) {
      slot.reject(err);
    }
    this.pending.clear();
  }

  private callWorker<T>(
    payload: Record<string, unknown>,
    transfer?: ArrayBuffer[],
  ): Promise<T> {
    const worker = this.worker;
    if (!worker) {
      return Promise.reject(new Error("TinyASR worker is not running."));
    }
    const id = this.nextCallId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      if (transfer && transfer.length > 0) {
        worker.postMessage({ ...payload, id }, transfer);
      } else {
        worker.postMessage({ ...payload, id });
      }
    });
  }

  private async ensurePackLoaded(packPaths: InstalledPackPaths): Promise<void> {
    await this.ensureRuntime();
    if (this.loadedPacks.has(packPaths.packId)) return;

    if (this.worker) {
      await this.callWorker({
        type: "load",
        packId: packPaths.packId,
        asrPath: packPaths.asrPath,
        vadPath: packPaths.vadPath,
        paraPath: packPaths.paraPath,
      });
    } else if (this.directEngine) {
      const asrBytes = fs.readFileSync(packPaths.asrPath);
      const vadBytes = fs.readFileSync(packPaths.vadPath);
      const paraBytes =
        packPaths.paraPath && fs.existsSync(packPaths.paraPath)
          ? fs.readFileSync(packPaths.paraPath)
          : null;
      this.directEngine.loadModel(
        packPaths.packId,
        asrBytes,
        vadBytes,
        paraBytes,
      );
    }
    this.loadedPacks.add(packPaths.packId);
  }

  async unloadRuntime(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.activeDictation = null;
    this.loadedPacks.clear();
    this.runtimeVariant = null;

    if (this.worker) {
      const worker = this.worker;
      this.worker = null;
      this.workerReady = null;
      this.rejectAllPending(new Error("TinyASR runtime unloaded."));
      try {
        await worker.terminate();
      } catch {
        // Ignore termination errors during idle cleanup.
      }
    }
    if (this.directEngine) {
      this.directEngine.dispose();
      this.directEngine = null;
    }
  }

  async getState(): Promise<VoiceStateView> {
    const [settings, packs, ttsStatus, stockVoices, customVoices, hasHfToken] =
      await Promise.all([
        this.settingsStore.read(),
        this.models.listPacks(),
        this.ttsModels.getStatus(),
        this.ttsModels.listStockVoices(),
        this.ttsModels.listCustomVoices(),
        this.resolveHasHfToken(),
      ]);
    return {
      settings,
      packs,
      runtimeAvailable: this.hasWasmRuntime(),
      runtimeLoaded: this.worker !== null || this.directEngine !== null,
      runtimeVariant: this.runtimeVariant,
      activeDictationId: this.activeDictation?.id ?? null,
      downloadingPackId: this.downloadingPackId,
      modelsDir: this.models.getModelsDir(),
      tts: {
        workerAvailable: isNeuTtsWorkerAvailable(),
        workerLoaded: this.ttsWorker.isLoaded(),
        modelsInstalled: ttsStatus.installed,
        cloningInstalled: ttsStatus.cloningInstalled,
        hasHfToken,
        downloading: this.ttsDownloading,
        speakingId: this.activeSpeak?.requestId ?? null,
        stockVoices,
        customVoices,
        languages: NEUTTS_LANGUAGES,
        modelsDir: this.ttsModels.getModelsDir(),
      },
    };
  }

  async getSettings(): Promise<VoiceSettings> {
    return this.settingsStore.read();
  }

  async updateSettings(
    patch: VoiceSettingsPatch,
  ): Promise<Result<VoiceStateView>> {
    try {
      const nextPatch: VoiceSettingsPatch = { ...patch };
      if (nextPatch.sttPackId) {
        const pack = findTinyAsrPack(nextPatch.sttPackId);
        if (!pack) {
          return {
            ok: false,
            error: `Unknown language pack "${nextPatch.sttPackId}".`,
          };
        }
        const current = await this.settingsStore.read();
        const targetLang = nextPatch.sttLanguage ?? current.sttLanguage;
        if (!pack.languages.some((l) => l.code === targetLang)) {
          nextPatch.sttLanguage = pack.languages[0]!.code;
        }
      }
      await this.settingsStore.update(nextPatch);
      if (typeof nextPatch.idleUnloadMs === "number") {
        this.ttsWorker.setIdleTimeout(nextPatch.idleUnloadMs);
      }
      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: state };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not save voice settings.",
      };
    }
  }

  async downloadPack(packId: string): Promise<Result<VoiceStateView>> {
    if (this.downloadingPackId) {
      return {
        ok: false,
        error: `Already downloading "${this.downloadingPackId}".`,
      };
    }
    const pack = findTinyAsrPack(packId);
    if (!pack) {
      return { ok: false, error: `Unknown language pack "${packId}".` };
    }

    this.downloadingPackId = packId;
    this.emit({ type: "state", state: await this.getState() });

    try {
      const override = e2eOverride();
      const baseUrl = override?.modelBaseUrl ?? TINYASR_DEFAULT_BASE_URL;
      await this.models.installPack(packId, {
        baseUrl,
        onProgress: (progress) => this.emit({ type: "download", progress }),
      });

      // Automatically select the freshly installed pack if the active pack isn't installed yet.
      const current = await this.settingsStore.read();
      const activeInstalled = await this.models.resolveInstalledPack(current.sttPackId);
      if (!activeInstalled) {
        await this.settingsStore.update({
          sttPackId: pack.id,
          sttLanguage: pack.languages[0]!.code,
        });
      }

      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: state };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Model download failed.",
      };
    } finally {
      this.downloadingPackId = null;
      this.emit({ type: "state", state: await this.getState() });
    }
  }

  async removePack(packId: string): Promise<Result<VoiceStateView>> {
    try {
      if (this.activeDictation?.packId === packId) {
        await this.dictationStop(this.activeDictation.id);
      }
      if (this.loadedPacks.has(packId)) {
        await this.unloadRuntime();
      }
      await this.models.removePack(packId);
      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: state };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not remove language pack.",
      };
    }
  }

  async isLocalSttReady(): Promise<boolean> {
    if (!this.hasWasmRuntime()) return false;
    const settings = await this.settingsStore.read();
    const resolved = await this.models.resolveInstalledPack(settings.sttPackId);
    return resolved !== null;
  }

  private async resolveActivePackAndLanguage(
    languageOverride?: string,
  ): Promise<{ pack: InstalledPackPaths; language: string; settings: VoiceSettings }> {
    const settings = await this.settingsStore.read();
    let pack = await this.models.resolveInstalledPack(settings.sttPackId);
    let packSpec = findTinyAsrPack(settings.sttPackId);

    if (!pack) {
      // Fall back to any installed pack before reporting missing model.
      const list = await this.models.listPacks();
      const firstInstalled = list.find((p) => p.installed);
      if (firstInstalled) {
        pack = await this.models.resolveInstalledPack(firstInstalled.id);
        packSpec = findTinyAsrPack(firstInstalled.id);
      }
    }

    if (!pack || !packSpec) {
      throw new Error(
        "No local speech model is installed. Open Settings → Voice to install TinyASR.",
      );
    }

    const desired = (languageOverride ?? settings.sttLanguage).trim();
    const language = packSpec.languages.some((l) => l.code === desired)
      ? desired
      : packSpec.languages[0]!.code;

    return { pack, language, settings };
  }

  async transcribePcm16k(
    pcm16k: Float32Array,
    options?: { language?: string; context?: TinyAsrContextBias; beam?: number },
  ): Promise<Result<{ text: string; language: string; durationMs: number; rtf: number }>> {
    const run = async (): Promise<
      Result<{ text: string; language: string; durationMs: number; rtf: number }>
    > => {
      try {
        const { pack, language, settings } =
          await this.resolveActivePackAndLanguage(options?.language);
        await this.ensurePackLoaded(pack);

        let result: {
          text: string;
          language: string;
          durationMs: number;
          rtf: number;
        };
        if (this.worker) {
          const copy = new Float32Array(pcm16k);
          result = await this.callWorker(
            {
              type: "transcribeFile",
              packId: pack.packId,
              pcm: copy,
              language,
              beam: options?.beam ?? 1,
              context: options?.context,
            },
            [copy.buffer],
          );
        } else if (this.directEngine) {
          result = this.directEngine.transcribeFile(
            pack.packId,
            pcm16k,
            language,
            { beam: options?.beam ?? 1, context: options?.context },
          );
        } else {
          return { ok: false, error: "TinyASR runtime is not available." };
        }

        this.touchIdleTimer(settings.idleUnloadMs);
        return {
          ok: true,
          value: {
            text: result.text,
            language: result.language,
            durationMs: result.durationMs,
            rtf: result.rtf,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Local transcription failed.",
        };
      }
    };

    const next = this.fileQueue.then(run, run);
    this.fileQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async transcribeWavBytes(
    bytes: Uint8Array,
    options?: { language?: string; context?: TinyAsrContextBias },
  ): Promise<Result<{ text: string; language: string; durationMs: number; rtf: number }>> {
    if (!isWavBytes(bytes)) {
      return {
        ok: false,
        error: "Audio file is not a WAV recording.",
      };
    }
    try {
      const decoded = decodeWavToPcm16k(bytes);
      return await this.transcribePcm16k(decoded.pcm16k, options);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not decode WAV audio.",
      };
    }
  }

  async dictationStart(options?: {
    language?: string;
    context?: TinyAsrContextBias;
  }): Promise<Result<{ sessionId: string; language: string }>> {
    try {
      if (this.activeDictation) {
        await this.dictationStop(this.activeDictation.id);
      }
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }

      const { pack, language } = await this.resolveActivePackAndLanguage(
        options?.language,
      );
      await this.ensurePackLoaded(pack);

      if (this.worker) {
        await this.callWorker({
          type: "sessionStart",
          packId: pack.packId,
          language,
          beam: 1,
          context: options?.context,
        });
      } else if (this.directEngine) {
        this.directEngine.startSession(pack.packId, language, {
          beam: 1,
          context: options?.context,
        });
      }

      const sessionId = crypto.randomUUID();
      this.activeDictation = { id: sessionId, packId: pack.packId, language };
      this.emit({ type: "state", state: await this.getState() });
      return { ok: true, value: { sessionId, language } };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not start live dictation.",
      };
    }
  }

  async dictationChunk(
    sessionId: string,
    pcm16k: Float32Array,
  ): Promise<Result<TinyAsrSessionUpdate>> {
    if (!this.activeDictation || this.activeDictation.id !== sessionId) {
      return { ok: false, error: "Dictation session is not active." };
    }
    try {
      let update: TinyAsrSessionUpdate;
      if (this.worker) {
        const copy = new Float32Array(pcm16k);
        update = await this.callWorker<TinyAsrSessionUpdate>(
          { type: "sessionPush", pcm: copy },
          [copy.buffer],
        );
      } else if (this.directEngine) {
        update = this.directEngine.pushSessionPcm(pcm16k);
      } else {
        return { ok: false, error: "TinyASR runtime is not available." };
      }

      this.emit({
        type: "dictation",
        sessionId,
        committedText: update.committedText,
        partialText: update.partialText,
        ...(update.eou ? { eou: update.eou } : {}),
      });
      return { ok: true, value: update };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Dictation push failed.",
      };
    }
  }

  async dictationStop(
    sessionId: string,
  ): Promise<Result<{ text: string }>> {
    if (!this.activeDictation || this.activeDictation.id !== sessionId) {
      return { ok: true, value: { text: "" } };
    }
    this.activeDictation = null;
    try {
      let update: TinyAsrSessionUpdate;
      if (this.worker) {
        update = await this.callWorker<TinyAsrSessionUpdate>({
          type: "sessionFinish",
        });
      } else if (this.directEngine) {
        update = this.directEngine.finishSession();
      } else {
        update = { committedText: "", partialText: "" };
      }
      const settings = await this.settingsStore.read();
      this.touchIdleTimer(settings.idleUnloadMs);
      this.emit({
        type: "dictation",
        sessionId,
        committedText: update.committedText,
        partialText: "",
        ...(update.eou ? { eou: update.eou } : {}),
      });
      this.emit({ type: "state", state: await this.getState() });
      return { ok: true, value: { text: update.committedText } };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not finish dictation.",
      };
    }
  }

  async ttsSetHfToken(token: string): Promise<Result<VoiceStateView>> {
    if (!this.secrets) {
      return { ok: false, error: "OS secure storage is unavailable on this machine." };
    }
    const saved = await this.secrets.setHfToken(token);
    if (!saved.ok) return { ok: false, error: saved.error };
    const state = await this.getState();
    this.emit({ type: "state", state });
    return { ok: true, value: state };
  }

  async ttsClearHfToken(): Promise<Result<VoiceStateView>> {
    if (!this.secrets) {
      return { ok: false, error: "OS secure storage is unavailable on this machine." };
    }
    const cleared = await this.secrets.clearHfToken();
    if (!cleared.ok) return { ok: false, error: cleared.error };
    const state = await this.getState();
    this.emit({ type: "state", state });
    return { ok: true, value: state };
  }

  async ttsDownloadModels(opts?: {
    includeCloning?: boolean;
  }): Promise<Result<VoiceStateView>> {
    if (this.ttsDownloading) {
      return { ok: false, error: "NeuTTS Mini 1 is already downloading." };
    }
    this.ttsDownloading = true;
    this.emit({ type: "state", state: await this.getState() });
    try {
      const base = this.resolveTtsModelBase();
      const override = e2eOverride();
      const token = override && "ttsHfToken" in override ? override.ttsHfToken : undefined;
      await this.ttsModels.installModels({
        includeCloning: opts?.includeCloning === true,
        baseUrl: base.baseUrl,
        endpointBase: base.endpointBase,
        boundEndpoint: base.boundEndpoint,
        stockVoiceBaseUrl: base.stockVoiceBaseUrl,
        getHfToken:
          token !== undefined ? async () => token : () => this.resolveHfToken(),
        onProgress: (progress) => this.emit({ type: "download", progress }),
      });
      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: state };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not download NeuTTS Mini 1 models.",
      };
    } finally {
      this.ttsDownloading = false;
      this.emit({ type: "state", state: await this.getState() });
    }
  }

  async ttsRemoveModels(): Promise<Result<VoiceStateView>> {
    try {
      await this.ttsStop();
      await this.ttsWorker.shutdown();
      await this.ttsModels.removeModels();
      const current = await this.settingsStore.read();
      if (!findNeuTtsStockVoice(current.ttsVoiceId)) {
        await this.settingsStore.update({ ttsVoiceId: "arthur" });
      }
      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: state };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error ? error.message : "Could not remove NeuTTS models.",
      };
    }
  }

  async ttsSpeak(opts: {
    text: string;
    voiceId?: string;
    language?: string;
    turnId?: string;
  }): Promise<Result<{ requestId: string }>> {
    try {
      if (!isNeuTtsWorkerAvailable()) {
        return {
          ok: false,
          error:
            "NeuTTS worker binary is missing. Rebuild LifeQuest or check resources/neutts.",
        };
      }
      if (!(await this.ttsModels.isInstalled())) {
        return {
          ok: false,
          error:
            "NeuTTS Mini 1 models are not installed. Open Settings → Voice to download them.",
        };
      }
      const settings = await this.settingsStore.read();
      const voiceId = (opts.voiceId ?? settings.ttsVoiceId ?? "arthur").trim();
      const voice = await this.ttsModels.resolveVoice(voiceId);
      if (!voice) {
        return {
          ok: false,
          error: `Voice "${voiceId}" is not available. Download NeuTTS Mini 1 models or pick another voice in Settings → Voice.`,
        };
      }
      const chunks = prepareSpeechChunks(opts.text ?? "");
      if (chunks.length === 0) {
        return { ok: false, error: "There is nothing to read aloud in this message." };
      }
      const wantedLanguage = (opts.language ?? settings.ttsLanguage ?? "en").trim();
      const language = NEUTTS_LANGUAGES.some((l) => l.code === wantedLanguage)
        ? wantedLanguage
        : NEUTTS_LANGUAGES.some((l) => l.code === settings.ttsLanguage)
          ? settings.ttsLanguage
          : "en";

      if (this.activeSpeak) {
        await this.ttsStop();
      }
      await this.ttsWorker.ensureStarted(await this.initConfig());

      const active = {
        requestId: crypto.randomUUID(),
        turnId: opts.turnId ?? null,
        cancelled: false,
      };
      this.activeSpeak = active;
      this.nextTtsChunkIndex = 0;
      this.emit({ type: "tts-state", requestId: active.requestId, status: "speaking" });
      this.emit({ type: "state", state: await this.getState() });
      void this.runSpeakJob(active, {
        chunks,
        voicePath: voice.path,
        voiceText: voice.transcript,
        voiceLang: voice.language,
        lang: language,
      });
      return { ok: true, value: { requestId: active.requestId } };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error ? error.message : "Could not start local speech.",
      };
    }
  }

  private async runSpeakJob(
    active: { requestId: string; turnId: string | null; cancelled: boolean },
    input: {
      chunks: string[];
      voicePath: string;
      voiceText: string;
      voiceLang: string;
      lang: string;
    },
  ): Promise<void> {
    try {
      for (const chunk of input.chunks) {
        if (this.activeSpeak !== active || active.cancelled) return;
        const result = await this.ttsWorker.speak(
          {
            text: chunk,
            voicePath: input.voicePath,
            voiceText: input.voiceText,
            voiceLang: input.voiceLang,
            lang: input.lang,
            seed: 0,
          },
          {
            onAudio: (audio) => {
              if (this.activeSpeak !== active) return;
              this.emit({
                type: "tts-audio",
                requestId: active.requestId,
                pcmBase64: audio.pcmBase64,
                sampleRate: audio.sampleRate || NEUTTS_SAMPLE_RATE,
                chunkIndex: this.nextTtsChunkIndex++,
              });
            },
          },
        );
        if (result === "cancelled" || this.activeSpeak !== active || active.cancelled) {
          return;
        }
      }
      if (this.activeSpeak !== active) return;
      this.activeSpeak = null;
      this.emit({ type: "tts-state", requestId: active.requestId, status: "done" });
      this.emit({ type: "state", state: await this.getState() });
    } catch (error) {
      if (this.activeSpeak !== active) return;
      this.activeSpeak = null;
      const message =
        error instanceof Error ? error.message : "Local speech synthesis failed.";
      this.emit({
        type: "tts-state",
        requestId: active.requestId,
        status: "error",
        error: message,
      });
      this.emit({ type: "state", state: await this.getState() });
    }
  }

  async ttsStop(): Promise<Result<void>> {
    try {
      const active = this.activeSpeak;
      if (active) {
        active.cancelled = true;
        this.activeSpeak = null;
        this.ttsWorker.cancel();
        this.emit({
          type: "tts-state",
          requestId: active.requestId,
          status: "cancelled",
        });
        this.emit({ type: "state", state: await this.getState() });
      } else {
        this.ttsWorker.cancel();
      }
      return { ok: true, value: undefined };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not stop speech.",
      };
    }
  }

  async ttsCloneVoice(opts: {
    name: string;
    transcript: string;
    language: string;
    wavBytes: Uint8Array;
  }): Promise<Result<{ voice: NeuTtsCustomVoiceView; warnings: string[] }>> {
    let wavPath: string | null = null;
    try {
      if (!isNeuTtsWorkerAvailable()) {
        return {
          ok: false,
          error:
            "NeuTTS worker binary is missing. Rebuild LifeQuest or check resources/neutts.",
        };
      }
      if (!(await this.ttsModels.isInstalled())) {
        return {
          ok: false,
          error:
            "Download NeuTTS Mini 1 models before cloning a voice (Settings → Voice).",
        };
      }
      if (!(await this.ttsModels.hasCloningEncoder())) {
        return {
          ok: false,
          error:
            "Voice cloning needs the optional encoder (~50 MB). Re-download NeuTTS Mini 1 with the cloning encoder enabled.",
        };
      }
      const label = (opts.name ?? "").trim();
      if (!label) return { ok: false, error: "Give the cloned voice a name." };
      const transcript = (opts.transcript ?? "").trim();
      if (!transcript) {
        return {
          ok: false,
          error: "Paste the transcript of the reference recording.",
        };
      }
      if (!(opts.wavBytes instanceof Uint8Array) || opts.wavBytes.byteLength === 0) {
        return {
          ok: false,
          error: "Choose a 5–8 second WAV recording to clone.",
        };
      }
      const language =
        typeof opts.language === "string" && opts.language.trim()
          ? opts.language.trim()
          : "en";
      const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
      const dir = this.ttsModels.getCustomVoicesDir();
      fs.mkdirSync(dir, { recursive: true });
      wavPath = path.join(dir, `.clone-${id}.wav`);
      const outPath = path.join(dir, `${id}.mtv`);
      fs.writeFileSync(wavPath, Buffer.from(opts.wavBytes));

      await this.ttsWorker.ensureStarted(await this.initConfig());
      const { warnings } = await this.ttsWorker.clone({
        encoder: path.join(this.ttsModels.getModelsDir(), NEUTTS_ENCODER_FILE),
        wavPath,
        outMtvPath: outPath,
        transcript,
        voiceLang: language,
      });
      if (!fs.existsSync(outPath)) {
        return {
          ok: false,
          error: "NeuTTS finished without writing a voice encoding.",
        };
      }
      const voice = await this.ttsModels.saveCustomVoiceMeta({
        id,
        label,
        language,
        transcript,
        file: `${id}.mtv`,
        createdAt: new Date().toISOString(),
      });
      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: { voice, warnings } };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error ? error.message : "Could not clone the voice.",
      };
    } finally {
      if (wavPath) {
        try {
          fs.rmSync(wavPath, { force: true });
        } catch {
          // Best-effort temp cleanup.
        }
      }
    }
  }

  async ttsDeleteCustomVoice(voiceId: string): Promise<Result<VoiceStateView>> {
    try {
      if (this.activeSpeak) await this.ttsStop();
      await this.ttsModels.deleteCustomVoice(voiceId);
      const current = await this.settingsStore.read();
      if (current.ttsVoiceId === voiceId) {
        await this.settingsStore.update({ ttsVoiceId: "arthur" });
      }
      const state = await this.getState();
      this.emit({ type: "state", state });
      return { ok: true, value: state };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error ? error.message : "Could not delete the cloned voice.",
      };
    }
  }

  async shutdown(): Promise<void> {
    await this.ttsStop();
    await this.ttsWorker.shutdown();
    await this.unloadRuntime();
  }
}
